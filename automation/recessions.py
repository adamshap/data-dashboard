"""Monthly NBER recession shading using FRED's peak-following-month convention."""
from io import BytesIO
import pandas as pd
URL='https://fred.stlouisfed.org/graph/fredgraph.csv?id=USREC'

def parse_recessions(raw):
    f=pd.read_csv(BytesIO(raw))
    if list(f.columns)!=['observation_date','USREC']:raise ValueError('USREC schema changed')
    dates=pd.PeriodIndex(f.observation_date,freq='M')
    values=pd.to_numeric(f.USREC,errors='raise')
    if not dates.equals(pd.period_range(dates[0],dates[-1],freq='M')) or not values.isin([0,1]).all():raise ValueError('Invalid recession observations')
    periods=[];start=None
    for date,value in zip(dates,values):
        if value==1 and start is None:start=str(date)
        if value==0 and start is not None:periods.append({'start':start,'end':str(date)});start=None
    if start is not None:periods.append({'start':start,'end':str(dates[-1]+1)})
    return {'from':str(dates[0]),'through':str(dates[-1]),'source':'NBER dates via FRED USREC','url':'https://fred.stlouisfed.org/series/USREC','periods':periods}
