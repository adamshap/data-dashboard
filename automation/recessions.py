"""Monthly NBER recession shading using FRED's peak-following-month convention."""
from io import BytesIO
from io import StringIO
from datetime import datetime
from zoneinfo import ZoneInfo
import re
import pandas as pd
URL='https://fred.stlouisfed.org/graph/fredgraph.csv?id=USREC'
NBER='https://www.nber.org/research/data/us-business-cycle-expansions-and-contractions'

def from_nber(raw,now=None):
    tables=pd.read_html(StringIO(raw.decode('utf-8')))
    if not tables or len(tables[0].columns)<2:raise ValueError('NBER cycle table missing')
    pairs=[];open_peak=None
    for _,row in tables[0].iterrows():
        dates=[re.search(r'([A-Za-z]+\s+\d{4})\s*\(\d{4}Q[1-4]\)',str(row.iloc[i])) for i in (0,1)]
        if dates[0] and dates[1]:
            peak,trough=[pd.Period(datetime.strptime(match[1],'%B %Y'),freq='M') for match in dates]
            if peak>=trough:raise ValueError('Invalid NBER turning points')
            pairs.append((peak,trough))
        elif dates[0]:open_peak=pd.Period(datetime.strptime(dates[0][1],'%B %Y'),freq='M')
    if len(pairs)<30 or any(right[0]<=left[1] for left,right in zip(pairs,pairs[1:])):
        raise ValueError('NBER history incomplete or unordered')
    now=now or datetime.now(ZoneInfo('America/New_York'))
    through=pd.Period(now.strftime('%Y-%m'),freq='M')-1
    if pairs[-1][1]>through:raise ValueError('Future NBER trough')
    periods=[dict(start=str(peak+1),end=str(trough+1)) for peak,trough in pairs]
    if open_peak is not None:
        if open_peak<=pairs[-1][1] or open_peak>through:raise ValueError('Invalid NBER open expansion peak')
        periods.append(dict(start=str(open_peak+1),end=str(through+1)))
    return dict(source='NBER Business Cycle Dating Committee',url=NBER,**{
        'from':'1854-12','through':str(through),
        'periods':periods})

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
