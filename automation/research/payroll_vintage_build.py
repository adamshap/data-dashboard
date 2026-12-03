from pathlib import Path
from io import BytesIO
import json,sys,zipfile,subprocess,hashlib
import numpy as np
import pandas as pd
ROOT=Path.cwd();OUT=ROOT/'scratch/employment-vintage';sys.path.insert(0,str(ROOT/'automation'))
import labor as l
import employment_barometer as e
data=json.loads((ROOT/'labor-data.json').read_text()); catalog=json.loads((ROOT/'automation/labor-catalog.json').read_text())
comparison=pd.read_csv(ROOT/'scratch/employment-consensus/scored-comparison.csv')
comparison['cutoff']=(pd.to_datetime(comparison.release)-pd.Timedelta(days=1)).dt.strftime('%Y-%m-%d')
LATEST=comparison.cutoff.max(); archives={}
for path in (OUT/'alfred').glob('*.zip'):
    with zipfile.ZipFile(path) as z:df=pd.read_csv(BytesIO(z.read('obs._by_real-time_period.csv')),na_values=['.'])
    assert df.columns.tolist()==['period_start_date',path.stem,'realtime_start_date','realtime_end_date'],path
    df=df.rename(columns={path.stem:'value'}).fillna({'realtime_end_date':'9999-12-31'})
    archives[path.stem]=df

def native(code,cutoff,revised=False):
    df=archives[code]; selected=df[(df.realtime_start_date<=cutoff)&(df.realtime_end_date>=cutoff)]
    assert not selected.period_start_date.duplicated().any(),(code,cutoff)
    result=selected.set_index('period_start_date').value
    if revised:
        last=df[(df.realtime_start_date<=LATEST)&(df.realtime_end_date>=LATEST)].set_index('period_start_date').value
        result=last.reindex(result.index).where(result.notna())
    result=result.dropna(); result.index=pd.DatetimeIndex(pd.to_datetime(result.index));return result

def monthly(code,cutoff,frequency='Monthly',revised=False):
    v=native(code,cutoff,revised)
    # CBO noncyclical unemployment includes published forecasts; dashboard only uses completed quarters.
    if code=='NROU':v=v.loc[v.index.to_period('Q')<pd.Timestamp(cutoff).to_period('Q')]
    if frequency=='Quarterly':v.index=v.index.to_period('Q').asfreq('M')
    else:v=v.groupby(v.index.to_period('M')).mean()
    assert not v.index.duplicated().any(),code
    return v

atlanta=json.loads((OUT/'atlanta-catalog.json').read_text())
mapping={};mapping_diagnostics=[]
for s in data['series']:
    if not s['id'].startswith('wgt_'):continue
    orig=pd.Series(s['levels'],index=pd.PeriodIndex(data['dates'],freq='M'),dtype=float)
    candidates=[]
    for code,title in atlanta.items():
        # Require the identical smoothing horizon, not a substitute measure.
        horizon='12-Month' if '12-month moving average' in s['definition'] else None if 'unsmoothed' in s['definition'] else '3-Month'
        if horizon and not title.startswith(horizon):continue
        if horizon is None and title.startswith(('3-Month','12-Month')):continue
        v=monthly(code,LATEST); pair=pd.concat([orig,v],axis=1).dropna().loc['2023-01':]
        if len(pair)<24:continue
        err=(pair.iloc[:,0]-pair.iloc[:,1]).abs();candidates.append((float(err.mean()),float(err.max()),code,len(pair)))
    candidates.sort()
    if candidates and candidates[0][0]<.005 and candidates[0][1]<.011:
        mapping[s['id']]=candidates[0][2]
        if s['id'] in ('wgt_data_overall_overall','wgt_data_chart2_overall_median'):
            mapping[s['id']]='FRBATLWGT3MMAUMHWGO'
    mapping_diagnostics.append(dict(id=s['id'],name=s['name'],matched=mapping.get(s['id']),best=candidates[:2]))
(OUT/'atlanta-mapping.json').write_text(json.dumps(mapping_diagnostics,indent=2))
print('Atlanta matches',len(mapping),'of 80',flush=True)

repo=OUT/'indeed-repo'; commits=[]
for row in (OUT/'indeed-commit-history.txt').read_text().splitlines():
    sha,stamp=row.split();commits.append((pd.Timestamp(stamp).tz_convert('UTC'),sha))
commits.sort(); indeed_cache={}
def indeed(cutoff,revised=False):
    cutoff_end=pd.Timestamp(cutoff,tz='America/New_York')+pd.Timedelta(days=1)
    available=[(t,s) for t,s in commits if t<cutoff_end]
    if not available:return []
    sha=available[-1][1]
    if sha not in indeed_cache:
        blobs=[]
        for filename in ['posted-wage-growth-by-country.csv','posted-wage-growth-by-sector.csv']:
            result=subprocess.run(['git','show',sha+':'+filename],cwd=repo,capture_output=True)
            if result.returncode:return []
            blobs.append(result.stdout)
        try:indeed_cache[sha]=l.parse_indeed(*blobs)
        except Exception as ex:
            print('Indeed unavailable schema',sha,str(ex),flush=True);indeed_cache[sha]=[]
    items=indeed_cache[sha]
    if not revised:return items
    lookup={s['id']:s for s in data['series']}
    out=[]
    for item in items:
        if item['id'] not in lookup:continue
        published=item['_levels'];latest=pd.Series(lookup[item['id']]['levels'],index=pd.PeriodIndex(data['dates'],freq='M'),dtype=float)
        values=latest.reindex(published.index).where(published.notna())
        if values.notna().any():out.append({**item,'_levels':values,'_rates':{**item['_rates'],'reported':values}})
    return out

def snapshot(cutoff,revised=False):
    items=[];values={}
    for spec in catalog:
        v=monthly(spec['code'],cutoff,spec['frequency'],revised)
        if v.empty:continue
        values[spec['id']]=v
        if spec['kind']!='deflator':items.append(l.fred_item(spec,v))
    by={s['id']:s for s in items}
    for key,deflator in [('ces0500000003','cpiaucsl'),('ces0500000011','cpiaucsl'),('ahetpi','cwsr0000sa0'),('ces0500000030','cwsr0000sa0')]:
        if key not in by or deflator not in values:continue
        original=by[key];v=original['_levels']/values[deflator]*100
        spec=dict(id='real_'+key,name='Real '+original['name']+' (CPI-adjusted)',group='Wages · Real earnings',frequency='Monthly',level_unit='1982–84 dollars',seasonal_adjustment='SA')
        if v.notna().any():items.append(l.measure(spec,v,'Dashboard calculations · BLS'))
    items.extend(l.derived(items))
    for s in data['series']:
        if s['id'] not in mapping:continue
        v=monthly(mapping[s['id']],cutoff,revised=revised)
        first=pd.Series(s['levels'],index=pd.PeriodIndex(data['dates'],freq='M'),dtype=float).first_valid_index()
        v=v.loc[first:]
        if v.empty:continue
        items.append({**s,'_levels':v,'_rates':{'reported':v}})
    items.extend(indeed(cutoff,revised))
    idx=pd.period_range('1980-01',pd.Period(cutoff[:7],freq='M'),freq='M')
    by={s['id']:s for s in items};output=[]
    for template in data['series']:
        key=template['id'];s=by.get(key)
        rates=['reported'] if 'reported' in template['rates'] else ['three','year'] if template['frequency']=='Quarterly' else ['monthly','year']
        # Unverifiable sources are missing, never silently taken from today's data.
        output.append({**template,'rates':{r:s['_rates'][r].reindex(idx).to_numpy(dtype=float) if s else np.full(len(idx),np.nan) for r in rates}})
    return dict(dates=idx.astype(str).tolist(),series=output),by

if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser();parser.add_argument('--probe',action='store_true');args=parser.parse_args()
    if args.probe:
        for cutoff in ['2010-01-07','2023-02-02','2026-11-05']:
            d,items=snapshot(cutoff);dates,X,n,s=e.inputs(d,cutoff)
            print(cutoff,len(items),X.shape,'payroll through',str(items['payems']['_levels'].last_valid_index()),'finite',int(np.isfinite(X[-1]).sum()),flush=True)
    else:
        for i,row in comparison.iterrows():
            dest=OUT/'matrices'/(row.target+'.npz');dest.parent.mkdir(exist_ok=True)
            if dest.exists():continue
            payload={};coverage={}
            for variant,revised in [('vintage',False),('revised',True)]:
                d,items=snapshot(row.cutoff,revised);dates,X,n,s=e.inputs(d,row.release)
                # The target payroll observation must not exist in the archived snapshot.
                assert items['payems']['_levels'].last_valid_index()<pd.Period(row.target,'M'),row.target
                assert dates[-1]-1==pd.Period(row.target,'M'),row.target
                payload[variant]=X.astype(np.float32);coverage[variant]=len(items)
            assert payload['vintage'].shape==payload['revised'].shape
            np.savez_compressed(dest,**payload,dates=dates.astype(str).to_numpy(dtype=str),features=np.array(n),cutoff=row.cutoff,target=row.target,coverage=json.dumps(coverage))
            if (i+1)%10==0 or i==0:print('Built',i+1,'/',len(comparison),row.target,coverage,flush=True)
        print('BUILD COMPLETE',flush=True)
