from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import public_activity as pa
import price_pressures as pp

class PublicActivityTests(unittest.TestCase):
    def test_housing_stock_and_flows(self):
        for code, spec in pa.HOUSING_EXTRA.items():
            item=pa.parse_quantity(f'observation_date,{code}\n2026-09-01,1200\n2026-10-01,1250\n'.encode(),code)[0]
            self.assertEqual(item['id'],spec[0])
            self.assertEqual(item['family'],'Housing investment')
            self.assertAlmostEqual(item['_rates']['monthly'].iloc[-1],100*(1250/1200-1))
            self.assertNotIn('reported',item['_rates'])
            self.assertEqual('SAAR' in item['level_unit'],code!='UNDCONTSA')
            self.assertTrue(item['_rates']['year'].isna().all())

    def test_native_counts_and_probability_are_not_growth_rates(self):
        for code in ('MVATOTASSS',):
            s=pa.parse_quantity(f'observation_date,{code}\n2026-09-01,1200\n2026-10-01,1250\n'.encode(),code)[0]
            self.assertEqual(s['_rates']['reported'].iloc[-1],1250)
            self.assertIn('SAAR',s['horizon'])
            self.assertTrue(s['_rates']['year'].isna().all())
        s=pp.parse(b'observation_date,STLPPM\n2026-09-01,0.5\n2026-10-01,0.75\n')[0]
        self.assertEqual(s['_rates']['reported'].iloc[-1],75)
        self.assertEqual(s['measure_type'],'probability')
        self.assertTrue(s['_rates']['year'].isna().all())
        with self.assertRaises(ValueError):pp.parse(b'observation_date,STLPPM\n2026-10-01,1.1\n')

    def test_idea_uses_monthly_panel_and_never_future_calendar_dates(self):
        raw=json.dumps([{'name':'Index','data':[[1609459200000,-.5],[1612137600000,.25]]}]).encode()
        calendar={'iv':{'c':'.25'},'c':[{'m':'202102','d':'2021-03-01'},{'m':'202102','d':'2021-03-02'},{'m':'202102','d':'2021-03-31'}]}
        s=pa.parse_idea(raw,json.dumps(calendar).encode(),datetime(2021,3,2,12,tzinfo=timezone.utc))[0]
        self.assertEqual(s['through'],'2021-02')
        self.assertEqual(s['source_as_of'],'2021-03-02')
        self.assertEqual(len(s['_rates']['reported']),2)
        self.assertEqual(s['_rates']['reported'].iloc[0],-.5)
        calendar['iv']['c']='.8'
        with self.assertRaisesRegex(ValueError,'different vintages'):pa.parse_idea(raw,json.dumps(calendar).encode(),datetime(2021,3,2,12,tzinfo=timezone.utc))
