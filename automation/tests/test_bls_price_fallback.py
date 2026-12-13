import sys,unittest,json
from pathlib import Path
from unittest.mock import patch
from io import BytesIO
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from bls_price_fallback import refresh

class BLSPriceFallbackTests(unittest.TestCase):
    def test_preserves_old_history_and_missing_months_and_adds_release(self):
        history=pd.DataFrame({'date':['2010-01','2025-09','2025-10','2025-11'],'CPI':[80,100,100.5,101]})
        response={'status':'REQUEST_SUCCEEDED','Results':{'series':[{'seriesID':'CUSR0000SA0','data':[
            {'year':'2025','period':'M09','value':'100.1'},{'year':'2025','period':'M10','value':'-'},{'year':'2025','period':'M11','value':'101.1'},{'year':'2026','period':'M11','value':'104'}]}]}}
        f=pd.read_csv(BytesIO(refresh(history,{'CPI':'CUSR0000SA0'},'2026-11',lambda _:response)))
        values=f.set_index('observation_date').CPI
        self.assertEqual(values['2010-01'],80)
        self.assertTrue(pd.isna(values['2025-10']))
        self.assertEqual(values['2025-11'],101.1)
        self.assertEqual(values['2026-11'],104)

    def test_rejects_missing_required_series_or_reference_month_and_rebasing(self):
        history=pd.DataFrame({'date':['2026-10'],'P':[100]})
        def response(value=100,period='M10'):
            return {'status':'REQUEST_SUCCEEDED','Results':{'series':[{'seriesID':'BLS','data':[{'year':'2026','period':period,'value':str(value)}]}]}}
        for d,expected in [({'status':'REQUEST_SUCCEEDED','Results':{'series':[]}},None),(response(),'2026-11'),(response(200),None)]:
            with self.assertRaises(ValueError):refresh(history,{'P':'BLS'},expected,lambda _:d)
