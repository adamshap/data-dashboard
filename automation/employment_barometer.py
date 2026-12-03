"""Payroll first-release nowcasts and a published-projection breakeven benchmark."""
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
from io import BytesIO
from urllib.parse import urljoin
import argparse, hashlib, html, json, re, sys, zipfile
import numpy as np
import pandas as pd
from threadpoolctl import threadpool_limits
from sklearn.model_selection import TimeSeriesSplit
from xgboost import XGBRegressor
from activity_barometer import fit, predict, dial_position, PARAMETERS, GRID
from labor_barometers import publication_lag, stable_digest
from spending import fetch
from source_releases import day, text, match
from barometer import atomic_json
from payroll_consensus import refresh as refresh_consensus, values as consensus_values, FEATURE as CONSENSUS_FEATURE, METHOD as CONSENSUS_METHOD
from model_input_order import ordered_snapshot

ROOT=Path(__file__).resolve().parents[1]
CBO_PAGE='https://www.cbo.gov/data'
CBO_URL='https://www.cbo.gov/system/files/2026-02/55022-2026-02-Historical-Economic-Data.zip'
FIRST_URL='https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/real-time-data/data-files/xlsx/employ_level_first_second_third.xlsx'
METHOD='xgboost-payroll-first-v1'
HUBER_SCALE=100.0


def first_releases(raw):
    # Some official workbooks have invalid core timestamp metadata.
    # Removing that metadata leaves every numeric cell and worksheet intact.
    source=zipfile.ZipFile(BytesIO(raw)); cleaned=BytesIO()
    with zipfile.ZipFile(cleaned,'w') as output:
        for name in source.namelist():
            if name!='docProps/core.xml':output.writestr(name,source.read(name))
    cleaned.seek(0)
    table=pd.read_excel(cleaned,sheet_name='DATA',header=4)
    if list(table.columns[:2])!=['Date','First']:raise ValueError('Payroll first-release schema changed')
    table=table[table.Date.astype(str).str.fullmatch(r'\d{4}:\d{2}')].copy()
    index=pd.PeriodIndex(table.Date.str.replace(':','-',regex=False),freq='M')
    values=pd.Series(pd.to_numeric(table.First,errors='raise').to_numpy(),index=index).dropna()
    if values.index.has_duplicates or not values.index.is_monotonic_increasing:raise ValueError('Invalid payroll targets')
    return values


def cbo_projection(raw):
    archive=zipfile.ZipFile(BytesIO(raw))
    files=[n for n in archive.namelist() if n.startswith('Quarterly_') and n.endswith('.csv')]
    if len(files)!=1:raise ValueError('CBO quarterly file unavailable')
    table=pd.read_csv(BytesIO(archive.read(files[0])))
    required=['potential_lf','noncyclical_rate_of_unemployment']
    table=table[['date']+required].copy()
    table.index=pd.PeriodIndex(table['date'].str.upper(),freq='Q-DEC').asfreq('M','end')
    table=table[required].apply(pd.to_numeric,errors='raise').dropna()
    if table.index.has_duplicates or not table.index.is_monotonic_increasing:raise ValueError('CBO quarter ordering changed')
    if (table.potential_lf<=0).any() or not table.noncyclical_rate_of_unemployment.between(0,30).all():
        raise ValueError('Invalid CBO labor projection')
    # Interpolate a published quarterly projection, never future observed employment.
    monthly=table.reindex(pd.period_range(table.index[0],table.index[-1],freq='M')).interpolate(limit_area='inside')
    return monthly


def benchmark(data,dates,periods,projection):
    source_dates=pd.PeriodIndex(data['dates'],freq='M')
    lookup={s['id']:s for s in data['series']}
    payroll=pd.Series(lookup['payems']['levels'],index=source_dates,dtype=float)
    household=pd.Series(lookup['ce16ov']['levels'],index=source_dates,dtype=float)
    # Trailing coverage ratio adjusts the people-based benchmark to payroll jobs.
    ratio=(payroll/household.where(household>0)).rolling(12,min_periods=9).mean()
    growth=projection.potential_lf.diff()*1000
    employed_share=1-projection.noncyclical_rate_of_unemployment/100
    base=growth*employed_share
    values=[]
    for origin,target in zip(dates,periods):
        known=ratio.loc[:origin-2].dropna()
        if known.empty or target not in base.index:values.append(np.nan)
        else:values.append(float(base.loc[target]*known.iloc[-1]))
    return pd.Series(values,index=dates)


def inputs(data,as_of,predictor_order=None):
    data=ordered_snapshot(data,predictor_order)
    dates=pd.period_range('1985-01',pd.Period(as_of,freq='M'),freq='M')
    source_dates=pd.PeriodIndex(data['dates'],freq='M')
    bases=[];names=[];specs=[]
    for series in data['series']:
        # Historical origins are just before the next month's payroll release.
        # A two-month minimum prevents the target month's payroll release leaking in.
        lag=max(2,publication_lag(series))
        rates=['reported'] if 'reported' in series['rates'] else ['three','year'] if series['frequency']=='Quarterly' else ['monthly','year']
        for rate in rates:
            raw=pd.Series(series['rates'][rate],index=source_dates,dtype=float).reindex(dates)
            limit=5 if series['frequency']=='Quarterly' else 2
            released=raw.shift(lag).ffill(limit=limit)
            # Only actual published observations in the saved snapshot enter the live row.
            live=raw.dropna()
            if len(live) and dates[-1].ordinal-live.index[-1].ordinal<=limit+lag:released.iloc[-1]=live.iloc[-1]
            bases.append(released.to_numpy());names.append(series['id']+':'+rate)
        specs.append(dict(id=series['id'],rates=rates,publication_lag_months=lag))
    base=np.column_stack(bases);blocks=[];features=[]
    for lag in range(13):
        block=np.full_like(base,np.nan)
        if lag:block[lag:]=base[:-lag]
        else:block[:]=base
        blocks.append(block);features.extend(name+':lag'+str(lag) for name in names)
    return dates,np.column_stack(blocks),features,specs


def load_cbo(previous):
    url=previous.get('url',CBO_URL)
    raw=None
    try:
        page=fetch(CBO_PAGE).decode('utf8')
        links=[urljoin(CBO_PAGE,html.unescape(x)) for x in re.findall(r'href=["\']([^"\']+)',page)
            if 'Historical-Economic-Data.zip' in x]
        if links:url=max(links,key=lambda x:re.findall(r'20\d{2}-\d{2}',x)[0])
    except Exception as error:
        print('CBO index retry: '+str(error),flush=True)
        # FRED republishes CBO's noncyclical unemployment series and identifies
        # its latest update. The current CBO archive uses a dated, stable filename.
        try:
            page=fetch('https://fred.stlouisfed.org/series/NROU').decode('utf8')
            vintage=day(text(match(r'class="series-meta-updated-date">([^<]+)',page)))[:7]
            if vintage>re.search(r'(20\d{2}-\d{2})',url).group(1):
                candidate=f'https://www.cbo.gov/system/files/{vintage}/55022-{vintage}-Historical-Economic-Data.zip'
                candidate_raw=fetch(candidate)
                cbo_projection(candidate_raw)
                url,raw=candidate,candidate_raw
        except Exception as candidate_error:
            print('CBO new-vintage discovery retry: '+str(candidate_error)+'; checking last published archive',flush=True)
    raw=raw if raw is not None else fetch(url)
    projection=cbo_projection(raw)
    vintage=re.search(r'(20\d{2}-\d{2})',url).group(1)
    return raw,projection,dict(url=url,vintage=vintage,checked_at=datetime.now(ZoneInfo('America/New_York')).date().isoformat(),
        description='Dashboard estimate based on CBO potential labor force and noncyclical unemployment, adjusted using a trailing 12-month payroll/household employment ratio.')


def payroll_fit(X,y,parameters):
    active=np.isfinite(X).sum(axis=0)>=36
    if active.sum()<10:raise ValueError('Insufficient payroll predictors')
    parameters={**PARAMETERS,**parameters,'objective':'reg:pseudohubererror',
        'huber_slope':HUBER_SCALE,'base_score':float(np.median(y))}
    model=XGBRegressor(**parameters)
    model.fit(X[:,active],y)
    return model,active


def tune_payroll(X,y,availability,dates):
    losses=[]
    for parameters in GRID:
        errors=[]
        for train,test in TimeSeriesSplit(n_splits=3,test_size=18,gap=5).split(X):
            train=train[availability[train]<=dates[test[0]]]
            model,active=payroll_fit(X[train],y[train],parameters)
            values=predict(model,active,X[test])
            errors.extend(np.abs(values-y[test]).tolist())
        losses.append(dict(parameters=parameters,mae=float(np.mean(errors))))
    return min(losses,key=lambda row:row['mae'])['parameters'],losses


def forecast_periods(dates,payroll_through,first_through=None):
    latest=max(pd.Period(payroll_through,freq='M'),pd.Period(first_through or payroll_through,freq='M'))
    if latest>=dates[-1]:raise ValueError('Payroll target month is already in the saved inputs')
    if dates[-1].ordinal-latest.ordinal>3:raise ValueError('Stale payroll snapshot')
    historical=dates-1
    return pd.PeriodIndex([*historical[:-1],latest+1],freq='M')


def run(destination=None):
    if sys.platform!='linux' and destination is None:raise RuntimeError('Use a scratch destination for local research')
    destination=Path(destination) if destination else ROOT
    (destination/'automation').mkdir(parents=True,exist_ok=True)
    now=datetime.now(ZoneInfo('America/New_York'))
    as_of=now.date().isoformat()
    data=json.loads((ROOT/'labor-data.json').read_text(encoding='utf8'))
    path=destination/'automation/employment-barometer-state.json'
    state=json.loads(path.read_text()) if path.exists() else {}
    data=ordered_snapshot(data,[s['id'] for s in state.get('predictors',[]) if not s.get('model_only')])
    version=json.loads((ROOT/'labor-manifest.json').read_text())['version']
    old_path=destination/'employment-barometer.json'
    old=json.loads(old_path.read_text()) if old_path.exists() else {}
    cbo_raw,projection,source=load_cbo(old.get('benchmark_source',{}))
    targets=first_releases(fetch(FIRST_URL))
    dates,X,features,specs=inputs(data,as_of)
    payroll=next(s for s in data['series'] if s['id']=='payems')
    latest=pd.Period(payroll['through'],freq='M')
    periods=forecast_periods(dates,payroll['through'],str(targets.index[-1]))
    consensus_path=destination/'automation/payroll-consensus.json'
    consensus_seed=consensus_path if consensus_path.exists() else ROOT/'automation/payroll-consensus.json'
    consensus=refresh_consensus(json.loads(consensus_seed.read_text()),str(periods[-1]),now)
    survey=consensus_values(consensus,dates,periods,now)
    X=np.column_stack([X,survey]);features.append(CONSENSUS_FEATURE)
    specs.append(dict(id='payroll_consensus',model_only=True,rates=['monthly_change'],lags=[0],units='thousands'))
    # New live survey readings only require the live fit. A historical correction
    # invalidates cached history so every stored forecast uses the same inputs.
    consensus_history_hash=hashlib.sha256(pd.Series(survey[:-1],index=dates[:-1]).to_json().encode()).hexdigest()
    if latest.ordinal-targets.index[-1].ordinal>2:raise ValueError('First-release payroll archive is stale')
    y=targets.reindex(periods).to_numpy()
    availability=periods+2
    references=benchmark(data,dates,periods,projection)
    if not np.isfinite(references.iloc[-1]):raise ValueError('Breakeven estimate unavailable')
    signature=hashlib.sha256(json.dumps(dict(method=METHOD,consensus_method=CONSENSUS_METHOD,features=features,specs=specs,parameters=PARAMETERS,grid=GRID,objective="reg:pseudohubererror",huber_scale=HUBER_SCALE),sort_keys=True).encode()).hexdigest()
    target_hash=hashlib.sha256(targets.to_json().encode()).hexdigest()
    if state and (state.get('signature')!=signature or state.get('target_sha256')!=target_hash or state.get('consensus_history_sha256')!=consensus_history_hash or
            state.get('stable_sha256')!=stable_digest(data,state['stable_cutoff'])):
        state={}
    history={row['date']:row['value'] for row in state.get('history',[])}
    with threadpool_limits(limits=2):
        if not state:
            origin=dates.get_loc('2010-01')
            train=np.flatnonzero((dates<dates[origin])&(availability<=dates[origin])&np.isfinite(y))
            parameters,validation=tune_payroll(X[train],y[train],availability[train],dates[train])
            state=dict(parameters=parameters,validation=validation)
        origins=[i for i,d in enumerate(dates) if str(d)>max(history,default='2009-12') or i==len(dates)-1]
        for origin in origins:
            train=np.flatnonzero((dates<dates[origin])&(availability<=dates[origin])&np.isfinite(y))
            training=X[train].copy()
            # An unpublished survey means a labor-indicator-only fit, rather
            # than a stale survey or an uncalibrated missing-value branch.
            if not np.isfinite(survey[origin]):training[:,-1]=np.nan
            model,active=payroll_fit(training,y[train],state['parameters'])
            value=float(predict(model,active,X[origin:origin+1])[0])
            if not np.isfinite(value):raise ValueError('Nonfinite payroll nowcast')
            history[str(dates[origin])]=value
            if len(history)%24==0:print('Employment history: '+str(dates[origin]),flush=True)
    rows=[dict(date=k,value=v,benchmark=float(references.loc[k]),target_period=str(periods[dates.get_loc(k)])) for k,v in sorted(history.items())]
    if any(not np.isfinite(r['benchmark']) for r in rows):raise ValueError('Historical breakeven missing')
    gaps=[r['value']-r['benchmark'] for r in rows]
    scale=dict(min_gap=min(gaps),max_gap=max(gaps))
    for row in rows:row['position']=dial_position(row['value'],row['benchmark'],scale)
    valid=[(r,y[dates.get_loc(r['date'])]) for r in rows if np.isfinite(y[dates.get_loc(r['date'])])]
    errors=np.array([r['value']-actual for r,actual in valid])
    diagnostics=dict(months=len(valid),mae=float(np.abs(errors).mean()),rmse=float(np.sqrt(np.mean(errors**2))),
        historical_inputs='Revised indicators with approximate release lags; outcome is the first-release payroll change.',
        benchmark='Historical midpoints use the latest available CBO projection vintage.')
    fingerprint=hashlib.sha256(json.dumps(data,sort_keys=True).encode()+cbo_raw+targets.to_json().encode()+pd.Series(survey,index=dates).to_json().encode()+Path(__file__).read_bytes()).hexdigest()
    public=dict(schema_version=1,version=version,source_sha256=fingerprint,model='xgboost',estimator_method=METHOD,objective='reg:pseudohubererror',huber_scale_thousands=HUBER_SCALE,
        kind='employment',units='thousands',target_rate='monthly_change',as_of=as_of,as_of_month=str(dates[-1]),
        target_period=str(periods[-1]),target_source=dict(url=FIRST_URL,through=str(targets.index[-1])),benchmark=rows[-1]['benchmark'],benchmark_source=source,value=rows[-1]['value'],
        position=rows[-1]['position'],scale=scale,history=rows,
        methodology='Robust-loss XGBoost predicts first-release monthly payroll growth from labor indicators and 12 lags, plus payroll survey consensus when available. Consensus is a model-only input. The midpoint is a dashboard CBO-based breakeven estimate. Historical predictors are revised data with approximate release lags; historical calendar forecasts are not independently timestamped survey vintages.')
    cutoff=str(dates[-1]-12)
    gain=model.get_booster().get_score(importance_type='total_gain')
    survey_gain=gain.get('f'+str(int(active.sum())-1),0.) if active[-1] else 0.
    state.update(signature=signature,target_sha256=target_hash,consensus_history_sha256=consensus_history_hash,consensus_used=bool(np.isfinite(survey[-1])),consensus_gain_share=float(survey_gain/max(sum(gain.values()),1e-12)),stable_cutoff=cutoff,stable_sha256=stable_digest(data,cutoff),
        history=[dict(date=k,value=v) for k,v in sorted(history.items())],diagnostics=diagnostics,predictors=specs)
    atomic_json(consensus_path,consensus);atomic_json(path,state);atomic_json(old_path,public)
    print(json.dumps(dict(nowcast=public['value'],breakeven=public['benchmark'],target=public['target_period'],diagnostics=diagnostics)),flush=True)
    return public


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--output-dir',type=Path)
    run(parser.parse_args().output_dir)
