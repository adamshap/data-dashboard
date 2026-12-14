"""Official BLS producer/import price indexes distributed through FRED."""
from io import BytesIO
import pandas as pd
import update
from industry_ppi import CODES, INDUSTRIES

PPI_SPECS = (
    ('ppi', 'PPI · Final demand', 'PPIFIS', 'PPIFID', 'Prices received by domestic producers for goods, services and construction sold for final demand.'),
    ('ppi_core', 'PPI · Ex food, energy & trade services', 'WPSFD49116', 'WPUFD49116', 'Final demand excluding foods, energy and trade services. Trade services measure distributor margins.'),
)
IMPORT_SPECS = (
    ('import_prices', 'Import prices · All goods', 'IR', 'All imported goods, BLS end-use classification.'),
    ('import_nonfuel', 'Import prices · Ex fuels', 'IREXFUELS', 'Imported goods excluding fuels, BLS end-use classification.'),
)
PPI_CODES = tuple(code for spec in PPI_SPECS for code in spec[2:4])
IMPORT_CODES = tuple(spec[2] for spec in IMPORT_SPECS)
PPI_URL = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=' + ','.join(PPI_CODES)
IMPORT_URL = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=' + ','.join(IMPORT_CODES)


def indexes(raw, codes):
    f = pd.read_csv(BytesIO(raw.replace(b'\r\r\n', b'\n')))
    if list(f.columns[:1]) != ['observation_date'] or set(f.columns[1:]) != set(codes):
        raise ValueError('BLS producer/import schema changed or download was truncated')
    dates = pd.DatetimeIndex(pd.to_datetime(f.pop('observation_date'), errors='raise'))
    if not (dates.day == 1).all():
        raise ValueError('BLS index dates must be monthly')
    f.index = dates.to_period('M')
    if f.index.has_duplicates or not f.index.is_monotonic_increasing:
        raise ValueError('BLS index dates are duplicated or unordered')
    f = f.apply(pd.to_numeric, errors='raise')
    if f.empty or (f.stack() <= 0).any():
        raise ValueError('BLS indexes must be positive')
    # Preserve historical quarterly reporting and any missing months. Never fill
    # missing indexes, since doing so would manufacture monthly/annualized rates.
    return f.reindex(pd.period_range(f.index[0], f.index[-1], freq='M'))


def indicator(key, name, source, description, values, code, adjustment):
    if pd.isna(values['monthly'].iloc[-1]):
        raise ValueError('Missing latest BLS producer/import monthly rate')
    return dict(id=key, name=name, source=source, definition=description,
                family='Producer & imports', code=code, through=str(values['monthly'].index[-1]),
                seasonal_adjustment=adjustment, frequency='Monthly', _rates=values)


def parse_ppi(raw):
    f = indexes(raw, PPI_CODES)
    items = []
    for key, name, sa, nsa, description in PPI_SPECS:
        if f[[sa, nsa]].iloc[-1].isna().any():
            raise ValueError('Missing latest PPI index')
        values = update.rates(f[sa])
        values['year'] = (f[nsa] / f[nsa].shift(12) - 1) * 100
        items.append(indicator(key, name, 'BLS · Producer prices',
            'BLS Producer Price Index. ' + description + ' Monthly and annualized changes compound seasonally adjusted indexes; 12-month changes use unadjusted indexes, matching BLS convention. Historical indexes may be revised.',
            values, sa + ' / ' + nsa, 'SA; 12-month NSA'))
    return items, f


def parse_imports(raw):
    f = indexes(raw, IMPORT_CODES)
    items = []
    for key, name, code, description in IMPORT_SPECS:
        items.append(indicator(key, name, 'BLS · Import prices',
            'BLS Import Price Index. ' + description + ' Not seasonally adjusted (NSA), at every horizon. Monthly and annualized changes compound the published index without seasonal adjustment. Import duties/tariffs are excluded. Historical observations may be revised; early quarterly observations and missing months are not interpolated.',
            update.rates(f[code]), code, 'NSA'))
    return items, f


def parse_industries(raw):
    frame = indexes(raw, CODES.values())
    items = []
    for key, code in CODES.items():
        name = INDUSTRIES[key][1]
        values = frame[code]
        item = indicator(key, 'PPI · '+name, 'BLS · Producer prices',
            'Producer Price Index for '+name+'. All changes use unadjusted indexes. Monthly changes may reflect seasonal patterns. Historical observations may be revised.',
            update.rates(values), code, 'NSA')
        item['_levels'] = values
        items.append(item)
    return items, frame
