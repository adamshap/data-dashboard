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
from labor_barometers import publication_lag, stable_digest, labor_terms
from spending import fetch
from source_releases import day, text, match
from barometer import atomic_json
from payroll_consensus import refresh as refresh_consensus, values as consensus_values, FEATURE as CONSENSUS_FEATURE, METHOD as CONSENSUS_METHOD
from model_input_order import ordered_snapshot

ROOT=Path(__file__).resolve().parents[1]
CBO_PAGE='https://www.cbo.gov/data'
CBO_URL='https://www.cbo.gov/system/files/2026-02/55022-2026-02-Historical-Economic-Data.zip'
FIRST_URL='https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/real-time-data/data-files/xlsx/employ_level_first_second_third.xlsx'
METHOD='xgboost-payroll-consensus-residual-v2'
HUBER_SCALE=100.0
MIN_SURVEY_TRAIN=108
SCALE_REFERENCE_END='2019-12'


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


MV_URL='https://www.federalreserve.gov/econres/notes/feds-notes/labor-force-growth-breakeven-employment-and-potential-gdp-growth-accessible-20260402.htm'


def refresh_breakeven(cache):
    previous=json.loads(cache.read_text()) if cache.exists() else {}
    try:
        page=fetch(MV_URL).decode('utf8')
        tables=re.findall(r'<table\b[^>]*>.*?</table>',page,re.S|re.I)
        table,=[t for t in tables if 'Breakeven employment growth' in t and 'Lower bound' in t]
        values={}
        for row in re.findall(r'<tr\b[^>]*>(.*?)</tr>',table,re.S|re.I):
            cells=[html.unescape(re.sub('<[^>]*>','',c)).strip() for c in
                   re.findall(r'<t[dh]\b[^>]*>(.*?)</t[dh]>',row,re.S|re.I)]
            if cells and cells[0]=='QDate':
                if cells[1]!='Breakeven employment growth':raise ValueError('Unexpected breakeven column')
                continue
            quarter=cells[0].upper()
            if not re.fullmatch(r'\d{4}Q[1-4]',quarter) or quarter in values:raise ValueError('Invalid quarter')
            values[quarter]=float(cells[1])
        quarters=pd.period_range(min(values),max(values),freq='Q')
        if set(values)!=set(quarters.astype(str)) or previous.keys()-values.keys() or not np.isfinite(list(values.values())).all():
            raise ValueError('Incomplete Fed benchmark')
    except Exception as error:
        if not previous:raise
        print(f'Fed benchmark refresh unavailable; using saved quarters: {error}',flush=True)
        return previous
    atomic_json(cache,values)
    return values


def apply_published_breakeven(references,periods,published):
    for i,month in enumerate(periods):
        quarter=str(month.asfreq('Q'))
        if quarter in published:references.iloc[i]=published[quarter]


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


WEATHER_PAYROLLS_ID='sf_fed_weather_payrolls'


def payroll_predictors(data,predictor_order=None):
    series=[s for s in data['series'] if not s.get('dashboard_only') or s['id']==WEATHER_PAYROLLS_ID]
    ids={s['id'] for s in series}
    # The dashboard already publishes month-to-month changes for these stocks.
    # Keep the original counts in the data for benchmark construction only.
    series=[s for s in series if s['id']+'_change' not in ids]
    return ordered_snapshot({**data,'series':series},predictor_order)['series']


def reported_payroll_feature(series):
    group=series.get('group','')
    unit=series.get('unit')
    if unit in ('hours','weeks','index_level') or series['id']=='ccsa':
        return 'change'
    if unit=='thousands' and not series['id'].endswith('_change') and (
            group.startswith(('Employment · Payroll levels','Employment · Household survey','Unemployment · Levels',
                              'Unemployment · Duration','Vacancies · Job openings'))):
        return 'change'
    return 'reported'


def inputs(data,as_of,predictor_order=None,live_target=None,*,periods_used=None):
    dates=pd.period_range('1985-01',pd.Period(as_of,freq='M'),freq='M')
    source_dates=pd.PeriodIndex(data['dates'],freq='M')
    bases=[];names=[];specs=[]
    for series in payroll_predictors(data,predictor_order):
        # Historical origins are just before the next month's payroll release.
        # A two-month minimum prevents the target month's payroll release leaking in.
        lag=max(2,publication_lag(series))
        rates=[reported_payroll_feature(series)] if 'reported' in series['rates'] else ['three','year'] if series['frequency']=='Quarterly' else ['monthly','year']
        for rate in rates:
            source_rate='reported' if rate=='change' else rate
            raw=pd.Series(series['rates'][source_rate],index=source_dates,dtype=float).reindex(dates)
            if rate=='change':raw=raw.diff(3 if series['frequency']=='Quarterly' else 1)
            limit=5 if series['frequency']=='Quarterly' else 2
            released=raw.shift(lag).ffill(limit=limit)
            # Only actual published observations in the saved snapshot enter the live row.
            if series['id']==WEATHER_PAYROLLS_ID and live_target is not None:
                # An adjusted change for the target month contains its BLS
                # payroll release. Discard it if the source snapshots disagree.
                live=raw.loc[:live_target-1].dropna()
                released.iloc[-1]=np.nan
            else:
                live=raw.dropna()
            if len(live) and dates[-1].ordinal-live.index[-1].ordinal<=limit+lag:
                released.iloc[-1]=live.iloc[-1]
            # A fit can also use older observations in its training or lagged rows.
            # Date those inputs too, without carrying them into the live value.
            if periods_used is not None and len(live):
                period = str(live.index[-1])
                stamp = series.get('source_as_of') or period
                periods_used[series['id']] = max(periods_used.get(series['id'],''),stamp if stamp.startswith(period) else period)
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


def prediction_sample(X,y,survey,train,origin,residual_parameters):
    """Use observed survey errors only; never substitute zero for a missing survey."""
    residual=bool(np.isfinite(survey[origin]) and residual_parameters is not None)
    if residual:
        train=train[np.isfinite(survey[train])]
        target=y[train]-survey[train]
        baseline=float(survey[origin])
    else:
        target=y[train]
        baseline=0.
    training=X[train].copy();current=X[origin:origin+1].copy()
    # Consensus is the offset, not a separate tree feature. The fallback never
    # routes an unpublished survey through a fitted missing-value branch.
    training[:,-1]=np.nan;current[:,-1]=np.nan
    return training,target,current,baseline,residual


def display_scale(rows):
    # Only pre-pandemic target months set display bounds. Model training and
    # history retain all months; dial_position clips without changing values.
    reference=[r for r in rows if r['target_period']<=SCALE_REFERENCE_END]
    gaps=[r['value']-r['benchmark'] for r in reference]
    if not gaps or not min(gaps)<0<max(gaps):raise ValueError('Insufficient pre-pandemic employment scale')
    return dict(min_gap=min(gaps),max_gap=max(gaps),
        reference_target_periods=dict(start=min(r['target_period'] for r in reference),end=SCALE_REFERENCE_END))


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
    predictor_order=[s['id'] for s in state.get('predictors',[]) if not s.get('model_only')]
    version=json.loads((ROOT/'labor-manifest.json').read_text())['version']
    old_path=destination/'employment-barometer.json'
    old=json.loads(old_path.read_text()) if old_path.exists() else {}
    cbo_raw,projection,source=load_cbo(old.get('benchmark_source',{}))
    targets=first_releases(fetch(FIRST_URL))
    payroll=next(s for s in data['series'] if s['id']=='payems')
    latest=pd.Period(payroll['through'],freq='M')
    live_target=max(latest,targets.index[-1])+1
    periods_used = {}
    dates,X,features,specs=inputs(data,as_of,predictor_order,live_target,periods_used=periods_used)
    periods=forecast_periods(dates,payroll['through'],str(targets.index[-1]))
    consensus_path=destination/'automation/payroll-consensus.json'
    consensus_seed=consensus_path if consensus_path.exists() else ROOT/'automation/payroll-consensus.json'
    consensus=refresh_consensus(json.loads(consensus_seed.read_text()),str(periods[-1]),now)
    survey=consensus_values(consensus,dates,periods,now)
    X=np.column_stack([X,survey]);features.append(CONSENSUS_FEATURE)
    specs.append(dict(id='payroll_consensus',model_only=True,role='additive_baseline',rates=['monthly_change'],lags=[0],units='thousands'))
    # New live survey readings only require the live fit. A historical correction
    # invalidates cached history so every stored forecast uses the same inputs.
    consensus_history_hash=hashlib.sha256(pd.Series(survey[:-1],index=dates[:-1]).to_json().encode()).hexdigest()
    if latest.ordinal-targets.index[-1].ordinal>2:raise ValueError('First-release payroll archive is stale')
    y=targets.reindex(periods).to_numpy()
    availability=periods+2
    references=benchmark(data,dates,periods,projection)
    published=refresh_breakeven(destination/'automation/murray-vidangos.json')
    published={quarter:value for quarter,value in published.items() if quarter<='2026Q1'}
    apply_published_breakeven(references,periods,published)
    source.update(published_url=MV_URL,published_through=max(published),current='Murray and Vidangos' if str(periods[-1].asfreq('Q')) in published else 'CBO-based estimate')
    if not np.isfinite(references.iloc[-1]):raise ValueError('Breakeven estimate unavailable')
    signature=hashlib.sha256(json.dumps(dict(method=METHOD,consensus_method=CONSENSUS_METHOD,features=features,specs=specs,parameters=PARAMETERS,grid=GRID,objective="reg:pseudohubererror",huber_scale=HUBER_SCALE,min_survey_train=MIN_SURVEY_TRAIN),sort_keys=True).encode()).hexdigest()
    target_hash=hashlib.sha256(targets.to_json().encode()).hexdigest()
    if state and (state.get('signature')!=signature or state.get('target_sha256')!=target_hash or state.get('consensus_history_sha256')!=consensus_history_hash or
            state.get('stable_sha256')!=stable_digest(data,state['stable_cutoff'])):
        state={}
    history={row['date']:row for row in state.get('history',[])}
    with threadpool_limits(limits=2):
        if not state:
            origin=dates.get_loc('2010-01')
            train=np.flatnonzero((dates<dates[origin])&(availability<=dates[origin])&np.isfinite(y))
            fallback=X[train].copy();fallback[:,-1]=np.nan
            parameters,validation=tune_payroll(fallback,y[train],availability[train],dates[train])
            state=dict(parameters=parameters,validation=validation)
        origins=[i for i,d in enumerate(dates) if str(d)>max(history,default='2009-12') or i==len(dates)-1]
        for origin in origins:
            train=np.flatnonzero((dates<dates[origin])&(availability<=dates[origin])&np.isfinite(y))
            observed=train[np.isfinite(survey[train])]
            if 'residual_parameters' not in state and len(observed)>=MIN_SURVEY_TRAIN:
                training=X[observed].copy();training[:,-1]=np.nan
                params,checks=tune_payroll(training,y[observed]-survey[observed],availability[observed],dates[observed])
                state.update(residual_parameters=params,residual_validation=checks,residual_tuned_at=str(dates[origin]))
            training,target,current,baseline,residual=prediction_sample(X,y,survey,train,origin,state.get('residual_parameters'))
            parameters=state['residual_parameters'] if residual else state['parameters']
            model,active=payroll_fit(training,target,parameters)
            correction=float(predict(model,active,current)[0])
            value=baseline+correction
            if not np.isfinite(value):raise ValueError('Nonfinite payroll nowcast')
            history[str(dates[origin])]=dict(date=str(dates[origin]),value=value,
                mode='consensus_plus_surprise' if residual else 'labor_indicators_only',
                consensus=baseline if residual else None,predicted_surprise=correction if residual else None)
            if len(history)%24==0:print('Employment history: '+str(dates[origin]),flush=True)
    rows=[dict(**row,benchmark=float(references.loc[k]),target_period=str(periods[dates.get_loc(k)])) for k,row in sorted(history.items())]
    if any(not np.isfinite(r['benchmark']) for r in rows):raise ValueError('Historical breakeven missing')
    scale=display_scale(rows)
    for row in rows:row['position']=dial_position(row['value'],row['benchmark'],scale)
    valid=[(r,y[dates.get_loc(r['date'])]) for r in rows if np.isfinite(y[dates.get_loc(r['date'])])]
    errors=np.array([r['value']-actual for r,actual in valid])
    diagnostics=dict(months=len(valid),mae=float(np.abs(errors).mean()),rmse=float(np.sqrt(np.mean(errors**2))),
        historical_inputs='Revised indicators with approximate release lags; outcome is the first-release payroll change.',
        benchmark='Midpoints use published Murray and Vidangos estimates and CBO-based estimates for subsequent quarters.')
    paired=[(r,actual) for r,actual in valid if r['mode']=='consensus_plus_surprise']
    if paired:
        model_errors=np.array([r['value']-actual for r,actual in paired])
        survey_errors=np.array([r['consensus']-actual for r,actual in paired])
        diagnostics['consensus_comparison']=dict(months=len(paired),
            model_mae=float(np.abs(model_errors).mean()),consensus_mae=float(np.abs(survey_errors).mean()),
            model_rmse=float(np.sqrt(np.mean(model_errors**2))),consensus_rmse=float(np.sqrt(np.mean(survey_errors**2))))
    fingerprint=hashlib.sha256(json.dumps(data,sort_keys=True).encode()+json.dumps(published,sort_keys=True).encode()+cbo_raw+targets.to_json().encode()+pd.Series(survey,index=dates).to_json().encode()+Path(__file__).read_bytes()).hexdigest()
    importance = {}
    for name, gain in zip(np.array(features)[active], model.feature_importances_, strict=True):
        key = name.split(':')[0]
        importance[key] = importance.get(key, 0.) + float(gain)
    public=dict(importance=importance,schema_version=1,version=version,source_sha256=fingerprint,model='xgboost',estimator_method=METHOD,objective='reg:pseudohubererror',huber_scale_thousands=HUBER_SCALE,
        kind='employment',units='thousands',target_rate='monthly_change',as_of=as_of,as_of_month=str(dates[-1]),
        target_period=str(periods[-1]),target_source=dict(url=FIRST_URL,through=str(targets.index[-1])),benchmark=rows[-1]['benchmark'],benchmark_source=source,value=rows[-1]['value'],
        position=rows[-1]['position'],scale=scale,history=rows,
        forecast_mode=rows[-1]['mode'],consensus=rows[-1]['consensus'],predicted_surprise=rows[-1]['predicted_surprise'],
        methodology='Consensus plus an XGBoost prediction of the first-release payroll surprise (actual minus consensus), using labor rates, changes and flows (including SF Fed weather-adjusted payroll change) and 12 lags. When consensus is unavailable or fewer than 108 historical survey errors are observable, a labor-indicator-only XGBoost model predicts payroll growth directly. The midpoint uses Murray and Vidangos through 2026 Q1 and a CBO-based estimate from 2026 Q2. Historical predictors are revised data with approximate release lags; historical calendar forecasts are not independently timestamped survey vintages.')
    public['input_vintages']={k:v for k,v in periods_used.items() if k in importance}
    if residual:
        source_row = next(r for r in consensus['forecasts'] if r['target_period']==str(periods[-1]))
        public['input_vintages']['payroll_consensus'] = source_row['captured_at']
    public['contributions']=labor_terms(model,active,current,features,correction)
    if residual:
        public['contributions']['Survey consensus']=baseline
    cutoff=str(dates[-1]-12)
    state.update(signature=signature,target_sha256=target_hash,consensus_history_sha256=consensus_history_hash,consensus_used=residual,stable_cutoff=cutoff,stable_sha256=stable_digest(data,cutoff),
        history=[row for k,row in sorted(history.items())],diagnostics=diagnostics,predictors=specs)
    atomic_json(consensus_path,consensus);atomic_json(path,state);atomic_json(old_path,public)
    print(json.dumps(dict(nowcast=public['value'],breakeven=public['benchmark'],target=public['target_period'],diagnostics=diagnostics)),flush=True)
    return public


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--output-dir',type=Path)
    run(parser.parse_args().output_dir)
