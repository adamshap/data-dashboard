"""Quarterly investment refresh checks using a small BEA-style workbook."""

from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import openpyxl

import ai_spending as ai


def workbook(published="April 30, 2021", combined=150, business=1000):
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "T50305-Q"
    sheet.append(["Table 5.3.5. Private Fixed Investment by Type"])
    sheet.append(["[Millions of dollars] Seasonally adjusted at annual rates"])
    sheet["A5"] = "Data published " + published
    sheet.append([])
    sheet.append([])
    sheet.append(["Line", "", "", "2020Q1", "2020Q2", "2020Q3", "2020Q4", "2021Q1"])
    for code, value in (("A008RC", business), ("B985RC", 50), ("A679RC", combined), ("Y034RC", 100)):
        sheet.append(["", "", code, *[value]*5])
    stream = BytesIO()
    book.save(stream)
    return stream.getvalue()


class SpendingTests(unittest.TestCase):
    def setUp(self):
        self.source = dict(dates=["2020-03","2020-06","2020-09","2020-12","2021-03"],
                           released="2021-04-30", centers=[10]*5, business=[1000]*5)

    def test_series_and_units(self):
        result = ai.build(self.source, workbook(combined=151))
        self.assertEqual([result[k][-1] for k in ("equipment","software","centers","business")],
                         [0.1, 0.05, 0.01, 1.0])

    def test_incomplete_or_mismatched_releases(self):
        for incompatible in [workbook("March 1, 2021"), workbook(combined=153), workbook(business=1001)]:
            with self.assertRaises(ValueError):
                ai.build(self.source, incompatible)
        for bad in [dict(centers=[None]*5), dict(centers=[900]*5), dict(dates=self.source["dates"][1:])]:
            with self.assertRaises(ValueError):
                ai.build({**self.source, **bad}, workbook())

    def test_unchanged_release_and_failed_download_keep_verified_data(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(ai.requests, "get") as fetch:
            path = Path(folder) / "spending.json"
            fetch.return_value.content = workbook()
            ai.refresh(self.source, path)
            baseline = path.read_bytes()
            ai.refresh(self.source, path)
            with self.assertRaises(ValueError):
                ai.refresh({**self.source, "released":"2021-04-29"}, path)
            self.assertEqual(fetch.call_count, 1)
            fetch.side_effect = TimeoutError()
            with self.assertRaises(TimeoutError):
                ai.refresh({**self.source, "released":"2021-05-27"}, path)
            self.assertEqual(path.read_bytes(), baseline)

    def test_published_series(self):
        saved = json.loads(ai.OUTPUT.read_bytes())
        ai.verify(saved)
        source = ai.inputs(json.loads((ai.ROOT / "spending-data.json").read_bytes()))
        if saved["released"] == source["released"]:
            self.assertEqual(saved["dates"], source["dates"])
            for key in ("centers", "business"):
                self.assertEqual(saved[key], [v/1000 for v in source[key]])


if __name__ == "__main__":
    unittest.main()
