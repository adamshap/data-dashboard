"""Next-quarter real GDP consensus plus a model of the first-release forecast error."""
from argparse import ArgumentParser
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from io import BytesIO
from pathlib import Path
from zoneinfo import ZoneInfo
import hashlib
import json
import re

import numpy as np
import pandas as pd
import requests
from threadpoolctl import threadpool_limits
from xgboost import XGBRegressor

from activity_barometer import ROOT, dial_position
from barometer import atomic_json

METHOD = 'xgboost-gdp-consensus-surprise-v1'
BASE = 'https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/'
CONSENSUS = BASE + 'survey-of-professional-forecasters/'
VINTAGES = BASE + 'real-time-data/data-files/xlsx/'
FILES = dict(gdp='routputMvQd', consumption='rconMvQd', production='iptMvMd',
             housing='hstartsMvMd', payroll='employMvMd', unemployment='rucQvMd')
URLS = {filename+'.xlsx': VINTAGES+filename+'.xlsx' for filename in
        [*FILES.values(), 'routput_first_second_third']}
URLS.update({'spf-growth.xlsx': CONSENSUS+'historical-data/medianGrowth.xlsx',
             'spf-release-dates.txt': CONSENSUS+'spf-release-dates.txt'})
FEATURES = ['consensus_gap', 'gdp_growth', 'consumption_growth', 'payroll_growth',
            'production_growth', 'housing_growth', 'unemployment_gap']
# Official first releases missing in the bulk archive after the federal shutdown.
MISSING_RELEASES = {'2025Q3': (4.3, '2025-12'), '2025Q4': (1.4, '2026-02')}
SETTINGS = [
    (1, 12, .25), (1, 12, .50), (1, 12, 1.00),
    (2, 30, .25), (2, 30, .50), (2, 30, 1.00),
]


def download(cache=None):
    def read(item):
        name,url = item
        path = cache / name if cache else None
        if path and path.exists():
            return name,path.read_bytes()
        response = requests.get(url, timeout=50)
        response.raise_for_status()
        if name.endswith('.xlsx') and not response.content.startswith(b'PK'):
            raise ValueError(f'Expected an Excel workbook for {name}')
        if path:
            path.write_bytes(response.content)
        return name,response.content
    if cache:
        cache.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=8) as pool:
        return dict(pool.map(read, URLS.items()))


def workbook(raw, **kw):
    return pd.read_excel(BytesIO(raw),engine='calamine',**kw)


def vintage_month(label):
    yy, unit, number = re.search(r'(\d{2})(M|Q)(\d+)$',label).groups()
    yy = int(yy)
    month = int(number) if unit=='M' else 3*int(number)-1
    return pd.Period(year=yy+(1900 if yy>60 else 2000), month=month, freq='M')


def archive(raw, filename):
    series = workbook(raw[filename+'.xlsx'],index_col=0)
    monthly = 'Qd' not in filename
    series.index = pd.PeriodIndex(series.index.str.replace(':','-' if monthly else '',regex=False),
                                  freq='M' if monthly else 'Q')
    series.columns = pd.PeriodIndex([vintage_month(label) for label in series.columns],freq='M')
    if any(not (index.is_monotonic_increasing and index.is_unique) for index in (series.index,series.columns)):
        raise ValueError(f'Invalid vintage axes in {filename}')
    return series.apply(pd.to_numeric,errors='coerce')


def survey_history(raw):
    releases = {}
    year = None
    for line in raw['spf-release-dates.txt'].decode('utf-8-sig').splitlines():
        match = re.match(r'^\s*(?:(\d{4})\s+)?Q([1-4])\s+\d+/\d+/\d+\**\s+(\d+/\d+/\d+)',line)
        if match:
            year = int(match[1]) if match[1] else year
            quarter = pd.Period(year=year,quarter=int(match[2]),freq='Q')
            released = datetime.strptime(match[3],'%m/%d/%y').date()
            if quarter == pd.Period('1990Q2',freq='Q'):
                continue  # Retrospective reconstruction in the source.
            if quarter != pd.Period(released,freq='Q') or quarter in releases:
                raise ValueError(f'Invalid survey release date for {quarter}')
            releases[quarter] = released
    frame = workbook(raw['spf-growth.xlsx'],sheet_name='RGDP')
    rows = []
    for yy,qq,one,two in frame[['YEAR','QUARTER','drgdp3','drgdp4']].itertuples(index=False,name=None):
        survey = pd.Period(year=int(yy),quarter=int(qq),freq='Q')
        if survey not in releases:
            continue
        for ahead,estimate in [(1,one),(2,two)]:
            if pd.notna(estimate):
                rows.append(dict(target=survey+ahead, survey=survey, released=releases[survey],
                                 consensus=float(estimate),survey_horizon=ahead))
    return pd.DataFrame(rows).sort_values('released')


def first_releases(raw, gdp):
    frame = workbook(raw['routput_first_second_third.xlsx'],sheet_name='DATA',header=4).dropna(subset=['Date'])
    values = pd.Series(pd.to_numeric(frame.First,errors='coerce').to_numpy(),
                       index=pd.PeriodIndex(frame.Date.str.replace(':','',regex=False),freq='Q')).dropna()
    available = {}
    for period,value in values.items():
        observed = gdp.columns[gdp.loc[period].notna()]
        if len(observed):
            available[period] = observed[0]
    for period,(value,released) in MISSING_RELEASES.items():
        period = pd.Period(period,freq='Q')
        if period not in values:
            values[period] = value
            available[period] = pd.Period(released,freq='M')
    return values,pd.Series(available)


def features(archives, when):
    # Use a completed archive month, never the partial current month's vintage.
    cutoff = pd.Period(when,freq='M')-1
    histories = {}
    for key,source in archives.items():
        vintage = source.columns[source.columns<=cutoff][-1]
        last_period = cutoff if source.index.freqstr=='M' else cutoff.asfreq('Q')
        histories[key] = source[vintage].loc[:last_period].dropna()
    gdp = histories['gdp']
    gdp_change = ((gdp/gdp.shift(1))**4-1)*100
    trailing = float(gdp_change.dropna().tail(40).mean())

    def yoy(series, count):
        period=series.index[-1]
        prior=series.get(period-count,np.nan)
        return 100*(series.iloc[-1]/prior-1)

    def growth_three_month(series):
        period=series.index[-1]
        recent=series.reindex(pd.period_range(period-2,period,freq='M'))
        prior=series.reindex(pd.period_range(period-5,period-3,freq='M'))
        if recent.isna().any() or prior.isna().any():
            return np.nan
        return 100*((recent.mean()/prior.mean())**4-1)

    jobless=histories['unemployment'].rolling(3).mean()
    return dict(trailing_average=trailing,gdp_growth=yoy(gdp,4),
                consumption_growth=yoy(histories['consumption'],4),payroll_growth=growth_three_month(histories['payroll']),
                production_growth=growth_three_month(histories['production']),housing_growth=yoy(histories['housing'],12),
                unemployment_gap=jobless.iloc[-1]-jobless.tail(12).min())


def opportunity(archives, surveys, labels, available, when):
    target = pd.Period(when,freq='Q')+1
    options = surveys[(surveys.target==target)&(surveys.released<=when)]
    if options.empty:
        return None
    survey = options.iloc[-1].to_dict()
    macro = features(archives,when)
    return dict(**survey, **macro, origin=pd.Period(when,freq='M'), date=when,
                consensus_gap=survey['consensus']-macro['trailing_average'],
                actual=labels.get(target,np.nan), available=available.get(target,pd.NaT))


def db(raw, as_of):
    archives = {key:archive(raw,filename) for key,filename in FILES.items()}
    surveys = survey_history(raw)
    labels, available = first_releases(raw,archives['gdp'])
    origins = pd.period_range('1990-07',pd.Period(as_of,freq='M')-1,freq='M')
    rows = [opportunity(archives,surveys,labels,available,month.end_time.date()) for month in origins]
    live = opportunity(archives,surveys,labels,available,as_of)
    if live is None:
        raise ValueError(f'No published survey covers the next-quarter target at {as_of}')
    return pd.DataFrame([row for row in rows if row is not None]),live


def predictions(history, rows, settings):
    depth, penalty, weight = settings
    out = []
    for row in rows.itertuples(index=False):
        # The first-release archive records the reporting month, not the day.
        # Requiring a completed release month rules out labels still unavailable on the live day.
        usable = history[(history.origin<row.origin)&(history.available<row.origin)&
                         (history.survey_horizon==row.survey_horizon)].dropna(subset=['actual'])
        if usable.target.nunique()<25:
            continue
        assert usable.target.max()<row.target
        surprise = usable.actual-usable.consensus
        # A target can contribute several monthly forecast origins. Give each quarter equal weight.
        sample_weight=1/usable.groupby('target').target.transform('size').to_numpy()
        model = XGBRegressor(n_estimators=45, max_depth=depth, learning_rate=.05,
                             min_child_weight=5, reg_lambda=penalty, objective='reg:pseudohubererror',
                             huber_slope=1.5, base_score=float(np.median(surprise)), random_state=61, n_jobs=1,
                             verbosity=0)
        x=usable[FEATURES]
        model.fit(x,surprise,sample_weight=sample_weight)
        latest=pd.DataFrame([{feature:getattr(row,feature) for feature in FEATURES}])
        correction=weight*float(model.predict(latest)[0])
        out.append(dict(date=str(row.origin), target_period=str(row.target), value=row.consensus+correction,
                        consensus=row.consensus, predicted_surprise=correction, actual=row.actual,
                        survey_horizon=row.survey_horizon, trailing_average=row.trailing_average,
                        consensus_release=row.released.isoformat()))
    return pd.DataFrame(out)


def scores(rows):
    def error(col):
        e=rows[col]-rows.actual
        return dict(rmse=float(np.sqrt(np.mean(e**2))),mae=float(np.mean(np.abs(e))))
    return dict(quarters=len(rows),model=error('value'),consensus=error('consensus'),
                trailing_average=error('trailing_average'))


def build(raw,version,benchmark,as_of):
    history,live = db(raw,as_of)
    quarter_ends=history[history.origin.map(lambda m:m.month%3==0)&history.actual.notna()]
    split=pd.Period('2012-01',freq='M')
    development=quarter_ends[(quarter_ends.origin>=pd.Period('2000-01',freq='M'))&
                             (quarter_ends.available<split)]
    holdout=quarter_ends[(quarter_ends.origin>=split)&(quarter_ends.available<pd.Period(as_of,freq='M'))]
    with threadpool_limits(limits=1):
        ranked=[]
        for spec in SETTINGS:
            fit=predictions(history,development,spec)
            ranked.append((scores(fit)['model']['rmse'],spec))
        _,settings=min(ranked)
        test=predictions(history,holdout,settings)
        if len(test)!=len(holdout):
            raise ValueError('Incomplete GDP holdout')
        forecast=predictions(history,pd.concat([history[history.origin>=split],pd.DataFrame([live])]),settings)
    grouped=test[~test.target_period.str.startswith('2020')]
    diagnostics=dict(holdout=scores(test),excluding_2020=scores(grouped),start=test.target_period.iloc[0],
                     end=test.target_period.iloc[-1],development_rank=ranked,settings=settings)
    columns=['date','value','target_period','consensus','predicted_surprise','consensus_release']
    rows=forecast[columns].to_dict('records')
    for row in rows:
        row['benchmark']=benchmark['growth'][row['target_period']]
    gaps=[r['value']-r['benchmark'] for r in rows]
    scale=dict(min_gap=min(gaps),max_gap=max(gaps))
    for row in rows:
        row['position']=dial_position(row['value'],row['benchmark'],scale)
    last=rows[-1]
    if last['date']!=str(live['origin']) or last['target_period']!=str(live['target']):
        raise ValueError('The latest survey has insufficient prior forecast errors for its horizon')
    public=dict(version=version,model='xgboost',estimator_method=METHOD,kind='next_quarter_gdp',
                target_rate='quarterly_annualized',units='percent',as_of=as_of.isoformat(),as_of_month=last['date'],
                target_quarter=last['target_period'],benchmark_source=benchmark,value=last['value'],
                benchmark=last['benchmark'],position=last['position'],scale=scale,history=rows,
                forecast_mode='consensus_plus_surprise',consensus=last['consensus'],
                predicted_surprise=last['predicted_surprise'],
                consensus_release=last['consensus_release'],diagnostics=diagnostics,
                methodology='Published consensus plus an XGBoost estimate of first-release GDP minus consensus, '
                            'trained on archived economic data and evaluated against first GDP releases.')
    return public,test


def run(destination, cache=None, as_of=None, report=None):
    as_of=as_of or datetime.now(ZoneInfo('America/New_York')).date()
    raw=download(cache)
    version=json.loads((ROOT/'spending-manifest.json').read_bytes())['version']
    benchmark=json.loads((ROOT/'automation/activity-potential.json').read_bytes())
    fingerprint=hashlib.sha256(b''.join(raw.values())+str(as_of).encode()+version.encode()+
                               Path(__file__).read_bytes()+json.dumps(benchmark).encode()).hexdigest()
    path=destination/'gdp-forecast.json'
    if path.exists() and json.loads(path.read_bytes()).get('source_sha256')==fingerprint and report is None:
        return
    result,test=build(raw,version,benchmark,as_of)
    result['source_sha256']=fingerprint
    atomic_json(path,result)
    if report:
        test.to_csv(report,index=False)
    print(json.dumps({key:result[key] for key in ('target_quarter','value','consensus','predicted_surprise','diagnostics')}),flush=True)


if __name__=='__main__':
    parser=ArgumentParser()
    parser.add_argument('--output-dir',type=Path,default=ROOT)
    parser.add_argument('--cache-dir',type=Path)
    parser.add_argument('--as-of',type=date.fromisoformat)
    parser.add_argument('--report',type=Path)
    args=parser.parse_args()
    args.output_dir.mkdir(parents=True,exist_ok=True)
    run(args.output_dir,args.cache_dir,args.as_of,args.report)
