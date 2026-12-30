"""Regional and local CPI-U from the BLS CU flat files, in published index levels.

https://download.bls.gov/pub/time.series/cu/cu.txt describes the partitions and periods.
https://www.bls.gov/cpi/additional-resources/geographic-revision-2018.htm describes
the changes in geography and publication frequency. Never splice area codes.
"""
import csv
from io import BytesIO, StringIO
import math
import re
from urllib.request import Request

from public_sources import fetch


_ROOT = 'https://download.bls.gov/pub/time.series/cu/'
_REGIONS = ('NorthEast', 'NorthCentral', 'South', 'West')

# Short search names. The series catalog supplies the full BLS geography and base.
_AREAS = {
    '0100': 'Northeast', '0110': 'New England', '0120': 'Middle Atlantic',
    '0200': 'Midwest', '0230': 'East North Central', '0240': 'West North Central',
    '0300': 'South', '0350': 'South Atlantic', '0360': 'East South Central',
    '0370': 'West South Central',
    '0400': 'West', '0480': 'Mountain', '0490': 'Pacific',
    'S11A': 'Boston', 'S12A': 'New York', 'S12B': 'Philadelphia',
    'S23A': 'Chicago', 'S23B': 'Detroit', 'S24A': 'Minneapolis', 'S24B': 'St. Louis',
    'S35A': 'Washington DC', 'S35B': 'Miami', 'S35C': 'Atlanta', 'S35D': 'Tampa',
    'S35E': 'Baltimore', 'S37A': 'Dallas', 'S37B': 'Houston',
    'S48A': 'Phoenix', 'S48B': 'Denver', 'S49A': 'Los Angeles', 'S49B': 'San Francisco',
    'S49C': 'Riverside', 'S49D': 'Seattle', 'S49E': 'San Diego',
    'S49F': 'Urban Hawaii', 'S49G': 'Urban Alaska',
}
for _n in range(1, 5):
    _region = _AREAS[f'0{_n}00']
    _AREAS[f'S{_n}00'] = f'{_region} size class A'
    _AREAS[f'N{_n}00'] = f'{_region} size class B/C'

# These geographies ceased publication. Keep their histories available separately
# from the refreshable catalog, whose freshness checks require new observations.
_DISCONTINUED = {
    'A104': 'Pittsburgh', 'A210': 'Cleveland', 'A212': 'Milwaukee',
    'A213': 'Cincinnati', 'A214': 'Kansas City', 'A311': 'Washington-Baltimore',
    'A421': 'Los Angeles-Riverside-Orange County', 'A425': 'Portland-Salem',
    'D200': 'Midwest size class D', 'D300': 'South size class D',
}
_ALSO = {
    '0120': ('Mid Atlantic',), 'S12A': ('NYC', 'New York City'),
    'S12B': ('Philly',), 'S24A': ('Minneapolis St Paul', 'Twin Cities'),
    'S35A': ('DC',), 'S35D': ('Tampa Bay',), 'S37A': ('Dallas Fort Worth', 'DFW'),
    'S49A': ('LA',), 'S49B': ('SF', 'San Francisco Bay Area', 'Bay Area'),
    'S49C': ('Inland Empire',), 'A425': ('Portland',),
}
_ITEMS = {
    'SA0': ('', 'All items', 'CPI'),
    'SA0L1E': ('_core', 'Core', 'core CPI'),
    'SAH1': ('_shelter', 'Shelter', 'shelter CPI'),
    'SEHA': ('_rent', 'Rent of primary residence', 'rent CPI'),
    'SEHC': ('_oer', 'Owners’ equivalent rent', 'OER'),
}
# Only add lower-frequency companions where BLS published entire years missing
# from the regular series. Tampa also has annual-only observations from 1987.
_HALF_YEAR = {'S24A', 'S24B', 'S35C', 'S35D', 'S48A', 'S48B', 'S49D', 'S49E',
              'S49F', 'S49G', 'A104', 'A212', 'A213', 'A214', 'A425'}


def _download(filename):
    # BLS returns HTTP 403 for the default urllib user agent.
    request = Request(_ROOT + filename, headers={
        'User-Agent': 'Mozilla/5.0 (compatible; EconHeatmap public series refresh; +https://econheatmap.org/)'})
    return fetch(request, timeout=60)


def _catalog(raw):
    rows = csv.DictReader(StringIO(raw.decode('utf-8-sig')), delimiter='\t')
    rows.fieldnames = [name.strip() for name in rows.fieldnames or []]
    required = {'series_id', 'area_code', 'item_code', 'seasonal', 'periodicity_code',
                'base_period', 'series_title', 'begin_year', 'begin_period', 'end_year', 'end_period'}
    if not required.issubset(rows.fieldnames):
        raise ValueError('Unexpected BLS CU catalog header')
    result = {}
    for row in rows:
        code = row['series_id'].strip()
        if code.startswith(('CUUR', 'CUUS')) and code[8:] in _ITEMS:
            if code in result:
                raise ValueError(f'Duplicate BLS metadata for {code}')
            result[code] = row
    if not result:
        raise ValueError('Empty BLS CU catalog')
    return result


def _partition(raw, codes):
    """Read each bulk file once and leave value checks to individual run calls."""
    data = {code.encode('ascii'): [] for code in codes}
    rows = BytesIO(raw)
    if next(rows, b'').split()[:4] != [b'series_id', b'year', b'period', b'value']:
        raise ValueError('Unexpected BLS CU data header')
    for row in rows:
        code, _, rest = row.partition(b'\t')
        selected = data.get(code.strip())
        if selected is not None:
            selected.append(rest)
    return {code.decode('ascii'): values for code, values in data.items()}


def _points(rows, meta, frequency):
    """CUUR M13 and CUUS S03 are annual averages, never December readings."""
    points = {}
    periods = set()
    for raw in rows:
        year, period, value, *_ = raw.decode('ascii').strip('\r\n').split('\t')
        year, period, value = year.strip(), period.strip(), value.strip()
        stamp = year + period
        if not re.fullmatch(r'\d{4}(M0[1-9]|M1[0-3]|S0[1-3])', stamp):
            raise ValueError(f'Invalid BLS period {stamp}')
        if (period[0] == 'M') != (frequency == 'Monthly') or stamp in periods:
            raise ValueError(f'Unexpected or duplicate BLS period {stamp}')
        periods.add(stamp)
        if (period in ('M13', 'S03')) != (frequency == 'Annual'):
            continue
        if value in ('-', ''):  # e.g. October 2025, footnote X
            continue
        level = float(value)
        if not math.isfinite(level) or level <= 0:
            raise ValueError(f'Invalid BLS index level for {stamp}')
        month = {'S01': '06', 'S02': '12', 'S03': '12'}.get(period, period[1:])
        points[f'{year}-{month}-01'] = level
    # Check source bounds including any annual rows, even when not plotted.
    if (not points or min(periods) != meta['begin_year'] + meta['begin_period']
            or max(periods) != meta['end_year'] + meta['end_period']):
        raise ValueError('BLS observations do not span the published series')
    return points


def _aliases(area, place, item, code, frequency):
    term = _ITEMS[item][2]
    if frequency != 'Monthly':
        return [f'{place} {term} {frequency.lower()}', code]
    names = (place, *_ALSO.get(area, ()))
    result = [code]
    for name in names:
        result.extend((f'{name} {term}', f'{term} {name}'))
    if item == 'SA0':
        result.extend((f'{place} all items CPI', f'{place} CPI-U'))
    elif item == 'SEHC':
        result.extend((f"{place} owners' equivalent rent", f'{place} OER CPI'))
    else:
        result.append(f'{place} CPI {term.split()[0]}')
    return result


def _publish(add, key, area, place, item, code, frequency, meta, rows):
    if (meta['area_code'] != area or meta['item_code'] != item or
            meta['seasonal'] != 'U' or meta['periodicity_code'] != code[3] or
            not meta['base_period'].strip() or not meta['series_title'].strip()):
        raise ValueError(f'Unexpected BLS series metadata for {code}')
    points = _points(rows, meta, frequency)
    horizon = 'Index, ' + meta['base_period'].strip().title().replace('1982-84', '1982–84')
    name = f'{place} CPI-U, {_ITEMS[item][1]}'
    definition = meta['series_title'].strip() + '. '
    if frequency == 'Monthly':
        # Chart Genie packs these on a monthly grid. Detect the current cycle
        # per item, since local shelter/rent can be monthly even in bimonthly areas.
        recent = [int(day[:4]) * 12 + int(day[5:7]) for day in sorted(points)[-12:]]
        parity = {month % 2 for month in recent}
        # Allow missing releases, but require most intervals to be two months.
        pairs = sum(b - a == 2 for a, b in zip(recent, recent[1:]))
        if (area not in _DISCONTINUED and len(recent) == 12 and len(parity) == 1
                and pairs >= 6):
            cycle = 'odd' if 1 in parity else 'even'
            name += ' (bimonthly)'
            definition += f'Bimonthly ({cycle} months) in recent years. '
        definition += 'Only published months are shown.'
        if area in _HALF_YEAR:
            definition += ' Separate semiannual averages cover additional years.'
    elif frequency == 'Semiannual':
        name += ' (semiannual average)'
        definition += 'BLS half-year averages shown in June and December.'
    else:
        name += ' (annual average)'
        definition += 'BLS calendar-year averages (S03).'
    if area in _DISCONTINUED:
        name += ' (discontinued)'
    display_code = code + ' S03' if frequency == 'Annual' else code
    add(key, name, display_code, 'BLS · CPI-U', 'index_level', horizon, frequency,
        definition, _aliases(area, place, item, display_code, frequency), points,
        url='https://data.bls.gov/timeseries/' + code, group='Regional and local CPI')


def _series(areas):
    for area, place in areas.items():
        slug = re.sub('[^a-z0-9]+', '_', place.lower().replace('.', '').replace('/', ''))
        for item, (suffix, _, _) in _ITEMS.items():
            key = 'local_cpi_' + slug + suffix
            yield key, area, place, item, 'CUUR' + area + item, 'Monthly'
            if area in _HALF_YEAR:
                yield key + '_semiannual', area, place, item, 'CUUS' + area + item, 'Semiannual'
            if area == 'S35D':
                yield key + '_annual', area, place, item, 'CUUS' + area + item, 'Annual'


def _collect(add, run, areas):
    catalog = {}
    run('local_cpi_catalog', lambda: catalog.update(_catalog(_download('cu.series'))))
    if not catalog:
        return
    # Area codes use the second character for Census region. Files 3–6
    # contain the older A codes, 7–10 contain all other regional geographies.
    for i, region in enumerate(_REGIONS, 1):
        for older, file_id in ((False, f'{6+i}.Other'), (True, f'{2+i}.Asize')):
            subset = {a: p for a, p in areas.items() if a[1] == str(i) and a.startswith('A') == older}
            if not subset:
                continue
            specs = list(_series(subset))
            filename = f'cu.data.{file_id}{region}'
            data = {}
            run('local_cpi_bulk_' + region.lower() + ('_legacy' if older else ''),
                lambda: data.update(_partition(_download(filename), {s[4] for s in specs})))
            if not data:
                continue
            for spec in specs:
                key, _, _, _, code, _ = spec
                run(key, lambda: _publish(add, *spec, catalog[code], data[code]))


def collect(add, run):
    """Refresh the current BLS geographies."""
    _collect(add, run, _AREAS)


def collect_discontinued(add, run):
    """For historical imports only. These series have fixed end dates."""
    _collect(add, run, _DISCONTINUED)
