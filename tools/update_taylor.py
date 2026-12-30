"""Refresh the public vintage for the Chart Genie Taylor rule calculator.

Only published observations go into the website. Forecast interpolation, scenario
choices and calendar alignment belong to the interactive calculator.
"""
import csv
import io
import json
import math
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta
from pathlib import Path
from functools import lru_cache
from zoneinfo import ZoneInfo

import requests

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'assets/taylor-data.json'
FRED = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id='
NYFED = 'https://markets.newyorkfed.org/api/rates/unsecured/effr/last/110.json'
TODAY = datetime.now(ZoneInfo('America/New_York')).date()


@lru_cache(maxsize=100)
def fetch(url):
    if not url.startswith('https://'):
        raise ValueError('Expected an HTTPS source')
    for attempt in range(3):
        try:
            response = requests.get(url, timeout=(8, 25), headers={'User-Agent': 'Mozilla/5.0 (compatible; EconHeatmap public series; +https://econheatmap.org/)'})
            response.raise_for_status()
            if not response.content:
                raise ValueError('No response body')
            return response.content
        except (requests.RequestException, ValueError):
            if attempt == 2:
                raise
            time.sleep(1 + 2 * attempt)


def _observation(value):
    if isinstance(value, bool) or value is None or '_' in str(value):
        raise ValueError('Invalid observation')
    number = float(value)
    if not math.isfinite(number):
        raise ValueError('Nonfinite observation')
    return number


def _store(rows, key, value):
    if key in rows and rows[key] != value:
        raise ValueError(f'Conflicting observations for {key}')
    rows[key] = value


def series(get, ids):
    stream = io.StringIO(get(FRED + ','.join(ids)).decode('utf-8-sig'))
    reader = csv.DictReader(stream)
    if reader.fieldnames != ['observation_date', *ids]:
        raise ValueError('Unexpected public series columns')
    result = {}
    for row in reader:
        when = date.fromisoformat(row['observation_date'])
        if when.year < TODAY.year - 3 or when > TODAY:
            continue
        if None in row or None in row.values():
            raise ValueError('Unexpected public series row width')
        if all(row[k] not in ('', '.') for k in ids):
            _store(result, when.isoformat(), [_observation(row[k]) for k in ids])
    return dict(sorted(result.items()))


def _monthly(data):
    months = {}
    for day, row in data.items():
        _store(months, day[:7], row[0] if len(row) == 1 else row)
    return dict(date=max(data), months=months)


def macro(get):
    return _monthly(series(get, ['UNRATE']))


def prices(get):
    return _monthly(series(get, ['PCEPI', 'PCEPILFE']))


def policy(get):
    # Target changes can take effect before the next business day's EFFR publication.
    events = {}
    previous = None
    data = series(get, ['DFEDTARL', 'DFEDTARU'])
    for k, (lo, hi) in data.items():
        if not (0 <= hi - lo <= 2):
            raise ValueError('Invalid funds target')
        mid = (lo + hi) / 2
        if mid != previous:
            events[k] = previous = mid
    if (TODAY - date.fromisoformat(max(data))).days > 10:
        raise ValueError('Stale target series')
    return dict(date=max(events), changes=events)


def effective(get):
    data = {}
    for row in json.loads(get(NYFED))['refRates']:
        day = date.fromisoformat(row['effectiveDate'])
        if day <= TODAY and row['type'] == 'EFFR':
            _store(data, day.isoformat(), _observation(row['percentRate']))
    if len(data) < 70 or (TODAY - date.fromisoformat(max(data))).days > 10:
        raise ValueError('Incomplete NY Fed EFFR')
    return dict(date=max(data), observations=dict(sorted(data.items())))


def valid(x, lo=-30, hi=50):
    return type(x) in (int, float) and math.isfinite(x) and lo <= x <= hi


def quarter(key):
    if not re.fullmatch(r'\d{4}-Q[1-4]',key):
        raise ValueError('Invalid quarter')
    return int(key[:4])*4 + int(key[-1])-1


def validate(key, record):
    def check(flag):
        if not flag:
            raise ValueError('Unexpected or incomplete ' + key + ' series')
    if key == 'meetings':
        # Date is the last published decision day, not a data vintage.
        days = record['decisions']
        check(days == sorted(set(days)) and len(days) >= 4 and days[-1] == record['date'])
        check(not set(days).intersection(record['strategy']))
        for day in days + record['strategy']:
            check(date.fromisoformat(day).year <= TODAY.year + 4)
        check(2026 <= record['completeThrough'] <= int(days[-1][:4]))
        return record
    as_of = date.fromisoformat(record['date'])
    check(date(2000,1,1) <= as_of <= TODAY + timedelta(days=100 if key == 'dsge' else 0))
    if key == 'sep':
        years = record['years']
        check(3 <= len(years) <= 5 and sorted(years) == [str(as_of.year+i) for i in range(len(years))])
        check(valid(record['longU'], 0, 40) and valid(record['longRate']) and valid(record['target'],0,10))
        for row in years.values():
            check(all(valid(row[c]) for c in ['core','headline','dot']) and valid(row['u'],0,40))
    elif key == 'dsge':
        values = record['quarters']
        dates = sorted(map(quarter,values))
        check(len(dates)>=8 and dates == list(range(min(dates),max(dates)+1)))
        check(as_of.day == 1 and as_of.month in (1, 4, 7, 10))
        check(dates[0] == as_of.year * 4 + (as_of.month - 1) // 3)
        for row in values.values():
            check(valid(row,-10,20))
    elif key in ('unemployment','prices'):
        rows = record['months']
        check(len(rows)>=21 and max(rows)==record['date'][:7])
        for k,r in rows.items():
            date.fromisoformat(k+'-01')
            if key=='prices':
                check(len(r)==2 and all(valid(v,1,1000) for v in r))
            else:
                check(valid(r,0,40))
    elif key in ('midpoint','effr'):
        rows = record['changes' if key=='midpoint' else 'observations']
        check(bool(rows) and max(rows)==record['date'])
        for k,v in rows.items():
            check(date.fromisoformat(k)<=TODAY and valid(v,-10,40))
    else:
        check(valid(record['value'],-10,20))
    return record


def refresh(path, sources, get=fetch):
    before = json.loads(path.read_bytes()) if path.exists() else {}
    updated = dict(before)
    failures = []
    with ThreadPoolExecutor(max_workers=6) as pool:
        work = {pool.submit(fn,get):key for key,fn in sources.items()}
        for task in as_completed(work):
            key = work[task]
            try:
                record = validate(key, task.result())
                if key in before:
                    prev = before[key]
                    if key == 'meetings':
                        if record['completeThrough'] < prev['completeThrough'] or record['date'][:4] < prev['date'][:4]:
                            raise ValueError('Shorter meeting calendar')
                    elif record['date'] < prev['date']:
                        raise ValueError('Older than saved vintage')
                    if key == 'sep' and max(record['years']) < max(prev['years'], default=''):
                        raise ValueError('SEP projection horizon shortened')
                    if key == 'dsge' and max(record['quarters']) < max(prev['quarters'], default=''):
                        raise ValueError('DSGE projection horizon shortened')
                    if key in ('unemployment','prices'):
                        if any(m not in record['months'] for m in prev['months'] if m >= min(record['months'])):
                            raise ValueError('Monthly history lost observations')
                updated[key] = record
                print(key,record['date'],'updated' if record!=before.get(key) else 'unchanged',flush=True)
            except Exception as exc:
                failures.append(key)
                print(f'::warning::Retaining prior {key} vintage ({type(exc).__name__}: {str(exc)[:155]})',flush=True)
    missing = set(sources)-updated.keys()
    if missing:
        raise ValueError('No initial observations for ' + ', '.join(sorted(missing)))
    for key in sources:
        validate(key,updated[key])
    # Preserve the prior December anchors for the March/June interpolation until
    # complete prior-year PCE prices and unemployment have been published.
    if 'sep' in updated:
        prior = dict(before.get('priorYears',{}))
        if 'sep' in before:
            for k,row in before['sep']['years'].items():
                if k < min(updated['sep']['years']):
                    prior[k] = row
        updated['priorYears'] = {k:prior[k] for k in sorted(prior)[-2:]}
    if updated != before:
        payload = json.dumps(updated,sort_keys=True,ensure_ascii=False,allow_nan=False,indent=2)+'\n'
        tmp = path.with_suffix('.tmp')
        tmp.write_text(payload,encoding='utf8',newline='\n')
        os.replace(tmp,path)
    return failures


def main():
    from taylor_stars import SOURCES
    from taylor_outlooks import sep, meetings
    sources = {'sep':sep,'meetings':meetings,'unemployment':macro,'prices':prices,'midpoint':policy,'effr':effective,**SOURCES}
    failures = refresh(OUTPUT,sources)
    if failures:
        sys.exit('Some sources did not refresh. Their previous values were retained: '+', '.join(failures))


if __name__=='__main__':
    main()
