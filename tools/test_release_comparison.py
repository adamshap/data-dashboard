import json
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

    def jobs(self, prior=None, events=(), cutoff="2026-11-06T13:30:00Z", payroll=120):
        packet = dict(period="2026-10", released="2026-11-06",
                      series=dict(payems_change={"reported": [payroll]}, unrate={"reported": [4]}))
        html = '<script id="release-data">' + json.dumps({"jobs": prior or {}}) + '</script>'
        archive = dict(previous=rc.comparison_rows(html), history={
            ticker: {"2026-10": [["2026-11-06T13:29:00Z", 100, "1-1"],
                                 ["2026-11-06T14:00:00Z", 200, "2-1"]]}
            for ticker, _ in rc.FIELDS["jobs"]})
        with patch.object(rc, "calendar_rows", return_value=events), \
                patch.object(rc, "fetch", side_effect=AssertionError("unexpected second download")):
            rc.attach(dict(jobs=packet, gdp=[], pce={}, cpi={}), {"jobs": cutoff}, {},
                      ZoneInfo("America/New_York"), archive)
        return packet

    def test_corrected_cutoff_invalidates_cached_forecast_and_survey(self):
        late = "2026-11-06T15:00:00Z"
        event = dict(country="US", ticker="ECONOMICS:USNFP", period="Oct 2026",
                     date=late, actual=101, forecast=90)
        old = self.jobs(events=[event], cutoff=late)
        self.assertEqual(old["comparison"][0]["forecast"], 200)
        same = self.jobs(old, cutoff="2026-11-06T10:00:00-05:00")
        self.assertEqual(same["comparison"][0]["actual"], 101)
        corrected = self.jobs(old)["comparison"][0]
        self.assertEqual(corrected["forecast"], 100)
        self.assertIsNone(corrected["consensus"])
        with patch("builtins.print") as warning:
            self.assertIsNone(self.jobs(old, cutoff="2026-11-06T13:29:00Z")["comparison"][0]["forecast"])
            warning.assert_any_call("::warning::No pre-release publication for USNFP 2026-10")

    def test_jobs_provisional_actual_recovers_even_after_consensus_arrives(self):
        event = dict(country="US", ticker="ECONOMICS:USNFP", period="Oct 2026",
                     date="2026-11-06T13:30:00Z", forecast=90)
        first = self.jobs()
        self.assertTrue(first["comparison"][0]["provisional"])
        partial = self.jobs(first, [event], payroll=130)
        self.assertEqual(partial["comparison"][0]["actual"], 120)
        self.assertEqual(partial["comparison"][0]["consensus"], 90)
        verified = self.jobs(partial, [event | {"actual": 0}])
        row = verified["comparison"][0]
        self.assertEqual(row["actual"], 0)
        self.assertNotIn("provisional", row)
        self.assertEqual(self.jobs(verified, [event | {"actual": 135}])["comparison"][0], row)

    def test_gdp_revision_never_reuses_an_advance_forecast(self):
        packet = dict(period="2026Q2", stage=2, released="2026-08-27", series={"A191RL": {"q": [3.2]}})
        archive = dict(history={}, previous=[["2026Q2", "2026-08-27",
                                             dict(ticker="USGDPQQ", actual=3, consensus=3, forecast=2)]])
        rc.attach(dict(jobs={}, cpi={}, pce={}, gdp=[packet]), {}, {}, ZoneInfo("America/New_York"), archive)
        self.assertIsNone(packet["comparison"][0]["forecast"])
        self.assertEqual(packet["comparison"][0]["actual"], 3.2)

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
        html = '<script id="release-data">' + json.dumps(reports) + '</script>'
        with patch.object(rc, "fetch", return_value=html), patch.object(rc, "calendar_rows", return_value=[]):
            build()
        self.assertEqual(packet["comparison"], [row, core])


if __name__ == "__main__":
    main()
