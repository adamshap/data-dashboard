from datetime import date, datetime, timezone
import unittest

from check_series_freshness import atlanta_periods, check_period, compare_spending, overdue


class Freshness(unittest.TestCase):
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
