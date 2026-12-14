"""Monthly-origin GDP nowcasts with release-lag masks and chronological checks.

Historical exercises use revised observations and approximate publication lags,
not archived real-time vintages. Never use an unreleased GDP label in training.
"""
from pathlib import Path
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
from io import BytesIO
import argparse, hashlib, json, sys
import numpy as np
import pandas as pd
from sklearn.model_selection import TimeSeriesSplit
from xgboost import XGBRegressor
from threadpoolctl import threadpool_limits
from spending import fetch
from source_releases import day, text, match
from barometer import atomic_json
from model_input_order import ordered_snapshot
import gdp_survey

ROOT=Path(__file__).resolve().parents[1]
POTENTIAL_URL='https://fred.stlouisfed.org/graph/fredgraph.csv?id=GDPPOT'
POTENTIAL_PAGE='https://fred.stlouisfed.org/series/GDPPOT'
METHOD='xgboost-direct-nowcast-consensus-v1'
CONSENSUS_ID='gdp_survey_consensus'
EXCLUDED_TRAINING_YEARS=(2020,)
NEXT_QUARTER_METHOD='xgboost-direct-next-quarter-gdp-v1'
GRID=[dict(max_depth=d,reg_lambda=r) for d in (2,3) for r in (10,50)]
PARAMETERS=dict(n_estimators=200,learning_rate=.04,min_child_weight=10,
    subsample=.8,colsample_bytree=.5,reg_alpha=1,max_bin=64,
    tree_method='hist',objective='reg:squarederror',n_jobs=2,random_state=20261201,verbosity=0)

def publication_lag(s):
    if s['source']=='Census · Manufacturing constraints':return 3
    if s['frequency']=='Quarterly':
        return 2 if s['source'].startswith(('BLS','SF Fed')) else 1
    if s['id'].startswith(('real_manufacturing_','nominal_manufacturing_')):return 2
    if s.get('observation_schedule')=='beige_book':return 0
    if s['source'].startswith(('Michigan','Philadelphia','SF Fed')):return 0
    if s['id'].startswith('epu'):return 1
    return 1

def validate_input_vintage(data,as_of):
    now=pd.Period(as_of,freq='M');lookup={s['id']:s for s in data['series']}
    for key,limit in [('real_pce',4),('industrial_production',3),('real_gdp',7)]:
        if key not in lookup or now.ordinal-pd.Period(lookup[key]['through'],freq='M').ordinal>limit:
            raise ValueError('Nowcast input is stale: '+key)


def target_series(data):
    dates=pd.PeriodIndex(data['dates'],freq='M')
    gdp=next(s for s in data['series'] if s['id']=='real_gdp')
    rates=pd.Series(gdp['rates']['three'],index=dates,dtype=float).dropna()
    if any(rates.index.month%3):raise ValueError('GDP targets must be quarterly')
    return pd.Series(rates.to_numpy(),index=rates.index.asfreq('Q-DEC'))

def quarter_momentum(levels,dates,lag):
    """Available current-quarter mean versus the completed previous quarter."""
    values=np.full(len(dates),np.nan)
    for i,origin in enumerate(dates):
        cutoff=origin-(min(lag,1) if i==len(dates)-1 else lag)
        known=levels.loc[:cutoff].dropna()
        q=origin.asfreq('Q-DEC')
        current=known[known.index.asfreq('Q-DEC')==q]
        previous=known[known.index.asfreq('Q-DEC')==q-1]
        if len(current) and len(previous)==3 and previous.mean()>0:
            values[i]=100*((current.mean()/previous.mean())**4-1)
    return values

def dataset(data,as_of,predictor_order=None,*,quarters_ahead=0,surveys=None):
    dates=pd.period_range('1959-01',pd.Period(as_of,freq='M'),freq='M')
    source_dates=pd.PeriodIndex(data['dates'],freq='M')
    bases=[];names=[];specs=[]
    # Source refreshes can reorder records without changing any indicator.
    # Preserve trained feature positions; actual additions/removals still reach
    # the specification check and require a deliberate history rebuild.
    inputs={**data,'series':[s for s in data['series'] if not s.get('dashboard_only')]}
    for s in ordered_snapshot(inputs,predictor_order)['series']:
        lag=publication_lag(s);limit=7 if s['frequency']=='Quarterly' else 4
        # Housing quantities enter as year-over-year growth, with twelve monthly lags.
        housing_growth=s['id'] in ('housing_starts','housing_permits','housing_under_construction','housing_completions')
        choices=['year'] if housing_growth else ['reported'] if 'reported' in s['rates'] else ['three','year'] if s['frequency']=='Quarterly' else ['monthly','year']
        for rate in choices:
            raw=pd.Series(s['rates'][rate],index=source_dates,dtype=float).reindex(dates)
            # A delayed quarterly reading is a released value carried forward,
            # never an interpolated observation of the current quarter.
            released=raw.shift(lag).ffill(limit=limit)
            # The live ragged edge uses only actually published snapshot values.
            # Historical origins remain masked by the configured release delay.
            finite=raw.loc[:dates[-1]-(1 if lag else 0)].dropna()
            if len(finite) and dates[-1].ordinal-finite.index[-1].ordinal<=limit:
                released.iloc[-1]=finite.iloc[-1]
            bases.append(released.to_numpy());names.append(s['id']+':'+rate)
        if s['frequency']=='Monthly' and s.get('levels') is not None and 'reported' not in s['rates'] and not housing_growth:
            levels=pd.Series(s['levels'],index=source_dates,dtype=float).reindex(dates)
            bases.append(quarter_momentum(levels,dates,lag));names.append(s['id']+':quarter_to_date')
        specs.append(dict(id=s['id'],name=s['provider_name'] if s.get('provider_name') else s['name'],rates=choices,publication_lag_months=lag))
    base=np.column_stack(bases);blocks=[];features=[]
    for lag in range(13):
        block=np.full_like(base,np.nan)
        if lag:block[lag:]=base[:-lag]
        else:block[:]=base
        blocks.append(block);features.extend(name+':lag'+str(lag) for name in names)
    X=np.column_stack(blocks+[np.array((dates.month-1)%3+1,dtype=float)[:,None]])
    features.append('month_of_quarter')
    if surveys is not None:
        consensus,_=gdp_survey.nowcast_consensus(surveys,dates,as_of)
        X=np.column_stack([X,consensus])
        features.append(CONSENSUS_ID)
        specs.append(dict(id=CONSENSUS_ID,name='Survey consensus for current-quarter GDP growth',
                          rates=['annualized growth'],publication_lag_months=0))
    quarters=dates.asfreq('Q-DEC')+quarters_ahead;targets=target_series(data)
    y=targets.reindex(quarters).to_numpy()
    availability=quarters.asfreq('M','end')+1
    return dates,X,y,availability,features,specs

def training_indices(dates,y,availability,origin,excluded_target_years=()):
    target_years=(availability-1).asfreq('Q-DEC').year
    return np.flatnonzero((dates>=pd.Period('1985-01',freq='M')) & (dates<dates[origin]) &
                          (availability<=dates[origin]) & np.isfinite(y) &
                          ~np.isin(target_years,excluded_target_years))

def fit(X,y,parameters):
    active=np.isfinite(X).sum(axis=0)>=36
    if active.sum()<10:raise ValueError('Insufficient activity features')
    # Fit quarterly GDP growth itself, with no regression offset or base margin.
    model=XGBRegressor(**PARAMETERS,**parameters,base_score=float(np.mean(y)))
    model.fit(X[:,active],y)
    return model,active


def predict(model,active,X):
    return model.predict(X[:,active])


def tune(X,y,availability,dates):
    losses=[]
    for params in GRID:
        scores=[]
        for train,test in TimeSeriesSplit(n_splits=3,test_size=36,gap=3).split(X):
            train=train[availability[train]<=dates[test[0]]]
            model,active=fit(X[train],y[train],params)
            predictions=predict(model,active,X[test])
            # Score by quarter rather than treating repeated quarterly outcomes
            # as independent observations.
            q=pd.DataFrame(dict(pred=predictions,actual=y[test]),index=dates[test].asfreq('Q-DEC')).groupby(level=0).mean()
            scores.append(float(np.mean((q.pred-q.actual)**2)))
        losses.append(dict(parameters=params,rmse=float(np.sqrt(np.mean(scores)))))
    return min(losses,key=lambda r:r['rmse'])['parameters'],losses

def potential(raw,metadata):
    frame=pd.read_csv(BytesIO(raw),na_values=['.'])
    if list(frame.columns)!=['observation_date','GDPPOT']:raise ValueError('CBO potential GDP schema changed')
    q=pd.DatetimeIndex(pd.to_datetime(frame.observation_date,errors='raise')).to_period('Q-DEC')
    values=pd.Series(pd.to_numeric(frame.GDPPOT,errors='raise').to_numpy(),index=q).dropna()
    if values.empty or values.index.has_duplicates or not values.index.is_monotonic_increasing or (values<=0).any():raise ValueError('Invalid CBO potential GDP')
    if not values.index.equals(pd.period_range(values.index[0],values.index[-1],freq='Q-DEC')):raise ValueError('CBO potential GDP gaps')
    updated=metadata['updated'] if isinstance(metadata,dict) else day(text(match(r'class="series-meta-updated-date">([^<]+)',metadata)))
    if updated>datetime.now(timezone.utc).date().isoformat():raise ValueError('Future CBO update date')
    growth=((values/values.shift(1))**4-1)*100
    return dict(updated=updated,url=metadata['url'] if isinstance(metadata,dict) else POTENTIAL_PAGE,
                growth={str(k):float(v) for k,v in growth.dropna().items()})

def load_potential():
    from cbo_economic import csv
    raw,metadata=csv('GDPPOT')
    return potential(raw,metadata)

def dial_position(value,benchmark,scale):
    gap=value-benchmark
    if not scale['min_gap']<0<scale['max_gap']:raise ValueError('Invalid activity dial bounds')
    return float(np.clip(.5+.5*gap/(scale['max_gap'] if gap>=0 else -scale['min_gap']),0,1))

def diagnostics(history,y,dates,features,model,active):
    observed={str(d):v for d,v in zip(dates,y) if np.isfinite(v)}
    rows=[dict(date=row['date'],pred=row['value'],actual=observed[row['date']]) for row in history if row['date'] in observed and int(row['date'][-2:])%3==0]
    f=pd.DataFrame(rows)
    scores={}
    for label,part in [('all',f),('excluding_2020',f[~f.date.str.startswith('2020')])]:
        scores[label]=dict(quarters=len(part),rmse=float(np.sqrt(np.mean((part.pred-part.actual)**2))),mae=float(np.mean(np.abs(part.pred-part.actual))))
    grouped={}
    for name,gain in zip(np.array(features)[active],model.feature_importances_):
        key=name.split(':')[0];grouped[key]=grouped.get(key,0)+float(gain)
    return dict(quarter_end_backtest=scores,importance=sorted([dict(id=k,gain=v) for k,v in grouped.items()],key=lambda x:-x['gain']),
        interpretation='Retrospective expanding-window checks with revised data and approximate release lags; not a real-time-vintage backtest.')

def run(rebuild=False,output_dir=None,*,quarters_ahead=0):
    if sys.platform!='linux' and output_dir is None:
        raise RuntimeError('Production nowcasts are fitted in the GitHub Linux workflow. Use --output-dir with a scratch directory for local research.')
    destination=Path(output_dir) if output_dir is not None else ROOT
    (destination/'automation').mkdir(parents=True,exist_ok=True)
    as_of=datetime.now(ZoneInfo('America/New_York')).date().isoformat()
    raw=(ROOT/'spending-data.json').read_bytes();data=json.loads(raw)
    validate_input_vintage(data,as_of)
    version=json.loads((ROOT/'spending-manifest.json').read_text(encoding='utf8'))['version']
    cbo=load_potential()
    forecast=quarters_ahead==1
    method=NEXT_QUARTER_METHOD if forecast else METHOD
    quarter=str(pd.Period(as_of,freq='Q-DEC')+quarters_ahead)
    if quarter not in cbo['growth']:raise ValueError('CBO potential-growth benchmark unavailable for '+quarter)
    source_hash=hashlib.sha256(raw+json.dumps(cbo,sort_keys=True).encode()+Path(__file__).read_bytes())
    surveys=None
    excluded_years=()
    if not forecast:
        survey_raw={name:fetch(url) for name,url in gdp_survey.SURVEY_URLS.items()}
        surveys=gdp_survey.survey_history(survey_raw,horizons=(0,1))
        for survey_file in survey_raw.values():source_hash.update(survey_file)
        source_hash.update(Path(gdp_survey.__file__).read_bytes())
        excluded_years=EXCLUDED_TRAINING_YEARS
    fingerprint=source_hash.hexdigest()
    output=destination/('gdp-forecast.json' if forecast else 'activity-barometer.json')
    state_path=destination/'automation'/('gdp-forecast-state.json' if forecast else 'activity-barometer-state.json')
    old=json.loads(output.read_text(encoding='utf8')) if output.exists() else {}
    if not rebuild and old.get('source_sha256')==fingerprint and old.get('as_of')==as_of:return old
    state=json.loads(state_path.read_text(encoding='utf8')) if state_path.exists() and not rebuild else {}
    order=[s['id'] for s in state.get('predictors',[]) if s['id']!=CONSENSUS_ID]
    dates,X,y,availability,features,specs=dataset(data,as_of,order,quarters_ahead=quarters_ahead,surveys=surveys)
    if state and state.get('method')!=method:
        raise ValueError('Activity model specification changed; rebuild history before publishing')
    signature=hashlib.sha256(json.dumps(dict(method=method,parameters=PARAMETERS,grid=GRID,features=features,
        predictors=[{k:s[k] for k in ('id','rates','publication_lag_months')} for s in specs]),sort_keys=True).encode()).hexdigest()
    if state and state.get('specification_sha256',signature)!=signature:
        raise ValueError('Activity predictors or parameters changed; rebuild history before publishing')
    history={row['date']:row['value'] for row in state.get('history',[])}
    with threadpool_limits(limits=2):
        if not state:
            initial=dates.get_loc('2005-01');ix=training_indices(dates,y,availability,initial,excluded_years)
            params,validation=tune(X[ix],y[ix],availability[ix],dates[ix])
            state=dict(method=method,parameters=params,initial_validation=validation,history=[])
        origins=[i for i,d in enumerate(dates) if str(d)>max(history,default='2004-12') or i==len(dates)-1]
        for origin in origins:
            ix=training_indices(dates,y,availability,origin,excluded_years)
            if len(ix)<180:raise ValueError('Insufficient observable GDP training history')
            model,active=fit(X[ix],y[ix],state['parameters'])
            pred=float(predict(model,active,X[origin:origin+1])[0])
            if not np.isfinite(pred):raise ValueError('Nonfinite GDP prediction')
            history[str(dates[origin])]=pred
            if len(history)%36==0:print('Activity history: '+str(dates[origin]),flush=True)
    rows=[]
    for date,value in sorted(history.items()):
        target=str(pd.Period(date,freq='Q-DEC')+quarters_ahead)
        rows.append(dict(date=date,value=value,benchmark=cbo['growth'][target],
                         **({'target_period':target} if forecast else {})))
    gaps=[r['value']-r['benchmark'] for r in rows]
    scale=state.get('scale') or dict(min_gap=min(gaps),max_gap=max(gaps))
    for row in rows:row['position']=dial_position(row['value'],row['benchmark'],scale)
    report=diagnostics(rows,y,dates,features,model,active)
    public=dict(schema_version=1,version=version,source_sha256=fingerprint,model='xgboost',estimator_method=method,units='percent',target_rate='quarterly_annualized',
        as_of=as_of,as_of_month=str(dates[-1]),target_quarter=quarter,benchmark=cbo['growth'][quarter],benchmark_source=cbo,
        value=rows[-1]['value'],position=rows[-1]['position'],scale=scale,history=rows,
        methodology=('Next-quarter' if forecast else 'Current-quarter')+' real GDP growth, quarter-on-quarter annualized. '
        'XGBoost directly predicts GDP growth from dashboard indicators and 12 monthly lags. '
        'Historical estimates use revised data with approximate release lags.')
    if forecast:
        public['kind']='next_quarter_gdp'
    else:
        _,consensus=gdp_survey.nowcast_consensus(surveys,dates[-1:],as_of)
        if consensus is None or not np.isfinite(consensus.consensus):
            raise ValueError('No published survey consensus for the current quarter')
        public.update(consensus=float(consensus.consensus),consensus_release=consensus.released.isoformat(),
                      excluded_training_target_years=list(excluded_years),
                      methodology='XGBoost directly predicts annualized current-quarter GDP growth with survey '
                                  'consensus as an input and excludes 2020 GDP outcomes from training. '
                                  'Historical dashboard indicators use revised data with approximate release lags.')
    state.update(specification_sha256=signature,history=[dict(date=k,value=v) for k,v in sorted(history.items())],scale=scale,predictors=specs,diagnostics=report)
    atomic_json(destination/'automation/activity-potential.json',cbo)
    atomic_json(state_path,state);atomic_json(output,public)
    print(json.dumps(dict(value=public['value'],quarter=quarter,potential=public['benchmark'],parameters=state['parameters'],checks=report['quarter_end_backtest'],top_indicators=report['importance'][:6])),flush=True)
    return public

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--rebuild',action='store_true');p.add_argument('--output-dir',type=Path)
    p.add_argument('--next-quarter',action='store_true')
    args=p.parse_args();run(args.rebuild,args.output_dir,quarters_ahead=int(args.next_quarter))
