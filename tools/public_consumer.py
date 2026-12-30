"""Census advance sales (SA, monthly) and Federal Reserve H.8 balances (weekly)."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from functools import partial
import re

from public_sources import fetch, fred

CENSUS = 'https://www.census.gov/retail/marts/www/'
SALES = {
    '44Y72': ('ex_auto', 'Excluding autos', 'retail sales ex autos'),
    '44Z72': ('ex_gas', 'Excluding gasoline', 'retail sales less gas'),
    '44W72': ('ex_auto_gas', 'Excluding autos and gas', 'retail sales ex autos and gasoline'),
    '44000': ('stores', 'Excluding food services', 'retail trade sales'),
    '4400A': ('stores_ex_auto', 'Retail trade excluding autos', 'retail trade ex motor vehicles'),
    '44100': ('autos', 'Motor vehicle and parts dealers', 'sales at auto and parts dealers'),
    '441X0': ('dealers', 'Motor vehicle dealers', 'sales at auto dealers'),
    '44200': ('furniture', 'Furniture and home furnishings', 'furniture store sales'),
    '44300': ('electronics', 'Electronics and appliances', 'electronics store sales'),
    '44400': ('building', 'Building materials and garden supplies', 'building supply store sales'),
    '44500': ('food', 'Food and beverage stores', 'food and beverage store sales'),
    '44510': ('grocery', 'Grocery stores', 'grocery store sales'),
    '44600': ('health', 'Health and personal care', 'health and personal care store sales'),
    '44700': ('gas', 'Gasoline stations', 'gas station sales'),
    '44800': ('clothing', 'Clothing and accessories', 'clothing store sales'),
    '45100': ('sports', 'Sporting goods, hobbies, music and books', 'sporting goods store sales'),
    '45200': ('general', 'General merchandise', 'general merchandise store sales'),
    '45220': ('department', 'Department stores', 'department store sales'),
    '45300': ('misc', 'Miscellaneous stores', 'miscellaneous retail sales'),
    '45400': ('nonstore', 'Nonstore retailers', 'nonstore retail sales'),
    '72200': ('restaurants', 'Food services and drinking places', 'restaurant sales'),
}

BANKS = {
    'ACB': ('', 'All commercial banks', 'bank deposits'),
    'DCB': ('_domestic', 'Domestically chartered commercial banks', 'domestic bank deposits'),
    'LCB': ('_large', 'Large domestically chartered banks', 'large bank deposits'),
    'SCB': ('_small', 'Small domestically chartered banks', 'small bank deposits'),
}


def monthly_sales(raw):
    # A second table in the same file contains seasonal factors, not dollar sales.
    section = raw.decode('latin1').partition('SEASONAL FACTORS')[0]
    points = {}
    for line in section.splitlines():
        row = line.split()
        if not row or not re.fullmatch(r'\d{4}', row[0]):
            continue
        # split() would shift later sales into a blank month in the final year.
        if re.search(r'\t\s*\t', line.strip()):
            raise ValueError('Incomplete Census sales history')
        for month, value in enumerate(row[1:], 1):
            if month > 12 or not value.isdigit() or int(value) <= 0:
                raise ValueError('Invalid Census sales observation')
            if (int(row[0])-1992)*12+month-1 != len(points):
                raise ValueError('Incomplete Census sales history')
            points[f'{row[0]}-{month:02}-01'] = int(value)
    if len(points) < 360:
        raise ValueError('Truncated Census monthly table')
    return points


def control(tables):
    net, building, restaurants = (tables[c] for c in ('44W72', '44400', '72200'))
    if not net.keys() == building.keys() == restaurants.keys():
        raise ValueError('Mismatched Census release months')
    result = {d: v-building[d]-restaurants[d] for d, v in net.items()}
    if min(result.values()) <= 0:
        raise ValueError('Invalid control group')
    return result


def collect(add, run):
    def bank(code):
        suffix, name, alias = BANKS[code]
        sid = 'DPS'+code+'W027SBOG'
        points = fred(sid)
        if len(points) < 2000 or any(date.fromisoformat(d).weekday() != 2 or v <= 0 for d,v in points.items()):
            raise ValueError('Invalid H.8 deposit history')
        add('bank_deposits'+suffix, 'Deposits · '+name, sid, 'Federal Reserve · H.8',
            'usd_billions', 'Billions of dollars', 'Weekly',
            name+' in the U.S. Wednesday balances, seasonally adjusted, via FRED.',
            [alias, 'deposits at '+name], points, group='Commercial bank deposits')

    for code in BANKS:
        run('H.8 '+code, partial(bank,code))

    tables = {}
    def read(code):
        tables[code] = monthly_sales(fetch(CENSUS+'adv'+code+'.txt'))

    def publish(code, key, name, alias, points, definition):
        add('retail_'+key, 'Retail sales · '+name, 'MARTS-'+code, 'Census Bureau · MARTS',
            'usd_billions', 'Billions of dollars', 'Monthly', definition+' Seasonally adjusted, current dollars.',
            [alias, 'retail sales '+name], {d: v/1000 for d,v in points.items()},
            CENSUS+'timeseries.html', group='Retail sales')

    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(lambda c: run('MARTS '+c, partial(read,c)), SALES))
    for code, points in tables.items():
        key, name, alias = SALES[code]
        run('MARTS '+code, partial(publish,code,key,name,alias,points,'Retail sales, '+name.lower()+'.'))
    run('Retail control group', lambda: publish('control', 'control', 'Control group',
        'control group retail sales', control(tables),
        'Retail and food services less auto and parts dealers, gas stations, building and garden supplies, and food services.'))
