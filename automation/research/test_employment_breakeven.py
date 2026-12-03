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


prepared=ROOT/'automation/research/employment_breakeven_inputs.csv'
meta=json.loads((ROOT/'automation/research/employment_breakeven_inputs.json').read_text())
assert hashlib.sha256(prepared.read_bytes().replace(b'\r\n',b'\n')).hexdigest()==meta['input_sha256']
assert public['source_sha256']==meta['reference_forecast_source_sha256']
table=pd.read_csv(prepared,float_precision='round_trip')
dates,X,names,specs=e.inputs(data,as_of)
target=e.first_releases(e.fetch(e.FIRST_URL))
periods=e.forecast_periods(dates,next(s for s in data['series'] if s['id']=='payems')['through'],str(target.index[-1]))
assert dates.astype(str).tolist()==table.origin.tolist()
assert periods.astype(str).tolist()==table.target.tolist()
y=target.reindex(periods).to_numpy()
available=periods+2
bench=table.breakeven_thousands.to_numpy()
assert np.isfinite(bench).all()
for row in table.itertuples():
    if row.origin>='2020-01':
        assert pd.Period(row.cbo_vintage,'M')<pd.Period(row.origin,'M')
        assert pd.Period(row.coverage_vintage,'M')<pd.Period(row.origin,'M')
provenance=table.to_dict('records')
vintages=meta['vintages']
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
    source_sha256=meta['source_sha256'])
(OUT/'report.json').write_text(json.dumps(report,indent=2,allow_nan=False))
(OUT/'benchmark-provenance.json').write_text(json.dumps(provenance,indent=2,allow_nan=True))
print(json.dumps(report,indent=2),flush=True)
