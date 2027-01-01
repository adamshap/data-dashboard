import json
from pathlib import Path
from unittest import main, TestCase
from forecast_archive import capture, record, recover, sealed
from release_comparison import FIELDS, instant, frozen, attach
from zoneinfo import ZoneInfo
from unittest.mock import Mock, patch


def inputs(value, month="2027-01", updated="2027-02-01T01:00:00Z"):
    return {key: {"value": value, "updates": [[updated, value]],
                  "unit": "k" if ticker == "USNFP" else "pp",
                  "period": "2027Q1" if ticker == "USGDPQQ" else month}
            for fields in FIELDS.values() for ticker, key in fields}


def page(archive):
    return '<script id="forecast-archive" type="application/json">' + json.dumps(archive) + '</script>'


class ArchiveTest(TestCase):
    def test_capture_binds_dials_to_release_and_carries_comparisons(self):
        marker = "2-1 " + "a" * 40
        history = record({}, inputs(1), "2027-02-02T00:00:00Z", "1-1")
        raw = json.dumps(inputs(2))
        html = page(sealed(dict(history=history, release="2-1"), raw.encode()))
        html += ('<script id="release-data">{"jobs":{"period":"2026-12","released":"2027-01-08",'
                 '"comparison":[{"ticker":"USNFP","actual":0}]}}</script>')
        prior, output = Mock(), Mock()
        with patch("forecast_archive.deployment_time", return_value="2027-02-03T00:00:00Z"), \
                patch("forecast_archive.time.sleep"), patch("forecast_archive.fetch") as fetch:
            fetch.side_effect = [marker, html, json.dumps(inputs(1))] * 3
            with self.assertRaisesRegex(ValueError, "Dial file"):
                capture(prior, output, "3-1")
            prior.write_text.assert_not_called()
            output.write_text.assert_not_called()
            fetch.side_effect = [marker, html, raw, marker]
            capture(prior, output, "3-1")
        result = json.loads(output.write_text.call_args.args[0])
        self.assertEqual(result["previous"][0][2]["actual"], 0)
        self.assertEqual(result["history"]["USNFP"]["2027-01"][-1], ["2027-02-03T00:00:00Z", 2, "2-1"])
        self.assertNotIn("previous", sealed(result, raw.encode()))

    def test_legacy_history_rollover_and_integrity(self):
        marker = "3-1 " + "a" * 40
        history = record({}, inputs(1), "2027-02-02T00:00:00Z", "1-1")
        record(history, inputs(2, "2027-02"), "2027-02-03T00:00:00Z", "2-1")
        legacy = dict(history=history, release="3-1")
        self.assertEqual(recover(page(legacy), marker), legacy)
        archive = sealed(legacy, b"{}")
        del history["USNFP"]["2027-01"]
        with self.assertRaisesRegex(ValueError, "Damaged"):
            recover(page(archive), marker)
        points = history["USGDPQQ"]["2027Q1"]
        for bad in [[], points[::-1], [points[0]] * 2, [["bad"]], [[points[0][0], True, "1-1"]],
                    [[points[0][0], 1, "bad"]], [["2027-02-03", 1, "2-1"]]]:
            history["USGDPQQ"]["2027Q1"] = bad
            with self.subTest(points=bad), self.assertRaises(ValueError):
                recover(page(legacy), marker)

    def test_future_dial_and_past_targets(self):
        with self.assertRaisesRegex(ValueError, "Unverified"):
            record({}, inputs(1), "2027-02-01T00:59:59Z", "1-1")
        history = record({}, inputs(1), "2027-02-01T01:00:00Z", "1-1")
        with self.assertRaisesRegex(ValueError, "conflicts"):
            record(history, inputs(2), "2027-02-01T01:00:00Z", "2-1")
        next_dials = inputs(2, "2027-02")
        next_dials["activity-barometer"]["period"] = "2027Q2"
        record(history, next_dials, "2027-02-02T01:00:00Z", "2-1")
        self.assertEqual(frozen({"history": history}, "USGDPQQ", "2027Q1", instant("2027-02-03T00:00:00Z")), 1)

    def test_publication_seals_only_final_forecasts(self):
        steps = (Path(__file__).resolve().parents[1] / ".github/workflows/publish-prepare.yml").read_text(encoding="utf8")
        # The next publication verifies the digest of the live file. A later
        # repair would otherwise break that verification on the next run.
        sequence = ["python automation/dial_details.py ", "python tools/repair_forecasts.py ",
                    "cp _site/assets/dial-details.json ", "python automation/tests/check_forecast_disclosures.py ",
                    "python tools/stage_release_days.py ", "node tools/private-build.cjs audit"]
        offsets = [steps.index(command) for command in sequence]
        self.assertEqual(offsets, sorted(offsets))
        self.assertEqual(steps.count("python tools/stage_release_days.py "), 1)

    def test_actual_publication_time_and_rolling_targets(self):
        history = {}
        for i, value in enumerate((0.11, 0.22, 0.22, 0.33, 0.44)):
            record(history, inputs(value), f"2027-02-05T13:{27+i}:00Z", f"{i}-1")
        record(history, inputs(0.55, "2027-02"), "2027-02-07T03:00:00Z", "6-1")
        cutoff = instant("2027-02-05T08:30:00-05:00")
        self.assertEqual(len(history), 7)
        for ticker in history:
            period = "2027Q1" if ticker == "USGDPQQ" else "2027-01"
            self.assertEqual(frozen({"history":history}, ticker, period, cutoff), 0.22)
            self.assertIsNone(frozen({"history":history}, ticker, "2026-11", cutoff))
        self.assertEqual(len(history["USUR"]["2027-01"]), 4)

    def test_missing_or_stale_archive_cannot_restart_tracking(self):
        marker = "2-1 " + "a" * 40
        with patch("forecast_archive.subprocess.check_output", return_value=b"tools/forecast_archive.py"):
            with self.assertRaises(ValueError):
                recover('<script id="release-data"></script>', marker)
        with self.assertRaises(ValueError):
            recover('<script id="forecast-archive" type="application/json">{"release":"1-1"}</script>', marker)

    def test_no_unverified_dials(self):
        for field, bad in (("unit", "pp"), ("value", None), ("value", 7)):
            dials = inputs(10)
            dials["employment-barometer"][field] = bad
            with self.assertRaises(ValueError):
                record({}, dials, "2027-02-05T13:29:59Z", "1-1")

    def test_backfill_cached_gap_without_overwriting_frozen_value(self):
        history = record({}, inputs(0.15, "2026-10", "2026-11-04T12:00:00Z"), "2026-11-05T01:00:00Z", "1-1")
        reports = dict(jobs=dict(period="2026-10", released="2026-11-06"), gdp=[], pce={}, cpi={})
        cached = {("2026-10", "2026-11-06", key): dict(actual=0, consensus=1, forecast=v)
                  for key, v in (("USNFP", 2), ("USUR", None))}
        with patch("release_comparison.previous", return_value=cached):
            attach(reports, {"jobs":"2026-11-06T13:30:00Z"}, {}, ZoneInfo("America/New_York"),
                   {"history": history})
        self.assertEqual([r["forecast"] for r in reports["jobs"]["comparison"]], [2, 0.15])


if __name__ == "__main__":
    main()
