"""Refresh official BLS indexes directly while retaining verified older history."""
from datetime import datetime,timezone
import json,os
from urllib.request import Request,urlopen
import pandas as pd

API='https://api.bls.gov/publicAPI/v2/timeseries/data/'

def download(payload):
    request=Request(API,data=json.dumps(payload).encode(),headers={'Content-Type':'application/json','User-Agent':'Inflation-data-dashboard/1.0'})
    with urlopen(request,timeout=30) as response:return json.load(response)

def refresh(history,mapping,expected=None,get=download):
    if history is None or history.empty:raise ValueError('Verified BLS index history is required for a direct-source refresh')
    old=history.copy()
    if 'date' in old:old=old.set_index('date')
    old.index=pd.PeriodIndex(old.index,freq='M')
    if not set(mapping)<=set(old):raise ValueError('Incomplete verified BLS index columns')
    year=datetime.now(timezone.utc).year
    payload=dict(seriesid=list(mapping.values()),startyear=str(year-2),endyear=str(year))
    if os.environ.get('BLS_API_KEY'):payload['registrationkey']=os.environ['BLS_API_KEY']
    result=get(payload);series=result.get('Results',{}).get('series',[])
    if result.get('status')!='REQUEST_SUCCEEDED' or {s.get('seriesID') for s in series}!=set(mapping.values()):
        raise ValueError('BLS API returned an incomplete index batch: '+str(result.get('message',[])))
    reverse={v:k for k,v in mapping.items()};columns={};missing={}
    for item in series:
        points={}
        for row in item.get('data',[]):
            if row.get('period') not in {f'M{i:02}' for i in range(1,13)}:continue
            date=pd.Period(row['year']+'-'+row['period'][1:],freq='M')
            if str(row['value']).strip() in ('-','.',''):
                missing.setdefault(reverse[item['seriesID']],set()).add(date)
                continue
            value=float(row['value'])
            if not 0<value<float('inf'):raise ValueError('Invalid BLS price index')
            points[date]=value
        values=pd.Series(points,dtype=float).sort_index()
        if values.empty or expected and values.index[-1]<pd.Period(expected,freq='M'):raise ValueError('BLS API has not published the required reference month')
        code=reverse[item['seriesID']]
        overlap=pd.concat([values.rename('new'),old[code].rename('old')],axis=1).dropna().tail(12)
        if overlap.empty or ((overlap['new']/overlap['old']-1).abs()>0.05).any():raise ValueError('BLS fallback index base or historical alignment changed: '+code)
        columns[code]=values
    recent=pd.DataFrame(columns)
    merged=recent.combine_first(old[list(mapping)]).sort_index()
    merged=merged.reindex(pd.period_range(merged.index[0],merged.index[-1],freq='M'))
    for code,dates in missing.items():
        for date in dates:
            if date in merged.index:merged.loc[date,code]=float('nan')
    merged.index.name='observation_date'
    print('Refreshed official BLS indexes directly after the FRED download failed.',flush=True)
    return merged.to_csv().encode()
