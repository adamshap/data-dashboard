"""Read CBO's official, machine-readable economic data instead of FRED exports."""
from functools import lru_cache
from io import BytesIO
import json
from urllib.request import Request, urlopen

import numpy as np
import pandas as pd

BASE='https://raw.githubusercontent.com/US-CBO/cbo-data/main/'
PAGE='https://www.cbo.gov/data/budget-economic-data'


def fetch(url):
    with urlopen(Request(url,headers={'User-Agent':'Economic-data-dashboard/1.0'}),timeout=40) as response:
        return response.read()


def parse(catalog, files):
    candidates={d['identifier']:d for d in catalog['datasets']}
    frames=[]
    for family in ('historical_economic','economic_projections'):
        dataset=candidates[family]
        vintage=max(f['vintage'] for f in dataset['distribution'] if f['file_type']=='quarterly')
        entry=next(f for f in dataset['distribution'] if f['file_type']=='quarterly' and f['vintage']==vintage)
        frame=pd.read_csv(BytesIO(files[entry['downloadURL']]))
        if not {'date','variable','value'}<=set(frame):raise ValueError('CBO quarterly schema changed')
        frame=frame[frame.variable.isin(['real_potential_gdp','noncyclical_rate_of_unemployment'])]
        if frame.duplicated(['date','variable']).any():raise ValueError('Duplicate CBO quarterly observations')
        panel=frame.pivot(index='date',columns='variable',values='value')
        panel.index=pd.PeriodIndex(panel.index.str.upper(),freq='Q')
        frames.append(panel.astype(float))
    result=frames[1].combine_first(frames[0]).sort_index()
    for code in ['real_potential_gdp','noncyclical_rate_of_unemployment']:
        values=result[code].dropna()
        if values.empty or not values.index.equals(pd.period_range(values.index[0],values.index[-1],freq='Q')):
            raise ValueError('Incomplete CBO potential history')
        if not np.isfinite(values).all() or (values<=0).any():raise ValueError('Invalid CBO potential observations')
    return result,dict(updated=catalog['generated'][:10],url=PAGE,kind='Catalog updated')


@lru_cache(maxsize=1)
def load(get=None):
    get=get or fetch
    catalog=json.loads(get(BASE+'catalog.json'));files={}
    for dataset in catalog['datasets']:
        if dataset['identifier'] not in ('historical_economic','economic_projections'):continue
        entries=[f for f in dataset['distribution'] if f['file_type']=='quarterly']
        entry=max(entries,key=lambda f:f['vintage'])
        files[entry['downloadURL']]=get(BASE+entry['downloadURL'])
    return parse(catalog,files)


def csv(code,get=None):
    frame,metadata=load(get)
    column={'GDPPOT':'real_potential_gdp','NROU':'noncyclical_rate_of_unemployment'}[code]
    values=frame[column].dropna().rename(code)
    values.index=values.index.to_timestamp()
    return values.rename_axis('observation_date').to_csv().encode(),metadata
