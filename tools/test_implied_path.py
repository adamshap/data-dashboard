"""Public NY Fed annual forwards and SF Fed adjusted bill rates."""
from datetime import datetime
from io import BytesIO
import json
import math
from pathlib import Path
import unittest

from unittest.mock import patch
from update_implied_path import annual_forwards, bill_premiums, bill_rows, treasury_bills, verified_forwards


class ImpliedPath(unittest.TestCase):
    def test_adjusted_bills(self):
        from openpyxl import Workbook
        def workbook(three_month):
            book = Workbook()
            book.remove(book.active)
            for name, prefix, values in (
                ("Treasury Yields", "OBSYLD", [0.047576, 0.047556, 0.047543]),
                ("Term Premium", "OTERMP", [-0.00013365, 0.00009155, 0.00069952]),
                ("Average Expected Rate", "OAVGEXP", [three_month, 0.04746445, 0.04684348]),
            ):
                sheet = book.create_sheet("Observed " + name)
                sheet.append(["DATE", prefix + "03MO", prefix + "06MO", prefix + "01YR"])
                sheet.append([datetime(1998, 1, 2), *values])
            raw = BytesIO()
            book.save(raw)
            return raw.getvalue()
        self.assertEqual(bill_premiums(workbook(0.04770965)), {"1998-01-02": (-0.00013365, 0.00009155)})
        with self.assertRaisesRegex(ValueError, "disagree"):
            bill_premiums(workbook(0.047576))

    def test_bill_quotes_use_investment_yields_and_same_day_premiums(self):
        quotes = treasury_bills(
            b"Date,13 WEEKS BANK DISCOUNT,13 WEEKS COUPON EQUIVALENT,26 WEEKS COUPON EQUIVALENT\n"
            b"1/2/02,1.71,1.74,1.85\n12/22/2026,4.34,4.45,4.66\n12/23/2026,4.34,4.45,4.67\n"
        )
        rates = bill_rows({"2002-01-02": (0, 0), "2026-12-23": (-0.00013365, 0.00009155)}, quotes)
        self.assertEqual(len(rates), 2)
        self.assertEqual(rates[-1], ["2026-12-23", 4.4387939, 4.6071569])
        self.assertNotEqual(rates[-1][1], 4.770965)  # The fitted curve excludes bills.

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
