"""Offline checks for the weekly state UI claims adapter."""
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import public_claims as claims


HEADER = 'st,rptdate,c2,c3,c4,c6,c7,c8,c9,c11,c12\n'
# Real ETA 539 rows with UCFE, workshare totals and equivalents all distinct.
TEXAS = ('TX,1986-02-01,1986-01-25,21224,142,3374,1350,131306,1178,35,14\n'
         'TX,1986-02-15,1986-02-08,19703,119,289,116,133824,1161,276,110\n')


class ClaimsTests(unittest.TestCase):
    def setUp(self):
        self.entries = {}
        self.errors = {}

    def add(self, key, name, code, source, unit, horizon, frequency, definition,
            aliases, points, url=None, group='Economic data'):
        self.assertNotIn(key, self.entries)
        self.entries[key] = dict(name=name, code=code, source=source, unit=unit, horizon=horizon,
                                 frequency=frequency, definition=definition, aliases=aliases,
                                 points=points, url=url, group=group)

    def run_one(self, key, fn):
        try:
            fn()
        except ValueError as exc:
            self.errors[key] = str(exc)

    def test_all_states_and_dc_one_bulk_download(self):
        raw = HEADER + ''.join(
            f'{abbr},2026-01-03,2025-12-27,{i},1,20,2,80,11,42,6\n'
            for i, abbr in enumerate([*claims.STATES, 'PR', 'VI'], 1))
        with patch.object(claims, 'fetch', return_value=raw.encode()) as fetch:
            claims.collect(self.add, self.run_one)
        fetch.assert_called_once_with(claims.ETA, timeout=60)
        self.assertEqual(self.errors, {})
        self.assertEqual(len(self.entries), 102)
        self.assertIn('Washington DC initial claims', self.entries['claims_initial_dc']['aliases'])
        self.assertIn('Texas continuing claims', self.entries['claims_continued_tx']['aliases'])
        for i, abbr in enumerate(claims.STATES, 1):
            for kind, suffix, expected in [('initial', 'ICLAIMS', {'2026-01-03': i + 2}),
                                           ('continued', 'CCLAIMS', {'2025-12-27': 86})]:
                item = self.entries[f'claims_{kind}_{abbr.lower()}']
                self.assertEqual(item['code'], abbr + suffix)
                self.assertTrue(item['url'].endswith('/' + item['code']))
                self.assertIn('ETA', item['source'])
                self.assertIn('not seasonally adjusted', item['definition'])
                self.assertEqual((item['unit'], item['horizon'], item['frequency']),
                                 ('count', 'Claims', 'Weekly'))
                self.assertEqual(item['points'], expected)

    def test_workshare_equivalents_and_nonconsecutive_filing_dates(self):
        rows, check = claims._reports((HEADER + TEXAS).encode())
        self.assertFalse(check)
        self.assertEqual(claims._points(rows['TX'], 'initial', 'TXICLAIMS', {}),
                         {'1986-02-01': 22574, '1986-02-15': 19819})
        self.assertEqual(claims._points(rows['TX'], 'continued', 'TXCCLAIMS', {}),
                         {'1986-01-25': 131320, '1986-02-08': 133934})

    def test_confirm_zeros_use_published_estimates_and_leave_gaps(self):
        raw = (HEADER + 'MS,2026-12-05,2026-11-28,5,0,0,0,6,0,0,0\n'
               'MS,2026-12-12,2026-12-05,0,0,0,0,0,0,0,0\n'
               'MS,2026-12-19,2026-12-12,0,0,0,0,0,0,0,0\n')
        fred = ('observation_date,MSCCLAIMS,MSICLAIMS\n'
                '2026-12-05,5978,10\n2026-12-12,0,1179\n2026-12-19,,.\n')
        with patch.object(claims, 'STATES', {'MS': 'Mississippi'}), \
                patch.object(claims, 'fetch', side_effect=[raw.encode(), fred.encode()]) as fetch, \
                redirect_stdout(StringIO()) as warnings:
            claims.collect(self.add, self.run_one)
        self.assertEqual(self.errors, {})
        self.assertEqual(fetch.call_count, 2)
        self.assertEqual(fetch.call_args.args[0], claims.FRED + 'MSCCLAIMS,MSICLAIMS')
        self.assertEqual(self.entries['claims_initial_ms']['points'],
                         {'2026-12-05': 5, '2026-12-12': 1179})
        self.assertEqual(self.entries['claims_continued_ms']['points'],
                         {'2026-11-28': 6, '2026-12-05': 5978, '2026-12-12': 0})
        self.assertIn('MSICLAIMS', warnings.getvalue())
        self.assertIn('2026-12-19', warnings.getvalue())

    def test_padded_state_at_53rd_saturday_keeps_zero_and_detects_duplicate(self):
        raw = (HEADER + 'MS,2022-12-24,2022-12-17,5,0,0,0,6,0,0,0\n'
               ' MS ,2022-12-31,2022-12-24,0,0,0,0,7,0,0,0\n'
               'MS,2023-01-07,2022-12-31,8,0,0,0,9,0,0,0\n')
        rows, check = claims._reports(raw.encode())
        self.assertEqual(check, {'MSICLAIMS'})
        published = {'2022-12-31': 0}
        self.assertEqual(claims._points(rows['MS'], 'initial', 'MSICLAIMS', published),
                         {'2022-12-24': 5, '2022-12-31': 0, '2023-01-07': 8})

        duplicate = 'MS,2022-12-31,2022-12-24,4,0,0,0,6,0,0,0\n'
        rows, _ = claims._reports((raw + duplicate).encode())
        with self.assertRaisesRegex(ValueError, 'duplicate Saturday 2022-12-31'):
            claims._points(rows['MS'], 'initial', 'MSICLAIMS', published)

    def test_duplicate_continued_week_after_unconfirmed_zero_at_year_end(self):
        raw = (HEADER + 'MS,2026-01-03,2025-12-27,5,0,0,0,0,0,0,0\n'
               'MS,2026-01-03,2025-12-27,5,0,0,0,6,0,0,0\n')
        rows, _ = claims._reports(raw.encode())
        for reports in (rows['MS'], rows['MS'][::-1]):
            with redirect_stdout(StringIO()), self.assertRaisesRegex(ValueError, 'duplicate Saturday 2025-12-27'):
                claims._points(reports, 'continued', 'MSCCLAIMS', {'2025-12-20': 7})

    def test_bad_reflected_date_and_negative_count_are_isolated(self):
        raw = (HEADER + TEXAS.replace('1986-01-25', '1986-01-18') +
               'DC,2026-01-03,2025-12-27,-1,1,20,2,80,11,42,6\n')
        with patch.object(claims, 'STATES', {'TX': 'Texas', 'DC': 'District of Columbia'}), \
                patch.object(claims, 'fetch', return_value=raw.encode()):
            claims.collect(self.add, self.run_one)
        self.assertEqual(set(self.errors), {'claims_continued_tx', 'claims_initial_dc'})
        self.assertEqual(set(self.entries), {'claims_initial_tx', 'claims_continued_dc'})

    def test_failed_zero_check_does_not_publish_a_shortened_history(self):
        raw = HEADER + TEXAS.replace('21224', '0').replace('1350', '0')
        with patch.object(claims, 'STATES', {'TX': 'Texas'}), \
                patch.object(claims, 'fetch', side_effect=[raw.encode(), b'unavailable']):
            claims.collect(self.add, self.run_one)
        self.assertIn('claims_initial_tx', self.errors)
        self.assertEqual(set(self.entries), {'claims_continued_tx'})

    def test_optional_curl_fallback_and_rate_limit(self):
        with patch.object(claims, 'fetch', side_effect=ConnectionResetError), \
                patch.object(claims.shutil, 'which', return_value='curl'), \
                patch.object(claims.subprocess, 'run') as run:
            run.return_value.stdout = b'raw data'
            self.assertEqual(claims._download(claims.ETA, 60), b'raw data')
            self.assertEqual(run.call_args.args[0][-1], claims.ETA)
            self.assertTrue(run.call_args.kwargs['check'])
        error = claims.HTTPError(claims.ETA, 429, 'Too many requests', {}, None)
        self.addCleanup(error.close)
        with patch.object(claims, 'fetch', side_effect=error), \
                patch.object(claims.subprocess, 'run') as run:
            with self.assertRaises(claims.HTTPError):
                claims._download(claims.ETA, 60)
            run.assert_not_called()

    def test_bad_schema_missing_values_and_duplicate_or_off_calendar_dates(self):
        with self.assertRaises(ValueError):
            claims._reports(b'st,rptdate,c3,c8\n')
        for text in (TEXAS + TEXAS, TEXAS.replace('1986-02-01', '1986-02-02'),
                     TEXAS.replace('21224', '')):
            with self.subTest(text=text), self.assertRaises(ValueError):
                rows, _ = claims._reports((HEADER + text).encode())
                claims._points(rows['TX'], 'initial', 'TXICLAIMS', {})


if __name__ == '__main__':
    unittest.main()
