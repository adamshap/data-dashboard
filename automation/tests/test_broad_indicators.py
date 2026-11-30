"""Validate units, quarterly horizons, missing months and vintage-bound dates."""
from io import BytesIO
from pathlib import Path
import sys
import unittest
import pandas as pd
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from broad_indicators import parse_spf_near, parse_cleveland_expectations, parse_broad_prices
from source_releases import collect
from datetime import datetime, timezone


def book(frame, sheet, header=True):
    out = BytesIO()
    frame.to_excel(out, sheet_name=sheet, index=False, header=header)
    return out.getvalue()


class BroadIndicatorTests(unittest.TestCase):
    def test_next_quarter_is_column_three_not_current_or_year_ahead(self):
        f = pd.DataFrame({'YEAR':[2026,2026], 'QUARTER':[3,4], 'PCE2':[8,9], 'PCE3':[2.5,2.6], 'PCE6':[4,5]})
        c = f.rename(columns=lambda s:s.replace('PCE','COREPCE'))
        items = parse_spf_near(book(f,'Median_Level'), book(c,'Median_Level'))
        self.assertEqual(items[0]['_rates']['reported'].tolist(), [2.5,2.6])
        self.assertEqual(items[0]['_rates']['reported'].index.astype(str).tolist(), ['2026-08','2026-11'])
        self.assertEqual(items[0]['horizon'], 'Next quarter · annualized')
        self.assertEqual(items[1]['source_period'], '2026 Q4')
        c.loc[1,'QUARTER'] = 3
        with self.assertRaises(ValueError):
            parse_spf_near(book(f,'Median_Level'),book(c,'Median_Level'))

    def test_model_fractions_become_percent_and_keep_distinct_horizons(self):
        f = pd.DataFrame({'Model Output Date':pd.to_datetime(['2026-10-01','2026-11-01']),
            ' 1 year Expected Inflation':[.03,.031], ' 5 year Expected Inflation':[.025,.026],
            ' 10 year Expected Inflation':[.02,.021]})
        items = parse_cleveland_expectations(book(f,'Expected Inflation'))
        self.assertAlmostEqual(items[0]['_rates']['reported'].iloc[-1],3.1)
        self.assertAlmostEqual(items[2]['_rates']['reported'].iloc[-1],2.1)
        self.assertIn('next 5 years',items[1]['horizon'])
        self.assertTrue(items[0]['_rates']['monthly'].isna().all())
        f.loc[1,'Model Output Date'] = pd.Timestamp('2026-12-01')
        with self.assertRaises(ValueError):parse_cleveland_expectations(book(f,'Expected Inflation'))

    def test_quarterly_index_rates_use_quarters_not_monthly_lags(self):
        rows = [[None]*8 for _ in range(10)]
        rows[4][0] = 'Data published November 25, 2026'
        rows[7] = ['Line',None,None,'2025Q3','2025Q4','2026Q1','2026Q2','2026Q3']
        rows[8] = [1,'Gross domestic purchases','B712RG',100,101,102,103,104]
        rows[9] = [59,'Gross domestic product','A191RG',100,102,104,106,108]
        items, indexes = parse_broad_prices(book(pd.DataFrame(rows),'T10604-Q',False))
        s = items[0]
        self.assertAlmostEqual(s['_rates']['year'].iloc[-1],8)
        self.assertAlmostEqual(s['_rates']['three'].iloc[-1],((108/106)**4-1)*100)
        self.assertAlmostEqual(s['_rates']['six'].iloc[-1],((108/104)**2-1)*100)
        self.assertTrue(s['_rates']['monthly'].isna().all())
        self.assertTrue(s['_rates']['annualized'].isna().all())
        self.assertEqual(s['through'],'2026-09')
        self.assertEqual(s['source_period'],'2026 Q3')
        self.assertEqual(s['source_release_date'],'2026-11-25')
        self.assertEqual(indexes.date.tolist(),['2025-09','2025-12','2026-03','2026-06','2026-09'])
        monthly = s['_rates']['year'].reindex(pd.period_range('2026-06','2026-09',freq='M'))
        self.assertTrue(pd.isna(monthly.loc['2026-07']))
        rows[9][7] = 0
        with self.assertRaises(ValueError):parse_broad_prices(book(pd.DataFrame(rows),'T10604-Q',False))

    def test_provider_dates_match_model_month_and_gdp_download(self):
        now = datetime(2026,11,30,tzinfo=timezone.utc)
        gdp = dict(id='gdp_prices',source='BEA · GDP release',through='2026-09',source_period='2026 Q3',source_release_date='2026-11-25')
        model = dict(id='exp_cleveland_10',source='Cleveland Fed expectations',through='2026-11')
        def fetch(_):return b'Last updated November 10, 2026 Next update December 10, 2026'
        records, errors = collect({'series':[gdp,model]},fetch=fetch,now=now)
        self.assertFalse(errors)
        self.assertEqual(records['BEA · GDP release']['date'],'2026-11-25')
        self.assertEqual(records['Cleveland Fed expectations']['date'],'2026-11-10')
        model['through'] = '2026-12'
        records, errors = collect({'series':[model]},previous=records,fetch=fetch,now=now)
        self.assertEqual(records,{})
        self.assertTrue(errors)
