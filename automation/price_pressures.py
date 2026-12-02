"""St. Louis Fed published probability; never transform it into price growth."""
from io import BytesIO
from datetime import datetime, timezone
import numpy as np
import pandas as pd

URL='https://fred.stlouisfed.org/graph/fredgraph.csv?id=STLPPM'
PAGE='https://fred.stlouisfed.org/series/STLPPM'
def parse(raw):
    frame=pd.read_csv(BytesIO(raw),na_values=['.'])
    if list(frame.columns)!=['observation_date','STLPPM']:raise ValueError('Price Pressures Measure schema changed')
    dates=pd.DatetimeIndex(pd.to_datetime(frame.observation_date,errors='raise')).to_period('M')
    values=pd.Series(pd.to_numeric(frame.STLPPM,errors='raise').to_numpy(),index=dates)
    if not dates.equals(pd.period_range(dates[0],dates[-1],freq='M')) or not values.between(0,1).all():raise ValueError('Invalid pressure probabilities')
    if dates[-1]>pd.Period(datetime.now(timezone.utc).strftime('%Y-%m'),freq='M'):raise ValueError('Future pressure probability')
    missing=pd.Series(np.nan,index=dates)
    return [dict(id='stl_price_pressures',name='Price Pressures Measure',source='St. Louis Fed · Price pressures',code='STLPPM',family='PCE',
        through=str(dates[-1]),frequency='Monthly',measure_type='probability',unit='percent',seasonal_adjustment='NSA',horizon='Probability (%)',
        definition='Federal Reserve Bank of St. Louis Price Pressures Measure: probability that expected PCE inflation (12-month changes) over the next 12 months exceeds 2.5%. Published probability converted from 0–1 to percent, not an inflation rate. Not seasonally adjusted. Source: '+PAGE,
        _rates={**{h:missing for h in ('monthly','annualized','three','six','year')},'reported':values*100})]
