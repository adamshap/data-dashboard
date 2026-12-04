"""Release-day PCE contributions from the detailed BEA price and spending panels."""
import pandas as pd
from update import HORIZONS

GROUPS = {
    'headline': {'housing':'Housing', 'supercore':'Core services ex. housing', 'core_goods':'Core goods',
                 'food_energy':'Food & energy', 'food':'Food', 'energy':'Energy', 'goods':'Goods', 'services':'Services'},
    'core': {'housing':'Housing', 'supercore':'Core services ex. housing', 'core_goods':'Core goods',
             'services':'Core services'},
    'services': {'housing':'Housing', 'supercore':'Core services ex. housing', 'energy':'Energy services'},
    'goods': {'durables':'Durable goods', 'nondurables':'Nondurable goods'},
    'supercore': {'health':'Health care', 'finance':'Finance & insurance', 'hospitality':'Food & accommodations',
                  'transport':'Transportation', 'other':'Other services'},
}
TOTALS = {'headline':'Headline PCE', 'core':'Core PCE', 'services':'PCE services',
          'goods':'PCE goods', 'supercore':'PCE supercore'}
IDS = [f'pce_contrib_{total}_{group}' for total, groups in GROUPS.items() for group in groups]


def component_groups(mapping, price_lines):
    """Classify the ISMI's disjoint components by BEA product boundaries."""
    lines = price_lines.drop_duplicates(subset='code', keep='first').set_index('code').line
    positions = mapping.set_index('haver_code').bea_price.map(lines)
    if positions.isna().any() or positions.duplicated().any():
        raise ValueError('Incomplete PCE contribution crosswalk')

    def between(start, end):
        return (positions >= lines[start]) & (positions < lines[end])

    goods = positions < lines['DSERRG']
    services = ~goods
    durables = between('DDURRG','DNDGRG')
    food = between('DFXARG','DCLORG')
    energy_goods = between('DGOERG','DONGRG')
    energy_services = between('DELGRG','DHLCRG')
    energy = energy_goods | energy_services
    housing = between('DHSGRG','DUTLRG')
    core = ~(food | energy)
    supercore = services & core & ~housing
    health = between('DHLCRG','DTRSRG') & supercore
    transport = between('DTRSRG','DRCARG') & supercore
    hospitality = between('DFSARG','DIFSRG') & supercore
    finance = between('DIFSRG','DCOMRG') & supercore
    headline = dict(housing=housing, supercore=supercore, core_goods=goods & core, food_energy=~core,
                    food=food, energy=energy, goods=goods, services=services)
    return {
        'headline': (goods | services, headline),
        'core': (core, {**{k:headline[k] for k in ('housing','supercore','core_goods')}, 'services':services & core}),
        'services': (services, dict(housing=housing, supercore=supercore, energy=energy_services)),
        'goods': (goods, dict(durables=durables, nondurables=goods & ~durables)),
        'supercore': (supercore, dict(health=health, finance=finance, hospitality=hospitality,
                                    transport=transport, other=supercore & ~(health | finance | hospitality | transport))),
    }


def contribution_items(prices, spending, published, price_lines, mapping, aggregates):
    changes = prices.pct_change(fill_method=None)
    weights = spending.shift(1)
    items = []
    for scope, (basket, groups) in component_groups(mapping, price_lines).items():
        base = weights.loc[:,basket].sum(axis=1, min_count=int(basket.sum()))
        if base.dropna().le(0).any():
            raise ValueError('Nonpositive PCE contribution basket: '+scope)
        pieces = (weights.loc[:,basket] * changes.loc[:,basket]).div(base,axis=0)
        valid = pieces.notna().all(axis=1)
        # Use the official aggregate's monthly links when available.
        total = aggregates.get(scope, pieces.sum(axis=1, min_count=int(basket.sum()))).reindex(prices.index)
        if not valid.iloc[-13:].all() or not total.iloc[-13:].notna().all():
            raise ValueError('Incomplete recent PCE contributions: '+scope)
        link_rates = {months:(1 + total).rolling(months).apply(lambda values: values.prod(),raw=True)
                      for months in {lag for lag, _ in HORIZONS.values()}}
        for group, members in groups.items():
            monthly = pieces.loc[:,members].sum(axis=1,min_count=int(members.sum())).where(valid)
            rates = {}
            for horizon, (months, exponent) in HORIZONS.items():
                growth = link_rates[months]
                # Carry the earlier price changes forward on the same aggregate index.
                linked = monthly.copy()
                factor = 1 + total
                for k in range(1,months):
                    linked = monthly + factor * linked.shift(1)
                annualization = sum(growth ** k for k in range(exponent))
                rates[horizon] = 100 * linked * annualization
            items.append(dict(id=f'pce_contrib_{scope}_{group}',name=GROUPS[scope][group]+' contribution to '+TOTALS[scope],
                              contribution_scope=scope, contribution_group=group, picker_only=True,
                              source='BEA', family='PCE', frequency='Monthly', measure_type='pce_contribution',
                              unit='pp', seasonal_adjustment='SA', through=str(prices.index[-1]),
                              source_release_date=published, _rates=rates,
                              definition='Percentage-point contribution based on detailed BEA prices and prior-month spending shares. Contributions can differ slightly from the official Fisher-chain total.'))
    return items
