"""Refresh the monthly BEA compensation level used by Chart Genie."""
import csv
from datetime import date, datetime
from io import StringIO
import json
import math
from pathlib import Path
from urllib.request import Request

from fred_download import read as read_source

ROOT = Path(__file__).resolve().parents[1]
DESTINATION = ROOT / 'assets/briefing-compensation.json'
URL = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=W209RC1'


def parse(text):
    reader = csv.DictReader(StringIO(text))
    if reader.fieldnames != ['observation_date', 'W209RC1']:
        raise ValueError('Unexpected BEA compensation CSV schema')
    values = {}
    previous = ''
    for row in reader:
        when = datetime.strptime(row['observation_date'], '%Y-%m-%d').date()
        if when.day != 1 or when > date.today():
            raise ValueError('Invalid BEA compensation observation date')
        month = when.strftime('%Y-%m')
        if month <= previous:
            raise ValueError('Unordered BEA compensation observations')
        previous = month
        if row['W209RC1'] in ('', '.'):
            continue
        value = float(row['W209RC1'])
        if not math.isfinite(value) or value <= 0:
            raise ValueError('Invalid BEA compensation level')
        values[month] = value
    if min(values, default='9999') > '2017-01' or len(values) < 120:
        raise ValueError('Incomplete BEA compensation history')
    return values


def main():
    raw = read_source(Request(URL, headers={'User-Agent': 'Mozilla/5.0'}), timeout=35)
    values = parse(raw.decode('utf-8-sig'))
    if DESTINATION.exists() and max(values) < max(json.loads(DESTINATION.read_text(encoding='utf-8'))):
        raise ValueError('BEA compensation download ends before the saved history')
    raw = json.dumps(values, separators=(',', ':')) + '\n'
    pending = DESTINATION.with_suffix('.tmp')
    pending.write_text(raw, encoding='utf-8')
    pending.replace(DESTINATION)
    print('BEA compensation through', max(values))


if __name__ == '__main__':
    main()
