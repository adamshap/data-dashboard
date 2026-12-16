"""Inputs shared by monthly and longer-horizon inflation forecasts."""
from datetime import date
import json
from pathlib import Path
import sys
import unittest

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/"automation"))
from barometer import BREADTH_IDS, OIL_IDS, live_bls_features, oil_predictors
from inflation_bridge_inputs import BridgePanel
from pce_nowcast import MEASURES, forecast
from pce_wti import market_prices, oil_signal


class InflationInputTests(unittest.TestCase):
    def test_release_dates_no_target_or_future_breadth(self):
        history = {"cpi": {"2024-10": ["2024-11-12",0.3], "2024-11": ["2024-12-12",0.2]},
                   "headline": {"2024-10": ["2024-11-25",0.1], "2024-11": ["2024-12-20",0.4]}}
        data = {"dates": ["2024-10","2024-11"], "series": [
            dict(id=f+"_breadth_raw_ge3", family=f.upper(), source=f, measure_type="breadth",
                 through="2024-11", rates={"reported":[20,40], "monthly":[15,30]}) for f in ("cpi","pce")]}
        panel = BridgePanel(data, history, include_oil=False)
        prior = panel.inputs("2024-11","2024-12-11",())
        self.assertEqual(list(prior.values.values()), [20,15,20,15])
        same_month = panel.inputs("2024-11","2024-12-12",("cpi",))
        self.assertEqual(list(same_month.values.values()), [40,30,20,15])
        row = same_month.training_row("2024-11","2024-12-12")
        self.assertTrue(np.isnan(row[:2]).all())
        self.assertEqual(row[2:], [20,15])
        self.assertEqual(same_month.training_row("2024-11","2024-12-20"), [40,30,20,15])

    def test_oil_is_capped_at_the_forecast_month(self):
        panel = BridgePanel({"series":[]}, {}, include_oil=False)
        panel.oil = {k: {"2024-10":[("2024-10-31",100)],
                         "2024-11":[("2024-11-29",110)],
                         "2024-12":[("2024-12-02",99),("2024-12-03",220)]} for k in OIL_IDS.values()}
        for live in (False, True):
            inputs = panel.inputs("2024-11","2024-12-14",(),live=live)
            self.assertEqual(set(inputs.values), set(OIL_IDS.values()))
            for key in OIL_IDS.values():
                self.assertEqual(inputs.dates[key], "2024-11-29")
                self.assertAlmostEqual(inputs.values[key],10)
            np.testing.assert_allclose(inputs.training_row("2024-11","2024-12-20"), [10,10])
        partial = panel.inputs("2024-12","2024-12-02",(),live=True)
        np.testing.assert_allclose(list(partial.values.values()), [-10,-10])
        np.testing.assert_allclose(partial.training_row("2024-12","2024-12-20"), [-10,-10])

    def test_same_published_oil_inputs_and_both_rates_for_each_model(self):
        data = json.loads((ROOT/"data.json").read_bytes())
        config = json.loads((ROOT/"automation/barometer-config.json").read_bytes())
        oil = json.loads((ROOT/"automation/heatmap-oil.json").read_bytes())
        as_of = max(data["updated_at"][:10], *(row["released"] for row in oil.values()))
        markets = market_prices(as_of)
        changes, _, meta, _ = oil_predictors(as_of)
        for code, key in OIL_IDS.items():
            current = oil[key]
            change, _, day = oil_signal(markets[key], current["as_of"][:7], as_of)
            self.assertEqual(day, current["as_of"])
            self.assertAlmostEqual(change, changes[code].iloc[-1])
            self.assertEqual(day, meta[key.removeprefix('commodity_')+'_price_through'])
        expected = BREADTH_IDS | {k+"_monthly" for k in BREADTH_IDS}
        for measure in MEASURES:
            with self.subTest(measure=measure):
                prices, months = live_bls_features(data, config, pd.PeriodIndex(data["dates"],freq="M"), measure=measure)
                self.assertTrue(expected <= prices.keys())
                for key in expected:
                    self.assertTrue(np.isfinite(prices[key]).any(),key)
                # The next reference month may not yet be on the dashboard calendar.
                if data['dates'][-1] <= (data['cpi_through'] if 'cpi' in measure else data['bea_through']):
                    continue
                weights, stamps, method = {}, {}, {}
                rows = forecast(data, date.fromisoformat(as_of), measure=measure, weights=weights, input_dates=stamps, method=method)
                if rows:
                    if method["model"] == "direct_core_ridge":
                        self.assertEqual(measure, "core")
                        self.assertEqual(expected & weights.keys(), {k for k in expected if k.startswith("pce_")})
                        self.assertFalse(any(k.startswith("cpi_breadth") for k in stamps))
                        self.assertEqual(stamps["WPU402101"], data["dates"][rows[0][0]])
                    else:
                        self.assertTrue(expected <= weights.keys())
                    for key in OIL_IDS.values():
                        self.assertIn(key,weights)
                        month = data["dates"][rows[0][0]]
                        oil_month = min(month, oil[key]["as_of"][:7])
                        expected_day = oil_signal(markets[key], oil_month, as_of)[2]
                        self.assertEqual(stamps[key], expected_day)
                        self.assertLessEqual(stamps[key][:7], month)


if __name__ == '__main__':
    unittest.main()
