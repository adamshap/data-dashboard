"""Weekly DOL releases, preserving native reference weeks and monthly means."""
from datetime import datetime, timedelta
from io import BytesIO
import json, os
from pathlib import Path
import re
from urllib.error import HTTPError
from zoneinfo import ZoneInfo

import pandas as pd
from pypdf import PdfReader
from pypdf.errors import PdfReadError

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


LAGS={'ICSA':5, 'CCSA':12}  # Relative to the normal Thursday publication date.
LATEST='https://www.dol.gov/ui/data.pdf'


def current_weeks(points,thursday):
    return all(max(points.get(code,{}),default='')==(thursday-timedelta(days=lag)).isoformat()
               for code,lag in LAGS.items())


def complete_months(points,thursday):
    for code,lag in LAGS.items():
        last=thursday-timedelta(days=lag)
        for day in pd.date_range(last.replace(day=1),last,freq='W-SAT'):
            if day.date().isoformat() not in points[code]:return False
    return True


def release_pdf(raw,thursday,today,stamp=None):
    pages=[p.extract_text(extraction_mode='layout') for p in PdfReader(BytesIO(raw)).pages[:5]]
    published,points=parse_text(pages)
    if ((stamp and published!=stamp) or not thursday-timedelta(days=2)<=published<=min(thursday,today)
            or not current_weeks(points,thursday)):
        raise ValueError('DOL publication or reference week mismatch')
    return published,points


def fred_weeks(get,thursday,today):
    # The keyed API serves the same DOL seasonally adjusted series, in people.
    # Verify two distinct ending Saturdays and a common update before merging.
    from fred_download import series_metadata
    start=thursday-timedelta(weeks=10)
    raw=get(f'https://fred.stlouisfed.org/graph/fredgraph.csv?id=ICSA,CCSA&cosd={start}')
    frame=pd.read_csv(BytesIO(raw),index_col='observation_date',parse_dates=True)
    if list(frame.columns)!=list(LAGS) or not frame.index.is_unique:
        raise ValueError('Unexpected FRED weekly claims columns or dates')
    points={};updates=set()
    for code,lag in LAGS.items():
        series=frame[code].dropna().sort_index()
        end=thursday-timedelta(days=lag)
        if (not series.index.equals(pd.date_range(start,end,freq='W-SAT')) or
                not all(0<v<100_000_000 and int(v)==v for v in series)):
            raise ValueError('Incomplete or stale FRED claims: '+code)
        meta=series_metadata(code)
        if meta['observation_end']!=end.isoformat() or meta['seasonal_adjustment_short']!='SA':
            raise ValueError('Unexpected FRED reference week or adjustment: '+code)
        updates.add(datetime.fromisoformat(meta['last_updated']).date())
        points[code]={d.date().isoformat():float(v) for d,v in series.items()}
    if len(updates)!=1 or not thursday-timedelta(days=2)<=min(updates)<=today:
        raise ValueError('FRED claims releases do not match')
    return updates.pop(),points


def load_release(get,expected,today,latest):
    for offset in (0,1,2):
        stamp=expected-timedelta(days=offset)
        url=BASE+f'{stamp.year}/{stamp:%m%d%y}.pdf'
        try:
            published,points=release_pdf(get(url),expected,today,stamp)
            return published,points,'archive'
        except HTTPError as exc:
            exc.close()
            if exc.code==404:continue
            if not latest:raise
            break
        except (OSError,ValueError,PdfReadError):
            if not latest:raise
            break
    if not latest:raise ValueError('DOL claims release unavailable for week of '+str(expected))
    try:
        published,points=release_pdf(get(LATEST),expected,today)
        return published,points,'latest'
    except (OSError,ValueError,PdfReadError) as exc:
        if isinstance(exc,HTTPError):exc.close()
        if not os.environ.get('FRED_API_KEY'):raise
        print('DOL PDFs unavailable or behind. Checking both claims series via FRED.',flush=True)
        published,points=fred_weeks(get,expected,today)
        return published,points,'fred'


def refresh(previous,get,state_path=STATE,now=None):
    now=now or datetime.now(ZoneInfo('America/New_York'))
    thursday=now.date()-timedelta(days=(now.weekday()-3)%7)
    if thursday==now.date() and now.hour*60+now.minute<510:thursday-=timedelta(days=7)
    state=json.loads(state_path.read_bytes()) if state_path.exists() else {'ICSA':{},'CCSA':{}}
    # A completed, dated report is still the current release until the next
    # publication. Never advance its date or use it to stand in for a new week.
    published=datetime.fromisoformat(state['published']).date() if state.get('published') else None
    source=state.get('source','archive')
    cached=(published and thursday-timedelta(days=2)<=published<=min(thursday,now.date())
            and current_weeks(state,thursday) and complete_months(state,thursday))
    if not cached:
        for week in reversed(range(1 if published else 6)):
            expected=thursday-timedelta(days=7*week)
            published,points,source=load_release(get,expected,now.date(),week==0)
            for code,values in points.items():state[code].update(values)
        # A PDF covers only three Saturdays. Recover any earlier missing
        # week in the current month before calculating the monthly mean.
        if not complete_months(state,thursday) and os.environ.get('FRED_API_KEY'):
            published,points=fred_weeks(get,thursday,now.date())
            for code,values in points.items():state[code].update(values)
            source='fred'
        if source=='archive':state.pop('source',None)
        else:state['source']=source
    url=LATEST if source=='latest' else BASE+f'{published.year}/{published:%m%d%y}.pdf'
    output={};metadata={};existing={s['id']:s for s in previous['series']}
    for code in ('ICSA','CCSA'):
        weekly=pd.Series(state[code],dtype=float).sort_index()
        weekly.index=pd.DatetimeIndex(weekly.index)
        if not all(0<v<100_000_000 and int(v)==v and d.weekday()==5 for d,v in weekly.items()):
            raise ValueError('Invalid stored weekly claims: '+code)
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
        metadata[code.lower()]=dict(date=published.isoformat(),period=str(values.index[-1]),
            url='https://fred.stlouisfed.org/series/'+code if source=='fred' else url,
            kind='Data updated' if source=='fred' else 'Released')
    state['published']=published.isoformat()
    if not cached:
        state_path.write_text(json.dumps(state,sort_keys=True)+'\n',encoding='utf-8')
    return output,metadata
