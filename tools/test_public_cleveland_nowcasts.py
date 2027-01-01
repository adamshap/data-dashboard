"""Synthetic monthly chart fixtures. No network or protected inputs."""
from datetime import datetime
import json
import unittest

import cleveland_nowcasts as fed


def panel(target="2026-12", labels=("12/31", "01/04")):
    cats = [{"label": d} for d in labels]
    cats.insert(1, {"label": "PCE Nov", "vline": "true"})
    series = []
    for name, value in [("Core CPI Inflation", "-0.004"), ("PCE Inflation", "0.135"),
                        ("CPI Inflation", "0"), ("Core PCE Inflation", "-0.18")]:
        points = [{"value": value if not i else "0.41", "tooltext": f"{name}{{br}}{d}{{br}}"}
                  for i, d in enumerate(labels)]
        series.append(dict(seriesname=name, data=points))
        series.append(dict(seriesname="Actual " + name, data=[{"value": ""} for _ in labels]))
    return dict(chart={"subcaption": target, "yaxisname": "Month-over-month percent change"},
                categories=[{"category": cats}], dataset=series)


def quotes(panels, day="2026-12-31", targets=None):
    def read(url):
        if url != fed.DATA or "nowcast_month.json" not in url:
            raise AssertionError("Unexpected source")
        return json.dumps(panels).encode()
    cutoff = datetime.fromisoformat(day + "T17:00:00-05:00")
    return fed.estimates(targets or dict.fromkeys(fed.SERIES, "2026-12"), cutoff, read)


class MonthlyNowcasts(unittest.TestCase):
    def test_names_zero_negative_and_no_lookahead(self):
        values = quotes([panel()])
        self.assertEqual({k: v["value"] for k, v in values.items()}, {
            "headline/now": "0.14%", "core/now": "-0.18%", "cpi/now": "0.00%", "core_cpi/now": "0.00%"})
        self.assertEqual({v["date"] for v in values.values()}, {"2026-12-31"})
        self.assertEqual({v["url"] for v in values.values()}, {fed.URL})

    def test_separate_reference_months(self):
        result = quotes([panel(), panel("2027-1", ("01/04",))], "2027-01-04",
                        {"headline/now": "2026-12", "cpi/now": "2027-01", "core/now": "2026-11",
                         "activity-barometer": "2026Q4"})
        self.assertEqual({k: v["value"] for k, v in result.items()},
                         {"headline/now": "0.41%", "cpi/now": "0.00%"})
        self.assertEqual(result["headline/now"]["date"], "2027-01-04")

    def test_excludes_actuals_and_no_backfill_from_prior_nonblank(self):
        data = panel()
        data["dataset"][3]["data"][1]["value"] = "0.36"
        data["dataset"][0]["data"][1]["value"] = ""
        self.assertEqual(set(quotes([data], "2027-01-04")), {"core/now", "cpi/now"})

    def test_freshness_and_early_cutoff(self):
        self.assertFalse(quotes([panel()], "2026-12-30"))
        self.assertTrue(quotes([panel()], "2027-01-11"))
        self.assertFalse(quotes([panel()], "2027-01-12"))

    def test_reject_other_horizon_duplicate_and_misalignment(self):
        for bad in ("horizon", "date", "length", "duplicate", "series"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                p = panel()
                if bad == "horizon":
                    p["chart"]["yaxisname"] = "Year-over-year percent change"
                if bad == "date":
                    p["dataset"][0]["data"][0]["tooltext"] = "Core CPI{br}12/30{br}"
                if bad == "length":
                    p["dataset"][0]["data"].pop()
                if bad == "series":
                    p["dataset"].append(p["dataset"][0])
                quotes([p, p] if bad == "duplicate" else [p])

    def test_bad_values(self):
        for bad in ("NaN", "Infinity", "1.2%", "2x", None, True):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                p = panel()
                p["dataset"][0]["data"][0]["value"] = bad
                quotes([p])

    def test_no_request_without_eligible_targets(self):
        self.assertEqual(fed.estimates({"employment-barometer": "2026-12"},
            datetime.fromisoformat("2026-12-31T17:00:00-05:00"), self.fail), {})


if __name__ == "__main__":
    unittest.main()
