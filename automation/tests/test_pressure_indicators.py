from io import BytesIO
from pathlib import Path
import sys
import unittest
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from pressure_indicators import parse_shortages,parse_gscpi,parse_epu,parse_categories,CATEGORIES,LABOR_SHORTAGE

def workbook(frame,sheet):
    raw=BytesIO()
    with pd.ExcelWriter(raw) as writer:frame.to_excel(writer,sheet_name=sheet,index=False)
    return raw.getvalue()

class PressureTests(unittest.TestCase):
    def test_gscpi_keeps_negative_published_levels_and_ignores_blank_header_rows(self):
        raw=workbook(pd.DataFrame({'Date':[None,'31-Jan-2016','29-Feb-2016'],'GSCPI':[None,-1.2,.5]}),'GSCPI Monthly Data')
        s=parse_gscpi(raw)[0]
        self.assertEqual(s['_rates']['reported'].tolist(),[-1.2,.5])
        self.assertEqual(s['unit'],'index')
        self.assertTrue(s['_rates']['year'].isna().all())

    def test_shortage_components_add_up_and_must_not_be_individually_rebased(self):
        raw=b'date,index_all_shortage,energy_shortage,food_shortage,industry_shortage,labor_shortage\n2016m1,10,1,2,3,4\n2016m2,20,2,4,6,8\n'
        items=parse_shortages(raw)
        self.assertEqual([s['id'] for s in items],['shortage'])
        self.assertEqual(items[0]['_rates']['reported'].iloc[-1],20)
        labor=parse_shortages(raw,[LABOR_SHORTAGE])[0]
        self.assertEqual(labor['_rates']['reported'].tolist(),[4,8])
        with self.assertRaises(ValueError):parse_shortages(raw.replace(b'2016m2,20',b'2016m2,99'))
        with self.assertRaises(ValueError):parse_shortages(raw.replace(b'2016m2',b'2016m3'))

    def test_epu_descending_dates_footer_and_zero_values(self):
        frame=pd.DataFrame({'Year':[2016,2016,'Source: authors'],'Month':[2,1,None],'News_Based_Policy_Uncert_Index':[200,0,None]})
        s=parse_epu(workbook(frame,'Main News Index'))[0]
        self.assertEqual(s['_rates']['reported'].tolist(),[0,200])
        self.assertEqual(s['through'],'2016-02')
        frame.loc[1,'Month']=2
        with self.assertRaises(ValueError):parse_epu(workbook(frame,'Main News Index'))

    def test_only_monetary_and_fiscal_categories_retained(self):
        frame=pd.DataFrame({'Year':[2016,2016],'Month':[1,2]})
        for i,(_,_,col) in enumerate(CATEGORIES):frame[col]=[100+i,200+i]
        items=parse_categories(workbook(frame,'Indices'))
        self.assertEqual({s['id'] for s in items},{'epu_monetary','epu_fiscal'})
        self.assertTrue(all(s['measure_type']=='index' for s in items))
        self.assertEqual(items[-1]['_rates']['reported'].iloc[-1],201)
        self.assertIn('not additive',items[0]['definition'])
