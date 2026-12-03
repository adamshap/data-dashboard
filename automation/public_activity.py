"""Public Census activity and Federal Reserve vehicle-assembly measures."""
from datetime import datetime, timezone
from io import BytesIO
import json
import numpy as np
import pandas as pd
from update import rates
from pressure_indicators import index_item

IDEA_URL='https://www.census.gov/econ_index/census_data.json'
IDEA_CALENDAR='https://www.census.gov/econ_index/calendar.json'
IDEA_PAGE='https://www.census.gov/economic-indicators/econ_assets/econindex/index.html'
HOUSING_URL='https://fred.stlouisfed.org/graph/fredgraph.csv?id=HOUST'
ASSEMBLIES_URL='https://fred.stlouisfed.org/graph/fredgraph.csv?id=MVATOTASSS'
HOUSING_EXTRA = {
    'PERMIT': ('housing_permits', 'New Privately-Owned Housing Units Authorized in Permit-Issuing Places: Total Units', 'Housing permits', 'SAAR'),
    'UNDCONTSA': ('housing_under_construction', 'New Privately-Owned Housing Units Under Construction: Total Units', 'Housing under construction', 'SA'),
    'COMPUTSA': ('housing_completions', 'New Privately-Owned Housing Units Completed: Total Units', 'Housing completions', 'SAAR'),
}
IDS={'census_idea','housing_starts','vehicle_assemblies'} | {spec[0] for spec in HOUSING_EXTRA.values()}

def parse_idea(raw,calendar_raw,now=None):
    # Use Census's currently displayed monthly history, not an average of daily vintages.
    entries=[s for s in json.loads(raw.decode('utf-8-sig')) if s['name']=='Index']
    if len(entries)!=1:raise ValueError('Census IDEA index missing or duplicated')
    frame=pd.DataFrame(entries[0]['data'],columns=['timestamp','value'])
    dates=pd.DatetimeIndex(pd.to_datetime(frame.timestamp,unit='ms',utc=True)).tz_localize(None).to_period('M')
    values=pd.Series(pd.to_numeric(frame.value,errors='raise').to_numpy(),index=dates)
    item=index_item('census_idea','Census Bureau Index of Economic Activity (IDEA)','Census · Economic activity',values,
        'Census IDEA combines 15 seasonally adjusted economic indicators. Published standardized index, not GDP growth. Monthly history from the current daily vintage; no averaging of daily vintages. Source: '+IDEA_PAGE,'IDEA')
    calendar=json.loads(calendar_raw.decode('utf-8-sig'))
    if not np.isclose(float(calendar['iv']['c']),values.iloc[-1],atol=.005):raise ValueError('Census IDEA files are from different vintages')
    # The calendar includes future dates. Only past rows matching the actual panel are eligible.
    from zoneinfo import ZoneInfo
    now=now or datetime.now(ZoneInfo('America/New_York'))
    eligible=[r for r in calendar['c'] if r['m']==str(dates[-1]).replace('-','') and r['d']<=now.date().isoformat() and (r['d']<now.date().isoformat() or now.strftime('%H:%M')>='11:30')]
    if not eligible:raise ValueError('Census IDEA displayed update date unavailable')
    item.update(source_as_of=max(r['d'] for r in eligible),source_period=str(dates[-1]))
    return [item]

def housing_growth(item):
    # Retain physical quantities for downloads and the existing GDP model inputs.
    item['measure_type']='real_activity'
    item['unit']='percent'
    item['horizon']='Year-over-year growth'
    item['definition']=item['definition'].replace(' Native physical quantities, not percentage growth.','')+' Chart rates are percentage changes in the seasonally adjusted quantity. The heat map uses year-over-year growth; levels in the Excel download retain original units.'
    item['_rates']=rates(item['_levels'])
    return item

def parse_quantity(raw,code):
    frame=pd.read_csv(BytesIO(raw),na_values=['.'])
    if list(frame.columns)!=['observation_date',code]:raise ValueError('Activity quantity schema changed: '+code)
    dates=pd.DatetimeIndex(pd.to_datetime(frame.observation_date,errors='raise')).to_period('M')
    values=pd.Series(pd.to_numeric(frame[code],errors='raise').to_numpy(),index=dates)
    if not dates.equals(pd.period_range(dates[0],dates[-1],freq='M')) or not np.isfinite(values).all() or (values<0).any():raise ValueError('Invalid activity quantity: '+code)
    if dates[-1]>pd.Period(datetime.now(timezone.utc).strftime('%Y-%m'),freq='M'):raise ValueError('Future activity quantity')
    housing=code=='HOUST'
    if code in HOUSING_EXTRA:
        key, name, label, adjustment = HOUSING_EXTRA[code]
        missing = pd.Series(np.nan,index=dates)
        return [housing_growth(dict(id=key,name=name,provider_name=name,source='Census · '+label,
            family='Housing investment',code=code,measure_type='activity_level',
            unit='thousands',frequency='Monthly',through=str(dates[-1]),
            horizon='Thousands of housing units, '+adjustment,
            level_unit='Thousands of housing units, '+adjustment,
            definition='Census / HUD. Thousands of housing units, seasonally adjusted'+
                (' at an annual rate.' if adjustment=='SAAR' else '; stock of units currently under construction.')+
                ' Source: https://fred.stlouisfed.org/series/'+code,
            _levels=values,_rates={**{h:missing for h in ('monthly','annualized','three','six','year')},'reported':values}))]
    if code not in ('HOUST','MVATOTASSS'):raise ValueError('Unknown activity quantity')
    missing=pd.Series(np.nan,index=dates)
    result = dict(id='housing_starts' if housing else 'vehicle_assemblies',
        name='New Privately-Owned Housing Units Started: Total Units' if housing else 'Motor Vehicle Assemblies: Total Motor Vehicle Assemblies',
        source='Census · Housing starts' if housing else 'Federal Reserve · Vehicle assemblies',family='Households' if housing else 'Businesses',
        code=code,measure_type='activity_level',unit='thousands' if housing else 'millions',frequency='Monthly',through=str(dates[-1]),
        horizon=('Thousands of housing units' if housing else 'Millions of vehicles')+', SAAR',
        level_unit=('Thousands of housing units' if housing else 'Millions of vehicles')+', SAAR',
        definition=('Census and HUD total new privately owned housing units started in the United States, seasonally adjusted annual rate, thousands of units. Starts occur when excavation begins for the foundation.' if housing else 'Federal Reserve G.17 total U.S. motor vehicle assemblies, including cars and trucks; millions of vehicles, seasonally adjusted annual rate. U.S. geography, not all of North America; a public alternative to Automotive News production.')+' Native physical quantities, not percentage growth. Source: https://fred.stlouisfed.org/series/'+code,
        _levels=values,_rates={**{h:missing for h in ('monthly','annualized','three','six','year')},'reported':values})
    return [housing_growth(result) if housing else result]
