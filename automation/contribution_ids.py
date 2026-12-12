"""Shared definitions used by the calendar gate and contribution builders."""
PCE_GROUPS = {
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
PCE_IDS = [f'pce_contrib_{total}_{group}' for total, groups in PCE_GROUPS.items() for group in groups]


CPI_GROUPS = {
    'cpiHeadline': ('Headline CPI', ('housing', 'supercore', 'core_goods', 'food_energy', 'food', 'energy')),
    'cpiCore': ('Core CPI', ('housing', 'supercore', 'core_goods', 'services')),
}
NAMES = {
    'housing': 'Shelter', 'supercore': 'Core services ex. shelter', 'core_goods': 'Core goods',
    'food_energy': 'Food & energy', 'food': 'Food', 'energy': 'Energy', 'services': 'Core services',
}


def series_id(scope, group):
    return f'cpi_contrib_{scope[3:].lower()}_{group}'


CPI_IDS = tuple(series_id(scope, group) for scope, (_, groups) in CPI_GROUPS.items() for group in groups)
