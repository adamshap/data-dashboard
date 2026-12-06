"""Survey GDP forecasts matched to their public release dates."""
from datetime import date, datetime
from io import BytesIO
import re

import pandas as pd

BASE = 'https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/'
CONSENSUS = BASE + 'survey-of-professional-forecasters/'
SURVEY_URLS = {'spf-growth.xlsx': CONSENSUS+'historical-data/medianGrowth.xlsx',
               'spf-release-dates.txt': CONSENSUS+'spf-release-dates.txt'}


def survey_history(raw, horizons=(1,2)):
    releases = {}
    year = None
    for line in raw['spf-release-dates.txt'].decode('utf-8-sig').splitlines():
        match = re.match(r'^\s*(?:(\d{4})\s+)?Q([1-4])\s+\d+/\d+/\d+\**\s+(\d+/\d+/\d+)',line)
        if match:
            year = int(match[1]) if match[1] else year
            quarter = pd.Period(year=year,quarter=int(match[2]),freq='Q')
            released = datetime.strptime(match[3],'%m/%d/%y').date()
            if quarter == pd.Period('1990Q2',freq='Q'):
                continue  # Retrospective reconstruction in the source.
            if quarter != pd.Period(released,freq='Q') or quarter in releases:
                raise ValueError(f'Invalid survey release date for {quarter}')
            releases[quarter] = released
    frame = pd.read_excel(BytesIO(raw['spf-growth.xlsx']),sheet_name='RGDP',engine='calamine')
    rows = []
    columns = ['YEAR','QUARTER',*[f'drgdp{ahead+2}' for ahead in horizons]]
    for yy,qq,*estimates in frame[columns].itertuples(index=False,name=None):
        survey = pd.Period(year=int(yy),quarter=int(qq),freq='Q')
        if survey not in releases:
            continue
        for ahead,estimate in zip(horizons,estimates):
            if pd.notna(estimate):
                rows.append(dict(target=survey+ahead, survey=survey, released=releases[survey],
                                 consensus=float(estimate),survey_horizon=ahead))
    return pd.DataFrame(rows).sort_values('released')


def nowcast_consensus(surveys, dates, as_of):
    """Use the latest survey covering each origin's target quarter."""
    by_target = dict(tuple(surveys.groupby('target')))
    amounts = []
    latest = None
    for origin in dates:
        when = min(origin.end_time.date(),date.fromisoformat(as_of))
        forecasts = by_target.get(origin.asfreq('Q-DEC'))
        available = forecasts[forecasts.released<=when] if forecasts is not None else None
        latest = available.iloc[-1] if available is not None and not available.empty else None
        amounts.append(latest.consensus if latest is not None else float('nan'))
    return amounts, latest
