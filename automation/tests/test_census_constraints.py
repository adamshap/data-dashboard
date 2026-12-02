import sys,unittest
from pathlib import Path
from io import BytesIO
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from census_constraints import workbook


class CensusConstraintsTests(unittest.TestCase):
    def raw(self,transposed=False,materials=11.3):
        title='Reasons for Difference in Actual Operations vs. Full Production Capability, 2026 Quarter 2'
        if transposed:
            rows=[[title,None,None],['All manufacturing',None,None],['Reasons','All Manufacturing','Standard error'],
                  ['Insufficient supply of materials',materials,1.0],['Insufficient orders',67.1,1.5]]
        else:
            rows=[[title,None,None,None,None,None],['Weighted reporting plants',None,None,None,None,None],
                  [None,None,'Insufficient supply of materials',None,'Insufficient orders',None],
                  ['NAICS','Description','Percent','Standard error','Percent','Standard error'],
                  ['31-33','All Manufacturing',materials,1.0,67.1,1.5]]
        b=BytesIO()
        with pd.ExcelWriter(b,engine='openpyxl') as writer:pd.DataFrame(rows).to_excel(writer,sheet_name='Table 3b',header=False,index=False)
        return b.getvalue()

    def test_values_are_percentages_not_standard_errors(self):
        result=workbook(self.raw(),'official.xlsx')
        self.assertEqual(result['census_materials']['value'],11.3)
        self.assertEqual(result['census_orders']['value'],67.1)
        self.assertEqual(result['census_orders']['standard_error'],1.5)
        self.assertEqual(result['census_orders']['period'],'2026-06')

    def test_older_transposed_table(self):
        result=workbook(self.raw(True),'old.xlsx')
        self.assertEqual(result['census_materials']['value'],11.3)
        self.assertEqual(result['census_orders']['value'],67.1)

    def test_invalid_share_rejected(self):
        with self.assertRaisesRegex(ValueError,'Invalid Census'):workbook(self.raw(materials=111),'bad.xlsx')


if __name__=='__main__':unittest.main()
