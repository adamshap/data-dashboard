"""Published Beige Book supply-chain indexes; preserve non-release months."""
from datetime import datetime, timezone
from io import BytesIO
import numpy as np
import pandas as pd

BEIGE_PAGE='https://www.federalreserve.gov/econres/notes/feds-notes/measurement-and-effects-of-supply-chain-bottlenecks-using-natural-language-processing-20230206.html'
BEIGE_URL='https://www.federalreserve.gov/econres/notes/feds-notes/SCB_Sentiment_Figure_2.csv'
BEIGE_SOURCE='Federal Reserve Board · Beige Book supply chains'
BEIGE_SPECS=[
    ('bbscdi','Beige Book Supply Chain Disruption Index','BBSCDI',
     'Kliesen and Werner (2022): frequency of supply-chain-related words and phrases in the Beige Book.'),
    ('scb_sentiment','Supply Chain Bottleneck Sentiment Index','SCB_Sentiment',
     'Soto (2023): negative minus positive supply-chain bottleneck sentences, divided by all bottleneck sentences. Higher values indicate greater disruption.')]

def parse_beige(raw):
    frame=pd.read_csv(BytesIO(raw))
    if list(frame.columns)!=['MonthEnd','SCB_Sentiment','BBSCDI']:raise ValueError('Beige Book CSV schema changed')
    dates=pd.DatetimeIndex(pd.to_datetime(frame.MonthEnd,errors='raise'))
    if not dates.is_month_end.all() or dates.has_duplicates or not dates.is_monotonic_increasing:raise ValueError('Invalid Beige Book dates')
    months=dates.to_period('M')
    if months.empty or months[-1]>pd.Period(datetime.now(timezone.utc).strftime('%Y-%m'),freq='M'):raise ValueError('Empty/future Beige Book data')
    numeric=frame[['SCB_Sentiment','BBSCDI']].apply(pd.to_numeric,errors='raise')
    if not np.isfinite(numeric).all().all():raise ValueError('Missing/nonfinite Beige Book observation')
    if not numeric.SCB_Sentiment.between(-1,1).all() or (numeric.BBSCDI<0).any() or (numeric.BBSCDI%1!=0).any():raise ValueError('Invalid Beige Book index values')
    result=[]
    for key,name,col,definition in BEIGE_SPECS:
        values=pd.Series(numeric[col].to_numpy(),index=months,dtype=float).reindex(pd.period_range(months[0],months[-1],freq='M'))
        missing=pd.Series(np.nan,index=values.index)
        result.append(dict(id=key,name=name,provider_name=name,source=BEIGE_SOURCE,family='Conditions',measure_type='index',unit='index',
            code=col,through=str(months[-1]),frequency='Beige Book',observation_schedule='beige_book',
            horizon='Published index · Beige Book releases',
            definition=definition+' Published index levels; eight releases per year. Months without releases remain missing. Data distributed by the Federal Reserve Board. Source: '+BEIGE_PAGE,
            _levels=values,_rates={**{h:missing for h in ('monthly','annualized','three','six','year')},'reported':values}))
    return result
