"""Validated real spending/activity and sentiment snapshots from public providers.

Quarterly observations stay quarterly. Sentiment retains its index units; it is
never treated as a spending growth rate. No missing-month interpolation.
"""
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from datetime import datetime, timezone
from io import BytesIO
import os
from pathlib import Path
import argparse
import hashlib
import json
import re
import urllib.request
from urllib.parse import urlsplit,parse_qs
import numpy as np
import pandas as pd
from update import rates, clean
from pressure_indicators import GSCPI_URL,SHORTAGE_URL,SHORTAGE_PAGE,EPU_URL,CATEGORIES_URL,CATEGORIES,SHORTAGES,parse_gscpi,parse_shortages,parse_epu,parse_categories
from activity_indicators import PRODUCTIVITY_URL,GAP_URL,TFP_URL,TFP_PAGE,PRODUCTIVITY_SPECS,parse_productivity,parse_gap,parse_tfp
from source_releases import day, text, match, record, collect
from michigan_release import MICHIGAN_HOME, with_latest_release
from beige_book import BEIGE_URL,BEIGE_PAGE,BEIGE_SOURCE,parse_beige
from census_constraints import SOURCE as CENSUS_CONSTRAINTS, SPECS as CENSUS_CONSTRAINT_SPECS, updates as census_constraint_updates
from fred_download import read as read_source,DownloadBudget

ROOT=Path(__file__).resolve().parents[1]
BEA_PCE='https://apps.bea.gov/national/Release/XLS/Underlying/Section2All_xls.xlsx'
BEA_GDP='https://apps.bea.gov/national/Release/XLS/Survey/Section1All_xls.xlsx'
from public_activity import IDEA_URL,IDEA_CALENDAR,IDEA_PAGE,HOUSING_URL,ASSEMBLIES_URL,HOUSING_EXTRA,parse_idea,parse_quantity

BEA_INVESTMENT='https://apps.bea.gov/national/Release/XLS/Underlying/Section5All_xls.xlsx'
PRODUCTION_SPECS=[
 ('industrial_production','Industrial Production: Total Index','INDPRO'),
 ('manufacturing_production','Industrial Production: Manufacturing (NAICS)','IPMAN'),
 ('ip_durable','Industrial Production: Durable Manufacturing (NAICS)','IPDMAN'),
 ('ip_nondurable','Industrial Production: Nondurable Manufacturing (NAICS)','IPNMAN'),
 ('ip_mining','Industrial Production: Mining: Mining (NAICS = 21)','IPMINE'),
 ('ip_utilities','Industrial Production: Utilities: Electric and Gas Utilities (NAICS = 2211,2)','IPUTIL'),
 ('ip_motor_vehicles','Industrial Production: Manufacturing: Durable Goods: Motor Vehicles and Parts (NAICS = 3361-3)','IPG3361T3S'),
 ('ip_consumer_goods','Industrial Production: Consumer Goods','IPCONGD'),
 ('ip_business_equipment','Industrial Production: Equipment: Business Equipment','IPBUSEQ'),
 ('ip_defense','Industrial Production: Equipment: Defense and Space Equipment','IPB52300S'),
 ('ip_construction_supplies','Industrial Production: Construction Supplies','IPB54100S'),
 ('ip_materials','Industrial Production: Materials','IPMAT')]
CAPACITY_SPECS=[
 ('capacity_utilization','Capacity Utilization: Total Index','TCU'),
 ('capacity_manufacturing','Capacity Utilization: Manufacturing (NAICS)','MCUMFN'),
 ('capacity_mining','Capacity Utilization: Mining: Mining (NAICS = 21)','CAPUTLG21S'),
 ('capacity_utilities','Capacity Utilization: Utilities: Electric and Gas Utilities (NAICS = 2211,2)','CAPUTLG2211A2S')]
PRODUCTION_CODES=[s[2] for s in PRODUCTION_SPECS+CAPACITY_SPECS]+['RRSFS']
FRED='https://fred.stlouisfed.org/graph/fredgraph.csv?id='+','.join(PRODUCTION_CODES)
PRODUCTION_URLS=['https://fred.stlouisfed.org/graph/fredgraph.csv?id='+','.join(PRODUCTION_CODES[i:i+8]) for i in range(0,len(PRODUCTION_CODES),8)]
INCOME_URL='https://fred.stlouisfed.org/graph/fredgraph.csv?id=RPI,DSPIC96'
MICH='https://www.sca.isr.umich.edu/files/tbmics.csv'
MICH_COMPONENTS='https://www.sca.isr.umich.edu/files/tbmiccice.csv'
PHILLY='https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/MBOS/Historical-Data/Diffusion-Indexes/bos_dif.csv'
NEWS='https://www.frbsf.org/wp-content/uploads/news-sentiment-chart-1.csv'
NEWS_PAGE='https://www.frbsf.org/research-and-insights/data-and-indicators/daily-news-sentiment-index/'
PCE_SPECS=[('real_pce','Real consumer spending (PCE)','DPCERX'),('real_goods','Real Personal Consumption Expenditures: Goods','DGDSRX'),('real_durables','Real Personal Consumption Expenditures: Durable Goods','DDURRX'),('real_nondurables','Real Personal Consumption Expenditures: Nondurable Goods','DNDGRX'),('real_services','Real Personal Consumption Expenditures: Services','DSERRX')]
SERVICE_SPECS=[
 ('real_services_housing','Housing and utilities','DHUTRX'),
 ('real_services_health','Health care','DHLCRX'),
 ('real_services_transport','Transportation services','DTRSRX'),
 ('real_services_recreation','Recreation services','DRCARX'),
 ('real_services_food','Food services and accommodations','DFSARX'),
 ('real_services_finance','Financial services and insurance','DIFSRX'),
 ('real_services_other','Other services','DOTSRX'),
 ('real_services_nonprofit','Final consumption expenditures of nonprofit institutions serving households (NPISHs)','DNPIRX')]
PCE_SPECS += [(key,'Real Personal Consumption Expenditures: '+name,code) for key,name,code in SERVICE_SPECS]
GDP_SPECS=[
 ('real_gdp','Real Gross Domestic Product','A191RX','Overview'),
 ('real_business','Real Private Nonresidential Fixed Investment','A008RX','Businesses'),
 ('real_structures','Real gross private domestic investment: Fixed investment: Nonresidential: Structures','B009RX','Businesses'),
 ('real_equipment','Real Gross Private Domestic Investment: Fixed Investment: Nonresidential: Equipment','Y033RX','Businesses'),
 ('real_intellectual','Real Gross Private Domestic Investment: Fixed Investment: Nonresidential: Intellectual Property Products','Y001RX','Businesses'),
 ('real_residential','Real Private Residential Fixed Investment','A011RX','Housing investment'),
 ('real_exports','Real Exports of Goods and Services','A020RX','Foreign'),('real_exports_goods','Real exports of goods','A253RX','Foreign'),('real_exports_services','Real exports of services','A646RX','Foreign'),
 ('real_imports','Real imports of goods and services','A021RX','Foreign'),('real_imports_goods','Real imports of goods','A255RX','Foreign'),('real_imports_services','Real imports of services','B656RX','Foreign'),
 ('real_government','Real Government Consumption Expenditures and Gross Investment','A822RX','Government'),('real_federal','Real Federal Consumption Expenditures and Gross Investment','A823RX','Government'),('real_defense','Real government consumption expenditures and gross investment: Federal: National defense','A824RX','Government'),('real_nondefense','Real government consumption expenditures and gross investment: Federal: Nondefense','A825RX','Government'),('real_state_local','Real State and Local Consumption Expenditures & Gross Investment, 1 Decimal','A829RX','Government')]
OVERVIEW_SPECS=[('real_domestic_final','Real final sales to domestic purchasers','A713RX','Overview'),
 ('real_private_final','Real Final Sales to Private Domestic Purchasers','LB000003','Overview'),
 ('real_final_sales','Real Final Sales of Domestic Product','A190RX','Overview')]
INCOME_OUTPUT_SPECS=[
 ('real_gdi','Real Gross Domestic Income','A261RX','Overview'),
 ('real_gdp_gdi_average','Real Average of GDP and GDI','LB000009','Overview')]
PUBLIC_ACTIVITY_SPECS=[
 ('real_gdp_per_capita','Real Gross Domestic Product Per Capita','A939RX0Q048SBEA','Overview','BEA via FRED · GDP per capita','quarterly','Chained 2017 dollars per person, SAAR'),
 ('real_income_ex_transfers','Real Personal Income Excluding Current Transfer Receipts','W875RX1','Households','BEA via FRED · Income excluding transfers','growth','Billions of chained 2017 dollars, SAAR'),
 ('real_manufacturing_trade_sales','Real Manufacturing and Trade Industries Sales','CMRMTSPL','Businesses','St. Louis Fed · Manufacturing and trade sales','growth','Millions of chained 2017 dollars, SA'),
 ('personal_saving_rate','Personal Saving Rate','PSAVERT','Households','BEA via FRED · Personal saving rate','percent','Percent of disposable personal income'),
 ('new_home_sales','New One Family Houses Sold: United States','HSN1F','Housing investment','Census via FRED · New residential sales','growth','Thousands of houses, SAAR'),
 ('fhfa_house_prices','Purchase Only House Price Index for the United States','HPIPONM226S','Housing investment','FHFA via FRED · House prices','growth','Index January 1991=100, SA'),
 ('mortgage_rate_30y','30-Year Fixed Rate Mortgage Average in the United States','MORTGAGE30US','Housing investment','Freddie Mac via FRED · Mortgage rates','weekly','Percent'),
 ('gdpnow_atlanta','GDPNow','GDPNOW','Overview','Atlanta Fed via FRED · GDPNow','forecast','Percent change at annual rate'),
 ('cfnai','Chicago Fed National Activity Index','CFNAI','Overview','Chicago Fed · National Activity Index','index','Standard deviations from trend'),
 ('cfnai_ma3','Chicago Fed National Activity Index · 3-month average','CFNAIMA3','Overview','Chicago Fed · National Activity Index','index','Standard deviations from trend'),
 ('cfnai_diffusion','Chicago Fed National Activity Index · Diffusion','CFNAIDIFF','Overview','Chicago Fed · National Activity Index','index','Diffusion index')]

DASHBOARD_ADDITIONS={spec[0] for spec in PUBLIC_ACTIVITY_SPECS+INCOME_OUTPUT_SPECS}|{'real_final_sales','gdpnow_ny'}

NY_NOWCAST_PAGE='https://www.newyorkfed.org/research/policy/nowcast/'
NY_NOWCAST_BOOK='https://www.newyorkfed.org/medialibrary/Research/Interactives/Data/NowCast/downloads/New-York-Fed-Staff-Nowcast_download_data.xlsx'

FLOW_SPECS=[('real_net_exports','Real Net Exports of Goods and Services','A019RX','Foreign'),
 ('real_inventory_investment','Real Change in Private Inventories','A014RX','Businesses')]

M3_SPECS=[
 ('manufacturing_shipments','Manufacturers’ Value of Shipments: Total Manufacturing','AMTMVS','WPSFD49207','Census · Manufacturing'),
 ('manufacturing_orders','Manufacturers’ New Orders: Total Manufacturing','AMTMNO','WPSFD49207','Census · Manufacturing'),
 ('durable_shipments','Manufacturers’ Value of Shipments: Durable Goods','AMDMVS','WPSFD4131','Census · Durable goods'),
 ('durable_orders','Manufacturers’ New Orders: Durable Goods','DGORDER','WPSFD4131','Census · Durable goods'),
 ('ex_transport_orders','Manufacturers’ New Orders: Durable Goods Excluding Transportation','ADXTNO','WPSFD4131','Census · Durable goods'),
 ('core_capital_shipments','Manufacturers’ Value of Shipments: Nondefense Capital Goods Excluding Aircraft','ANXAVS','WPSFD41312','Census · Durable goods'),
 ('core_capital_orders','Manufacturers’ New Orders: Nondefense Capital Goods','ANDENO','WPSFD41312','Census · Durable goods')]
M3_CODES=[s[2] for s in M3_SPECS]+['WPSFD49207','WPSFD4131','WPSFD41312']
M3_URL='https://fred.stlouisfed.org/graph/fredgraph.csv?id='+','.join(M3_CODES)
GDP_CONTRIBUTION_SPECS=(
 ('consumption','Personal consumption expenditures','DPCERY','Consumer spending'),
 ('investment','Gross private domestic investment','A006RY','Private investment'),
 ('government','Government consumption expenditures and gross investment','A822RY','Government'),
 ('net_exports','Net exports of goods and services','A019RY','Net exports'),
)

DEFLATORS={'WPSFD49207':'PPI finished goods','WPSFD4131':'PPI finished goods excluding food and energy','WPSFD41312':'PPI private capital equipment'}

GROUPS=[
 ['Overview · Total activity',['real_gdp','real_gdp_per_capita','real_gdi','real_gdp_gdi_average','real_private_final','real_domestic_final','real_final_sales','output_gap','census_idea'],'Overview'],
 ['Overview · GDP nowcasts',['gdpnow_atlanta','gdpnow_ny'],'Overview'],
 ['Overview · National activity index',['cfnai','cfnai_ma3','cfnai_diffusion'],'Overview'],
 ['Overview · Contributions to GDP',['gdp_contrib_'+s[0] for s in GDP_CONTRIBUTION_SPECS],'Overview'],
 ['Households · Spending',['real_pce','real_goods','real_services']+[s[0] for s in SERVICE_SPECS]+['real_durables','real_nondurables','real_retail'],'Households'],
 ['Households · Income & saving',['real_income','real_disposable_income','real_income_ex_transfers','personal_saving_rate'],'Households'],
 ['Housing investment',['real_residential','housing_starts']+[spec[0] for spec in HOUSING_EXTRA.values()]+['new_home_sales'],'Housing investment'],
 ['Housing investment · Prices & financing',['fhfa_house_prices','mortgage_rate_30y'],'Housing investment'],
 ['Businesses · Investment',['real_business','real_equipment','real_structures','real_data_centers','real_intellectual'],'Businesses'],
 ['Businesses · Inventory investment',['real_inventory_investment'],'Businesses'],
 ['Businesses · Sales',['real_manufacturing_trade_sales'],'Businesses'],
 ['Businesses · Shipments & orders (PPI-adjusted)', ['real_'+s[0] for s in M3_SPECS], 'Businesses'],
 ['Businesses · Shipments & orders (nominal)', ['nominal_'+s[0] for s in M3_SPECS], 'Businesses'],
 ['Businesses · Industrial production',[s[0] for s in PRODUCTION_SPECS[:7]]+['vehicle_assemblies'],'Businesses'],
 ['Businesses · Industrial production by market',[s[0] for s in PRODUCTION_SPECS[7:]],'Businesses'],
 ['Businesses · Capacity utilization',[s[0] for s in CAPACITY_SPECS],'Businesses'],
 ['Businesses · Productivity',[s[0] for s in PRODUCTIVITY_SPECS]+['tfp','tfp_util'],'Businesses'],
 ['Government · Purchases',['real_government','real_federal','real_defense','real_nondefense','real_state_local'],'Government'],
 ['Foreign · Net exports',['real_net_exports','real_exports','real_exports_goods','real_exports_services','real_imports','real_imports_goods','real_imports_services'],'Foreign'],
 ['Conditions · Supply chains',['gscpi','bbscdi','scb_sentiment'],'Conditions'],
 ['Conditions · Manufacturing constraints (Census)',[s[0] for s in CENSUS_CONSTRAINT_SPECS],'Conditions'],
 ['Conditions · Shortages',[s[0] for s in SHORTAGES],'Conditions'],
 ['Conditions · Policy uncertainty',['epu']+[s[0] for s in CATEGORIES],'Conditions'],
 ['Sentiment · Households',['consumer_sentiment','consumer_conditions','consumer_expectations'],'Sentiment'],
 ['Sentiment · Businesses (Philadelphia Fed)',['business_conditions','business_outlook','business_capex_outlook'],'Sentiment'],
 ['Sentiment · News',['news_sentiment'],'Sentiment']]
ALL_IDS={key for _,keys,_ in GROUPS for key in keys}

# Current-dollar counterparts verified against the corresponding BEA table lines.
NOMINAL_PCE_CODES={
    'real_pce':'DPCERC','real_goods':'DGDSRC','real_durables':'DDURRC','real_nondurables':'DNDGRC',
    'real_services':'DSERRC','real_services_housing':'DHUTRC','real_services_health':'DHLCRC',
    'real_services_transport':'DTRSRC','real_services_recreation':'DRCARC','real_services_food':'DFSARC',
    'real_services_finance':'DIFSRC','real_services_other':'DOTSRC','real_services_nonprofit':'DNPIRC',
}
NOMINAL_GDP_CODES={
    'real_gdp':'A191RC',
    'real_business':'A008RC','real_structures':'B009RC','real_equipment':'Y033RC','real_intellectual':'Y001RC',
    'real_residential':'A011RC','real_exports':'B020RC','real_exports_goods':'A253RC','real_exports_services':'A646RC',
    'real_imports':'B021RC','real_imports_goods':'A255RC','real_imports_services':'B656RC',
    'real_government':'A822RC','real_federal':'A823RC','real_defense':'A824RC','real_nondefense':'A825RC',
    'real_state_local':'A829RC','real_net_exports':'A019RC','real_inventory_investment':'A014RC',
}
NOMINAL_FINAL_SALES_CODES={
    'real_domestic_final':'A713RC','real_private_final':'LA000003','real_final_sales':'A190RC',
}
NOMINAL_RETAIL_URL='https://fred.stlouisfed.org/graph/fredgraph.csv?id=RSAFS'

NOMINAL_PCE_SPECS=[(key,name,NOMINAL_PCE_CODES[key],'Households') for key,name,_ in PCE_SPECS]
NOMINAL_GDP_SPECS=[(key,name,NOMINAL_GDP_CODES[key],family) for key,name,_,family in GDP_SPECS+FLOW_SPECS if key in NOMINAL_GDP_CODES]
NOMINAL_FINAL_SALES_SPECS=[(key,name,NOMINAL_FINAL_SALES_CODES[key],family) for key,name,_,family in OVERVIEW_SPECS]
NOMINAL_DATA_CENTER_SPEC=('real_data_centers','Real data-center structures investment','LA001282','Businesses')
NOMINAL_RETAIL_SPEC=('real_retail','Advance Retail and Food Services Sales','RSAFS','Households')
NOMINAL_SPECS=NOMINAL_PCE_SPECS+NOMINAL_GDP_SPECS+NOMINAL_FINAL_SALES_SPECS+[NOMINAL_DATA_CENTER_SPEC,NOMINAL_RETAIL_SPEC]
NOMINAL_GROUPS=[
    [family+' · Nominal spending',['nominal_'+key.removeprefix('real_') for key,_,_,group in NOMINAL_SPECS if group==family],family]
    for family in ('Households','Businesses','Housing investment','Government','Foreign','Overview')
]
NOMINAL_IDS={key for _,keys,_ in NOMINAL_GROUPS for key in keys}



def fetch(url, timeout=45):
    req=urllib.request.Request(url,headers={'User-Agent':'Real-spending-dashboard/1.0','Cache-Control':'no-cache'})
    return read_source(req, timeout=timeout)


def ordered(values):
    if values.index.has_duplicates or not values.index.is_monotonic_increasing:raise ValueError('Duplicate or unordered observation dates')
    if values.dropna().empty:raise ValueError('Empty source series')
    return values


def activity(key,name,source,values,family,definition,code='',quarterly=False,published=None):
    values=ordered(values)
    if not np.isfinite(values.dropna()).all() or (values.dropna()<=0).any():raise ValueError('Activity levels must be positive and finite: '+key)
    latest=values.last_valid_index()
    if latest!=values.index[-1]:raise ValueError('Missing latest real activity observation: '+key)
    if quarterly:
        q=values.index.asfreq('Q-DEC')
        if not q.equals(pd.period_range(q[0],q[-1],freq='Q-DEC')):raise ValueError('Quarterly dates have gaps')
        missing=pd.Series(np.nan,index=values.index)
        rr={'monthly':missing,'annualized':missing,'three':((values/values.shift(1))**4-1)*100,'six':((values/values.shift(2))**2-1)*100,'year':(values/values.shift(4)-1)*100}
    else:
        values=values.reindex(pd.period_range(values.index[0],values.index[-1],freq='M'))
        rr=rates(values)
    item=dict(id=key,name=name,provider_name='Real Personal Consumption Expenditures' if key=='real_pce' else name,source=source,family=family,measure_type='real_activity',code=code,through=str(latest),
        frequency='Quarterly' if quarterly else 'Monthly',definition=definition,
        level_unit='Millions of chained (2017) dollars, SAAR' if source.startswith('BEA') else 'Millions of 1982–84 CPI-adjusted dollars, SA' if key=='real_retail' else 'Index, 2022=100, SA',_rates=rr,_levels=values)
    if quarterly:item.update(source_period=f'{latest.year} Q{(latest.month-1)//3+1}',unavailable_horizons=['monthly','annualized'])
    if published:item['source_release_date']=published
    return item


def public_activity_item(raw,spec):
    key,name,code,family,source,mode,level_unit=spec
    frame=pd.read_csv(BytesIO(raw),parse_dates=[0],na_values=['.'])
    if list(frame.columns)!=['observation_date',code]:raise ValueError('FRED series schema changed: '+code)
    values=pd.Series(pd.to_numeric(frame[code],errors='raise').to_numpy(),index=pd.DatetimeIndex(frame.observation_date)).dropna()
    ordered(values)
    if mode in ('quarterly','forecast'):values.index=values.index.to_period('Q').asfreq('M','end')
    elif mode=='weekly':values=values.groupby(values.index.to_period('M')).mean()
    else:values.index=values.index.to_period('M')
    latest=values.last_valid_index()
    source_url='https://fred.stlouisfed.org/series/'+code
    details={
        'real_income_ex_transfers':'BEA personal income excluding government current transfer receipts, adjusted for inflation.',
        'real_manufacturing_trade_sales':'St. Louis Fed spliced real manufacturing, wholesale and retail sales series. Uses the published historical splice.',
        'mortgage_rate_30y':'Monthly average of the Freddie Mac weekly 30-year fixed mortgage rate. The latest month can be partial.',
        'gdpnow_atlanta':'One nowcast per target quarter. Historical quarters use the final estimate before the advance GDP release.',
        'cfnai':'Weighted average of 85 national indicators. Zero indicates growth at its historical trend.',
        'cfnai_ma3':'Published three-month moving average of the CFNAI.',
        'cfnai_diffusion':'Three-month average of the breadth of positive contributions among the CFNAI indicators.',
    }
    definition=details.get(key,name+'. '+level_unit+'.')+' Source: '+source_url
    if mode in ('growth','quarterly'):
        item=activity(key,name,source,values,family,definition,code,quarterly=mode=='quarterly')
        item['level_unit']=level_unit
    else:
        item=dict(id=key,name=name,provider_name=name,source=source,family=family,code=code,unit='index_level' if mode=='index' else 'percent',
            measure_type='reported',frequency='Quarterly' if mode=='forecast' else 'Monthly',
            horizon='Quarterly annualized' if mode=='forecast' else level_unit,level_unit=level_unit,
            through=str(latest),definition=definition,_rates={'reported':values})
        if mode=='forecast':item['source_period']=f'{latest.year} Q{latest.quarter}'
        if mode=='weekly':item['partial_month']=True
        if mode=='index':
            item['aliases']=[code, *{'cfnai':['national activity index', 'Chicago Fed activity index'],
                                    'cfnai_ma3':['CFNAI MA3','CFNAI 3-month average'],
                                    'cfnai_diffusion':['CFNAI diffusion','CFNAI diffusion index']}[key]]
    item['source_url']=source_url
    return [item]


def ny_nowcast(raw,now):
    frame=pd.read_excel(BytesIO(raw),sheet_name='Forecasts By Horizon',header=5)
    current='Nowcast (current quarter)'
    dates=pd.to_datetime(frame['Forecast date'],errors='coerce')
    quarters=frame['Reference quarter'].astype(str).str.replace(':','',regex=False)
    values=pd.to_numeric(frame[current],errors='coerce')
    mask=dates.notna() & (dates.dt.date<=now.date()) & quarters.str.fullmatch(r'\d{4}Q[1-4]') & values.notna()
    rows=pd.DataFrame({'date':dates[mask],'quarter':quarters[mask],'value':values[mask]}).sort_values('date')
    if rows.empty or rows.duplicated(['date','quarter']).any():raise ValueError('Invalid New York Fed nowcast history')
    rows=rows.drop_duplicates('quarter',keep='last')
    months=pd.PeriodIndex(rows.quarter,freq='Q-DEC').asfreq('M','end')
    values=pd.Series(rows.value.to_numpy(),index=months).sort_index()
    latest=values.last_valid_index()
    published=rows.loc[rows.quarter==str(latest.asfreq('Q')),'date'].iloc[0].date().isoformat()
    return [dict(id='gdpnow_ny',name='New York Fed Staff Nowcast',source='New York Fed · Staff Nowcast',family='Overview',
        unit='percent',measure_type='reported',frequency='Quarterly',horizon='Quarterly annualized',
        level_unit='Percent change at annual rate',through=str(latest),source_period=f'{latest.year} Q{latest.quarter}',
        source_release_date=published,definition='New York Fed Staff Nowcast of quarterly real GDP growth. Uses the last current-quarter estimate in each reference quarter. Source: '+NY_NOWCAST_PAGE,
        benchmark_unavailable=True,_rates={'reported':values})]


def sentiment(key,name,source,values,definition,horizon='Sentiment index'):
    values=ordered(values)
    last=values.last_valid_index()
    if last!=values.index[-1] or not np.isfinite(values.dropna()).all():raise ValueError('Invalid latest sentiment value')
    values=values.reindex(pd.period_range(values.index[0],values.index[-1],freq='M'))
    missing=pd.Series(np.nan,index=values.index)
    return dict(id=key,name=name,source=source,family='Sentiment',measure_type='sentiment',unit='index',horizon=horizon,
        through=str(last),definition=definition,frequency='Monthly',_rates={**{h:missing for h in ('monthly','annualized','three','six','year')},'reported':values})


def bea_table(raw,sheet,codes, *, allow_pending_last=False):
    frame=pd.read_excel(BytesIO(raw),sheet_name=sheet,header=None)
    header=frame.iloc[7]
    quarterly=sheet.endswith('-Q')
    pattern=r'\d{4}Q[1-4]' if quarterly else r'\d{4}M\d{2}'
    columns=[i for i,v in header.items() if re.fullmatch(pattern,str(v))]
    if not columns:raise ValueError('BEA dates missing: '+sheet)
    labels=[str(header[i]) for i in columns]
    if quarterly:
        periods=pd.PeriodIndex(labels,freq='Q-DEC');dates=periods.asfreq('M','end')
        if not periods.equals(pd.period_range(periods[0],periods[-1],freq='Q-DEC')):raise ValueError('Quarterly BEA date gaps')
    else:
        dates=pd.PeriodIndex([s.replace('M','-') for s in labels],freq='M')
        if not dates.equals(pd.period_range(dates[0],dates[-1],freq='M')):raise ValueError('Monthly BEA date gaps')
    publication=match(r'Data published (.+)',str(frame.iloc[4,0]));published=day(publication)
    if published<dates[-1].end_time.date().isoformat():raise ValueError('BEA publication predates the completed period')
    panel={}
    for code in codes:
        rows=frame.loc[frame[2]==code]
        if rows.empty:raise ValueError('Missing BEA real series: '+code)
        parsed=[pd.Series(pd.to_numeric(row[columns],errors='coerce').to_numpy(),index=dates,dtype=float) for _,row in rows.iterrows()]
        if any(not s.equals(parsed[0]) for s in parsed[1:]):raise ValueError('Conflicting BEA aggregate: '+code)
        values=parsed[0].dropna()
        if values.empty:raise ValueError('Missing recent BEA real values: '+code)
        last=values.index[-1]
        pending = allow_pending_last and quarterly and last == dates[-2]
        if (last != dates[-1] and not pending) or parsed[0].loc[:last].iloc[-12:].isna().any():
            raise ValueError('Missing recent BEA real values: '+code)
        # Some income-side tables have no entry for the advance GDP quarter.
        panel[code]=parsed[0].loc[values.index[0]:last]
    return panel,published


def parse_pce(raw):
    panel,published=bea_table(raw,'U20306-M',[s[2] for s in PCE_SPECS])
    quarters,quarter_release=bea_table(raw,'U20306-Q',[s[2] for s in PCE_SPECS])
    result=[]
    for key,name,code in PCE_SPECS:
        item=activity(key,name,'BEA · Household spending',panel[code],'Households',
            'BEA official inflation-adjusted personal consumption expenditures, NIPA Table 2.3.6U. Monthly and quarterly chained-dollar aggregates; seasonally adjusted at annual rates. Growth rates compare the official aggregate, never sums of chained-dollar components.',code,published=published)
        item['_quarterly_levels']=quarters[code]
        item['quarterly_release_date']=quarter_release
        result.append(item)
    return result


def nominal_item(spec,values,source,definition,quarterly=False,published=None):
    real_id,real_name,code,family=spec
    key='nominal_'+real_id.removeprefix('real_')
    name='Nominal '+real_name.removeprefix('Real ')
    if real_id=='real_pce':
        name='Nominal consumer spending (PCE)'
    unit='Millions of current dollars, SAAR' if source.startswith('BEA') else 'Millions of current dollars, SA'
    if real_id=='real_gdp':
        name='Nominal GDP (annual rate)'
        # Use billions so nominal GDP and consumer credit share a dollar axis.
        values=values/1000
        unit='Billions of current dollars'
    if real_id in {'real_net_exports','real_inventory_investment'}:
        # Signed nominal flows are published dollar amounts, so percent changes are not meaningful.
        values=ordered(values)
        if not np.isfinite(values).all():
            raise ValueError('Invalid nominal flow: '+code)
        end=values.index[-1]
        item=dict(id=key,name=name,provider_name=name,source=source,code=code,family=family,
            frequency='Quarterly',through=str(end),source_period=f'{end.year} Q{end.quarter}',
            source_release_date=published,horizon=unit,definition=definition,_levels=values,_rates={'reported':values})
    else:
        item=activity(key,name,source,values,family,definition,code,quarterly,published)
    item.update(measure_type='nominal_activity',level_unit=unit,price_basis='Nominal',
        chart_only=True,dashboard_only=True,real_counterpart=real_id)
    return item


def parse_nominal_pce(raw):
    codes=[spec[2] for spec in NOMINAL_PCE_SPECS]
    panel,published=bea_table(raw,'U20305-M',codes)
    quarters,released=bea_table(raw,'U20305-Q',codes)
    result=[]
    for spec in NOMINAL_PCE_SPECS:
        code=spec[2]
        item=nominal_item(spec,panel[code],'BEA · Nominal household spending',
            'BEA NIPA Table 2.3.5U. Current-dollar personal consumption expenditures, seasonally adjusted at annual rates.',
            published=published)
        item['_quarterly_levels']=quarters[code]
        item['quarterly_release_date']=released
        result.append(item)
    return result


def parse_nominal_investment(raw, sheet, specs, source, table):
    panel,published=bea_table(raw,sheet,[spec[2] for spec in specs])
    return [nominal_item(spec,panel[spec[2]],source,
        f'BEA NIPA Table {table}. Published quarterly current dollars, seasonally adjusted at annual rates.',
        quarterly=True,published=published) for spec in specs]


def parse_nominal_retail(raw):
    frame=pd.read_csv(BytesIO(raw),na_values=['.'])
    values=pd.Series(frame.RSAFS.to_numpy(),index=pd.PeriodIndex(frame.observation_date,freq='M')).dropna()
    item=nominal_item(NOMINAL_RETAIL_SPEC,values,'Census / FRED · Nominal retail sales',
        'Census advance retail and food services sales in current dollars, seasonally adjusted. Monthly values.')
    item['source_url']='https://fred.stlouisfed.org/series/RSAFS'
    return [item]


def nominal_source_tasks(get):
    return [
        ('Nominal household spending',lambda:parse_nominal_pce(get(BEA_PCE))),
        ('Nominal GDP expenditures',lambda:parse_nominal_investment(get(BEA_GDP),'T10105-Q',NOMINAL_GDP_SPECS,
            'BEA · Nominal GDP','1.1.5')),
        ('Nominal final sales',lambda:parse_nominal_investment(get(BEA_GDP),'T10405-Q',NOMINAL_FINAL_SALES_SPECS,
            'BEA · Nominal final sales','1.4.5')),
        ('Nominal data-center investment',lambda:parse_nominal_investment(get(BEA_INVESTMENT),'U50405-Q',[NOMINAL_DATA_CENTER_SPEC],
            'BEA · Nominal fixed investment','5.4.5U')),
        ('Nominal retail sales',lambda:parse_nominal_retail(get(NOMINAL_RETAIL_URL))),
    ]


def parse_gdp_contributions(raw):
    codes=[spec[2] for spec in GDP_CONTRIBUTION_SPECS]
    panel,published=bea_table(raw,'T10102-Q',['A191RL',*codes])
    gdp=panel['A191RL']
    parts=pd.concat([panel[code] for code in codes],axis=1).reindex(gdp.index)
    # GDP growth is published to 0.1 pp, components to 0.01 pp.
    if not np.isfinite(parts).all().all() or ((parts.sum(axis=1)-gdp).abs()>.071).any():
        raise ValueError('BEA GDP contributions do not reconcile with Table 1.1.2 GDP growth')
    latest=gdp.index[-1]
    return [
        dict(id='gdp_contrib_'+key,name=label+' contribution to GDP growth',provider_name=name,
            code=code,source='BEA · Real GDP',family='Overview',frequency='Quarterly',
            through=str(latest),source_period=f'{latest.year} Q{latest.quarter}',source_release_date=published,
            measure_type='gdp_contribution',unit='pp',horizon='Quarterly annualized',
            contribution_scope='gdp',contribution_group=key,picker_only=True,dashboard_only=True,
            definition='BEA NIPA Table 1.1.2. Contribution to quarterly real GDP growth in percentage points at a seasonally adjusted annual rate.',
            _rates={'reported':panel[code]})
        for key,name,code,label in GDP_CONTRIBUTION_SPECS
    ]


def parse_gdp(raw):
    result=[]
    for sheet,specs in [('T10106-Q',GDP_SPECS),('T10406-Q',OVERVIEW_SPECS),('T10706-Q',INCOME_OUTPUT_SPECS)]:
        panel,published=bea_table(raw,sheet,[s[2] for s in specs],allow_pending_last=sheet=="T10706-Q")
        for key,name,code,family in specs:
            extra=''
            if key.startswith('real_import'):extra=' Imports measure domestic purchases from abroad, not foreign demand for U.S. output; imports are subtracted in GDP accounting.'
            if key.startswith('real_export'):extra=' Exports measure foreign purchases of U.S.-produced goods and services.'
            if key=='real_residential':extra=' Includes new housing construction and improvements, not house purchase prices.'
            if key.startswith('real_gov') or family=='Government':extra=' Government consumption and gross investment; excludes transfers such as Social Security.'
            if key=='real_private_final':extra=' Consumer spending plus private fixed investment; excludes government, inventories and net exports.'
            if key=='real_domestic_final':extra=' Final purchases by U.S. households, businesses and government; excludes inventory changes.'
            result.append(activity(key,name,'BEA · Real GDP',panel[code],family,
                'BEA NIPA '+{'T10106-Q':'Table 1.1.6','T10406-Q':'Table 1.4.6','T10706-Q':'Table 1.7.6'}[sheet]+', official real chained-dollar aggregate, seasonally adjusted at annual rates. Quarter-end observations only; no monthly interpolation. Three-month = quarterly annualized, six-month = two-quarter annualized, 12-month = four-quarter growth. Monthly rates unavailable; chained-dollar components are not additive.'+extra,code,True,published))
    panel,published=bea_table(raw,'T10106-Q',[s[2] for s in FLOW_SPECS])
    for key,name,code,family in FLOW_SPECS:
        values=ordered(panel[code])/1000
        if not np.isfinite(values).all():raise ValueError('Invalid signed GDP flow: '+code)
        missing=pd.Series(np.nan,index=values.index)
        detail='Net exports of goods and services; the official BEA real aggregate, not an independently calculated difference of chained-dollar exports and imports.' if key=='real_net_exports' else 'Inventory investment: the change in private inventories, not the inventory stock or the contribution to GDP growth.'
        result.append(dict(id=key,name=name,provider_name=name,code=code,source='BEA · Real GDP',family=family,
            measure_type='real_flow',unit='billions',frequency='Quarterly',through=str(values.index[-1]),source_period=f'{values.index[-1].year} Q{values.index[-1].quarter}',
            horizon='Billions of chained 2017 dollars, SAAR',level_unit='Billions of chained 2017 dollars, SAAR',source_release_date=published,
            definition='BEA NIPA Table 1.1.6. '+detail+' Seasonally adjusted annual rate in billions of chained 2017 dollars. May be negative; shown as a dollar flow, never percentage growth.',
            _levels=values,_rates={**{h:missing for h in ('monthly','annualized','three','six','year')},'reported':values}))
    contributions=parse_gdp_contributions(raw)
    gdp=next(item for item in result if item['id']=='real_gdp')
    if contributions[0]['through']!=gdp['through'] or contributions[0]['source_release_date']!=gdp['source_release_date']:
        raise ValueError('BEA GDP and contributions vintages differ')
    return result+contributions


def parse_data_centers(raw):
    panel,published=bea_table(raw,'U50406-Q',['LB001282'])
    item=activity('real_data_centers','Real Private Fixed Investment in Structures: Data Centers','BEA · Fixed investment',
        panel['LB001282'],'Businesses','BEA NIPA Table 5.4.6U. Real investment in data-center structures, within nonresidential office structures. Excludes computers and other equipment. Seasonally adjusted annual rate. Starts in 2020; no 2016–2019 comparison average is available.','LB001282',True,published)
    item['benchmark_unavailable']=True
    return [item]


def production_updates(get):
    # FRED graph CSV requests truncate long series lists. Join small batches
    # by observation date, retaining each series' missing months and history.
    frames=[pd.read_csv(BytesIO(get(url)),na_values=['.']) for url in PRODUCTION_URLS]
    frame=frames[0]
    for other in frames[1:]:frame=frame.merge(other,on='observation_date',how='outer',validate='one_to_one')
    return parse_production(frame.sort_values('observation_date').to_csv(index=False).encode())

def parse_production(raw):
    frame=pd.read_csv(BytesIO(raw),parse_dates=[0],na_values=['.']).set_index('observation_date').apply(pd.to_numeric,errors='raise')
    if set(frame.columns)!=set(PRODUCTION_CODES):raise ValueError('Production/retail CSV schema changed')
    frame.index=frame.index.to_period('M')
    result=[]
    for key,name,code in PRODUCTION_SPECS:
        result.append(activity(key,name,'Federal Reserve · Production',frame[code].dropna(),'Businesses',
            'Federal Reserve G.17 seasonally adjusted output volume index, 2022=100. Measures production, not spending. Official aggregate; components are not added together. Source: https://fred.stlouisfed.org/series/'+code,code))
    for key,name,code in CAPACITY_SPECS:
        values=ordered(frame[code].dropna());values=values.reindex(pd.period_range(values.index[0],values.index[-1],freq='M'))
        if not np.isfinite(values.dropna()).all() or (values.dropna()<0).any() or (values.dropna()>150).any():raise ValueError('Invalid capacity utilization: '+code)
        missing=pd.Series(np.nan,index=values.index)
        result.append(dict(id=key,name=name,provider_name=name,code=code,source='Federal Reserve · Capacity utilization',family='Businesses',
            measure_type='utilization',unit='percent',horizon='Percent of capacity',frequency='Monthly',through=str(values.index[-1]),level_unit='Percent of capacity, SA',
            definition='Federal Reserve G.17. Output divided by sustainable industrial capacity, times 100. Seasonally adjusted. Shown as a utilization rate, never its percentage growth. Source: https://fred.stlouisfed.org/series/'+code,
            _levels=values,_rates={**{h:missing for h in ('monthly','annualized','three','six','year')},'reported':values}))
    result.append(activity('real_retail','Advance Real Retail and Food Services Sales','St. Louis Fed · Real retail',frame.RRSFS.dropna(),'Households',
        'FRED real retail and food services sales: Census seasonally adjusted nominal sales deflated by CPI-U. A retail-focused proxy; not BEA real PCE or a retail-specific price deflator. Growth reflects the published FRED real series. Missing October 2025 CPI leaves October 2025 real retail and its October 2026 year-over-year comparison unavailable; no interpolation.','RRSFS'))
    return result


def parse_income(raw):
    frame=pd.read_csv(BytesIO(raw),na_values=['.'])
    if list(frame.columns)!=['observation_date','RPI','DSPIC96']:raise ValueError('Real personal income CSV schema changed')
    dates=pd.DatetimeIndex(pd.to_datetime(frame.observation_date,errors='raise')).to_period('M')
    items=[]
    for key,name,code,definition in [('real_income','Real Personal Income','RPI','Personal income before personal taxes, adjusted using the PCE price index.'),('real_disposable_income','Real Disposable Personal Income','DSPIC96','Personal income less personal current taxes, adjusted using the PCE price index.')]:
        values=pd.Series(pd.to_numeric(frame[code],errors='raise').to_numpy(),index=dates,dtype=float)
        if values.last_valid_index()>pd.Period(datetime.now(timezone.utc).strftime('%Y-%m'),freq='M'):raise ValueError('Future personal income observation')
        item=activity(key,name,'BEA / FRED · Personal income',values.dropna(),'Households',
            'BEA. '+definition+' Billions of chained 2017 dollars, seasonally adjusted at annual rates. Source: https://fred.stlouisfed.org/series/'+code,code)
        item['level_unit']='Billions of chained 2017 dollars, SAAR';items.append(item)
    return items


def parse_manufacturing(raw):
    f=pd.read_csv(BytesIO(raw),parse_dates=[0]).set_index('observation_date').apply(pd.to_numeric,errors='raise')
    if set(f.columns)!=set(M3_CODES):raise ValueError('Manufacturing/deflator CSV schema changed')
    f.index=f.index.to_period('M')
    if f.index.has_duplicates or not f.index.is_monotonic_increasing:raise ValueError('Invalid manufacturing dates')
    f=f.reindex(pd.period_range(f.index[0],f.index[-1],freq='M'))
    result=[]
    for key,name,code,deflator,source in M3_SPECS:
        nominal=f[code].dropna()
        price=f[deflator].dropna()
        if nominal.empty or price.empty or (nominal<=0).any() or (price<=0).any():raise ValueError('Invalid manufacturing inputs')
        extra=' Nondefense capital goods shipments exclude aircraft; the new-orders series includes aircraft.' if key.startswith('core_capital') else ''
        n=activity('nominal_'+key,name+' · nominal',source,nominal,'Businesses',
            'U.S. Census Bureau M3 survey, published current-dollar values, seasonally adjusted. Growth is nominal and includes price changes; not inflation adjusted. New orders are net of cancellations.'+extra,code)
        n.update(provider_name=name,measure_type='nominal_activity',level_unit='Millions of current dollars, SA',price_basis='Nominal')
        result.append(n)
        # Align calendar months explicitly; never forward-fill a delayed price release.
        first=max(nominal.index[0],price.index[0]);last=min(nominal.index[-1],price.index[-1])
        if first>=last:raise ValueError('No shared manufacturing/price history')
        adjusted=(f[code]/(f[deflator]/100)).loc[first:last]
        if pd.isna(adjusted.iloc[-1]):raise ValueError('Missing latest matching manufacturing/price observation')
        r=activity('real_'+key,name+' · PPI-adjusted','Census / BLS · '+('Manufacturing estimates' if source.endswith('Manufacturing') else 'Durable-goods estimates'),adjusted,'Businesses',
            'Dashboard inflation-adjusted estimate: Census '+code+' divided by ('+DEFLATORS[deflator]+' ['+deflator+']/100), using seasonally adjusted monthly inputs distributed by FRED. This is an approximate volume proxy, not an official Census real series; the broad PPI basket does not exactly match the survey product mix. Missing input months stay blank. Orders adjusted at current producer prices are not forecasts of future deliveries.'+extra,code+' / '+deflator)
        r['_deflator_levels']=price
        r.update(provider_name=name,level_unit='Millions of PPI-base-period dollars (estimated), SA',price_basis='PPI-adjusted estimate',
            nominal_code=code,deflator_code=deflator,nominal_through=str(nominal.index[-1]),deflator_through=str(price.index[-1]))
        result.append(r)
    return result


def mich_frame(raw,columns):
    f=pd.read_csv(BytesIO(raw.replace(b'\r\r\n',b'\n')))
    if list(f.columns)!=['Month','YYYY',*columns]:raise ValueError('Michigan sentiment schema changed')
    dates=pd.to_datetime(f.Month.astype(str)+' '+f.YYYY.astype(str),format='%B %Y').dt.to_period('M')
    return f,pd.PeriodIndex(dates)


def parse_michigan(raw,components,release=None):
    f,dates=mich_frame(raw,['ICS_ALL']);c,cdates=mich_frame(components,['ICC','ICE'])
    result=[]
    for frame,index,column,key,name in [(f,dates,'ICS_ALL','consumer_sentiment','Index of Consumer Sentiment'),(c,cdates,'ICC','consumer_conditions','Current Economic Conditions Index'),(c,cdates,'ICE','consumer_expectations','Index of Consumer Expectations')]:
        values=pd.Series(pd.to_numeric(frame[column],errors='coerce').to_numpy(),index=index)
        values,metadata=with_latest_release(values,key,release)
        result.append(sentiment(key,name,'Michigan Surveys of Consumers',values,
            'University of Michigan Surveys of Consumers, '+name+'. Published monthly index level, not a spending growth rate. Historical survey gaps are left blank. Source: Surveys of Consumers, University of Michigan.'))
        result[-1].update(metadata)
    if len({s['through'] for s in result})!=1:raise ValueError('Michigan sentiment vintages disagree')
    return result


def parse_philly(raw):
    f=pd.read_csv(BytesIO(raw))
    # The official full-history file starts in May 1968 and is continuous.
    # Anchor that sequence explicitly instead of guessing two-digit centuries.
    dates=pd.period_range('1968-05',periods=len(f),freq='M')
    if dates.strftime('%b-%y').tolist()!=f.DATE.astype(str).str.strip().tolist():raise ValueError('Business survey dates have gaps or changed')
    result=[]
    for column,key,name,horizon in [('GAC','business_conditions','Current General Activity','Current conditions · net percent'),('GAF','business_outlook','Future General Activity','Six-month outlook · net percent'),('CEF','business_capex_outlook','Future Capital Expenditures','Six-month outlook · net percent')]:
        if column not in f:raise ValueError('Philly survey column missing')
        values=pd.Series(pd.to_numeric(f[column],errors='raise').to_numpy(),index=dates)
        if not values.dropna().between(-100,100).all():raise ValueError('Invalid business diffusion index')
        result.append(sentiment(key,name,'Philadelphia Fed · Business outlook',values,
            'Philadelphia Fed Manufacturing Business Outlook Survey: seasonally adjusted '+horizon.lower()+', share reporting increases minus share reporting decreases. Manufacturing firms in the Third Federal Reserve District; a regional survey, not a national spending total. '+('Capital expenditures over the next six months.' if column=='CEF' else ''),horizon))
    return result


def parse_news(raw):
    f=pd.read_csv(BytesIO(raw));expected=['date','Daily news sentiment']
    if list(f.columns)!=expected:raise ValueError('SF Fed news sentiment CSV schema changed')
    dates=pd.DatetimeIndex(pd.to_datetime(f.date,format='%m/%d/%Y',errors='raise'))
    if dates.has_duplicates or not dates.is_monotonic_increasing:raise ValueError('News sentiment daily dates invalid')
    values=pd.Series(pd.to_numeric(f.iloc[:,1],errors='raise').to_numpy(),index=dates)
    if values.isna().any() or not np.isfinite(values).all():raise ValueError('Invalid news sentiment values')
    monthly=values.groupby(values.index.to_period('M')).mean()
    s=sentiment('news_sentiment','Daily News Sentiment Index','SF Fed · News sentiment',monthly,
        'San Francisco Fed Daily News Sentiment Index: Buckman, Shapiro, Sudhof and Wilson (2020), based on Shapiro, Sudhof and Wilson (2020). Monthly mean of available published daily index observations; the latest month may be partial. The daily source is already a trailing weighted sentiment measure; no extra smoothing or missing-day interpolation is added. Higher values mean more positive economic news.','Monthly average · news sentiment')
    s.update(source_as_of=dates[-1].date().isoformat(),aggregation='Monthly mean of available daily observations',partial_month=dates[-1].day<dates[-1].days_in_month)
    return [s]


def release_dates(items,previous,downloader=fetch):
    now=datetime.now(timezone.utc);groups={};records={};errors=[];pages={}
    def get(url):
        if url not in pages:pages[url]=downloader(url)
        return pages[url]
    @lru_cache(maxsize=128)
    def fred_metadata(code):
        url='https://fred.stlouisfed.org/series/'+code
        if os.environ.get('FRED_API_KEY'):
            from fred_download import series_metadata
            value=series_metadata(code)
            return value['last_updated'][:10],value['observation_end'],url
        raw=get(url).decode('utf8',errors='replace')
        return day(text(match(r'class="series-meta-updated-date">([^<]+)',raw))),match(r'id="coed" value="(\d{4}-\d{2}-\d{2})"',raw),url
    def fred_date(code,expected):
        at,end,url=fred_metadata(code)
        if end[:7]!=expected:raise ValueError('FRED input metadata month mismatch: '+code)
        return at,url
    for s in items:groups.setdefault(s['source'],[]).append(s)
    for source,members in groups.items():
        if source=="BEA · Real GDP":
            headline=next((m for m in members if m["id"]=="real_gdp"),None)
            if headline:
                members=[m for m in members if m["source_period"]==headline["source_period"]]
        periods={s.get('source_period') or s.get('source_as_of') or s['through'] for s in members}
        try:
            if len(periods)!=1:raise ValueError('Source series vintages disagree')
            period=next(iter(periods));s=members[0]
            if source==BEIGE_SOURCE:
                body=text(get(BEIGE_PAGE).decode('utf8',errors='replace'))
                at=day(match(r'Updated\s*:\s*([A-Za-z]+\s+\d{1,2},\s+\d{4})',body))
                if at[:7]<s['through']:raise ValueError('Beige Book page date predates data vintage')
                candidate=record(at,period,'Updated',BEIGE_PAGE,now)
            elif source=='Caldara, Iacoviello & Yu · Shortages':
                url=SHORTAGE_PAGE;body=text(get(url).decode('utf8',errors='replace'))
                at=day(match(r'Last updated:\s*([A-Za-z]+\s+\d{1,2},\s+\d{4})',body))
                if (pd.Period(at,freq='M')-1).strftime('%Y-%m')!=s['through']:raise ValueError('Shortage update month does not match reference period')
                candidate=record(at,period,'Updated',url,now)
            elif source in ('New York Fed · Supply chain pressure','Baker, Bloom & Davis · U.S. EPU','Baker, Bloom & Davis · Categorical EPU'):
                # These download files expose reference periods but no verified
                # posting timestamp. Do not manufacture one from retrieval time.
                raise ValueError('Provider publication date not verified; observation month shown')
            elif source=='SF Fed · Total factor productivity':
                body=text(get(TFP_PAGE).decode('utf8',errors='replace'))
                at=day(match(r'Updated\s+(\d{1,2}/\d{1,2}/\d{4})',body))
                if not re.search(r'ending in the '+['first','second','third','fourth'][int(period[-1])-1]+r' quarter of '+period[:4],body,re.I):raise ValueError('TFP source period mismatch')
                candidate=record(at,period,'Updated',TFP_PAGE,now)
            elif source in ('BLS · Labor productivity','CBO / BEA · Output gap'):
                codes=['GDPC1','GDPPOT'] if source.startswith('CBO') else [m['code'] for m in members]
                inputs=[]
                for code in codes:
                    at,end,url=fred_metadata(code)
                    if pd.Period(end,freq='Q-DEC')<pd.Period(period.replace(' ',''),freq='Q-DEC'):raise ValueError('FRED quarterly vintage mismatch')
                    inputs.append((at,url))
                at,url=max(inputs);candidate=record(at,period,'Inputs updated' if source.startswith('CBO') else 'FRED updated',url,now)
            elif source=='Census · Economic activity':
                candidate=record(s['source_as_of'],period,'Provider update',IDEA_PAGE,now)
            elif source=='New York Fed · Staff Nowcast':
                candidate=record(s['source_release_date'],period,'Published',NY_NOWCAST_PAGE,now)
            elif s.get('source_url','').startswith('https://fred.stlouisfed.org/series/'):
                expected=str(pd.Period(s['through'],freq='M').asfreq('Q').asfreq('M','start')) if s['frequency']=='Quarterly' else s['through']
                at,url=fred_date(s['code'],expected)
                candidate=record(at,period,'FRED updated',url,now)
            elif source=='BEA / FRED · Personal income':
                at,url=fred_date('RPI',s['through']);candidate=record(at,period,'FRED updated',url,now)
            elif source.startswith('BEA'):
                dates={s['source_release_date'] for s in members}
                if len(dates)!=1:raise ValueError('BEA workbook publication dates disagree')
                url=BEA_GDP if source.endswith(('GDP','final sales')) else BEA_INVESTMENT if source.endswith(('Fixed investment','fixed investment')) else BEA_PCE
                candidate=record(next(iter(dates)),period,'Released',url,now)
            elif source.startswith('Census / BLS'):
                inputs=[]
                for member in members:
                    for code,expected in [(member['nominal_code'],member['nominal_through']),(member['deflator_code'],member['deflator_through'])]:
                        at,url=fred_date(code,expected);inputs.append({'code':code,'through':expected,'date':at,'url':url})
                latest=max(inputs,key=lambda x:x['date'])
                candidate=record(latest['date'],period,'Inputs updated',latest['url'],now)
                candidate['inputs']=list({v['code']:v for v in inputs}.values())
            elif source==CENSUS_CONSTRAINTS:
                url=f'https://www.census.gov/data/tables/{s["through"][:4]}/econ/qpc/qpc-quarterly-tables.html'
                body=text(get(url).decode(errors='replace'))
                at=day(match(r'Page Last Revised\s*-\s*([A-Za-z]+\s+\d{1,2},\s+\d{4})',body))
                if at[:7]<s['through']:raise ValueError('Census page date predates data vintage')
                candidate=record(at,period,'Page updated',url,now)
            elif source.startswith('Census ·'):
                for member in members:fred_date(member['code'],member['through'])
                at,url=fred_date(s['code'],s['through'])
                candidate=record(at,period,'FRED updated',url,now)
            elif source=='Michigan Surveys of Consumers':
                found,failures=collect({'series':members},fetch=downloader,now=now)
                if failures:raise ValueError('; '.join(failures))
                candidate=found[source]
            elif source=='Philadelphia Fed · Business outlook':
                month=s['through'];url=f'https://www.philadelphiafed.org/surveys-and-data/regional-economic-analysis/mbos-{month}'
                raw=downloader(url).decode('utf8',errors='replace')
                at=day(match(r'Released:\s*([A-Za-z]+\s+\d{1,2},\s+\d{4})',text(raw)))
                if at[:7]!=month:raise ValueError('Philly publication month mismatch')
                candidate=record(at,period,'Released',url,now)
            elif source=='SF Fed · News sentiment':
                url=NEWS_PAGE;body=text(downloader(url).decode('utf8',errors='replace'))
                at=day(match(r'Updated\s+(\d{1,2}/\d{1,2}/\d{4})',body))
                if at<s['source_as_of']:raise ValueError('News source date predates the latest daily data')
                candidate=record(at,period,'Updated',url,now)
            else:
                code=s['code'] if source.startswith('Federal Reserve') else 'RRSFS'
                at,url=fred_date(code,s['through'])
                candidate=record(at,period,'FRED updated',url,now)
            records[source]=candidate
        except Exception as exc:
            old=previous.get(source)
            if old and periods=={old['period']}:records[source]=old
            errors.append(source+': '+str(exc))
    return records,errors


def publish_snapshot(content):
    raw=(json.dumps(content,separators=(',',':'),allow_nan=False)+'\n').encode()
    version=hashlib.sha256(raw).hexdigest()[:16]
    (ROOT/'spending-data.json').write_bytes(raw)
    manifest={key:content[key] for key in ('bea_through','latest_month')}
    (ROOT/'spending-manifest.json').write_text(json.dumps({'version':version,**manifest})+'\n',encoding='utf8')


def publish(content):
    columns={'date':content['dates']}
    definitions=[];levels={'date':content['dates']}
    public_series=[s for s in content['series'] if not s.get('chart_only')]
    nominal_sources={s['source'] for s in content['series'] if s.get('chart_only')}-{s['source'] for s in public_series}
    for s in public_series:
        for h,values in s['rates'].items():
            if s.get('measure_type') not in ('sentiment','index') or h=='reported':columns[s['id']+'_'+h]=values
        if s.get('levels') is not None:levels[s['id']]=s['levels']
        definitions.append({k:v for k,v in s.items() if k not in ('rates','levels','quarterly')})
    frame=pd.DataFrame(columns);workbook=BytesIO()
    with pd.ExcelWriter(workbook,engine='openpyxl') as writer:
        frame.to_excel(writer,sheet_name='Real activity and sentiment',index=False)
        pd.DataFrame(levels).to_excel(writer,sheet_name='Series levels',index=False)
        quarterly={'date':content['dates']}
        for s in public_series:
            if 'quarterly' in s:
                quarterly[s['id']+'_level']=s['quarterly']['levels']
                for h in ('three','six','year'):quarterly[s['id']+'_'+h]=s['quarterly']['rates'][h]
        pd.DataFrame(quarterly).to_excel(writer,sheet_name='BEA quarterly PCE',index=False)
        pd.DataFrame({'date':content['dates'],**content.get('deflators',{})}).to_excel(writer,sheet_name='Manufacturing deflators',index=False)
        pd.DataFrame(definitions).to_excel(writer,sheet_name='Definitions',index=False)
        pd.DataFrame([{'source':k,**v} for k,v in content['source_releases'].items() if k not in nominal_sources]).to_excel(writer,sheet_name='Source dates',index=False)
        census_rows=[{'series':s['name'],**row} for s in public_series for row in s.get('observations',[])]
        if census_rows:pd.DataFrame(census_rows).to_excel(writer,sheet_name='Census QPC observations',index=False)
        for ws in writer.sheets.values():ws.freeze_panes='B2';ws.column_dimensions['A'].width=22
    # Build/validate every artifact before replacing the public snapshot.
    frame.to_csv(ROOT/'spending.csv',index=False,float_format='%.6f')
    (ROOT/'spending.xlsx').write_bytes(workbook.getvalue())
    publish_snapshot(content)


def assemble_spending(gathered,previous):
    dates=pd.period_range('1959-01',max(s['through'] for s in gathered.values()),freq='M')
    items=[];deflators=previous.get('deflators',{})
    if previous and previous['dates']!=dates.astype(str).tolist():
        deflators={k:clean(pd.Series(v,index=pd.PeriodIndex(previous['dates'],freq='M')).reindex(dates)) for k,v in deflators.items()}
    nominal_groups=[(name,[key for key in keys if key in gathered],family) for name,keys,family in NOMINAL_GROUPS]
    groups=GROUPS+[group for group in nominal_groups if group[1]]
    for _,ids,_ in groups:
        for key in ids:
            s=gathered[key];rr=s.get('_rates') or {h:pd.Series(v,index=pd.PeriodIndex(previous['dates'],freq='M')) for h,v in s['rates'].items()}
            item={k:v for k,v in s.items() if k not in ('_rates','_levels','_quarterly_levels','_deflator_levels','rates')}
            item['rates']={h:clean(v.reindex(dates)) for h,v in rr.items()}
            if key in DASHBOARD_ADDITIONS:item['dashboard_only']=True
            if '_levels' in s:item['levels']=clean(s['_levels'].reindex(dates))
            elif 'levels' in s:item['levels']=clean(pd.Series(s['levels'],index=pd.PeriodIndex(previous['dates'],freq='M')).reindex(dates))
            if '_quarterly_levels' in s:
                q=activity(key,s['name'],s['source'],s['_quarterly_levels'],s['family'],s['definition'],quarterly=True)
                item['quarterly']={'through':q['through'],'aggregation':'BEA published quarterly levels','levels':clean(q['_levels'].reindex(dates)),
                    'rates':{h:clean(v.reindex(dates)) for h,v in q['_rates'].items()}}
            elif 'quarterly' in s and previous['dates']!=dates.astype(str).tolist():
                item['quarterly']={**s['quarterly'],'levels':clean(pd.Series(s['quarterly']['levels'],index=pd.PeriodIndex(previous['dates'],freq='M')).reindex(dates)),
                    'rates':{h:clean(pd.Series(v,index=pd.PeriodIndex(previous['dates'],freq='M')).reindex(dates)) for h,v in s['quarterly']['rates'].items()}}
            if '_deflator_levels' in s:deflators[s['deflator_code']]=clean(s['_deflator_levels'].reindex(dates))
            if key in ('real_residential','housing_starts'):item['family']='Housing investment'
            items.append(item)
    return dates,items,groups,deflators


def run(cache=None):
    download=DownloadBudget(fetch)
    previous=json.loads((ROOT/'spending-data.json').read_text()) if (ROOT/'spending-data.json').exists() else {}
    gathered={s['id']:s for s in previous.get('series',[]) if s['id'] in ALL_IDS|NOMINAL_IDS};errors=[];nominal_errors=[]
    cache_names={BEIGE_URL:'beige.csv',INCOME_URL:'income.csv',BEA_PCE:'underlying2.xlsx',BEA_GDP:'bea.xlsx',BEA_INVESTMENT:'investment.xlsx',NOMINAL_RETAIL_URL:'retail.csv',M3_URL:'manufacturing.csv',FRED:'production.csv',MICH:'mich.csv',MICH_COMPONENTS:'mich_components.csv',PHILLY:'philly.csv',NEWS:'news.csv',PRODUCTIVITY_URL:'productivity.csv',GAP_URL:'gap.csv',TFP_URL:'tfp.xlsx',GSCPI_URL:'gscpi.xlsx',SHORTAGE_URL:'shortages.csv',EPU_URL:'epu.xlsx',CATEGORIES_URL:'categories.xlsx'}
    cache_names.update({url:'production-'+str(i)+'.csv' for i,url in enumerate(PRODUCTION_URLS)})
    def get_source(url):
        path=Path(cache)/cache_names[url] if cache and url in cache_names else None
        if path and path.exists():return path.read_bytes()
        if urlsplit(url).path=='/graph/fredgraph.csv':
            from direct_activity import SUPPORTED,csv_for_url
            codes=parse_qs(urlsplit(url).query).get('id',[''])[0].split(',')
            if set(codes)<=SUPPORTED:
                try:return csv_for_url(url)
                except (OSError,ValueError,KeyError):
                    if not os.environ.get('FRED_API_KEY'):raise
                    print('Direct agency feed unavailable; using the official FRED API for '+','.join(codes),flush=True)
        return download(url)
    cached_workbook=lru_cache(maxsize=3)(get_source)
    def get(url):
        return cached_workbook(url) if url in (BEA_PCE,BEA_GDP,BEA_INVESTMENT) else get_source(url)
    tasks=[('Census IDEA',lambda:parse_idea(get(IDEA_URL),get(IDEA_CALENDAR))),('Housing starts',lambda:parse_quantity(get(HOUSING_URL),'HOUST')),('Vehicle assemblies',lambda:parse_quantity(get(ASSEMBLIES_URL),'MVATOTASSS')),('BEA data-center investment',lambda:parse_data_centers(get(BEA_INVESTMENT))),('Census manufacturing constraints',lambda:census_constraint_updates(get)),('Beige Book supply chains',lambda:parse_beige(get(BEIGE_URL))),('Real personal income',lambda:parse_income(get(INCOME_URL))),('NY Fed supply chain pressure',lambda:parse_gscpi(get(GSCPI_URL))),('Caldara shortages',lambda:parse_shortages(get(SHORTAGE_URL))),('US policy uncertainty',lambda:parse_epu(get(EPU_URL))),('Policy uncertainty categories',lambda:parse_categories(get(CATEGORIES_URL))),('Labor productivity',lambda:parse_productivity(get(PRODUCTIVITY_URL))),('CBO output gap',lambda:parse_gap(get(GAP_URL))),('SF Fed TFP',lambda:parse_tfp(get(TFP_URL))),('BEA household spending',lambda:parse_pce(get(BEA_PCE))),('BEA real GDP',lambda:parse_gdp(get(BEA_GDP))),('Production and retail',lambda:production_updates(get)),('Manufacturing shipments and orders',lambda:parse_manufacturing(get(M3_URL))),('Michigan sentiment',lambda:parse_michigan(get(MICH),get(MICH_COMPONENTS),get(MICHIGAN_HOME))),('Business outlook',lambda:parse_philly(get(PHILLY))),('News sentiment',lambda:parse_news(get(NEWS)))]
    tasks.append(('New York Fed Staff Nowcast',lambda:ny_nowcast(get(NY_NOWCAST_BOOK),datetime.now(timezone.utc))))
    tasks += [(spec[1], lambda spec=spec:public_activity_item(
        get('https://fred.stlouisfed.org/graph/fredgraph.csv?id='+spec[2]),spec)) for spec in PUBLIC_ACTIVITY_SPECS]
    tasks += [(spec[2], lambda code=code:parse_quantity(get('https://fred.stlouisfed.org/graph/fredgraph.csv?id='+code),code)) for code,spec in HOUSING_EXTRA.items()]
    tasks += nominal_source_tasks(get)
    def task(pair):
        label,fn=pair
        try:
            candidates=fn()
            for s in candidates:
                if s['id'] in gathered and s['through']<gathered[s['id']]['through']:raise ValueError('Source vintage regressed')
            return label,candidates,None
        except Exception as exc:return label,[],str(exc)
    for label,candidates,error in ThreadPoolExecutor(6).map(task,tasks):
        if error:(nominal_errors if label.startswith('Nominal ') else errors).append(label+': '+error)
        for s in candidates:gathered[s['id']]=s
    if not ALL_IDS.issubset(gathered):raise RuntimeError('Incomplete spending dashboard: '+'; '.join(errors))
    inflation=json.loads((ROOT/'data.json').read_text())
    dates,items,groups,deflators=assemble_spending(gathered,previous)
    releases,release_errors=release_dates(items,previous.get('source_releases',{}),downloader=download)
    recession_release=inflation.get('source_releases',{}).get('NBER recession dates / FRED')
    if recession_release and recession_release['period']==inflation.get('recessions',{}).get('through'):releases['NBER recession dates / FRED']=recession_release
    content=dict(dates=dates.astype(str).tolist(),series=items,groups=groups,latest_month=str(dates[-1]),
        bea_through=gathered['real_pce']['through'],cpi_through='',source_releases=releases,recessions=inflation.get('recessions'),
        deflators=deflators,updated_at=datetime.now(timezone.utc).isoformat())
    # Compare what would be written with what is on disk, so a refresh that
    # changes only the timestamp does not publish. Values built in memory can
    # differ in type from the same values read back from the file.
    written=lambda snapshot:json.loads(json.dumps({k:v for k,v in snapshot.items() if k!='updated_at'},separators=(',',':'),allow_nan=False))
    if written(content)!=written(previous):publish(content)
    print(f'Real activity: {len(ALL_IDS)} series; households through {content["bea_through"]}. '
          f'Chart Genie: {len(items)-len(ALL_IDS)} nominal spending series.')
    for error in release_errors:print('Release-date retry: '+error)
    for error in nominal_errors:print('Chart Genie source retry: '+error)
    if errors:raise RuntimeError('; '.join(errors))
    return content

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--cache',type=Path)
    run(parser.parse_args().cache)
