"""Refresh the monthly BEA compensation level used by Chart Genie."""
import csv
from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP
from contextlib import closing
from io import BytesIO, StringIO
import json
import math
from pathlib import Path
from urllib.request import Request

from openpyxl import load_workbook

from bea_quantity import BOOKS, period_date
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


def parse_workbook(raw):
    with closing(load_workbook(BytesIO(raw), read_only=True, data_only=True)) as book:
        rows = iter(book['T20600-M'].values)
        next(rows)
        if 'Millions of dollars' not in next(rows)[0]:
            raise ValueError('Unexpected BEA compensation units')
        months = next(row for row in rows if row[0] == 'Line')
        compensation = next(row for row in rows if row[2] == 'A033RC')
        csv_data = 'observation_date,W209RC1\n' + ''.join(
            f"{month}-01,{(Decimal(str(amount)) / 1000).quantize(Decimal('0.1'), rounding=ROUND_HALF_UP)}\n"
            for period, amount in zip(months[3:], compensation[3:])
            if (month := period_date(period, 'Monthly')) and isinstance(amount, (int, float))
        )
    return parse(csv_data)


def main():
    try:
        raw = read_source(Request(BOOKS['nipa2']), timeout=45)
        values = parse_workbook(raw)
    except (OSError, ValueError, KeyError, StopIteration) as error:
        print(f'BEA compensation workbook unavailable ({error}); trying FRED.', flush=True)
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
