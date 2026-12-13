"""Small browser snapshots and lossless, content-addressed series histories.

The complete public JSON/CSV/Excel files remain unchanged. This packaging step
runs on every deployment, including deployments from automatic data updates.
"""
import hashlib
import json
import math
from pathlib import Path

DEFAULTS={'':{'headline','core'},'spending-':{'real_pce'},'labor-':{'unrate','vacancy_unemployment'}}

def public_labor_snapshot(data):
    """Include total payroll employment for pre-trends and the requested industry levels."""
    published_levels={'payems','ces6562000001','uslah'}
    hidden={s['id'] for s in data['series']
            if not s['id'].endswith('_change') and s['group'] in
            {'Employment · Payroll levels','Employment · Household survey'} and s['id'] not in published_levels}
    return {**data,
            'series':[s for s in data['series'] if s['id'] not in hidden],
            'groups':[['Employment · Household changes' if name=='Employment · Household survey' else name,
                       [key for key in ids if key not in hidden],family]
                      for name,ids,family in data['groups'] if any(key not in hidden for key in ids)],
            'series_releases':{key:value for key,value in data.get('series_releases',{}).items() if key not in hidden}}

def compact(values):
    present=[i for i,v in enumerate(values) if v is not None]
    return dict(start=present[0],values=values[present[0]:present[-1]+1]) if present else dict(start=0,values=[])

def history(series):
    result=dict(id=series['id'],rates={k:compact(v) for k,v in series['rates'].items()})
    if 'stock_closes' in series:result['stock_closes']=series['stock_closes']
    if 'levels' in series:result['levels']=compact(series['levels'])
    if 'quarterly' in series:
        q=series['quarterly']
        result['quarterly']={**q,'levels':compact(q['levels']),'rates':{k:compact(v) for k,v in q['rates'].items()}}
    return result

def heatmap(series,dates):
    rates=series['rates']
    rate='reported' if 'reported' in rates else next((r for r in ['year','three','six','annualized','monthly'] if any(v is not None for v in rates.get(r,[]))),'year')
    values=rates.get(rate,[])
    reference=[] if series.get('benchmark_unavailable') else [v for d,v in zip(dates,values) if '2016-01'<=d<='2019-12' and v is not None]
    mean=sum(reference)/len(reference) if len(reference)>=2 else None
    sd=math.sqrt(sum((v-mean)**2 for v in reference)/(len(reference)-1)) if mean is not None else None
    present=[i for i,v in enumerate(values) if v is not None]
    latest=present[-1] if present else -1
    indices=sorted(set(range(max(0,len(dates)-12),len(dates)))|({latest} if latest>=0 else set()))
    return dict(mean=mean,sd=sd,n=len(reference),latestIndex=latest,points=[[i,values[i]] for i in indices if i<len(values) and values[i] is not None])

def write_content(output,value):
    raw=(json.dumps(value,separators=(',',':'),ensure_ascii=False,allow_nan=False)+'\n').encode('utf-8')
    name='assets/data/'+hashlib.sha256(raw).hexdigest()[:24]+'.json'
    path=output/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(raw)
    return name

def stage(output,prefix):
    output=Path(output)
    data=json.loads((output/(prefix+'data.json')).read_text(encoding='utf-8'))
    manifest_path=output/(prefix+'manifest.json')
    manifest=json.loads(manifest_path.read_text(encoding='utf-8'))
    preview={k:v for k,v in data.items() if k not in ('series','deflators','census_observations','input_releases')}
    preview.update(browser_schema=1,version=manifest['version'],series=[])
    for series in data['series']:
        packed=history(series)
        metadata={k:v for k,v in series.items() if k not in ('rates','levels','quarterly','stock_closes')}
        metadata.update(rates={k:[] for k in series['rates']},history_url=write_content(output,packed))
        if prefix in DEFAULTS:metadata['heatmap_preview']=heatmap(series,data['dates'])
        metadata['available_rates']=[rate for rate,values in series['rates'].items() if any(value is not None for value in values)]
        if 'levels' in series:metadata['levels']=[]
        if 'quarterly' in series:metadata['quarterly']={**series['quarterly'],'levels':[],'rates':{k:[] for k in series['quarterly']['rates']}}
        if series['id'] in DEFAULTS.get(prefix, ()):metadata['history']=packed
        preview['series'].append(metadata)
    manifest.update(browser_schema=1,browser_data=write_content(output,preview))
    manifest_path.write_text(json.dumps(manifest,separators=(',',':'))+'\n',encoding='utf-8')
    return preview
