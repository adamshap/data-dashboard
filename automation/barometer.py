"""Refresh the Inflation Barometer from the dashboard's validated snapshot.

The forest specification and historical predictions come from the reviewed
offline study. Public output contains dial positions and estimates for history tooltips.
"""
from pathlib import Path
import hashlib,json
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.model_selection import TimeSeriesSplit
from threadpoolctl import threadpool_limits

ROOT=Path(__file__).resolve().parents[1]
GRID=[dict(max_depth=depth,min_samples_leaf=leaf,max_features=.5)
      for depth in (4,None) for leaf in (5,20)]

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
    target=pd.Series(lookup['headline']['rates']['year'],index=dates,dtype=float).shift(-12).to_numpy()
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
    return RandomForestRegressor(n_estimators=128,random_state=config['seed'],
        n_jobs=2,bootstrap=True,**parameters)

def tune(X,y,config):
    losses=[[] for _ in GRID]
    for train,test in TimeSeriesSplit(n_splits=3,test_size=18,gap=12).split(X):
        assert train[-1]+13<=test[0]
        a,b=prepare(X[train],X[test])
        for i,params in enumerate(GRID):
            pred=forest(config,params).fit(a,y[train]).predict(b)
            losses[i].append(float(np.mean((pred-y[test])**2)))
    return GRID[min(range(len(GRID)),key=lambda i:np.mean(losses[i]))]

def atomic_json(path,value):
    text=json.dumps(value,separators=(',',':'),allow_nan=False)+'\n'
    if path.exists() and path.read_text(encoding='utf8')==text:return
    temp=path.with_suffix('.tmp');temp.write_text(text,encoding='utf8');temp.replace(path)

def run():
    raw=(ROOT/'data.json').read_bytes();source_sha=hashlib.sha256(raw).hexdigest()
    snapshot_version=json.loads((ROOT/'manifest.json').read_text())['version']
    output=ROOT/'barometer.json';state_path=ROOT/'automation/barometer-state.json'
    if output.exists():
        prior=json.loads(output.read_text())
        if prior.get('schema_version')==3 and all('sd' in x for x in prior.get('history',[])) and prior['source_sha256']==source_sha and prior['version']==snapshot_version:return
    data=json.loads(raw);config=json.loads((ROOT/'automation/barometer-config.json').read_text())
    state=json.loads(state_path.read_text());dates,X,y=dataset(data,config)
    history={row['origin']:row['forecast'] for row in state['history']}
    last=max(history);latest=str(dates[-1])
    if latest<last:raise ValueError('Barometer source history regressed')
    # Refit all missed origins after downtime, plus the latest origin on revisions.
    origins=[i for i,date in enumerate(dates) if str(date)>last or str(date)==latest]
    with threadpool_limits(limits=2):
        for origin in origins:
            ix=np.arange(dates.get_loc('1985-01'),origin-12);ix=ix[np.isfinite(y[ix])]
            if len(ix)<200:raise ValueError('Insufficient observable target history')
            assert dates[ix[-1]]+13<=dates[origin]
            year=str(dates[origin].year)
            if year not in state['annual_parameters']:
                state['annual_parameters'][year]=tune(X[ix],y[ix],config)
            a,b=prepare(X[ix],X[origin:origin+1])
            pred=float(forest(config,state['annual_parameters'][year]).fit(a,y[ix]).predict(b)[0])
            if not np.isfinite(pred):raise ValueError('Nonfinite barometer prediction')
            history[str(dates[origin])]=pred
    state['history']=[dict(origin=k,forecast=v) for k,v in sorted(history.items())]
    state['source_sha256']=source_sha
    scale=config['scale']
    public=dict(schema_version=3,version=snapshot_version,source_sha256=source_sha,as_of=latest,
        units='standard_deviations_from_2_percent_target',
        position=position(history[latest],scale),
        history=[dict(date=k,position=position(v,scale),value=v,sd=standardized_reading(v,scale)) for k,v in sorted(history.items())],
        methodology='Random forest using current readings and 12 monthly lags, trained on headline PCE inflation 12 months ahead. Frozen historical-prediction bounds; target centered at 2%. Revised data and approximate release lags.',
        clipped=bool(history[latest]<scale['min'] or history[latest]>scale['max']))
    atomic_json(state_path,state);atomic_json(output,public)
    print('Inflation Barometer refreshed through '+latest)

if __name__=='__main__':run()
