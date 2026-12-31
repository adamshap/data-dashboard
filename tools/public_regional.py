"""Quarterly state GDP and personal income levels from BEA Regional Accounts."""
import csv
from functools import partial
from io import BytesIO, StringIO
import math
import re
from zipfile import ZipFile

from public_sources import STATES, fetch


# SQGDP1 line 2 is a quantity index. SQINC1 line 2 is population.
_TABLES = {
    'SQGDP1': ('SQGDP', 'State GDP', 'https://www.bea.gov/data/gdp/gdp-state',
               {'1': 'rgdp', '3': 'gdp'}),
    'SQINC1': ('SQINC', 'State personal income',
               'https://www.bea.gov/data/income-saving/personal-income-by-state',
               {'1': 'income', '3': 'pcpi'}),
}


def _read_table(raw, table):
    """Read just the summary file. BEA updates the year range in its filename."""
    with ZipFile(BytesIO(raw)) as archive:
        files = [name for name in archive.namelist()
                 if re.fullmatch(rf'(?:.*/)?{table}_+ALL_AREAS_\d{{4}}_\d{{4}}\.csv', name, re.I)]
        if len(files) != 1:
            raise ValueError(f'Expected one {table} all-areas file')
        data = archive.read(files[0]).decode('utf-8-sig')
    reader = csv.DictReader(StringIO(data), skipinitialspace=True)
    fields = reader.fieldnames or []
    if not {'GeoName', 'TableName', 'LineCode', 'Unit'} <= set(fields):
        raise ValueError(f'Missing {table} columns')
    dates = {}
    previous = None
    start = fields.index('Unit') + 1
    # DictReader silently keeps the last value for a repeated header.
    metadata = set(fields[:start])
    if len(metadata) != start:
        raise ValueError(f'Duplicate {table} metadata column')
    for column in fields[start:]:
        if column in metadata or column in dates:
            raise ValueError(f'Duplicate {table} quarter {column}')
        match = re.fullmatch(r'(\d{4}):Q([1-4])', column)
        if not match:
            raise ValueError(f'Invalid {table} quarter {column}')
        year, quarter = map(int, match.groups())
        period = year * 4 + quarter
        if previous is not None and period != previous + 1:
            raise ValueError(f'Discontinuous {table} calendar at {column}')
        previous = period
        # chart_catalog.add assigns the observation to the quarter-end month.
        dates[column] = f'{year:04}-{3 * quarter - 2:02}-01'
    if any(re.fullmatch(r'\d{4}:Q[1-4]', column) for column in metadata):
        raise ValueError(f'Unexpected {table} quarter before Unit')
    if not dates:
        raise ValueError(f'No {table} quarters')
    rows = {}
    geographies = {}
    for row in reader:
        # BEA marks Alaska and Hawaii with an asterisk in the income file.
        state = (row['GeoName'] or '').strip().rstrip(' *')
        line = (row['LineCode'] or '').strip().lstrip('0')
        if state in STATES.values():
            rows.setdefault((state, line), []).append(row)
        fips = (row.get('GeoFIPS') or '').strip()
        if fips.isdigit():
            fips = fips.lstrip('0') or '0'
        if state and fips:
            geographies.setdefault((fips, line), set()).add(state)
    # A repeated geographic code makes both names ambiguous for this line.
    for (_, line), states in geographies.items():
        if len(states) > 1:
            for state in states:
                rows.pop((state, line), None)
    return dates, rows


def _points(row, dates, measure, abbr):
    # Permit BEA backfills while rejecting any loss of known history.
    first = {'rgdp': 2005, 'gdp': 2005, 'pcpi': 2010,
             'income': 1950 if abbr in ('AK', 'HI') else 1948}[measure]
    points = {}
    for column, day in dates.items():
        value = row[column]
        if value == '(NA)' and not points:
            continue
        number = float(value)
        if not math.isfinite(number) or number <= 0:
            raise ValueError(f'Invalid level at {column}')
        points[day] = number
    if not points or min(points) > f'{first}-01-01':
        raise ValueError(f'Incomplete {measure} history for {abbr}')
    return points


def _publish(add, table, line, state, abbr, dates, rows):
    _, group, url, measures = _TABLES[table]
    measure = measures[line]
    matches = rows.get((state, line), [])
    if len(matches) != 1:
        raise ValueError(f'Expected one {table} line {line} for {state}')
    row = matches[0]
    if row['TableName'] != table or None in row or None in row.values():
        raise ValueError(f'Unexpected {table} row for {state}')
    units = row['Unit'].strip()
    place = 'the ' + state if abbr == 'DC' else state
    if measure == 'rgdp':
        label = 'real GDP'
        expected = r'Millions of chained \d{4} dollars'
        description = f'Inflation-adjusted gross domestic product of all industries in {place}'
        aliases = [f'real GDP in {place}', f'real GDP of {place}', f'{abbr} real GDP',
                   f'{state} real gross domestic product', f'{state} real gross state product',
                   abbr + 'RQGSP']
    elif measure == 'gdp':
        label = 'nominal GDP'
        expected = 'Millions of current dollars'
        description = f'Current-dollar gross domestic product of all industries in {place}'
        aliases = [f'{state} GDP', f'GDP in {place}', f'GDP of {place}', f'{abbr} GDP',
                   f'{abbr} nominal GDP', f'nominal GDP in {place}',
                   f'{state} gross domestic product', f'{state} gross state product',
                   abbr + 'NQGSP']
    elif measure == 'income':
        label = 'personal income'
        expected = 'Millions of dollars'
        description = f'Total current-dollar personal income of residents of {place}'
        aliases = [f'{state} total personal income', f'personal income in {place}',
                   f'{abbr} personal income', abbr + 'OTOT']
    else:
        label = 'per capita personal income'
        expected = 'Dollars'
        description = f'Current-dollar personal income of residents of {place} divided by midquarter population'
        aliases = [f'{state} per capita income', f'{state} income per capita',
                   f'{state} personal income per capita', f'per capita personal income in {place}',
                   f'{abbr} per capita income', f'{abbr} per capita personal income']
    if not re.fullmatch(expected, units):
        raise ValueError(f'Unexpected {table} line {line} units: {units}')
    if abbr == 'DC':
        aliases.append(f'Washington DC {label}')
        if measure == 'gdp':
            aliases.append('Washington DC GDP')
        if measure == 'pcpi':
            aliases.append('Washington DC per capita income')
    unit = 'dollars' if measure == 'pcpi' else 'usd_millions'
    horizon = 'Dollars per person' if measure == 'pcpi' else units
    add(f'state_{measure}_{abbr.lower()}', f'{state} {label}', f'{table}-{line}-{abbr}',
        'BEA · Regional Economic Accounts', unit, horizon + ', SAAR', 'Quarterly',
        f'{description}, seasonally adjusted at an annual rate. BEA {table}, line {line}.',
        aliases, _points(row, dates, measure, abbr), url=url, group=group)


def collect(add, run):
    """Fetch each bulk archive once and isolate failures by table and series."""
    def collect_table(table):
        archive, _, _, measures = _TABLES[table]
        raw = fetch(f'https://apps.bea.gov/regional/zip/{archive}.zip', timeout=60)
        dates, rows = _read_table(raw, table)
        for abbr, state in STATES.items():
            for line, measure in measures.items():
                run(f'state_{measure}_{abbr.lower()}',
                    partial(_publish, add, table, line, state, abbr, dates, rows))

    for table in _TABLES:
        run(table.lower(), partial(collect_table, table))
