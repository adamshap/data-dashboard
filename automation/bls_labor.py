"""Official BLS labor identifiers and recent observations; retain verified history."""
from datetime import datetime
from io import BytesIO
import json
import os
from pathlib import Path
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
API = 'https://api.bls.gov/publicAPI/v2/timeseries/data/'
ALIASES = {
    'AHETPI':'CES0500000008', 'CES0500000030':'CES0500000030',
    'PAYEMS':'CES0000000001', 'USPRIV':'CES0500000001', 'USGOVT':'CES9000000001',
    'MANEMP':'CES3000000001', 'USCONS':'CES2000000001', 'USTPU':'CES4000000001',
    'USPBS':'CES6000000001', 'USEHS':'CES6500000001', 'USLAH':'CES7000000001',
    'TEMPHELPS':'CES6056132001', 'AWHAETP':'CES0500000002', 'AWHI':'CES0500000034',
    'AWHMAN':'CES3000000007', 'USMINE':'CES1000000001', 'DMANEMP':'CES3100000001',
    'NDMANEMP':'CES3200000001', 'USWTRADE':'CES4142000001', 'USTRADE':'CES4200000001',
    'USINFO':'CES5000000001', 'USFIRE':'CES5500000001', 'USSERV':'CES8000000001',
    'ECIWAG':'CIS2020000000000I', 'ECICOM':'CIS2010000000000I',
    'ECIALLCIV':'CIS1010000000000I', 'ECIBEN':'CIS2030000000000I',
    'ECIGVTCOM':'CIS3010000000000I', 'ECIGVTWAG':'CIS3020000000000I',
    'ECIGVTBEN':'CIS3030000000000I',
    'COMPNFB':'PRS85006103', 'COMPRNFB':'PRS85006153', 'ULCNFB':'PRS85006113',
    'HCOMPBS':'PRS84006103', 'ULCBS':'PRS84006113', 'ULCMFG':'PRS30006113',
    'HOANBS':'PRS85006033', 'OPHNFB':'PRS85006093', 'OPHPBS':'PRS84006093',
    'OPHMFG':'PRS30006093',
    'EMRATIO':'LNS12300000', 'CIVPART':'LNS11300000', 'UNRATE':'LNS14000000',
    'U1RATE':'LNS13025670', 'U2RATE':'LNS14023621', 'U4RATE':'LNS13327707',
    'U5RATE':'LNS13327708', 'U6RATE':'LNS13327709', 'UEMPMEAN':'LNS13008275',
    'UEMPMED':'LNS13008276', 'UEMP27OV':'LNS13008636', 'UEMP15OV':'LNS13008516',
    'UEMPLT5':'LNS13008396', 'UEMP5TO14':'LNS13008756', 'UNEMPLOY':'LNS13000000',
    'CE16OV':'LNS12000000', 'CLF16OV':'LNS11000000', 'NILFWJN':'LNS15026639',
    'CPIAUCSL':'CUSR0000SA0', 'CWSR0000SA0':'CWSR0000SA0',
}


def bls_id(code):
    if code in ALIASES:return ALIASES[code]
    if code.startswith(('CES','CIS','LNS','LNU','CUSR','CWSR')):return code
    if code.startswith('LEU') and code.endswith('Q'):return code[:-1]
    if code.startswith('JTS'):
        suffix=code[-3:]
        industry='100000' if code.startswith('JTS1000') else '000000'
        return 'JTS'+industry+'000000000'+suffix
    return None


def request_batch(ids, get=None):
    year=datetime.now(ZoneInfo('America/New_York')).year
    payload=dict(seriesid=ids,startyear=str(year-2),endyear=str(year))
    if os.environ.get('BLS_API_KEY'):payload['registrationkey']=os.environ['BLS_API_KEY']
    req=Request(API,data=json.dumps(payload).encode(),headers={
        'Content-Type':'application/json','User-Agent':'Economic-data-dashboard/1.0'})
    if get is None:
        with urlopen(req,timeout=40) as response:result=json.load(response)
    else:result=json.loads(get(req))
    if result.get('status')!='REQUEST_SUCCEEDED':
        raise ValueError('BLS labor request failed: '+str(result.get('message')))
    rows={s['seriesID']:s.get('data',[]) for s in result.get('Results',{}).get('series',[])}
    if set(rows)!=set(ids) or any(not rows[code] for code in ids):
        raise ValueError('BLS labor request omitted series: '+str(result.get('message')))
    return rows


def observations(rows, quarterly=False):
    values={}
    for row in rows:
        period=row['period']
        if quarterly:
            if period not in {'Q01','Q02','Q03','Q04'}:continue
            date=pd.Period(row['year']+'Q'+period[-1],freq='Q').asfreq('M')
        else:
            if period not in {f'M{i:02d}' for i in range(1,13)}:continue
            date=pd.Period(row['year']+'-'+period[-2:],freq='M')
        if date in values:raise ValueError('Duplicate BLS reference period')
        value=str(row['value']).replace(',','').strip()
        values[date]=np.nan if value in {'-','.',''} else float(value)
    result=pd.Series(values,dtype=float).sort_index()
    if result.dropna().empty or not np.isfinite(result.dropna()).all():
        raise ValueError('Empty or invalid BLS observations')
    if result.index[-1]>pd.Period(datetime.now(ZoneInfo('America/New_York')).strftime('%Y-%m'),freq='M'):
        raise ValueError('Future BLS labor observation')
    return result


def refresh(specs, previous, get=request_batch):
    """Return native observations, never turn a quarterly index into monthly data."""
    mapping={s['code']:bls_id(s['code']) for s in specs}
    if any(code is None for code in mapping.values()):raise ValueError('Unsupported BLS mapping')
    raw=get(list(dict.fromkeys(mapping.values())))
    existing={s['id']:s for s in previous.get('series',[])}
    result={}
    for spec in specs:
        values=observations(raw[mapping[spec['code']]],spec['frequency']=='Quarterly')
        old=existing.get(spec['id'])
        if old is None and spec.get('kind')=='deflator':
            numerator='ces0500000003' if spec['code']=='CPIAUCSL' else 'ahetpi'
            if numerator in existing and 'real_'+numerator in existing:
                nominal=pd.Series(existing[numerator]['levels'],dtype=float)
                real=pd.Series(existing['real_'+numerator]['levels'],dtype=float)
                old={'levels':list(nominal/real*100)}
        if old is None:raise ValueError('Verified history required for '+spec['code'])
        history=pd.Series(old['levels'],index=pd.PeriodIndex(previous['dates'],freq='M'),dtype=float).dropna()
        common=pd.concat([values.rename('new'),history.rename('old')],axis=1).dropna().tail(12)
        if common.empty:raise ValueError('BLS observations do not connect to '+spec['code'])
        # Detect wrong units/SA status/identifier before combining sources.
        scale=common['old'].abs().clip(lower=1)
        if ((common['new']-common['old']).abs()/scale>0.05).any():
            raise ValueError('BLS historical alignment or units changed: '+spec['code'])
        if values.last_valid_index()<history.index[-1]:raise ValueError('BLS source regressed: '+spec['code'])
        merged=values.combine_first(history).sort_index()
        # An explicitly missing new observation supersedes a previous value.
        merged.loc[values[values.isna()].index]=np.nan
        result[spec['id']]=merged
    return result
