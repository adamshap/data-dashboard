from unittest import main, TestCase
from forecast_archive import record, recover
from release_comparison import FIELDS, instant, frozen, attach
from zoneinfo import ZoneInfo
from unittest.mock import patch


def inputs(value, month="2027-01"):
    return {key: {"value": value, "updates": [["2027-02-01T01:00:00Z", value]],
                  "unit": "k" if ticker == "USNFP" else "pp",
                  "period": "2027Q1" if ticker == "USGDPQQ" else month}
            for fields in FIELDS.values() for ticker, key in fields}


class ArchiveTest(TestCase):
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
        history = record({}, inputs(0.15, "2026-10"), "2026-11-05T01:00:00Z", "1-1")
        reports = dict(jobs=dict(period="2026-10", released="2026-11-06"), gdp=[], pce={}, cpi={})
        cached = {("2026-10", "2026-11-06", key): (0, 1, v)
                  for key, v in (("USNFP", 2), ("USUR", None))}
        with patch("release_comparison.previous", return_value=cached):
            attach(reports, {"jobs":"2026-11-06T13:30:00Z"}, {}, ZoneInfo("America/New_York"),
                   {"history": history})
        self.assertEqual([r["forecast"] for r in reports["jobs"]["comparison"]], [2, 0.15])


if __name__ == "__main__":
    main()
