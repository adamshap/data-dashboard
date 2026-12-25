"""Offline unit tests. Set TAYLOR_LIVE=1 to also smoke-test official feeds."""
from datetime import date
import os
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import taylor_outlooks as t


def table(year_count):
    years = "".join(f"<th>{2026 + i}</th>" for i in range(year_count))
    rows = ""
    for name, value, longer in [
        ("Unemployment rate", 4.1, 4.2), ("PCE inflation", 3.7, 2),
        ("Core PCE inflation<sup>4</sup>", 3.3, ""), ("Federal funds rate", 4.1, 3.4),
    ]:
        rows += f"<tr><th>{name}</th>" + f"<td>{value}</td>" * year_count
        rows += f"<td>{longer}</td><td>0.1–5.0</td></tr>"
        rows += "<tr><th>September projection</th><td>9</td></tr>"
    return (f"<title>The Fed - December 9, 2026: Projections</title>"
            f"<table><tr><th>Variable</th><th colspan='{year_count+1}'>Median<sup>1</sup></th></tr>"
            f"<tr>{years}<th>Longer run</th></tr>{rows}</table>").encode()


class SEPTests(unittest.TestCase):
    def test_discover_and_read(self):
        calendar = b"""
        <a href="fomcprojtabl20260916.htm"></a>
        <a href="/monetarypolicy/fomcprojtabl20261209.htm?v=1"></a>
        <a href="https://elsewhere.example/monetarypolicy/fomcprojtabl20270131.htm"></a>
        <a href="files/fomcprojtabl20270201.pdf"></a>"""
        for n in (3, 4):
            files = {t.FED_CALENDAR: calendar,
                     "https://www.federalreserve.gov/monetarypolicy/fomcprojtabl20261209.htm": table(n)}
            s = t.sep(files.__getitem__)
            self.assertEqual(s["date"], "2026-12-09")
            self.assertEqual(len(s["years"]), n)
            self.assertEqual(s["years"]["2027"], dict(core=3.3, headline=3.7, u=4.1, dot=4.1))
            self.assertEqual((s["target"], s["longU"], s["longRate"]), (2, 4.2, 3.4))

    def test_reject_wrong_title_and_missing_cells(self):
        for old, new in [(b"December 9", b"December 8"), (b"Median", b"Range"),
                         (b"2027", b"2032"), (b"3.3", b"NaN"), (b"3.4", b"")]:
            with self.subTest(old=old), self.assertRaises(ValueError):
                t._sep_table(table(4).replace(old, new), date(2026, 12, 9))


@unittest.skipUnless(os.environ.get("TAYLOR_LIVE") == "1", "optional network check")
class OfficialFeeds(unittest.TestCase):
    @staticmethod
    def fetch(url):
        import requests
        r = requests.get(url, timeout=30)
        r.raise_for_status()
        return r.content

    def test_latest_sep(self):
        data = t.sep(self.fetch)
        self.assertGreaterEqual(len(data["years"]), 3)
        if data["date"] == "2026-12-09":
            self.assertEqual(data["years"]["2027"], dict(core=2.7, headline=2.4, u=4.2, dot=4.6))


if __name__ == "__main__":
    unittest.main()
