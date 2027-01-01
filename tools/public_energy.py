"""EIA weekly petroleum fundamentals from the public, full-history XLS files."""
import math
from typing import NamedTuple
from urllib.request import Request

import xlrd

from public_sources import fetch


_BASE = 'https://www.eia.gov/dnav/pet'
_US_XLS = _BASE + '/xls/PET_SUM_SNDW_DCUS_NUS_W.xls'
_STOCK = ('thousand_barrels', 'Thousand barrels')
_FLOW = ('thousand_barrels_per_day', 'Thousand barrels per day')
_CAPACITY = ('thousand_barrels_per_day', 'Thousand barrels per calendar day')
_PERCENT = ('percent', 'Percent')
_DAYS = ('days', 'Days')


class _Series(NamedTuple):
    key: str
    code: str
    first: str
    units: tuple[str, str]
    name: str
    aliases: list[str]
    definition: str


# The first known observation is a check against truncated files, never a cutoff.
_US = (
    _Series('eia_crude_stocks', 'WCESTUS1', '1982-08-20', _STOCK,
            'U.S. commercial crude oil inventories excluding SPR',
            ['crude inventories', 'crude oil inventories', 'crude stocks', 'crude oil stocks',
             'commercial crude inventories', 'commercial crude oil inventories', 'commercial crude oil stocks',
             'crude stocks ex SPR', 'crude oil inventories ex SPR', 'commercial crude inventories ex SPR',
             'EIA crude inventories', 'EIA crude stocks', 'US crude oil inventories'],
            'U.S. commercial crude oil stocks excluding the Strategic Petroleum Reserve and lease stocks.'),
    _Series('eia_spr_stocks', 'WCSSTUS1', '1982-08-20', _STOCK,
            'U.S. Strategic Petroleum Reserve stocks',
            ['SPR', 'SPR stocks', 'SPR inventories', 'Strategic Petroleum Reserve', 'SPR crude oil stocks'],
            'Crude oil held in the U.S. Strategic Petroleum Reserve (SPR).'),
    _Series('eia_total_crude_stocks', 'WCRSTUS1', '1982-08-20', _STOCK,
            'U.S. crude oil stocks including SPR',
            ['total crude oil stocks', 'crude inventories including SPR', 'crude stocks incl SPR'],
            'U.S. crude oil inventories including the Strategic Petroleum Reserve.'),
    _Series('eia_gasoline_stocks', 'WGTSTUS1', '1990-01-05', _STOCK,
            'U.S. total motor gasoline stocks',
            ['gasoline stocks', 'gasoline inventories', 'motor gasoline inventories',
             'US gasoline stocks', 'EIA gasoline stocks', 'EIA gasoline inventories'],
            'U.S. stocks of finished motor gasoline and gasoline blending components.'),
    _Series('eia_distillate_stocks', 'WDISTUS1', '1982-08-20', _STOCK,
            'U.S. distillate fuel oil stocks',
            ['distillate stocks', 'distillate inventories', 'distillates stocks',
             'distillate fuel oil inventories', 'EIA distillate stocks', 'EIA distillate inventories'],
            'U.S. distillate fuel oil inventories, including diesel fuel and heating oil.'),
    _Series('eia_jet_fuel_stocks', 'WKJSTUS1', '1982-08-20', _STOCK,
            'U.S. jet fuel stocks', ['jet fuel stocks', 'jet fuel inventories'],
            'U.S. inventories of kerosene-type jet fuel.'),
    _Series('eia_petroleum_stocks', 'WTESTUS1', '1990-01-05', _STOCK,
            'U.S. commercial petroleum inventories',
            ['commercial petroleum stocks', 'total commercial petroleum inventories', 'petroleum stocks ex SPR'],
            'U.S. stocks of crude oil and petroleum products excluding the Strategic Petroleum Reserve.'),

    _Series('eia_crude_production', 'WCRFPUS2', '1983-01-07', _FLOW,
            'U.S. crude oil production',
            ['crude production', 'crude oil production', 'US oil production', 'US crude production',
             'domestic crude production', 'EIA crude production', 'EIA oil production'],
            'Estimated U.S. field production of crude oil, including lease condensate.'),
    _Series('eia_refinery_utilization', 'WPULEUS3', '1990-11-02', _PERCENT,
            'U.S. refinery utilization',
            ['refinery utilization', 'refinery utilization rate', 'refinery capacity utilization',
             'refinery operating rate', 'EIA refinery utilization'],
            'Gross inputs to U.S. crude oil distillation units as a percentage of operable capacity.'),
    _Series('eia_refinery_crude_inputs', 'WCRRIUS2', '1982-08-20', _FLOW,
            'U.S. refinery crude oil inputs', ['crude runs', 'refinery crude runs', 'crude oil refinery inputs'],
            'Net input of crude oil to U.S. refineries.'),
    _Series('eia_refinery_gross_inputs', 'WGIRIUS2', '1990-01-05', _FLOW,
            'U.S. gross refinery inputs', ['gross refinery inputs', 'refinery gross inputs'],
            'Gross inputs to crude oil distillation units at U.S. refineries.'),
    _Series('eia_refinery_capacity', 'WOCLEUS2', '1990-01-05', _CAPACITY,
            'U.S. operable refinery capacity', ['refinery capacity', 'operable refining capacity'],
            'U.S. operable crude oil distillation capacity per calendar day.'),
    _Series('eia_gasoline_production', 'WGFRPUS2', '1982-12-24', _FLOW,
            'U.S. gasoline production', ['gasoline production', 'motor gasoline production'],
            'Adjusted net production of finished motor gasoline by U.S. refiners and blenders.'),
    _Series('eia_distillate_production', 'WDIRPUS2', '1982-08-20', _FLOW,
            'U.S. distillate production', ['distillate production', 'distillate fuel oil production'],
            'Net production of distillate fuel oil by U.S. refiners and blenders.'),

    _Series('eia_crude_imports', 'WCRIMUS2', '1990-01-05', _FLOW,
            'U.S. crude oil imports', ['crude imports', 'crude oil imports', 'US crude imports'],
            'Total U.S. crude oil imports, including imports for the Strategic Petroleum Reserve.'),
    _Series('eia_commercial_crude_imports', 'WCEIMUS2', '1982-08-20', _FLOW,
            'U.S. commercial crude oil imports',
            ['commercial crude imports', 'commercial crude oil imports', 'crude imports ex SPR'],
            'U.S. commercial crude oil imports excluding SPR. Before June 4, 2010, this included '
            'imports for the SPR by others.'),
    _Series('eia_crude_exports', 'WCREXUS2', '1991-02-08', _FLOW,
            'U.S. crude oil exports', ['crude exports', 'crude oil exports', 'US crude exports'],
            'Estimated U.S. exports of crude oil.'),
    _Series('eia_crude_net_imports', 'WCRNTUS2', '2001-11-09', _FLOW,
            'U.S. net crude oil imports', ['net crude imports', 'net crude oil imports', 'crude oil net imports'],
            'U.S. crude oil imports including SPR less crude oil exports.'),
    _Series('eia_petroleum_imports', 'WTTIMUS2', '1991-02-08', _FLOW,
            'U.S. total petroleum imports', ['petroleum imports', 'total petroleum imports'],
            'U.S. imports of crude oil and petroleum products combined.'),
    _Series('eia_petroleum_exports', 'WTTEXUS2', '1991-02-08', _FLOW,
            'U.S. total petroleum exports', ['petroleum exports', 'total petroleum exports'],
            'Estimated U.S. exports of crude oil and petroleum products combined.'),
    _Series('eia_petroleum_net_imports', 'WTTNTUS2', '1991-02-08', _FLOW,
            'U.S. net petroleum imports', ['net petroleum imports', 'petroleum net imports'],
            'U.S. imports less exports of crude oil and petroleum products. Negative values indicate net exports.'),
    _Series('eia_product_imports', 'WRPIMUS2', '1990-01-05', _FLOW,
            'U.S. petroleum product imports', ['petroleum product imports', 'imports of petroleum products'],
            'U.S. imports of petroleum products excluding crude oil.'),
    _Series('eia_product_exports', 'WRPEXUS2', '1991-02-08', _FLOW,
            'U.S. petroleum product exports', ['petroleum product exports', 'exports of petroleum products'],
            'Estimated U.S. exports of petroleum products excluding crude oil.'),
    _Series('eia_product_net_imports', 'WRPNTUS2', '2001-11-09', _FLOW,
            'U.S. net petroleum product imports', ['net petroleum product imports', 'net imports of petroleum products'],
            'U.S. imports less exports of petroleum products excluding crude oil.'),
    _Series('eia_gasoline_imports', 'WGTIMUS2', '1982-08-20', _FLOW,
            'U.S. gasoline imports', ['gasoline imports', 'motor gasoline imports'],
            'U.S. imports of finished motor gasoline and gasoline blending components.'),
    _Series('eia_gasoline_exports', 'W_EPM0F_EEX_NUS-Z00_MBBLD', '2010-06-04', _FLOW,
            'U.S. gasoline exports', ['gasoline exports', 'motor gasoline exports'],
            'Estimated U.S. motor gasoline exports. EIA includes blending components from June 2023.'),
    _Series('eia_distillate_imports', 'WDIIMUS2', '1982-08-20', _FLOW,
            'U.S. distillate imports', ['distillate imports', 'distillate fuel oil imports'],
            'U.S. imports of distillate fuel oil.'),
    _Series('eia_distillate_exports', 'WDIEXUS2', '2010-06-04', _FLOW,
            'U.S. distillate exports', ['distillate exports', 'distillate fuel oil exports'],
            'Estimated U.S. exports of distillate fuel oil.'),

    _Series('eia_products_supplied', 'WRPUPUS2', '1990-11-09', _FLOW,
            'U.S. total petroleum products supplied',
            ['total products supplied', 'petroleum products supplied', 'US petroleum demand'],
            'Total petroleum products supplied, an estimate of U.S. petroleum consumption.'),
    _Series('eia_gasoline_supplied', 'WGFUPUS2', '1991-02-08', _FLOW,
            'U.S. finished motor gasoline supplied',
            ['gasoline supplied', 'gasoline product supplied', 'gasoline demand', 'US gasoline demand'],
            'Finished motor gasoline supplied, an estimate of U.S. gasoline consumption.'),
    _Series('eia_distillate_supplied', 'WDIUPUS2', '1991-02-08', _FLOW,
            'U.S. distillate fuel oil supplied',
            ['distillate supplied', 'distillate product supplied', 'distillate demand'],
            'Distillate fuel oil supplied, an estimate of U.S. distillate consumption.'),
    _Series('eia_jet_fuel_supplied', 'WKJUPUS2', '1991-02-08', _FLOW,
            'U.S. jet fuel supplied', ['jet fuel supplied', 'jet fuel demand'],
            'Kerosene-type jet fuel supplied, an estimate of U.S. jet fuel consumption.'),
    _Series('eia_crude_days_supply', 'W_EPC0_VSD_NUS_DAYS', '1982-09-24', _DAYS,
            'U.S. crude oil days of supply', ['crude days of supply', 'crude oil days of supply'],
            'Commercial crude oil stocks divided by average daily refinery crude inputs over the last four weeks.'),
    _Series('eia_gasoline_days_supply', 'W_EPM0_VSD_NUS_DAYS', '1991-03-08', _DAYS,
            'U.S. gasoline days of supply', ['gasoline days of supply', 'days of gasoline supply'],
            'Total gasoline stocks divided by average daily gasoline supplied over the last four weeks.'),
    _Series('eia_distillate_days_supply', 'W_EPD0_VSD_NUS_DAYS', '1991-03-08', _DAYS,
            'U.S. distillate days of supply', ['distillate days of supply', 'days of distillate supply'],
            'Distillate stocks divided by average daily distillate supplied over the last four weeks.'),
)

_CUSHING = _Series('eia_cushing_stocks', 'W_EPC0_SAX_YCUOK_MBBL', '2004-04-09', _STOCK,
                   'Cushing, Oklahoma crude oil stocks',
                   ['Cushing stocks', 'Cushing inventories', 'Cushing crude stocks', 'Cushing crude inventories'],
                   'Crude oil stocks in Cushing, Oklahoma, excluding the Strategic Petroleum Reserve.')


def _columns(url):
    # EIA returns HTTP 403 for some urllib requests without an Accept header.
    raw = fetch(Request(url, headers={'Accept': '*/*'}), timeout=60)
    book = xlrd.open_workbook(file_contents=raw)
    columns = {}
    for sheet in book.sheets():
        if sheet.nrows < 3 or sheet.cell_value(1, 0) != 'Sourcekey' or sheet.cell_value(2, 0) != 'Date':
            continue
        # EIA can reorder sheets and columns. Only the exact source key identifies a series.
        for col, code in enumerate(sheet.row_values(1)[1:], start=1):
            columns.setdefault(code, []).append((sheet, col))
    if not columns:
        raise ValueError('Missing EIA weekly data sheets')
    return columns


# Adjacent inventory columns share units, so a shifted source key can look valid.
_STOCK_TERMS = {
    'WGTSTUS1': 'total motor gasoline', 'WDISTUS1': 'distillate', 'WKJSTUS1': 'jet',
    'WTESTUS1': 'petroleum', _CUSHING.code: 'cushing',
}


def _matches_inventory(code, title):
    # The WPSR workbook abbreviates WGTSTUS1, unlike the history table.
    if code == 'WGTSTUS1' and title == 'weekly u.s. ending stocks of total gasoline (thousand barrels)':
        return True
    if code not in ('WCESTUS1', 'WCSSTUS1', 'WCRSTUS1'):
        return _STOCK_TERMS.get(code, '') in title
    if 'crude oil' not in title or 'petroleum products' in title or 'cushing' in title:
        return False
    if code == 'WCESTUS1':
        return 'excluding spr' in title
    if code == 'WCSSTUS1':
        return 'in spr' in title
    return 'spr' not in title or 'including spr' in title


def _points(columns, series):
    matches = columns.get(series.code, [])
    if len(matches) != 1:
        raise ValueError(f'Expected one EIA column for {series.code}, found {len(matches)}')
    sheet, col = matches[0]
    title = ' '.join(sheet.cell_value(2, col).lower().split())
    units = 'Number of days' if series.units == _DAYS else series.units[1]
    if (not title.startswith('weekly ') or not title.endswith(f'({units.lower()})')
            or not _matches_inventory(series.code, title)):
        raise ValueError(f'Unexpected EIA heading for {series.code}: {title}')

    points = {}
    seen = set()
    for row in range(3, sheet.nrows):
        value = sheet.cell_value(row, col)
        # Preserve gaps in the original history, including weeks without a row.
        missing = isinstance(value, str) and value.strip() in ('', '-', '--', 'NA', 'W')
        if sheet.cell_type(row, 0) != xlrd.XL_CELL_DATE:
            if missing:
                continue
            raise ValueError(f'Invalid {series.code} date at row {row + 1}')
        stamp = xlrd.xldate_as_datetime(sheet.cell_value(row, 0), sheet.book.datemode)
        day = stamp.date().isoformat()
        if stamp.weekday() != 4 or day in seen:
            raise ValueError(f'Unexpected or duplicate EIA week ending {day}')
        seen.add(day)
        if missing:
            continue
        if sheet.cell_type(row, col) != xlrd.XL_CELL_NUMBER or not math.isfinite(value):
            raise ValueError(f'Invalid {series.code} value at row {row + 1}')
        points[day] = value
    if not points or min(points) > series.first:
        raise ValueError(f'Incomplete EIA history for {series.code}')
    return points


def _publish(add, series, columns):
    unit, horizon = series.units
    add(series.key, series.name, series.code, 'EIA · Weekly Petroleum Status Report',
        unit, horizon, 'Weekly', series.definition + ' Weeks end on Friday.',
        series.aliases, _points(columns, series),
        url=f'{_BASE}/hist/LeafHandler.ashx?n=PET&s={series.code}&f=W', group='Weekly petroleum')


def collect(add, run):
    """Load the national history once. Cushing is in a separate EIA workbook."""
    def national():
        columns = _columns(_US_XLS)
        for series in _US:
            run(series.key, lambda: _publish(add, series, columns))

    run('eia_weekly_supply', national)
    cushing_url = f'{_BASE}/hist_xls/{_CUSHING.code}w.xls'
    run(_CUSHING.key, lambda: _publish(add, _CUSHING, _columns(cushing_url)))
