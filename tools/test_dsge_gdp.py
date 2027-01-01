"""NY Fed forecast table regressions. Run without network access."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import update_dsge_gdp as dsge


ARTICLE = "/2026/12/the-new-york-fed-dsge-model-forecast-december-2026/"
OLDER = "/2026/09/the-new-york-fed-dsge-model-forecast-september-2026/"
INDEX = f'<a href="{ARTICLE}">Dec</a><a href="{OLDER}">Sep</a>'
PAGE = """<h1>New York Fed DSGE Model Forecast— December 2026</h1>
<table>
<tr><th>Forecast Period</th><th>2026</th><th>2027</th><th>2028</th><th>2029</th></tr>
<tr><td>Date of Forecast</td><td>Dec 26</td><td>Sep 26</td><td>Sep 26</td><td>Dec 26</td>
<td>Dec 26</td><td>Sep 26</td><td>Dec 26</td><td>Sep 26</td></tr>
<tr><td>GDP growth<br>(Q4/Q4)</td><td>2.6<br>(2.4, 2.8)</td><td>1.2</td><td>0.1</td>
<td>−0.2 (-1.0, 0.7)</td><td>0.0</td><td>0.5</td><td>1.6</td><td>1.2</td></tr>
<tr><td>Core PCE (Q4/Q4)</td><td>3.2</td></tr></table>"""


class DsgeRefresh(unittest.TestCase):
    def test_dates_select_means_independently(self):
        self.assertEqual(dsge.latest(INDEX), (2026, 12, ARTICLE))
        self.assertEqual(dsge.parse(PAGE, 2026, 12, ARTICLE),
                         {"year": 2026, "month": 12, "growth": [2.6, -0.2, 0, 1.6], "path": ARTICLE})

    def test_reject_wrong_vintage_measure_or_horizon(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "dsge-gdp.json"

            def refresh(page=PAGE, index=INDEX):
                dsge.refresh(path, lambda url: index if url == dsge.INDEX else page)

            refresh()
            original = path.read_bytes()
            for old, new in [("December", "June"), ("2027", "2029"), ("Sep 26", "Dec 26"),
                             ("2.6", "NaN"), ("GDP growth", "Inflation"), ("Q4/Q4", "Q/Q"),
                             ("<td>1.6</td>", ""), ("Dec 26", "Dec 25")]:
                with self.assertRaises(ValueError):
                    refresh(PAGE.replace(old, new))
                self.assertEqual(path.read_bytes(), original)
            with self.assertRaises(ValueError):
                refresh(index=f'<a href="{OLDER}">Old</a>')
            self.assertEqual(path.read_bytes(), original)
            refresh(PAGE.replace("2.6", "2.5"))
            self.assertEqual(json.loads(path.read_bytes())["growth"][0], 2.5)


if __name__ == "__main__":
    unittest.main()
