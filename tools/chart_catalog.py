"""Build the public, lazy Chart Genie catalog separately from forecast inputs.
Run with an input directory to seed from public CSVs, or --refresh for scheduled updates.
"""
from pathlib import Path
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo
import eastern_date
from verify_delayed_observations import confirmed
from io import BytesIO, StringIO
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import csv, hashlib, json, math, os, re, sys, time

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ.get('GENIE_ASSETS',ROOT/'assets'))/'coverage'
STATES = {
  "AL": "Alabama",
  "AK": "Alaska",
  "AZ": "Arizona",
  "AR": "Arkansas",
  "CA": "California",
  "CO": "Colorado",
  "CT": "Connecticut",
  "DE": "Delaware",
  "DC": "District of Columbia",
  "FL": "Florida",
  "GA": "Georgia",
  "HI": "Hawaii",
  "ID": "Idaho",
  "IL": "Illinois",
  "IN": "Indiana",
  "IA": "Iowa",
  "KS": "Kansas",
  "KY": "Kentucky",
  "LA": "Louisiana",
  "ME": "Maine",
  "MD": "Maryland",
  "MA": "Massachusetts",
  "MI": "Michigan",
  "MN": "Minnesota",
  "MS": "Mississippi",
  "MO": "Missouri",
  "MT": "Montana",
  "NE": "Nebraska",
  "NV": "Nevada",
  "NH": "New Hampshire",
  "NJ": "New Jersey",
  "NM": "New Mexico",
  "NY": "New York",
  "NC": "North Carolina",
  "ND": "North Dakota",
  "OH": "Ohio",
  "OK": "Oklahoma",
  "OR": "Oregon",
  "PA": "Pennsylvania",
  "RI": "Rhode Island",
  "SC": "South Carolina",
  "SD": "South Dakota",
  "TN": "Tennessee",
  "TX": "Texas",
  "UT": "Utah",
  "VT": "Vermont",
  "VA": "Virginia",
  "WA": "Washington",
  "WV": "West Virginia",
  "WI": "Wisconsin",
  "WY": "Wyoming"
}
FIRST = 1871*12

def idx(s):
    return int(s[:4])*12+int(s[5:7])-1

def label(m):
    return f'{m//12:04}-{m%12+1:02}'

def encode(obj):
    return json.dumps(obj,ensure_ascii=False,allow_nan=False,separators=(',',':')).encode()

def digest(raw):
    return hashlib.sha256(raw).hexdigest()[:16]

def packed(d):
    return dict(start=min(d)-FIRST, values=[d.get(i) for i in range(min(d),max(d)+1)])

BEA_URL = 'https://apps.bea.gov/national/Release/XLS/Survey/Section2All_xls.xlsx'
ANNUAL_START = {'poverty_rate': 1959, 'major_work_stoppages': 1947, 'union_membership': 1983}


def observation_month(day, frequency):
    if frequency == 'Annual':
        return int(day[:4])*12 + 11
    return idx(day) + (2 if frequency == 'Quarterly' else 0)


def unpack(history):
    return {label(FIRST+history['start']+i)+'-01': v
            for i,v in enumerate(history['values']) if v is not None}


def correct_annual_dates(catalog, output):
    """Repair only the old December + 11 months layout, even during a source outage."""
    for key, year in ANNUAL_START.items():
        meta = catalog.get(key)
        if not meta or meta['through'].endswith('-12'):
            continue
        path = output/(key+'.json')
        payload = json.loads(path.read_bytes())
        series = payload['rates']['reported']
        values = series['values']
        if (meta['frequency'] != 'Annual' or payload['id'] != key or
                series['start'] != idx(f'{year+1}-11')-FIRST or
                not values or values[0] is None or values[-1] is None or
                any(i % 12 for i,v in enumerate(values) if v is not None) or
                label(FIRST+series['start']+len(values)-1) != meta['through']):
            raise ValueError('Unrecognized annual history: '+key)
        series['start'] -= 11
        meta['through'] = label(FIRST+series['start']+len(values)-1)
        raw = encode(payload)
        meta['history_url'] = f'assets/coverage/{key}.json?v={digest(raw)}'
        path.write_bytes(raw)


def bea_households(raw):
    """BEA NIPA 2.6, monthly, matching POPTHM and A229RX0 units."""
    table = sheet(raw, 'T20600-M')
    periods = next(row for row in table if row[0] == 'Line')[3:]
    if not periods or any(period != label(idx('1959-01')+i).replace('-', 'M')
                          for i,period in enumerate(periods)):
        raise ValueError('Unexpected BEA 2.6 monthly calendar')
    result = {}
    for code, series, units in [('B230RC','POPTHM','thousands'),
                                ('A229RX','A229RX0','Chained (2017) dollars')]:
        row, = [r for r in table if r[2] == code]
        if units not in row[1] or len(row[3:]) != len(periods) or any(
                not isinstance(v,(int,float)) or not math.isfinite(v) or v <= 0 for v in row[3:]):
            raise ValueError('Unexpected BEA 2.6 row: '+code)
        result[series] = {p.replace('M','-')+'-01':float(v) for p,v in zip(periods,row[3:])}
    return result


def bls_recent(ids, year, read):
    """Fetch exact IDs in unauthenticated BLS batches, including the revision window."""
    out = {}
    for start in range(0, len(ids), 25):
        batch = ids[start:start+25]
        body = json.dumps(dict(seriesid=batch, startyear=str(year-2), endyear=str(year))).encode()
        request = Request('https://api.bls.gov/publicAPI/v2/timeseries/data/', data=body,
                          headers={'Content-Type':'application/json'})
        response = json.loads(read(request))
        if response.get('status') != 'REQUEST_SUCCEEDED':
            raise ValueError('BLS API unavailable')
        rows = response['Results']['series']
        if len(rows) != len(batch) or {r['seriesID'] for r in rows} != set(batch):
            raise ValueError('Incomplete BLS API batch')
        for row in rows:
            points = {}
            for record in row['data']:
                period = record['period']
                if period == 'M13' or record['value'] in ('-', ''):
                    continue
                if (not re.fullmatch('M(0[1-9]|1[0-2])', period)
                        or record['year'] not in (str(year-2), str(year-1), str(year))):
                    raise ValueError('Invalid JOLTS period')
                day = record['year']+'-'+period[1:]+'-01'
                value = float(record['value'])
                if day in points or not math.isfinite(value) or value < 0:
                    raise ValueError('Invalid JOLTS observation')
                points[day] = value
            if not points:
                raise ValueError('Empty JOLTS response')
            out[row['seriesID']] = points
    return out


def jolts_updates(batch, year, last, read):
    """Include the five prior years revised with January's JOLTS estimates."""
    recent = bls_recent(batch, year, read)
    release_year = int(max(max(p) for p in recent.values())[:4])
    # A January run can still be reporting the previous calendar year.
    older = [sid for sid in batch if last[sid][:4] < str(release_year)]
    if older:
        for end in range(year - 3, release_year - 6, -3):
            for sid, points in bls_recent(older, end, read).items():
                recent[sid].update(points)
    return recent


def publication_months(root):
    """Use already published dashboard observations, never an assumed release date."""
    bea = jolts = ''
    if (root/'manifest.json').exists():
        bea = json.loads((root/'manifest.json').read_bytes()).get('bea_through','')
    if (root/'labor-data.json').exists():
        rows = json.loads((root/'labor-data.json').read_bytes())['series']
        jolts = max((r['through'] for r in rows if r['id'] in ('jtsjol','jtsqul','jts1000jol')), default='')
    return bea, jolts


def weekly_issue(key, payload, today, through):
    """Use the actual closing date, including for stalls within the same month."""
    try:
        last, value = payload['stock_closes'][-1]
        observed = date.fromisoformat(last)
        if key.startswith(('claims_initial_', 'claims_continued_')) and observed.weekday() != 5:
            raise ValueError
        if observed.isoformat() != last or last[:7] != through or not math.isfinite(value):
            raise ValueError
    except (KeyError, IndexError, ValueError, TypeError):
        return f'{key} missing or invalid last weekly observation'
    # State continued claims describe the week before the filing week.
    allowance = 21 if key.startswith('claims_continued_') else 15
    # ETA published placeholders for Mississippi on Dec 23, 2026.
    if (key, last) in {('claims_initial_ms', '2026-12-12'), ('claims_continued_ms', '2026-12-05')} and today <= date(2026, 12, 31):
        return ''
    if observed < today - timedelta(days=allowance):
        return f'{key} last weekly observation {last}'
    return ''


def coverage_overdue(key, frequency, through, today):
    # The refresh and independent monitor must agree on the retry threshold.
    limit = {'Monthly':3, 'Quarterly':6, 'Annual':24, 'Semiannual':7, 'Weekly':1}[frequency]
    if key in ('termcbccallns','termcbauto48ns'):
        limit = 5  # Quarterly surveys reported as monthly series.
    return idx(today.isoformat()) - idx(through) > limit


def coverage_issues(catalog, output, today, bea='', jolts='', *, include_groups=True):
    """Check observations as well as HTTP outcomes. Allow slower release schedules."""
    if not include_groups:
        catalog = {k:s for k,s in catalog.items() if not s.get('refresh_group')}
    issues = []
    archives = json.loads(Path(__file__).with_name('series_history.json').read_bytes())
    family = ('a229rx0','total_population','population_growth')
    bea = max([bea] + [catalog[key]['through'] for key in family if key in catalog])
    jolts = max([jolts] + [s['through'] for s in catalog.values() if s.get('source') == 'BLS · JOLTS'])
    payrolls = max((s['through'] for s in catalog.values() if s.get('refresh_group') == 'jobs'), default='')
    for key, row in catalog.items():
        through = row['through']
        if archives.get(key) == through:
            continue
        frequency = row['frequency']
        expected = ''
        if key in family:
            expected = bea
        if row.get('source') == 'BLS · JOLTS':
            expected = jolts
        if row.get('refresh_group') == 'jobs':
            expected = payrolls
        if through < expected or coverage_overdue(key, frequency, through, today):
            # Never override a missing peer release. A slow source must still
            # match both the stored date and value on a new provider request.
            if through >= expected and output and row.get('id') == key:
                file = output / (key + '.json')
                if file.is_file() and confirmed(row, json.loads(file.read_bytes())):
                    continue
            issues.append(f'{key} through {through}, expected {expected or "a more recent release"}')
        elif frequency == 'Weekly':
            payload = json.loads((output/(key+'.json')).read_bytes())
            if issue := weekly_issue(key, payload, today, through):
                if not confirmed(row, payload):
                    issues.append(issue)
    return issues


def jolts_bulk_rows(published, ids):
    """Read monthly BLS cells without moving numeric footnotes into blank values."""
    for line in published.splitlines():
        if not line.startswith('JTS'):
            continue
        fields = [field.strip() for field in line.split('\t')] if '\t' in line else line.split()
        if len(fields) < 4 or fields[0] not in ids:
            continue
        sid, year, period, value = fields[:4]
        if (re.fullmatch(r'\d{4}', year) and re.fullmatch(r'M(0[1-9]|1[0-2])', period)
                and value not in ('', '-')):
            yield sid, f'{year}-{period[1:]}-01', value


def jolts_industry_points(published, ids):
    """Keep conflicting series separate so other industries can still refresh."""
    by_industry = {code: {} for code in ids}
    invalid_series = set()
    for sid, day, value in jolts_bulk_rows(published, set(ids.values())):
        points = by_industry[sid[3:9]]
        if day in points:
            invalid_series.add(sid)
        else:
            try:
                number = float(value)
            except ValueError:
                invalid_series.add(sid)
                continue
            if math.isfinite(number) and number >= 0:
                points[day] = number
            else:
                invalid_series.add(sid)
    # A quarantined series must not set the expected release month for its peers.
    for sid in invalid_series:
        by_industry[sid[3:9]].clear()
    return by_industry, invalid_series


def merge_jolts(old, bulk, recent, expected):
    """Preserve earlier history and reject partial or disconnected backfills."""
    if not bulk and not old:
        raise ValueError('Missing JOLTS baseline')
    candidate = dict(old)
    for points in (bulk, recent):
        if points and max(points) >= max(candidate, default=''):
            candidate.update(points)
    if not candidate or max(candidate)[:7] < expected:
        raise ValueError('JOLTS behind release')
    start, end = idx(min(candidate)), idx(max(candidate))
    if len(candidate) != end-start+1 or not all(math.isfinite(v) and v >= 0 for v in candidate.values()):
        raise ValueError('Incomplete JOLTS history')
    return candidate


def check_histories(catalog, output):
    """A partial refresh can ship only if each referenced series is still intact."""
    for key, row in catalog.items():
        raw = (output/(key+'.json')).read_bytes()
        if row['history_url'] != f'assets/coverage/{key}.json?v={digest(raw)}':
            raise ValueError('Wrong history version: '+key)
        payload = json.loads(raw)
        history = payload['rates']['reported']
        values = history['values']
        if (payload['id'] != key or not values or values[-1] is None or
                label(FIRST+history['start']+len(values)-1) != row['through'] or
                any(v is not None and not math.isfinite(v) for v in values)):
            raise ValueError('Invalid history or observation date: '+key)

# Only a moved file explicitly linked by its original publisher qualifies.
INDEXES = {
    'MedianGrowthRate.xlsx': 'https://www.philadelphiafed.org/surveys-and-data/real-time-data-research/livingston-historical-data',
    'WuXiaShadowRate.xlsx': 'https://www.atlantafed.org/research-and-data/data/wu-xia-shadow-federal-funds-rate',
    'hstpov2.xlsx': 'https://www.census.gov/data/tables/time-series/demo/income-poverty/historical-poverty-people.html',
}


def relocated(url):
    from html.parser import HTMLParser
    from urllib.parse import urljoin, urlsplit
    from urllib.request import HTTPRedirectHandler, build_opener
    from zipfile import ZipFile

    class NoRedirect(HTTPRedirectHandler):
        def redirect_request(self, *args):
            return None

    def read(link, limit):
        with build_opener(NoRedirect).open(link, timeout=12) as response:
            raw = response.read(limit + 1)
            if len(raw) > limit:
                raise ValueError('Oversized response')
            return raw

    original = urlsplit(url)
    filename = original.path.split('/')[-1]
    index = INDEXES[filename]
    links = set()

    class Links(HTMLParser):
        def handle_starttag(self, tag, attrs):
            if tag != 'a':
                return
            link = urlsplit(urljoin(index, dict(attrs).get('href') or ''))
            if (link.scheme == 'https' and link.netloc == original.netloc
                    and link.path.split('/')[-1] == filename and link.path != original.path
                    and not link.query and not link.fragment):
                links.add(link.geturl())

    Links().feed(read(index, 3000000).decode('utf8'))
    candidate, = links
    raw = read(candidate, 8000000)
    with ZipFile(BytesIO(raw)) as book:
        if sum(f.file_size for f in book.infolist()) > 64000000 or 'xl/workbook.xml' not in book.namelist():
            raise ValueError('Unexpected workbook')
    return candidate, raw


def fetch(url):
    request = url if isinstance(url, Request) else Request(url)
    request.add_header('User-Agent','EconHeatmap public series refresh')
    with urlopen(request,timeout=25) as response:
        return response.read()

def sheet(raw,name=None):
    # The standalone freshness monitor imports the calendar checks without Excel dependencies.
    import openpyxl
    w=openpyxl.load_workbook(BytesIO(raw),data_only=True,read_only=True)
    try:
        return list((w[name] if name else w.active).values)
    finally:
        w.close()

def rows(raw):
    return list(csv.reader(StringIO(raw.decode('utf-8-sig'))))

def fred(raw,code):
    table=rows(raw)
    if table[0][1]!=code: raise ValueError('Unexpected column')
    return {t:float(v) for t,v in table[1:] if v not in ('','.')}

# CPS population levels are monthly, age 16+, in thousands. Hispanic origin
# overlaps the race categories and must never be added as a seventh race.
CPS_POPULATION = {
    'LNU00000003': 'White',
    'LNU00000006': 'Black or African American',
    'LNU00032183': 'Asian',
    'LNU00035243': 'American Indian or Alaska Native',
    'LNU00035553': 'Native Hawaiian or Other Pacific Islander',
    'LNU00092154': 'Two or more races',
    'LNU00000009': 'Hispanic or Latino',
    'LNU00000001': 'Men',
    'LNU00000002': 'Women',
}


def population_breakdowns(add, total, populations):
    """Publish directly observed levels and the same-month ethnic complement."""
    def publish(key, name, code, pts, detail, source_code=None):
        add(key, 'Civilian population, 16+ · '+name, code, 'BLS · CPS', 'thousands',
            'Thousands of persons', 'Monthly',
            'U.S. civilian noninstitutional population age 16 or older, not seasonally adjusted. '+detail,
            [name+' civilian noninstitutional population'], pts, 'https://data.bls.gov/timeseries/'+(source_code or code))
    for code in CPS_POPULATION:
        pts = populations[code]
        if not pts or any(not math.isfinite(v) or v <= 0 for v in pts.values()):
            raise ValueError('Invalid population level')
    remainder = {t:total[t]-v for t,v in populations['LNU00000009'].items() if t in total}
    if not remainder or min(remainder.values()) <= 0:
        raise ValueError('Invalid population by ethnicity')
    for code, name in CPS_POPULATION.items():
        detail = name+'.'
        if code == 'LNU00000009':
            detail = 'Hispanic or Latino, of any race.'
        elif name not in ('Men','Women'):
            detail += ' Includes all ethnicities. Race definitions changed in 2003.'
        publish(code.lower(), name, code, populations[code], detail)
    publish('civilian_population_non_hispanic', 'Not Hispanic or Latino', 'CNP16OV-LNU00000009', remainder,
            'Calculated as the total (CNP16OV) less Hispanic or Latino (LNU00000009) in the same month.', 'LNU00000009')


def transient(exc):
    if isinstance(exc, HTTPError):
        return exc.code in (408, 500, 502, 503, 504)
    return isinstance(getattr(exc, 'reason', exc), (TimeoutError, ConnectionError))


def sep_read(read, *args):
    # Retry only the affected vintage, once, within the refresh job's time limit.
    try:
        return read(*args)
    except OSError as exc:
        if not transient(exc):
            raise
        print(f'::warning::SEP request failed ({type(exc).__name__}), retrying once')
        time.sleep(2)
        return read(*args)


def sep_date(now=None):
    # UTC runners can be a day (or year) ahead of the St. Louis release calendar.
    central = ZoneInfo('America/Chicago')
    return (now.astimezone(central) if now is not None else datetime.now(central)).date()


def sep_vintages(api, today, published):
    """Read the revision window and current dots in one FRED real-time query."""
    first = f'{today.year-1}-01-01'
    now = today.isoformat()
    result = api('series/observations', 'FEDTARMD', 20, output_type=1,
                 observation_start=first, realtime_start=first, realtime_end=now)
    records = result['observations']
    if not records or len(records) != result['count']:
        raise ValueError('Incomplete SEP vintage response')
    intervals = []
    for row in records:
        if row['value'] in ('', '.'):
            continue
        start, end = row['realtime_start'], row['realtime_end']
        day, value = row['date'], float(row['value'])
        if (not re.fullmatch(r'\d{4}-01-01', day) or not math.isfinite(value) or
                start > end or start > now or end < first):
            raise ValueError('Invalid SEP vintage')
        intervals.append((start, end, day, value))

    def snapshot(as_of):
        points = {}
        for start, end, day, value in intervals:
            if start <= as_of <= end:
                if day in points:
                    raise ValueError('Overlapping SEP vintages')
                points[day] = value
        return points

    # The year-end median can stay fixed while a future dot changes.
    latest = max(start for start, _, _, _ in intervals)
    if latest < published:
        raise ValueError('SEP behind published release')
    return snapshot, latest


def sep_points(today, previous, published, data, special, api=None):
    """Quarter-end medians, plus the live quarter only after its SEP arrives."""
    now = today.isoformat()
    points = previous.copy() if previous is not None else {}
    if api:
        snapshot, latest = sep_vintages(api, today, published)
        current = snapshot(now)
    else:
        current = sep_read(data, 'FEDTARMD')
        latest = published
    dots = sorted((int(t[:4]), v) for t, v in current.items())
    if (f'{today.year}-01-01' not in current or dots[-1][0] <= today.year
            or not all(math.isfinite(v) for _, v in dots)
            or any(b != a+1 for (a,_), (b,_) in zip(dots, dots[1:]))):
        raise ValueError('Incomplete SEP dots')

    for year in range(2015 if previous is None else today.year-1, today.year+1):
        for q, end in enumerate(('03-31','06-30','09-30','12-31')):
            vintage = f'{year}-{end}'
            if vintage < '2015-12' or vintage == '2020-03-31':
                continue
            day = f'{year}-{1+q*3:02}-01'
            if vintage > now:
                if vintage[:7] != now[:7]:
                    continue
                if latest[:7] != now[:7] and day not in points:
                    continue
            if api:
                if latest[:7] < vintage[:7]:
                    raise ValueError('SEP behind expected quarter')
                table = snapshot(min(vintage, now))
            elif vintage > now:
                table = current
            else:
                raw = sep_read(special, 'sep'+vintage,
                               'https://alfred.stlouisfed.org/graph/alfredgraph.csv?id=FEDTARMD&vintage_date='+vintage)
                table = {t:float(v) for t,v in rows(raw)[1:] if v not in ('.','')}
            if f'{year}-01-01' not in table:
                raise ValueError('Missing SEP median for '+vintage)
            points[day] = table[f'{year}-01-01']
    return points, dots


BIS_TITLE = 'United States - Commercial property price index, all properties'


def bis_bulk_rows(raw):
    # In the flat export, title and unit live on a separate row for the series.
    from zipfile import ZipFile
    with ZipFile(BytesIO(raw)) as archive:
        member = archive.getinfo('WS_CPP_csv_flat.csv')
        if member.file_size > 16000000:
            raise ValueError('Oversized BIS export')
        table = csv.DictReader(StringIO(archive.read(member).decode('utf-8-sig')))
    table.fieldnames = [field.partition(':')[0] for field in table.fieldnames]
    dims = ('REF_AREA','COVERED_AREA','RE_TYPE','RE_VINTAGE','COMPILING_ORG','PRICED_UNIT','ADJUST_CODED')
    series = [r for r in table if tuple(r[k].partition(':')[0] for k in dims) == ('US','0','A','0','2','6','0')]
    metadata, = [r for r in series if not r['FREQ'] and not r['TIME_PERIOD']]
    if (metadata['TITLE_GRP'] != BIS_TITLE or metadata['UNIT_MEASURE'].partition(':')[0] != '628'
            or metadata['UNIT_MULT'].partition(':')[0] != '0'):
        raise ValueError('Unexpected BIS commercial property series')
    return (r for r in series if r['FREQ'].partition(':')[0] == 'Q')


def bis_prices(read):
    try:
        raw = read('bis', 'https://stats.bis.org/api/v1/data/WS_CPP/Q.US?format=csv')
    except OSError as exc:
        if not transient(exc):
            raise
        print(f'::warning::BIS CPP API unavailable ({exc}), checking BIS bulk export')
        records = bis_bulk_rows(read('bis_bulk', 'https://data.bis.org/static/bulk/WS_CPP_csv_flat.zip'))
    else:
        table = csv.DictReader(StringIO(raw.decode('utf-8-sig')))
        records = (r for r in table if r['TITLE_GRP'] == BIS_TITLE and r['UNIT_MEASURE'] == '628')
    pts = {}
    for r in records:
        value = float(r['OBS_VALUE'])
        if not math.isfinite(value):
            continue
        year, quarter = re.fullmatch(r'(\d{4})-Q([1-4])', r['TIME_PERIOD']).groups()
        day = f'{year}-{int(quarter)*3-2:02}-01'
        if day in pts:
            raise ValueError('Duplicate BIS observation')
        pts[day] = value
    if not pts:
        raise ValueError('Missing BIS observations')
    return pts


def series_writer(catalog, cache, moved):
    def add(key,name,code,source,unit,horizon,frequency,definition,aliases,points,url=None,group='Economic data'):
        if not points or not all(math.isfinite(n) for n in points.values()): raise ValueError(key)
        observations={observation_month(t,frequency):v for t,v in sorted(points.items())}
        if frequency == 'Annual' and len(observations) != len(points):
            raise ValueError('Duplicate annual observations')
        through=label(max(observations))
        payload=dict(id=key,rates={'reported':packed(observations)})
        if frequency=='Weekly': payload['stock_closes']=sorted(points.items())
        raw=encode(payload)
        path=OUT/(key+'.json')
        if key in moved:
            old=json.loads(path.read_bytes())['rates']['reported']
            new=payload['rates']['reported']
            if (old['start'] != new['start'] or new['values'][:len(old['values'])] != old['values']
                    or not any(v is not None for v in old['values'])):
                raise ValueError('Moved workbook differs from published history')
            url=moved[key]
        if key in catalog and not cache:
            previous_payload=json.loads(path.read_bytes())
            old=previous_payload['rates']['reported']
            new=payload['rates']['reported']
            rolling = key in ('exhoslusm495s','hosmedusm052n','hosinvusm495n','fixhai')
            if through<catalog[key]['through'] or (not rolling and new['start']>old['start']) or any(
                v is not None and old['start']+i >= new['start'] and new['values'][old['start']+i-new['start']] is None for i,v in enumerate(old['values'])):
                raise ValueError('Lost previous observations')
            if frequency == 'Weekly':
                prior = previous_payload['stock_closes']
                if not {t for t,_ in prior} <= points.keys():
                    raise ValueError('Lost weekly observations')
        if frequency == 'Weekly':
            if any(date.fromisoformat(day).isoformat() != day for day in points):
                raise ValueError('Invalid weekly observation date')
        path.write_bytes(raw)
        catalog[key]=dict(id=key,name=name,provider_name=name,group=group,family=group,source=source,
            source_url=url or 'https://fred.stlouisfed.org/series/'+code,unit=unit,horizon=horizon,
            definition=definition,code=code,frequency=frequency,chart_only=True,measure_type='published_finance',
            aliases=aliases,through=through,rates={'reported':[]},history_url=f'assets/coverage/{key}.json?v={digest(raw)}')
    return add


def write_manifest(catalog):
    extensions=json.loads((OUT/'prefixes.json').read_bytes())
    latest=max(idx(s['through']) for s in catalog.values())
    obj=dict(extensions=extensions,series=list(catalog.values()),dates=[label(i) for i in range(FIRST,latest+1)])
    obj['version']=digest(encode(obj))
    (OUT/'manifest.json').write_bytes(encode(obj))
    print(len(catalog),'series and',len(extensions),'history extensions')
    if 'GENIE_ASSETS' in os.environ: (OUT.parent/'finished').touch()


def build(cache):
    today = eastern_date.today()
    sys.path.insert(0,str(ROOT/"automation"))
    previous=json.loads((OUT/'manifest.json').read_bytes()) if (OUT/'manifest.json').exists() else {}
    catalog={s['id']:s for s in previous.get('series',[])}
    issues=[]
    moved={}
    bea = jolts_month = ''
    households = {}
    if not cache:
        correct_annual_dates(catalog, OUT)
        bea, jolts_month = publication_months(ROOT)
        try:
            households = bea_households(fetch(BEA_URL))
            if max(households['POPTHM'])[:7] < bea:
                raise ValueError('BEA table behind published release')
            bea = max(households['POPTHM'])[:7]
        except Exception as exc:
            households = {}
            print(f'::warning::BEA table 2.6 unavailable ({type(exc).__name__}), checking FRED')
    add=series_writer(catalog,cache,moved)
    def run(key,fn):
        try: fn()
        except Exception as exc:
            if cache: raise
            issues.append(key)
            print(f'::warning::Retained previous {key} history ({type(exc).__name__})')
    def data(code):
        if code in households:
            return households[code]
        if cache: raw=(cache/(code+'.csv')).read_bytes()
        else:
            from fred_download import read
            raw=read(Request('https://fred.stlouisfed.org/graph/fredgraph.csv?id='+code),20)
        return fred(raw,code)
    # LAUS first. Keep all official survey gaps and avoid national-rate substitutions.
    for abbr,state in STATES.items():
        def laus():
            code=abbr+'UR'
            pts=data(code)
            if min(pts)!='1976-01-01' or not all(0<=v<=100 for v in pts.values()): raise ValueError(code)
            add('laus_'+abbr.lower(),state+' unemployment rate',code,'BLS · LAUS','percent','Percent','Monthly',
                'Seasonally adjusted unemployment rate for '+state+', Local Area Unemployment Statistics via FRED.',
                [state+' unemployment','unemployment in '+state,abbr+' unemployment rate'],pts,group='State unemployment')
        run(abbr+'UR',laus)
    specs=[
      ('light_vehicle_sales','Light vehicle sales','ALTSALES','BEA','millions','Millions, SAAR','Monthly','Autos and light trucks, seasonally adjusted annual rate.',['total light vehicle sales']),
      ('auto_sales','Auto sales','LAUTOSA','BEA','millions','Millions, SAAR','Monthly','Passenger autos, seasonally adjusted annual rate.',['passenger car sales']),
      ('light_truck_sales','Light truck sales','LTRUCKSA','BEA','millions','Millions, SAAR','Monthly','Light trucks, seasonally adjusted annual rate.',[]),
      ('vehicle_sales','Total vehicle sales','TOTALSA','BEA','millions','Millions, SAAR','Monthly','All motor vehicles including heavy trucks. Seasonally adjusted annual rate.',['motor vehicle sales']),
      ('philly_prices_paid','Philadelphia Fed prices paid','PPCDFSA066MSFRBPHI','Philadelphia Fed','index','Diffusion index','Monthly','Manufacturing Business Outlook Survey, current prices paid, seasonally adjusted.',['Philly Fed prices paid']),
      ('empire_manufacturing','Empire State Manufacturing Survey','GACDISA066MSFRBNY','New York Fed','index','Diffusion index','Monthly','Empire State Manufacturing Survey, current general business conditions, seasonally adjusted.',['Empire State manufacturing index']),
      ('recession_probability','Smoothed U.S. recession probability','RECPROUSM156N','Chauvet and Piger','percent','Percent','Monthly','Smoothed U.S. recession probabilities, Marcelle Chauvet and Jeremy Piger via FRED. Estimates can be revised.',['Chauvet Piger recession probability']),
      ('weekly_economic_index','Weekly Economic Index','WEI','Lewis, Mertens and Stock','index','Index','Weekly','Weekly Economic Index, weeks ending Saturday. Originally at the New York Fed, now published by the Dallas Fed. Mixed-frequency charts use the last reading of the month.',['NY Fed WEI','Dallas Fed WEI']),
      ('debt_service_ratio','Household debt service ratio','TDSP','Federal Reserve Board','percent','Percent','Quarterly','Required debt payments relative to disposable income. Earlier Fed methodology through 2004 from the June 2024 ALFRED vintage. Current methodology from 2005.',['household DSR']),
      ('homeownership_rate','Homeownership rate','RHORUSQ156N','Census Bureau · HVS','percent','Percent','Quarterly','Homeownership rate for the United States, not seasonally adjusted.',[]),
      ('rental_vacancy_rate','Rental vacancy rate','RRVRUSQ156N','Census Bureau · HVS','percent','Percent','Quarterly','Rental vacancy rate for the United States, not seasonally adjusted.',[]),
      ('mortgage_delinquency','Residential mortgage delinquency rate','DRSFRMACBS','Federal Reserve Board','percent','Percent','Quarterly','Delinquency rate on single-family residential mortgages booked in domestic offices of all commercial banks, seasonally adjusted.',['mortgage delinquency rate']),
      ('civilian_population','Civilian noninstitutional population, 16+','CNP16OV','BLS · CPS','thousands','Thousands of persons','Monthly','Civilian noninstitutional population aged 16 years or older, not seasonally adjusted.',['USCPTOT','US civilian noninstitutional population']),
      ('total_population','U.S. population','POPTHM','BEA','thousands','Thousands of persons','Monthly','BEA population including U.S. Armed Forces overseas.',['total population']),
      ('median_household_income_real','Real median household income','MEHOINUSA672N','Census Bureau','dollars','2025 dollars','Annual','Real median household income in the United States, inflation adjusted to 2025 dollars.',[]),
      ('potential_gdp','Real potential GDP','GDPPOT','Congressional Budget Office','usd_billions','Billions of chained 2017 dollars','Quarterly','CBO estimate of real potential output. Current estimates and projections through the current quarter.',['CBO potential GDP','potential GDP level']),
      ('cpi_nsa','CPI-U all items, not seasonally adjusted','CPIAUCNS','BLS','index_level','Index, 1982–84=100','Monthly','CPI for all urban consumers, all items, U.S. city average, not seasonally adjusted (CUUR0000SA0).',['CPI NSA','CUUR0000SA0']),
      ('ppi_all_commodities','PPI all commodities','PPIACO','BLS','index_level','Index, 1982=100','Monthly','Producer Price Index by commodity, all commodities, not seasonally adjusted (WPU00000000).',['WPU00000000','all commodities PPI'])]
    for spec in specs:
        def release():
            code=spec[2]
            pts=data(code)
            if code=='TDSP':
                if cache:
                    older={t:float(v) for t,v in rows((cache/'legacy').read_bytes())[1:] if t<'2005'}
                else:
                    old=json.loads((OUT/'debt_service_ratio.json').read_bytes())['rates']['reported']
                    older={label(FIRST+old['start']+i-2)+'-01':v for i,v in enumerate(old['values']) if v is not None and FIRST+old['start']+i<2005*12}
                pts={**older,**pts}
            if code=='GDPPOT':
                pts={t:v for t,v in pts.items() if t<=today.isoformat()}
            add(*spec,pts,url=BEA_URL if code in households else None)
            if code=='POPTHM':
                changes={t:round(100*(v/pts[str(int(t[:4])-1)+t[4:]]-1),6) for t,v in pts.items() if str(int(t[:4])-1)+t[4:] in pts}
                add('population_growth','U.S. population growth','POPTHM','BEA','percent','12-month change, percent','Monthly',
                    'Percent change from the same month a year earlier in the BEA population series.',[],changes,
                    url=BEA_URL if code in households else None)
        run(spec[2],release)
    def special(name,url):
        if cache:
            return (cache/name).read_bytes()
        try:
            return fetch(url)
        except HTTPError as exc:
            if exc.code in (403,404,410) and name in ('stops10','jt2','jt5'):
                return fetch(url.replace('https://download.bls.gov/', 'https://downloadt.bls.gov/'))
            if exc.code not in (404,410) or name not in ('livingxlsx','wu.xlsx','census'):
                raise
            link, raw = relocated(url)
            keys = {'livingxlsx': ('livingston_cpi_6','livingston_cpi_12'),
                    'wu.xlsx': ('wu_xia_shadow',), 'census': ('poverty_rate',)}
            moved.update(dict.fromkeys(keys[name], link))
            return raw
    def previous_points(key):
        if key not in catalog:
            return {}
        return unpack(json.loads((OUT/(key+'.json')).read_bytes())['rates']['reported'])
    def refresh_population():
        # Backfill from monthly BLS extracts, then refresh the whole group in one request.
        if cache:
            groups = {code:data(code) for code in CPS_POPULATION}
        else:
            recent = bls_recent(list(CPS_POPULATION), today.year, fetch)
            groups = {code:{**previous_points(code.lower()), **recent[code]} for code in CPS_POPULATION}
        population_breakdowns(add, previous_points('civilian_population'), groups)
    run('CPS population', refresh_population)
    def livingston():
        url='https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/livingston-survey/historical-data/MedianGrowthRate.xlsx'
        table=sheet(special('livingxlsx',url),'CPI')
        for n in (6,12):
            pos=table[0].index(f'G_BP_To_{n}M')
            pts={r[0].date().isoformat():r[pos] for r in table[1:] if isinstance(r[pos],(float,int))}
            add(f'livingston_cpi_{n}',f'Livingston Survey CPI expectations, {n} months',table[0][pos],
                'Philadelphia Fed · Livingston Survey','percent','Annualized percent','Semiannual',
                f'Growth from the base period to the {n}-month median CPI forecast as published by the Philadelphia Fed. Surveys in June and December.',
                [f'Livingston {n} month inflation expectations'],pts,'https://www.philadelphiafed.org/surveys-and-data/real-time-data-research/livingston-historical-data')
    def shadow():
        url='https://www.atlantafed.org/-/media/Project/Atlanta/FRBA/Documents/research-and-data/data/wu-xia-shadow-federal-funds-rate/WuXiaShadowRate.xlsx'
        table=sheet(special('wu.xlsx',url),'Data')
        pts={r[0].date().isoformat():r[2] for r in table[1:] if isinstance(r[2],(float,int))}
        add('wu_xia_shadow','Wu–Xia shadow federal funds rate','Wu-Xia','Atlanta Fed','percent','Percent','Monthly',
            'Wu and Xia shadow federal funds rate on the last business day. The workbook begins in 1960 with effective funds only. Shadow estimates start in 1990 and end in February 2022.',
            ['Wu Xia shadow rate','shadow fed funds rate'],pts,'https://www.atlantafed.org/research-and-data/data/wu-xia-shadow-federal-funds-rate')
    def poverty():
        url='https://www2.census.gov/programs-surveys/cps/tables/time-series/historical-poverty-people/hstpov2.xlsx'
        pts={}
        for r in sheet(special('census',url)):
            m=re.match(r'^((?:19|20)\d\d)\b',str(r[0]))
            if m and isinstance(r[3],(int,float)):
                pts.setdefault(m[1]+'-12-01',float(r[3]))
                if m[1]=='1959':break
        if len(pts)<67: raise ValueError('Unexpected Census table')
        add('poverty_rate','Official poverty rate','HSTPOV2','Census Bureau · CPS ASEC','percent','Percent','Annual',
            'Official poverty measure, all people, all races. Historical poverty table 2, first published row for each year.',[],pts,url)
    def annual():
        url='https://download.bls.gov/pub/time.series/ws/ws.data.1.AllData'
        pts={}
        for row in special('stops10',url).decode().splitlines()[1:]:
            fields=row.split()
            if fields and fields[0]=='WSU100' and fields[2]=='M13': pts[fields[1]+'-12-01']=int(fields[3])
        add('major_work_stoppages','Major work stoppages','WSU100','BLS','count','Work stoppages','Annual',
            'Number of work stoppages involving at least 1,000 workers beginning in the calendar year.',[],pts,'https://www.bls.gov/web/wkstp/annual-listing.htm')
    def unions():
        pts={}
        url='https://api.bls.gov/publicAPI/v2/timeseries/data/LUU0204899600'
        if not cache:
            old=json.loads((OUT/'union_membership.json').read_bytes())['rates']['reported']
            pts=unpack(old)
        for start in (range(1983,today.year+1,10) if cache else [today.year-8]):
            raw=special('union'+str(start),url+f'?startyear={start}&endyear={min(today.year,start+9)}')
            response=json.loads(raw)
            if response.get('status') != 'REQUEST_SUCCEEDED':
                raise ValueError('Union series unavailable')
            series=response['Results']['series'][0]
            if series['seriesID']!='LUU0204899600':raise ValueError('Union series mismatch')
            if not any(row['period']=='A01' for row in series['data']):
                raise ValueError('Missing union membership history')
            for row in series['data']:
                if row['period']=='A01': pts[row['year']+'-12-01']=float(row['value'])
        add('union_membership','Union membership rate','LUU0204899600','BLS · CPS','percent','Percent','Annual',
            'Union members as a percent of wage and salary workers. The 2025 annual average excludes October, when data were not collected.',[],pts,'https://www.bls.gov/news.release/union2.htm')
    for fn in [livingston,poverty,annual,unions]+([shadow] if cache else []):
        run(fn.__name__,fn)
    # The second audit. Each definition retains its original provider, units and link.
    for line in (ROOT/'tools/chart_series.txt').read_text(encoding='utf8').splitlines():
        code,name,provider,freq,unit,horizon,definition=line.split('|')
        def extra():
            key=code.lower()
            pts=data(code)
            if code=='MDSP':
                if cache:
                    old={t:float(v) for t,v in rows((cache/'mdlegacy').read_bytes())[1:] if t<'2005'}
                else:
                    h=json.loads((OUT/'mdsp.json').read_bytes())['rates']['reported']
                    old={label(FIRST+h['start']+i-2)+'-01':v for i,v in enumerate(h['values']) if v is not None and FIRST+h['start']+i<2005*12}
                pts={**old,**pts}
            freq_name={'W':'Weekly','M':'Monthly','Q':'Quarterly'}[freq]
            if code in households:
                add(key,name,code,provider,unit,horizon,freq_name,definition+' BEA NIPA Table 2.6, line 39.',[],pts,url=BEA_URL)
                return
            cite=f' {provider}, {name} [{code}], via FRED, Federal Reserve Bank of St. Louis.'
            if provider.startswith('National Association'):
                cite+=' Copyright © 2016 National Association of REALTORS®. FRED reprints with permission.'
            if freq=='W':cite+=' Mixed-frequency charts use the last observation of the month.'
            add(key,name,code,provider+' via FRED',unit,horizon,freq_name,definition+cite,[],pts)
        run(code,extra)
    def bis():
        pts=bis_prices(special)
        add('bis_cre','U.S. commercial property prices','WS_CPP','Bank for International Settlements','index_level',
            'Index, 2010=100','Quarterly','Bank for International Settlements, commercial property price statistics, all U.S. commercial properties. National sources and methods change over time.',
            ['BIS commercial real estate prices'],pts,'https://data.bis.org/topics/CPP')
    run('BIS CPP',bis)
    def sep():
        previous = api = None
        published = ''
        if not cache:
            old=json.loads((OUT/'fedtarmd.json').read_bytes())['rates']['reported']
            previous={label(FIRST+old['start']+i-2)+'-01':v for i,v in enumerate(old['values']) if v is not None}
            # The Board release used by the Okun calculator can precede FRED.
            release = ROOT/'automation/okun-sep.json'
            if release.exists():
                published = date.fromisoformat(json.loads(release.read_bytes())['date']).isoformat()
            if os.environ.get('FRED_API_KEY','').strip():
                from fred_download import api_result
                api = api_result
        pts, dots = sep_points(sep_date(), previous, published, data, special, api)
        add('fedtarmd','FOMC median year-end fed funds projection','FEDTARMD','Federal Reserve Board via ALFRED','percent',
            'Percent','Quarterly','Median projection of the federal funds rate at the end of each survey year, from quarter-end SEP vintages. No March 2020 SEP was released.',
            ['SEP median fed funds projection'],pts,'https://alfred.stlouisfed.org/series?seid=FEDTARMD')
        (OUT.parent/'sep-dots.json').write_bytes(encode(dots))
    run('SEP',sep)
    industries=json.loads((ROOT/'tools/jolts_industries.json').read_bytes())
    def jolts(kind,file,url):
        nonlocal jolts_month
        try:
            published=special(file,url).decode()
        except (OSError, UnicodeError):
            if cache: raise
            published=''
        ids = {industry:'JTS'+industry+'000000000'+kind for industry in industries}
        by_industry, invalid_series = jolts_industry_points(published, ids)
        codes = {i:'JTS'+(i if i.endswith('99') else i[:4])+kind for i in industries}
        recent = {}
        if not cache:
            latest = max((row['through'] for row in catalog.values() if row.get('source')=='BLS · JOLTS'), default='')
            newest = max(max(p,default='')[:7] for p in by_industry.values())
            jolts_month = max(jolts_month, latest, newest)
            # Bulk files can be valid but frozen. Probe the API even when the
            # national dashboard has yet to ingest the next monthly release.
            probe = label(idx(today.isoformat())-2)
            last = {ids[i]: max(p, default=catalog.get(codes[i].lower(), {}).get('through', ''))
                    for i, p in by_industry.items()}
            missing = [ids[k] for k,p in by_industry.items()
                       if ids[k] not in invalid_series and (not p or max(p)[:7] < max(jolts_month,probe))]
            for offset in range(0,len(missing),25):
                batch = missing[offset:offset+25]
                try:
                    recent.update(jolts_updates(batch, today.year, last, fetch))
                except Exception as exc:
                    print(f'::warning::JOLTS {kind} batch unavailable ({type(exc).__name__})')
                    issues.append(f'JOLTS {kind} batch {offset//25+1}')
            if recent:
                jolts_month = max(jolts_month, max(max(p)[:7] for p in recent.values()))
        def publish(industry):
            code=codes[industry]
            sid=ids[industry]
            if sid in invalid_series:
                raise ValueError('Invalid or duplicate JOLTS observation for ' + sid)
            pts=by_industry[industry]
            if cache and (cache/(code+'.csv')).exists():
                fresher=data(code)
                if max(fresher)>=max(pts,default=''):pts=fresher
            elif not cache:
                old = {}
                if code.lower() in catalog:
                    old=unpack(json.loads((OUT/(code.lower()+'.json')).read_bytes())['rates']['reported'])
                pts=merge_jolts(old,pts,recent.get(sid,{}),jolts_month)
            what='Job openings' if kind=='JOL' else 'Quits'
            name=industries[industry]
            add(code.lower(),what+' · '+name,code,'BLS · JOLTS','thousands','Thousands of positions' if kind=='JOL' else 'Thousands of quits',
                'Monthly',f'{what}, {name}, seasonally adjusted. BLS JOLTS {sid}. Openings are measured on the last business day. Quits are monthly flows.',
                [what+' in '+name,name+' '+what],pts,'https://data.bls.gov/timeseries/'+sid,group='JOLTS by industry')
        for industry in industries:
            run(ids[industry],lambda:publish(industry))
    run('JOLTS openings',lambda:jolts('JOL','jt2','https://download.bls.gov/pub/time.series/jt/jt.data.2.JobOpenings'))
    run('JOLTS quits',lambda:jolts('QUL','jt5','https://download.bls.gov/pub/time.series/jt/jt.data.5.Quits'))

    if len(catalog)<76 or len(catalog)<len(previous.get('series',[])):
        raise ValueError('Incomplete public catalog')
    check_histories(catalog, OUT)
    if not cache:
        # The grouped adapters run later. Check their freshness in the combined catalog.
        issues.extend(coverage_issues(catalog,OUT,today,bea,jolts_month,include_groups=False))
    write_manifest(catalog)
    if issues: raise SystemExit('Sources not refreshed: '+', '.join(issues))

if __name__=='__main__':
    build(None if sys.argv[1]=='--refresh' else Path(sys.argv[1]))
