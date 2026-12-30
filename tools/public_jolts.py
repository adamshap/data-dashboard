"""Seasonally adjusted JOLTS hires and layoffs by industry, levels and rates."""
from datetime import date
from functools import partial
import json
from pathlib import Path
import re

from chart_catalog import bls_recent, idx, label, merge_jolts
from public_sources import fetch


_FILES = {'HI': '3.Hires', 'LD': '6.LayoffsDischarges'}
_MEASURES = {
    'HIL': ('Hires', 'Thousands of hires', 'Monthly additions to payrolls, including rehires.'),
    'LDL': ('Layoffs and discharges', 'Thousands of layoffs and discharges',
            'Monthly separations initiated by the employer.'),
    'HIR': ('Hires rate', 'Percent', 'Monthly hires as a percentage of employment.'),
    'LDR': ('Layoffs and discharges rate', 'Percent',
            'Monthly layoffs and discharges as a percentage of employment.'),
}


def _bulk(filename, ids):
    """Keep only national, all-size, seasonally adjusted industry observations."""
    path = '/pub/time.series/jt/jt.data.' + filename
    try:
        raw = fetch('https://downloadt.bls.gov' + path, timeout=60)
    except OSError:
        raw = fetch('https://download.bls.gov' + path, timeout=60)
    series = {sid: [] for sid in ids}
    for line in raw.decode('utf-8-sig').splitlines():
        if not line.startswith('JTS'):
            continue
        fields = line.split()
        if len(fields) < 4 or fields[0] not in series:
            continue
        sid, year, period, value = fields[:4]
        if (re.fullmatch(r'\d{4}', year) and re.fullmatch(r'M(0[1-9]|1[0-2])', period)
                and value != '-'):
            series[sid].append((f'{year}-{period[1:]}-01', value))
    if not any(series.values()):
        raise ValueError('No JOLTS industry data in ' + filename)
    return series


def _updates(batch, year, last):
    # The API revises the preliminary month in the flat files as well as
    # providing new observations. The shared reader requests three years.
    recent = bls_recent(batch, year, fetch)
    # If a frozen file predates a January benchmark, cover the full five
    # previous years of seasonal revisions using the same 25-ID batches.
    release_year = int(max(max(p) for p in recent.values())[:4])
    older = [sid for sid in batch if int(last[sid][:4]) < release_year]
    if older:
        for end in range(year - 3, release_year - 6, -3):
            for sid, points in bls_recent(older, end, fetch).items():
                recent[sid].update(points)
    return recent


def _publish(add, code, name, sid, rows, recent, expected):
    bulk = {day: float(value) for day, value in rows}
    if len(bulk) != len(rows) or min(bulk, default='') != '2000-12-01':
        raise ValueError('Missing start or duplicate month for ' + sid)
    # API records arrive newest first. Keep the exported points chronological.
    points = dict(sorted(merge_jolts({}, bulk, recent, expected).items()))
    kind = sid[-3:]
    what, horizon, definition = _MEASURES[kind]
    aliases = [f'{what} in {name}', f'{name} {what}', sid]
    if kind == 'HIL':
        aliases.append(f'{name} hiring')
    elif kind == 'HIR':
        aliases.append(f'{name} hiring rate')
    elif kind == 'LDL':
        aliases.extend([f'{name} layoffs', f'layoffs in {name}'])
    else:
        aliases.extend([f'{name} layoff rate', f'{name} layoffs rate'])
    add(code.lower(), f'{what} · {name}', code, 'BLS · JOLTS',
        'percent' if kind.endswith('R') else 'thousands', horizon, 'Monthly',
        f'{what}, {name}, seasonally adjusted. BLS JOLTS {sid}. {definition}',
        aliases, points, 'https://data.bls.gov/timeseries/' + sid, group='JOLTS by industry')


def collect(add, run):
    industries = json.loads(Path(__file__).with_name('jolts_industries.json').read_bytes())
    series = {}
    for kind in _MEASURES:
        for industry, name in industries.items():
            sid = 'JTS' + industry + '000000000' + kind
            # Keep the six-digit composites distinct, e.g. 510099 vs 510000.
            code = 'JTS' + (industry if industry.endswith('99') else industry[:4]) + kind
            series[sid] = (code, name)

    bulk = {}
    for prefix, filename in _FILES.items():
        ids = [sid for sid in series if sid[-3:-1] == prefix]
        run('jolts_' + prefix.lower(), lambda: bulk.update(_bulk(filename, ids)))

    today = date.today()
    last = {sid: max(rows)[0] for sid, rows in bulk.items() if rows}
    expected = max(last.values(), default='')[:7]
    # As in chart_catalog, probe the API when bulk lags the normal release window.
    probe = max(expected, label(idx(today.isoformat()) - 2))
    pending = [sid for sid in series if sid in last and last[sid][:7] < probe]
    recent = {}
    for offset in range(0, len(pending), 25):
        batch = pending[offset:offset + 25]
        run(f'jolts_recent_{offset // 25 + 1}',
            lambda: recent.update(_updates(batch, today.year, last)))
    if recent:
        expected = max(expected, max(max(p) for p in recent.values())[:7])

    for sid, (code, name) in series.items():
        # A failed download or API batch was reported by run. Do not publish
        # a stale subset or drop observations from a previous successful build.
        if sid not in bulk or (sid in pending and sid not in recent):
            continue
        run(code.lower(), partial(_publish, add, code, name, sid, bulk[sid],
                                  recent.get(sid, {}), expected))
