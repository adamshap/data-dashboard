"""Reported survey expectations and market inflation compensation."""
from io import BytesIO
import re
from urllib.parse import urljoin
import pandas as pd
from openpyxl import load_workbook
from datetime import datetime
from zoneinfo import ZoneInfo
from michigan_release import with_latest_release

NY_URL='https://www.newyorkfed.org/medialibrary/interactives/sce/sce/downloads/data/frbny-sce-data.xlsx'
MICH_URL='https://www.sca.isr.umich.edu/files/tbmpx1px5.csv'
MARKET_URL='https://fred.stlouisfed.org/graph/fredgraph.csv?id=T5YIE,T10YIE,T5YIFR'
TREASURY_PAGE='https://home.treasury.gov/data/treasury-coupon-issues-and-corporate-bond-yield-curves/treasury-coupon-issues'
TREASURY_SOURCE='U.S. Treasury · Breakeven inflation curve'
EXPECTATION_IDS=('exp_ny_1','exp_ny_3','exp_ny_5','exp_mich_1','exp_mich_5_10','exp_market_1','exp_market_5','exp_market_10','exp_market_5_5','exp_spf_cpi_1','exp_spf_cpi_10','exp_spf_pce_10','exp_bie','exp_spf_pce_next','exp_spf_core_pce_next','exp_cleveland_1','exp_cleveland_5','exp_cleveland_10')

def expectation(key,name,source,horizon,values,definition,as_of=None):
    valid=values.dropna()
    if valid.empty or not -10 < valid.iloc[-1] < 50: raise ValueError('Invalid expectation: '+name)
    if values.index.has_duplicates or not values.index.is_monotonic_increasing: raise ValueError('Invalid expectation dates')
    missing=pd.Series(float('nan'),index=values.index)
    return dict(id=key,name=name,source=source,horizon=horizon,definition=definition,
        measure_type='expectation',family='Expectations',code='',through=str(valid.index[-1]),
        source_as_of=as_of or str(valid.index[-1]),
        _rates={**{h:missing for h in ('monthly','annualized','three','six','year')},'reported':values})

def parse_ny(raw):
    f=pd.read_excel(BytesIO(raw),sheet_name='Inflation expectations',header=None)
    header=f.iloc[3]
    expected={1:'Median one-year ahead expected inflation rate',2:'Median three-year ahead expected inflation rate',10:'Median five-year ahead expected inflation rate'}
    if any(header[i]!=name for i,name in expected.items()):raise ValueError('NY Fed expectations schema changed')
    rows=f.iloc[4:].copy();months=rows[0].astype(str).str.replace(r'\.0$','',regex=True)
    if not months.str.fullmatch(r'\d{6}').all():raise ValueError('Invalid NY Fed survey dates')
    dates=pd.PeriodIndex(months.str.slice(0,4)+'-'+months.str.slice(4,6),freq='M')
    if not dates.equals(pd.period_range(dates[0],dates[-1],freq='M')):raise ValueError('NY Fed survey dates have gaps')
    result=[]
    for n,column in [(1,1),(3,2),(5,10)]:
        values=pd.Series(pd.to_numeric(rows[column],errors='coerce').values,index=dates)
        if values.iloc[-1:].isna().any():raise ValueError('Missing latest NY Fed expectation')
        result.append(expectation('exp_ny_'+str(n),'NY Fed · '+str(n)+'-year ahead','Survey of Consumer Expectations, New York Fed',
            'Next 12 months' if n==1 else '1-year inflation, '+str(n)+' years ahead',values,
            'Survey of Consumer Expectations, Federal Reserve Bank of New York: median expected inflation rate over a one-year period '+('starting now.' if n==1 else 'starting '+str(n-1)+' years from now.')+' This is a reported annual expectation, not an observed inflation change or an average over '+str(n)+' years.'))
    return result

def parse_michigan(raw, release=None):
    f=pd.read_csv(BytesIO(raw.replace(b'\r\r\n',b'\n')))
    if list(f.columns)!=['Month','YYYY','PX_MD','PX5_MD']:raise ValueError('Michigan expectations schema changed')
    dates=pd.to_datetime(f.Month.astype(str)+' '+f.YYYY.astype(str),format='%B %Y').dt.to_period('M')
    if not pd.PeriodIndex(dates).equals(pd.period_range(dates.iloc[0],dates.iloc[-1],freq='M')):raise ValueError('Michigan survey dates have gaps')
    result=[]
    for key,name,column,horizon in [('exp_mich_1','Michigan · 1-year ahead','PX_MD','Next 12 months'),('exp_mich_5_10','Michigan · 5–10 years','PX5_MD','Annual inflation over next 5–10 years')]:
        values=pd.Series(pd.to_numeric(f[column],errors='coerce').values,index=pd.PeriodIndex(dates))
        values,metadata=with_latest_release(values,key,release)
        if pd.isna(values.iloc[-1]):raise ValueError('Missing latest Michigan expectation')
        result.append(expectation(key,name,'Michigan Surveys of Consumers',horizon,values,
            'University of Michigan Surveys of Consumers: median expected price change, '+horizon.lower()+'. Reported annual percent; not seasonally adjusted. Historical gaps are preserved. Source: Surveys of Consumers, University of Michigan.'))
        result[-1].update(metadata)
    return result

def fetch_treasury_breakeven(fetch):
    page=fetch(TREASURY_PAGE).decode('utf-8')
    paths=set(re.findall(r'/system/files/226/tbi_\d{2}_\d{2}\.xlsx?(?!\w)',page))
    if not paths:raise ValueError('Treasury monthly-average breakeven workbook links are missing')
    urls=sorted(urljoin(TREASURY_PAGE,path) for path in paths)
    return parse_treasury_breakeven([(url,fetch(url)) for url in urls])


def parse_treasury_breakeven(books):
    months='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split()
    series=[]
    latest=None
    for url,raw in books:
        frame=pd.read_excel(BytesIO(raw),header=None)
        if 'Treasury Breakeven Inflation (TBI)' not in str(frame.iat[0,0]) or frame.iat[1,0]!='Monthly Average Rates, Percent':
            raise ValueError('Treasury monthly-average workbook layout changed')
        row=frame.loc[pd.to_numeric(frame[0],errors='coerce')==1]
        labels=frame.iloc[4,2:]
        years=frame.iloc[3,2:].ffill()
        if len(row)!=1 or labels.isna().any() or not set(labels).issubset(months) or years.isna().any():
            raise ValueError('Treasury breakeven dates or one-year row are missing')
        dates=pd.PeriodIndex([f'{int(year)}-{months.index(label)+1:02d}' for year,label in zip(years,labels)],freq='M')
        values=pd.Series(pd.to_numeric(row.iloc[0,2:],errors='coerce').to_numpy(),index=dates,dtype=float).dropna()
        if values.empty:raise ValueError('Treasury one-year workbook has no observations')
        series.append(values)
        if latest is None or values.index[-1]>latest[0]:
            latest=(values.index[-1],url,raw)
    values=pd.concat(series).sort_index()
    if not values.index.equals(pd.period_range('2003-01',values.index[-1],freq='M')):
        raise ValueError('Treasury one-year breakevens contain gaps or overlapping months')
    item=expectation('exp_market_1','Treasury breakeven · 1 year',TREASURY_SOURCE,
        'Average inflation over next 1 year',values,
        'One-year spot rate from the U.S. Treasury Breakeven Inflation curve. Monthly average, percent. Includes inflation risk and liquidity premiums.')
    item.update(code='TBI 1-year spot',aggregation='Treasury monthly average',frequency='Monthly',source_url=latest[1])
    if latest[1].endswith('.xlsx'):
        workbook=load_workbook(BytesIO(latest[2]),read_only=True)
        modified=workbook.properties.modified
        workbook.close()
        if modified and modified.date()>latest[0].end_time.date():
            item['source_release_date']=modified.date().isoformat()
    return [item]


def parse_market(raw):
    f=pd.read_csv(BytesIO(raw),parse_dates=[0]).set_index('observation_date').apply(pd.to_numeric,errors='coerce')
    if set(f.columns)!={'T5YIE','T10YIE','T5YIFR'} or f.index.has_duplicates or not f.index.is_monotonic_increasing:raise ValueError('Market expectations schema or dates changed')
    monthly=f.groupby(f.index.to_period('M')).mean()
    result=[]
    for key,name,code,horizon in [('exp_market_5','Treasury breakeven · 5 years','T5YIE','Average inflation over next 5 years'),('exp_market_10','Treasury breakeven · 10 years','T10YIE','Average inflation over next 10 years'),('exp_market_5_5','Treasury forward · 5y5y','T5YIFR','5-year average, starting 5 years ahead')]:
        as_of=f[code].last_valid_index()
        s=expectation(key,name,'St. Louis Fed / FRED',horizon,monthly[code],
            'Treasury market-based inflation compensation, '+horizon.lower()+'. Includes inflation risk and liquidity premiums; not a pure survey expectation. Daily FRED quotes are averaged within each month; the latest month may be partial. Rates are quoted annual percentages, not price indexes.',as_of.date().isoformat())
        s.update(code=code,aggregation='Monthly mean of daily quotes')
        result.append(s)
    return result


def treasury_market(previous,year=None,get=None,download=None):
    """Same-day nominal/TIPS spreads from Treasury; retain earlier verified months."""
    from financial_fiscal import yield_file
    if get is None:get=(lambda kind,year:yield_file(kind,year,download=download)) if download else yield_file
    year=year or datetime.now(ZoneInfo('America/New_York')).year
    nominal={};real={}
    for at in (year-1,year):
        nominal.update(get('daily_treasury_yield_curve',at))
        real.update(get('daily_treasury_real_yield_curve',at))
    rows=[]
    for date in sorted(nominal.keys() & real.keys()):
        if any(nominal[date].get(term) is None or real[date].get(term) is None for term in ('5 yr','10 yr')):continue
        five=round(nominal[date]['5 yr']-real[date]['5 yr'],2)
        ten=round(nominal[date]['10 yr']-real[date]['10 yr'],2)
        forward=100*((1+ten/100)**2/(1+five/100)-1)
        rows.append((date,five,ten,round(forward,2)))
    if not rows:raise ValueError('Treasury nominal and TIPS calendars do not overlap')
    frame=pd.DataFrame(rows,columns=['observation_date','T5YIE','T10YIE','T5YIFR'])
    result=parse_market(frame.to_csv(index=False).encode())
    old={s['id']:s for s in previous['series']}
    for item in result:
        recent=item['_rates']['reported'];prior=old.get(item['id'])
        if prior is None:raise ValueError('Verified breakeven history required')
        history=pd.Series(prior['rates']['reported'],index=pd.PeriodIndex(previous['dates'],freq='M'),dtype=float)
        overlap=pd.concat([history.rename('old'),recent.rename('new')],axis=1).dropna().tail(12)
        if overlap.empty or ((overlap['old']-overlap['new']).abs()>.04).any():
            raise ValueError('Treasury/FRED breakeven alignment changed: '+item['id'])
        if recent.last_valid_index()<pd.Period(prior['through'],freq='M'):raise ValueError('Treasury breakeven source regressed')
        values=recent.combine_first(history).dropna().sort_index()
        item['source']='U.S. Treasury · Nominal/TIPS spreads'
        item['source_url']='https://home.treasury.gov/resource-center-data-chart-center/interest-rates'
        # Treasury posts each trading day's rates that same day.
        item['source_release_date']=item['source_as_of']
        item['definition']=('Market inflation compensation calculated from same-day Treasury nominal par yields less TIPS par yields. '
            'The 5y5y forward compounds the 5- and 10-year spreads. Monthly means of available trading days; the current month can be partial. '
            'Earlier verified FRED history is retained. Includes risk and liquidity premiums; not a pure survey expectation.')
        item['_rates']['reported']=values
    return result
