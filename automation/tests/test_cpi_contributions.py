import sys
import unittest

import pandas as pd

sys.path.insert(0, str(__import__('pathlib').Path(__file__).resolve().parents[1]))
from cpi_contributions import linked_effects


class CPIContributionTests(unittest.TestCase):
    def setUp(self):
        dates = pd.period_range('2023-12', '2025-02', freq='M')
        self.indexes = pd.DataFrame(100., index=dates, columns=[
            'food', 'energy', 'core_goods', 'services', 'housing', 'cpiHeadline', 'cpiCore',
        ])
        self.weights = {
            '2023': dict(food=15., energy=5., core_goods=20., services=60., housing=30., cpiCore=80.),
            '2024': dict(food=15., energy=10., core_goods=20., services=55., housing=30., cpiCore=75.),
        }

    def test_weight_pivot_and_annualization(self):
        self.indexes.loc['2024-12':, 'energy'] = [110., 121., 121.]
        self.indexes.loc['2024-12':, 'cpiHeadline'] = [100.5, 101.505, 101.505]
        effects = linked_effects(self.indexes, self.weights, 'cpiHeadline', 12, 1)
        self.assertAlmostEqual(effects.loc['2025-01', 'energy'], 1.505)
        effects = linked_effects(self.indexes, self.weights, 'cpiHeadline', 1, 12)
        self.assertAlmostEqual(effects.loc['2025-01', 'food_energy'], (1.01**12 - 1) * 100)

    def test_core_denominator_and_shelter_split(self):
        self.indexes.loc['2025-01', ['housing', 'services']] = [101., 100.75]
        effects = linked_effects(self.indexes, self.weights, 'cpiCore', 1, 1)
        self.assertAlmostEqual(effects.loc['2025-01', 'housing'], .4)
        self.assertAlmostEqual(effects.loc['2025-01', 'supercore'], .15)

    def test_missing_month_is_not_filled(self):
        self.indexes.loc['2024-02'] = float('nan')
        monthly = linked_effects(self.indexes, self.weights, 'cpiHeadline', 1, 1)
        yearly = linked_effects(self.indexes, self.weights, 'cpiHeadline', 12, 1)
        self.assertTrue(pd.isna(monthly.loc['2024-03', 'food']))
        self.assertTrue(pd.notna(yearly.loc['2025-01', 'food']))
        self.assertTrue(pd.isna(yearly.loc['2025-02', 'food']))
