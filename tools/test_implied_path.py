"""Public NY Fed annual forwards and SF Fed adjusted bill rates."""
from datetime import datetime
from io import BytesIO
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from unittest.mock import patch
import update_implied_path as path
from update_implied_path import annual_forwards, bill_premiums, bill_rows, treasury_bills, verified_forwards


HEADERS = (b"Date,13 WEEKS BANK DISCOUNT,13 WEEKS COUPON EQUIVALENT,"
           b"26 WEEKS BANK DISCOUNT,26 WEEKS COUPON EQUIVALENT\n")


class ImpliedPath(unittest.TestCase):
    def test_adjusted_bills(self):
        from openpyxl import Workbook
        def workbook(three_month, premium=-0.00013365, duplicate=False):
            book = Workbook()
            book.remove(book.active)
            for name, prefix, values in (
                ("Treasury Yields", "OBSYLD", [0.047576, 0.047556, 0.047543]),
                ("Term Premium", "OTERMP", [premium, 0.00009155, 0.00069952]),
                ("Average Expected Rate", "OAVGEXP", [three_month, 0.04746445, 0.04684348]),
            ):
                sheet = book.create_sheet("Observed " + name)
                sheet.append(["DATE", prefix + "03MO", prefix + "06MO", prefix + "01YR"])
                sheet.append([datetime(1998, 1, 2), *values])
                if duplicate and prefix == "OTERMP":
                    sheet["E1"] = "OTERMP03MO"
                    sheet["E2"] = 0.002
            raw = BytesIO()
            book.save(raw)
            return raw.getvalue()
        self.assertEqual(bill_premiums(workbook(0.04770965)), {"1998-01-02": (-0.00013365, 0.00009155)})
        with self.assertRaisesRegex(ValueError, "disagree"):
            bill_premiums(workbook(0.047576))
        self.assertEqual(bill_premiums(workbook(0.047576, 0))["1998-01-02"][0], 0)
        with self.assertRaisesRegex(ValueError, "Invalid SF Fed data"):
            bill_premiums(workbook(0.047576, False))
        with self.assertRaisesRegex(ValueError, "OTERMP03MO"):
            bill_premiums(workbook(0.04770965, duplicate=True))

    def test_bill_quotes_use_investment_yields_and_same_day_premiums(self):
        quotes = treasury_bills(HEADERS + b"1/2/02,1.71,1.74,1.81,1.85\n"
                                b"12/22/2026,4.34,4.45,4.49,4.66\n12/23/2026,4.34,4.45,4.50,4.67\n")
        rates = bill_rows({"2002-01-02": (0, 0), "2026-12-23": (-0.00013365, 0.00009155)}, quotes)
        self.assertEqual(len(rates), 2)
        self.assertEqual(rates[-1], ["2026-12-23", 4.4387939, 4.6071569])
        self.assertNotEqual(rates[-1][1], 4.770965)  # The fitted curve excludes bills.

    def test_reject_invalid_bill_quotes(self):
        row = b"12/23/2026,4.34,4.45,4.50,4.67\n"
        with self.assertRaisesRegex(ValueError, "Missing Treasury bill column"):
            treasury_bills(HEADERS.replace(b"13 WEEKS BANK DISCOUNT", b"Other") + row)
        with self.assertRaisesRegex(ValueError, "Truncated Treasury bill row"):
            treasury_bills(HEADERS + row + b"12/24/2026,4.34,4.45\n")
        with self.assertRaisesRegex(ValueError, "Duplicate Treasury bill column"):
            treasury_bills(HEADERS.rstrip() + b",13 WEEKS COUPON EQUIVALENT\n"
                           b"12/23/2026,4.34,1.01,4.50,4.67,4.45\n")
        for bad in (row+row, row.replace(b"4.45", b""), row.replace(b"4.67", b"0.0467"),
                    row.replace(b"4.45", b"4.76"), row.replace(b"4.67", b"NaN")):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                treasury_bills(HEADERS+bad)

    def test_only_skip_fully_blank_bill_quotes(self):
        valid = HEADERS + b'"12/23/2026",4.34,4.45,4.50,4.67\n'
        self.assertEqual(list(treasury_bills(valid + b'"12/25/2026",,,,\n')), ["2026-12-23"])
        with self.assertRaisesRegex(ValueError, "Missing"):
            treasury_bills(valid + b'"12/24/2026",4.34,,4.50,\n')

    def test_new_calendar_year(self):
        rates = {"2002-01-02": (0, 0), "2027-01-04": (0, 0)}
        def download(url):
            if url == path.SF_MODEL:
                return b"book"
            if url == path.BILL_ARCHIVE:
                return HEADERS + b"1/2/02,1.71,1.74,1.81,1.85\n"
            for year in range(2025, 2028):
                if url == path.BILL_YEAR.format(year=year):
                    return HEADERS + f"1/4/{year},4.34,4.45,4.50,4.67\n".encode()
            self.fail(url)
        with patch.object(path, "bill_premiums", return_value=rates):
            self.assertEqual([r[0] for r in path.adjusted_bills(download)], list(rates))

    def test_path_waits_for_every_source(self):
        days = ["2026-12-22", "2026-12-23", "2026-12-24"]
        daily = [[d, *([4]*10)] for d in days]
        bills = [[d, 4.44, 4.61] for d in days]
        funds = [dict(type="EFFR", effectiveDate=d, percentRate=4+i/10) for i,d in enumerate(days)]
        for ny, sf, fed in ((2,3,3),(3,2,3),(3,3,2),(3,3,3)):
            with self.subTest(ny=ny, sf=sf, fed=fed):
                data = path.align_path(daily[:ny], [], bills[:sf], funds[:fed][::-1])
                i = min(ny,sf,fed)-1
                self.assertEqual(data["effr"], [days[i], funds[i]["percentRate"]])
                self.assertEqual(data["bills"][-1][0], days[i])
        with self.assertRaises(ValueError):
            path.align_path(daily, [], bills[:1], funds[1:])

    def test_holiday_gaps_use_latest_shared_date(self):
        days = ["2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29"]
        daily = [[d, *([4]*10)] for d in days]
        bills = [[d, 4.44, 4.61] for d in days]
        funds = [dict(type="EFFR", effectiveDate=d, percentRate=4.14) for d in reversed(days)]
        data = path.align_path(daily, [], bills, funds[:1] + funds[2:])
        self.assertEqual(data["effr"], [days[-1], 4.14])
        data = path.align_path(daily[:-1], [], bills, funds[:1] + funds[2:])
        self.assertEqual(data["effr"], [days[1], 4.14])
        self.assertEqual(data["bills"], bills[:2])
        self.assertEqual(data["daily"], daily[:-1])

    def test_reject_missing_or_future_dates_even_outside_common_path(self):
        day = "2026-12-23"
        funds = [dict(type="EFFR", effectiveDate=day, percentRate=4.14)]
        series = dict(daily=[[day, *([4]*10)]], monthly=[[day, 4, 4]], bills=[[day, 4.44, 4.61]])
        for stamp in (None, "", "2026-02-30", "9999-12-31"):
            for key, rows in series.items():
                bad = rows + [[stamp, *rows[0][1:]]]
                with self.subTest(key=key, stamp=stamp), self.assertRaises(ValueError):
                    path.align_path(**{**series, key: bad}, observations=funds)
            with self.subTest(key="EFFR", stamp=stamp), self.assertRaises(ValueError):
                path.align_path(**series, observations=funds + [dict(funds[0], effectiveDate=stamp)])

    def test_reject_invalid_path_series_before_alignment(self):
        days = ["2026-12-24", "2026-12-28"]
        series = dict(daily=[[d, *([4]*10)] for d in days],
                      monthly=[["2026-11-30", 4, 4], [days[1], 4, 4]],
                      bills=[[d, 4.44, 4.61] for d in days])
        funds = [dict(type="EFFR", effectiveDate=d, percentRate=4.14) for d in days]
        for key, rows in series.items():
            for bad in (rows[::-1], rows + rows[-1:],
                        [rows[0], [*rows[1][:-1], math.inf]],
                        [rows[0], [*rows[1][:-1], math.nan]]):
                with self.subTest(key=key, bad=bad), self.assertRaises(ValueError):
                    path.align_path(**{**series, key: bad}, observations=funds)

        for rate in (None, True, math.inf, math.nan):
            with self.subTest(rate=rate), self.assertRaises(ValueError):
                path.align_path(**series, observations=[dict(funds[-1], percentRate=rate)])

    def test_reject_overlapping_bill_sources(self):
        archive = HEADERS + b"1/2/02,1.71,1.74,1.81,1.85\n1/2/25,4.34,4.45,4.50,4.67\n"
        annual = HEADERS + b"1/2/25,4.34,4.45,4.49,4.66\n"
        rates = {"2002-01-02": (0, 0), "2025-01-02": (0, 0)}
        with patch.object(path, "bill_premiums", return_value=rates), self.assertRaises(ValueError):
            path.adjusted_bills({path.SF_MODEL: b"", path.BILL_ARCHIVE: archive,
                                 path.BILL_YEAR.format(year=2025): annual}.__getitem__)

    def test_reject_incomplete_stored_bills(self):
        days = ["2026-12-22", "2026-12-23", "2026-12-24"]
        daily = [[d, *([4]*10)] for d in days]
        funds = [dict(type="EFFR", effectiveDate=d, percentRate=4.14) for d in days]
        for rates in ([4.44], [None, 4.61]):
            bills = [[days[0], 4.44, 4.61], [days[1], *rates]]
            with self.subTest(rates=rates), self.assertRaises(ValueError):
                path.align_path(daily, [], bills, funds)

    def test_incomplete_update_keeps_last_good_file(self):
        days = ["2026-12-22", "2026-12-23", "2026-12-24"]
        good = dict(daily=[[d, *([4]*10)] for d in days], monthly=[[days[0], 4, 4]],
                    effr=[days[-1],4.14], bills=[[d,4.44,4.61] for d in days])
        with TemporaryDirectory() as folder:
            target = Path(folder)/"path.json"
            initial = json.dumps(good).encode()
            target.write_bytes(initial)
            for key in ("daily", "monthly", "bills"):
                bad = {**good, key:good[key][1:]}
                with patch.object(path, "build", return_value=bad), self.assertRaises(ValueError):
                    path.refresh(None, target)
                self.assertEqual(target.read_bytes(), initial)
            with patch.object(path, "build", side_effect=TimeoutError), self.assertRaises(TimeoutError):
                path.refresh(None, target)
            self.assertEqual(target.read_bytes(), initial)
            revised = dict(good, effr=[days[-1],4.15])
            with patch.object(path, "build", return_value=revised):
                path.refresh(None, target)
            self.assertEqual(json.loads(target.read_bytes()), revised)

    def test_reject_duplicate_acm_yield(self):
        from unittest.mock import Mock
        headers = ["DATE", "ACMRNY01", *[f"ACMRNY{n:02}" for n in range(1, 11)]]
        data = ["16-Dec-2026", 3.75, 4.59, 4.55, 4.51, 4.47, 4.44, 4.41, 4.38, 4.36, 4.34, 4.31]
        sheet = Mock(nrows=2, row_values=[headers, data].__getitem__)
        with self.assertRaisesRegex(ValueError, "Duplicate ACM yield column: ACMRNY01"):
            path.rows(sheet)

    def test_repair_only_from_complete_curve(self):
        rates = [3 + i / 8 for i in range(10)]
        expected = annual_forwards(rates)
        with patch("update_implied_path.annual_forwards", return_value=[1] * 10):
            self.assertEqual(verified_forwards(rates), expected)
            for invalid in (rates[:-1], [float("nan")] + rates[1:]):
                with self.assertRaises(ValueError):
                    verified_forwards(invalid)

    def test_reviewed_vintages(self):
        source = Path(__file__).resolve().parents[1] / "assets/implied-path.json"
        payload = json.loads(source.read_bytes())
        bills = payload["bills"]
        self.assertEqual(bills[-1][0], payload["effr"][0])
        self.assertIn(bills[-1][0], {r[0] for r in payload["daily"]})
        self.assertEqual(bills[0][0], "2002-01-02")
        self.assertEqual([r[0] for r in bills], sorted({r[0] for r in bills}))
        self.assertTrue(all(len(row)==3 and all(math.isfinite(rate) for rate in row[1:]) for row in bills))
        reference = {
            "2026-12-16": [4.59, 4.51, 4.43, 4.36, 4.31, 4.27, 4.22, 4.18, 4.15, 4.11],
            "2026-11-16": [4.37, 4.56, 4.51, 4.45, 4.39, 4.33, 4.28, 4.24, 4.20, 4.16],
        }
        # Freeze the model inputs because the Fed can re-estimate historical yields.
        reviewed = {
            "2026-12-16": [4.59403491720472, 4.549920937298324, 4.508313772355185, 4.47197337536376, 4.439774447394876, 4.4106500286711805, 4.383844960360245, 4.3588472720294025, 4.335312739958005, 4.313009843309655],
            "2026-11-16": [4.374279496159886, 4.46643161776571, 4.482440681448522, 4.474482051632466, 4.457507927905296, 4.436981953159085, 4.415148788432847, 4.393004767827872, 4.371022504736973, 4.349441271022348],
        }
        rows = {date: values for date, *values in payload["daily"]}
        for date, values in reference.items():
            self.assertIn(date, rows)
            self.assertEqual([round(v, 2) for v in annual_forwards(reviewed[date])], values)
        if payload["effr"][0] == "2026-12-16":
            self.assertEqual(payload["effr"][1], 4.14)
        self.assertEqual(payload["monthly"][0][0][:4], "1961")
        self.assertEqual(payload["daily"][-1][0], max(rows))
        self.assertTrue(all(len(row) == 3 for row in payload["monthly"]))


if __name__ == "__main__":
    unittest.main()
