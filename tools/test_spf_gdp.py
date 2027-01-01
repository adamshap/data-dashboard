"""Exercise the Philadelphia Fed parser without requiring a network connection."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import update_spf_gdp as spf


INDEX = b'<a href="/spf-q2-2027">New</a><a href="/spf-q4-2026">Previous</a>'
PAGE = b"""<title>Second Quarter 2027 Survey of Professional Forecasters</title>
<table><tr><th></th><th>Real GDP (%)</th><th>Unemployment Rate (%)</th></tr>
<tr><th>Previous</th><th>New</th><th>Previous</th><th>New</th></tr>
<tr><td>Quarterly data:</td></tr><tr><td>2027:Q2</td><td>6</td><td>5</td></tr>
<tr><td>Annual data (projections are based on annual-average levels):</td></tr>
<tr><td>2027</td><td>3</td><td>2.4</td><td>4</td><td>5</td></tr>
<tr><td>2028</td><td>3</td><td>-0.1</td></tr>
<tr><td>2029</td><td>3</td><td>0</td></tr>
<tr><td>2030</td><td>N.A.</td><td>2.1</td></tr></table>"""


class ForecastRefresh(unittest.TestCase):
    def test_annual_medians(self):
        self.assertEqual(spf.latest(INDEX), (2027, 2))
        self.assertEqual(spf.parse(PAGE, 2027, 2),
                         {"year": 2027, "quarter": 2, "growth": [2.4, -0.1, 0, 2.1]})

    def test_preserve_verified_release(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "spf-gdp.json"
            def refresh(page=PAGE, index=INDEX):
                spf.refresh(path, lambda url: index if url == spf.INDEX else page)
            refresh()
            original = path.read_bytes()
            for old, new in [(b"Second", b"First"), (b"2030", b"2029"), (b"New", b"Old"),
                             (b"2.4", b"NaN"), (b"annual-average", b"quarterly"),
                             (b"Real GDP", b"Nominal GDP")]:
                with self.assertRaises(ValueError):
                    refresh(PAGE.replace(old, new))
                self.assertEqual(path.read_bytes(), original)
            with self.assertRaises(ValueError):
                refresh(index=b'<a href="/spf-q4-2026">Older</a>')
            self.assertEqual(path.read_bytes(), original)
            refresh(PAGE.replace(b"2.4", b"2.5"))
            self.assertEqual(json.loads(path.read_bytes())["growth"][0], 2.5)


if __name__ == "__main__":
    unittest.main()
