"""Native public agency histories for dashboard feeds formerly exported by FRED."""
from datetime import datetime
from functools import lru_cache
from io import BytesIO, StringIO
from pathlib import Path
import re
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen

import numpy as np
import pandas as pd

ROOT=Path(__file__).resolve().parents[1]
G17='https://www.federalreserve.gov/releases/g17/ipdisk/'
G17_CODES={'INDPRO':'B50001','IPMAN':'GMF','IPDMAN':'GMFD','IPNMAN':'GMFN',
    'IPMINE':'G21','IPUTIL':'G2211A2','IPG3361T3S':'G3361T3','IPCONGD':'B51000',
    'IPBUSEQ':'B52100','IPB52300S':'B52300','IPB54100S':'B54100','IPMAT':'B53000',
    'TCU':'B50001','MCUMFN':'GMF','CAPUTLG21S':'G21','CAPUTLG2211A2S':'G2211A2'}
HOUSING={'HOUST':'starts','PERMIT':'permits','UNDCONTSA':'under','COMPUTSA':'comps','HSN1F':'sold'}
CFNAI_URL='https://api.data.chicagofed.org/CFNAI/cfnai-data-series-csv.csv'
BEA2='https://apps.bea.gov/national/Release/XLS/Survey/Section2All_xls.xlsx'
BEA7='https://apps.bea.gov/national/Release/XLS/Survey/Section7All_xls.xlsx'
RETAIL='https://www.census.gov/retail/marts/www/adv44X72.txt'
PR='https://downloadt.bls.gov/pub/time.series/pr/pr.data.1.AllData'
SUPPORTED=set(G17_CODES)|set(HOUSING)|{'CFNAI','CFNAIMA3','CFNAIDIFF','OPHNFB','OPHPBS','OPHMFG',
    'GDPPOT','NROU','RPI','DSPIC96','W875RX1','PSAVERT','A939RX0Q048SBEA','GDPC1','RSAFS','RRSFS','MORTGAGE30US','HPIPONM226S','GDPNOW'}


@lru_cache(maxsize=32)
def fetch(url):
    from spending import fetch as download
    return download(url)


def annual_rows(raw,code=None):
    """G.17 code/year plus twelve months, or Census year plus available months."""
    values={}
    for line in raw.decode('utf-8-sig').splitlines():
        pattern=r'^"'+re.escape(code)+r'"\s+(\d{4})\s+(.+)$' if code else r'^\s*(\d{4})\s+(.+)$'
        match=re.match(pattern,line)
        if not match:continue
        cells=match[2].split()
        if len(cells)>12:raise ValueError('Unexpected monthly columns')
        for month,value in enumerate(cells,1):
            date=pd.Period(year=int(match[1]),month=month,freq='M')
            if date in values:raise ValueError('Duplicate agency date')
            values[date]=float(value) if value not in {'NA','NaN','ND','.'} else np.nan
    result=pd.Series(values,dtype=float).sort_index().dropna()
    if result.empty or not np.isfinite(result).all():raise ValueError('Empty agency monthly series: '+str(code))
    return result


def housing(raw,code):
    with pd.ExcelFile(BytesIO(raw)) as book:
        sheet='Monthly' if code=='HSN1F' else 'Seasonally Adjusted'
        frame=book.parse(sheet,header=None)
    # The sold workbook contains NSA totals first and SAAR totals later.
    column=next((i for i in range(1,len(frame.columns)) if frame[i].astype(str).str.contains('Seasonally Adjusted Annual Rate',case=False).any()),None) if code=='HSN1F' else 1
    if code=='HSN1F':
        header=' '.join(frame.head(6).astype(str).to_numpy().ravel())
        if 'seasonally adjusted' not in header.lower():raise ValueError('Census new-home sales SAAR header missing')
        # Explicit total SAAR column is established from the header, never NSA.
        candidates=[i for i in frame if frame[i].head(6).astype(str).str.match(r'^Seasonally adjusted annual rate$',case=False).any()]
        if len(candidates)!=1:raise ValueError('Census new-home sales SAAR column ambiguous')
        column=candidates[0]
    dates=pd.to_datetime(frame[0],errors='coerce')
    valid=dates.notna()
    values=pd.Series(pd.to_numeric(frame.loc[valid,column],errors='coerce').to_numpy(),index=pd.DatetimeIndex(dates[valid]).to_period('M')).dropna()
    if values.empty or values.index.has_duplicates or not values.index.is_monotonic_increasing:raise ValueError('Invalid Census housing history')
    if (values<=0).any():raise ValueError('Nonpositive Census housing quantity')
    return values


@lru_cache(maxsize=1)
def productivity():
    from bls_labor import ALIASES, observations, request_batch
    codes=['OPHNFB','OPHPBS','OPHMFG'];mapping={code:ALIASES[code] for code in codes}
    frame=pd.read_csv(BytesIO(fetch(PR)),sep='\t');frame.columns=frame.columns.str.strip()
    frame=frame.apply(lambda c:c.str.strip() if c.dtype=='object' else c)
    raw=request_batch(list(mapping.values()));result={}
    for code,bls in mapping.items():
        part=frame[(frame.series_id==bls)&frame.period.isin(['Q01','Q02','Q03','Q04'])]
        dates=pd.PeriodIndex(part.year.astype(str)+'Q'+part.period.str[-1],freq='Q').asfreq('M')
        history=pd.Series(pd.to_numeric(part.value).to_numpy(),index=dates).sort_index()
        recent=observations(raw[bls],True)
        if not history.index.intersection(recent.index).size:raise ValueError('BLS productivity history does not connect')
        result[code]=recent.combine_first(history).sort_index()
    return result


def agency_series(code):
    if code in G17_CODES:
        utilization=code in {'TCU','MCUMFN','CAPUTLG21S','CAPUTLG2211A2S'}
        values=annual_rows(fetch(G17+('utl_sa.txt' if utilization else 'ip_sa.txt')),G17_CODES[code])
        if not utilization:
            base=values.loc['2022']
            if len(base)!=12 or (base<=0).any():raise ValueError('Complete 2022 G.17 index base required')
            values=values/base.mean()*100
        return values
    if code in HOUSING:
        family='nrs' if code=='HSN1F' else 'nrc'
        return housing(fetch(f'https://www.census.gov/construction/{family}/xls/{HOUSING[code]}_cust.xlsx'),code)
    if code in {'CFNAI','CFNAIMA3','CFNAIDIFF'}:
        frame=pd.read_csv(BytesIO(fetch(CFNAI_URL)))
        column={'CFNAI':'CFNAI','CFNAIMA3':'CFNAI_MA3','CFNAIDIFF':'DIFFUSION'}[code]
        return pd.Series(pd.to_numeric(frame[column],errors='coerce').to_numpy(),index=pd.PeriodIndex(frame.Date.str.replace('/','-'),freq='M')).dropna()
    if code in {'OPHNFB','OPHPBS','OPHMFG'}:return productivity()[code]
    if code in {'GDPPOT','NROU'}:
        from cbo_economic import load
        frame,_=load();values=frame[{'GDPPOT':'real_potential_gdp','NROU':'noncyclical_rate_of_unemployment'}[code]].dropna().copy()
        values.index=values.index.asfreq('M');return values
    if code in {'RPI','DSPIC96','W875RX1','PSAVERT','A939RX0Q048SBEA','GDPC1'}:
        from spending import bea_table
        if code=='GDPC1':
            frame,_=bea_table(fetch('https://apps.bea.gov/national/Release/XLS/Survey/Section1All_xls.xlsx'),'T10106-Q',['A191RX'])
            # BEA Table 1.1.6 reports millions. GDPC1 and CBO potential use billions.
            return frame['A191RX']/1000
        if code=='A939RX0Q048SBEA':
            frame,_=bea_table(fetch(BEA7),'T70100-Q',['A939RX']);return frame['A939RX']
        bea={'RPI':'A065RC','DSPIC96':'A067RX','W875RX1':'W875RX','PSAVERT':'A072RC'}[code]
        frame,_=bea_table(fetch(BEA2),'T20600-M',[bea]);values=frame[bea]
        if code in {'DSPIC96','W875RX1'}:values=values/1000
        if code=='RPI':
            indexes=pd.read_excel(ROOT/'inflation.xlsx',sheet_name='BEA price indexes').set_index('date')
            indexes.index=pd.PeriodIndex(indexes.index,freq='M')
            values=values/indexes['headline']*100/1000
        return values.dropna()
    if code=='RSAFS':return annual_rows(fetch(RETAIL).split(b'SEASONAL FACTORS')[0])
    if code=='RRSFS':
        indexes=pd.read_excel(ROOT/'inflation.xlsx',sheet_name='BLS price indexes').set_index('date')
        indexes.index=pd.PeriodIndex(indexes.index,freq='M')
        return (agency_series('RSAFS')/indexes.CPIAUCSL*100).dropna()
    if code=='MORTGAGE30US':
        frame=pd.read_excel(BytesIO(fetch('https://www.freddiemac.com/pmms/docs/historicalweeklydata.xlsx')),header=None)
        dates=pd.to_datetime(frame[0],errors='coerce');valid=dates.notna()
        weekly=pd.Series(pd.to_numeric(frame.loc[valid,1],errors='coerce').to_numpy(),index=pd.DatetimeIndex(dates[valid]))
        return weekly.groupby(weekly.index.to_period('M')).mean().dropna()
    if code=='HPIPONM226S':
        frame=pd.read_csv(BytesIO(fetch('https://www.fhfa.gov/hpi/download/monthly/hpi_master.csv')))
        part=frame[(frame.hpi_type=='traditional')&(frame.hpi_flavor=='purchase-only')&(frame.frequency=='monthly')&(frame.place_id=='USA')]
        if part.empty:raise ValueError('FHFA national purchase-only monthly panel missing')
        dates=pd.PeriodIndex(year=part.yr.astype(int),month=part.period.astype(int),freq='M')
        return pd.Series(pd.to_numeric(part.index_sa).to_numpy(),index=dates).sort_index()
    if code=='GDPNOW':
        from gdp_release_nowcast import GDPNOW_URL,atlanta_forecasts
        raw=fetch(GDPNOW_URL)
        header=pd.read_excel(BytesIO(raw),sheet_name='TrackingHistory',header=None,nrows=2)
        target=re.search(r'\b(\d{4}q[1-4])\b',str(header.iat[1,0]),re.I)
        if not target:raise ValueError('Atlanta GDPNow target quarter missing')
        frame=atlanta_forecasts(raw,pd.Period(target[1].upper(),freq='Q'))
        frame=frame.sort_values('date').drop_duplicates('target',keep='last')
        return pd.Series(frame.gdpnow.to_numpy(),index=pd.PeriodIndex(frame.target,freq='Q').asfreq('M')).sort_index()
    raise KeyError(code)


def csv_for_url(url):
    query=parse_qs(urlsplit(url).query)
    codes=query.get('id',[''])[0].split(',')
    columns={}
    for code in codes:
        values=agency_series(code).copy()
        # FRED exports native quarterly observations at quarter start.
        values.index=values.index.asfreq('Q').to_timestamp() if code in {'OPHNFB','OPHPBS','OPHMFG','GDPPOT','NROU','GDPC1','A939RX0Q048SBEA','GDPNOW'} else values.index.to_timestamp()
        columns[code]=values
    return pd.DataFrame(columns).sort_index().rename_axis('observation_date').to_csv().encode()
