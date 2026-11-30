from io import BytesIO
from pathlib import Path
import sys
import unittest
import numpy as np
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from activity_indicators import parse_gap,parse_productivity,parse_tfp
from market_rents import parse_zillow,parse_redfin

class NewIndicatorTests(unittest.TestCase):
    def test_gap_is_percent_of_potential_and_excludes_future_projection(self):
        s=parse_gap(b'observation_date,GDPC1,GDPPOT\n2026-01-01,105,100\n2026-04-01,99,100\n2026-07-01,,101\n')[0]
        self.assertEqual(s['through'],'2026-06')
        self.assertAlmostEqual(s['_rates']['reported'].iloc[0],5)
        self.assertAlmostEqual(s['_rates']['reported'].iloc[-1],-1)
        self.assertTrue(s['_rates']['year'].isna().all())
        self.assertEqual(s['measure_type'],'gap')

    def test_productivity_compounds_quarterly_indexes(self):
        f=pd.DataFrame({'observation_date':pd.date_range('2016-01-01',periods=5,freq='QS')})
        for code in ['OPHNFB','OPHPBS','OPHMFG']:f[code]=100*1.01**np.arange(5)
        for s in parse_productivity(f.to_csv(index=False).encode()):
            self.assertAlmostEqual(s['_rates']['three'].iloc[-1],(1.01**4-1)*100)
            self.assertAlmostEqual(s['_rates']['year'].iloc[-1],(1.01**4-1)*100)
            self.assertTrue(s['_rates']['monthly'].isna().all())

    def test_tfp_preserves_provider_log_rate_convention(self):
        f=pd.DataFrame({'date':['2016:Q1','2016:Q2','2016:Q3','2016:Q4'],'dtfp':[1,2,3,4],'dtfp_util':[-4,-3,-2,-1]})
        raw=BytesIO()
        with pd.ExcelWriter(raw) as x:f.to_excel(x,sheet_name='quarterly',index=False,startrow=1)
        items=parse_tfp(raw.getvalue())
        self.assertEqual(items[0]['_rates']['three'].iloc[-1],4)
        self.assertEqual(items[0]['_rates']['six'].iloc[-1],3.5)
        self.assertEqual(items[0]['_rates']['year'].iloc[-1],2.5)
        self.assertEqual(items[1]['_rates']['year'].iloc[-1],-2.5)

    def test_zillow_uses_unique_national_row(self):
        raw=b'RegionName,RegionType,2016-01-31,2016-02-29\nUnited States,country,100,101\nSeattle,msa,900,950\n'
        s,levels=parse_zillow(raw)
        self.assertAlmostEqual(s['_rates']['monthly'].iloc[-1],1)
        self.assertEqual(s['seasonal_adjustment'],'SA')
        self.assertEqual(levels.iloc[-1],101)
        with self.assertRaises(ValueError):parse_zillow(raw+b'United States,country,100,101\n')

    def test_redfin_selects_all_bedrooms_and_preserves_reported_yoy(self):
        raw=b'Bedrooms,End,Start,Measure Names,Measure Values,Region,Property Type\nAll,May 2025,March 2025,Median Asking Rent,100, National,Multi-Family (25+ Units)\nAll,May 2025,March 2025,Median Asking Rent YoY,.123456, National,Multi-Family (25+ Units)\nAll,June 2025,April 2025,Median Asking Rent,101, National,Multi-Family (25+ Units)\nAll,June 2025,April 2025,Median Asking Rent YoY,.15, National,Multi-Family (25+ Units)\n1,June 2025,April 2025,Median Asking Rent,999, National,Multi-Family (25+ Units)\n'
        s,levels=parse_redfin(raw)
        self.assertEqual(levels.iloc[-1],101)
        self.assertEqual(s['_rates']['year'].iloc[-1],15)
        self.assertEqual(s['seasonal_adjustment'],'NSA')
        self.assertTrue(s['benchmark_unavailable'])
