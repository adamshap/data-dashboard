import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import spf_inflation as spf


class SurveyTest(unittest.TestCase):
    def setUp(self):
        self.frames = {}
        for key in spf.KEYS:
            cols = [key+str(i) for i in range(3, 7)] if key in ('CPI', 'PCE') else [key]
            frame = pd.DataFrame({col: [0., 1., 2., 3., 4., 5.] for col in cols})
            self.frames[key] = frame.assign(YEAR=2026, QUARTER=4, ID=range(6))
        self.snapshot = {'dates': ['2026-11'], 'series': [
            {'id': key, 'source_period': '2026 Q4', 'through': '2026-11', 'rates': {'reported': [2.5]}}
            for key in ('exp_spf_cpi_1', 'exp_spf_cpi_10', 'exp_spf_pce_10')]}

    def test_quartiles_use_respondent_paths(self):
        self.frames['PCE']['PCE6'] = [5., 4., 3., 2., 1., 0.]
        self.frames['CPI'].loc[0, 'CPI4'] = None
        result = spf.summarize(self.frames, '2026 Q4')
        self.assertEqual(result['cpi']['1']['n'], 5)
        self.assertEqual(result['pce']['1']['estimate'], 2.5)
        self.assertAlmostEqual(result['pce']['1']['p25'], 100*((1.01**3*1.04)**.25-1), places=4)
        self.assertEqual(result['cpi']['5'], {'estimate': 2.5, 'n': 6, 'p25': 1., 'p75': 4.})
        self.assertEqual(result['pce']['10'], result['cpi']['5'])

    def test_invalid_workbook(self):
        for col, value in [('QUARTER', 3), ('ID', 0), ('CPI10', -101.)]:
            with self.subTest(col=col), self.assertRaises(ValueError):
                spf.summarize({**self.frames, 'CPI10': self.frames['CPI10'].assign(**{col: value})}, '2026 Q4')

    def test_incomplete_survey_retained_until_all_files_match(self):
        with TemporaryDirectory() as folder:
            path = Path(folder)/'spf.json'
            old = b'{"survey":"2026 Q3"}'
            path.write_bytes(old)
            self.frames['PCE10']['PCE10'] += 1.
            with self.assertRaisesRegex(ValueError, 'disagree'):
                spf.refresh(self.snapshot, path, self.frames.get)
            self.assertEqual(path.read_bytes(), old)
            self.frames['PCE10']['PCE10'] -= 1.
            spf.refresh(self.snapshot, path, self.frames.get)
            self.assertEqual(json.loads(path.read_bytes())['survey'], '2026 Q4')
            spf.refresh(self.snapshot, path, lambda key: self.fail('Repeated download'))
            self.snapshot['series'][2]['source_period'] = '2027 Q1'
            with self.assertRaisesRegex(ValueError, 'matching'):
                spf.refresh(self.snapshot, path, self.frames.get)
