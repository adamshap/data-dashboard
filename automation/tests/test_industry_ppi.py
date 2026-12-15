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
    def test_release_download_codes(self):
        import update_all
        self.assertEqual(update_all.BLS_CODES, BLS_CODES)
        self.assertEqual(set(update_all.BLS_CODES), set(CODES.values()))
        self.assertTrue(set(update_all.CPI_CODES).isdisjoint(BLS_CODES))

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

    def test_calendar_extends_across_year_end(self):
        from datetime import date
        from pce_nowcast import ensure_pce_month
        panel = dict(dates=["2025-12"],bea_through="2025-12",
                     series=[dict(levels=[100],rates={"monthly":[0.3]})])
        for _ in range(2):
            ensure_pce_month(panel, date(2026,1,30))
        self.assertEqual(panel["dates"],["2025-12","2026-01"])
        self.assertEqual(panel["series"][0]["levels"],[100,None])
        self.assertEqual(panel["series"][0]["rates"]["monthly"],[0.3,None])

    def test_pce_release_window_in_both_orders(self):
        from datetime import date, timedelta
        from pce_nowcast import forecast
        h = load_first_releases()
        snapshot = json.loads((ROOT / "data.json").read_bytes())
        # Replay dated observations only. Never substitute a later live snapshot.
        snapshot["updated_at"] = "2099-01-01"
        for month, first in (("2026-08","ppi"), ("2026-10","cpi")):
            first_day = h[first][month][0]
            second_day = max(h[k][month][0] for k in CPI+PPI)
            self.assertLess(first_day,second_day)
            for target, late in (("core","bottom_up"),("headline","combined")):
                release = date.fromisoformat(h[target][month][0])
                for day,expected in [(date.fromisoformat(first_day),"bridge"),
                                     (date.fromisoformat(second_day),late),
                                     (release-timedelta(days=1),late), (release,"bridge")]:
                    info = {}
                    rows = forecast(snapshot, day, measure=target, method=info)
                    periods = [snapshot["dates"][i] for i,_,_ in rows]
                    from inflation_bridge_inputs import offset
                    self.assertEqual(periods[0], month if day < release else offset(month,1))
                    self.assertEqual(month in periods, day < release)
                    self.assertEqual(info["model"],expected,(month,day,target))
                    if expected == "bottom_up":
                        self.assertEqual(set(info["components"]),{5,12,154,160,172,207})
                        combined = sum(info["components"].values()) + info["remainder_monthly"]
                        self.assertAlmostEqual(rows[0][1],100*((1+combined/100)**12-1))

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
