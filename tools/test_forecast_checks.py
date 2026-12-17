"""Regression tests for the public forecast release checks, without private inputs."""
import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "automation" / "tests"))
from check_forecast_disclosures import check_breakdown, groups, validate


class ForecastChecks(unittest.TestCase):
    def setUp(self):
        self.keys = [key for _, _, keys in groups() for key in keys]
        self.assertEqual(len(set(self.keys)), 18)
        self.prior = {key: dict(period="2026-12", modelVersion="A", value=2.1,
                                updates=[["2026-12-14T12:00:00Z", 2], ["2026-12-15T12:00:00Z", 2.1]],
                                drivers=[["Oil prices", .1]]) for key in self.keys}
        self.current = copy.deepcopy(self.prior)

    def test_unchanged_news_then_new_period(self):
        validate(self.current, self.prior)
        for row in self.current.values():
            row["updates"].append(["2026-12-16T12:00:00Z", 2.2])
            row["value"] = 2.2
        validate(self.current, self.prior)
        for row in self.current.values():
            row.update(period="2027-01", updates=row["updates"][-1:], drivers=[])
        validate(self.current, self.prior)
        validate(self.current, self.current)

    def test_tracking_reset_on_any_dial_even_after_a_version_change(self):
        for key in self.keys:
            with self.subTest(key=key):
                row = self.current[key]
                row.update(modelVersion="B", updates=row["updates"][-1:], drivers=[],
                           earlierSegments=[self.prior[key]])
                with self.assertRaisesRegex(ValueError, key):
                    validate(self.current, self.prior)
                self.current[key] = copy.deepcopy(self.prior[key])

    def test_lost_explanation_wrong_endpoint_and_partial_loss(self):
        for wrong in ({"drivers": []}, {"drivers": [["Prices", -.1]]}, {"value": 2.3},
                      {"updates": [["2026-12-13T12:00:00Z", 2], ["2026-12-15T12:00:00Z", 2.1]]}):
            row = self.prior["headline/now"]
            self.current["headline/now"] = dict(row, **wrong)
            with self.assertRaisesRegex(ValueError, "headline/now"):
                validate(self.current, self.prior)

    def test_gdpnow_handoff_and_comparable_replay(self):
        key = "activity-barometer"
        row = self.current[key]
        row.update(updates=row["updates"][-1:], releases={"gdpnow_atlanta": "2026-12-15"}, drivers=[])
        validate(self.current, self.prior)
        baseline = copy.deepcopy(self.current)
        row["dataComparison"] = dict(baseline=self.prior[key]["updates"][0], change=.1, releases="GDPNow")
        validate(self.current, baseline)
        with self.assertRaisesRegex(ValueError, key):
            validate(baseline, self.current)

    def test_explanation_must_show_source_and_amount(self):
        stats = [["Published", "Dec"], ["Dec 14", "2.00%"], ["Dec 15", "2.10%"], ["Change", "+0.10 pp"]]
        row = self.current["headline/now"]
        check_breakdown(stats + [["Oil prices", "+0.10 pp"]], row)
        for missing in ([], [["Oil prices", "-0.10 pp"]], [["Wrong release", "+0.10 pp"]]):
            with self.assertRaises(ValueError):
                check_breakdown(stats + missing, row)


if __name__ == "__main__":
    unittest.main()
