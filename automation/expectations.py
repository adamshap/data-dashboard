"""Reported survey expectations and market inflation compensation."""
from io import BytesIO
import pandas as pd

NY_URL='https://www.newyorkfed.org/medialibrary/interactives/sce/sce/downloads/data/frbny-sce-data.xlsx'
MICH_URL='https://www.sca.isr.umich.edu/files/tbmpx1px5.csv'
MARKET_URL='https://fred.stlouisfed.org/graph/fredgraph.csv?id=T5YIE,T10YIE,T5YIFR'
EXPECTATION_IDS=('exp_ny_1','exp_ny_3','exp_ny_5','exp_mich_1','exp_mich_5_10','exp_market_5','exp_market_10','exp_market_5_5','exp_spf_cpi_1','exp_spf_cpi_10','exp_spf_pce_10','exp_bie','exp_spf_pce_next','exp_spf_core_pce_next','exp_cleveland_1','exp_cleveland_5','exp_cleveland_10')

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

def parse_michigan(raw):
    f=pd.read_csv(BytesIO(raw.replace(b'\r\r\n',b'\n')))
    if list(f.columns)!=['Month','YYYY','PX_MD','PX5_MD']:raise ValueError('Michigan expectations schema changed')
    dates=pd.to_datetime(f.Month.astype(str)+' '+f.YYYY.astype(str),format='%B %Y').dt.to_period('M')
    if not pd.PeriodIndex(dates).equals(pd.period_range(dates.iloc[0],dates.iloc[-1],freq='M')):raise ValueError('Michigan survey dates have gaps')
    result=[]
    for key,name,column,horizon in [('exp_mich_1','Michigan · 1-year ahead','PX_MD','Next 12 months'),('exp_mich_5_10','Michigan · 5–10 years','PX5_MD','Annual inflation over next 5–10 years')]:
        values=pd.Series(pd.to_numeric(f[column],errors='coerce').values,index=pd.PeriodIndex(dates))
        if pd.isna(values.iloc[-1]):raise ValueError('Missing latest Michigan expectation')
        result.append(expectation(key,name,'Michigan Surveys of Consumers',horizon,values,
            'University of Michigan Surveys of Consumers: median expected price change, '+horizon.lower()+'. Reported annual percent; not seasonally adjusted. Historical gaps are preserved. Source: Surveys of Consumers, University of Michigan.'))
    return result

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
