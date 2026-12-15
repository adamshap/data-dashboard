"""Refresh the inflation forecast from the validated dashboard snapshot."""
from datetime import datetime
from io import BytesIO
from pathlib import Path
from zoneinfo import ZoneInfo
import argparse,hashlib,json
import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge
from sklearn.ensemble import RandomForestRegressor
from xgboost import XGBRegressor
from sklearn.model_selection import TimeSeriesSplit
from threadpoolctl import threadpool_limits
from pce_nowcast import CPI, MEASURES
from pce_wti import oil_signal
from inflation_breadth_ids import CPI_IDS as CPI_BREADTH, PCE_IDS as PCE_BREADTH
from industry_ppi import INDUSTRIES
from source_status import CPI_IDS, PPI_IDS, wti_refresh_due

ROOT=Path(__file__).resolve().parents[1]
GRID=[dict(max_depth=depth,min_samples_leaf=leaf,max_features=.5)
      for depth in (4,None) for leaf in (5,20)]
XGB_GRID=[dict(max_depth=depth,reg_lambda=penalty) for depth in (2,3) for penalty in (1,10)]
MODEL='xgboost'
WTI_SERIES='MCOILWTICO'
OIL_IDS={WTI_SERIES:'commodity_wti', 'MCOILBRENTEU':'commodity_brent'}
BREADTH_IDS=set(CPI_BREADTH + PCE_BREADTH)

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

def wti_monthly_change(raw):
    frame=pd.read_csv(BytesIO(raw),na_values=["."])
    if list(frame)!=["observation_date",WTI_SERIES]:
        raise ValueError("Unexpected monthly WTI columns")
    dates=pd.DatetimeIndex(pd.to_datetime(frame["observation_date"],errors="raise")).to_period("M")
    prices=pd.Series(pd.to_numeric(frame[WTI_SERIES],errors="raise").to_numpy(),index=dates)
    if len(prices)<400 or not dates.equals(pd.period_range(dates[0],dates[-1],freq="M")):
        raise ValueError("Incomplete monthly WTI history")
    if not np.isfinite(prices.dropna()).all() or (prices.dropna()<=0).any():
        raise ValueError("Invalid monthly WTI prices")
    return 100*(prices/prices.shift(1)-1)


def completed_wti_changes(wti_change, as_of):
    # Monthly data for the current calendar month could reflect a partial average.
    return wti_change.loc[:pd.Period(as_of,freq='M')-1].dropna()


def live_oil_input(wti_change, daily_prices, as_of):
    published=completed_wti_changes(wti_change,as_of)
    if published.empty:
        raise ValueError("No completed monthly WTI price changes are available")
    month=published.index[-1]
    for period in sorted(daily_prices,reverse=True):
        if period<=str(month):
            break
        signal=oil_signal(daily_prices,period,as_of.isoformat())
        if signal is not None:
            change,_,price_through=signal
            return dict(wti_through=period,wti_monthly_change=change,
                        wti_basis='daily_average',wti_price_through=price_through)
    return dict(wti_through=str(month),wti_monthly_change=float(published.iloc[-1]),
                wti_basis='published_monthly',wti_price_through=None)


def ridge_features(base):
    return pd.concat([base-base.shift().rolling(36,min_periods=24).mean(),base.diff(3)],axis=1)


def live_bls_features(data, config, dates, *, measure="headline"):
    """Use more recent published price observations for the live row only."""
    series = {row['id']: row for row in data['series']}
    origin = pd.Period(data['bea_through'] if measure=='headline' else series[measure]['through'], freq='M')
    features, months = {}, {}
    for spec in config['predictors']:
        key = spec.get('source_id', spec['id'])
        if key not in CPI_IDS | PPI_IDS | BREADTH_IDS:
            continue
        values = pd.Series(series[key]['rates'][spec['rate']], index=dates, dtype=float)
        last = values.last_valid_index()
        if last is not None and (key in BREADTH_IDS or key in INDUSTRIES or last > origin or (measure in CPI and key in PPI_IDS and last == origin)):
            features[spec['id']] = ridge_features(values.to_frame(key)).loc[last].to_numpy()
            months[spec['id']] = str(last)
    return features, months


def ridge_history(data, config, horizon=3, *, wti_change=None, live_wti_month=None, live_wti_change=None,
                  live_prices=None, measure="headline", weights=None, oil_changes=None, changes=None):
    # Index rows by the latest PCE observation. The tested release-origin
    # specification indexes the same rows one month later.
    dates=pd.PeriodIndex(data['dates'],freq='M')
    series={row['id']:row for row in data['series']}
    origin=data["bea_through"] if measure=="headline" else series[measure]["through"]
    inputs={}
    for spec in config['predictors']:
        key=spec['id']
        if key in OIL_IDS:
            change=(oil_changes or {WTI_SERIES:wti_change}).get(key)
            if change is None or not change.loc[:origin].notna().any():
                raise ValueError("Monthly oil history is unavailable: "+key)
            inputs[key]=change.reindex(dates).shift(spec['assumed_publication_lag_months']-1)
            continue
        row=series[spec.get('source_id',key)]
        values=pd.Series(row['rates'][spec['rate']],index=dates,dtype=float)
        if spec['frequency']=='Quarterly':
            values=values.ffill(limit=2)
        lag=spec['assumed_publication_lag_months']-1
        if measure in CPI:
            # CPI publishes earlier than PCE. Apply more conservative lags to
            # predictors released separately from the BLS CPI report.
            lag=max(lag, 0 if row['family']=='CPI' and (row['source']=='BLS via FRED' or row['id'] in CPI_BREADTH) else 1)
        inputs[key]=values.shift(lag)
    base=pd.DataFrame(inputs,index=dates)
    features=ridge_features(base)
    monthly=pd.Series(series[measure]['rates']['monthly'],index=dates,dtype=float)
    target=100*np.expm1(np.log1p(monthly/100).rolling(horizon).sum().shift(-horizon)*(12/horizon))
    anchor=base['core_cpi' if measure in CPI else 'core']
    if measure in CPI:
        anchor=anchor.ffill()
    residual=target-anchor
    last=dates.get_loc(origin)
    live_features=features.iloc[[last]].copy()
    for key, values in (live_prices or {}).items():
        live_features.loc[:,live_features.columns==key]=values
    if live_wti_month is not None:
        change=wti_change.get(live_wti_month,np.nan) if live_wti_change is None else live_wti_change
        if not np.isfinite(change):
            raise ValueError("Latest monthly WTI change is unavailable")
        if live_wti_month!=dates[last] or live_wti_change is not None:
            oil=wti_change.reindex(pd.period_range(wti_change.index[0],live_wti_month,freq='M'))
            oil.loc[live_wti_month]=change
            oil_features=ridge_features(oil.to_frame(WTI_SERIES))
            live_features.loc[:,live_features.columns==WTI_SERIES]=oil_features.iloc[[-1]].to_numpy()
    first=dates.get_loc('1984-12')
    forecasts={}
    with threadpool_limits(limits=1):
        for i in range(dates.get_loc('2004-12'),last+1):
            # Last eligible label ends in the current observation month.
            training=residual.iloc[first:i-horizon+1].dropna()
            sample=features.loc[training.index]
            active=sample.count()>=60
            sample=sample.loc[:,active]
            mean=sample.mean()
            sd=sample.std(ddof=0)
            sd=sd.mask(sd<1e-7,1)
            def transform(frame):
                return ((frame-mean)/sd).fillna(0).clip(-5,5)
            model=Ridge(alpha=len(training),solver='cholesky')
            model.fit(transform(sample).to_numpy(),training)
            if i==last and weights is not None:
                for key, effect in zip(sample.columns,model.coef_,strict=True):
                    weights[key] = weights.get(key,0.) + abs(float(effect))
            current=live_features if i==last else features.iloc[i:i+1]
            adjustment=model.predict(transform(current.loc[:,active]).to_numpy())[0]
            forecast=float(anchor.iloc[i]+adjustment)
            if changes is not None and i==last:
                # Hold the current fit fixed when comparing successive input rows.
                # Combine the gap and three-month change for each indicator.
                previous=features.iloc[i-1:i].loc[:,active]
                delta=transform(current.loc[:,active]).to_numpy()[0]-transform(previous).to_numpy()[0]
                changes["Core inflation baseline"]=float(anchor.iloc[i]-anchor.iloc[i-1])
                for key,effect in zip(sample.columns,delta*model.coef_,strict=True):
                    changes[key]=changes.get(key,0.)+float(effect)
                changes["Model refit"]=forecast-forecasts[str(dates[i-1])]-sum(changes.values())
            if not np.isfinite(forecast):
                raise ValueError(f'Invalid inflation forecast for {dates[i]}')
            forecasts[str(dates[i])]=forecast
    return forecasts


def oil_predictors(as_of):
    """Use the same unrounded month-to-date averages as the heat map."""
    from heatmap_oil import PATH
    # FRED monthly observations precede the EIA panel, which starts Dec 2015.
    legacy = Path(__file__).with_name('oil-monthly-history.csv').read_bytes()
    current = PATH.read_bytes()
    prior = pd.read_csv(BytesIO(legacy), index_col=0)
    snapshot = json.loads(current)
    features, changes, metadata = {}, {}, {}
    for key, row_id in OIL_IDS.items():
        row = snapshot[row_id]
        if row['released'] > as_of or row['as_of'] > as_of:
            raise ValueError('Oil observation is not yet available: '+row_id)
        levels = pd.concat([prior[key].dropna(), pd.Series(row['monthly'])])
        levels.index = pd.PeriodIndex(levels.index, freq='M')
        if (not levels.index.equals(pd.period_range(levels.index[0], row['as_of'][:7], freq='M'))
                or not np.isfinite(levels).all() or (levels<=0).any()):
            raise ValueError('Invalid monthly oil series: '+key)
        change = 100*(levels/levels.shift()-1)
        changes[key] = change
        features[key] = ridge_features(change.to_frame(key)).iloc[-1].to_numpy()
        prefix = row_id.removeprefix('commodity_')
        metadata.update({prefix+'_through':str(change.index[-1]), prefix+'_monthly_change':float(change.iloc[-1]),
                         prefix+'_basis':'daily_average', prefix+'_price_through':row['as_of']})
    return changes, features, metadata, hashlib.sha256(legacy+current).hexdigest()


def run(rebuild=False):
    raw=(ROOT/'data.json').read_bytes()
    source_sha=hashlib.sha256(raw).hexdigest()
    version=json.loads((ROOT/'manifest.json').read_text())['version']
    config=json.loads((ROOT/'automation/barometer-config.json').read_text())
    ids={p['id'] for p in config['predictors']}
    expected={*OIL_IDS,*BREADTH_IDS,*(k+'_monthly' for k in BREADTH_IDS)}
    if config['model']!='ridge' or len(ids)!=94+len(INDUSTRIES) or not INDUSTRIES.keys()<=ids or not expected<=ids:
        raise ValueError('Unexpected inflation barometer specification')
    data=json.loads(raw)
    checked_at=datetime.now(ZoneInfo('America/Los_Angeles'))
    state_path=ROOT/'automation/barometer-state.json'
    previous_state=json.loads(state_path.read_bytes()) if state_path.exists() else {}
    oil_check=checked_at.isoformat() if wti_refresh_due(previous_state,checked_at) else previous_state.get('wti_checked_at')
    changes, oil_features, live_oil, oil_digest = oil_predictors(checked_at.date().isoformat())
    measures={}
    for measure in MEASURES:
        forecasts={}
        for horizon,artifact in [(3,config['public_artifact']),(12,'barometer-year.json')]:
            output=ROOT/artifact if measure=='headline' else None
            forecasts[str(horizon)]=publish_horizon(data,config,horizon,output,version,source_sha,changes,
                                                     oil_features,oil_digest,live_oil,oil_check,measure=measure)
        if measure!='headline':
            measures[measure]=forecasts
    atomic_json(ROOT/'barometer-measures.json',dict(version=version,measures=measures))


def publish_horizon(data,config,horizon,output,version,source_sha,changes,oil_features,oil_digest,live_oil,oil_check,
                    *, measure="headline"):
    live_prices,price_months=live_bls_features(data,config,pd.PeriodIndex(data['dates'],freq='M'),measure=measure)
    weights={}
    movement={}
    history=ridge_history(data,config,horizon,weights=weights, oil_changes=changes,
                          live_prices={**live_prices,**oil_features},measure=measure,changes=movement)
    importance={}
    for spec in config['predictors']:
        key = spec['id']
        if key in weights:
            row = OIL_IDS.get(key, spec.get('source_id',key))
            importance[row] = importance.get(row,0.) + weights[key]
    latest=max(history)
    low=min(history,key=history.get)
    high=max(history,key=history.get)
    scale=dict(min=history[low],max=history[high],target=2,min_date=low,max_date=high,
               prediction_sd=float(np.std(list(history.values()),ddof=1)))
    rows=[dict(date=k,target_end=str(pd.Period(k,'M')+horizon),value=v,position=position(v,scale),
               sd=standardized_reading(v,scale)) for k,v in history.items()]
    public=dict(importance=importance,input_importance=weights,schema_version=7,version=version,source_sha256=source_sha,model='ridge',
        forecast_horizon_months=horizon,target_rate='forward_three_month_annualized' if horizon==3 else 'forward_twelve_month',units='percent',
        as_of=latest,target_end=rows[-1]['target_end'],value=history[latest],position=rows[-1]['position'],
        scale=scale,history=rows,oil_source_sha256=oil_digest,
        bls_input_months={k:v for k,v in price_months.items() if k in CPI_IDS|PPI_IDS},
        breadth_input_months={k:v for k,v in price_months.items() if '_breadth_' in k},**live_oil,
        methodology=f'Trailing 12-month {"core CPI" if measure in CPI else "core PCE"} plus a ridge correction from {len(config["predictors"])} indicators. '
        'Inputs include industry PPIs, the latest WTI and Brent monthly average changes and both 12-month and annualized one-month PCE and CPI breadth. '
        f'Target is the annualized {MEASURES[measure]} price change over the following {horizon} months. '
        'Historical estimates use revised indicators and approximate publication lags.')
    public['movement']=movement
    if horizon==3 and measure=="headline":
        atomic_json(ROOT/'automation/barometer-state.json',dict(model='ridge',source_sha256=source_sha,oil_source_sha256=oil_digest,
        wti_checked_at=oil_check,
        history=[dict(origin=k,forecast=v) for k,v in history.items()]))
    if output is not None:
        atomic_json(output,public)
    else:
        public['measure']=measure
    print(f"{MEASURES[measure]}: {latest} through {public['target_end']}: {history[latest]:.3f}%",flush=True)
    return public

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--rebuild',action='store_true')
    run(parser.parse_args().rebuild)
