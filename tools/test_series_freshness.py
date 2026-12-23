from datetime import date, datetime, timezone
import unittest
from pathlib import Path
from check_published_series import fingerprint, compare
from tempfile import TemporaryDirectory
from check_series_freshness import coverage_issues, gdpnow_issues, primary_release_issues

from check_series_freshness import atlanta_periods, check_period, compare_spending, overdue


class Freshness(unittest.TestCase):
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
