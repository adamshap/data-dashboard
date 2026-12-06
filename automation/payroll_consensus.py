"""Model-only payroll survey forecasts; never dashboard observations or outcomes."""
from datetime import datetime
from zoneinfo import ZoneInfo
from urllib.parse import urlencode
import json, math, re, urllib.request
import numpy as np
import pandas as pd

FEED='https://nfs.faireconomy.media/ff_calendar_thisweek.json'
FEATURE='payroll_consensus:monthly_change:lag0'
METHOD='payroll-survey-consensus-v1'


def jobs_thousands(value):
    match=re.fullmatch(r'([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*([KM])',str(value).strip().replace(',',''),re.I)
    if not match:raise ValueError('Payroll consensus must have K or M job units')
    result=float(match[1])*(1000 if match[2].upper()=='M' else 1)
    if not math.isfinite(result) or abs(result)>30000:raise ValueError('Invalid payroll consensus')
    return result


def release_time(value):
    stamp=datetime.fromisoformat(value.replace('Z','+00:00'))
    if stamp.tzinfo is None:raise ValueError('Consensus release timestamp needs a timezone')
    return stamp


def feed_forecast(raw,target,now):
    rows=json.loads(raw);found=[]
    if not isinstance(rows,list):raise ValueError('Calendar feed must be an event list')
    for row in rows:
        if row.get('country')!='USD' or row.get('title','').strip()!='Non-Farm Employment Change':continue
        stamp=release_time(row['date'])
        # The feed has no reference-month field. Refuse ambiguous delayed releases
        # rather than assigning another month's survey to the requested target.
        if pd.Period(stamp.astimezone(ZoneInfo('America/New_York')).strftime('%Y-%m'),'M')!=pd.Period(target,'M')+1:continue
        if not 0<(stamp-now).total_seconds()<=14*86400:continue
        if not str(row.get('forecast','')).strip():continue
        found.append(dict(target_period=str(target),value=jobs_thousands(row['forecast']),
            release_at=stamp.isoformat(),source_url=FEED,source='Forex Factory calendar',
            provenance='captured_before_release',captured_at=now.isoformat()))
    if len(found)>1:raise ValueError('Multiple payroll forecasts for one target')
    return found[0] if found else None


def early_calendar_url(target):
    release_month = pd.Period(target, 'M') + 1
    bounds = {'from': release_month.start_time.strftime('%Y-%m-%dT00:00:00.000Z'),
              'to': (release_month + 1).start_time.strftime('%Y-%m-%dT00:00:00.000Z'),
              'countries': 'US'}
    return 'https://economic-calendar.tradingview.com/events?' + urlencode(bounds)


def early_forecast(raw, target, now, url):
    events = json.loads(raw)['result']
    if not isinstance(events, list):
        raise ValueError('Expected TradingView calendar events')
    month = pd.Period(target, 'M')
    matches = []
    for row in events:
        if row.get('country') != 'US' or row.get('ticker') != 'ECONOMICS:USNFP':
            continue
        if not row.get('referenceDate') or pd.Period(row['referenceDate'][:10], 'M') != month:
            continue
        stamp = release_time(row['date'])
        if stamp <= now or pd.Period(stamp.astimezone(ZoneInfo('America/New_York')).strftime('%Y-%m'), 'M') != month + 1:
            continue
        if row.get('actualRaw') is not None or row.get('actual') is not None or row.get('forecastRaw') is None:
            continue
        # TradingView supplies forecastRaw in individual jobs, including zero.
        value = row['forecastRaw']
        if type(value) not in (float, int) or not math.isfinite(value) or abs(value) > 30000000:
            raise ValueError('Invalid TradingView payroll forecast')
        matches.append(dict(target_period=str(month), value=value / 1000,
                            release_at=stamp.isoformat(), source_url=url, source='TradingView economic calendar',
                            provenance='captured_before_release', captured_at=now.isoformat()))
    if len(matches) > 1:
        raise ValueError('Multiple TradingView payroll forecasts for one target')
    return matches[0] if matches else None


def refresh(content,target,now,fetcher=None):
    content=json.loads(json.dumps(content));records=content['forecasts']
    if len({r['target_period'] for r in records})!=len(records):raise ValueError('Duplicate payroll consensus target')
    checked=content.get('checked_at')
    if checked and content.get('checked_target')==str(target) and 0<=(now-release_time(checked)).total_seconds()<3600:return content
    def get(url):
        headers={'User-Agent':'Mozilla/5.0'}
        if url.startswith('https://economic-calendar.tradingview.com/'):
            headers['Origin']='https://www.tradingview.com'
        request=urllib.request.Request(url,headers=headers)
        with urllib.request.urlopen(request,timeout=20) as response:return response.read()
    content.update(checked_at=now.isoformat(),checked_target=str(target))
    old=next((r for r in records if r['target_period']==str(target)),None)
    if old and old.get('captured_at') and release_time(old['captured_at']) > now:
        return content
    fetch=fetcher or get
    latest=None
    try:
        latest=feed_forecast(fetch(FEED),target,now)
    except Exception as error:
        print(f'Forex Factory payroll consensus unavailable: {error}',flush=True)
    # Once the release-week survey is captured, keep it during a feed outage.
    if latest is None and not (old and old.get('source_url')==FEED):
        url=early_calendar_url(target)
        try:
            latest=early_forecast(fetch(url),target,now,url)
        except Exception as error:
            print(f'TradingView payroll consensus unavailable: {error}',flush=True)
    if latest:
        # Identical reads do not change source fingerprints or publish timestamps.
        if old and all(old.get(k)==latest[k] for k in ('value','release_at','source_url')):return content
        if old:
            latest['first_captured_at']=old.get('first_captured_at',old.get('captured_at',now.isoformat()))
            records.remove(old)
        else:latest['first_captured_at']=now.isoformat()
        records.append(latest);records.sort(key=lambda r:r['target_period'])
    return content


def values(content,dates,periods,now):
    if content.get('units')!='thousands' or content.get('schema_version')!=1:raise ValueError('Unknown payroll consensus schema/units')
    lookup={r['target_period']:r for r in content['forecasts']};result=[]
    for i,(origin,target) in enumerate(zip(dates,periods)):
        row=lookup.get(str(target));value=np.nan
        if row:
            stamp=release_time(row['release_at']);month=pd.Period(stamp.astimezone(ZoneInfo('America/New_York')).strftime('%Y-%m'),'M')
            number=float(row['value'])
            if not math.isfinite(number) or abs(number)>30000:raise ValueError('Invalid stored payroll consensus')
            captured=row.get('captured_at')
            historical=row.get('provenance')=='historical_calendar_forecast'
            verified=historical or captured and release_time(captured)<stamp
            if verified and (i==len(dates)-1 or month==origin):
                # Live values must have been captured by now and refer to an
                # upcoming release. Never carry a released survey into a new month.
                if i!=len(dates)-1 or month==target+1 and captured and release_time(captured)<=now<stamp:value=number
        result.append(value)
    return np.array(result,dtype=float)
