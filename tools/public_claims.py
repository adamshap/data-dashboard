"""Weekly state unemployment insurance claims, DOL/ETA regular program."""
import csv
from datetime import date, timedelta
from io import StringIO
from itertools import batched
import shutil
import subprocess
from urllib.error import HTTPError

from public_sources import STATES, fetch


ETA = 'https://oui.doleta.gov/unemploy/csv/ar539.csv'
FRED = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id='
# ETA Handbook 402, chapter 6, table ar539. Include workshare equivalents
# (WSEIC, WSECW), not total workshare, UCFE, UCX or extended benefits.
MEASURES = {
    'initial': ('ICLAIMS', 'rptdate', 'c3', 'c7'),
    'continued': ('CCLAIMS', 'c2', 'c8', 'c12'),
}


def _download(url, timeout):
    try:
        return fetch(url, timeout=timeout)
    except OSError as exc:
        # Some networks return 403 for urllib on ETA and reset FRED connections.
        if isinstance(exc, HTTPError) and exc.code != 403:
            raise
        curl = shutil.which('curl')
        if not curl:
            raise
        return subprocess.run(
            [curl, '-q', '-fsSL', '--max-time', '60', url],
            stdout=subprocess.PIPE, check=True, timeout=65).stdout


def _reports(raw):
    table = csv.DictReader(StringIO(raw.decode('utf-8-sig')))
    required = {'st', 'rptdate', 'c2', 'c3', 'c7', 'c8', 'c12'}
    fields = table.fieldnames or []
    if not required.issubset(fields) or len(fields) != len(set(fields)):
        raise ValueError('Unexpected ETA 539 columns')
    rows = {abbr: [] for abbr in STATES}
    check = set()
    for row in table:
        abbr = (row['st'] or '').strip()
        if abbr not in rows:  # PR and VI
            continue
        rows[abbr].append({col: row[col] for col in required})
        for suffix, _, base, equivalent in MEASURES.values():
            if row[base] == row[equivalent] == '0':
                check.add(abbr + suffix)
    return rows, check


def _published_counts(codes):
    """Check zero reports against ETA's state release via FRED in small batches."""
    raw = _download(FRED + ','.join(codes), 12)
    table = csv.DictReader(StringIO(raw.decode('utf-8-sig')))
    if table.fieldnames != ['observation_date', *codes]:
        raise ValueError('Unexpected FRED claims columns')
    series = {code: {} for code in codes}
    for row in table:
        day = row['observation_date']
        for code in codes:
            if row[code] not in ('', '.'):
                if day in series[code]:
                    raise ValueError(f'Duplicate FRED observation for {code} on {day}')
                series[code][day] = int(row[code])
    return series


def _points(rows, kind, code, published):
    _, period, base, equivalent = MEASURES[kind]
    points = {}
    seen = set()
    for row in rows:
        day = row[period]
        end = date.fromisoformat(day)
        if day != end.isoformat() or end.weekday() != 5 or day in seen:
            raise ValueError(f'{code} invalid or duplicate Saturday {day}')
        seen.add(day)
        # Continued claims refer to the week of unemployment, one week
        # before the filing week. Use the reported date, including at year-end.
        if kind == 'continued' and end + timedelta(days=7) != date.fromisoformat(row['rptdate']):
            raise ValueError(f'{code} inconsistent reflected week {day}')
        count, shared = int(row[base]), int(row[equivalent])
        if min(count, shared) < 0:
            raise ValueError(f'{code} negative claims on {day}')
        value = count + shared
        if not value:
            # An all-zero report can be a placeholder (e.g. MS, Dec 2026).
            # Keep published historical zeros and official estimates only.
            if not published:
                raise ValueError(f'No published counts to verify {code} zeros')
            value = published.get(day)
            if value is None:
                print(f'::warning::{code} omitted unconfirmed zero on {day}')
                continue
            if value < 0:
                raise ValueError(f'{code} negative published claims on {day}')
        points[day] = value
    if not points:
        raise ValueError(f'No ETA 539 data for {code}')
    return points


def _publish(add, key, abbr, state, kind, rows, published):
    code = abbr + MEASURES[kind][0]
    place = 'the ' + state if abbr == 'DC' else state
    label = kind + ' claims'
    aliases = [code, f'{state} {label}', f'{abbr} {label}', f'{label} in {state}',
               f'{state} {kind} UI claims', f'{state} {kind} jobless claims',
               f'{state} {kind} unemployment insurance claims']
    if kind == 'initial':
        description = f'Initial claims filed for regular unemployment insurance in {place}'
    else:
        description = f'Continued claims for regular unemployment insurance in {place}, by week of unemployment'
        aliases += [f'{state} continuing claims', f'{abbr} continuing claims',
                    f'continuing claims in {state}', f'{state} continuing unemployment claims',
                    f'{state} continuing jobless claims', f'{state} insured unemployment']
    if abbr == 'DC':
        aliases.append(f'Washington DC {label}')
    add(key, f'{state} {kind} unemployment claims', code, 'DOL · ETA', 'count', 'Claims', 'Weekly',
        f'{description}. Weeks ending Saturday, not seasonally adjusted. Includes workshare '
        'equivalents. ETA 539, with zero reports checked against the state release via FRED.',
        aliases, _points(rows, kind, code, published.get(code)),
        url='https://fred.stlouisfed.org/series/' + code, group='State unemployment claims')


def collect(add, run):
    """Download ETA 539 once and isolate each state and measure on refresh."""
    def collect_reports():
        rows, check = _reports(_download(ETA, 60))
        published = {}
        for codes in batched(sorted(check), 12):
            run('claims_check_' + codes[0].lower(),
                lambda: published.update(_published_counts(codes)))
        for abbr, state in STATES.items():
            for kind in MEASURES:
                key = f'claims_{kind}_{abbr.lower()}'
                run(key, lambda: _publish(add, key, abbr, state, kind, rows[abbr], published))

    run('claims_eta539', collect_reports)
