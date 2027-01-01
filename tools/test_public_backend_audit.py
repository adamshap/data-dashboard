"""Fault injection against in-memory copies of public releases only."""
from copy import deepcopy
import unittest
from unittest.mock import patch

if __package__:
    from . import backend_audit as audit
else:
    import backend_audit as audit


def snapshot():
    fields = ("headline", "core", "cpi", "core_cpi")
    basket = {"dates": ["2026-12"], "bea_through": "2026-12", "series": []}
    release = dict(period="2026-12", date="2027-01-23")
    basket.update(cpi_through="2026-12", bea_release_date=release["date"],
                  updated_at="2027-01-23T17:00:00Z",
                  source_releases={"BEA": release, "BLS via FRED": release})
    for key in fields:
        for name, x in ((key, 0.3), ("supply_" + key + "_pce", 0.1),
                        ("demand_" + key + "_pce", 0.2), ("ambiguous_" + key + "_pce", 0)):
            basket["series"].append(dict(id=name, through="2026-12", rates=dict(monthly=[x], year=[x])))
    history = [dict(date="2026-12", value=1, position=0.5)]
    base = dict(history=history, position=0.5, version="a", as_of="2026-12")
    rows = {"data": basket, "barometer": base, "barometer-measures": dict(version="a", measures={})}
    for h, label in ((3, "quarter"), (12, "year")):
        end = f"2027-{h:02d}"
        f = dict(base, forecast_horizon_months=h, value=1, contributions={"x": 1},
                 importance={"x": 1}, target_end=end, history=[dict(history[0], target_end=end)],
                 bls_input_months={"cpi": "2026-12"}, breadth_input_months={"core": "2026-12"})
        rows["barometer-" + label] = f
        for key in fields[1:]:
            index = rows["barometer-measures"]["measures"].setdefault(key, {})
            index[str(h)] = dict(f, measure=key)
    for name in audit.FORECASTS:
        rows[name] = dict(base, as_of="2027-01-02", as_of_month="2027-01", target_period="2026-12",
                          history=[dict(history[0], target_period="2026-12")],
                          input_vintages={"x": "2026-12", "y": "2026-12"},
                          value=1, contributions={"x": 1}, importance={"x": 1})
    return rows


class AuditTest(unittest.TestCase):
    def setUp(self):
        self.old = snapshot()
        self.current = deepcopy(self.old)
        self.jobs = self.current["employment-barometer"]

    def run_audit(self):
        def read(root, name):
            return (self.old if root == "prior" else self.current)[name]

        with patch.object(audit, "read", side_effect=read):
            return audit.audit("current", "prior")

    def test_no_mutations_or_false_alarm_at_new_year(self):
        self.assertEqual(self.run_audit(), ([], []))
        self.assertEqual(self.current, self.old)

    def test_within_month_future_vintage(self):
        self.jobs["input_vintages"]["x"] = "2027-01-03"
        self.assertIn("future vintage", str(self.run_audit()[0]))

    def test_historical_survey_leakage(self):
        self.jobs["history"][0]["consensus_release"] = "2027-01-01"
        self.assertIn("later vintage", str(self.run_audit()[0]))

    def test_incomplete_panel(self):
        del self.jobs["input_vintages"]["y"]
        self.jobs["input_vintages"]["x"] = "2025-03"
        errors, warnings = self.run_audit()
        self.assertFalse(errors)
        for phrase in ("regressed", "coverage decreased", "six months"):
            self.assertIn(phrase, str(warnings))

    def test_stale_inflation_predictor(self):
        self.current["barometer-year"]["bls_input_months"]["cpi"] = "2026-11"
        self.assertIn("trails available", str(self.run_audit()[1]))

    def test_revised_forecast_and_unchanged_inputs(self):
        self.jobs["value"] = self.jobs["history"][0]["value"] = self.jobs["contributions"]["x"] = 2
        self.assertIn("without new input", str(self.run_audit()[1]))
        self.jobs["input_vintages"]["x"] = "2027-01-01"
        self.assertEqual(self.run_audit(), ([], []))

    def test_partial_writes_and_horizon_drift(self):
        self.jobs["value"] = 12
        self.current["barometer-year"]["history"][0]["target_end"] = "2028-12"
        self.current["activity-barometer"]["contributions"]["x"] = -1
        errors, _ = self.run_audit()
        for phrase in ("last history", "horizon mismatch", "do not sum"):
            self.assertIn(phrase, str(errors))

    def test_missing_and_nonfinite_values(self):
        self.jobs["value"] = float("nan")
        self.assertTrue(self.run_audit()[0])
        del self.current["barometer-measures"]
        self.assertTrue(self.run_audit()[0])

    def test_stale_metadata_does_not_block_revision(self):
        self.current["data"]["source_releases"]["BEA"]["date"] = "2027-01-24"
        errors, warnings = self.run_audit()
        self.assertFalse(errors)
        self.assertIn("BEA release metadata", str(warnings))

    def test_tightness_and_wage_can_have_different_horizons(self):
        self.current["tightness-barometer"].update(kind="tightness", forecast_horizon_months=3)
        self.current["wage-barometer"].update(kind="wage", forecast_horizon_months=None)
        errors, _ = self.run_audit()
        self.assertEqual(len(errors), 1)
        self.assertIn("tightness horizon", errors[0])

    def test_decomposition_break(self):
        self.current["data"]["series"][1]["rates"]["monthly"][0] += 1
        self.assertIn("decomposition diverges", str(self.run_audit()[1]))


if __name__ == "__main__":
    unittest.main()
