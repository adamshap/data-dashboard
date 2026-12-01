"""Refresh the Inflation Barometer from the dashboard's validated snapshot.

The XGBoost specification and historical predictions come from the reviewed
offline study. Public output contains dial positions and estimates for history tooltips.
"""
from pathlib import Path
import argparse,hashlib,json
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from xgboost import XGBRegressor
from sklearn.model_selection import TimeSeriesSplit
from threadpoolctl import threadpool_limits

ROOT=Path(__file__).resolve().parents[1]
GRID=[dict(max_depth=depth,min_samples_leaf=leaf,max_features=.5)
      for depth in (4,None) for leaf in (5,20)]
XGB_GRID=[dict(max_depth=depth,reg_lambda=penalty) for depth in (2,3) for penalty in (1,10)]
MODEL='xgboost'

def forecast_horizon(config):
    months=config.get('forecast_horizon_months',12)
    if not isinstance(months,int) or not 1<=months<=12:raise ValueError('Invalid forecast horizon')
    return months

def training_indices(dates,y,origin,horizon):
    ix=np.arange(dates.get_loc('1985-01'),origin-horizon)
    ix=ix[np.isfinite(y[ix])]
    if len(ix):assert dates[ix[-1]]+horizon+1<=dates[origin]
    return ix

def position(value,scale):
    if not scale['min']<2<scale['max']:raise ValueError('Bounds must surround 2%')
    return float(np.clip(.5+.5*(value-2)/(scale['max']-2 if value>=2 else 2-scale['min']),0,1))

def standardized_reading(value,scale):
    sd=scale['prediction_sd']
    if not np.isfinite(sd) or sd<=0:raise ValueError('Invalid historical prediction SD')
    return float((value-2)/sd)

def dataset(data,config):
    dates=pd.PeriodIndex(data['dates'],freq='M');lookup={s['id']:s for s in data['series']}
    base=[]
    for spec in config['predictors']:
        if spec['id'] not in lookup:raise ValueError('Missing barometer source: '+spec['id'])
        values=pd.Series(lookup[spec['id']]['rates'][spec['rate']],index=dates,dtype=float)
        if spec['frequency']=='Quarterly':values=values.ffill(limit=2)
        base.append(values.shift(spec['assumed_publication_lag_months']).to_numpy())
    original=np.column_stack(base);blocks=[]
    for lag in range(13):
        block=np.full_like(original,np.nan)
        if lag:block[lag:]=original[:-lag]
        else:block[:]=original
        blocks.append(block)
    target=pd.Series(lookup['headline']['rates']['year'],index=dates,dtype=float).shift(-forecast_horizon(config)).to_numpy()
    return dates,np.column_stack(blocks),target

def prepare(train,test):
    active=np.flatnonzero(np.isfinite(train).sum(axis=0)>=36)
    if not len(active):raise ValueError('Insufficient barometer training history')
    a=train[:,active];med=np.nanmedian(a,axis=0)
    a=np.where(np.isfinite(a),a,med);b=test[:,active];b=np.where(np.isfinite(b),b,med)
    # Same two successive standardizations used in the reviewed experiment.
    from sklearn.preprocessing import StandardScaler
    first=StandardScaler().fit(a);a=first.transform(a);b=first.transform(b)
    second=StandardScaler().fit(a)
    return second.transform(a),second.transform(b)

def forest(config,parameters):
    # Retained for reproducibility of the offline random-forest comparison.
    return RandomForestRegressor(n_estimators=128,random_state=config['seed'],
        n_jobs=2,bootstrap=True,**parameters)

def fit_model(config,parameters,X,y):
    return XGBRegressor(**config['model_parameters'],**parameters,
        random_state=config['seed'],base_score=float(np.mean(y)),n_jobs=2,
        verbosity=0,importance_type='total_gain').fit(X,y)

def tune(X,y,config):
    losses=[[] for _ in XGB_GRID]
    horizon=forecast_horizon(config)
    for train,test in TimeSeriesSplit(n_splits=3,test_size=18,gap=horizon).split(X):
        assert train[-1]+horizon+1<=test[0]
        a,b=prepare(X[train],X[test])
        for i,params in enumerate(XGB_GRID):
            pred=fit_model(config,params,a,y[train]).predict(b)
            losses[i].append(float(np.mean((pred-y[test])**2)))
    return XGB_GRID[min(range(len(XGB_GRID)),key=lambda i:np.mean(losses[i]))]

def atomic_json(path,value):
    text=json.dumps(value,separators=(',',':'),allow_nan=False)+'\n'
    if path.exists() and path.read_text(encoding='utf8')==text:return
    temp=path.with_suffix('.tmp');temp.write_text(text,encoding='utf8');temp.replace(path)

def run(rebuild=False):
    raw=(ROOT/'data.json').read_bytes();source_sha=hashlib.sha256(raw).hexdigest()
    snapshot_version=json.loads((ROOT/'manifest.json').read_text(encoding='utf8'))['version']
    config=json.loads((ROOT/'automation/barometer-config.json').read_text(encoding='utf8'))
    horizon=forecast_horizon(config)
    if config.get('model')!=MODEL:raise ValueError('Unexpected barometer model configuration')
    config_sha=hashlib.sha256(json.dumps(config,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    artifact=config.get('public_artifact','barometer.json')
    if artifact not in ('barometer.json','barometer-quarter.json'):raise ValueError('Invalid public barometer artifact')
    output=ROOT/artifact;state_path=ROOT/'automation/barometer-state.json'
    if output.exists() and not rebuild:
        prior=json.loads(output.read_text(encoding='utf8'))
        if prior.get('schema_version')==5 and prior.get('config_sha256')==config_sha and prior['source_sha256']==source_sha and prior['version']==snapshot_version:return
    data=json.loads(raw)
    state=json.loads(state_path.read_text(encoding='utf8'));dates,X,y=dataset(data,config)
    specification={k:v for k,v in config.items() if k not in ('scale','public_artifact')}
    specification_sha=hashlib.sha256(json.dumps(specification,sort_keys=True).encode()).hexdigest()
    if rebuild:
        state=dict(model=MODEL,forecast_horizon_months=horizon,history=[],annual_parameters={})
    elif state.get('specification_sha256') not in (None,specification_sha):
        raise ValueError('Barometer predictors changed; rebuild history before publishing')
    elif state.get('specification_sha256') is None and output.exists() and json.loads(output.read_text(encoding='utf8')).get('config_sha256')!=config_sha:
        raise ValueError('Barometer configuration changed; rebuild history before publishing')
    if state.get('model')!=MODEL:raise ValueError('Historical state uses a different model; install its matching backtest first')
    if state.get('forecast_horizon_months',12)!=horizon:raise ValueError('Historical state uses a different forecast horizon; install its matching backtest first')
    history={row['origin']:row['forecast'] for row in state['history']}
    last=max(history,default='2004-12');latest=str(dates[-1])
    if latest<last:raise ValueError('Barometer source history regressed')
    # Refit all missed origins after downtime, plus the latest origin on revisions.
    origins=[i for i,date in enumerate(dates) if str(date)>last or str(date)==latest]
    with threadpool_limits(limits=2):
        for origin in origins:
            ix=training_indices(dates,y,origin,horizon)
            if len(ix)<200:raise ValueError('Insufficient observable target history')
            year=str(dates[origin].year)
            if year not in state['annual_parameters']:
                state['annual_parameters'][year]=tune(X[ix],y[ix],config)
            a,b=prepare(X[ix],X[origin:origin+1])
            pred=float(fit_model(config,state['annual_parameters'][year],a,y[ix]).predict(b)[0])
            if not np.isfinite(pred):raise ValueError('Nonfinite barometer prediction')
            history[str(dates[origin])]=pred
            if rebuild and len(history)%12==0:print('Inflation history rebuilt through '+str(dates[origin]),flush=True)
    state['history']=[dict(origin=k,forecast=v) for k,v in sorted(history.items())]
    state['source_sha256']=source_sha
    state['forecast_horizon_months']=horizon
    state['specification_sha256']=specification_sha
    if rebuild:
        low=min(history,key=history.get);high=max(history,key=history.get)
        config['scale'].update(min=history[low],max=history[high],min_date=low,max_date=high,
            first_observation=min(history),last_observation=max(history),source_sha256=source_sha,
            prediction_sd=float(np.std(list(history.values()),ddof=1)))
        config_sha=hashlib.sha256(json.dumps(config,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    scale=config['scale']
    public=dict(schema_version=5,version=snapshot_version,source_sha256=source_sha,config_sha256=config_sha,as_of=latest,
        forecast_horizon_months=horizon,target_rate='year_over_year',model=MODEL,
        units='percent',
        position=position(history[latest],scale),
        history=[dict(date=k,position=position(v,scale),value=v,sd=standardized_reading(v,scale)) for k,v in sorted(history.items())],
        methodology=f'XGBoost using current readings and 12 monthly lags, trained on headline PCE year-over-year inflation {horizon} months ahead. Frozen XGBoost historical-prediction bounds; target centered at 2%. Revised data and approximate release lags.',
        clipped=bool(history[latest]<scale['min'] or history[latest]>scale['max']))
    if rebuild:atomic_json(ROOT/'automation/barometer-config.json',config)
    atomic_json(state_path,state);atomic_json(output,public)
    print('Inflation Barometer refreshed through '+latest)

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--rebuild',action='store_true')
    run(parser.parse_args().rebuild)
