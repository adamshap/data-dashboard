"""Update the GDP nowcast after quarter-end until BEA's advance estimate."""
from io import BytesIO
import re
from zoneinfo import ZoneInfo

import pandas as pd
from sklearn.linear_model import Ridge

from gdp_survey import survey_history
from release_calendar import calendar_events, calendar_event_time


EASTERN = ZoneInfo('America/New_York')
GDPNOW_URL = ('https://www.atlantafed.org/-/media/Project/Atlanta/FRBA/Documents/'
              'research-and-data/data/gdpnow/GDPTrackingModelDataAndForecasts.xlsx')
GDPNOW_SOURCE = 'https://www.atlantafed.org/research-and-data/data/gdpnow'
# Selected on the pre-2019 development sample at the 14-, 7-, and 1-day leads.
RIDGE_PENALTY = .05


def advance_release(calendar, target):
    for summary, fields in calendar_events(calendar):
        match = re.search(r'^(?:Gross Domestic Product|GDP) \(Advance Estimate\).*?,\s*'
                          r'([1-4])(?:st|nd|rd|th) Quarter(?: and Year)?\s+(\d{4})\b',summary)
        if match and pd.Period(year=int(match[2]),quarter=int(match[1]),freq='Q')==target:
            return calendar_event_time(fields).astimezone(EASTERN)
    raise ValueError(f'No BEA advance GDP release is scheduled for {target}')


def atlanta_forecasts(raw, target):
    with pd.ExcelFile(BytesIO(raw),engine='calamine') as book:
        archive=book.parse('TrackingArchives',usecols=['Forecast Date','Quarter being forecasted',
                           'GDP Nowcast','Publication Date of Advance Estimate']).dropna()
        archive.columns=['date','target','gdpnow','release']
        archive.target=pd.to_datetime(archive.target).dt.to_period('Q')
        archive.date=pd.to_datetime(archive.date).dt.normalize()
        archive.release=pd.to_datetime(archive.release).dt.normalize()
        archive=archive[archive.date<archive.release]
        current=book.parse('TrackingHistory',header=None,nrows=2)
        titled=re.search(r'\b(\d{4})q([1-4])\b',str(current.iat[1,0]),re.I)
        if titled and pd.Period(titled[0].upper(),freq='Q')==target:
            evolution=book.parse('CurrentQtrEvolution',header=None)
            panels=[evolution.iloc[1:,[start,start+2]].set_axis(['date','gdpnow'],axis=1)
                    for start in (0,3)]
            live=pd.concat(panels,ignore_index=True)
            live['date']=pd.to_datetime(live.date,errors='coerce')
            live['gdpnow']=pd.to_numeric(live.gdpnow,errors='coerce')
            archive=pd.concat([archive,live.dropna().assign(target=target)],ignore_index=True)
    return archive.sort_values('date')


def late_nowcast(raw, atlanta_raw, release, now, target, labels, excluded_year):
    """Fit on Atlanta vintages at the same lead, gated by their BEA release dates."""
    forecasts=atlanta_forecasts(atlanta_raw,target)
    when=pd.Timestamp(now.date())
    published=forecasts[(forecasts.target==target)&(forecasts.date<=when)]
    surveys=survey_history(raw,(0,)).set_index('target')
    if published.empty or target not in surveys.index or surveys.at[target,'released']>now.date():
        raise ValueError(f'The late GDP nowcast needs published consensus and GDPNow for {target}')
    lead=max(1,(release.date()-now.date()).days)
    latest=published.iloc[-1]
    training=[]
    for quarter, rows in forecasts[forecasts.release<when].groupby('target'):
        if quarter.year==excluded_year or quarter>=target or quarter not in labels.index or quarter not in surveys.index:
            continue
        cutoff=rows.release.iloc[-1]-pd.Timedelta(days=lead)
        available=rows[rows.date<=cutoff]
        if available.empty or surveys.at[quarter,'released']>cutoff.date():
            continue
        consensus=surveys.at[quarter,'consensus']
        gdpnow=available.gdpnow.iloc[-1]
        training.append((consensus-gdpnow,labels.at[quarter]-gdpnow))
    train=pd.DataFrame(training,columns=['gap','gdpnow_error'])
    variance=train.gap.var(ddof=0)
    if len(train)<8 or variance==0:
        raise ValueError('Insufficient real-time GDPNow training vintages')
    # Preserve GDPNow when the two forecasts agree.
    ridge=Ridge(alpha=RIDGE_PENALTY*len(train)*variance,fit_intercept=False)
    ridge.fit(train[['gap']],train.gdpnow_error)
    consensus=float(surveys.at[target,'consensus'])
    adjustment=float(ridge.predict(pd.DataFrame({'gap':[consensus-latest.gdpnow]}))[0])
    value=float(latest.gdpnow)+adjustment
    return dict(target_period=str(target),consensus=consensus,
                consensus_release=surveys.at[target,'released'].isoformat(),
                predicted_surprise=value-consensus,value=value,
                forecast_phase='before_advance_release',input_vintage=latest.date.date().isoformat(),
                input_source=GDPNOW_SOURCE,advance_release=release.isoformat())
