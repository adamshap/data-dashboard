"""Seasonally adjusted JOLTS hires and layoffs by industry, levels and rates."""
from datetime import date
from functools import partial
import json
from pathlib import Path

from chart_catalog import idx, jolts_bulk_rows, jolts_updates, label, merge_jolts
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
    for sid, day, value in jolts_bulk_rows(raw.decode('utf-8-sig'), series):
        series[sid].append((day, value))
    if not any(series.values()):
        raise ValueError('No JOLTS industry data in ' + filename)
    return series


def _history(sid, rows, recent, expected):
    bulk = {day: float(value) for day, value in rows}
    if len(bulk) != len(rows) or min(bulk, default='') != '2000-12-01':
        raise ValueError('Missing start or duplicate month for ' + sid)
    return merge_jolts({}, bulk, recent, expected)


def _release(expected, sid, rows, recent):
    # Only complete histories can advance the release. _publish reports errors.
    try:
        points = _history(sid, rows, recent, '')
    except ValueError:
        return expected
    return max(expected, max(points)[:7])


def _publish(add, code, name, sid, rows, recent, expected):
    # API records arrive newest first. Keep the exported points chronological.
    points = dict(sorted(_history(sid, rows, recent, expected).items()))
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
    # A future observation must not set the release month for other industries.
    cutoff = today.isoformat()
    future = {sid for sid, day in last.items() if day > cutoff}
    expected = ''
    for sid, day in last.items():
        if day <= cutoff and day[:7] > expected:
            expected = _release(expected, sid, bulk[sid], {})
    # As in chart_catalog, probe the API when bulk lags the normal release window.
    probe = max(expected, label(idx(today.isoformat()) - 2))
    pending = [sid for sid in series if sid in last and last[sid][:7] < probe]
    recent = {}
    for offset in range(0, len(pending), 25):
        batch = pending[offset:offset + 25]
        run(f'jolts_recent_{offset // 25 + 1}',
            lambda: recent.update(jolts_updates(batch, today.year, last, fetch)))
    for sid, points in recent.items():
        latest = max(points)
        if latest > cutoff:
            future.add(sid)
        elif latest[:7] > expected:
            expected = _release(expected, sid, bulk[sid], points)

    def reject_future(sid):
        raise ValueError('Future JOLTS observation for ' + sid)

    for sid, (code, name) in series.items():
        # A failed download or API batch was reported by run. Do not publish
        # a stale subset or drop observations from a previous successful build.
        if sid not in bulk or (sid in pending and sid not in recent):
            continue
        if sid in future:
            run(code.lower(), partial(reject_future, sid))
            continue
        run(code.lower(), partial(_publish, add, code, name, sid, bulk[sid],
                                  recent.get(sid, {}), expected))
