"""Current-quarter GDP nowcast from consensus plus a ridge surprise estimate."""
from argparse import ArgumentParser
from datetime import date, datetime, time
import hashlib
from pathlib import Path
import json

import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits

from activity_barometer import ROOT, POTENTIAL_PAGE, POTENTIAL_URL, dial_position, potential
from barometer import atomic_json
from gdp_consensus import indicator_weights, FILES, FEATURES, archive, download, features, first_releases
from gdp_release_nowcast import EASTERN, GDPNOW_URL, RELEASE_WINDOW_DAYS, advance_releases, late_nowcast
from gdp_survey import survey_history
from release_calendar import download_calendar
from spending import fetch

METHOD = 'ridge-gdp-consensus-surprise-v1'
EXCLUDED_YEAR = 2020
# Selected on 2000–2011 data. The final-month holdout begins in 2012.
PENALTY = 1.0
SURPRISE_WEIGHT = .5
QTD_SERIES = ('payroll','production','housing')
PREDICTORS = [*FEATURES, *[name+'_qtd' for name in QTD_SERIES]]


def qtd_growth(source, target, cutoff):
    vintage = source.columns[source.columns<=cutoff][-1]
    released = source[vintage].loc[:cutoff].dropna()
    quarters = released.index.asfreq('Q')
    current = released[quarters==target]
    previous = released[quarters==target-1]
    if len(previous)!=3 or current.empty or previous.mean()<=0:
        return np.nan
    return 100*((current.mean()/previous.mean())**4-1)


def observations(raw, as_of):
    archives = {key:archive(raw,filename) for key,filename in FILES.items()}
    surveys = survey_history(raw,(0,1))
    labels, available = first_releases(raw,archives['gdp'])
    months = pd.period_range('1990-10',pd.Period(as_of,freq='M'),freq='M')
    rows = []
    for origin in months:
        when = as_of if origin==months[-1] else date(origin.year,origin.month,6)
        target = origin.asfreq('Q')
        published = surveys[(surveys.target==target)&(surveys.released<=when)]
        if published.empty:
            continue
        latest = published.iloc[-1]
        row = dict(origin=origin,target=target,actual=labels.get(target,np.nan),available=available.get(target,pd.NaT),
                   consensus=latest.consensus,consensus_release=latest.released.isoformat(),forecast_date=when.isoformat())
        vintages = {}
        row.update(features(archives,when,vintages=vintages))
        row['input_vintages'] = vintages
        for key in QTD_SERIES:
            row[key+'_qtd'] = qtd_growth(archives[key],target,origin-1)
        rows.append(row)
    if not rows or rows[-1]['forecast_date']!=as_of.isoformat():
        raise ValueError('No published survey covers the current GDP quarter')
    return pd.DataFrame(rows)


def training_sample(history, origin):
    # Match the month within the quarter and gate labels on their first release.
    return history[
        (history.available<origin)&(history.origin<origin)&
        (history.target.dt.year!=EXCLUDED_YEAR)&((history.origin.dt.month-1)%3==(origin.month-1)%3)
    ].dropna(subset=['actual'])


def predict_surprise(history, row, weights=None):
    train = training_sample(history,row.origin)
    if len(train)<24:
        raise ValueError(f'Insufficient released GDP history at {row.origin}')
    x = train[PREDICTORS].to_numpy()
    latest = np.asarray([[getattr(row,name) for name in PREDICTORS]])
    covered = np.isfinite(x).any(axis=0)
    fill = np.zeros(x.shape[1])
    fill[covered] = np.nanmedian(x[:,covered],axis=0)
    x = np.where(np.isnan(x),fill,x)
    latest = np.where(np.isnan(latest),fill,latest)
    standard = StandardScaler().fit(x)
    actual = train.actual-train.consensus
    ridge = Ridge(alpha=len(train)*PENALTY).fit(standard.transform(x),actual)
    if weights is not None:
        weights.update(indicator_weights(PREDICTORS, ridge.coef_))
    return SURPRISE_WEIGHT*float(ridge.predict(standard.transform(latest))[0])


def build(raw, version, cbo, as_of, late=None):
    history = observations(raw,as_of)
    weights = {}
    forecasts = []
    with threadpool_limits(limits=1):
        for row in history[history.origin>=pd.Period('2005-01',freq='M')].itertuples(index=False):
            if late and row.forecast_date==as_of.isoformat():
                forecasts.append(dict(date=str(row.origin),**{k:v for k,v in late.items() if k!='importance'},benchmark=cbo['growth'][late['target_period']]))
                continue
            target = str(row.target)
            adjustment = predict_surprise(history,row,weights)
            forecasts.append(dict(date=str(row.origin),target_period=target,consensus=float(row.consensus),
                                  consensus_release=row.consensus_release,predicted_surprise=adjustment,
                                  value=float(row.consensus+adjustment),benchmark=cbo['growth'][target]))
    gaps = [row['value']-row['benchmark'] for row in forecasts]
    scale = dict(min_gap=min(gaps),max_gap=max(gaps))
    for row in forecasts:
        row['position'] = dial_position(row['value'],row['benchmark'],scale)
    latest = forecasts[-1]
    result=dict(input_vintages={'gdpnow_atlanta':late['input_vintage']} if late else history.iloc[-1]['input_vintages'],
                importance=late["importance"] if late else weights,schema_version=1,version=version,model='ridge',estimator_method=METHOD,units='percent',
                target_rate='quarterly_annualized',as_of=as_of.isoformat(),as_of_month=latest['date'],
                target_quarter=latest['target_period'],benchmark=latest['benchmark'],benchmark_source=cbo,
                value=latest['value'],position=latest['position'],scale=scale,history=forecasts,
                consensus=latest['consensus'],consensus_release=latest['consensus_release'],
                predicted_surprise=latest['predicted_surprise'],excluded_training_target_years=[EXCLUDED_YEAR],
                methodology='Survey consensus plus a ridge estimate of the first-release GDP surprise. '
                            'In the six weeks before release and after quarter-end, ridge adjusts GDPNow '
                            'using its gap from survey consensus. '
                            'Training excludes 2020 GDP outcomes.')
    if late:
        result.update({key:late[key] for key in ('forecast_phase','input_vintage','input_source','advance_release')})
    return result


def pending_release_forecast(raw, now, calendar=download_calendar, fetch_gdpnow=fetch):
    origin=pd.Period(now.date(),freq='M')
    current=origin.asfreq('Q')
    previous=current-1
    labels, available=first_releases(raw,archive(raw,FILES['gdp']))
    schedule=advance_releases(calendar())
    prior_release=schedule.get(previous)
    confirmed_prior=previous in available.index and available.at[previous]<origin
    if not confirmed_prior and prior_release is None:
        raise ValueError(f'No BEA advance GDP release is scheduled for {previous}')
    if not confirmed_prior and now<prior_release:
        target,release=previous,prior_release
    else:
        target,release=current,schedule.get(current)
        if release is None or now>=release or (release.date()-now.date()).days>RELEASE_WINDOW_DAYS:
            return None
    forecast=late_nowcast(raw,fetch_gdpnow(GDPNOW_URL),release,now,target,labels,EXCLUDED_YEAR)
    if forecast is None and target==previous:
        raise ValueError(f'The late GDP nowcast needs published consensus and GDPNow for {target}')
    return forecast


def check_gdpnow_vintage(prior, late, as_of):
    """Fail closed on a temporary provider gap, including after quarter-end."""
    target = late["target_period"] if late else str(pd.Period(as_of, freq="Q"))
    if (prior.get("input_vintage") and prior.get("target_quarter") == target
            and (not late or late["input_vintage"] < prior["input_vintage"])):
        raise ValueError("GDPNow input regressed for the same quarter. Retry the release.")


def run(destination,cache=None,as_of=None,rebuild=False):
    now = datetime.combine(as_of,time.max,tzinfo=EASTERN) if as_of else datetime.now(EASTERN)
    as_of = now.date()
    version = json.loads((ROOT/'spending-manifest.json').read_bytes())['version']
    raw = download(cache)
    late = pending_release_forecast(raw,now)
    from activity_barometer import load_potential
    cbo = load_potential()
    source = hashlib.sha256(b''.join(raw.values())+as_of.isoformat().encode()+version.encode()+
                            json.dumps(cbo,sort_keys=True).encode()+json.dumps(late,sort_keys=True).encode()+
                            Path(__file__).read_bytes())
    for filename in ('gdp_consensus.py','gdp_survey.py','gdp_release_nowcast.py','release_calendar.py'):
        source.update(Path(__file__).with_name(filename).read_bytes())
    fingerprint = source.hexdigest()
    path = destination/'activity-barometer.json'
    prior = json.loads(path.read_bytes()) if path.exists() else {}
    check_gdpnow_vintage(prior, late, as_of)
    if not rebuild and prior.get('source_sha256')==fingerprint:
        return
    results = build(raw,version,cbo,as_of,late)
    results['source_sha256'] = fingerprint
    (destination/'automation').mkdir(parents=True,exist_ok=True)
    atomic_json(destination/'automation/activity-potential.json',cbo)
    atomic_json(path,results)
    print(json.dumps({key:results[key] for key in ('target_quarter','value','consensus','predicted_surprise')}),flush=True)


if __name__=='__main__':
    cli = ArgumentParser()
    cli.add_argument('--output-dir',type=Path,default=ROOT)
    cli.add_argument('--cache-dir',type=Path)
    cli.add_argument('--as-of',type=date.fromisoformat)
    cli.add_argument('--rebuild',action='store_true')
    given = cli.parse_args()
    run(given.output_dir,given.cache_dir,given.as_of,given.rebuild)
