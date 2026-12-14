"""Check published industry indexes, their release timing and the two PCE bridges."""
from pathlib import Path
import json
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "automation"))
from industry_ppi import CODES, BLS_CODES
from pce_nowcast import CPI, PPI, component_signals, historical_example, bridge_prediction, load_first_releases
from inflation_bridge_inputs import BridgePanel


class IndustryTests(unittest.TestCase):
    def test_dashboard_and_forecasts(self):
        snapshot = json.loads((ROOT / "data.json").read_bytes())
        items = {s["id"]:s for s in snapshot["series"]}
        self.assertEqual(BLS_CODES[CODES["ppi_health"]], "PCUASHC--ASHC--")
        self.assertEqual(CODES["ppi_air_domestic"], "PCU4811114811111")
        for key,code in CODES.items():
            s = items[key]
            self.assertEqual(s["code"], code)
            self.assertEqual(s["seasonal_adjustment"], "NSA")
            i = snapshot["dates"].index(s["through"])
            self.assertAlmostEqual(s["rates"]["monthly"][i],100*(s["levels"][i]/s["levels"][i-1]-1),places=4)
        models = json.loads((ROOT / "barometer-measures.json").read_bytes())["measures"]
        forecasts = [json.loads((ROOT / f"barometer-{name}.json").read_bytes()) for name in ("quarter","year")]
        forecasts.extend(f for group in models.values() for f in group.values())
        self.assertEqual(len(forecasts),8)
        for f in forecasts:
            for key in CODES:
                self.assertGreater(f["importance"][key],0)
                self.assertEqual(f["bls_input_months"][key],items[key]["through"])

    def test_release_stages(self):
        import datetime
        history = load_first_releases()
        snapshot = json.loads((ROOT / "data.json").read_bytes())
        panel = BridgePanel(snapshot, history)
        month = "2024-06"
        both = CPI + PPI
        origin = max(history[k][month][0] for k in both)
        ppi_day = history["ppi"][month][0]
        before = (datetime.date.fromisoformat(ppi_day)-datetime.timedelta(days=1)).isoformat()
        self.assertFalse(set(CODES.values()).intersection(component_signals(history,month,both,before)))
        self.assertTrue(CODES.keys() <= panel.inputs(month,before,()).values.keys())
        self.assertFalse(CODES.keys() & panel.inputs(month,origin,both).values.keys())
        for signals in (PPI, both):
            details = component_signals(history, month, signals, origin)
            self.assertTrue(set(CODES.values()).issubset(details))
            for target in ("headline","core"):
                example = historical_example(history,month,1,signals,measure=target)
                weights = {}
                _,count = bridge_prediction(history,month,1,signals,origin,example[0],
                    panel.inputs(month,origin,signals), details,[history[k][month][1] for k in details],
                    measure=target,weights=weights)
                self.assertEqual(count,len(details))
                self.assertTrue(all(weights[c]>0 for c in CODES.values()))
                if signals==both:
                    self.assertGreater(sum(weights[k] for k in signals+details),sum(weights.values())*.5)


if __name__ == "__main__":
    unittest.main()
