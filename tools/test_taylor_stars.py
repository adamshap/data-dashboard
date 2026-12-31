"""Offline checks for Taylor star sources. Set TAYLOR_LIVE_TEST=1 to test downloads."""
import io
import math
import os
import unittest
from datetime import date

from openpyxl import Workbook

import taylor_stars as stars


def workbook(name, rows):
    doc = Workbook()
    doc.active.title = name
    for row in rows:
        doc.active.append(row)
    buf = io.BytesIO()
    doc.save(buf)
    doc.close()
    return buf.getvalue()


class TestStars(unittest.TestCase):
    def test_lw_uses_one_sided_values_and_live_link(self):
        name = "Laubach_Williams_current_estimates.xlsx"
        f = workbook("data", [
            ["Final data point: 2027Q2"],
            [None, "One-Sided Estimates", "Two-Sided Estimates"],
            ["Date", "rstar", "rstar"],
            [date(2027, 4, 1), -0.22, 2.34],
            [date(2027, 1, 1), 1.5, 3.51],
        ])
        page = (f'<a href="https://external.example/{name}">wrong</a>'
                f'<a href="Holston_{name}">HLW</a>'
                f'<a href="/new/{name}?lang=en&amp;hash=123">LW</a>').encode()
        remote = {stars.NY_PAGE: page, stars.NY + "/new/" + name + "?lang=en&hash=123": f}
        self.assertEqual(stars.SOURCES["lw"](remote.__getitem__),
                         {"date": "2027-04-01", "value": -0.22})

    def test_hlw_us_natural_rate_not_growth_or_foreign(self):
        f = workbook("HLW Estimates", [
            ["Final data point: 2026Q3"],
            [None, "Trend Growth (g), Annualized", "Natural Rate (r*)", None],
            ["Date", "US", "US", "Canada"],
            [date(2026, 7, 1), 2.56, 1.09, 1.81],
        ])
        remote = {stars.NY_DATA + "Holston_Laubach_Williams_current_estimates.xlsx": f}
        self.assertEqual(stars.hlw(remote.__getitem__), {"date": "2026-07-01", "value": 1.09})

    def test_duplicate_estimate_group_or_date(self):
        for sheet, group, label in [("data", "One-Sided Estimates", "rstar"),
                                    ("HLW Estimates", "Natural Rate (r*)", "US")]:
            with self.subTest(sheet=sheet):
                f = workbook(sheet, [[None, group, group], ["Date", label, label],
                                     [date(2026, 7, 1), 1.01, 1.87]])
                with self.assertRaisesRegex(ValueError, "Expected one New York Fed group"):
                    stars._ny(f, sheet != "data")
        f = workbook("LM_RealRate", [["Date", "Date", "Median"],
                                     [date(2026, 7, 1), date(2026, 4, 1), 1.87]])
        with self.assertRaisesRegex(ValueError, "date column"):
            stars._lm_book(f)

    def test_reject_truncated_new_york_workbook(self):
        f = workbook("data", [
            ["Final data point: 2027Q1"], [None, "One-Sided Estimates"],
            ["Date", "rstar"], [date(2026, 10, 1), 0.9],
        ])
        remote = {stars.NY_DATA + "Laubach_Williams_current_estimates.xlsx": f}
        with self.assertRaises(ValueError):
            stars.lw(remote.__getitem__)

    def test_lubik_matthes_chart_median_and_excel_fallback(self):
        data = (b"<pre>dates,lower16,median,upper84\n"
                b"2026-06-30,.98,1.23,2.33\n2026-09-30,1.01,1.87,2.65</pre>")
        f = workbook("LM_RealRate", [
            ["Date", "Lower Bound", "Median", "Upper Bound"],
            [date(2026, 9, 30), 1.01, 1.87, 2.65],
        ])
        truncated = data.replace(b"1.01,1.87,2.65", b"1.01,")
        for remote in [{stars.LM_PAGE: data}, {stars.LM_XLSX: f},
                       {stars.LM_PAGE: truncated, stars.LM_XLSX: f}]:
            self.assertEqual(stars.lm(remote.__getitem__), {"date": "2026-07-01", "value": 1.87})

    def test_lm_year_end_iso_date_after_excel_date(self):
        f = workbook("LM_RealRate", [
            ["Date", "Median"],
            [date(2026, 9, 30), 1.87],
            ["2026-12-31", 1.98],
        ])
        self.assertEqual(stars.lm({stars.LM_XLSX: f}.__getitem__),
                         {"date": "2026-10-01", "value": 1.98})

    def test_lm_conflicting_latest_excel_and_iso_dates(self):
        rows = [[date(2026, 12, 31), 1.87], ["2026-12-31", 1.98]]
        for pair in (rows, rows[::-1]):
            f = workbook("LM_RealRate", [["Date", "Median"], *pair])
            with self.assertRaisesRegex(ValueError, "Conflicting neutral rates"):
                stars.lm({stars.LM_XLSX: f}.__getitem__)

    def test_lm_duplicate_median(self):
        f = workbook("LM_RealRate", [
            ["Date", "Median", "Median"], [date(2026, 9, 30), 1.01, 1.87],
        ])
        with self.assertRaisesRegex(ValueError, "Expected one Richmond Fed Median column"):
            stars.lm({stars.LM_XLSX: f}.__getitem__)

    def test_lm_ambiguous_date(self):
        f = workbook("LM_RealRate", [
            ["Date", "Median"], [date(2026, 1, 1), 1.87], ["04/01/2026", 1.98],
        ])
        with self.assertRaisesRegex(ValueError, "Ambiguous neutral rate date"):
            stars.lm({stars.LM_XLSX: f}.__getitem__)

    def test_lm_conflicting_quarter(self):
        f = workbook("LM_RealRate", [
            ["Date", "Median"], [date(2026, 1, 1), 1.87], ["2026-03-31", 1.98],
        ])
        with self.assertRaisesRegex(ValueError, "Conflicting neutral rates"):
            stars.lm({stars.LM_XLSX: f}.__getitem__)

    def test_named_zaman_scalar_and_precise_vintage(self):
        f = workbook("Parameters", [
            ["r*, median implied long-run value from SEP (%)", 1.25],
            ["ralt*, Saeed Zaman's smoothed mean estimate, most recent value (%)", 1.45566145],
            ["Based on data and forecasts available as of November 20, 2026."],
        ])
        page = b'<a href="/moved/policy_rules_spreadsheet.xlsx?hash=new">Download</a>'
        urls = {stars.CLE_PAGE: page, "https://www.clevelandfed.org/moved/policy_rules_spreadsheet.xlsx?hash=new": f}
        self.assertEqual(stars.zaman(urls.__getitem__), {"date": "2026-11-20", "value": 1.45566145})

    def test_zaman_repeated_as_of_dates(self):
        rows = [
            ["ralt*, Saeed Zaman's smoothed mean estimate, most recent value (%)", 1.45566145],
            ["Based on data and forecasts available as of December 31, 2026."],
        ]
        def read(note):
            book = workbook("Parameters", rows + [[note]])
            return stars.zaman({stars.CLE_XLSX: book}.__getitem__)

        self.assertEqual(read("Available as of December 31, 2026.")["date"], "2026-12-31")
        with self.assertRaisesRegex(ValueError, "Conflicting as-of dates"):
            read("Available as of January 1, 2027.")

    def test_dsge_mean_forecast_excludes_overlapping_history(self):
        data = (b"dates,mean_history,mean_forecast,90.0%_ub\n"
                b"2026-06-30,2.5,,3.3\n2026-09-30,2.78,2.78,3.45\n"
                b"2026-12-31,,3.08,4.1\n2027-03-31,,3.06,4.2\n")
        f = workbook("Real Natural Rate (Percent)", [
            ["Forecast"], ["dates", "mean_history", "mean_forecast"],
            [date(2026, 9, 30), 2.78, 2.78],
            [date(2026, 12, 31), None, 3.08], [date(2027, 3, 31), None, 3.06],
        ])
        for remote in [{stars.DSGE_CSV: data}, {stars.DSGE_BOOK: f}]:
            self.assertEqual(stars.dsge(remote.__getitem__),
                             {"date": "2026-10-01", "quarters": {"2026-Q4": 3.08, "2027-Q1": 3.06}})

    def test_dsge_missing_or_invalid_data(self):
        for bad in ["2027-06-30,,3.1", "2026-12-31,,3.2", "2027-03-31,,nan"]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                stars._path([dict(zip(["dates", "mean_history", "mean_forecast"], r.split(",")))
                             for r in ["2026-12-31,,3.08", bad]])

    @unittest.skipUnless(os.environ.get("TAYLOR_LIVE_TEST") == "1", "Live Fed downloads disabled")
    def test_live(self):
        import requests

        def fetch(url):
            response = requests.get(url, timeout=30)
            response.raise_for_status()
            return response.content

        for name, reader in stars.SOURCES.items():
            with self.subTest(source=name):
                result = reader(fetch)
                d = date.fromisoformat(result["date"])
                if name != "zaman":
                    self.assertEqual(d.day, 1)
                    self.assertIn(d.month, (1, 4, 7, 10))
                if name == "dsge":
                    self.assertGreaterEqual(len(result["quarters"]), 8)
                    self.assertTrue(all(map(math.isfinite, result["quarters"].values())))
                else:
                    self.assertTrue(math.isfinite(result["value"]))


if __name__ == "__main__":
    unittest.main()
