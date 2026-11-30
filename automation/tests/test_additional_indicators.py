from io import BytesIO
from pathlib import Path
import sys
import unittest
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from additional_indicators import parse_spf,parse_bie,parse_mct,parse_ismi
from source_status import ismi_needs_refresh

def workbook(frame,sheet,header=True):
    out=BytesIO();frame.to_excel(out,sheet_name=sheet,index=False,header=header);return out.getvalue()

class AdditionalIndicatorTests(unittest.TestCase):
    def test_ismi_is_an_unscaled_baseline_share_with_independent_retry(self):
        raw=b'date,ismi_headline_ar1_k3,ismi_headline_ar12_k3\n2026-09,-0.102,0.3\n2026-10,-0.085,0.4\n'
        s=parse_ismi(raw)[0]
        self.assertEqual(s['_rates']['reported'].tolist(),[-0.102,-0.085])
        self.assertEqual(s['unit'],'share')
        self.assertEqual(s['y_axis'],'right')
        self.assertTrue(s['_rates']['annualized'].isna().all())
        self.assertFalse(ismi_needs_refresh({'ismi':s},'2026-10'))
        self.assertTrue(ismi_needs_refresh({'ismi':s},'2026-11'))
        self.assertTrue(ismi_needs_refresh({},'2026-10'))
        with self.assertRaises(ValueError):parse_ismi(raw.replace(b'2026-10',b'2026-11'))

    def test_spf_retains_quarterly_observations_without_monthly_fill(self):
        f=pd.DataFrame({'YEAR':[2026,2026],'QUARTER':[3,4],'INFCPI1YR':[2.4,2.5],'INFCPI10YR':[2.3,2.49]})
        p=pd.DataFrame({'YEAR':[2026,2026],'QUARTER':[3,4],'PCE10':[2.2,2.23]})
        items=parse_spf(workbook(f,'INFLATION'),workbook(p,'Median_Level'))
        self.assertEqual(items[0]['_rates']['reported'].index.astype(str).tolist(),['2026-08','2026-11'])
        self.assertEqual(items[2]['_rates']['reported'].iloc[-1],2.23)
        self.assertEqual(items[0]['source_period'],'2026 Q4')
        p.loc[1,'QUARTER']=3
        with self.assertRaises(ValueError):parse_spf(workbook(f,'INFLATION'),workbook(p,'Median_Level'))

    def test_business_survey_uses_expected_mean_and_converts_fraction(self):
        rows=[[None]*33 for _ in range(4)]
        rows[1][24]='unit costs over the next 12 months';rows[2][29]='Mean'
        rows[3][0]=pd.Timestamp('2026-11-14');rows[3][21]=.04;rows[3][29]=.025;rows[3][30]=.02
        s=parse_bie(workbook(pd.DataFrame(rows),'BIE Survey results',False))[0]
        self.assertEqual(s['_rates']['reported'].iloc[-1],2.5)
        self.assertIn('unit costs',s['horizon'])

    def test_mct_uses_central_estimate_not_confidence_bounds(self):
        raw=b'a,b,c,d,e\na,b,c,d,e\na,b,c,d,e\n,Date,MCT,MCT,MCT\n,2026-09-01,2.83,3.15,3.5\n,2026-10-01,2.96,3.34,3.73\n'
        s=parse_mct(raw)[0]
        self.assertEqual(s['_rates']['reported'].iloc[-1],3.34)
        self.assertEqual(s['measure_type'],'trend')
        self.assertTrue(s['_rates']['monthly'].isna().all())
