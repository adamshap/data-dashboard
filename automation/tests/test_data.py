import sys
import unittest
from pathlib import Path
from datetime import datetime, timezone
import json
import pandas as pd
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from update import rates, parse_dallas, ROOT
from release_calendar import Release, decide

class DataTests(unittest.TestCase):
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
        self.assertEqual(len(data['series']),15)
        self.assertEqual(data['dates'][-1], data['bea_through'])
        for s in data['series']:
            for values in s['rates'].values():
                self.assertEqual(len(values),len(data['dates']))
            i=data['dates'].index(s['through'])
            self.assertIsNotNone(s['rates']['year'][i])
        trimmed=next(s for s in data['series'] if s['id']=='trimmed')
        self.assertTrue(all(v is None for v in trimmed['rates']['three']))

if __name__=='__main__': unittest.main()
