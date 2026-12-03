"""Paired payroll backtest with a publication-vintage breakeven predictor."""
from pathlib import Path
from io import BytesIO
import concurrent.futures, hashlib, json, re, sys, zipfile, urllib.request
import numpy as np
import pandas as pd
from xgboost import DMatrix
from threadpoolctl import threadpool_limits
sys.path.insert(0,'automation')
import employment_barometer as e

ROOT=Path.cwd()
OUT=ROOT/'scratch/employment-breakeven-test'
OUT.mkdir(parents=True,exist_ok=True)
sources=json.loads((OUT/'sources.json').read_text())
data=json.loads((ROOT/'labor-data.json').read_text())
public=json.loads((ROOT/'employment-barometer.json').read_text())
state=json.loads((ROOT/'automation/employment-barometer-state.json').read_text())
as_of=public['as_of']


def fetch_cached(url):
    name=url.rsplit('/',1)[-1]
    if '/potential_gdp/annual_' in url:name='annual_2019-08.csv'
    if '/potential_gdp/quarterly_' in url:name='github-quarterly_2019-08.csv'
    path=OUT/name
    if not path.exists():
        request=urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0'})
        with urllib.request.urlopen(request,timeout=120) as response:path.write_bytes(response.read())
    return path


urls=sources['cbo']+[sources['md_archive'],sources['cbo_initial_annual'],
    sources['cbo_initial_quarterly']]+sources['md_2026']
with concurrent.futures.ThreadPoolExecutor(8) as pool:
    downloaded=dict(zip(urls,pool.map(fetch_cached,urls)))

annual=pd.read_csv(downloaded[sources['cbo_initial_annual']])
annual=annual[annual.variable=='potential_labor_force']
annual_index=pd.PeriodIndex(annual.date.astype(str)+'-07',freq='M')
initial_lf=pd.Series(annual.value.to_numpy(),index=annual_index)
initial_lf=initial_lf.reindex(pd.period_range(initial_lf.index[0],initial_lf.index[-1],freq='M')).interpolate(limit_area='inside')
quarterly=pd.read_csv(downloaded[sources['cbo_initial_quarterly']])
quarterly=quarterly[quarterly.variable=='unemployment_rate_long_term']
qi=pd.PeriodIndex(quarterly.date.str.upper(),freq='Q').asfreq('M','end')
initial_u=pd.Series(quarterly.value.to_numpy(),index=qi)
initial_u=initial_u.reindex(initial_lf.index).interpolate(limit_area='inside')
projections={'2019-08':pd.DataFrame({'potential_lf':initial_lf,
    'noncyclical_rate_of_unemployment':initial_u})}
for url in sources['cbo']:
    vintage=re.search(r'55022-(20\d{2}-\d{2})',url).group(1)
    archive=zipfile.ZipFile(downloaded[url])
    name=next(n for n in archive.namelist() if Path(n).name.lower().startswith('quarterly') and n.endswith('.csv'))
    frame=pd.read_csv(BytesIO(archive.read(name)))
    if 'noncyclical_rate_of_unemployment' not in frame:
        frame=frame.rename(columns={'underlying_lt_unemployment_rate':'noncyclical_rate_of_unemployment'})
    qi=pd.PeriodIndex(frame.date.str.upper(),freq='Q').asfreq('M','end')
    frame=frame[['potential_lf','noncyclical_rate_of_unemployment']].copy()
    frame.index=qi
    frame=frame.apply(pd.to_numeric,errors='raise').dropna()
    assert frame.index.is_monotonic_increasing and not frame.index.has_duplicates
    projections[vintage]=frame.reindex(pd.period_range(frame.index[0],frame.index[-1],freq='M')).interpolate(limit_area='inside')

md={}
archive=zipfile.ZipFile(downloaded[sources['md_archive']])
for name in archive.namelist():
    if name.endswith('.csv') and '__MACOSX' not in name:
        match=re.search(r'(\d{4})[-m](\d{2})$',Path(name).stem)
        if match:md['-'.join(match.groups())]=archive.read(name)
for url in sources['md_2026']:
    vintage=re.search(r'(2026-\d{2})',url).group(1)
    md[vintage]=downloaded[url].read_bytes()


def coverage(vintage):
    frame=pd.read_csv(BytesIO(md[vintage])).iloc[1:].copy()
    index=pd.to_datetime(frame.iloc[:,0],format='mixed',errors='coerce').dt.to_period('M')
    frame.index=index
    frame=frame.loc[frame.index.notna(),['PAYEMS','CE16OV']].apply(pd.to_numeric,errors='coerce')
    assert frame.index.is_monotonic_increasing and not frame.index.has_duplicates
    return (frame.PAYEMS/frame.CE16OV.where(frame.CE16OV>0)).rolling(12,min_periods=9).mean()


dates,X,names,specs=e.inputs(data,as_of)
target=e.first_releases(e.fetch(e.FIRST_URL))
periods=e.forecast_periods(dates,next(s for s in data['series'] if s['id']=='payems')['through'],str(target.index[-1]))
y=target.reindex(periods).to_numpy()
available=periods+2
vintages=sorted(projections)
cache={}
bench=[];provenance=[]
for origin,period in zip(dates,periods):
    eligible=[v for v in vintages if pd.Period(v,'M')<origin]
    vintage=eligible[-1] if eligible else '2019-08'
    # Pre-2019 training backcasts use information known before testing starts.
    # Every scored forecast uses a CBO vintage released in an earlier month.
    md_vintage=str(origin-1) if origin>=pd.Period('2019-09','M') else '2019-08'
    assert md_vintage in md,md_vintage
    if md_vintage not in cache:cache[md_vintage]=coverage(md_vintage)
    ratio=cache[md_vintage].loc[:origin-2].dropna()
    projection=projections[vintage]
    flow=projection.potential_lf.diff()*1000*(1-projection.noncyclical_rate_of_unemployment/100)
    value=float(flow.get(period,np.nan)*ratio.iloc[-1]) if len(ratio) else np.nan
    if origin>=pd.Period('2020-01','M'):
        assert pd.Period(vintage,'M')<origin
        assert pd.Period(md_vintage,'M')<origin
    bench.append(value)
    provenance.append(dict(origin=str(origin),target=str(period),cbo_vintage=vintage,
        coverage_vintage=md_vintage,breakeven_thousands=value))
bench=np.array(bench)
# The live point is exactly the estimate displayed on the published needle.
bench[-1]=public['benchmark']
provenance[-1]['breakeven_thousands']=public['benchmark']
provenance[-1]['live_reference']='Published benchmark from the current saved labor snapshot'
extra=[]
for lag in range(13):
    values=np.full(len(bench),np.nan)
    if lag:values[lag:]=bench[:-lag]
    else:values[:]=bench
    extra.append(values)
augmented=np.column_stack([X,*extra])
assert augmented.shape[1]==X.shape[1]+13
variants={'breakeven_only':np.column_stack([X,bench]),'breakeven_lags':augmented}
published={r['date']:r['value'] for r in public['history']}
origin_indices=[i for i,d in enumerate(dates) if str(d) in published and d>=pd.Period('2020-02','M')]
rows=[]
with threadpool_limits(limits=2):
    for count,origin in enumerate(origin_indices):
        train=np.flatnonzero((dates<dates[origin])&(available<=dates[origin])&np.isfinite(y))
        if count in (0,len(origin_indices)//2,len(origin_indices)-1):
            baseline,active=e.payroll_fit(X[train],y[train],state['parameters'])
            check=float(e.predict(baseline,active,X[origin:origin+1])[0])
            assert abs(check-published[str(dates[origin])])<1e-4,(str(dates[origin]),check,published[str(dates[origin])])
        values={}
        for variant,matrix in variants.items():
            model,active=e.payroll_fit(matrix[train],y[train],state['parameters'])
            values[variant]=float(e.predict(model,active,matrix[origin:origin+1])[0])
        rows.append(dict(origin=str(dates[origin]),target=str(periods[origin]),actual=float(y[origin]) if np.isfinite(y[origin]) else None,
            baseline=published[str(dates[origin])],**values,
            benchmark=float(bench[origin]),cbo_vintage=provenance[origin]['cbo_vintage']))
        if (count+1)%12==0:print('Completed '+str(dates[origin]),flush=True)

frame=pd.DataFrame(rows)
frame.to_csv(OUT/'predictions.csv',index=False)
scored=frame.dropna(subset=['actual'])
rng=np.random.default_rng(20261202)
scores={}
for label,part in [('all',scored),('excluding_2020',scored[~scored.target.str.startswith('2020')]),('2023_onward',scored[scored.target>='2023-01'])]:
    errors=part[['baseline','breakeven_only','breakeven_lags']].sub(part.actual,axis=0)
    comparisons={}
    for variant in ['breakeven_only','breakeven_lags']:
        delta=errors.baseline.abs().to_numpy()-errors[variant].abs().to_numpy()
        # Circular three-month blocks preserve dependence in paired errors.
        boot=[]
        for _ in range(2000):
            starts=rng.integers(0,len(delta),size=int(np.ceil(len(delta)/3)))
            indices=np.concatenate([(start+np.arange(3))%len(delta) for start in starts])[:len(delta)]
            boot.append(float(delta[indices].mean()))
        comparisons[variant]=dict(improvement_thousands=float(delta.mean()),
            paired_block_bootstrap_95ci=np.quantile(boot,[.025,.975]).tolist())
    scores[label]=dict(months=len(part),mae=errors.abs().mean().to_dict(),
        rmse=errors.pow(2).mean().pow(.5).to_dict(),comparisons=comparisons)

report=dict(current=rows[-1],scores=scores,parameters=state['parameters'],
    added_features=['breakeven:lag'+str(lag) for lag in range(13)],
    interpretation='Paired expanding-window test against first-release payroll changes. Archived CBO and payroll/household-coverage vintages are used for the added predictor. Other labor indicators remain revised observations with publication-delay masks, matching the current model.',
    initialization='Pre-September-2019 training backcasts use the August 2019 CBO and FRED-MD vintage, known before the first scored forecast in February 2020.',
    vintages=vintages,
    source_sha256={url:hashlib.sha256(path.read_bytes()).hexdigest() for url,path in downloaded.items()})
(OUT/'report.json').write_text(json.dumps(report,indent=2,allow_nan=False))
(OUT/'benchmark-provenance.json').write_text(json.dumps(provenance,indent=2,allow_nan=True))
print(json.dumps(report,indent=2),flush=True)
