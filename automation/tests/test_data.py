import sys
import unittest
from pathlib import Path
from datetime import datetime, timezone
import json
from io import BytesIO
import pandas as pd
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from update import rates, parse_dallas, parse_bea, SERIES, ROOT
from release_calendar import Release, decide
from update_all import EXTRA_IDS
from source_status import SF_CONTRIBUTION_IDS

class DataTests(unittest.TestCase):
    def make_bea(self, missing=False, revised=False):
        buffer=BytesIO()
        with pd.ExcelWriter(buffer,engine='openpyxl') as writer:
            for sheet in ('U20304-M','U20404-M'):
                rows=[[None]*30 for _ in range(8)]
                rows[4][0]='Data published November 25, 2026'
                rows[7]=['Line',None,None]+[str(p).replace('-','M') for p in pd.period_range('2024-09',periods=26,freq='M')]+[None]
                for i,s in enumerate(SERIES):
                    if missing and s[0]=='core_goods': continue
                    values=[100*1.002**j for j in range(26)]
                    if revised: values[12]*=1.01
                    rows.append([i+1,s[1],s[2]]+values+[None])
                pd.DataFrame(rows).to_excel(writer,sheet_name=sheet,index=False,header=False)
        return buffer.getvalue()

    def test_official_aggregates_and_revisions(self):
        original,date=parse_bea(self.make_bea())
        revised,_=parse_bea(self.make_bea(revised=True))
        self.assertEqual(date,'2026-11-25')
        self.assertEqual(len(original),14)
        self.assertNotEqual(rates(original['DPCERG'])['year'].iloc[-2],rates(revised['DPCERG'])['year'].iloc[-2])

    def test_missing_core_goods_rejected(self):
        with self.assertRaisesRegex(ValueError,'Missing required'):
            parse_bea(self.make_bea(missing=True))

    def test_dallas_rounded_rates_not_recompounded(self):
        buffer=BytesIO()
        pd.DataFrame([[None,None,None,None],[pd.Timestamp('2026-09-01'),3.0,2.4,2.3],[pd.Timestamp('2026-10-01'),2.83,2.39,2.37]]).to_excel(buffer,index=False,header=False)
        parsed=parse_dallas(buffer.getvalue())
        self.assertEqual(parsed.iloc[-1]['year'],2.37)
        self.assertAlmostEqual(parsed.iloc[-1]['monthly'],((1.0283)**(1/12)-1)*100)
        self.assertTrue(parsed['three'].isna().all())
    def test_compounded_rates(self):
        index = pd.Series([100 * 1.002 ** i for i in range(25)])
        result = rates(index)
        self.assertAlmostEqual(result['monthly'].iloc[-1], .2)
        for h in ('annualized', 'three', 'six', 'year'):
            self.assertAlmostEqual(result[h].iloc[-1], (1.002 ** 12 - 1) * 100)
        self.assertTrue(result['year'].iloc[:12].isna().all())

    def test_calendar_wait_and_retry(self):
        release = Release(datetime(2026,11,25,13,30,tzinfo=timezone.utc), '2026-10')
        self.assertFalse(decide([release], '2026-09', datetime(2026,11,25,13,30,tzinfo=timezone.utc))['run_update'])
        self.assertTrue(decide([release], '2026-09', datetime(2026,11,25,13,31,tzinfo=timezone.utc))['run_update'])
        self.assertFalse(decide([release], '2026-10', datetime(2026,11,25,13,31,tzinfo=timezone.utc))['run_update'])

    def test_snapshot(self):
        data=json.loads((ROOT/'data.json').read_text())
        expected={s[0] for s in SERIES}|EXTRA_IDS|{'trimmed'}
        self.assertEqual({s['id'] for s in data['series']},expected)
        self.assertEqual(len(data['series']),len(expected))
        self.assertEqual(data['dates'][-1], data['latest_month'])
        for s in data['series']:
            for values in s['rates'].values():
                self.assertEqual(len(values),len(data['dates']))
            i=data['dates'].index(s['through'])
            if s['id'] in SF_CONTRIBUTION_IDS:
                self.assertEqual(set(s['rates']), {'year', 'annualized'}, s['id'])
                for values in s['rates'].values():
                    self.assertIsNotNone(values[i],s['id'])
            else:
                rate='reported' if 'reported' in s['rates'] else 'year' if s.get('frequency')=='Quarterly' else 'monthly'
                self.assertIsNotNone(s['rates'][rate][i],s['id'])
        trimmed=next(s for s in data['series'] if s['id']=='trimmed')
        self.assertTrue(all(v is None for v in trimmed['rates']['three']))

if __name__=='__main__': unittest.main()
