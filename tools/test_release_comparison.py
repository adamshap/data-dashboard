from datetime import datetime
from unittest import TestCase, main
from unittest.mock import patch
from zoneinfo import ZoneInfo
import release_comparison as rc


class ReleaseComparison(TestCase):
    def setUp(self):
        self.date = "2026-12-10T13:30:00Z"
        self.release = datetime.fromisoformat(self.date.replace("Z", "+00:00"))
        self.event = dict(date=self.date, country="US", ticker="ECONOMICS:USIRMM",
                          period="Nov. 2026", forecast=0, actual=-0.1)

    def test_calendar_matches_one_exact_release_and_keeps_zero(self):
        def pick(*rows):
            return rc.event(rows, "USIRMM", "2026-11", self.release)
        self.assertEqual(pick(self.event), (-0.1, 0))
        self.assertEqual(pick(self.event, self.event), (None, None))
        for change in [dict(country="CA"), dict(period="Oct. 2026"),
                       dict(ticker="ECONOMICS:USCIRMM"), dict(date="2026-12-10T13:31:00Z")]:
            self.assertEqual(pick(self.event | change), (None, None))

    def test_last_published_before_cutoff_only(self):
        dial = dict(period="2026-11", unit="pp", value=999, updates=[
            ["2026-12-10T08:29:59-05:00", 0.18], ["2026-12-09T13:30:00Z", 0.15],
            [self.date, 0.5], ["2026-12-11T13:30:00Z", 0.7]])
        self.assertEqual(rc.published(dial, "2026-11", self.release, "pp"), 0.18)
        self.assertIsNone(rc.published(dial, "2026-11", self.release, "k"))
        self.assertIsNone(rc.published(dial, "2026-12", self.release, "pp"))

    def test_next_month_and_republication(self):
        packet = dict(period="2026-10", released="2026-11-10")
        reports = dict(cpi=packet, pce={}, jobs={}, gdp=[])
        prices = {key: {"observations": {"2026-10": ["2026-11-10", 0.2]}}
                  for key in ("cpi", "core_cpi")}
        def build():
            rc.attach(reports, {"cpi":"2026-11-10T13:30:00Z"}, prices, ZoneInfo("America/New_York"))
        survey = self.event | dict(period="Oct. 2026", date="2026-11-10T13:30:00Z")
        public = '{"cpi/now":{"period":"2026-10","unit":"pp","updates":[["2026-11-09T12:00:00Z",0.16]]}}'
        with patch.object(rc, "previous", return_value={}), patch.object(rc, "fetch", return_value=public), \
                patch.object(rc, "calendar_rows", return_value=[survey]):
            build()
        row, core = packet["comparison"]
        self.assertEqual((row["actual"], row["consensus"], row["forecast"]), (0.2, 0, 0.16))
        self.assertIsNone(core["forecast"])
        self.assertIsNone(core["consensus"])
        import json
        html = '<script id="release-data">' + json.dumps(reports) + '</script>'
        with patch.object(rc, "fetch", return_value=html), patch.object(rc, "calendar_rows", return_value=[]):
            build()
        self.assertEqual(packet["comparison"], [row, core])


if __name__ == "__main__":
    main()
