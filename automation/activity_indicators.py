"""Quarterly capacity and productivity measures; no monthly interpolation."""
from io import BytesIO
import re
import numpy as np
import pandas as pd

PRODUCTIVITY_URL='https://fred.stlouisfed.org/graph/fredgraph.csv?id=OPHNFB,OPHPBS,OPHMFG'
GAP_URL='https://fred.stlouisfed.org/graph/fredgraph.csv?id=GDPC1,GDPPOT'
TFP_URL='https://www.frbsf.org/wp-content/uploads/quarterly_tfp.xlsx'
TFP_PAGE='https://www.frbsf.org/research-and-insights/data-and-indicators/total-factor-productivity-tfp/'
PRODUCTIVITY_SPECS=[('productivity_nonfarm','Nonfarm Business Sector: Labor Productivity (Output per Hour) for All Workers','OPHNFB'),('productivity_business','Business Sector: Labor Productivity (Output per Hour) for All Workers','OPHPBS'),('productivity_manufacturing','Manufacturing Sector: Labor Productivity (Output per Hour) for All Workers','OPHMFG')]
IDS={s[0] for s in PRODUCTIVITY_SPECS}|{'output_gap','tfp','tfp_util'}

def quarterly_csv(raw,columns):
    f=pd.read_csv(BytesIO(raw),parse_dates=[0]).set_index('observation_date').apply(pd.to_numeric,errors='raise')
    if set(f.columns)!=set(columns):raise ValueError('Quarterly source schema changed')
    q=f.index.to_period('Q-DEC')
    if q.has_duplicates or not q.is_monotonic_increasing:raise ValueError('Invalid quarterly dates')
    f.index=q.asfreq('M','end')
    return f

def parse_productivity(raw):
    from spending import activity
    f=quarterly_csv(raw,[s[2] for s in PRODUCTIVITY_SPECS]);result=[]
    for key,name,code in PRODUCTIVITY_SPECS:
        s=activity(key,name,'BLS · Labor productivity',f[code].dropna(),'Businesses',
            'BLS labor productivity: real output per hour worked, seasonally adjusted, obtained through FRED. Quarterly index levels; growth rates are compounded from the indexes. Monthly rates unavailable.',code,quarterly=True)
        s['level_unit']='Index, 2017=100, SA';result.append(s)
    return result

def parse_gap(raw):
    f=quarterly_csv(raw,['GDPC1','GDPPOT'])
    # CBO publishes future potential GDP. Stop at the last observed BEA GDP;
    # never show CBO projections as realized output gaps.
    last=f.GDPC1.last_valid_index();f=f.loc[:last].dropna()
    if f.empty or f.index[-1]!=last or (f<=0).any().any():raise ValueError('Invalid GDP / potential GDP')
    if not f.index.asfreq('Q-DEC').equals(pd.period_range(f.index[0].asfreq('Q-DEC'),f.index[-1].asfreq('Q-DEC'),freq='Q-DEC')):raise ValueError('Output-gap history has missing quarters')
    ratio=f.GDPC1/f.GDPPOT
    if not ratio.between(0.5,2).all():
        raise ValueError('Inconsistent actual and potential GDP units; expected billions of chained 2017 dollars')
    values=100*(ratio-1);missing=pd.Series(np.nan,index=f.index)
    return [dict(id='output_gap',name='Output gap (CBO potential GDP)',source='CBO / BEA · Output gap',family='Overview',code='100 × (GDPC1 / GDPPOT − 1)',
        through=str(last),source_period=f'{last.year} Q{last.quarter}',frequency='Quarterly',measure_type='gap',unit='percent',horizon='% of potential GDP',
        definition='Actual BEA real GDP minus CBO real potential GDP, divided by potential GDP, times 100. Positive means output is above potential. Both inputs are in billions of chained 2017 dollars at annual rates, from BEA and CBO or via FRED. Observed quarters only; no forecasts or monthly interpolation. This is a gap level, never a growth rate.',
        _rates={**{h:missing for h in ('monthly','annualized','three','six','year')},'reported':values},_levels=values)]

def parse_tfp(raw):
    from spending import activity
    f=pd.read_excel(BytesIO(raw),sheet_name='quarterly',header=1)
    if not {'date','dtfp','dtfp_util'}<=set(f.columns):raise ValueError('SF Fed TFP schema changed')
    f=f[f.date.astype(str).str.fullmatch(r'\d{4}:Q[1-4]')].copy()
    q=pd.PeriodIndex(f.date.str.replace(':','',regex=False),freq='Q-DEC')
    if not q.equals(pd.period_range(q[0],q[-1],freq='Q-DEC')):raise ValueError('TFP quarterly gaps')
    f.index=q.asfreq('M','end');result=[]
    for key,column,name in [('tfp','dtfp','Total Factor Productivity'),('tfp_util','dtfp_util','Utilization-adjusted Total Factor Productivity')]:
        g=pd.to_numeric(f[column],errors='raise').dropna()
        if g.index[-1]!=f.index[-1] or not np.isfinite(g).all():raise ValueError('Invalid latest TFP rate')
        # Provider convention is 400 * delta log, not an ordinary compounded
        # quarterly percent change. Preserve its rates exactly at every horizon.
        levels=np.exp((g/400).cumsum())*100
        s=activity(key,name,'SF Fed · Total factor productivity',levels,'Businesses',
            'John Fernald’s quarterly U.S. business-sector TFP, Federal Reserve Bank of San Francisco. '+('Adjusted for variable labor effort and capital utilization. ' if key=='tfp_util' else 'Unadjusted for variable factor utilization. ')+
            'Provider convention: annualized log growth (400 × quarterly log change). Two-quarter annualized growth is the mean of two quarterly rates; year-over-year log growth is the mean of four. No monthly interpolation. Source: Fernald (2014), FRBSF Working Paper 2012-19.',column,quarterly=True)
        missing=pd.Series(np.nan,index=g.index)
        s['_rates']={'monthly':missing,'annualized':missing,'three':g,'six':g.rolling(2,min_periods=2).mean(),'year':g.rolling(4,min_periods=4).mean()}
        s['level_unit']='Reconstructed index from provider log changes (arbitrary base)'
        result.append(s)
    return result
