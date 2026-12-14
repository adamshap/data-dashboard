from pathlib import Path
import sys
import unittest
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from industry_ppi import CODES
from producer_import_prices import parse_industries,parse_ppi,parse_imports,PPI_CODES,IMPORT_CODES


class ProducerImportTests(unittest.TestCase):
    def frame(self,codes):
        f=pd.DataFrame({'observation_date':pd.date_range('2025-09-01',periods=14,freq='MS')})
        for i,code in enumerate(codes):
            f[code]=[100*(1.01 if i%2==0 else 1.02)**n for n in range(14)]
        return f

    def test_ppi_annual_uses_nsa_and_short_horizons_compound_sa(self):
        f=self.frame(PPI_CODES)
        items,indexes=parse_ppi(f.to_csv(index=False).encode())
        self.assertEqual([s['id'] for s in items],['ppi','ppi_core'])
        for s in items:
            self.assertAlmostEqual(s['_rates']['monthly'].iloc[-1],1)
            self.assertAlmostEqual(s['_rates']['annualized'].iloc[-1],(1.01**12-1)*100)
            self.assertAlmostEqual(s['_rates']['three'].iloc[-1],(1.01**12-1)*100)
            self.assertAlmostEqual(s['_rates']['year'].iloc[-1],(1.02**12-1)*100)
            self.assertEqual(s['source'],'BLS · Producer prices')
            self.assertEqual(s['through'],'2026-10')

    def test_industry_rates_and_partial_release(self):
        f=self.frame(CODES.values())
        items,_=parse_industries(f.to_csv(index=False).encode())
        self.assertEqual({s['id'] for s in items},set(CODES))
        for i,s in enumerate(items):
            self.assertEqual(s['seasonal_adjustment'],'NSA')
            self.assertAlmostEqual(s['_rates']['monthly'].iloc[-1],1+i%2)
        f.loc[13,CODES['ppi_health']]=None
        with self.assertRaises(ValueError):
            parse_industries(f.to_csv(index=False).encode())

    def test_imports_preserve_nsa_rates_and_missing_october(self):
        f=self.frame(IMPORT_CODES)
        f.loc[1,list(IMPORT_CODES)]=None
        items,indexes=parse_imports(f.to_csv(index=False).encode())
        for s in items:
            self.assertEqual(s['seasonal_adjustment'],'NSA')
            self.assertTrue(pd.isna(s['_rates']['year'].iloc[-1]))
            self.assertFalse(pd.isna(s['_rates']['monthly'].iloc[-1]))
            self.assertTrue(pd.isna(s['_rates']['monthly'].iloc[1]))
            self.assertTrue(pd.isna(s['_rates']['monthly'].iloc[2]))
            self.assertIn('duties/tariffs are excluded',s['definition'])

    def test_bad_or_truncated_source_is_rejected(self):
        f=self.frame(PPI_CODES)
        with self.assertRaises(ValueError):parse_ppi(f.drop(columns=[PPI_CODES[-1]]).to_csv(index=False).encode())
        f.loc[13,PPI_CODES[0]]=None
        with self.assertRaises(ValueError):parse_ppi(f.to_csv(index=False).encode())
        f=self.frame(IMPORT_CODES)
        f.loc[4,IMPORT_CODES[0]]=0
        with self.assertRaises(ValueError):parse_imports(f.to_csv(index=False).encode())
        f=self.frame(IMPORT_CODES)
        f.loc[4,'observation_date']=f.loc[3,'observation_date']
        with self.assertRaises(ValueError):parse_imports(f.to_csv(index=False).encode())
