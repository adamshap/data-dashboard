"""Release checks require current upstream evidence and retain every stale alert on failure."""
from datetime import date
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import chart_catalog as catalog
import retry_refresh
import verify_delayed_observations as check
import public_sources


class SourceConfirmation(unittest.TestCase):
    def test_stale_quarter_requires_fresh_equal_observation(self):
        key = 'fdhbfin'
        row = dict(id=key, code='FDHBFIN', frequency='Quarterly', through='2026-06')
        record = dict(id=key, rates={'reported': {'values': [9298.5]}})
        with TemporaryDirectory() as folder:
            out = Path(folder)
            (out / (key+'.json')).write_text(json.dumps(record))
            def issues():
                return catalog.coverage_issues({key:row}, out, date(2027,1,1))
            with patch.object(check, '_read', return_value=b'DATE,FDHBFIN\n2026-04-01,9298.5\n'):
                self.assertEqual(issues(), [])
            for bad in (b'DATE,OTHER\n2026-04-01,9298.5', b'not a CSV', b'DATE,FDHBFIN\n2026-07-01,9298.5',
                        b'DATE,FDHBFIN\n2026-04-01,9298.4', b'DATE,FDHBFIN\n2026-01-01,9298.5',
                        b'DATE,FDHBFIN\n2026-04-01,9298.5\n2026-04-01,9298.5'):
                with patch.object(check, '_read', return_value=bad):
                    self.assertEqual(len(issues()), 1)
            with patch.object(check, '_read', side_effect=TimeoutError()):
                self.assertEqual(len(issues()), 1)

    def test_state_week_requires_same_saturday_and_confirmed_nonzero(self):
        key = 'claims_initial_ms'
        row = dict(id=key, code='MSICLAIMS', frequency='Weekly', through='2026-12')
        payload = dict(id=key, rates={'reported': {'values':[1179]}},stock_closes=[['2026-12-12',1179]])
        with patch.object(check, '_read', return_value=b'DATE,MSICLAIMS\n2026-12-12,1179\n2026-12-19,.'):
            self.assertTrue(check.confirmed(row, payload))
        for record in (b'2026-12-19,1179', b'2026-12-12,0', b'2026-12-12,1180'):
            with patch.object(check, '_read', return_value=b'DATE,MSICLAIMS\n'+record):
                self.assertFalse(check.confirmed(row, payload))

    def test_school_meals_require_exact_latest_bls_value(self):
        item = dict(id='cpi_detail_ssfv031a',code='CUSR0000SSFV031A', through='2026-09',
                    rates={'reported':[209.064,None]})
        record = dict(period='M09',year='2026',latest='true',value='209.064')
        for changes in ({}, {'latest':'false'}, {'period':'M10'}, {'value':'210'}):
            payload = dict(status='REQUEST_SUCCEEDED',Results=dict(series=[
                dict(seriesID=item['code'],data=[dict(record,**changes)])]))
            with patch.object(check, '_read', return_value=json.dumps(payload)):
                self.assertEqual(check.school_cpi_confirmed(item,['2026-09','2026-10']),not changes)

    def test_log_escape_sequences_never_go_to_terminal(self):
        with patch.object(retry_refresh.subprocess, 'run') as run:
            run.return_value.stdout = b'\x1b[0m\n2027-01-01T16:02:15Z TimeoutError: timeout'
            self.assertTrue(retry_refresh.transient(retry_refresh.read('actions/jobs/12/logs').decode()))
            self.assertTrue(run.call_args.kwargs['capture_output'])
            self.assertIn('--allow-escape-sequences', run.call_args.args[0])

    def test_download_scope_and_energy_fallback(self):
        with self.assertRaises(ValueError):
            public_sources._public_download('https://example.com/history.csv', 5)
        with self.assertRaises(ValueError):
            public_sources._public_download('https://fred.stlouisfed.org/graph/fredgraph.csv?id=A&other=1',5)
        url='https://www.eia.gov/dnav/pet/xls/PET_SUM_SNDW_DCUS_NUS_W.xls'
        with (patch.object(public_sources,'urlopen',side_effect=public_sources.HTTPError(url,403,'',{},None)),
              patch.object(public_sources,'_public_download',return_value=b'workbook') as get):
            self.assertEqual(public_sources.fetch(url),b'workbook')
            get.assert_called_once_with(url,30)


if __name__ == '__main__':
    unittest.main()
