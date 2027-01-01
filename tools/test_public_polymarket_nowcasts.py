"""Exercise release matching and cutoff behavior with synthetic market data only."""
from copy import deepcopy
from datetime import datetime
import json
import unittest
from urllib.parse import parse_qs, urlsplit

import polymarket_nowcasts as pm


CLOSE = datetime(2026, 12, 31, 17, tzinfo=pm.EASTERN)
STAMP = int(CLOSE.timestamp())
MONTH = "2026-12"
PCE = "Personal consumption expenditures, 1-month seasonally adjusted change, Bureau of Economic Analysis"
CPI = "Consumer Price Index for All Urban Consumers, BLS, one-month seasonally adjusted change"
CORE = " excluding food and energy"
CASES = {
    "headline/now": ("PCE MoM - December 2026", PCE + ". The resolution source excludes core PCE" + CORE,
                     ["≤-0.2%", "-0.1%", "0.0%+"], "-0.1%"),
    "core/now": ("Core PCE MoM - December 2026", PCE + CORE, ["≤0.1%", "0.2%", "0.3%+"], "0.2%"),
    "cpi/now": ("December Inflation US - Monthly", CPI, ["≤-0.1%", "0.0%", "≥0.1%"], "0.0%"),
    "core_cpi/now": ("Core CPI MoM - December 2026", CPI + CORE, ["≤0.0%", "0.1%", "0.2%+"], "0.1%"),
    pm.JOBS: ("How many jobs added in December?", "BLS employment situation nonfarm payroll change",
              ["<0", "0 to 25k", "25k+"], "0–25k"),
    pm.RATE: ("December Unemployment Rate", "Bureau of Labor Statistics seasonally adjusted U-3 unemployment rate",
              ["≤3.8%", "3.9%", "≥4.0%"], "3.9%"),
    pm.GDP: ("US GDP growth in Q4 2026?", 'Seasonally adjusted annualized GDP "Advance Estimate" bea.gov',
             ["<1.5%", "1.5% to 2.0%", "≥2.0%"], "1.5–2.0%"),
}


class MarketTest(unittest.TestCase):
    def setup_event(self, key="core/now"):
        self.key = key
        self.period = "2026Q4" if key == pm.GDP else MONTH
        title, rules, labels, self.display = CASES[key]
        label = "Q4 of 2026" if key == pm.GDP else "December 2026"
        meta = dict(active=True, closed=False, startDate="2026-12-10T15:00:00Z", endDate="2027-01-13T14:00:00Z")
        self.rows = [dict(meta, description=rules + " for " + label, acceptingOrders=True,
                          outcomes='["No","Yes"]', clobTokenIds=json.dumps([str(i+10), str(i)]),
                          groupItemTitle=v) for i, v in enumerate(labels, 1)]
        self.event = dict(meta, title=title, slug="test-market", markets=self.rows, negRisk=True)
        self.events = [self.event]
        self.prices = {str(i): dict(price=v, timestamp=STAMP - 39) for i, v in enumerate([0.3, 0.4, 0.3], 1)}

    def setUp(self):
        self.setup_event()

    def fetch(self, url):
        params = parse_qs(urlsplit(url).query)
        if url.startswith(pm.SEARCH):
            self.assertEqual(params["q"], [CASES[self.key][0]])
            return {"events": self.events}
        self.assertTrue(url.startswith(pm.HISTORY))
        self.assertEqual(params["as_of"], ["1798754400"])
        return {"data": [self.prices[params["token_id"][0]]]}

    def read(self):
        return pm.estimate(self.key, self.period, CLOSE, self.fetch)

    def test_all_series_include_year_rollover_and_shuffled_bins(self):
        for key in CASES:
            with self.subTest(key=key):
                self.setup_event(key)
                self.rows.reverse()
                self.assertEqual(self.read(), (self.display, "https://polymarket.com/event/test-market"))

    def test_open_tails_and_normalization(self):
        self.setup_event(pm.GDP)
        self.prices["1"]["price"] = 0.51
        self.prices["2"]["price"] = 0.25
        self.assertEqual(self.read()[0], "1.5–2.0%")
        self.prices["2"]["price"] = 0.15
        self.assertEqual(self.read()[0], "<1.5%")
        self.setup_event(pm.JOBS)
        self.prices["3"]["price"] = 0.7
        self.prices["2"]["price"] = 0.0
        self.assertEqual(self.read()[0], "≥25k")

    def test_fail_closed_on_incomplete_distribution(self):
        for change in [dict(active=False), dict(closed=True), dict(acceptingOrders=False),
                       dict(groupItemTitle="0.3%"), dict(clobTokenIds='["11","1"]'),
                       dict(endDate="2026-12-31T22:00:00Z"), dict(startDate="2027-01-01T00:00:00Z"),
                       dict(description=PCE + " for December 2026"),
                       dict(description=PCE + CORE + " for December 2025")]:
            self.setup_event()
            self.rows[1].update(change)
            self.assertIsNone(self.read())
        self.setup_event()
        self.events.append(deepcopy(self.event))
        self.assertIsNone(self.read())
        self.event["closed"] = True
        self.assertIsNotNone(self.read())

    def test_no_imputation_no_post_close_quotes(self):
        for change in [dict(timestamp=STAMP+1), dict(timestamp=STAMP-3601), dict(price=True),
                       dict(price=0.01), dict(price=0.9), dict(price=float("nan"))]:
            self.setup_event()
            self.prices["2"].update(change)
            self.assertIsNone(self.read())
        self.setup_event()
        self.period = "2026-13"
        self.assertIsNone(self.read())


if __name__ == "__main__":
    unittest.main()
