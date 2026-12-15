"""Refresh PCE and CPI sources independently and publish one complete snapshot."""
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
import argparse
import hashlib
import json
import os
import re
import urllib.request
from urllib.parse import urlsplit
import numpy as np
import pandas as pd
import update
from inflation_breadth import PCE_IDS as PCE_BREADTH_IDS, CPI_IDS as CPI_BREADTH_IDS, pce_items, cpi_items, parse_pce, categories
from pce_contributions import IDS as CONTRIBUTION_IDS, contribution_items
import cpi_contributions
from market_rents import IDS as RENT_IDS,ZILLOW_URL,parse_zillow
from source_status import sf_needs_refresh,sd_needs_refresh,SD_IDS,SF_CONTRIBUTION_IDS,expectations_due,cpi_needs_refresh,cpi_contributions_needs_refresh,ismi_needs_refresh,PPI_IDS,IMPORT_IDS
from source_status import ny_sce_needs_refresh
from expectations import EXPECTATION_IDS,NY_URL,MICH_URL,MARKET_URL,TREASURY_PAGE,TREASURY_SOURCE,parse_ny,parse_michigan,parse_market,fetch_treasury_breakeven,treasury_market
from price_pressures import URL as PPM_URL,parse as parse_ppm
from additional_indicators import SPF_URL,SPF_PCE_URL,BIE_URL,MCT_URL,ISMI_URL,parse_spf,parse_bie,parse_mct,parse_ismi
from recessions import URL as RECESSION_URL,parse_recessions,NBER,from_nber
from source_releases import collect as collect_releases,due as release_dates_due
from michigan_release import MICHIGAN_HOME
from broad_indicators import BEA_BROAD_URL,SPF_NEAR_URL,SPF_CORE_NEAR_URL,CLEVELAND_EXPECTATIONS_URL,BROAD_IDS,parse_broad_prices,parse_spf_near,parse_cleveland_expectations
from industry_ppi import INDUSTRIES, BLS_CODES
from producer_import_prices import parse_industries, PPI_URL,IMPORT_URL,parse_ppi,parse_imports
from bls_price_fallback import refresh as direct_bls_prices
from urllib.error import URLError
from fred_download import read as read_source

ROOT=Path(__file__).resolve().parents[1]
CLEVELAND='https://www.clevelandfed.org/-/media/files/webcharts/'
ATLANTA='https://www.atlantafed.org/-/media/Project/Atlanta/FRBA/Documents/research-and-data/data/sticky-price/sticky-price-data.xlsx'
BLS_SPECS=[
    ('cpi','Headline CPI','CPIAUCSL','CPIAUCNS','CUSR0000SA0 / CUUR0000SA0'),
    ('core_cpi','Core CPI','CPILFESL','CPILFENS','CUSR0000SA0L1E / CUUR0000SA0L1E'),
    ('cpi_ex_shelter','CPI ex shelter','CUSR0000SA0L2','CUUR0000SA0L2','CUSR0000SA0L2 / CUUR0000SA0L2'),
    ('cpi_food','CPI food','CPIUFDSL','CPIUFDNS','CUSR0000SAF1 / CUUR0000SAF1'),
    ('cpi_energy','CPI energy','CPIENGSL','CPIENGNS','CUSR0000SA0E / CUUR0000SA0E'),
    ('cpi_core_goods','Core goods CPI','CUSR0000SACL1E','CUUR0000SACL1E','CUSR0000SACL1E / CUUR0000SACL1E'),
    ('cpi_services_ex_energy','CPI services ex energy','CUSR0000SASLE','CUUR0000SASLE','CUSR0000SASLE / CUUR0000SASLE'),
    ('cpi_shelter','Shelter CPI','CUSR0000SAH1','CUUR0000SAH1','CUSR0000SAH1 / CUUR0000SAH1'),
    ('cpi_rent','Rent CPI','CUSR0000SEHA','CUUR0000SEHA','CUSR0000SEHA / CUUR0000SEHA'),
    ('cpi_oer','Owners’ equivalent rent CPI','CUSR0000SEHC','CUUR0000SEHC','CUSR0000SEHC / CUUR0000SEHC'),
]
BLS_FRED='https://fred.stlouisfed.org/release?rid=10'
CPI_CODES=[code for s in BLS_SPECS for code in s[2:4]]
BLS_URLS=['https://fred.stlouisfed.org/graph/fredgraph.csv?id='+','.join(CPI_CODES[i:i+10]) for i in range(0,len(CPI_CODES),10)]
BEA_SURVEY='https://apps.bea.gov/national/Release/XLS/Survey/Section2All_xls.xlsx'
SF_DATA='https://www.frbsf.org/wp-content/uploads/cyclical-acyclical-core-pce-data.xlsx'
SD_DATA='https://adamshap.github.io/supply-demand-webapp/supply_demand_ambiguous.csv'
from source_status import PCE_EXCLUSION_IDS, derived_pending
PCE_EXTRA_IDS=set(PCE_EXCLUSION_IDS)|set(PCE_BREADTH_IDS)|set(CONTRIBUTION_IDS)|set(SF_CONTRIBUTION_IDS)|{'median_pce','cyclical_pce','acyclical_pce','pce_nonhousing_services','mct','ismi','stl_price_pressures'}|set(SD_IDS)
EXTRA_IDS=set(cpi_contributions.IDS)|set(CPI_BREADTH_IDS)|RENT_IDS|PCE_EXTRA_IDS|{s[0] for s in BLS_SPECS}|{'median_cpi','trimmed_cpi','sticky_cpi','flexible_cpi','core_sticky_cpi','core_flexible_cpi'}|set(EXPECTATION_IDS)|PPI_IDS|IMPORT_IDS|set(BROAD_IDS)

def fetch(url,timeout=90):
    req=urllib.request.Request(url,headers={'User-Agent':'Inflation-data-dashboard/1.0','Cache-Control':'no-cache'})
    if urlsplit(url).hostname == 'fred.stlouisfed.org':
        timeout = min(timeout, 30)
    return read_source(req, timeout=timeout)

def refresh_industries(saved_indexes, gathered, expected):
    """Accept one complete release, including when the BLS API lags FRED."""
    sheet = 'Industry PPI indexes'
    required = max([expected or '']+[gathered.get(k, {}).get('through', '') for k in INDUSTRIES])

    def verified(raw):
        rows, frame = parse_industries(raw)
        if ({s['id'] for s in rows} != set(INDUSTRIES) or
                any(s['through'] < required for s in rows)):
            raise ValueError('Incomplete industry PPI release for '+required)
        return rows, frame

    try:
        values, frame = verified(direct_bls_prices(saved_indexes.get(sheet), BLS_CODES, required or None))
    except (OSError, ValueError) as error:
        print('Industry PPI batch unavailable from BLS, checking FRED: '+str(error), flush=True)
        values, frame = verified(fetch('https://fred.stlouisfed.org/graph/fredgraph.csv?id='+','.join(BLS_CODES)))
    saved_indexes[sheet] = frame.rename_axis('date').reset_index().assign(date=lambda x:x.date.astype(str))
    return values


def pce_contributions(raw,current):
    prices, spending, published, lines = parse_pce(raw, include_lines=True)
    aggregates = {s['id']:pd.Series(s['rates']['monthly'],index=pd.PeriodIndex(current['dates'],freq='M'))/100
                  for s in current['series'] if s['id'] in {'headline','core','goods','services'}}
    return contribution_items(prices,spending,published,lines,categories(),aggregates)

def monthly_rates(monthly):
    if ((monthly.dropna() <= -100) | (monthly.dropna() > 100)).any():
        raise ValueError('Invalid monthly percent changes')
    log=np.log1p(monthly/100)
    return {key: np.expm1(log.rolling(lag,min_periods=lag).sum()*exponent)*100
            for key,(lag,exponent) in update.HORIZONS.items()}

def indexed(frame):
    dates=pd.to_datetime(frame.iloc[:,0],errors='raise')
    frame=frame.iloc[:,1:].copy()
    frame.index=pd.PeriodIndex(dates,freq='M')
    if frame.index.has_duplicates or not frame.index.is_monotonic_increasing:
        raise ValueError('Duplicate or unordered source dates')
    return frame.apply(pd.to_numeric,errors='coerce').reindex(pd.period_range(frame.index[0],frame.index[-1],freq='M'))

def csv(raw):
    return indexed(pd.read_csv(BytesIO(raw.replace(b'\r\r\n',b'\n')),encoding='utf-8-sig'))

def item(key,name,source,definition,values,code=''):
    frame=pd.DataFrame(values).dropna(how='all')
    if frame.empty or pd.isna(frame.iloc[-1]['monthly']): raise ValueError('Latest monthly rate is missing: '+name)
    return dict(id=key,name=name,source=source,definition=definition,code=code,through=str(frame.index[-1]),
                family='PCE' if key in PCE_EXTRA_IDS else 'CPI',
                _rates=values)

def parse_sf(raw):
    f=pd.read_excel(BytesIO(raw),sheet_name='Data')
    f=f.rename(columns=lambda name: name.replace('Ayclical core PCE contribution','Acyclical core PCE contribution'))
    labels=('Cyclical','Acyclical')
    required=['time_month','Cyclical core PCE inflation (y/y)','Acyclical core PCE inflation (y/y)',
              'Cyclical core PCE inflation (m/m, ar)','Acyclical core PCE inflation (m/m, ar)']
    required += [f'{label} core PCE contribution ({suffix})' for label in labels for suffix in ('y/y','m/m, ar')]
    if f.columns.has_duplicates or not set(required)<=set(f.columns):
        raise ValueError('SF Fed workbook schema changed')
    months=f.time_month.astype(str).str.strip()
    if not months.str.fullmatch(r'\d{4}m(?:[1-9]|1[0-2])').all():raise ValueError('Invalid SF Fed dates')
    f.index=pd.PeriodIndex(months.str.replace('m','-',regex=False),freq='M')
    if not f.index.equals(pd.period_range(f.index[0],f.index[-1],freq='M')):raise ValueError('SF Fed dates have gaps or duplicates')
    items=[]
    for key,prefix in [('cyclical_pce','Cyclical'),('acyclical_pce','Acyclical')]:
        annual=pd.to_numeric(f[prefix+' core PCE inflation (m/m, ar)'],errors='coerce')
        year=pd.to_numeric(f[prefix+' core PCE inflation (y/y)'],errors='coerce')
        if pd.concat([annual,year],axis=1).iloc[-12:].isna().any().any() or (annual.dropna()<=-100).any():raise ValueError('Missing or invalid SF Fed inflation rates')
        missing=pd.Series(float('nan'),index=f.index)
        values={'monthly':((1+annual/100)**(1/12)-1)*100,'annualized':annual,'year':year,'three':missing,'six':missing}
        s=item(key,prefix+' core PCE','SF Fed',
            'San Francisco Fed '+prefix.lower()+' core PCE inflation rate, using the Mahedy–Shapiro classification; not its contribution to overall core inflation. Published 1-month annualized and 12-month rates. Monthly change is derived from the rounded annualized rate; 3- and 6-month rates are unavailable.',values)
        s['unavailable_horizons']=['three','six']
        items.append(s)
    for key,label in zip(SF_CONTRIBUTION_IDS,labels):
        values={rate:pd.to_numeric(f[f'{label} core PCE contribution ({suffix})'],errors='coerce')
                for rate,suffix in [('year','y/y'),('annualized','m/m, ar')]}
        if pd.DataFrame(values).iloc[-12:].isna().any().any():
            raise ValueError('Missing recent SF Fed contributions')
        items.append(dict(id=key,name=f'{label} contribution to core PCE',source='SF Fed',
                          family='PCE',frequency='Monthly',unit='pp',measure_type='pce_contribution',
                          contribution_scope='cyclicalCore',contribution_group=label.lower(),
                          picker_only=True,through=str(f.index[-1]),_rates=values,
                          definition='SF Fed percentage-point contribution to core PCE inflation. '
                                     'Published year-over-year and one-month annualized estimates.'))
    return items

def parse_nonhousing_pce(raw):
    f=pd.read_excel(BytesIO(raw),sheet_name='T20804-M',header=None)
    header=f.iloc[7]
    columns=[i for i,v in header.items() if isinstance(v,str) and re.fullmatch(r'\d{4}M\d{2}',v)]
    if not columns:raise ValueError('BEA nonhousing-services monthly dates missing')
    dates=pd.PeriodIndex([header[i].replace('M','-') for i in columns],freq='M')
    if not dates.equals(pd.period_range(dates[0],dates[-1],freq='M')):raise ValueError('BEA nonhousing-services dates have gaps or duplicates')
    rows=f.loc[f[2]=='IA001260']
    if len(rows)!=1:raise ValueError('BEA nonhousing-services aggregate missing or duplicated')
    index=pd.Series(pd.to_numeric(rows.iloc[0][columns],errors='coerce').values,index=dates,dtype=float)
    if index.iloc[-24:].isna().any() or (index.dropna()<=0).any():raise ValueError('Invalid BEA nonhousing-services indexes')
    s=item('pce_nonhousing_services','PCE services ex energy & housing','BEA',
        'BEA PCE services excluding energy and housing, official chain-type price index IA001260 in NIPA Table 2.8.4. Rates compound the published aggregate index; housing and energy are not subtracted from other chain-type indexes.',update.rates(index),'IA001260')
    return s,pd.DataFrame({'date':dates.astype(str),'IA001260':index.values})

def parse_pce_exclusions(survey,detail,through,released):
    from spending import bea_table

    prices,date=bea_table(survey,'T20804-M',['IA001176'])
    spending,spending_date=bea_table(survey,'T20805-M',['LA001176'])
    used,used_date=bea_table(detail,'U20404-M',['DNPVRG'])
    used_spending,used_spending_date=bea_table(detail,'U20405-M',['DNPVRC'])
    if {date,spending_date,used_date,used_spending_date}!={released}:
        raise ValueError('PCE exclusion workbooks and headline publication dates differ')
    inputs=pd.concat([prices['IA001176'],spending['LA001176'],used['DNPVRG'],used_spending['DNPVRC']],
        axis=1,join='inner',keys=['official','spending','used','used_spending']).dropna()
    dates=inputs.index
    if len(dates)<24 or str(dates[-1])!=through or not dates.equals(pd.period_range(dates[0],dates[-1],freq='M')):
        raise ValueError('PCE exclusion inputs have incomplete dates')
    if (inputs<=0).any().any() or (inputs.used_spending>=inputs.spending).any():
        raise ValueError('Invalid inputs to PCE exclusion index')
    weights=inputs.used_spending/inputs.spending
    midpoint=(weights+weights.shift())/2
    growth=(np.log(inputs.official).diff()-midpoint*np.log(inputs.used).diff())/(1-midpoint)
    growth.iloc[0]=0
    reconstructed=100*np.exp(growth.cumsum())
    specs=[
        (PCE_EXCLUSION_IDS[0],'PCE excluding food, energy & housing','BEA Table 2.8.4 official chain-type price index.','IA001176',prices['IA001176']),
        (PCE_EXCLUSION_IDS[1],'PCE excluding food, energy, housing & used vehicles','Dashboard estimate. Uses adjacent-month BEA expenditure shares to remove used vehicles from the official index using the EconVitals method.','',reconstructed),
    ]
    items=[]
    for key,name,definition,code,values in specs:
        series=item(key,name,'BEA',definition,update.rates(values),code)
        series['_levels']=values
        series['source_release_date']=released
        items.append(series)
    return items


def parse_median_pce(raw):
    f=csv(raw)
    if list(f.columns)!=['Median PCE Inflation, monthly percent change','Median PCE Inflation, year-over-year percent change']:
        raise ValueError('Median PCE schema changed')
    values=monthly_rates(f.iloc[:,0]); values['year']=f.iloc[:,1]
    return item('median_pce','Median PCE','Cleveland Fed','Cleveland Fed median PCE. Monthly and 12-month rates are published; other horizons compound the unrounded monthly changes.',values)

def parse_supply_demand(raw):
    f=pd.read_csv(BytesIO(raw))
    required={'date'}|{f'{kind}_{scope}_{rate}' for kind in ('sup','dem','amb') for scope in ('hdln','core') for rate in ('mom','yoy')}
    if not required<=set(f.columns):raise ValueError('Supply/demand CSV schema changed')
    months=f.date.astype(str).str.strip()
    if not months.str.fullmatch(r'\d{4}m(?:[1-9]|1[0-2])').all():raise ValueError('Invalid supply/demand dates')
    f.index=pd.PeriodIndex(months.str.replace('m','-',regex=False),freq='M')
    if not f.index.equals(pd.period_range(f.index[0],f.index[-1],freq='M')):raise ValueError('Supply/demand dates have gaps or duplicates')
    items=[]
    for scope,label,code in [('headline','PCE','hdln'),('core','core PCE','core')]:
        for kind,prefix,title in [('supply','sup','Supply-driven'),('demand','dem','Demand-driven'),('ambiguous','amb','Ambiguous')]:
            monthly=pd.to_numeric(f[f'{prefix}_{code}_mom'],errors='coerce')
            year=pd.to_numeric(f[f'{prefix}_{code}_yoy'],errors='coerce')
            if pd.concat([monthly,year],axis=1).iloc[-12:].isna().any().any():raise ValueError('Missing recent supply/demand contributions')
            missing=pd.Series(float('nan'),index=f.index)
            s=item(f'{kind}_{scope}_pce',title+' '+label,'Supply & demand dashboard',
                'Shapiro supply/demand decomposition: '+kind+' contribution to '+scope+' PCE inflation, in percentage points. Uses the ambiguous-separated view of Adam Shapiro’s automatically updated dashboard. Monthly and 12-month contributions are published; one-month annualized contributions are monthly values multiplied by 12. Contributions are additive, not compounded inflation indexes. Three- and six-month rates are unavailable.',
                {'monthly':monthly,'annualized':monthly*12,'year':year,'three':missing,'six':missing})
            s.update(unit='pp',unavailable_horizons=['three','six'])
            items.append(s)
    return items

def parse_median_cpi(raw,trimmed=False):
    f=csv(raw); prefix='trim' if trimmed else 'mcpi'
    if prefix+'_monthly_chg' not in f: raise ValueError('Cleveland CPI schema changed')
    values=monthly_rates(f[prefix+'_monthly_chg']*100)
    return item('trimmed_cpi' if trimmed else 'median_cpi','16% trimmed-mean CPI' if trimmed else 'Median CPI','Cleveland Fed',
        'Cleveland Fed '+('16% trimmed-mean' if trimmed else 'median')+' CPI. Horizons compound the source monthly changes, supplied as fractions. The source includes its own interpolation for October 2025.',values)

def parse_atlanta(raw):
    f=indexed(pd.read_excel(BytesIO(raw),sheet_name='Data'))
    expected={1:'Flexible CPI (monthly)',5:'Core Flexible CPI (monthly)',9:'Sticky CPI (monthly)',13:'Core Sticky CPI (monthly)'}
    header=pd.read_excel(BytesIO(raw),sheet_name='Data',nrows=0).columns
    items=[]
    for start,key,name in [(1,'flexible_cpi','Flexible-price CPI'),(5,'core_flexible_cpi','Core flexible-price CPI'),(9,'sticky_cpi','Sticky-price CPI'),(13,'core_sticky_cpi','Core sticky-price CPI')]:
        if header[start]!=expected[start]: raise ValueError('Atlanta Fed workbook schema changed')
        values=monthly_rates(f.iloc[:,start-1]*100)
        for horizon,offset in [('annualized',0),('three',1),('year',2)]: values[horizon]=f.iloc[:,start+offset]
        items.append(item(key,name,'Atlanta Fed','Atlanta Fed '+name.lower()+'. Sticky prices change relatively infrequently; flexible prices change more often. Core excludes food and energy. Source monthly fractions and published 1-, 3-, and 12-month rates; six-month rates compound monthly changes.',values))
    return items

def parse_bls(raw):
    f=csv(raw)
    if set(f.columns)!={code for s in BLS_SPECS for code in s[2:4]}: raise ValueError('BLS/FRED schema changed')
    items=[]
    descriptions={'cpi':'All items.','core_cpi':'All items less food and energy.','cpi_core_goods':'Commodities less food and energy commodities.','cpi_services_ex_energy':'Services less energy services; includes shelter.','cpi_shelter':'Shelter aggregate, including rent, owners’ equivalent rent and other shelter costs.','cpi_rent':'Rent of primary residence.','cpi_oer':'Owners’ equivalent rent of residences, an imputed rental cost; not house purchase prices.'}
    descriptions.update(cpi_ex_shelter='All items excluding shelter; still includes food and energy.',cpi_food='Food, including food at home and food away from home.',cpi_energy='Energy commodities and energy services, including gasoline, electricity and utility gas.')
    for key,name,sa,nsa,code in BLS_SPECS:
        if (f[[sa,nsa]].stack()<=0).any(): raise ValueError('Invalid CPI indexes')
        values=update.rates(f[sa]);values['year']=(f[nsa]/f[nsa].shift(12)-1)*100
        items.append(item(key,name,'BLS via FRED','BLS CPI-U, U.S. city average. '+descriptions[key]+' Monthly and annualized rates use seasonally adjusted indexes; 12-month rates use unadjusted indexes, matching BLS convention. Missing observations, including October 2025, are left blank.',values,code))
    return items,f

def publish(content,indexes):
    content['updated_at']=datetime.now(timezone.utc).isoformat()
    raw=(json.dumps(content,separators=(',',':'),allow_nan=False)+'\n').encode()
    version=hashlib.sha256(raw).hexdigest()[:16]
    columns={'date':content['dates']}
    if content.get('recessions'):
        r=content['recessions']
        columns['USREC']=[int(any(p['start']<=d<p['end'] for p in r['periods'])) if r['from']<=d<=r['through'] else None for d in content['dates']]
    for s in content['series']:
        for h,v in s['rates'].items():
            if s.get('measure_type') not in ('expectation','trend','momentum') or h=='reported':columns[s['id']+'_'+h]=v
    export=pd.DataFrame(columns)
    # Build every candidate before replacing any public files.
    workbook=BytesIO()
    with pd.ExcelWriter(workbook,engine='openpyxl') as writer:
        export.to_excel(writer,sheet_name='Inflation rates',index=False)
        if content.get('recessions'):
            pd.DataFrame({'date':content['dates'],'USREC':columns['USREC']}).to_excel(writer,sheet_name='Recessions',index=False)
        for name,frame in indexes.items(): frame.to_excel(writer,sheet_name=name,index=False)
        pd.DataFrame([{k:s.get(k,'') for k in ('name','code','source','through','source_as_of','source_period','source_release_date','frequency','seasonal_adjustment','measure_type','unit','y_axis','horizon','definition')} for s in content['series']]).to_excel(writer,sheet_name='Definitions',index=False)
        pd.DataFrame([{'source':'Philadelphia Fed SPF','url':SPF_URL,'additional_url':SPF_PCE_URL,'notes':'Quarterly median CPI one-year-ahead, next-quarter headline/core PCE and ten-year CPI/PCE forecasts. Survey month only; no monthly fill.'},{'source':'SPF next-quarter headline PCE','url':SPF_NEAR_URL,'additional_url':SPF_CORE_NEAR_URL,'notes':'PCE3 and COREPCE3: published median next-quarter annualized inflation forecasts; survey-month observations only.'},{'source':'Cleveland Fed model expectations','url':CLEVELAND_EXPECTATIONS_URL,'notes':'1-, 5- and 10-year average annual CPI inflation expectations; source fractions converted to percent.'},{'source':'BEA broad economy prices','url':BEA_BROAD_URL,'notes':'NIPA Table 1.6.4 quarterly GDP and gross domestic purchases price indexes; publication date is from the same workbook.'},{'source':'Atlanta Fed Business Inflation Expectations','url':BIE_URL,'notes':'Mean expected own-firm unit-cost growth over next 12 months. Decimal fractions converted to percent.'},{'source':'Federal Reserve Bank of New York, Multivariate Core Trend Inflation','url':MCT_URL,'notes':'Published central annual-rate trend estimate. Historical values incorporate revisions; not official estimates of the New York Fed, its President, the Federal Reserve System, or the FOMC.'}]).to_excel(writer,sheet_name='Additional sources',index=False)
        pd.DataFrame([{'source':key,**value} for key,value in content.get('source_releases',{}).items()]).to_excel(writer,sheet_name='Source dates',index=False)
        pd.DataFrame([{'source':'Survey of Consumer Expectations, New York Fed','notice':'Source: Survey of Consumer Expectations, © 2013–2026 Federal Reserve Bank of New York (FRBNY). The SCE data are available without charge at https://www.newyorkfed.org/microeconomics/sce and may be used subject to license terms posted there. FRBNY disclaims any responsibility for this analysis and interpretation of Survey of Consumer Expectations data.'},{'source':'Surveys of Consumers, University of Michigan','notice':'Source: Surveys of Consumers, University of Michigan. Median expected price changes, next year and next 5–10 years.'},{'source':'Federal Reserve Bank of St. Louis / FRED','notice':'Treasury inflation compensation. Monthly averages of daily annual-rate quotes; includes risk and liquidity premiums.'},{'source':TREASURY_SOURCE,'notice':'Published monthly-average one-year spot breakeven from the Treasury TBI curve. '+TREASURY_PAGE}]).to_excel(writer,sheet_name='Expectations sources',index=False)
        for sheet in writer.sheets.values():
            sheet.freeze_panes='B2';sheet.column_dimensions['A'].width=16
    (ROOT/'data.json').write_bytes(raw)
    export.to_csv(ROOT/'inflation.csv',index=False,float_format='%.6f')
    (ROOT/'inflation.xlsx').write_bytes(workbook.getvalue())
    (ROOT/'manifest.json').write_text(json.dumps({'version':version,'bea_through':content['bea_through'],'latest_month':content['latest_month'],'dallas_through':content['dallas_through']})+'\n',encoding='utf-8')

def run(force=False):
    previous_files={name:(ROOT/name).read_bytes() for name in ('data.json','inflation.csv','inflation.xlsx','manifest.json') if (ROOT/name).exists()}
    previous=json.loads(previous_files['data.json'])
    old_extra=[s for s in previous['series'] if s['id'] in EXTRA_IDS]
    saved_indexes={}
    with pd.ExcelFile(ROOT/'inflation.xlsx') as x:
        for name in ('BEA price indexes','BLS price indexes','BEA nonhousing index','PPI price indexes','Industry PPI indexes','Import price indexes','BEA broad price indexes','Zillow rent levels'):
            if name in x.sheet_names: saved_indexes[name]=x.parse(name)
    errors=[]
    expectation_state_path=ROOT/'automation/expectations-state.json'
    expectation_state=json.loads(expectation_state_path.read_text()) if expectation_state_path.exists() else {}
    check_expectations=force or expectations_due(expectation_state,datetime.now(timezone.utc)) or release_dates_due(expectation_state,datetime.now(timezone.utc)) or not previous.get('recessions') or any(key not in {s['id'] for s in old_extra} for key in (*EXPECTATION_IDS,'mct','stl_price_pressures'))
    expectation_failed=False
    recession_data=previous.get('recessions')
    if force or check_expectations or recession_data is None:
        try:
            candidate=from_nber(fetch(NBER))
            if recession_data and candidate['through']<recession_data['through']:raise ValueError('Recession source regressed')
            recession_data=candidate
        except Exception as exc:
            errors.append('Recessions: '+str(exc));expectation_failed=True
    try: update.run(force)
    except Exception as exc: errors.append('PCE: '+str(exc))
    current=json.loads((ROOT/'data.json').read_text(encoding='utf-8'))
    with pd.ExcelFile(ROOT/'inflation.xlsx') as x: saved_indexes['BEA price indexes']=x.parse('BEA price indexes')
    gathered={s['id']:s for s in old_extra}
    period=pd.Period(datetime.now(timezone.utc).strftime('%Y-%m'),freq='M')-1
    cpi_expected=os.environ.get('CPI_EXPECTED',str(period))
    ppi_expected=os.environ.get('PPI_EXPECTED',str(period))
    cpi_pending=force or cpi_needs_refresh(gathered,cpi_expected)
    tasks=[]
    for label,key,url,parser in [('Zillow','zillow_zori',ZILLOW_URL,parse_zillow)]:
        if force or check_expectations or key not in gathered or gathered[key]['through']<str(period):
            def rental_task(label=label,url=url,parser=parser):
                s,levels=parser(fetch(url));saved_indexes[label+' rent levels']=levels.rename('rent').rename_axis('date').reset_index().assign(date=lambda x:x.date.astype(str));return [s]
            tasks.append((label,rental_task))
    # Independent release families: do not wait for CPI or the later BEA release.
    # Six-hour refreshes also pick up revisions within the current reference month.
    for label,ids,url,parser,sheet in [('PPI',PPI_IDS-set(INDUSTRIES),PPI_URL,parse_ppi,'PPI price indexes'),('Import prices',IMPORT_IDS,IMPORT_URL,parse_imports,'Import price indexes')]:
        expected=ppi_expected if label=='PPI' else os.environ.get('IMPORT_EXPECTED','')
        if force or check_expectations or any(key not in gathered or gathered[key]['through']<expected for key in ids):
            def price_task(url=url,parser=parser,sheet=sheet,label=label,expected=expected):
                mapping={'PPIFIS':'WPSFD4','PPIFID':'WPUFD4','WPSFD49116':'WPSFD49116','WPUFD49116':'WPUFD49116'} if label=='PPI' else {'IR':'EIUIR','IREXFUELS':'EIUIREXFUELS'}
                try:raw=direct_bls_prices(saved_indexes.get(sheet),mapping,expected or None)
                except (OSError,ValueError) as error:
                    print('Direct BLS price refresh unavailable; trying the validated FRED source: '+str(error),flush=True)
                    raw=fetch(url)
                values,frame=parser(raw)
                if expected and any(s['through']<expected for s in values):raise ValueError('Price source has not published required reference month '+expected)
                saved_indexes[sheet]=frame.rename_axis('date').reset_index().assign(date=lambda x:x.date.astype(str))
                return values
            tasks.append((label,price_task))
    if force or check_expectations or any(gathered.get(k,{}).get('through','') < ppi_expected or k not in gathered for k in INDUSTRIES):
        tasks.append(('Industry PPI',lambda:refresh_industries(saved_indexes,gathered,ppi_expected)))
    median=gathered.get('median_pce')
    if force or not median or median['through']<current['bea_through']:
        tasks.append(('Median PCE',lambda:[parse_median_pce(fetch(CLEVELAND+'medianpce/median-pce-full-history.csv'))]))
    if force or 'pce_nonhousing_services' not in gathered or gathered['pce_nonhousing_services']['through']<current['bea_through']:
        def nonhousing():
            s,frame=parse_nonhousing_pce(fetch(BEA_SURVEY));saved_indexes['BEA nonhousing index']=frame;return [s]
        tasks.append(('BEA nonhousing services',nonhousing))
    if force or sf_needs_refresh(gathered,current['bea_through']):
        tasks.append(('SF Fed',lambda:parse_sf(fetch(SF_DATA))))
    if force or sd_needs_refresh(gathered,current['bea_through']):
        tasks.append(('Supply/demand',lambda:parse_supply_demand(fetch(SD_DATA+'?refresh='+datetime.now(timezone.utc).strftime('%Y%m%d%H')))))
    if force or ismi_needs_refresh(gathered,current['bea_through']):
        tasks.append(('ISMI',lambda:parse_ismi(fetch(ISMI_URL+'?refresh='+datetime.now(timezone.utc).strftime('%Y%m%d%H')))))
    if cpi_pending or check_expectations:
        def bls():
            # FRED graph exports silently truncate large series requests.
            # Fetch bounded batches and validate the complete combined schema.
            mapping={fred:bls.strip() for spec in BLS_SPECS for fred,bls in zip(spec[2:4],spec[4].split('/'))}
            try:joined=csv(direct_bls_prices(saved_indexes.get('BLS price indexes'),mapping,cpi_expected))
            except (OSError,ValueError) as error:
                print('Direct BLS CPI refresh unavailable; trying the validated FRED source: '+str(error),flush=True)
                joined=pd.concat([csv(fetch(url)) for url in BLS_URLS],axis=1).sort_index()
            values,frame=parse_bls(joined.rename_axis('date').to_csv().encode())
            if any(s['through']<cpi_expected for s in values):raise ValueError('CPI source has not published required reference month '+cpi_expected)
            saved_indexes['BLS price indexes']=frame.rename_axis('date').reset_index().assign(date=lambda x:x.date.astype(str));return values
        tasks.extend([('BLS',bls),('Median CPI',lambda:[parse_median_cpi(fetch(CLEVELAND+'mediancpi/mcpi_revised.csv'))]),('Trimmed CPI',lambda:[parse_median_cpi(fetch(CLEVELAND+'mediancpi/trim_revised.csv'),True)]),('Atlanta Fed',lambda:parse_atlanta(fetch(ATLANTA)))])
    if check_expectations or ny_sce_needs_refresh(gathered,datetime.now(timezone.utc)):
        tasks.append(('Expectations · NY Fed',lambda:parse_ny(fetch(NY_URL))))
    if check_expectations:
        tasks.extend([('Expectations · Michigan',lambda:parse_michigan(fetch(MICH_URL),fetch(MICHIGAN_HOME))),('Expectations · Markets',lambda:treasury_market(previous,download=fetch)),('Expectations · Treasury breakeven',lambda:fetch_treasury_breakeven(fetch))])
        def broad():
            values,frame=parse_broad_prices(fetch(BEA_BROAD_URL))
            saved_indexes['BEA broad price indexes']=frame
            return values
        tasks.extend([('BEA broad prices',broad),('Expectations · SPF near term',lambda:parse_spf_near(fetch(SPF_NEAR_URL),fetch(SPF_CORE_NEAR_URL))),('Expectations · Cleveland model',lambda:parse_cleveland_expectations(fetch(CLEVELAND_EXPECTATIONS_URL)))])
        tasks.extend([('Expectations · SPF',lambda:parse_spf(fetch(SPF_URL),fetch(SPF_PCE_URL))),('Expectations · Business',lambda:parse_bie(fetch(BIE_URL))),('NY Fed MCT',lambda:parse_mct(fetch(MCT_URL))),('St. Louis Fed pressure',lambda:parse_ppm(fetch(PPM_URL)))])
    for source,task in tasks:
        try:
            for s in task():
                if s['id'] in gathered and s['through']<gathered[s['id']]['through']: raise ValueError('Source history regressed')
                gathered[s['id']]=s
        except Exception as exc:
            errors.append(source+': '+str(exc))
            if source.startswith('Expectations') or source in ('NY Fed MCT','BEA broad prices','St. Louis Fed pressure'):expectation_failed=True
    cpi_through = gathered.get('cpi', {}).get('through')
    if cpi_through and (force or check_expectations or cpi_pending or
                        cpi_contributions_needs_refresh(gathered, cpi_through)):
        try:
            indexes = saved_indexes['BLS price indexes'].set_index('date')
            indexes.index = pd.PeriodIndex(indexes.index, freq='M')
            new_items = cpi_contributions.contribution_items(indexes, cpi_through, fetch)
            if any(s['through'] < gathered.get(s['id'], {}).get('through', '') for s in new_items):
                raise ValueError('CPI contribution history regressed')
            gathered.update((s['id'], s) for s in new_items)
        except Exception as exc:
            errors.append('CPI contributions: '+str(exc))
            expectation_failed = True
    # Breadth uses official component panels and its own full-basket checks.
    # Refresh with each release and on the six-hour revision check.
    bea_detail = None
    def detailed_workbook():
        nonlocal bea_detail
        if bea_detail is None:bea_detail=fetch(update.BEA)
        return bea_detail
    for label, ids, through, task in [
        ('PCE exclusions',PCE_EXCLUSION_IDS,current['bea_through'],lambda:parse_pce_exclusions(
            fetch(BEA_SURVEY),detailed_workbook(),current['bea_through'],current['bea_release_date'])),
        ('PCE breadth', PCE_BREADTH_IDS, current['bea_through'], lambda:pce_items(detailed_workbook())),
        ('PCE contributions', CONTRIBUTION_IDS, current['bea_through'], lambda:pce_contributions(detailed_workbook(),current)),
        ('CPI breadth', CPI_BREADTH_IDS, gathered.get('cpi', {}).get('through'), lambda:cpi_items(fetch, gathered['cpi']['through']))]:
        stale_contributions=label.startswith('PCE ') and any(
            gathered.get(key,{}).get('source_release_date')!=current['bea_release_date'] for key in ids)
        if through and (force or check_expectations or stale_contributions or any(derived_pending(gathered.get(key,{}), through) for key in ids)):
            try:
                new_items=task()
                if {s['id'] for s in new_items} != set(ids):
                    raise ValueError('Incomplete '+label+' update')
                for series in new_items:
                    if label.startswith('PCE ') and (series['through'] != through or series['source_release_date'] != current['bea_release_date']):
                        raise ValueError('Detailed PCE and aggregate vintages differ')
                    if series['id'] in gathered and series['through'] < gathered[series['id']]['through']:
                        raise ValueError('Breadth history regressed')
                gathered.update((series['id'],series) for series in new_items)
            except Exception as exc:
                errors.append(label+': '+str(exc))
                expectation_failed = True
    if check_expectations and not expectation_failed:
        expectation_state_path.parent.mkdir(parents=True,exist_ok=True)
        expectation_state_path.write_text(json.dumps({**expectation_state,'checked_at':datetime.now(timezone.utc).isoformat()})+'\n',encoding='utf-8')
    dates=pd.period_range(min(current['dates'][0],previous['dates'][0]),max([current['bea_through']]+[s['through'] for s in gathered.values()]),freq='M')
    price_indexes=saved_indexes['BEA price indexes'].set_index('date')
    price_indexes.index=pd.PeriodIndex(price_indexes.index,freq='M')
    items=[]
    for s in current['series']:
        if s['id'] in EXTRA_IDS:continue
        item={**s,'family':'PCE','rates':{h:update.clean(pd.Series(v,index=pd.PeriodIndex(current['dates'],freq='M')).reindex(dates)) for h,v in s['rates'].items()}}
        if s['id'] in price_indexes:
            item['levels']=update.clean(price_indexes[s['id']].reindex(dates))
        items.append(item)
    for key in ['median_pce','cyclical_pce','acyclical_pce',*SF_CONTRIBUTION_IDS,'pce_nonhousing_services',*PCE_EXCLUSION_IDS,*SD_IDS,*[s[0] for s in BLS_SPECS],'median_cpi','trimmed_cpi','sticky_cpi','flexible_cpi','core_sticky_cpi','core_flexible_cpi','zillow_zori','ppi','ppi_core',*INDUSTRIES,'import_prices','import_nonfuel',*BROAD_IDS,*EXPECTATION_IDS,'mct','ismi','stl_price_pressures',*PCE_BREADTH_IDS,*CPI_BREADTH_IDS,*CONTRIBUTION_IDS,*cpi_contributions.IDS]:
        if key not in gathered:continue
        s=gathered[key]
        values=s.get('_rates') or {h:pd.Series(v,index=pd.PeriodIndex(previous['dates'],freq='M')) for h,v in s['rates'].items()}
        new={k:v for k,v in s.items() if k not in ('_rates','rates','_levels')}
        if '_levels' in s:new['levels']=update.clean(s['_levels'].reindex(dates))
        elif 'levels' in s:new['levels']=update.clean(pd.Series(s['levels'],index=pd.PeriodIndex(previous['dates'],freq='M')).reindex(dates))
        new['rates']={h:update.clean(v.reindex(dates)) for h,v in values.items()}
        if key=='median_pce':items.insert(3,new)
        elif key=='cyclical_pce':items.insert(4,new)
        elif key=='acyclical_pce':items.insert(5,new)
        else:items.append(new)
    current.update(dates=dates.astype(str).tolist(),series=items,latest_month=str(dates[-1]),
        cpi_through=gathered.get('cpi',{}).get('through',''),
        sources={**current['sources'],'Cleveland Fed':'https://www.clevelandfed.org/indicators-and-data/median-cpi','Median PCE':'https://www.clevelandfed.org/indicators-and-data/median-pce-inflation','Atlanta Fed':ATLANTA,'BLS via FRED':BLS_FRED,'SF Fed':SF_DATA,'Supply & demand dashboard':SD_DATA,'BEA nonhousing services':BEA_SURVEY,'NY Fed SCE':NY_URL,'Michigan Surveys of Consumers':MICH_URL,'Market inflation compensation':MARKET_URL,'Philadelphia Fed SPF':SPF_URL,'SPF PCE forecast':SPF_PCE_URL,'Atlanta Fed BIE':BIE_URL,'New York Fed MCT':MCT_URL,'ISMI dashboard':ISMI_URL,'St. Louis Fed pressure':PPM_URL})
    current['sources'].update({'BEA broad prices':BEA_BROAD_URL,'SPF near-term PCE':SPF_NEAR_URL,'SPF near-term core PCE':SPF_CORE_NEAR_URL,'Cleveland Fed expectations':CLEVELAND_EXPECTATIONS_URL,TREASURY_SOURCE:TREASURY_PAGE})
    current['sources'][cpi_contributions.SOURCE]=cpi_contributions.WEIGHT_PAGE
    current['sources'].update({'Zillow':ZILLOW_URL,'BLS · CPI breadth':'https://www.bls.gov/cpi/tables/relative-importance/'})
    current['sources'].update({'BLS · Producer prices':'https://www.bls.gov/ppi/','BLS · Import prices':'https://www.bls.gov/mxp/'})
    if recession_data is not None:current['recessions']=recession_data
    # Metadata collection is independent of data publication. A date-page outage
    # must never block validated indicator updates or attach an old date to new data.
    release_state=json.loads(expectation_state_path.read_text()) if expectation_state_path.exists() else {}
    previous_releases=previous.get('source_releases',{})
    old_periods={s['id']:tuple(s.get(k) for k in ('through','source_as_of','source_period')) for s in previous['series']}
    periods_changed=any(tuple(s.get(k) for k in ('through','source_as_of','source_period')) != old_periods.get(s['id']) for s in items)
    if force or release_dates_due(release_state,datetime.now(timezone.utc)) or periods_changed or not previous_releases:
        archive = ROOT/'automation/pce-first-releases.json'
        ppi_dates = json.loads(archive.read_bytes()).get('ppi', {}).get('observations') if archive.exists() else None
        current['source_releases'],release_errors=collect_releases(current,previous_releases,
            fetch=lambda url:fetch(url,timeout=25), ppi_dates=ppi_dates)
        if release_errors:
            for error in release_errors:print('Release-date check: '+error)
        else:
            release_state['release_dates_checked_at']=datetime.now(timezone.utc).isoformat()
            expectation_state_path.write_text(json.dumps(release_state)+'\n',encoding='utf-8')
    else:
        current['source_releases']=previous_releases
    substantive={k:v for k,v in current.items() if k!='updated_at'}
    old={k:v for k,v in previous.items() if k!='updated_at'}
    # A source-list reorder alone is not a new observation or revision.
    # Compare by indicator identity; unchanged snapshots retain their exact bytes.
    substantive['series']=sorted(substantive['series'],key=lambda s:s['id'])
    old['series']=sorted(old['series'],key=lambda s:s['id'])
    if substantive!=old:
        publish(current,saved_indexes)
    else:
        # The internal PCE stage may have written a PCE-only intermediate.
        # Restore the exact complete snapshot when every source is unchanged.
        for name,raw in previous_files.items():
            if (ROOT/name).read_bytes()!=raw: (ROOT/name).write_bytes(raw)
    print('PCE through '+current['bea_through']+'; CPI through '+current['cpi_through']+'; '+str(len(items))+' indicators')
    if errors:raise RuntimeError('; '.join(errors))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--force',action='store_true');run(p.parse_args().force)
