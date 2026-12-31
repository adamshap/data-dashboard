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
    def test_policy_decision_dates(self):
        rows = [('Jan/Feb','31-1',''), ('March','16-17*',''), ('June','8-9',''),
                ('September','14-15*',''), ('October','26-27','Monetary Policy Strategy Meeting'),
                ('November','16-17*','')]
        raw = '<div class="panel panel-default"><h4>2027 FOMC Meetings</h4>'
        for month, day, note in rows:
            raw += (f'<div><div class="fomc-meeting__month">{month}</div>'
                    f'<div class="fomc-meeting__date">{day}</div><p>{note}</p></div>')
        raw += '</div><p>A two-day meeting is scheduled for January 25-26, 2028.</p>'
        schedule = t.meetings(lambda _: raw.encode())
        self.assertEqual(schedule['completeThrough'], 2027)
        self.assertEqual(schedule['decisions'], ['2027-02-01', '2027-03-17', '2027-06-09',
                                                 '2027-09-15', '2027-11-17', '2028-01-26'])
        self.assertEqual(schedule['strategy'], ['2027-10-27'])
        canceled = t.meetings(lambda _: raw.replace('8-9', '8-9 (Canceled)').encode())
        self.assertNotIn('2027-06-09', canceled['decisions'])
        for invalid in ('8-', '8-7', '8-9 (updated 12/04/2026)'):
            with self.subTest(day=invalid), self.assertRaises(ValueError):
                t.meetings(lambda _: raw.replace('8-9', invalid).encode())
        with self.assertRaises(ValueError):
            t.meetings(lambda _: b'<html></html>')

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

    def test_median_footnote_and_invalid_columns(self):
        day = date(2026, 12, 9)
        data = table(4).replace(b"3.3", b"3.1<sup><a href='#fn2'>2</a></sup>", 1)
        years = t._sep_table(data, day)["years"]
        self.assertEqual((years["2026"]["core"], years["2027"]["core"]), (3.1, 3.3))
        for old, new in [(b"2026</th><th>2027", b"2027</th><th>2026"),
                         (b"PCE inflation", b"CPI inflation"), (b"3.3", b"3.1&ndash;3.5")]:
            with self.subTest(new=new), self.assertRaises(ValueError):
                t._sep_table(table(4).replace(old, new, 1), day)

    def test_reject_malformed_or_shifted_medians(self):
        for cell in [b'<td>3_3</td>', b'<td colspan="2">3.3</td>']:
            with self.subTest(cell=cell), self.assertRaises(ValueError):
                t._sep_table(table(4).replace(b'<td>3.3</td>', cell, 1), date(2026, 12, 9))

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
