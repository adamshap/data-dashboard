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
    def test_sort_uses_verified_period_even_after_timeout(self):
        from source_releases import apply_ppi_dates
        from datetime import datetime, timezone
        now = datetime(2026,12,15,15,tzinfo=timezone.utc)
        history = {"ppi":{"2026-11":["2026-12-15",-.1],"2026-10":["2026-11-13",.1]}}
        source = "BLS \u00b7 Producer prices"
        items = [{"source":source,"id":key,"through":"2026-11"} for key in ("ppi","ppi_core",*CODES)]
        panel = {"series":items}
        from source_releases import collect
        records, errors = collect(panel, fetch=lambda _:self.fail("Unnecessary network lookup"),
                                  now=now, ppi_dates=history["ppi"])
        self.assertFalse(errors)
        self.assertEqual(records[source]["date"],"2026-12-15")
        apply_ppi_dates(panel, history, now)
        self.assertEqual(panel["source_releases"][source]["date"],"2026-12-15")
        panel = {"series":items}
        items[-1]["through"]="2026-10"
        apply_ppi_dates(panel, history, now)
        self.assertEqual(panel["series_releases"][items[-1]["id"]]["date"],"2026-11-13")
        self.assertEqual(panel["series_releases"]["ppi"]["date"],"2026-12-15")

    def test_release_download_codes(self):
        import update_all
        self.assertEqual(update_all.BLS_CODES, BLS_CODES)
        self.assertEqual(set(update_all.BLS_CODES), set(CODES.values()))
        self.assertTrue(set(update_all.CPI_CODES).isdisjoint(BLS_CODES))

    def test_batch_fallback_and_retry(self):
        from unittest.mock import patch
        import update_all
        import pandas as pd
        frame = pd.DataFrame({code:[100,101] for code in CODES.values()},
                             index=['2026-10-01','2026-11-01']).rename_axis('observation_date')
        complete = frame.to_csv().encode()
        partial = frame.iloc[:,:-1].to_csv().encode()
        saved = {}
        with patch.object(update_all, 'direct_bls_prices', return_value=partial) as direct, \
             patch.object(update_all, 'fetch', side_effect=[partial, complete]) as backup:
            with self.assertRaises(ValueError):
                update_all.refresh_industries(saved, {}, '2026-11')
            self.assertFalse(saved)
            rows = update_all.refresh_industries(saved, {}, '2026-11')
            direct.assert_called_with(None, BLS_CODES, '2026-11')
            self.assertEqual(set(backup.call_args.args[0].split('id=')[1].split(',')),set(CODES.values()))
            self.assertEqual({r['id'] for r in rows},set(CODES))
            self.assertEqual({r['through'] for r in rows},{'2026-11'})

    def test_partial_ppi_does_not_activate_late_models(self):
        from pce_nowcast import complete_release_signals
        month, day = '2026-11','2026-12-15'
        h = {code:{month:[day,0.0]} for code in CODES.values()}
        self.assertEqual(len(h),13)
        for code in CODES.values():
            for signals in (list(PPI),list(CPI+PPI)):
                with self.subTest(code=code,signals=signals):
                    pending = [s for s in signals if s in CPI]
                    for missing in ({},{month:['2026-12-16',0.1]},{month:[day,None]}):
                        self.assertEqual(complete_release_signals({**h,code:missing},month,signals,day),pending)
                    self.assertEqual(complete_release_signals(h,month,signals,day),signals)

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
            for target, late in (("core","direct_core_ridge"),("headline","combined")):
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
                    if expected == "direct_core_ridge":
                        self.assertEqual(info["seasonal_penalty"],1200)
                        self.assertEqual(info["detailed_share"],0.8)

    def test_direct_core_precision_and_vintage_gate(self):
        h = load_first_releases()
        t, origin = "2026-11", "2026-12-15"
        s = CPI + PPI
        keys = component_signals(h, t, s, origin)
        now = [0, 0] + [h[k][t][1] for k in s]
        values = [h[k][t][1] for k in keys]
        method, weights, terms = {}, {}, {}
        def run():
            return bridge_prediction(h,t,1,s,origin,now,None,keys,values,measure="core",
                                     weights=weights,method=method,terms=terms)[0]
        y = run()
        self.assertEqual(method["model"],"direct_core_ridge")
        self.assertAlmostEqual(sum(terms.values()),y)
        self.assertIn("WPU402101", weights)
        self.assertNotIn("cpi",weights)
        self.assertNotIn("ppi",weights)
        self.assertAlmostEqual(h["CPILFESL"][t][1],0.24477788)
        now[0:5] = [99]*5  # rounded lags and headline aggregates are unused
        self.assertAlmostEqual(run(),y)
        h["CPILFESL"][t][1] += .05
        self.assertGreater(run(),y)
        for code, month in [("WPU402101",t),("CPILFESL",t),("PCEPILFE","2026-10")]:
            stamp = h[code][month][0]
            h[code][month][0] = "2099-01-01"
            run()
            self.assertEqual(method["model"],"bridge_pending_detail")
            h[code][month][0] = stamp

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
                direct = target=="core" and signals==both
                self.assertEqual(count,len(details)+int(direct))
                self.assertTrue(all(weights[c]>0 for c in CODES.values()))
                if signals==both:
                    self.assertGreater(sum(weights.get(k,0) for k in signals+details),sum(weights.values())*.5)


if __name__ == "__main__":
    unittest.main()
