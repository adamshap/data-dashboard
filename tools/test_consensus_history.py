import json
import unittest
from unittest.mock import patch
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from zoneinfo import ZoneInfo

import consensus_history as survey
import release_comparison as rc


class ConsensusHistory(unittest.TestCase):
    release = survey.parse("2027-01-08T08:30:00-05:00")

    def setUp(self):
        self.doc = dict(source=survey.SOURCE, observations=[])
        self.history = self.doc["observations"]

    def event(self, ticker="USNFP", **kwargs):
        return dict(country="US", ticker="ECONOMICS:" + ticker, actual=None, actualRaw=None,
                    forecast=0, scale="K" if ticker == "USNFP" else None,
                    referenceDate="2026-12-31T00:00:00Z", date=survey.utc(self.release),
                    period="Q4 2026" if ticker == "USGDPQQ" else "Dec. 2026") | kwargs

    def capture(self, seconds, *rows):
        survey.collect(self.doc, rows, self.release - timedelta(seconds=seconds))

    def test_all_series_changes_cutoffs_and_month_rollover(self):
        tickers = {t for fields in rc.FIELDS.values() for t, _ in fields}
        self.assertEqual(tickers, survey.TICKERS)
        for ticker in tickers:
            self.capture(3600, self.event(ticker, forecast=1))
            self.capture(10, self.event(ticker))
            self.capture(0, self.event(ticker, forecast=4))
            self.capture(-1, self.event(ticker, forecast=5))
            period = "2026Q4" if ticker == "USGDPQQ" else "2026-12"
            self.assertEqual(survey.latest(self.history, ticker, period, self.release)["value"], 0)
            self.assertIsNone(survey.latest(self.history, ticker, period, self.release + timedelta(days=1)))
            self.assertIsNone(survey.latest(self.history, ticker, "2027-01", self.release))
        self.assertEqual(len(self.history), 14)

    def test_exclude_unverified_values(self):
        for change in (dict(actual=0), dict(actualRaw=0), dict(country="CA"), dict(forecast=None),
                       dict(forecast=False), dict(forecast=float("nan"))):
            self.capture(6000, self.event(**change))
        self.assertEqual(self.history, [])
        with self.assertRaises(ValueError):
            self.capture(60, self.event(), self.event())
        for change in (dict(scale="M"), dict(period="Nov. 2026")):
            with self.assertRaises(ValueError):
                self.capture(60, self.event(**change))

    def test_reject_bad_archive(self):
        self.capture(10, self.event())
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "record"
            path.write_text(json.dumps(self.doc))
            self.assertEqual(survey.read(path), self.doc)
            self.history[0]["observed"] = survey.utc(self.release)
            path.write_text(json.dumps(self.doc))
            with self.assertRaises(ValueError):
                survey.read(path)

    def jobs(self, previous=()):
        packet = dict(period="2026-12", released="2027-01-08",
                      series=dict(payems_change={"reported":[75]}, unrate={"reported":[4.0]}))
        archive = dict(previous=previous, history={t: {"2026-12": [["2027-01-07T17:00:00Z", 3, "1-1"]]}
                                                   for t in ("USNFP", "USUR")})
        with patch.object(rc, "calendar_rows", return_value=[self.event(actual=80, forecast=999)]), patch.object(
                rc, "datetime", wraps=rc.datetime) as clock:
            clock.now.return_value = self.release + timedelta(hours=1)
            rc.attach(dict(jobs=packet, gdp=[], cpi={}, pce={}), {"jobs": survey.utc(self.release)},
                      {}, ZoneInfo("America/New_York"), archive, self.history)
        return packet["comparison"]

    def test_no_post_release_backfill_and_cached_reading_survives(self):
        self.capture(10, self.event(forecast=67))
        with patch("builtins.print"):
            first = self.jobs()
            self.assertEqual(first[0]["actual"], 80)
            self.assertEqual(first[0]["consensus"], 67)
            self.assertEqual(first[0]["consensusAt"], self.history[0]["observed"])
            self.assertIsNone(first[1]["consensus"])
            self.history.clear()
            self.assertEqual(self.jobs([("2026-12","2027-01-08",row) for row in first]), first)
            self.assertIsNone(self.jobs()[0]["consensus"])

    def test_gdp_releases_have_separate_consensus(self):
        self.capture(600, self.event("USGDPQQ", forecast=3.5))
        later = self.release + timedelta(days=28)
        self.capture(500, self.event("USGDPQQ", date=survey.utc(later), forecast=3.1))
        self.assertEqual(survey.latest(self.history, "USGDPQQ", "2026Q4", self.release)["value"], 3.5)
        self.assertEqual(survey.latest(self.history, "USGDPQQ", "2026Q4", later)["value"], 3.1)


if __name__ == "__main__":
    unittest.main()
