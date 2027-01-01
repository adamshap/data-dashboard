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
        self.prior = {key: dict(period="2026-12", modelVersion="A", value=2.1, releases={"series": "2026-10"},
                                updates=[["2026-12-14T12:00:00Z", 2], ["2026-12-15T12:00:00Z", 2.1]],
                                drivers=[["Oil prices", .1]]) for key in self.keys}
        for key, row in self.prior.items():
            if key.startswith(("wage-", "activity-", "gdp-")):
                row["period"] = "2026Q4"
            elif key.endswith("/3"):
                row["period"] = "2027-02"
            elif key.endswith("/12"):
                row["period"] = "2027-11"
        self.current = copy.deepcopy(self.prior)

    def test_horizon_coverage_with_unchanged_counts(self):
        for _, measure, keys in groups():
            if not measure:
                continue
            now, three, twelve = keys
            for period in ("", None, self.current[three]["period"]):
                with self.subTest(key=twelve, period=period):
                    rows = dict(self.current)
                    rows[twelve] = dict(rows[twelve], period=period)
                    with self.assertRaisesRegex(ValueError, twelve):
                        validate(rows, self.prior)
            rows = dict(self.current)
            rows[f"{measure}/6"] = rows.pop(now)
            with self.assertRaisesRegex(ValueError, now):
                validate(rows, self.prior)

    def test_unchanged_news_then_new_period(self):
        validate(self.current, self.prior)
        for row in self.current.values():
            row["updates"].append(["2026-12-16T12:00:00Z", 2.2])
            row["value"] = 2.2
            row["releases"]["series"] = "2026-11"
        validate(self.current, self.prior)
        next_period = {"2026Q4": "2027Q1", "2026-12": "2027-01", "2027-02": "2027-03", "2027-11": "2027-12"}
        for row in self.current.values():
            row.update(period=next_period[row["period"]], updates=row["updates"][-1:], drivers=[])
        validate(self.current, self.prior)
        validate(self.current, self.current)

    def test_new_target_rejects_recycled_comparison_or_reversed_period(self):
        for key in self.keys:
            with self.subTest(key=key):
                old = self.prior[key]
                later = str(int(old["period"][:4])+1) + old["period"][4:]
                earlier = str(int(old["period"][:4])-1) + old["period"][4:]
                for period in (later, earlier, "2026-13", "2026Q5"):
                    changed = {**self.prior, key: dict(old, period=period)}
                    with self.assertRaisesRegex(ValueError, key):
                        validate(changed, self.prior)
        for key, period in (("headline/3", "2027-03"), ("core_cpi/12", "2027-12")):
            moved = dict(self.prior[key], period=period, drivers=[],
                         updates=[["2026-12-16T12:00:00Z", 2.1]])
            with self.assertRaisesRegex(ValueError, "horizon"):
                validate({**self.prior, key: moved}, self.prior)

    def test_new_target_starts_after_previous_publication(self):
        key = "employment-barometer"
        old = self.prior[key]
        new = dict(old, period="2027-01", drivers=[], updates=old["updates"][-1:])
        with self.assertRaisesRegex(ValueError, "previous target"):
            validate({**self.prior, key: new}, self.prior)
        new.update(updates=[["2026-12-16T12:00:00Z", 2.1]])
        validate({**self.prior, key: new}, self.prior)

    def test_first_reading_preserved_and_new_reading_requires_news(self):
        key = "employment-barometer"
        old = self.prior[key]
        old.update(updates=old["updates"][:1], drivers=[], value=2)
        changed = self.current[key]
        with self.assertRaisesRegex(ValueError, "without a new data release"):
            validate(self.current, self.prior)
        changed["releases"]["unrelated"] = "2026-11"
        with self.assertRaisesRegex(ValueError, "without a new data release"):
            validate(self.current, self.prior)
        old["releaseDetails"] = {"series": ["2026-12-14", 100]}
        changed["releaseDetails"] = {"series": ["2026-12-15", 101]}
        validate(self.current, self.prior)
        changed["updates"][0][0] = "2026-12-13T12:00:00Z"
        with self.assertRaisesRegex(ValueError, "lost or rewrote"):
            validate(self.current, self.prior)

    def test_tightness_history_cannot_disappear_or_restart(self):
        key = "tightness-barometer"
        self.prior[key] = self.prior["employment-barometer"]
        with self.assertRaisesRegex(ValueError, key):
            validate(self.current, self.prior)
        self.current[key] = dict(self.prior[key], drivers=[], updates=self.prior[key]["updates"][-1:])
        with self.assertRaisesRegex(ValueError, key):
            validate(self.current, self.prior)

    def test_tracking_reset_on_any_dial_even_after_a_version_change(self):
        for key in self.keys:
            with self.subTest(key=key):
                row = self.current[key]
                row.update(modelVersion="B", updates=row["updates"][-1:], drivers=[],
                           earlierSegments=[self.prior[key]])
                with self.assertRaisesRegex(ValueError, key):
                    validate(self.current, self.prior)
                self.current[key] = copy.deepcopy(self.prior[key])

    def test_refit_cannot_mix_models_or_replace_history_with_two_points(self):
        for key in self.keys:
            with self.subTest(key=key):
                row = self.current[key]
                row.update(modelVersion="B", value=2.4, drivers=[["New data", .3]])
                row["updates"].append(["2026-12-16T12:00:00Z", 2.4])
                with self.assertRaisesRegex(ValueError, "labeled release replay"):
                    validate(self.current, self.prior)
                row["recalculatedThrough"] = row["updates"][-2][0]
                with self.assertRaisesRegex(ValueError, "through the current reading"):
                    validate(self.current, self.prior)
                row["updates"].pop(0)
                row["recalculatedThrough"] = row["updates"][-1][0]
                with self.assertRaisesRegex(ValueError, "omits prior release dates"):
                    validate(self.current, self.prior)
                row["updates"].insert(0, ["2026-12-14T12:00:00Z", 2.05])
                self.prior[key]["releases"] = {"series": "2026-10"}
                row["releases"] = {"series": "2026-10", "new_feature": "2026-11"}
                with self.assertRaisesRegex(ValueError, "without a new data release"):
                    validate(self.current, self.prior)
                row["releases"]["series"] = "2026-11"
                validate(self.current, self.prior)
                self.current[key] = copy.deepcopy(self.prior[key])

    def test_refit_with_archived_inputs_and_later_republication(self):
        key = "employment-barometer"
        row = self.current[key]
        start = ["2026-12-14T12:00:00Z", 2.4]
        end = ["2026-12-15T12:00:00Z", 2.5]
        row.update(modelVersion="B", value=2.5, updates=[["2026-12-16T12:00:00Z", 2.5]],
                   drivers=[], dataComparison=dict(points=[start], baseline=start, ending=end,
                                                   drivers=[["Claims", .1]]))
        validate(self.current, self.prior)
        republish = copy.deepcopy(self.current)
        republish[key]["updates"] = [start, end, *row["updates"]]
        del republish[key]["dataComparison"]
        with self.assertRaisesRegex(ValueError, "archived release comparison"):
            validate(republish, self.current)
        mixed = copy.deepcopy(self.current)
        mixed[key]["updates"].append(["2026-12-17T12:00:00Z", 2.5])
        with self.assertRaisesRegex(ValueError, "mixed as published"):
            validate(mixed, self.prior)
        row["dataComparison"]["ending"][1] = 2.6
        with self.assertRaisesRegex(ValueError, "first published reading"):
            validate(self.current, self.prior)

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

    def test_all_point_pairs_need_their_own_reconciled_explanation(self):
        for row in self.current.values():
            a, b = row["updates"]
            c = ["2026-12-16T12:00:00Z", 2.08]
            row["releases"]["series"] = "2026-11"
            row.update(value=2.08, updates=[a, b, c], drivers=[["Rents", -.02]],
                       movements=[dict(before=a, after=b, drivers=row["drivers"]),
                                  dict(before=b, after=c, drivers=[["Rents", -.02]])])
        validate(self.current, self.prior, require_intervals=True)
        for key in self.keys:
            for wrong in ([], [self.current[key]["movements"][1]]*2,
                          [dict(self.current[key]["movements"][0], drivers=[["Rents", -.02]]),
                           self.current[key]["movements"][1]]):
                modified = dict(self.current)
                modified[key] = dict(self.current[key], movements=wrong)
                with self.assertRaisesRegex(ValueError, key):
                    validate(modified, self.current)
        key = "headline/3"
        modified = copy.deepcopy(self.current)
        modified[key]["movements"][0]["drivers"][0][0] = "Rents"
        with self.assertRaisesRegex(ValueError, "changed attribution"):
            validate(modified, self.current)

    def test_explanation_must_show_source_and_amount(self):
        stats = [["Published", "Dec"], ["Dec 14", "2.00%"], ["Dec 15", "2.10%"], ["Change", "+0.10 pp"]]
        row = self.current["headline/now"]
        check_breakdown(stats + [["Oil prices", "+0.10 pp"]], row)
        for missing in ([], [["Oil prices", "-0.10 pp"]], [["Wrong release", "+0.10 pp"]]):
            with self.assertRaises(ValueError):
                check_breakdown(stats + missing, row)

    def test_monthly_needle_precision_and_small_movements(self):
        row = self.current["core/now"]
        for delta, text in [(.002, "↑ <0.01 pp"), (-.003, "↓ <0.01 pp")]:
            row["updates"][-1][1] = 2 + delta
            row["drivers"] = [["Oil prices", delta]]
            stats = [["Published", "Dec"], ["Dec 14", "2.00%"], ["Dec 15", "2.00%"],
                     ["Change", text], ["Oil prices", text]]
            check_breakdown(stats, row, monthly=True)
            for i, invalid in [(2, "2.0%"), (3, "0.00 pp"), (4, "↓ <0.01 pp" if delta > 0 else "↑ <0.01 pp")]:
                bad = copy.deepcopy(stats)
                bad[i][1] = invalid
                with self.assertRaises(ValueError):
                    check_breakdown(bad, row, monthly=True)


if __name__ == "__main__":
    unittest.main()
