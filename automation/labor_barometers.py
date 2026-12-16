"""Release-aware ridge ECI nowcasts and three-month-ahead V/U forecasts.

Historical readings are expanding-window exercises using revised observations
and approximate publication lags, not archived real-time forecasts.
"""
from pathlib import Path
from itertools import groupby
import wage_ridge
from time import sleep
from urllib.error import HTTPError, URLError
from datetime import datetime
from zoneinfo import ZoneInfo
from io import BytesIO, StringIO
import csv
import argparse, hashlib, json, sys
import numpy as np
import pandas as pd
from sklearn.model_selection import TimeSeriesSplit
from threadpoolctl import threadpool_limits
from activity_barometer import fit, predict, dial_position, PARAMETERS, GRID
from barometer import atomic_json
from spending import fetch
from model_input_order import ordered_snapshot

ROOT=Path(__file__).resolve().parents[1]
METHOD='xgboost-labor-v1'
PRODUCTIVITY_URL='https://fred.stlouisfed.org/graph/fredgraph.csv?id=OPHNFB'
PRODUCTIVITY_BLS_ID='PRS85006093'
PRODUCTIVITY_BLS_HISTORY='https://downloadt.bls.gov/pub/time.series/pr/pr.data.1.AllData'
PRODUCTIVITY_BLS_RECENT='https://api.bls.gov/publicAPI/v2/timeseries/data/'+PRODUCTIVITY_BLS_ID


def publication_lag(s):
    key=s['id']
    # Match the BLS source name independently of the separator's encoding.
    source=s.get('source','')
    if key=='eciwag' or (source.startswith('BLS') and source.endswith(('Employment cost index','Usual weekly earnings'))):
        return 1
    if key.startswith('jts') or key=='vacancy_unemployment':return 2
    return 2 if s['frequency']=='Quarterly' else 1


def inputs(data,as_of,predictor_order=None,*,periods_used=None):
    data=ordered_snapshot(data,predictor_order)
    dates=pd.period_range('1985-01',pd.Period(as_of,freq='M'),freq='M')
    source_dates=pd.PeriodIndex(data['dates'],freq='M')
    bases=[];names=[];specs=[]
    for s in data['series']:
        lag=publication_lag(s)
        choices=['reported'] if 'reported' in s['rates'] else ['three','year'] if s['frequency']=='Quarterly' else ['monthly','year']
        for rate in choices:
            raw=pd.Series(s['rates'][rate],index=source_dates,dtype=float).reindex(dates)
            limit=5 if s['frequency']=='Quarterly' else 2
            # Shift before carrying released readings forward; never interpolate.
            released=raw.shift(lag).ffill(limit=limit)
            # The live row can use every actual observation in the saved snapshot.
            live=raw.dropna()
            if len(live) and dates[-1].ordinal-live.index[-1].ordinal<=limit+lag:
                released.iloc[-1]=live.iloc[-1]
            # A fit can also use older observations in its training or lagged rows.
            # Date those inputs too, without carrying them into the live value.
            if periods_used is not None and len(live):
                period = str(live.index[-1])
                stamp = s.get('source_as_of') or period
                periods_used[s['id']] = max(periods_used.get(s['id'],''),stamp if stamp.startswith(period) else period)
            bases.append(released.to_numpy());names.append(s['id']+':'+rate)
        specs.append(dict(id=s['id'],name=s.get('provider_name') or s['name'],source=s['source'],rates=choices,publication_lag_months=lag))
    base=np.column_stack(bases);blocks=[];features=[]
    for lag in range(13):
        block=np.full_like(base,np.nan)
        if lag:block[lag:]=base[:-lag]
        else:block[:]=base
        blocks.append(block);features.extend(name+':lag'+str(lag) for name in names)
    X=np.column_stack(blocks+[np.array((dates.month-1)%3+1,dtype=float)[:,None]])
    features.append('month_of_quarter')
    return dates,X,features,specs


def targets(data,dates,kind):
    lookup={s['id']:s for s in data['series']};source_dates=pd.PeriodIndex(data['dates'],freq='M')
    if kind=='tightness':
        raw=pd.Series(lookup['vacancy_unemployment']['rates']['reported'],index=source_dates,dtype=float)
        periods=dates+3
        y=raw.reindex(periods).to_numpy()
        return y,periods+2,[str(x) for x in periods]
    raw=pd.Series(lookup['eciwag']['rates']['three'],index=source_dates,dtype=float).dropna()
    if raw.empty or any(raw.index.month%3):raise ValueError('ECI target must be quarterly annualized growth')
    q=raw.index.asfreq('Q-DEC');available=raw.index+1
    periods=[]
    for d in dates:
        known=q[available<=d]
        periods.append(known[-1]+1 if len(known) else d.asfreq('Q-DEC'))
    # In the release month, the actual saved ECI vintage decides the live quarter.
    periods[-1]=pd.Period(lookup['eciwag']['through'],freq='M').asfreq('Q-DEC')+1
    periods=pd.PeriodIndex(periods,freq='Q-DEC')
    outcome=pd.Series(raw.to_numpy(),index=q)
    return outcome.reindex(periods).to_numpy(),periods.asfreq('M','end')+1,[str(x) for x in periods]


def training_indices(dates,y,availability,origin):
    return np.flatnonzero((dates<dates[origin]) & (availability<=dates[origin]) & np.isfinite(y))


def productivity_benchmark(raw,dates):
    frame=pd.read_csv(BytesIO(raw),na_values=['.'])
    if list(frame.columns)!=['observation_date','OPHNFB']:raise ValueError('Productivity schema changed')
    q=pd.DatetimeIndex(pd.to_datetime(frame.observation_date)).to_period('Q-DEC')
    levels=pd.Series(pd.to_numeric(frame.OPHNFB,errors='raise').to_numpy(),index=q).dropna()
    if levels.index.has_duplicates or not levels.index.is_monotonic_increasing or (levels<=0).any():raise ValueError('Invalid productivity levels')
    levels=levels.loc[levels.index < dates[-1].asfreq('Q-DEC')]
    if levels.empty:raise ValueError('No released productivity quarter')
    levels=levels.reindex(pd.period_range(levels.index[0],levels.index[-1],freq='Q-DEC'))
    # A ten-year annualized trend uses 40 consecutive quarters, not overlapping
    # year-on-year rates or the latest quarter's unusually volatile growth.
    trend=100*((levels/levels.shift(40))**.1-1)
    available=trend.index.asfreq('M','end')+2
    released=pd.Series(trend.to_numpy(),index=available).dropna()
    values=released.reindex(dates).ffill(limit=5)
    if len(trend.dropna()):values.iloc[-1]=trend.dropna().iloc[-1]
    if not np.isfinite(values.iloc[-1]):raise ValueError('Ten-year productivity benchmark unavailable')
    return 2+values,dict(series='OPHNFB',url='https://fred.stlouisfed.org/series/OPHNFB',through=str(levels.dropna().index[-1]),
        formula='2 + 100 * ((productivity[t] / productivity[t-40 quarters]) ** (1/10) - 1)')


def tune(X,y,availability,dates,periods):
    losses=[]
    for parameters in GRID:
        errors=[]
        for train,test in TimeSeriesSplit(n_splits=3,test_size=18,gap=5).split(X):
            train=train[availability[train]<=dates[test[0]]]
            model,active=fit(X[train],y[train],parameters)
            values=predict(model,active,X[test])
            grouped=pd.DataFrame(dict(pred=values,actual=y[test]),index=np.array(periods)[test]).groupby(level=0).mean()
            errors.append(float(np.mean((grouped.pred-grouped.actual)**2)))
        losses.append(dict(parameters=parameters,rmse=float(np.sqrt(np.mean(errors)))))
    return min(losses,key=lambda r:r['rmse'])['parameters'],losses


def stable_digest(data,cutoff):
    n=sum(d<=cutoff for d in data['dates'])
    series=[dict(id=s['id'],rates={k:v[:n] for k,v in s['rates'].items()}) for s in data['series']]
    return hashlib.sha256(json.dumps(series,sort_keys=True).encode()).hexdigest()


def labor_terms(model,active,current,features,value):
    """Save the current tree prediction's signed components, combining lags by series."""
    from xgboost import DMatrix
    sample=DMatrix(current[:,active],nthread=1)
    effects=model.get_booster().predict(sample,pred_contribs=True)[0]
    terms={}
    for name,effect in zip(np.array(features)[active],effects[:-1],strict=True):
        key=name.split(':')[0]
        terms[key]=terms.get(key,0.)+float(effect)
    # Include the tree bias, floating-point rounding and any floor on tightness.
    terms["Model baseline"]=value-sum(terms.values())
    return terms


def build(data,version,as_of,productivity_raw,destination,rebuild=False):
    data={**data,'series':[s for s in data['series'] if not s.get('dashboard_only')]}
    dates=pd.period_range('1985-01',pd.Period(as_of,freq='M'),freq='M')
    benchmark,benchmark_source=productivity_benchmark(productivity_raw,dates)
    lookup={s['id']:s for s in data['series']}
    if any(pd.Period(s['through'],freq='M')>dates[-1] for s in data['series']):raise ValueError('Future labor observation in snapshot')
    for key,limit in [('eciwag',6),('vacancy_unemployment',4),('unrate',3)]:
        if dates[-1].ordinal-pd.Period(lookup[key]['through'],freq='M').ordinal>limit:raise ValueError('Stale labor input: '+key)
    if dates[-1].ordinal-pd.Period(benchmark_source['through'],freq='Q-DEC').asfreq('M','end').ordinal>6:raise ValueError('Stale productivity benchmark')
    shared=hashlib.sha256(json.dumps(data,sort_keys=True).encode()+productivity_raw+Path(__file__).read_bytes())
    reports={}
    for kind in ('wage','tightness'):
        wage=kind=='wage'
        method=wage_ridge.METHOD if wage else METHOD
        fingerprint=shared.copy()
        if wage:
            fingerprint.update(Path(wage_ridge.__file__).read_bytes())
        fingerprint=fingerprint.hexdigest()
        state_path=destination/'automation'/f'{kind}-barometer-state.json'
        output=destination/f'{kind}-barometer.json'
        old=json.loads(output.read_text(encoding='utf-8')) if output.exists() else {}
        if not rebuild and old.get('version')==version and old.get('source_sha256')==fingerprint and old.get('as_of')==as_of:
            reports[kind]=old;continue
        state=json.loads(state_path.read_text(encoding='utf-8')) if state_path.exists() and not rebuild else {}
        model_data=ordered_snapshot(data,[s['id'] for s in state.get('predictors',[])])
        periods_used = {}
        dates,X,features,specs=inputs(model_data,as_of,periods_used=periods_used)
        signature=hashlib.sha256(json.dumps(dict(method=method,parameters=wage_ridge.PARAMETERS if wage else PARAMETERS,
                                                 grid=[] if wage else GRID,features=features,specs=specs),sort_keys=True).encode()).hexdigest()
        # Refit the historical readings after source revisions to older data or
        # changes to the predictor universe, not only the newest observation.
        if state and (state.get('signature')!=signature or stable_digest(model_data,state['stable_cutoff'])!=state['stable_sha256']):
            print(kind+': rebuilding after historical revisions or specification change',flush=True);state={}
        y,availability,periods=targets(data,dates,kind)
        history={row['date']:row['value'] for row in state.get('history',[])}
        with threadpool_limits(limits=2):
            if kind=='wage':
                # Recompute prior months with their historical release masks, even
                # if the last build used the live snapshot for one of those months.
                state=dict(parameters=wage_ridge.PARAMETERS)
                history={}
                origins=range(dates.get_loc('2010-01'),len(dates))
                def released(i):
                    return tuple(training_indices(dates,y,availability,i))
                for released_rows, group in groupby(origins, key=released):
                    ix=list(released_rows)
                    test=list(group)
                    values,active,terms,importance,components=wage_ridge.fit_predict(
                        X[ix],y[ix],X[test],features)
                    history.update((str(dates[i]),float(v)) for i,v in zip(test,values,strict=True))
            else:
                if not state:
                    initial=dates.get_loc('2010-01');ix=training_indices(dates,y,availability,initial)
                    if len(ix)<80:raise ValueError('Insufficient initial labor training sample')
                    parameters,validation=tune(X[ix],y[ix],availability[ix],dates[ix],np.array(periods)[ix])
                    state=dict(parameters=parameters,validation=validation)
                origins=[i for i,d in enumerate(dates) if str(d)>max(history,default='2009-12') or i==len(dates)-1]
                for origin in origins:
                    ix=training_indices(dates,y,availability,origin)
                    model,active=fit(X[ix],y[ix],state['parameters'])
                    value=float(predict(model,active,X[origin:origin+1])[0])
                    value=max(0.,value)
                    if not np.isfinite(value):raise ValueError('Nonfinite labor prediction')
                    history[str(dates[origin])]=value
                    if len(history)%24==0:print(kind+' history: '+str(dates[origin]),flush=True)
        rows=[dict(date=k,value=v,benchmark=float(benchmark.loc[k]) if kind=='wage' else 1.,target_period=periods[dates.get_loc(k)]) for k,v in sorted(history.items())]
        gaps=[r['value']-r['benchmark'] for r in rows]
        scale=dict(min_gap=min(gaps),max_gap=max(gaps))
        for r in rows:r['position']=dial_position(r['value'],r['benchmark'],scale)
        valid=[(r,y[dates.get_loc(r['date'])]) for r in rows if np.isfinite(y[dates.get_loc(r['date'])]) and availability[dates.get_loc(r['date'])]<=dates[-1]]
        grouped=pd.DataFrame([dict(period=r['target_period'],pred=r['value'],actual=actual) for r,actual in valid]).groupby('period').mean()
        if not wage:
            importance={}
            for name,gain in zip(np.array(features)[active],model.feature_importances_):
                key=name.split(':')[0];importance[key]=importance.get(key,0)+float(gain)
        diagnostic=dict(target_periods=len(grouped),rmse=float(np.sqrt(np.mean((grouped.pred-grouped.actual)**2))),
            importance=sorted([dict(id=k,gain=v) for k,v in importance.items()],key=lambda r:-r['gain']),predictor_count=len(specs),active_features=int(active.sum()))
        public=dict(input_vintages={k:v for k,v in periods_used.items() if k in importance},
                    importance=importance,schema_version=1,version=version,source_sha256=fingerprint,model='ridge' if wage else 'xgboost',estimator_method=method,
            kind=kind,units='percent' if kind=='wage' else 'ratio',target_rate='quarterly_annualized' if kind=='wage' else 'level',
            as_of=as_of,as_of_month=str(dates[-1]),target_period=periods[-1],forecast_horizon_months=None if kind=='wage' else 3,
            benchmark=rows[-1]['benchmark'],benchmark_source=benchmark_source if kind=='wage' else dict(value=1),
            value=rows[-1]['value'],position=rows[-1]['position'],scale=scale,history=rows,
            methodology=wage_ridge.DESCRIPTION if wage else 'Expanding-window XGBoost with all dashboard labor indicators and 12 monthly lags. Historical readings use revised data and approximate release lags, not real-time vintages.')
        if wage:
            public.update(contributions=terms,wage_components=components)
        else:
            public['contributions']=labor_terms(model,active,X[-1:],features,value)
        cutoff=str(dates[-1]-12)
        state.update(signature=signature,history=[dict(date=k,value=v) for k,v in sorted(history.items())],stable_cutoff=cutoff,stable_sha256=stable_digest(model_data,cutoff),diagnostics=diagnostic,predictors=specs)
        atomic_json(state_path,state);atomic_json(output,public);reports[kind]=public
        print(json.dumps(dict(kind=kind,value=public['value'],benchmark=public['benchmark'],target=public['target_period'],checks=diagnostic)),flush=True)
    return reports


def fetch_bls_productivity():
    bulk=csv.DictReader(StringIO(fetch(PRODUCTIVITY_BLS_HISTORY).decode()),delimiter='\t')
    observations={}
    for row in bulk:
        row={key.strip():value.strip() for key,value in row.items() if key and value}
        if row.get('series_id')==PRODUCTIVITY_BLS_ID and row['period'] in {'Q01','Q02','Q03','Q04'}:
            observations[row['year'],row['period']]=float(row['value'])
    # The API can carry revisions newer than the bulk file, including historical ones.
    year=datetime.now(ZoneInfo('America/New_York')).year
    response=json.loads(fetch(f'{PRODUCTIVITY_BLS_RECENT}?startyear={year-9}&endyear={year}'))
    if response['status']!='REQUEST_SUCCEEDED':
        raise ValueError(f"BLS productivity API failed: {response.get('message')}")
    recent=next(row['data'] for row in response['Results']['series'] if row['seriesID']==PRODUCTIVITY_BLS_ID)
    updates={(row['year'],row['period']):float(row['value'])
             for row in recent if row['period'] in {'Q01','Q02','Q03','Q04'}}
    if not observations.keys() & updates.keys() or max(updates)<max(observations):
        raise ValueError('Recent BLS productivity observations do not connect to the published history')
    observations.update(updates)
    quarters=sorted(observations)
    expected=pd.period_range('1947Q1',quarters[-1][0]+'Q'+quarters[-1][1][-1],freq='Q')
    if quarters!=[(str(q.year),f'Q{q.quarter:02d}') for q in expected] or not all(
            np.isfinite(value) and value>0 for value in observations.values()):
        raise ValueError('Incomplete BLS productivity index history')
    out=StringIO()
    writer=csv.writer(out,lineterminator='\n')
    writer.writerow(('observation_date','OPHNFB'))
    for quarter,(year,period) in zip(expected,quarters):
        writer.writerow((quarter.start_time.date(),observations[year,period]))
    return out.getvalue().encode()


def fetch_productivity():
    # Keep both FRED requests for the same full OPHNFB history.
    urls = (PRODUCTIVITY_URL, PRODUCTIVITY_URL + "&cosd=1947-01-01")
    delays = (5, 15, 30, 60)
    attempts = len(delays) + 1
    bls_error = None
    for attempt in range(attempts):
        try:
            return fetch(urls[attempt % len(urls)])
        except (HTTPError, URLError, TimeoutError, ConnectionError) as error:
            if isinstance(error, HTTPError) and error.code not in (403, 429, 500, 502, 503, 504):
                raise
            if isinstance(error, HTTPError):error.close()
            if bls_error is None:
                try:
                    raw=fetch_bls_productivity()
                    print('Using the BLS productivity index directly after FRED download failed.',flush=True)
                    return raw
                except (OSError, ValueError, KeyError, StopIteration) as fallback_error:
                    bls_error=fallback_error
                    print(f'BLS productivity download unavailable: {fallback_error}',flush=True)
            if attempt + 1 == attempts:
                raise RuntimeError(
                    f"FRED OPHNFB productivity download failed after {attempts} attempts: {error}; BLS: {bls_error}"
                ) from error
            delay = delays[attempt]
            print(f"FRED OPHNFB failed ({error}) on attempt {attempt + 1}/{attempts}; "
                  f"retrying in {delay} seconds.", flush=True)
            sleep(delay)


def run(rebuild=False,output_dir=None):
    if sys.platform!='linux' and output_dir is None:raise RuntimeError('Production barometers are fitted in GitHub Linux; use a scratch --output-dir locally.')
    destination=Path(output_dir) if output_dir else ROOT
    (destination/'automation').mkdir(parents=True,exist_ok=True)
    as_of=datetime.now(ZoneInfo('America/New_York')).date().isoformat()
    data=json.loads((ROOT/'labor-data.json').read_text(encoding='utf-8'))
    version=json.loads((ROOT/'labor-manifest.json').read_text(encoding='utf-8'))['version']
    productivity_raw=fetch_productivity()
    return build(data,version,as_of,productivity_raw,destination,rebuild)


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--rebuild',action='store_true');p.add_argument('--output-dir',type=Path)
    args=p.parse_args();run(args.rebuild,args.output_dir)
