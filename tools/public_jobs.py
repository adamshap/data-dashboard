"""State CES payroll levels. See https://download.bls.gov/pub/time.series/sm/sm.txt."""
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import date
from io import StringIO
import json
import math
import re
from urllib.request import Request

from public_sources import STATES, fetch


# BLS sm.state. Keep the codes explicit, independent of the order of STATES.
_STATE = dict(pair.split(':') for pair in """
01:AL 02:AK 04:AZ 05:AR 06:CA 08:CO 09:CT 10:DE 11:DC 12:FL 13:GA 15:HI 16:ID
17:IL 18:IN 19:IA 20:KS 21:KY 22:LA 23:ME 24:MD 25:MA 26:MI 27:MN 28:MS 29:MO
30:MT 31:NE 32:NV 33:NH 34:NJ 35:NM 36:NY 37:NC 38:ND 39:OH 40:OK 41:OR 42:PA
44:RI 45:SC 46:SD 47:TN 48:TX 49:UT 50:VT 51:VA 53:WA 54:WV 55:WI 56:WY
""".split())

# Eight-digit sm.industry codes. Aggregates overlap and are never summed here.
# Chart suffix, display label, optional shorter search term.
_SECTORS = {
    '00000000': ('', 'nonfarm', ''),
    '05000000': ('private', 'total private', 'private'),
    '06000000': ('goods_producing', 'goods-producing', 'goods'),
    '07000000': ('service_providing', 'service-providing', 'services'),
    '08000000': ('private_services', 'private service-providing', 'private services'),
    '10000000': ('mining_logging', 'mining and logging', 'mining'),
    '15000000': ('mining_logging_construction', 'mining, logging and construction', ''),
    '20000000': ('construction', 'construction', ''),
    '30000000': ('manufacturing', 'manufacturing', 'factory'),
    '31000000': ('durable_goods', 'durable goods manufacturing', 'durable goods'),
    '32000000': ('nondurable_goods', 'nondurable goods manufacturing', 'nondurable goods'),
    '40000000': ('trade_transportation_utilities', 'trade, transportation and utilities', 'TTU'),
    '41000000': ('wholesale_trade', 'wholesale trade', 'wholesale'),
    '42000000': ('retail_trade', 'retail trade', 'retail'),
    '43000000': ('transportation_warehousing_utilities', 'transportation, warehousing and utilities',
                 'transportation and utilities'),
    '50000000': ('information', 'information', ''),
    '55000000': ('financial_activities', 'financial activities', 'financial sector'),
    '55520000': ('finance_insurance', 'finance and insurance', ''),
    '55530000': ('real_estate', 'real estate and rental and leasing', 'real estate'),
    '60000000': ('professional_business_services', 'professional and business services', 'business services'),
    '60540000': ('professional_scientific_technical', 'professional, scientific and technical services',
                 'professional services'),
    '60550000': ('management', 'management of companies and enterprises', 'management'),
    '60560000': ('administrative_support', 'administrative and support and waste management and remediation services',
                 'administrative and support services'),
    '65000000': ('education_health', 'private education and health services', 'education and health services'),
    '65610000': ('private_education', 'private educational services', 'private education'),
    '65620000': ('health_care_social_assistance', 'health care and social assistance', 'healthcare'),
    '70000000': ('leisure_hospitality', 'leisure and hospitality', ''),
    '70710000': ('arts_entertainment_recreation', 'arts, entertainment and recreation', ''),
    '70720000': ('accommodation_food_services', 'accommodation and food services', ''),
    '80000000': ('other_services', 'other services', ''),
    '90000000': ('government', 'government', 'public sector'),
    '90910000': ('federal_government', 'federal government', 'federal'),
    '90920000': ('state_government', 'state government', ''),
    '90930000': ('local_government', 'local government', ''),
}

# FRED release 112 uses state-prefixed mnemonics for most supersectors.
# Exceptions and detailed sectors use the original BLS SMS identifiers.
_SHORT = {
    '00000000': ('NA', ''), '10000000': ('NRMN', 'AL CT GA IL IN LA MD MS MO NE NH NJ NC RI SC TN VT'),
    '20000000': ('CONS', 'MD NE TN'), '30000000': ('MFG', 'AL DC'),
    '40000000': ('TRAD', 'DC'), '50000000': ('INFO', 'CA HI NV NM OR RI VT WV'),
    '55000000': ('FIRE', 'DC HI MS WY'), '60000000': ('PBSV', ''),
    '65000000': ('EDUH', 'DC MS TN WY'), '70000000': ('LEIH', ''),
    '80000000': ('SRVO', ''), '90000000': ('GOVT', ''),
}
# FRED omits NM durable goods, stops SC mining in 2018 and supplies different
# seasonal adjustments for DE and OK information. Use BLS's own levels.
_DIRECT = ('SMS10000005000000001', 'SMS35000003100000001',
           'SMS40000005000000001', 'SMS45000001000000001')


def _month(year, period):
    if not re.fullmatch(r'\d{4}', year) or not re.fullmatch(r'M(0[1-9]|1[0-2])', period):
        raise ValueError(f'Invalid CES month {year} {period}')
    return f'{year}-{period[1:]}-01'


def _spec(sid, abbr, sector, start, end):
    short, exceptions = _SHORT.get(sector, ('', ''))
    code = abbr + short if short and abbr not in exceptions.split() else sid
    return abbr, sector, code, start, end


def _inventory(raw):
    """Use the published series list, not the Cartesian product of states and sectors."""
    rows = csv.DictReader(StringIO(raw.decode('utf-8-sig')), delimiter='\t')
    rows.fieldnames = [v.strip() for v in rows.fieldnames or []]
    series = {}
    for row in rows:
        sid = row['series_id'].strip()
        # S = seasonally adjusted, 00000 = statewide, 01 = all employees in thousands.
        if not re.fullmatch(r'SMS\d{2}00000\d{8}01', sid) or sid[3:5] not in _STATE:
            continue
        abbr, sector = _STATE[sid[3:5]], sid[10:18]
        if abbr not in STATES or sector not in _SECTORS:
            continue
        if sid in series:
            raise ValueError(f'Duplicate CES series {sid}')
        start = _month(row['begin_year'], row['begin_period'])
        end = _month(row['end_year'], row['end_period'])
        series[sid] = _spec(sid, abbr, sector, start, end)
    if {a for a, sector, *_ in series.values() if sector == '00000000'} != set(STATES):
        raise ValueError('Incomplete state CES index')
    return series


def _index():
    # The alternate BLS directory can lag by months. Use it for coverage and
    # minimum history bounds only, never as a cutoff for current observations.
    for host in ('download.bls.gov', 'downloadt.bls.gov'):
        try:
            return _inventory(fetch(f'https://{host}/pub/time.series/sm/sm.series', timeout=45))
        except (OSError, ValueError, KeyError):
            continue
    # Both BLS file hosts occasionally reject automated requests. The validated
    # November 2026 coverage is a fallback index only. Still fetch all data anew.
    print('::warning::State CES index unavailable, using November 2026 series list')
    return _fallback_index()


def _fallback_index():
    missing = {
        '10000000': 'DE DC FL HI', '20000000': 'DE DC HI', '31000000': 'DC',
        '32000000': 'AZ DC', '55520000': 'LA MO NM SD WY', '55530000': 'NM RI SD',
        '60540000': 'MT NM SD', '60550000': 'DC MT NM SD VT WY', '60560000': 'MT NM SD VT',
        '70710000': 'NM SD', '70720000': 'NM SD', '90920000': 'DC', '90930000': 'DC',
    }
    later = {
        '10000000': {'RI': 2009}, '15000000': {'FL': 2002}, '31000000': {'SC': 2001},
        '32000000': {'SC': 2001}, '55520000': {'KY': 2001}, '60540000': {'DE': 1992},
        '60550000': {'AK': 2001, 'CT': 1998, 'DE': 1992, 'KY': 2001, 'LA': 1993,
                     'RI': 2008, 'WV': 2003, 'WI': 2003},
        '60560000': {'MS': 1991}, '65610000': {'VA': 2003}, '70710000': {'VA': 2003},
        '90920000': {'AZ': 1994, 'KS': 2001}, '90930000': {'AZ': 1994, 'KS': 2001},
    }
    series = {}
    for fips, abbr in _STATE.items():
        for sector in _SECTORS:
            if abbr not in STATES or abbr in missing.get(sector, '').split():
                continue
            sid = f'SMS{fips}00000{sector}01'
            year = later.get(sector, {}).get(abbr, 1990)
            series[sid] = _spec(sid, abbr, sector, f'{year}-01-01', '2026-11-01')
    return series


def _fred_batch(codes):
    url = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=' + ','.join(codes)
    request = Request(url, headers={'User-Agent': 'Chart Genie (research contact, public economic series)'})
    raw = fetch(request, timeout=45)
    rows = csv.reader(StringIO(raw.decode('utf-8-sig')))
    first, *headers = next(rows)
    if (first not in ('DATE', 'observation_date') or len(headers) != len(set(headers))
            or not set(headers) <= set(codes)):
        raise ValueError('Unexpected FRED payroll columns')
    data = {code: {} for code in headers}
    seen = set()
    for day, *values in rows:
        if day in seen or len(values) != len(headers) or not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])-01', day):
            raise ValueError('Invalid monthly FRED payroll row')
        seen.add(day)
        for code, value in zip(headers, values):
            if value not in ('', '.'):
                data[code][day] = value
    return data


def _bls_history(ids, first, last):
    """Fetch official histories together in keyless, ten-calendar-year windows."""
    data = {sid: {} for sid in ids}
    invalid = set()
    for year in range(first, last + 1, 10):
        body = dict(seriesid=ids, startyear=str(year), endyear=str(min(year + 9, last)))
        request = Request('https://api.bls.gov/publicAPI/v2/timeseries/data/',
                          data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
        response = json.loads(fetch(request, timeout=45))
        if response['status'] != 'REQUEST_SUCCEEDED':
            raise ValueError('BLS payroll request failed')
        seen = set()
        for item in response['Results']['series']:
            sid = item['seriesID']
            if sid in seen:
                invalid.add(sid)
                continue
            seen.add(sid)
            points = data[sid]
            try:
                for row in item['data']:
                    if row['period'] == 'M13':
                        continue
                    day = _month(row['year'], row['period'])
                    if day in points:
                        raise ValueError('Duplicate CES month')
                    points[day] = row['value']
            except (KeyError, TypeError, ValueError):
                # Reject this series across all windows without losing other corrections.
                invalid.add(item['seriesID'])
    for sid in invalid:
        del data[sid]
    return data


def _validate(raw, start, end):
    if any(isinstance(value, bool) for value in raw.values()):
        raise ValueError('Invalid CES observation')
    points = {day: float(v) for day, v in raw.items()}
    if not points or min(points) > start or max(points) < end:
        raise ValueError(f'Incomplete CES coverage, expected at least {start} through {end}')
    a, b = min(points), max(points)
    months = 12 * (int(b[:4]) - int(a[:4])) + int(b[5:7]) - int(a[5:7]) + 1
    # Official state CES levels are reported to one decimal in thousands.
    # Higher precision can indicate FRED re-adjusted an unadjusted series.
    if len(points) != months or any(not math.isfinite(v) or v < 0 or round(v, 1) != v for v in points.values()):
        raise ValueError('Missing or invalid CES observation')
    return points


def _publish(add, key, sid, spec, raw, direct):
    abbr, sector, code, start, end = spec
    state = STATES[abbr]
    suffix, label, short = _SECTORS[sector]
    name = f'{state} {label} payrolls'
    aliases = [f'{abbr} {label} payrolls', f'{state} {label} jobs', f'{state} {label} employment',
               f'{label} payrolls in {state}', f'{label} jobs in {state}']
    if short:
        aliases.extend([f'{state} {short} payrolls', f'{state} {short} jobs'])
    if suffix:
        aliases.append(f'{abbr} {label} jobs')
    else:
        aliases.extend([f'{state} payrolls', f'{abbr} payrolls', f'payrolls in {state}',
                        f'{state} jobs', f'{state} payroll employment', f'{state} nonfarm payroll employment',
                        f'{state} total nonfarm employment', f'{state} NFP', f'{abbr} NFP'])
    if abbr == 'DC':
        aliases.append(f'Washington DC {label} payrolls')
        if not suffix:
            aliases.extend(['DC jobs', 'Washington DC payrolls'])
    # Do not advertise a FRED mnemonic when the publisher's series has a
    # different adjustment, coverage window or an unavailable FRED counterpart.
    if code != sid and not direct:
        aliases.append(sid)
    if direct:
        code = sid
        url = 'https://data.bls.gov/timeseries/' + sid
        via = ''
    else:
        url = 'https://fred.stlouisfed.org/series/' + code
        via = ' via FRED, Federal Reserve Bank of St. Louis'
    detail = label if suffix else 'total nonfarm'
    add(key, name, code, 'BLS · CES', 'thousands', 'Thousands of jobs', 'Monthly',
        f'Seasonally adjusted {detail} payroll jobs in {state}. '
        f'BLS Current Employment Statistics, establishment survey ({sid}){via}.',
        aliases, raw, url=url, group='State payrolls')


def _collect(add, run, series):
    # FRED returns at most 12 columns per CSV. Keep each state's supersectors
    # together and batch the remainder by BLS ID (three downloads per state).
    batches = []
    for abbr in STATES:
        for main in (True, False):
            ids = sorted(s for s, (a, sector, *_) in series.items()
                         if a == abbr and (sector in _SHORT) == main and s not in _DIRECT)
            batches.extend(ids[i:i + 12] for i in range(0, len(ids), 12))

    data = {}
    failed = {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs = [(ids, pool.submit(_fred_batch, [series[s][2] for s in ids])) for ids in batches]
        for ids, job in jobs:
            try:
                columns = job.result()
            except Exception as exc:
                failed.update(dict.fromkeys(ids, exc))
                continue
            for sid in ids:
                _, _, code, start, end = series[sid]
                try:
                    data[sid] = _validate(columns[code], start, end)
                except (KeyError, ValueError) as exc:
                    failed[sid] = exc

    # An old BLS directory can make a lagging FRED column look complete.
    # Use spare slots in the same bounded BLS request to repair those columns.
    latest = max((max(p) for p in data.values()), default='')
    lagging = [sid for sid, points in data.items() if max(points) < latest]
    direct = [sid for sid in _DIRECT if sid in series] + list(failed) + lagging
    direct = direct[:25]
    if direct:
        first = min(int(series[s][3][:4]) for s in direct)
        try:
            histories = _bls_history(direct, first, date.today().year)
        except Exception as exc:
            failed.update(dict.fromkeys(direct, exc))
        else:
            for sid in direct:
                try:
                    data[sid] = _validate(histories[sid], *series[sid][3:])
                except (KeyError, TypeError, ValueError) as exc:
                    failed[sid] = exc

    # The direct BLS observations may themselves establish a newer release.
    latest = max((max(p) for p in data.values()), default='')

    for sid, spec in series.items():
        abbr, sector, *_ = spec
        suffix = _SECTORS[sector][0]
        key = 'state_payroll_' + abbr.lower() + ('_' + suffix if suffix else '')

        def publish():
            if sid not in data:
                raise ValueError(f'{sid} unavailable: {failed[sid]}')
            if max(data[sid]) < latest:
                raise ValueError(f'{sid} behind state CES release {latest}')
            _publish(add, key, sid, spec, data[sid], sid in direct)

        run(key, publish)


def collect(add, run):
    """Refresh full histories, including benchmark revisions, on each invocation."""
    run('state_payrolls', lambda: _collect(add, run, _index()))
