from io import BytesIO
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
import tempfile
import json
from datetime import datetime, timezone
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from update_all import monthly_rates,parse_bls,parse_median_cpi,parse_median_pce,parse_atlanta
import update_all

class ExtraTests(unittest.TestCase):
    def test_bea_refresh_preserves_existing_cpi_even_when_unchanged(self):
        original=json.loads((update_all.ROOT/'data.json').read_text(encoding='utf-8'))
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            (root/'data.json').write_text(json.dumps(original),encoding='utf-8')
            saved=(root/'data.json').read_bytes()
            (root/'inflation.xlsx').write_bytes((update_all.ROOT/'inflation.xlsx').read_bytes())
            def refresh(force):
                interim={**original,'series':[s for s in original['series'] if s['id'] not in update_all.EXTRA_IDS]}
                (root/'data.json').write_text(json.dumps(interim),encoding='utf-8')
            with patch.object(update_all,'ROOT',root),patch.object(update_all.update,'run',side_effect=refresh),patch.object(update_all,'fetch',side_effect=OSError('temporary source outage')),patch.object(update_all,'datetime') as clock:
                clock.now.return_value=datetime(2026,11,29,tzinfo=timezone.utc)
                # Current month sources need no downloads; a PCE refresh must
                # still restore the complete snapshot rather than leave 15 rows.
                update_all.run(False)
            result=json.loads((root/'data.json').read_text(encoding='utf-8'))
            self.assertEqual(len(result['series']),24)
            self.assertEqual((root/'data.json').read_bytes(),saved)
            self.assertEqual(next(s for s in result['series'] if s['id']=='sticky_cpi')['rates'],next(s for s in original['series'] if s['id']=='sticky_cpi')['rates'])

    def test_monthly_compounding_preserves_gaps(self):
        monthly=pd.Series([.2]*26)
        expected=(1.002**12-1)*100
        self.assertAlmostEqual(monthly_rates(monthly)['year'].iloc[-1],expected)
        monthly.iloc[15]=float('nan')
        self.assertTrue(pd.isna(monthly_rates(monthly)['year'].iloc[-1]))
        self.assertFalse(pd.isna(monthly_rates(monthly)['six'].iloc[-1]))

    def test_fractional_cleveland_cpi(self):
        raw=b'date ,mcpi_monthly_chg,mcpi_ann_monthly_chg\r\r\n1/1/2026,0.003,3.7\r\r\n2/1/2026,0.002,2.4\r\r\n'
        s=parse_median_cpi(raw)
        self.assertAlmostEqual(s['_rates']['monthly'].iloc[-1],.2)
        self.assertAlmostEqual(s['_rates']['annualized'].iloc[-1],(1.002**12-1)*100)

    def test_published_median_pce_year_retained(self):
        raw=b'Date,"Median PCE Inflation, monthly percent change","Median PCE Inflation, year-over-year percent change"\n01/01/2026,0.25,2.8\n'
        s=parse_median_pce(raw)
        self.assertEqual(s['_rates']['year'].iloc[-1],2.8)

    def test_cpi_annual_rate_uses_unadjusted_index(self):
        dates=pd.date_range('2025-01-01',periods=14,freq='MS')
        f=pd.DataFrame({'observation_date':dates,'CPIAUCSL':[100+i for i in range(14)],'CPILFESL':[100+i for i in range(14)],'CPIAUCNS':[100+2*i for i in range(14)],'CPILFENS':[100+2*i for i in range(14)]})
        items,_=parse_bls(f.to_csv(index=False).encode())
        self.assertAlmostEqual(items[0]['_rates']['year'].iloc[12],24)
        self.assertAlmostEqual(items[0]['_rates']['monthly'].iloc[12],(112/111-1)*100)
        f.loc[0,'CPIAUCNS']=None
        items,_=parse_bls(f.to_csv(index=False).encode())
        self.assertTrue(pd.isna(items[0]['_rates']['year'].iloc[12]))

    def test_atlanta_published_columns_and_fraction_units(self):
        columns=['Date']
        for group in ['Flexible CPI (monthly)','Core Flexible CPI (monthly)','Sticky CPI (monthly)','Core Sticky CPI (monthly)']:
            columns.extend([group,'1-mo annualized percent change','3-mo a.r.','12mo'])
        f=pd.DataFrame([[pd.Timestamp('2026-01-01')]+[.002,2.4266,2.5,2.6]*4],columns=columns)
        b=BytesIO();f.to_excel(b,sheet_name='Data',index=False)
        items=parse_atlanta(b.getvalue())
        self.assertEqual(len(items),4)
        self.assertAlmostEqual(items[0]['_rates']['monthly'].iloc[0],.2)
        self.assertEqual(items[0]['_rates']['three'].iloc[0],2.5)
        self.assertEqual(items[0]['_rates']['year'].iloc[0],2.6)

if __name__=='__main__':unittest.main()
