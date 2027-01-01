"""Offline checks for the public Census-basis import detail."""

import json
import sys
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import openpyxl

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools import ai_imports


# Millions of dollars. M14210 is intentionally outside the six-metal basket.
SAMPLE = {
    "M21300": 1000.001, "M21301": 2000, "M21320": 3000, "M21400": 4000,
    "M14200": 1, "M14220": 2, "M14240": 4, "M14250": 8, "M14260": 16,
    "M14290": 32, "M14210": 1024, "MGOODS": 100000,
}


def archive(periods, units="Millions"):
    book = openpyxl.Workbook()
    book.active.title = "Census-based, NSA"
    sheet = book.create_sheet("Census-based, SA")
    sheet.append([f"Monthly Imports of Goods, Census-based, SA, in {units} of Dollars"])
    sheet.append("Enduse Code|Year|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec".split("|"))
    for year in sorted({year for year, month in periods}):
        for code in SAMPLE:
            values = [periods.get((year, m), {}).get(code, "  ") for m in range(1, 13)]
            sheet.append([code + " ", year, *values])
    workbook = BytesIO()
    book.save(workbook)
    result = BytesIO()
    with ZipFile(result, "w") as files:
        files.writestr("IDS0182_Exports_Current.xlsx", b"ignore")
        files.writestr("IDS0182_Imports_Historical.XLSX", workbook.getvalue())
    return result.getvalue()


class ImportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.history = archive({(2024, 12): SAMPLE, (2025, 1): SAMPLE})
        cls.current = archive({(2025, 1): dict(SAMPLE, M21300=1200), (2025, 2): SAMPLE})

    def setUp(self):
        self.series = {"id": "ai_sensitive_imports", "unit": "usd_billions", "through": "2025-02",
                       "rates": {"reported": [None, 10.063001, 10.263, 10.063001, None]}}
        self.financial = {"dates": ["2024-11", "2024-12", "2025-01", "2025-02", "2025-03"],
                          "series": [self.series]}

    def test_components_revisions_and_blank_future_months(self):
        asset = ai_imports.build(self.history, self.current)
        self.assertEqual(asset, {
            "dates": ["2024-12", "2025-01", "2025-02"],
            "computers": [1.000001, 1.2, 1.000001],
            "accessories": [2] * 3, "chips": [3] * 3, "telecom": [4] * 3,
            "metals": [0.063] * 3, "goods": [100] * 3,
            "sourceUrl": "https://www.bea.gov/international/detailed-trade-data",
        })
        ai_imports.verify(asset, self.financial)

    def test_cannot_fill_partial_revisions_from_history(self):
        for code in ("M14290", "M21301", "MGOODS"):
            with self.subTest(code=code), self.assertRaisesRegex(ValueError, code):
                incomplete = dict(SAMPLE)
                del incomplete[code]
                ai_imports.build(self.history, archive({(2025, 1): incomplete}))

    def test_wrong_units_or_stale_current_archive(self):
        with self.assertRaisesRegex(ValueError, "units"):
            ai_imports.build(self.history, archive({(2025, 1): SAMPLE}, units="Billions"))
        with self.assertRaisesRegex(ValueError, "predates"):
            ai_imports.build(self.current, self.history)

    def test_detects_revisions_and_latest_month_mismatches(self):
        asset = ai_imports.build(self.history, self.current)
        rates = self.series["rates"]["reported"]
        for index in (1, 3):
            with self.subTest(index=index), self.assertRaisesRegex(ValueError, "reconcile"):
                rates[index] = 10.063002
                ai_imports.verify(asset, self.financial)
            rates[index] = 10.063001
        self.series["through"] = "2025-03"
        with self.assertRaisesRegex(ValueError, "coverage"):
            ai_imports.verify(asset, self.financial)
        rates[-1] = 12
        with self.assertRaisesRegex(ValueError, "coverage"):
            ai_imports.verify(asset, self.financial)

    def test_invalid_denominator_or_misaligned_arrays(self):
        asset = ai_imports.build(self.history, self.current)
        for value in (float("nan"), 0, 9):
            with self.subTest(value=value), self.assertRaises(ValueError):
                asset["goods"][1] = value
                ai_imports.verify(asset, self.financial)
        asset["goods"].pop()
        with self.assertRaisesRegex(ValueError, "Misaligned"):
            ai_imports.verify(asset, self.financial)

    def test_outage_and_bad_download_leave_saved_asset_alone(self):
        with patch.object(ai_imports, "ASSET") as saved, patch.object(sys, "argv", ["ai_imports.py"]):
            with patch.object(ai_imports.requests, "get", side_effect=TimeoutError):
                with self.assertRaises(TimeoutError):
                    ai_imports.main()
            with patch.object(ai_imports, "download", side_effect=[self.history, self.current]):
                with self.assertRaisesRegex(ValueError, "coverage"):
                    ai_imports.main()
            saved.write_text.assert_not_called()

    def test_saved_detail_remains_usable_as_a_dated_snapshot(self):
        # A newer financial release may land while BEA component downloads are offline.
        asset = json.loads(ai_imports.ASSET.read_bytes())
        self.assertTrue(asset["dates"])
        self.assertEqual(set(asset), {"dates", "sourceUrl", *ai_imports.CODES})
        for key in ai_imports.CODES:
            self.assertEqual(len(asset[key]), len(asset["dates"]))
            self.assertTrue(all(ai_imports.valid_amount(v) for v in asset[key]))


if __name__ == "__main__":
    unittest.main()
