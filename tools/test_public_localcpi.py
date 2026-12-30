from pathlib import Path
import re
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chart_catalog
import public_localcpi as cpi


class LocalCPITests(unittest.TestCase):
    def test_coverage_and_keys(self):
        specs = list(cpi._series(cpi._AREAS))
        keys = {key: (code, freq) for key, _, _, _, code, freq in specs}
        self.assertEqual(len(keys), len(specs))
        self.assertTrue(all(re.fullmatch('[a-z0-9_]+', key) for key in keys))
        regular = {c for c, freq in keys.values() if freq == 'Monthly'}
        regions = '0100 0200 0300 0400 0110 0120 0230 0240 0350 0360 0370 0480 0490'
        local = ('S11A S12A S12B S23A S23B S24A S24B S35A S35B S35C S35D S35E '
                 'S37A S37B S48A S48B S49A S49B S49C S49D S49E S49F S49G')
        sizes = 'S100 N100 S200 N200 S300 N300 S400 N400'
        expected = {'CUUR' + area + item for area in (regions + ' ' + local + ' ' + sizes).split()
                    for item in ('SA0', 'SA0L1E', 'SAH1', 'SEHA', 'SEHC')}
        self.assertEqual(regular, expected)
        self.assertEqual(keys['local_cpi_los_angeles'], ('CUURS49ASA0', 'Monthly'))
        self.assertEqual(keys['local_cpi_san_francisco_core'], ('CUURS49BSA0L1E', 'Monthly'))
        self.assertEqual(keys['local_cpi_new_york_shelter'], ('CUURS12ASAH1', 'Monthly'))
        self.assertEqual(keys['local_cpi_northeast_rent'], ('CUUR0100SEHA', 'Monthly'))
        self.assertEqual(keys['local_cpi_denver_oer_semiannual'], ('CUUSS48BSEHC', 'Semiannual'))
        self.assertEqual(keys['local_cpi_tampa_annual'], ('CUUSS35DSA0', 'Annual'))
        archive = {k: c for k, _, _, _, c, _ in cpi._series(cpi._DISCONTINUED)}
        self.assertTrue(archive.keys().isdisjoint(keys))
        self.assertEqual(archive['local_cpi_pittsburgh_semiannual'], 'CUUSA104SA0')
        self.assertIn('CUURA421SA0', archive.values())

    def test_periods_and_real_gaps_on_chart_grid(self):
        meta = dict(begin_year='2025', begin_period='M08', end_year='2026', end_period='M02')
        rows = [b'2025\tM08\t 357.992\t\r\n', b'2025\tM10\t -\tX\r\n',
                b'2025\tM12\t358.568\t', b'2025\tM13\t355.0\t', b'2026\tM02\t363.211\t']
        points = cpi._points(rows, meta, 'Monthly')
        obs = {chart_catalog.observation_month(d, 'Monthly'): v for d, v in points.items()}
        self.assertEqual(chart_catalog.packed(obs)['values'],
                         [357.992, None, None, None, 358.568, None, 363.211])
        self.assertEqual(min(points), '2025-08-01')

    def test_half_year_and_annual_averages_are_separate(self):
        meta = dict(begin_year='1987', begin_period='S03', end_year='1998', end_period='S03')
        rows = [b'1987\tS03\t100.0', b'1998\tS01\t136.0',
                b'1998\tS02\t139.0', b'1998\tS03\t137.5']
        self.assertEqual(cpi._points(rows, meta, 'Semiannual'),
                         {'1998-06-01': 136, '1998-12-01': 139})
        self.assertEqual(cpi._points(rows, meta, 'Annual'),
                         {'1987-12-01': 100, '1998-12-01': 137.5})

    def test_odd_month_cycle_can_end_with_annual_summary(self):
        meta = dict(area_code='S11A', item_code='SA0', seasonal='U', periodicity_code='R',
                    series_title='All items in Boston', base_period='1982-84=100',
                    begin_year='2023', begin_period='M01', end_year='2024', end_period='M13')
        rows = [f'{year}\tM{month:02}\t301.0'.encode() for year in (2023, 2024)
                for month in range(1, 12, 2)]
        rows.append(b'2024\tM13\t297.0')
        added = []
        cpi._publish(lambda *args, **kwargs: added.append(args), 'local_cpi_boston', 'S11A',
                     'Boston', 'SA0', 'CUURS11ASA0', 'Monthly', meta, rows)
        entry, = added
        self.assertIn('bimonthly', entry[1])
        self.assertIn('odd months', entry[7])
        self.assertEqual(max(entry[9]), '2024-11-01')

    def test_sparse_even_months_are_not_bimonthly(self):
        meta = dict(area_code='S49B', item_code='SA0', seasonal='U', periodicity_code='R',
                    series_title='All items in San Francisco', base_period='1982-84=100',
                    begin_year='2020', begin_period='M06', end_year='2026', end_period='M02')
        rows = [f'{year}\tM{month:02}\t301.0'.encode() for year in range(2020, 2026)
                for month in (6, 12)]
        rows.extend([b'2025\tM13\t297.0', b'2026\tM02\t-\tX'])
        added = []
        spec = next(cpi._series({'S49B': 'San Francisco'}))
        cpi._publish(lambda *args, **kwargs: added.append(args), *spec, meta, rows)
        entry, = added
        self.assertNotIn('bimonthly', entry[1])
        self.assertEqual(max(entry[9]), '2025-12-01')
        self.assertEqual(entry[9]['2025-12-01'], 301.0)

    def test_bad_rows_do_not_replace_history(self):
        meta = dict(begin_year='2026', begin_period='M01', end_year='2026', end_period='M02')
        first = b'2026\tM01\t100'
        last = b'2026\tM02\t105'
        for rows in ([first], [last], [first, last, last], [first, last, b'2026\tM14\t100'],
                     [first, last, b'2026\tS01\t100'], [first, b'2026\tM02\tNaN'],
                     [first, b'2026\tM02\t0'], [first, b'2026\tM02\tinf']):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                cpi._points(rows, meta, 'Monthly')
        with self.assertRaises(ValueError):
            cpi._catalog(b'<html>access denied</html>')
        with self.assertRaises(ValueError):
            cpi._partition(b'<html>access denied</html>', {'CUURS49BSA0'})

    def test_collect_uses_one_bulk_read_and_isolates_failures(self):
        header = ('series_id     \tarea_code\titem_code\tseasonal\tperiodicity_code\tbase_period\t'
                  'series_title\tbegin_year\tbegin_period\tend_year\tend_period\r\n')
        data = 'series_id      \tyear\tperiod\t       value\tfootnote_codes\r\n'
        # Seasonal, semiannual, old base and national series must not leak through.
        for code in ('CUSRS49BSA0', 'CUUSS49BSA0', 'CUURS49BAA0', 'CUUR0000SA0'):
            data += f'{code}  \t2024\tM09\t999\t\r\n'
        for item in ('SA0', 'SA0L1E', 'SAH1', 'SEHA', 'SEHC'):
            code = f'CUURS49B{item}'
            months = range(2, 13, 2) if item in ('SA0', 'SA0L1E') else range(1, 13)
            base = 'DECEMBER 1982=100' if item == 'SEHC' else '1982-84=100'
            header += (f'{code}    \tS49B\t{item}\tU\tR\t{base}\t{item} in San Francisco, '
                       f'not seasonally adjusted\t2023\tM{months[0]:02}\t2024\tM12\r\n')
            for year in (2023, 2024):
                for month in months:
                    value = 'bad' if item == 'SEHA' else str(300 + month)
                    data += f'{code}    \t{year}\tM{month:02}\t  {value}\t\r\n'
        calls, failures, entries = [], [], {}

        def fetch(request, timeout):
            filename = request.full_url.rsplit('/', 1)[-1]
            calls.append(filename)
            if filename == 'cu.data.7.OtherNorthEast':
                raise OSError('Unavailable')
            return {'cu.series': header, 'cu.data.10.OtherWest': data}[filename].encode()

        def run(key, fn):
            try:
                fn()  # chart_catalog.run does not return the callback result
            except (OSError, ValueError):
                failures.append(key)

        def add(key, name, code, source, unit, horizon, frequency, definition, aliases, points,
                url=None, group='Economic data'):
            entries[key] = dict(name=name, code=code, unit=unit, horizon=horizon, aliases=aliases,
                                frequency=frequency, definition=definition, points=points, url=url)

        with patch.object(cpi, 'fetch', fetch), patch.object(
                cpi, '_AREAS', {'0100': 'Northeast', 'S49B': 'San Francisco'}):
            cpi.collect(add, run)
        self.assertEqual(calls, ['cu.series', 'cu.data.7.OtherNorthEast', 'cu.data.10.OtherWest'])
        self.assertEqual(failures, ['local_cpi_bulk_northeast', 'local_cpi_san_francisco_rent'])
        self.assertEqual(len(entries), 4)
        core = entries['local_cpi_san_francisco_core']
        self.assertIn('even months', core['definition'])
        self.assertIn('San Francisco core CPI', core['aliases'])
        self.assertEqual(core['unit'], 'index_level')
        self.assertEqual(core['horizon'], 'Index, 1982–84=100')
        self.assertTrue(core['url'].endswith('/CUURS49BSA0L1E'))
        self.assertEqual(len(entries['local_cpi_san_francisco']['points']), 12)
        self.assertNotIn('2024-09-01', entries['local_cpi_san_francisco']['points'])
        shelter = entries['local_cpi_san_francisco_shelter']
        self.assertNotIn('bimonthly', shelter['name'])
        self.assertEqual(len(shelter['points']), 24)
        self.assertEqual(entries['local_cpi_san_francisco_oer']['horizon'], 'Index, December 1982=100')


if __name__ == '__main__':
    unittest.main()
