"""Publish validated official PCE indexes and Dallas Fed inflation rates."""
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
import argparse
import hashlib
import json
import re
import tempfile
import urllib.request

import pandas as pd
from release_calendar import download_calendar, parse_calendar, decide, release_metadata

ROOT = Path(__file__).resolve().parents[1]
BEA = 'https://apps.bea.gov/national/Release/XLS/Underlying/Section2All_xls.xlsx'
DALLAS = 'https://www.dallasfed.org/~/media/documents/research/pce/pcehist'
# Official chain-type aggregate indexes, never sums/differences of indexes.
SERIES = [
    ('headline', 'Headline PCE', 'DPCERG', 'All personal consumption expenditures.'),
    ('core', 'Core PCE', 'DPCCRG', 'PCE excluding food and energy.'),
    ('goods', 'Goods', 'DGDSRG', 'All goods.'),
    ('core_goods', 'Core goods', 'IA000062', 'Goods excluding food and energy.'),
    ('services', 'Services', 'DSERRG', 'All services.'),
    ('core_services', 'Core services', 'IA000063', 'Services excluding energy; includes food services.'),
    ('durables', 'Durable goods', 'DDURRG', 'Goods generally lasting three years or longer.'),
    ('nondurables', 'Nondurable goods', 'DNDGRG', 'All nondurable goods, including food and energy goods.'),
    ('food', 'Food', 'DFXARG', 'Food and beverages purchased for off-premises consumption; excludes restaurants.'),
    ('energy', 'Energy', 'DNRGRG', 'Energy goods and services.'),
    ('housing', 'Housing', 'DHSGRG', 'Housing services, including tenant and owner-occupied rent; excludes utilities.'),
    ('health', 'Health care', 'DHLCRG', 'Health care services.'),
    ('market', 'Market-based PCE', 'DPCMRG', 'Market-based transactions; excludes most imputed transactions and nonprofit final consumption.'),
    ('market_core', 'Market-based core', 'DPCXRG', 'Market-based PCE excluding food and energy.'),
]
HORIZONS = {'monthly': (1, 1), 'annualized': (1, 12), 'three': (3, 4), 'six': (6, 2), 'year': (12, 1)}

def download(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'PCE-data-dashboard/1.0'})
    with urllib.request.urlopen(req, timeout=90) as response:
        raw = response.read()
    if not raw.startswith(b'PK'):
        raise ValueError('Source did not return an Excel workbook')
    return raw

def parse_bea(raw):
    frames = [pd.read_excel(BytesIO(raw), sheet_name=s, header=None) for s in ('U20304-M', 'U20404-M')]
    panel = {}
    published = re.search(r'Data published (\w+ \d+, \d{4})', str(frames[0].iloc[4, 0]))
    if not published:
        raise ValueError('BEA publication date missing')
    for frame in frames:
        header = frame.iloc[7]
        columns = [i for i, v in header.items() if re.fullmatch(r'\d{4}M\d{2}', str(v))]
        dates = pd.PeriodIndex([str(header[i]).replace('M', '-') for i in columns], freq='M')
        if not dates.equals(pd.period_range(dates[0], dates[-1], freq='M')):
            raise ValueError('BEA monthly dates have gaps or duplicates')
        for _, row in frame.iterrows():
            if isinstance(row[2], str) and row[2] in {s[2] for s in SERIES}:
                values = pd.Series(pd.to_numeric(row[columns], errors='coerce').values, index=dates, dtype=float)
                if values.iloc[-24:].isna().any() or (values.dropna() <= 0).any():
                    raise ValueError('Missing or invalid recent BEA price indexes: ' + row[2])
                if row[2] in panel and not panel[row[2]].equals(values):
                    raise ValueError('Conflicting BEA aggregate indexes')
                panel[row[2]] = values
    if set(panel) != {s[2] for s in SERIES}:
        raise ValueError('Missing required BEA aggregates')
    return panel, datetime.strptime(published[1], '%B %d, %Y').date().isoformat()

def rates(index):
    return {name: ((index / index.shift(lag)) ** exponent - 1) * 100 for name, (lag, exponent) in HORIZONS.items()}

def parse_dallas(raw):
    frame = pd.read_excel(BytesIO(raw), header=None)
    frame = frame.iloc[:, :4]
    frame.columns = ['date', 'annualized', 'six', 'year']
    frame['date'] = pd.to_datetime(frame.date, errors='coerce')
    frame = frame.dropna(subset=['date'])
    frame.index = pd.PeriodIndex(frame.date, freq='M')
    frame = frame.drop(columns='date').apply(pd.to_numeric, errors='coerce')
    frame = frame.dropna(how='all')
    if frame.index.has_duplicates or not frame.index.is_monotonic_increasing:
        raise ValueError('Invalid Dallas Fed monthly dates')
    if frame.iloc[-1].isna().any() or (frame.abs() > 100).any().any():
        raise ValueError('Invalid Dallas Fed latest rates')
    frame['monthly'] = ((1 + frame.annualized / 100) ** (1/12) - 1) * 100
    # Dallas supplies rounded 1-, 6-, 12-month annual rates. Do not invent a 3-month series.
    frame['three'] = float('nan')
    return frame

def clean(values):
    return [round(float(v), 6) if pd.notna(v) else None for v in values]

def run(force=False):
    now = datetime.now(timezone.utc)
    target = ROOT / 'data.json'
    previous = json.loads(target.read_text()) if target.exists() else None
    calendar = parse_calendar(download_calendar())
    gate = decide(calendar, previous['bea_through'] if previous else '1959-01', now)
    pending_dallas = previous and previous['dallas_through'] < gate.get('expected_month', '')
    if not force and not gate['run_update'] and not pending_dallas:
        print('No release is due; existing data are current.')
        return
    panel, published = parse_bea(download(BEA))
    last = str(panel['DPCERG'].index[-1])
    if last < gate.get('expected_month', '') or (previous and last < previous['bea_through']):
        raise ValueError('BEA workbook has not reached the expected release month; retry required')
    dates = panel['DPCERG'].index
    items = []
    export = pd.DataFrame({'date': dates.astype(str)})
    levels = pd.DataFrame({'date': dates.astype(str)})
    for key, label, code, definition in SERIES:
        values = rates(panel[code])
        items.append(dict(id=key, name=label, code=code, definition=definition, source='BEA', through=last,
                          rates={k: clean(v.reindex(dates)) for k, v in values.items()}))
        levels[key] = panel[code].values
        for name, data in values.items():
            export[key + '_' + name] = data.values
    # Preserve valid Dallas data if its server is temporarily unavailable, but alert the workflow.
    dallas_error = None
    try:
        dallas = parse_dallas(download(DALLAS))
        dlast = str(dallas.index[-1])
        if previous and dlast < previous['dallas_through']:
            raise ValueError('Dallas workbook regressed')
        item = dict(id='trimmed', name='Dallas Fed trimmed mean', code='', source='Dallas Fed', through=dlast,
                    definition='Dallas Fed trimmed mean PCE. Three-month rate unavailable. Monthly rate is derived from the published, rounded one-month annual rate.',
                    rates={k: clean(dallas[k].reindex(dates)) for k in HORIZONS})
    except Exception as exc:
        if not previous:
            raise
        dallas_error = type(exc).__name__ + ': ' + str(exc)
        old = next(s for s in previous['series'] if s['id'] == 'trimmed')
        item = {**old, 'rates': {k: clean(pd.Series(v, index=previous['dates']).reindex(dates.astype(str))) for k, v in old['rates'].items()}}
        dlast = previous['dallas_through']
    items.insert(2, item)
    for name, values in item['rates'].items():
        export['trimmed_' + name] = values
    content = dict(dates=dates.astype(str).tolist(), series=items, bea_through=last,
                   dallas_through=dlast, bea_release_date=published,
                   sources={'BEA': BEA, 'Dallas Fed': DALLAS})
    # Stable timestamp and files when the official sources have not changed.
    same = previous and all(previous.get(k) == v for k, v in content.items())
    if same:
        print('Sources unchanged; Dallas through ' + dlast)
    else:
        content['updated_at'] = now.isoformat()
        raw = (json.dumps(content, separators=(',', ':'), allow_nan=False) + '\n').encode()
        version = hashlib.sha256(raw).hexdigest()[:16]
        with tempfile.TemporaryDirectory() as tmp:
            stage = Path(tmp)
            (stage/'data.json').write_bytes(raw)
            export.to_csv(stage/'inflation.csv', index=False, float_format='%.6f')
            with pd.ExcelWriter(stage/'inflation.xlsx', engine='openpyxl') as writer:
                export.to_excel(writer, sheet_name='Inflation rates', index=False)
                levels.to_excel(writer, sheet_name='BEA price indexes', index=False)
                pd.DataFrame([{'indicator': s['name'], 'code': s['code'], 'source': s['source'], 'definition': s['definition']} for s in items]).to_excel(writer, sheet_name='Definitions', index=False)
                for sheet in writer.sheets.values():
                    sheet.freeze_panes = 'B2'
                    sheet.column_dimensions['A'].width = 15
            for name in ('data.json','inflation.csv','inflation.xlsx'):
                (ROOT/name).write_bytes((stage/name).read_bytes())
        (ROOT/'manifest.json').write_text(json.dumps({'version': version, 'bea_through': last, 'dallas_through': dlast})+'\n')
        print('Published BEA through ' + last + '; Dallas through ' + dlast)
    if dallas_error or dlast < last:
        raise RuntimeError('BEA published; Dallas pending, will retry: ' + (dallas_error or dlast))

if __name__ == '__main__':
    args = argparse.ArgumentParser()
    args.add_argument('--force', action='store_true')
    run(args.parse_args().force)
