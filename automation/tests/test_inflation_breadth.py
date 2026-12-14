"""Breadth thresholds, coverage, and lagged spending must be explicit."""
from pathlib import Path
import sys
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import patch
from io import BytesIO
import numpy as np
import pandas as pd
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import inflation_breadth
from inflation_breadth import categories, parse_pce, shares, cpi_categories, cpi_weights
import json


class BreadthTests(unittest.TestCase):
    def panels(self):
        dates = pd.period_range('2020-01', periods=14, freq='M')
        p = pd.DataFrame(100., index=dates, columns=['a', 'b', 'c', 'd'])
        p.iloc[-2:] = [103., 104., 99., 100.]
        w = pd.DataFrame([[1., 2., 3., 4.]] * len(dates), index=dates, columns=p.columns)
        return p, w

    def test_boundary_and_expenditure_weights(self):
        p, w = self.panels()
        # Current spending must not replace previous-month weights.
        w.iloc[-1] = [100, 1, 1, 1]
        out, meta = shares(p, w, negative_policy='exclude')
        row = out.iloc[-1]
        np.testing.assert_allclose(row, [50, 30, 25, 20, 25, 30])
        self.assertTrue(out.iloc[:12].isna().all().all())
        self.assertEqual(meta['category_count'], 4)

    def test_monthly_compounds_the_component_change_before_applying_cutoffs(self):
        p, w = self.panels()
        p.iloc[-2] = 100
        p.iloc[-1] = 100 * np.array([1.03, 1.04, .999, 1.]) ** (1/12)
        w.iloc[-1] = [100, 1, 1, 1]
        monthly, meta = shares(p, w, negative_policy='exclude', months=1)
        np.testing.assert_allclose(monthly.iloc[-1], [50, 30, 25, 20, 25, 30])
        self.assertTrue(monthly.iloc[0].isna().all())
        self.assertEqual(meta['inflation_horizon_months'], 1)
        p.iloc[-1,0] -= .00001
        revised, _ = shares(p, w, negative_policy='exclude', months=1)
        self.assertEqual(revised.iloc[-1]['raw_ge3'], 25)
        with self.assertRaises(ValueError):
            shares(p, w, negative_policy='exclude', months=3)

    def test_cpi_breadth_comparison_dates_are_specific_to_each_rate(self):
        codes = cpi_categories().item_code.tolist()
        prices = pd.DataFrame(100., index=pd.period_range('2025-10','2026-12',freq='M'), columns=codes)
        weights = prices.copy()
        prices.iloc[-13,1] = np.nan
        prices.iloc[-2,2] = np.nan
        prices.iloc[-1,0] = 101
        weights.iloc[-1,0] = 200
        result = inflation_breadth.cpi_breadth_items(prices, weights, '2026-12')
        for item in result:
            self.assertEqual(item['monthly_omitted_categories']['2026-12'], codes[2])
            self.assertEqual(item['omitted_categories']['2026-12'], codes[1])
            self.assertTrue(pd.isna(item['_rates']['monthly'].iloc[-2]))
        self.assertAlmostEqual(result[0]['_rates']['monthly'].iloc[-1], 100/63)
        self.assertAlmostEqual(result[3]['_rates']['monthly'].iloc[-1], 200/64)
        self.assertEqual(result[0]['_rates']['reported'].iloc[-1], 0)
        prices.iloc[-2,3] = np.nan
        result = inflation_breadth.cpi_breadth_items(prices, weights, '2026-12')
        self.assertTrue(pd.isna(result[0]['_rates']['monthly'].iloc[-1]))
        self.assertEqual(result[0]['_rates']['reported'].iloc[-1], 0)

    def test_missing_component_is_not_a_zero_vote(self):
        p, w = self.panels()
        p.iloc[-1, 0] = np.nan
        out, _ = shares(p, w, negative_policy='exclude')
        self.assertTrue(out.iloc[-1].isna().all())
        p, w = self.panels()
        w.iloc[-2, 0] = np.nan
        out, _ = shares(p, w, negative_policy='exclude')
        self.assertTrue(np.isfinite(out.iloc[-1]['raw_ge3']))
        self.assertTrue(np.isnan(out.iloc[-1]['weighted_ge3']))

    def test_adjustment_policy_is_explicit(self):
        p, w = self.panels()
        w['d'] *= -1
        out, meta = shares(p, w, negative_policy='exclude')
        self.assertEqual(meta['category_count'], 3)
        self.assertAlmostEqual(out.iloc[-1]['weighted_ge3'], 50.)
        signed, _ = shares(p, w, negative_policy='signed')
        self.assertAlmostEqual(signed.iloc[-1]['weighted_ge3'], 150.)
        with self.assertRaises(ValueError):
            shares(p, w, negative_policy='guess')

    def test_components_cannot_be_misaligned_or_months_skipped(self):
        p, w = self.panels()
        with self.assertRaises(ValueError):
            shares(p, w[w.columns[::-1]], negative_policy='exclude')
        with self.assertRaises(ValueError):
            shares(p.drop(p.index[5]), w.drop(w.index[5]), negative_policy='exclude')

    def test_ismi_mapping_is_unique(self):
        mapping = categories()
        self.assertEqual(len(mapping), 130)
        self.assertEqual(mapping.loc[mapping['subtract'], 'haver_code'].tolist(), ['novrm', 'svxm'])

    def workbook(self, missing=False, conflicting=False):
        mapping = categories()
        raw = BytesIO()
        with pd.ExcelWriter(raw, engine='openpyxl') as writer:
            for sheet, field in [('U20404-M', 'bea_price'), ('U20405-M', 'bea_spending')]:
                rows = [[None] * 17 for _ in range(8)]
                rows[4][0] = 'Data published November 25, 2026'
                rows[7][3:] = [str(d).replace('-', 'M') for d in pd.period_range('2025-09', periods=14, freq='M')]
                for c in mapping.itertuples():
                    rows.append([None, c.description, getattr(c, field)] + [100.] * 14)
                # Identical repeated BEA lines must be counted only once.
                rows.append(rows[-1].copy())
                if missing:
                    rows.pop(8)
                if conflicting:
                    rows[-1][-1] = 101.
                pd.DataFrame(rows).to_excel(writer, sheet_name=sheet, header=False, index=False)
        return raw.getvalue()

    def test_bea_parser_signs_and_identical_repeated_lines(self):
        p, w, release = parse_pce(self.workbook())
        self.assertEqual(release, '2026-11-25')
        self.assertEqual(p.shape, (14, 130))
        self.assertEqual(w.iloc[-1]['novrm'], -100.)
        self.assertEqual(w.iloc[-1]['svxm'], -100.)
        self.assertEqual(w.iloc[-1]['dbbm'], 100.)

    def test_bea_parser_rejects_missing_and_conflicting_categories(self):
        for kwargs in ({'missing': True}, {'conflicting': True}):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                parse_pce(self.workbook(**kwargs))

    def test_cpi_weights_cover_the_basket_and_do_not_require_previous_month_prices(self):
        mapping = cpi_categories()
        codes = mapping.item_code.tolist()
        cached = json.loads((Path(__file__).parents[1]/'cpi-breadth-weights.json').read_text(encoding='utf8'))
        for year, values in cached['years'].items():
            self.assertEqual(set(values), set(codes), year)
            self.assertAlmostEqual(sum(values.values()), 100, delta=.02)
        dates = pd.period_range('2024-12', periods=3, freq='M')
        prices = pd.DataFrame(100., index=dates, columns=codes)
        prices.iloc[1, 0] = np.nan
        prices.iloc[2, 0] = 900.
        weights = cpi_weights(prices, lambda _:self.fail('Cached weights should not need a request'))
        base = cached['years']['2024'][codes[0]]
        self.assertAlmostEqual(weights.iloc[1, 0], base)
        self.assertAlmostEqual(weights.iloc[2, 0], base)
        self.assertIn('SAH3', codes)
        self.assertNotIn('SEHP', codes)

    def test_cpi_weights_retry_until_new_vintage_covers_the_basket(self):
        mapping = cpi_categories()
        codes = mapping.item_code.tolist()
        dates = pd.period_range('2025-12', periods=2, freq='M')
        prices = pd.DataFrame(100., index=dates, columns=codes)
        old_weights = dict.fromkeys(codes, 100. / len(codes))
        new_weights = old_weights.copy()
        new_weights[codes[0]] += .5
        new_weights[codes[1]] -= .5
        rows = pd.DataFrame([(None, row.item_name, new_weights[row.item_code])
                             for row in mapping.itertuples()])
        with TemporaryDirectory() as temp:
            cache_path = Path(temp) / 'cpi-breadth-weights.json'
            cache_path.write_text(json.dumps({'years': {'2024': old_weights}}), encoding='utf8')
            with (patch.object(inflation_breadth, '__file__', str(Path(temp) / 'inflation_breadth.py')),
                  patch.object(inflation_breadth, 'cpi_categories', return_value=mapping),
                  patch.object(pd, 'read_excel', side_effect=[rows.iloc[1:], rows])):
                fallback = cpi_weights(prices, lambda _: b'workbook')
                self.assertEqual(fallback.loc['2026-01', codes[0]], old_weights[codes[0]])
                refreshed = cpi_weights(prices, lambda _: b'workbook')
                self.assertEqual(refreshed.loc['2025-12', codes[0]], old_weights[codes[0]])
                self.assertEqual(refreshed.loc['2026-01', codes[0]], new_weights[codes[0]])
            self.assertEqual(json.loads(cache_path.read_text(encoding='utf8'))['years']['2025'], new_weights)

    def test_missing_year_ago_component_stays_blank(self):
        p, w = self.panels()
        p.iloc[0, 0] = np.nan
        out, _ = shares(p, w, negative_policy='exclude')
        self.assertTrue(out.iloc[12].isna().all())
        self.assertTrue(out.iloc[13].notna().all())


if __name__ == '__main__':
    unittest.main()
