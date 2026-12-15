"""Protect the stored SEP against wrong vintages, prior projections and partial tables."""
from datetime import date
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from okun_sep import latest_release, parse_medians, refresh

CALENDAR = b"""<a href="/monetarypolicy/fomcprojtabl20261209.htm">HTML</a>
<a href="/monetarypolicy/fomcprojtabl20260916.htm">HTML</a>
<a href="/monetarypolicy/files/fomcprojtabl20270317.pdf">PDF</a>"""
RELEASE = date(2026,12,9)
TABLE = """<title>The Fed - December 9, 2026: FOMC</title>
<table><tr><th>Variable</th><th colspan="5">Median<sup>1</sup></th><th>Central tendency</th></tr>
<tr><th>2026</th><th>2027</th><th>2028</th><th>2029</th><th>Longer run</th><th>2026</th></tr>
<tr><th>Change in real GDP</th><td>2.9</td><td>2.5</td><td>2.2</td><td>2.3</td><td>2.2</td><td>2.8–2.9</td></tr>
<tr><th>September projection</th><td>2.3</td></tr>
<tr><th>Unemployment rate</th><td>4.1</td><td>4.2</td><td>4.2</td><td>4.2</td><td>4.2</td></tr></table>"""


class SepMedians(unittest.TestCase):
    def test_table(self):
        self.assertEqual(latest_release(CALENDAR), RELEASE)
        values=parse_medians(TABLE, RELEASE)
        self.assertEqual(values['years'],[2026,2027,2028,2029])
        self.assertEqual(values['growth'],[2.9,2.5,2.2,2.3])
        self.assertEqual(values['unemployment'],[4.1,4.2,4.2,4.2])
        self.assertEqual((values['longG'],values['longU']),(2.2,4.2))

    def test_short_table(self):
        spring=TABLE.replace('colspan="5"', 'colspan="4"').replace('<th>2029</th>', '')
        spring=spring.replace('<td>2.3</td><td>2.2</td>', '<td>2.2</td>')
        spring=spring.replace('<td>4.2</td><td>4.2</td>', '<td>4.2</td>', 1)
        self.assertEqual(parse_medians(spring, RELEASE)['growth'],[2.9,2.5,2.2])

    def test_keep_last_release(self):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/'sep.json'
            path.write_text('{"date":"2026-09-16"}',encoding='utf-8')
            original=path.read_bytes()
            for broken in [TABLE.replace('2.9','NaN'), TABLE.replace('2029','2030'),
                           TABLE.replace('December','September'), TABLE.replace('4.1','')]:
                with self.assertRaises(ValueError):
                    refresh(path,lambda url: CALENDAR if 'calendars' in url else broken)
                self.assertEqual(path.read_bytes(),original)
            refresh(path,lambda url: CALENDAR if 'calendars' in url else TABLE)
            self.assertEqual(json.loads(path.read_bytes())['date'],'2026-12-09')
            saved=path.read_bytes()
            refresh(path,lambda url: CALENDAR.replace(b'20261209',b'20260617'))
            self.assertEqual(path.read_bytes(),saved)
