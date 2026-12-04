"""CPI effects in percentage points, from U.S. city-average CPI-U indexes."""
from io import BytesIO
import json
from pathlib import Path

import pandas as pd
from update import HORIZONS

SOURCE = 'BLS · CPI contributions'
WEIGHT_URL = 'https://blsmon1.bls.gov/cpi/tables/relative-importance/'
WEIGHT_PAGE = 'https://www.bls.gov/cpi/tables/relative-importance/'
WEIGHT_FILE = Path(__file__).with_name('cpi-contribution-weights.json')
WEIGHT_LABELS = {
    'food': 'Food',
    'energy': 'Energy',
    'core_goods': 'Commodities less food and energy commodities',
    'services': 'Services less energy services',
    'housing': 'Shelter',
    'cpiCore': 'All items less food and energy',
}
INDEXES = {
    'food': ('CPIUFDSL', 'CPIUFDNS'),
    'energy': ('CPIENGSL', 'CPIENGNS'),
    'core_goods': ('CUSR0000SACL1E', 'CUUR0000SACL1E'),
    'services': ('CUSR0000SASLE', 'CUUR0000SASLE'),
    'housing': ('CUSR0000SAH1', 'CUUR0000SAH1'),
    'cpiHeadline': ('CPIAUCSL', 'CPIAUCNS'),
    'cpiCore': ('CPILFESL', 'CPILFENS'),
}
GROUPS = {
    'cpiHeadline': ('Headline CPI', ('housing', 'supercore', 'core_goods', 'food_energy', 'food', 'energy')),
    'cpiCore': ('Core CPI', ('housing', 'supercore', 'core_goods', 'services')),
}
NAMES = {
    'housing': 'Shelter', 'supercore': 'Core services ex. shelter', 'core_goods': 'Core goods',
    'food_energy': 'Food & energy', 'food': 'Food', 'energy': 'Energy', 'services': 'Core services',
}


def series_id(scope, group):
    return f'cpi_contrib_{scope[3:].lower()}_{group}'


IDS = tuple(series_id(scope, group) for scope, (_, groups) in GROUPS.items() for group in groups)


def parse_weights(raw):
    labels = {name.casefold(): key for key, name in WEIGHT_LABELS.items()}
    result = {}
    frame = pd.read_excel(BytesIO(raw), header=None, usecols=[1, 2])
    for name, value in frame.itertuples(index=False, name=None):
        key = labels.get(' '.join(str(name).split()).casefold())
        if key and key not in result:
            result[key] = float(value)
    validate_weights(result)
    return result


def validate_weights(values):
    if (set(values) != set(WEIGHT_LABELS) or not all(0 < weight < 100 for weight in values.values())
            or abs(values['food'] + values['energy'] + values['cpiCore'] - 100) > .015
            or abs(values['core_goods'] + values['services'] - values['cpiCore']) > .015
            or values['housing'] > values['services']):
        raise ValueError('BLS CPI contribution weights do not reconcile')


def get_weights(fetch, end):
    weights = json.loads(WEIGHT_FILE.read_text(encoding='utf-8'))
    for year in range(1997, end.year):
        key = str(year)
        if key not in weights:
            weights[key] = parse_weights(fetch(f'{WEIGHT_URL}{key}.xlsx'))
        validate_weights(weights[key])
    return weights


def linked_effects(prices, weights, scope, lag, exponent):
    """Split effects at December pivots, chaining each segment on the CPI total."""
    parts = [key for key in WEIGHT_LABELS if key != 'cpiCore']
    reference = prices[scope]
    anchor = pd.PeriodIndex([f'{month.year - 1}-12' for month in prices.index], freq='M')
    previous = prices.index - lag
    origin = prices.shift(lag)
    base = prices.reindex(anchor).set_axis(prices.index)
    old_anchor = pd.PeriodIndex([f'{month.year - 1}-12' for month in previous], freq='M')
    # A December endpoint still uses the weights in effect during that year.
    # If the starting endpoint itself is December, it is the new segment's base.
    old_base = prices.reindex(old_anchor).set_axis(prices.index)
    old_weights = pd.DataFrame.from_records([weights.get(str(d.year), {}) for d in old_anchor],
                                          index=prices.index).reindex(columns=WEIGHT_LABELS)
    new_weights = pd.DataFrame.from_records([weights.get(str(d.year), {}) for d in anchor],
                                          index=prices.index).reindex(columns=WEIGHT_LABELS)
    if scope == 'cpiCore':
        old_weights = old_weights.div(old_weights[scope], axis=0) * 100
        new_weights = new_weights.div(new_weights[scope], axis=0) * 100
    old_weights, new_weights = old_weights[parts], new_weights[parts]
    pivoted = pd.Series(previous < anchor, index=prices.index)
    same_segment = (prices[parts] - origin[parts]).div(base[parts]).mul(new_weights)
    same_segment = same_segment.mul(base[scope].div(origin[scope]), axis=0)
    before_pivot = ((base[parts] - origin[parts]).div(old_base[parts]).mul(old_weights)
                    .mul(old_base[scope].div(origin[scope]), axis=0))
    after_pivot = ((prices[parts] - base[parts]).div(base[parts]).mul(new_weights)
                   .mul(base[scope].div(origin[scope]), axis=0))
    effects = same_segment.where(~pivoted, before_pivot + after_pivot, axis=0)
    effects = effects.where(reference.notna() & origin[scope].notna(), axis=0)
    annualization = sum((reference / origin[scope]) ** k for k in range(exponent))
    effects = effects.mul(annualization, axis=0)
    effects['supercore'] = effects['services'] - effects['housing']
    effects['food_energy'] = effects['food'] + effects['energy']
    return effects


def contribution_items(indexes, through, fetch):
    end = pd.Period(through, freq='M')
    months = pd.period_range('1997-12', end, freq='M')
    indexes = indexes.reindex(months)
    weights = get_weights(fetch, end)
    frames = {}
    for basis in (0, 1):
        frame = indexes[[codes[basis] for codes in INDEXES.values()]].copy()
        frame.columns = INDEXES
        if frame.le(0).any().any():
            raise ValueError('CPI indexes must be positive')
        frames[basis] = frame
    results = []
    for scope, (total, groups) in GROUPS.items():
        rates = {horizon: linked_effects(frames[int(horizon == 'year')], weights, scope, lag, exponent)
                 for horizon, (lag, exponent) in HORIZONS.items()}
        for group in groups:
            values = {horizon: frame[group].where(frame.index >= '1999-01') for horizon, frame in rates.items()}
            if not pd.notna(values['monthly'].iloc[-1]):
                raise ValueError(f'Latest {total} contributions trail the BLS release')
            results.append(dict(id=series_id(scope, group), name=f'{NAMES[group]} contribution to {total}',
                                contribution_scope=scope, contribution_group=group, picker_only=True,
                                source=SOURCE, family='CPI', frequency='Monthly', measure_type='cpi_contribution',
                                unit='pp', through=through, _rates=values,
                                definition='Percentage-point effect estimated from BLS CPI-U indexes and December relative importance. '
                                'Monthly and annualized rates use seasonally adjusted indexes. Year-over-year uses unadjusted indexes. '
                                'Effects may differ slightly from published inflation.'))
    return results
