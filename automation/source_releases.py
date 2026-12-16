"""Provider-reported publication/update dates, bound to the displayed data period.

Never substitute HTTP Last-Modified, retrieval time, or a future scheduled date.
Missing/changed source markup leaves the date unavailable and retries next run.
The one exception is Zillow, which states no publication date anywhere a script
can read: its data file's own posting time is shown, labelled "File posted".
"""
from concurrent.futures import ThreadPoolExecutor
from csv import reader as csv_rows
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from io import BytesIO
import json
import re
import urllib.request
from urllib.parse import urljoin

MONTHS = 'January February March April May June July August September October November December'.split()
MONTH_PATTERN = r'(?:' + '|'.join(MONTHS) + r')'
DAY = MONTH_PATTERN + r'\s+\d{1,2},?\s+\d{4}'


def text(raw):
    raw = re.sub(r'<(script|style)\b[^>]*>.*?</\1>', '', raw, flags=re.S | re.I)
    return re.sub(r'\s+', ' ', unescape(re.sub(r'<[^>]+>', ' ', raw))).strip()


def match(pattern, value):
    found = re.search(pattern, value, re.I)
    if not found:
        raise ValueError('Publication-date markup or data period changed')
    return found.group(1)


def day(value):
    value = value.replace('’', "'").replace('\ufffd', "'").replace('.', '')
    for fmt in ('%B %d, %Y', '%B %d %Y', '%b %d, %Y', '%b %d %Y', '%d %b \'%y', '%m/%d/%Y', '%Y-%m-%d'):
        try:
            return datetime.strptime(value.strip(), fmt).date().isoformat()
        except ValueError:
            pass
    raise ValueError('Unrecognized publication date')


def period_in(value):
    found = re.search(r'\b(' + MONTH_PATTERN + r')\s+(20\d\d)\b', value, re.I)
    if not found:
        raise ValueError('Source observation month missing')
    return f'{found[2]}-{MONTHS.index(found[1].title()) + 1:02}'


def release_key(s):
    if s['source'] == 'Cleveland Fed':
        return 'Cleveland Fed · PCE' if s['id'] == 'median_pce' else 'Cleveland Fed · CPI'
    return s['source']


def period_key(s):
    return s.get('source_period') or s.get('source_as_of') or s['through']


def due(state, now):
    try:
        return now - datetime.fromisoformat(state['release_dates_checked_at']) >= timedelta(hours=6)
    except (KeyError, ValueError, TypeError):
        return True


def download(url):
    request = urllib.request.Request(url, headers={'User-Agent': 'Inflation-data-dashboard/1.0', 'Cache-Control': 'no-cache'})
    with urllib.request.urlopen(request, timeout=25) as response:
        return response.read()


def file_posting(url):
    """One data file and the time its host says it was posted."""
    request = urllib.request.Request(url, headers={'User-Agent': 'Inflation-data-dashboard/1.0', 'Cache-Control': 'no-cache'})
    with urllib.request.urlopen(request, timeout=25) as response:
        return response.read(), response.headers.get('Last-Modified')


def record(at, period, kind, url, now):
    parsed = date.fromisoformat(at)
    # A publication may follow its reference period, but cannot predate it.
    start = period[:4] + '-' + (f'{int(period[-1])*3-2:02}' if ' Q' in period else period[5:7]) + '-01'
    if parsed > now.date() or parsed < date.fromisoformat(start):
        raise ValueError('Future publication date or date before observation period')
    return {'date': at, 'period': period, 'kind': kind, 'url': url}


def apply_ppi_dates(snapshot, history, now=None):
    """Use the dated first print even when the news page or FRED times out."""
    now = now or datetime.now(timezone.utc)
    groups = {}
    for series in snapshot['series']:
        if series['source'] != 'BLS \u00b7 Producer prices':
            continue
        period = period_key(series)
        groups.setdefault(period, []).append(series)
    for period, rows in groups.items():
        observed = history.get('ppi', {}).get(period)
        if not observed or observed[0] > now.date().isoformat():
            continue
        release = record(observed[0], period, 'Released', 'https://www.bls.gov/news.release/ppi.htm', now)
        if len(groups) == 1:
            snapshot.setdefault('source_releases', {})[rows[0]['source']] = release
        else:
            for series in rows:
                snapshot.setdefault('series_releases', {})[series['id']] = release


def collect(content, previous=None, fetch=download, now=None, *, ppi_dates=None, posted=file_posting):
    now = now or datetime.now(timezone.utc)
    previous = previous or {}
    groups = {}
    for s in content['series']:
        groups.setdefault(release_key(s), []).append(s)
    if content.get('recessions'):
        groups['NBER recession dates / FRED'] = [{'through': content['recessions']['through']}]

    def get(url):
        return fetch(url).decode('utf-8-sig', errors='replace')

    def source(k, s):
        period = period_key(s)
        through = s['through']
        kind = 'Updated'
        if k == 'BLS \u00b7 Producer prices' and ppi_dates and period in ppi_dates:
            return record(ppi_dates[period][0], period, 'Released', 'https://www.bls.gov/news.release/ppi.htm', now)
        if k == 'BEA':
            return record(content['bea_release_date'], period, 'Released', 'https://www.bea.gov/news/schedule', now)
        if k == 'Dallas Fed':
            url = 'https://www.dallasfed.org/research/pce'
            body = text(get(url)).split('Latest update:', 1)[1]
            short = match(r'^\s*([A-Za-z]+\.?\s+\d{1,2})', body)
            observed = period_in(body)
            # Month/day lacks a year. Only use the latest past occurrence within
            # 90 days and require the source's reference month to match.
            candidates = []
            for year in (now.year - 1, now.year):
                at = date.fromisoformat(day(short + ', ' + str(year)))
                if timedelta(0) <= now.date() - at <= timedelta(days=90):
                    candidates.append(at.isoformat())
            if observed != through or len(candidates) != 1:
                raise ValueError('Dallas date/reference month is ambiguous')
            at = candidates[0]
        elif k == 'BEA · GDP release':
            # The official NIPA workbook binds its publication date directly to
            # the exact quarterly indexes downloaded, including revisions.
            url = 'https://apps.bea.gov/national/Release/XLS/Survey/Section1All_xls.xlsx'
            at = s['source_release_date']
            kind = 'Released'
        elif k == 'U.S. Treasury · Breakeven inflation curve':
            url = s['source_url']
            at = s['source_release_date']
            kind = 'Workbook modified'
        elif k == 'U.S. Treasury · Nominal/TIPS spreads':
            url = s['source_url']
            at = s['source_release_date']
        elif k == 'Cleveland Fed expectations':
            url = 'https://www.clevelandfed.org/our-research/indicators-and-data/inflation-expectations'
            body = text(get(url))
            at = day(match(r'Last updated\s+(' + DAY + ')', body))
            # Model dates denote the publication month, not the previous CPI month.
            if at[:7] != through:
                raise ValueError('Cleveland model release is for a different month')
        elif k.startswith('Cleveland Fed'):
            url = 'https://www.clevelandfed.org/indicators-and-data/' + ('median-pce-inflation' if k.endswith('PCE') else 'median-cpi')
            body = text(get(url))
            observed = period_in(match(r'Latest Numbers(.*?)Update Schedule', body))
            at = day(match(r'Last updated\s+(' + DAY + ')', body))
            if observed != through:
                raise ValueError('Cleveland release is for a different month')
        elif k in ('Atlanta Fed', 'Atlanta Fed BIE'):
            url = 'https://www.atlantafed.org/data/research-data'
            alias = 'CPI' if k == 'Atlanta Fed' else 'BIE'
            rows = [v for v in json.loads(get(url))['ResearchData'] if v['IconAlias'] == alias]
            name = rows[0]['Name'] if len(rows) == 1 else ''
            if k == 'Atlanta Fed BIE' and rows:
                # The API omits the year in "November data"; its explicit
                # publication timestamp supplies that year (never today's year).
                name = re.sub(r'\bdata\b', rows[0]['UpdatedDate'][:4], name)
            if len(rows) != 1 or period_in(name) != through:
                raise ValueError('Atlanta release is for a different month')
            at = rows[0]['UpdatedDate'][:10]
            url = ('https://www.atlantafed.org/en/research-and-data/data/sticky-price-cpi' if alias == 'CPI'
                   else 'https://www.atlantafed.org/research-and-data/surveys/business-inflation-expectations')
        elif k == 'SF Fed':
            url = 'https://www.frbsf.org/research-and-insights/data-and-indicators/cyclical-and-acyclical-core-pce-inflation/'
            raw = get(url)
            # Ignore stale SEO description/dateModified and use the visible note.
            body = text(raw.split('<h1', 1)[1])
            at = day(match(r'Updated\s+(\d{1,2}/\d{1,2}/\d{4})', body))
            csv = get('https://www.frbsf.org/wp-content/uploads/cyclical_acyclical_data_chart_1.csv')
            months = re.findall(r'(20\d\d)m(\d{1,2}),', csv)
            if not months or f'{months[-1][0]}-{int(months[-1][1]):02}' != through:
                raise ValueError('SF release is for a different month')
        elif k == 'Survey of Consumer Expectations, New York Fed':
            base = 'https://www.newyorkfed.org'
            links = re.findall(r'href="(/newsevents/news/research/\d{4}/\d{8}(?:\.html)?)"', get(base + '/microeconomics/sce'))
            if not links:
                raise ValueError('SCE press release link missing')
            url = base + links[0]
            body = text(get(url))
            observed = period_in(match(r'today released\s+(?:the\s+)?(' + MONTH_PATTERN + r'\s+\d{4})', body))
            if observed != through:
                raise ValueError('SCE release is for a different month')
            at = day(match(r'Press Release.*?(' + DAY + ')', body))
            kind = 'Released'
        elif k == 'New York Fed MCT':
            url = 'https://www.newyorkfed.org/medialibrary/Research/Interactives/Data/mct/mct-chart-meta-content.json'
            meta = json.loads(get(url))['--#mct']
            if period_in(meta['chart-update-note']) != through:
                raise ValueError('MCT release is for a different month')
            at = day(match('(' + DAY + ')', meta['chart-latest-release']))
            kind = 'Released'
        elif k == 'Philadelphia Fed SPF':
            year, quarter = period.split(' Q')
            url = f'https://www.philadelphiafed.org/surveys-and-data/real-time-data-research/spf-q{quarter}-{year}'
            raw = get(url)
            at = day(text(match(r'<[^>]+itemprop="datePublished"[^>]*>(.*?)</', raw)))
            kind = 'Released'
        elif k == 'Michigan Surveys of Consumers':
            # Calendar dates are accepted only after the official home page says
            # the corresponding prelim/final results have actually been published.
            url = 'https://data.sca.isr.umich.edu/survey-info.php'
            home = text(get('https://www.sca.isr.umich.edu/'))
            result = re.search(r'(Final|Preliminary) Results for (' + MONTH_PATTERN + r'\s+\d{4})', home)
            if not result or period_in(result[2]) != through:
                raise ValueError('Michigan results are for a different month')
            raw = get(url)
            link = match(r'href=["\']([^"\']+)["\'][^>]*>\s*' + through[:4] + r' Release Dates', raw)
            url = urljoin(url, link)
            from pypdf import PdfReader
            calendar = ' '.join(p.extract_text() for p in PdfReader(BytesIO(fetch(url))).pages)
            label = 'Final' if result[1] == 'Final' else 'Prelim'
            month = MONTHS[int(through[5:7]) - 1]
            found = match(r'(' + MONTH_PATTERN + r'\s+\d{1,2})\s+' + month + r'\s+' + label, calendar)
            at = day(found + ', ' + through[:4])
            kind = 'Released · ' + label.lower()
        elif k in ('Supply & demand dashboard', 'Lansing and Shapiro / SF Fed'):
            repo = 'supply-demand-webapp' if k.startswith('Supply') else 'ismi-webapp'
            url = f'https://adamshap.github.io/{repo}/data-update.json'
            meta = json.loads(get(url))
            if meta['data_through'] != through:
                raise ValueError('Upstream dashboard metadata is for a different month')
            # Dashboard publication, not the BEA release timestamp.
            from zoneinfo import ZoneInfo
            at = datetime.fromisoformat(meta['dashboard_updated_at']).astimezone(ZoneInfo('America/New_York')).date().isoformat()
        elif k in ('BLS via FRED', 'BLS · CPI breadth', 'BLS · CPI contributions', 'BLS · Producer prices', 'BLS · Import prices'):
            page, heading, code = {
                'BLS via FRED': ('cpi', 'CONSUMER PRICE INDEX', 'CPIAUCSL'),
                'BLS · CPI breadth': ('cpi', 'CONSUMER PRICE INDEX', 'CPIAUCSL'),
                'BLS · CPI contributions': ('cpi', 'CONSUMER PRICE INDEX', 'CPIAUCSL'),
                'BLS · Producer prices': ('ppi', 'PRODUCER PRICE INDEXES', 'PPIFIS'),
                'BLS · Import prices': ('ximpim', r'(?:U\.S\.\s+)?IMPORT AND EXPORT PRICE INDEXES', 'IR'),
            }[k]
            url = 'https://www.bls.gov/news.release/' + page + '.htm'
            try:
                body = text(get(url))
                if period_in(match(heading + r'\s*[-–]\s*(' + MONTH_PATTERN + r'\s+\d{4})', body)) != period:
                    raise ValueError('BLS release is for a different month')
                at = day(match(r'embargoed until.*?(' + DAY + ')', body))
                kind = 'Released'
            except Exception:
                # FRED's posting date is useful but must not be called a BLS
                # publication date. The UI keeps that distinction explicit.
                url = 'https://fred.stlouisfed.org/series/' + code
                raw = get(url)
                if match(r'id="coed" value="(\d{4}-\d{2})-\d{2}"', raw) != period:
                    raise ValueError('FRED release is for a different month')
                at = day(text(match(r'class="series-meta-updated-date">([^<]+)', raw)))
                kind = 'FRED updated'
        elif k in ('St. Louis Fed / FRED', 'NBER recession dates / FRED', 'St. Louis Fed · Price pressures'):
            code = 'STLPPM' if k == 'St. Louis Fed · Price pressures' else 'T5YIE' if k.startswith('St.') else 'USREC'
            url = 'https://fred.stlouisfed.org/series/' + code
            raw = get(url)
            observed = match(r'id="coed" value="(\d{4}-\d{2}-\d{2})"', raw)
            if (observed if len(period) == 10 else observed[:7]) != period:
                raise ValueError('FRED posting is for a different observation date')
            at = day(text(match(r'class="series-meta-updated-date">([^<]+)', raw)))
            kind = 'FRED updated'
        elif k == 'Zillow':
            # Zillow's research page refuses scripts and the file states no
            # publication date. Keep the first posting seen for a data month:
            # the file is re-uploaded without a new month of rents.
            old = previous.get(k)
            if old and old['kind'] == 'File posted' and old['period'] == period:
                return old
            url = content['sources'][k]
            raw, stamp = posted(url)
            rows = csv_rows(raw.decode('utf-8-sig').splitlines())
            header = next(rows)
            national = [row for row in rows if row[header.index('RegionName')] == 'United States']
            months = [name[:7] for name, value in zip(header, national[0]) if re.fullmatch(r'\d{4}-\d{2}-\d{2}', name) and value] if len(national) == 1 else []
            if not months or months[-1] != through:
                raise ValueError('Zillow file is for a different month')
            if not stamp:
                raise ValueError('Zillow file has no posting time')
            from zoneinfo import ZoneInfo
            at = parsedate_to_datetime(stamp).astimezone(ZoneInfo('America/New_York')).date().isoformat()
            kind = 'File posted'
        else:
            raise ValueError('No verified release-date source')
        return record(at, period, kind, url, now)

    def task(kv):
        key, members = kv
        try:
            if len({period_key(s) for s in members}) != 1:
                raise ValueError('Source series have different vintages')
            if key == 'BEA · GDP release' and len({s.get('source_release_date') for s in members}) != 1:
                raise ValueError('BEA quarterly series have different publication dates')
            candidate = source(key, members[0])
            old = previous.get(key)
            # Preserve a verified original release date when a later check can
            # only confirm the identical FRED posting date for the same period.
            if old and old['kind'].startswith('Released') and candidate['kind'] == 'FRED updated' and old['period'] == candidate['period'] and old['date'] == candidate['date']:
                candidate = old
            return key, candidate, None
        except Exception as exc:
            old = previous.get(key)
            # Retain verified metadata only for the exact same data period.
            if not old or any(old['period'] != period_key(s) for s in members):
                old = None
            return key, old, f'{key}: {exc}'

    records, errors = {}, []
    with ThreadPoolExecutor(max_workers=6) as pool:
        for key, value, error in pool.map(task, groups.items()):
            if value:
                records[key] = value
            if error:
                errors.append(error)
    return records, errors
