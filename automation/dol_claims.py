"""Weekly DOL releases, preserving native reference weeks and monthly means."""
from datetime import datetime, timedelta
from io import BytesIO
import json
from pathlib import Path
import re
from urllib.error import HTTPError, URLError
from zoneinfo import ZoneInfo

import pandas as pd
from pypdf import PdfReader

ROOT=Path(__file__).resolve().parents[1]
STATE=ROOT/'automation/dol-claims-weekly.json'
BASE='https://oui.doleta.gov/press/'
MONTH=r'(?:January|February|March|April|May|June|July|August|September|October|November|December)'


def parse_text(pages):
    stamp=re.search(r'Thursday,\s*('+MONTH+r'\s+\d{1,2},\s+\d{4})',pages[0])
    if not stamp:stamp=re.search(r'(?:Monday|Tuesday|Wednesday|Friday),\s*('+MONTH+r'\s+\d{1,2},\s+\d{4})',pages[0])
    if not stamp:raise ValueError('DOL claims publication date missing')
    published=datetime.strptime(stamp[1],'%B %d, %Y').date()
    page=next((page for page in pages if 'UNEMPLOYMENT INSURANCE DATA FOR REGULAR STATE PROGRAMS' in page),None)
    if page is None:raise ValueError('DOL regular-state claims table missing')
    sections=page.split('WEEK ENDING')[1:3]
    result={}
    for code,label,section in zip(('ICSA','CCSA'),('Initial Claims','Insured Unemployment'),sections):
        header=section.splitlines()[0]
        dates=re.findall(MONTH+r'\s+\d{1,2}',header)
        if len(dates)!=3:raise ValueError('DOL claims week header changed')
        row=re.search(re.escape(label)+r' \(SA\)\s+([^\n]+)',section)
        if not row:raise ValueError('Seasonally adjusted claims row missing')
        cells=row[1].split()
        if len(cells)!=5:raise ValueError('DOL claims table columns changed')
        points={}
        for date,cell in zip(dates,[cells[0],cells[1],cells[3]]):
            reference=datetime.strptime(date+f' {published.year}','%B %d %Y').date()
            if reference>published:reference=reference.replace(year=reference.year-1)
            value=float(cell.replace(',',''))
            if reference.weekday()!=5 or reference>=published or value<=0:raise ValueError('Invalid DOL claims observation')
            points[reference.isoformat()]=value
        if len(points)!=3:raise ValueError('Duplicate DOL claims reference weeks')
        result[code]=points
    if len(result)!=2:raise ValueError('Incomplete claims release')
    return published,result


def refresh(previous,get,state_path=STATE,now=None):
    now=now or datetime.now(ZoneInfo('America/New_York'))
    thursday=now.date()-timedelta(days=(now.weekday()-3)%7)
    if thursday==now.date() and now.hour*60+now.minute<510:thursday-=timedelta(days=7)
    state=json.loads(state_path.read_bytes()) if state_path.exists() else {'ICSA':{},'CCSA':{}}
    newest=None
    cached=False
    # Initial bootstrap needs enough weekly observations for complete month means.
    for week in reversed(range(1 if state.get('published') else 6)):
        expected=thursday-timedelta(days=7*week)
        for offset in (0,1,2):
            stamp=expected-timedelta(days=offset)
            url=BASE+f'{stamp.year}/{stamp:%m%d%y}.pdf'
            try:raw=get(url)
            except (URLError, TimeoutError, ConnectionError) as error:
                if isinstance(error, HTTPError):
                    if error.code == 404:
                        error.close()
                        continue
                    if error.code not in (429, 500, 502, 503, 504):
                        raise
                # Rechecks may reuse this exact release after network retries.
                # A prior release (even from the same month) cannot fill a new week.
                if (state.get('published') != stamp.isoformat() or
                    any(max(state.get(code, {}), default='') != (expected-timedelta(days=lag)).isoformat()
                        for code, lag in (('ICSA', 5), ('CCSA', 12)))):
                    raise
                if isinstance(error, HTTPError):
                    error.close()
                cached=True
                newest=(stamp,url)
                print(f'DOL unavailable; using verified claims release for {stamp}.', flush=True)
                break
            pages=[p.extract_text(extraction_mode='layout') for p in PdfReader(BytesIO(raw)).pages[:5]]
            published,points=parse_text(pages)
            if published!=stamp or published>now.date():raise ValueError('DOL publication/vintage mismatch')
            for code,values in points.items():state[code].update(values)
            newest=(published,url)
            break
        else:raise ValueError('DOL claims release unavailable for week of '+str(expected))
    output={};metadata={};existing={s['id']:s for s in previous['series']}
    for code in ('ICSA','CCSA'):
        weekly=pd.Series(state[code],dtype=float).sort_index()
        weekly.index=pd.DatetimeIndex(weekly.index)
        months=weekly.groupby(weekly.index.to_period('M'))
        accepted={}
        for month,values in months:
            expected=pd.date_range(month.start_time,min(month.end_time,weekly.index[-1]),freq='W-SAT')
            if values.index.equals(expected):accepted[month]=values.mean()
        if not accepted or max(accepted)!=weekly.index[-1].to_period('M'):
            raise ValueError('Incomplete latest monthly claims calculation')
        old=existing[code.lower()]
        # Labor snapshot stores claims in thousands; releases report persons.
        history=pd.Series(old['levels'],index=pd.PeriodIndex(previous['dates'],freq='M'),dtype=float)*1000
        values=pd.Series(accepted,dtype=float).combine_first(history).dropna().sort_index()
        if values.index[-1]<pd.Period(old['through'],freq='M'):raise ValueError('Claims source regressed')
        output[code.lower()]=values
        metadata[code.lower()]=dict(date=newest[0].isoformat(),url=newest[1],kind='Released',period=str(values.index[-1]))
    state['published']=newest[0].isoformat()
    if not cached:
        state_path.write_text(json.dumps(state,sort_keys=True)+'\n',encoding='utf-8')
    return output,metadata
