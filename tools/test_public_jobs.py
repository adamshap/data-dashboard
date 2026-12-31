"""Offline fixtures for the state CES Chart Genie adapter."""
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import public_jobs as jobs


TX = 'SMS48000000000000001'
CONS = 'SMS48000002000000001'
DC = 'SMS11000000000000001'
SC_MINING = 'SMS45000001000000001'


def index(*ids):
    header = 'series_id   \tbegin_year\tbegin_period\tend_year\tend_period\r\n'
    return (header + ''.join(f'{sid:<30}\t2025\tM01\t2025\tM02\r\n' for sid in ids)).encode()


class StatePayrollTests(unittest.TestCase):
    def collect(self, states, fetch, reject=None):
        results, errors = {}, {}

        def add(key, name, code, source, unit, horizon, frequency, definition, aliases, points,
                url=None, group='Economic data'):
            if reject == key:
                raise ValueError('Retain prior history')
            self.assertNotIn(key, results)
            results[key] = (name, code, unit, horizon, frequency, aliases, points, url, group)

        def run(key, fn):
            try:
                fn()
            except Exception as exc:
                errors[key] = exc

        with patch.object(jobs, 'STATES', states), patch.object(jobs, 'fetch', side_effect=fetch):
            jobs.collect(add, run)
        return results, errors

    def test_inventory_includes_only_statewide_seasonally_adjusted_all_employees(self):
        self.assertEqual(set(jobs.STATES), set(jobs._STATE.values()))
        self.assertEqual(len(jobs._SECTORS), len({s[0] for s in jobs._SECTORS.values()}))
        with patch.object(jobs, 'STATES', {'TX': 'Texas', 'DC': 'District of Columbia'}):
            data = jobs._inventory(index(TX, CONS, DC, TX.replace('SMS', 'SMU'),
                                         'SMS48191000000000001', TX[:-2] + '26',
                                         'SMS72000000000000001'))
            self.assertEqual(set(data), {TX, CONS, DC})
            self.assertEqual(data[CONS][2], 'TXCONS')
            with self.assertRaises(ValueError):
                jobs._inventory(index(TX))
            with self.assertRaises(ValueError):
                jobs._inventory(index(TX, DC, TX))

    def test_fallback_index_only_supplies_published_combinations(self):
        series = jobs._fallback_index()
        self.assertEqual(len(series), 1697)
        self.assertEqual(series[CONS][2], 'TXCONS')
        self.assertNotIn('SMS11000002000000001', series)
        self.assertIn('SMS11000001500000001', series)
        self.assertEqual(series['SMS44000001000000001'][3], '2009-01-01')
        self.assertEqual(set(jobs._DIRECT) - set(series), set())

    def test_reordered_csv_preserves_full_history_and_uses_aliases(self):
        def fetch(request, timeout):
            if isinstance(request, str):
                if 'download.bls.gov' in request:
                    raise OSError('Unavailable')
                return index(TX, CONS, DC)
            if request.full_url.endswith('DCNA'):
                return b'DATE,DCNA\n2025-01-01,710\n2025-02-01,712\n2025-03-01,713\n'
            self.assertTrue(request.full_url.endswith('id=TXNA,TXCONS'))
            return (b'observation_date,TXCONS,TXNA\n2025-01-01,850.1,14000.0\n'
                    b'2025-02-01,853.1,14100.0\n2025-03-01,857.4,14200.0\n')

        result, errors = self.collect({'TX': 'Texas', 'DC': 'District of Columbia'}, fetch)
        self.assertFalse(errors, errors)
        self.assertEqual(set(result), {'state_payroll_tx', 'state_payroll_tx_construction', 'state_payroll_dc'})
        self.assertIn('Texas payrolls', result['state_payroll_tx'][5])
        self.assertIn('Washington DC payrolls', result['state_payroll_dc'][5])
        row = result['state_payroll_tx_construction']
        self.assertEqual(row[:5], ('Texas construction payrolls', 'TXCONS', 'thousands',
                                   'Thousands of jobs', 'Monthly'))
        self.assertIn('Texas construction jobs', row[5])
        self.assertIn(CONS, row[5])
        self.assertEqual(row[6], {'2025-01-01': 850.1, '2025-02-01': 853.1, '2025-03-01': 857.4})
        self.assertTrue(row[7].endswith('/TXCONS'))

    def test_full_state_batches_and_specific_fred_exceptions(self):
        ids = ['SMS4800000' + k + '01' for k in jobs._SECTORS]
        batches = []

        def fetch(request, timeout):
            if isinstance(request, str):
                return index(*ids)
            codes = request.full_url.split('id=')[1].split(',')
            batches.append(codes)
            return ('DATE,' + ','.join(codes) + '\n2025-01-01' + ',13' * len(codes)
                    + '\n2025-02-01' + ',14' * len(codes)).encode()

        results, errors = self.collect({'TX': 'Texas'}, fetch, reject='state_payroll_tx_construction')
        self.assertEqual(set(errors), {'state_payroll_tx_construction'})
        self.assertEqual(len(results), len(ids) - 1)
        self.assertEqual(sorted(map(len, batches)), [10, 12, 12])
        tn = 'SMS47000002000000001'
        with patch.object(jobs, 'STATES', {'TN': 'Tennessee'}):
            self.assertEqual(jobs._inventory(index('SMS47000000000000001', tn))[tn][2], tn)

    def test_direct_bls_and_missing_fred_column_share_api_request(self):
        sc = 'SMS45000000000000001'
        seen = []

        def fetch(request, timeout):
            if isinstance(request, str):
                return index(sc, SC_MINING)
            if request.data is None:
                self.assertTrue(request.full_url.endswith('id=SCNA'))
                return b'DATE\n2025-01-01\n2025-02-01\n'
            query = json.loads(request.data)
            seen.append(query['seriesid'])
            points = [{'year': '2025', 'period': p, 'value': v}
                      for p, v in [('M13', '99'), ('M02', '4.8'), ('M01', '4.7')]]
            return json.dumps({'status': 'REQUEST_SUCCEEDED', 'Results': {'series': [
                {'seriesID': sid, 'data': points} for sid in query['seriesid']]}}).encode()

        result, errors = self.collect({'SC': 'South Carolina'}, fetch)
        self.assertFalse(errors, errors)
        self.assertEqual(seen, [[SC_MINING, sc]])
        row = result['state_payroll_sc_mining_logging']
        self.assertEqual(row[1], SC_MINING)
        self.assertEqual(row[6], {'2025-01-01': 4.7, '2025-02-01': 4.8})
        self.assertEqual(row[7], 'https://data.bls.gov/timeseries/' + SC_MINING)

    def test_bls_boolean_is_not_a_payroll_value(self):
        for value in (True, False):
            with self.subTest(value=value), self.assertRaises(ValueError):
                jobs._validate({'2025-02-01': value}, '2025-02-01', '2025-02-01')

    def test_duplicate_bls_series_cannot_combine_disjoint_months(self):
        def fetch(request, timeout):
            if isinstance(request, str):
                return index(TX, CONS)
            if request.data is None:
                return b'DATE\n2025-01-01\n2025-02-01\n'

            def point(period, value):
                return dict(year='2025', period=period, value=value)

            series = [
                {'seriesID': CONS, 'data': [point('M01', '901')]},
                {'seriesID': TX, 'data': [point('M02', '14100'), point('M01', '14000')]},
                {'seriesID': CONS, 'data': [point('M02', '14100')]},
            ]
            return json.dumps({'status': 'REQUEST_SUCCEEDED', 'Results': {'series': series}}).encode()

        result, errors = self.collect({'TX': 'Texas'}, fetch)
        self.assertEqual(set(errors), {'state_payroll_tx_construction'})
        self.assertEqual(set(result), {'state_payroll_tx'})
        self.assertEqual(result['state_payroll_tx'][1:3], (TX, 'thousands'))
        self.assertEqual(result['state_payroll_tx'][6]['2025-02-01'], 14100)

    def test_duplicate_bls_month_rejects_only_affected_series(self):
        self.check_bad_bls_month(dict(year='2025', period='M02', value='14101'))

    def test_invalid_bls_month_rejects_only_affected_series(self):
        for fields in (dict(period='M14'), dict(period=None), {}):
            with self.subTest(fields=fields):
                self.check_bad_bls_month(dict(year='2025', value='14101', **fields))

    def check_bad_bls_month(self, bad_row):
        def fetch(request, timeout):
            if isinstance(request, str):
                return index(TX, CONS)
            if request.data is None:
                return b'DATE,TXNA,TXCONS\n2025-01-01,14000,901\n2025-02-01,.,.\n'
            def point(period, value):
                return dict(year='2025', period=period, value=value)

            series = [
                {'seriesID': TX, 'data': [point('M02', '14100'), bad_row, point('M01', '14000')]},
                {'seriesID': CONS, 'data': [point('M02', '902'), point('M01', '901')]},
            ]
            return json.dumps({'status': 'REQUEST_SUCCEEDED', 'Results': {'series': series}}).encode()

        result, errors = self.collect({'TX': 'Texas'}, fetch)
        self.assertEqual(set(errors), {'state_payroll_tx'})
        self.assertEqual(set(result), {'state_payroll_tx_construction'})
        self.assertEqual(result['state_payroll_tx_construction'][6]['2025-02-01'], 902)

    def test_bls_zero_revision_with_missing_neighbors_isolated(self):
        sc = 'SMS45000000000000001'

        def fetch(request, timeout):
            if isinstance(request, str):
                return index(sc, SC_MINING)
            if request.data is None:
                return b'DATE\n2025-01-01\n2025-02-01\n'
            series = []
            for sid in (SC_MINING, sc):
                values = [neighbor, {'value': 0}, neighbor] if sid == SC_MINING else [{'value': '2400.1'}] * 3
                rows = [dict(year='2025', period=period, **value)
                        for period, value in zip(('M03', 'M02', 'M01'), values)]
                series.append({'seriesID': sid, 'data': rows})
            return json.dumps({'status': 'REQUEST_SUCCEEDED', 'Results': {'series': series}}).encode()

        key = 'state_payroll_sc_mining_logging'
        for neighbor in ({}, {'value': None}, {'value': '4.7'}):
            with self.subTest(neighbor=neighbor):
                result, errors = self.collect({'SC': 'South Carolina'}, fetch)
                self.assertIn('state_payroll_sc', result)
                if neighbor.get('value') is None:
                    self.assertEqual(set(errors), {key})
                    self.assertNotIn(key, result)
                else:
                    self.assertEqual(result[key][6]['2025-02-01'], 0.0)

    def test_lagging_fred_column_uses_spare_bls_slot_or_fails(self):
        def fetch(request, timeout):
            if isinstance(request, str):
                return index(TX, CONS)
            return b'DATE,TXNA,TXCONS\n2025-01-01,14000,901\n2025-02-01,14100,902\n2025-03-01,14200,.\n'

        points = {'2025-01-01': '901', '2025-02-01': '902'}
        with patch.object(jobs, '_bls_history', return_value={CONS: points}) as bls:
            result, errors = self.collect({'TX': 'Texas'}, fetch)
            self.assertEqual(bls.call_args.args[0], [CONS])
            self.assertEqual(set(errors), {'state_payroll_tx_construction'})
            self.assertEqual(set(result), {'state_payroll_tx'})
            points['2025-03-01'] = '903'
            result, errors = self.collect({'TX': 'Texas'}, fetch)
            self.assertFalse(errors)
            self.assertEqual(result['state_payroll_tx_construction'][6]['2025-03-01'], 903)

    def test_partial_source_failure_does_not_discard_other_series(self):
        def fetch(request, timeout):
            if isinstance(request, str):
                return index(TX, CONS)
            if request.data is not None:
                raise OSError('API unavailable')
            return b'DATE,TXNA,TXCONS\n2025-01-01,14000,.\n2025-02-01,14100,900\n'

        result, errors = self.collect({'TX': 'Texas'}, fetch)
        self.assertEqual(set(result), {'state_payroll_tx'})
        self.assertEqual(set(errors), {'state_payroll_tx_construction'})

    def test_reject_malformed_or_unofficial_histories(self):
        for csv in (b'DATE,TXNA\n2025-01-01,1\n2025-01-01,2', b'DATE,TXNA\n2025-13-01,1',
                    b'DATE,TXNAN\n2025-01-01,1', b'DATE,TXNA,TXNA\n2025-01-01,1,1'):
            with patch.object(jobs, 'fetch', return_value=csv), self.assertRaises(ValueError):
                jobs._fred_batch(['TXNA'])
        for v in ('NaN', '-1', '1.093872', 'inf'):
            with self.assertRaises(ValueError):
                jobs._validate({'2025-01-01': v}, '2025-01-01', '2025-01-01')
        with self.assertRaises(ValueError):
            jobs._validate({'2025-01-01': 1, '2025-03-01': 2}, '2025-01-01', '2025-03-01')


if __name__ == '__main__':
    unittest.main()
