from contextlib import redirect_stdout
from types import SimpleNamespace
from datetime import date, datetime, timezone
from http.client import IncompleteRead
import check_published_series as deployed
import gzip
from io import BytesIO, StringIO
import json
from unittest.mock import patch
import check_series_freshness as freshness
import unittest
from pathlib import Path
from check_published_series import fingerprint, compare
from tempfile import TemporaryDirectory
from check_series_freshness import coverage_issues, gdpnow_issues, primary_release_issues

from check_series_freshness import atlanta_periods, check_period, compare_spending, overdue


class Freshness(unittest.TestCase):
    def run_calendar_check(self, now, bls, *, updated="2027-01-13T13:30:00Z",
                           late=False, supplement=(), bea=RuntimeError("offline")):
        # Run the monitor end to end with small local panels and offline HTTP responses.
        month = "2026-11"
        def row(key):
            return dict(id=key, through=month, source="fixture")
        keys = ("headline", "core", "goods", "services", "cpi", "core_cpi", "ppi", "ppi_core",
                "ismi_cpi", "ismi_core_cpi")
        prices = dict(bea_through=month, updated_at=updated, series=list(map(row, keys)))
        empty = dict(bea_through=month, dates=[], series=[])
        panels = {"": prices, "labor-": dict(series=[row("jtsjol")]), "bea-quantity-": empty,
                  "spending-": empty, "pce-detail-": empty}
        live_rows = list(map(row, keys))
        if late:
            for item in live_rows:
                if item["id"] in ("headline", "ppi"):
                    item["through"] = "2026-10"
        served = [BytesIO(b'{"browser_data":"assets/data/abc.json"}'),
                  BytesIO(json.dumps(dict(series=live_rows)).encode())]
        records = [dict(IconAlias=alias, UpdatedDate="2027-01-20T12:00:00", Name=alias)
                   for alias in ("BIE", "CPI", "GDPNow")]
        with TemporaryDirectory() as folder:
            root = Path(folder)
            for prefix, panel in panels.items():
                (root / (prefix + "data.json")).write_bytes(json.dumps(panel).encode())
            (root / "tools").mkdir()
            (root / "tools/series_history.json").write_bytes(b"{}")
            (root / "pce-detail-manifest.json").write_bytes(b"{}")
            (root / "stock-closes.json.gz").write_bytes(gzip.compress(b"[]"))
            (root / "assets/coverage").mkdir(parents=True)
            coverage = [row(key) for key in ("a229rx0", "total_population", "population_growth")]
            (root / "assets/coverage/manifest.json").write_bytes(json.dumps(dict(series=coverage)).encode())
            output = StringIO()
            with (patch.multiple(freshness, ROOT=root, DATASETS=panels, COMPRESSED=set(), GROUPS={}),
                  patch.object(freshness, "check_dataset"), patch.object(freshness, "check"),
                  patch.object(freshness, "labor_schedule", return_value=[]),
                  patch.object(freshness, "download_calendar", side_effect=bea),
                  patch.object(freshness, "expected_prices", side_effect=bls),
                  patch("check_published_series.urlopen", side_effect=served) as live,
                  patch.object(freshness, "urlopen", return_value=BytesIO(
                      json.dumps(dict(ResearchData=records)).encode())) as atlanta,
                  patch.object(freshness, "coverage_issues", return_value=[]),
                  patch.object(freshness, "supplemental_issues", return_value=supplement) as extra,
                  redirect_stdout(output)):
                try:
                    freshness.main(datetime.fromisoformat(now))
                except SystemExit as exc:
                    self.assertTrue(exc.code)
                    self.assertIn("::error::", output.getvalue())
                else:
                    self.assertNotIn("::error::", output.getvalue())
                self.assertEqual(live.call_count, 2)
                atlanta.assert_called_once()
                extra.assert_called_once()
            return output.getvalue()

    def test_truncated_catalog_retries_only_incomplete_files(self):
        with (patch.object(deployed, "PANELS", ("labor-", "")), patch.object(deployed, "SUPPLEMENT", ()),
              patch.object(deployed.time, "sleep"), redirect_stdout(StringIO())):
            seen = []
            def compare_one(panel, expected, read):
                seen.append(panel)
                if panel == "labor-" and seen.count(panel) == 1:
                    raise IncompleteRead(b"partial")
            with patch.object(deployed, "compare", side_effect=compare_one):
                deployed.verify({"labor-": "a", "": "b"})
            self.assertCountEqual(seen, ["labor-", "labor-", ""])
            with patch.object(deployed, "compare", side_effect=IncompleteRead(b"partial")), \
                    self.assertRaisesRegex(SystemExit, "still differs"):
                deployed.verify({"labor-": "a", "": "b"})

    def test_interrupted_calendars_do_not_disable_independent_checks(self):
        report = self.run_calendar_check("2027-01-13T14:45Z", IncompleteRead(b"partial"),
                                         bea=IncompleteRead(b"partial"), supplement=["other late feed"])
        self.assertIn("BEA calendar unavailable", report)
        self.assertIn("BLS calendar unavailable", report)
        self.assertIn("::error::other late feed", report)

    def test_weekly_mortgage_deadline_including_holidays(self):
        def check(cutoff, observed):
            panel = {"series": [{"id": "mortgage_rate_30y", "source_as_of": observed},
                                 {"id": "mortgage_rate_15y", "source_as_of": observed}]}
            files = {"financial-manifest.json": '{"browser_data":"assets/data/ab.json"}',
                     "assets/data/ab.json": json.dumps(panel)}
            return freshness.mortgage_release_issues(datetime.fromisoformat(cutoff), files.__getitem__)
        self.assertFalse(check("2026-12-24T17:04:59Z", "2026-12-17"))
        self.assertEqual(len(check("2026-12-24T17:05:00Z", "2026-12-17")), 2)
        self.assertFalse(check("2026-12-24T17:05:00Z", "2026-12-24"))
        self.assertEqual(len(check("2026-11-25T17:05:00Z", "2026-11-19")), 2)
        self.assertFalse(check("2026-11-26T17:05:00Z", "2026-11-25"))

    def test_labor_release_deadline_and_lagging_publication(self):
        at = datetime.fromisoformat("2027-01-08T13:30Z")
        before = datetime.fromisoformat("2027-01-08T13:29Z")
        active = SimpleNamespace(at=at, month="2026-12")
        published = {"labor-manifest.json": '{"browser_data":"assets/data/ab.json"}',
                     "assets/data/ab.json": json.dumps({"series": [
                         {"id":"payems", "through":"2026-11"}, {"id":"unrate", "through":"2026-12"},
                         {"id":"jtsjol", "through":"2026-10"}]})}
        def check(panel, cutoff):
            return freshness.labor_release_issues(panel, at, cutoff, published.__getitem__)
        with patch.object(freshness, "labor_schedule", return_value=[("employment", active)]):
            self.assertEqual(check({}, before), [])
            self.assertEqual(check({}, at), ["Live release late: payems: 2026-11, expected 2026-12"])
        saved = {"updated_at":before.isoformat(), "series":[{"id":"jtsjol", "through":"2026-11"}]}
        with patch.object(freshness, "labor_schedule", side_effect=OSError("offline")), redirect_stdout(StringIO()):
            self.assertEqual(check(saved, at), ["Live release late: jtsjol: 2026-10, expected 2026-11"])

    def test_bea_outage_preserves_live_bls_deadline_and_other_checks(self):
        before = dict(cpi="2026-11", ppi="2026-11", imports="2026-10")
        after = dict(cpi="2026-12", ppi="2026-11")
        report = self.run_calendar_check("2027-01-13T13:55Z", [before, after], supplement=["stalled feed"])
        self.assertIn("::warning::BEA calendar unavailable: offline", report)
        self.assertIn("::error::Live release late: cpi: 2026-11, expected 2026-12", report)
        self.assertNotIn("late: ppi", report)
        self.assertIn("::error::stalled feed", report)

    def test_outages_alone_do_not_fail_or_bypass_the_grace_period(self):
        report = self.run_calendar_check("2027-01-13T13:54Z", RuntimeError("offline"), late=True)
        self.assertIn("::warning::BLS calendar unavailable", report)
        self.assertNotIn("::error::", report)
        report = self.run_calendar_check("2027-01-13T13:55Z", RuntimeError("offline"), late=True)
        self.assertIn("::error::Live release late: headline: 2026-10, expected 2026-11", report)

    def test_stale_bea_and_missing_import_calendar_keep_confirmed_price_checks(self):
        stale = "BEGIN:VEVENT\nSUMMARY:Personal Income and Outlays, May 2026\nDTSTART:20260615T123000Z\nEND:VEVENT"
        bls = [ValueError("imports"), dict(cpi="2026-12", ppi="2026-11"), OSError("offline")]
        report = self.run_calendar_check("2027-01-13T16:40Z", bls, bea=[stale])
        self.assertIn("BEA calendar is stale", report)
        self.assertIn("::error::ismi_cpi: 2026-11, expected 2026-12", report)
        self.assertIn("::error::Live release late: cpi: 2026-11, expected 2026-12", report)

    def test_outage_keeps_late_prices_visible_without_guessing_a_month(self):
        report = self.run_calendar_check("2027-01-13T14:00Z", OSError("offline"),
                                         updated="2027-01-13T13:35Z", late=True)
        self.assertNotIn("expected 2026-12", report)
        self.assertIn("::error::Live release late: ppi: 2026-10, expected 2026-11", report)

    def test_live_page_stuck_while_repository_has_advanced(self):
        files = {"manifest.json": b'{"browser_data":"assets/data/abc.json"}',
                 "assets/data/abc.json": b'{"series":[{"id":"headline","through":"2026-11"},'
                                        b'{"id":"core","through":"2026-10"}]}'}
        self.assertFalse(primary_release_issues("2026-10", {}, files.__getitem__))
        issues = primary_release_issues("2026-11", {"cpi":"2026-11"}, files.__getitem__)
        self.assertEqual(len(issues),3)
        self.assertIn("core: 2026-10",issues[0])

    def test_independent_frequencies_and_archives(self):
        today = date(2027, 4, 2)
        row = dict(id="example", through="2026-12")
        self.assertTrue(overdue(row, today, {}))
        self.assertFalse(overdue(dict(row, frequency="Quarterly"), today, {}))
        self.assertFalse(overdue(dict(row, frequency="Annual"), today, {}))
        self.assertFalse(overdue(row, today, {"example": "2026-12"}))
        self.assertTrue(overdue(row, today, {"example": "2022-01"}))

    def test_current_provider_page_but_stale_workbook(self):
        rows = [dict(IconAlias="BIE", UpdatedDate="2026-12-23T10:00:00", Name="BIE (December data)"),
                dict(IconAlias="CPI", UpdatedDate="2026-12-10T10:42:00", Name="CPI (November 2026)")]
        periods = atlanta_periods(rows, datetime(2026,12,23,14,tzinfo=timezone.utc))
        self.assertEqual(periods, {"CPI": "2026-11", "BIE": ""})
        stale = {"sticky_cpi": {"through": "2026-10"}}
        self.assertTrue(check_period(stale, stale, periods["CPI"]))
        self.assertEqual(atlanta_periods(rows, datetime(2026,12,24,tzinfo=timezone.utc))["BIE"],
                         "2026-12")

    def test_live_catalog_rejects_stale_file_with_current_manifest(self):
        files = {"manifest.json": b'{"browser_data":"assets/data/abc.json"}',
                 "assets/data/abc.json": b'{"series":[{"through":"2026-11"}]}'}
        expected = fingerprint("", files.__getitem__)
        compare("", expected, files.__getitem__)
        files["assets/data/abc.json"] = b'{"series":[{"through":"2026-10"}]}'
        with self.assertRaisesRegex(ValueError, "inflation"):
            compare("", expected, files.__getitem__)

    def test_revised_estimate_in_the_same_quarter(self):
        rows = [dict(IconAlias="GDPNow", UpdatedDate="2026-12-23T13:32:00",
                     Name="Estimate for 2026:Q4", Indicator="0.8%")]
        data = dict(dates=["2026-12"], series=[dict(id="gdpnow_atlanta", through="2026-12",
                    rates=dict(reported=[1.465431]))])
        before = datetime(2026,12,23,18,31,tzinfo=timezone.utc)
        after = datetime(2026,12,23,18,32,tzinfo=timezone.utc)
        self.assertFalse(gdpnow_issues(rows, data, before))
        self.assertTrue(gdpnow_issues(rows, data, after))
        data["series"][0]["rates"]["reported"] = [.812]
        self.assertTrue(gdpnow_issues(rows, data, after))
        data["series"][0]["source_release_date"] = "2026-12-23"
        self.assertFalse(gdpnow_issues(rows, data, after))

    def test_industry_history_does_not_hide_behind_current_aggregate(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / "assets/coverage/x.json"
            path.parent.mkdir(parents=True)
            row = dict(id="x", source="BLS · JOLTS", frequency="Monthly",
                       through="2026-09", rates={"reported":[]})
            data = dict(dates=["2026-09","2026-10"], series=[row])
            def issues():
                return coverage_issues(root,data,"2026-10",date(2026,12,23),{})
            path.write_text('{"id":"x","rates":{"reported":{"start":0,"values":[1,null]}}}')
            self.assertIn("JOLTS",issues()[0])
            row["through"] = "2026-10"
            self.assertIn("disagree",issues()[0])
            path.write_text('{"id":"x","rates":{"reported":{"start":0,"values":[1,2]}}}')
            self.assertFalse(issues())
            path.unlink()
            self.assertTrue(issues())

    def test_stalled_and_missing_sibling(self):
        rows = {"prices": {"through": "2026-11"}, "services": {"through": "2026-10"}}
        issues = check_period(rows, ["prices", "services", "goods"], "2026-11")
        self.assertEqual(len(issues), 2)
        self.assertIn("services", issues[0])
        self.assertIn("goods", issues[1])

    def test_revised_month_is_checked_across_tables_after_both_arrive(self):
        common = dict(bea_through="2026-11", dates=["2026-10", "2026-11"])
        spending = dict(common, series=[dict(id="nominal_goods", code="DGDSRC",
                        source="BEA · Nominal household spending", levels=[1200, 1400])])
        detail = dict(common, series=[dict(code="DGDSRC", levels=[1.2, 1.4])])
        self.assertFalse(compare_spending(spending, detail))
        detail["series"][0]["levels"][0] = 1.1
        self.assertIn("2026-10", compare_spending(spending, detail)[0])
        detail["bea_through"] = "2026-10"
        self.assertFalse(compare_spending(spending, detail))


if __name__ == "__main__":
    unittest.main()
