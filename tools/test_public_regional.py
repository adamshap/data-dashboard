import csv
from io import BytesIO, StringIO
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from zipfile import BadZipFile, ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chart_catalog
import public_regional as regional


def archive(table, records, end=2010, skip=None):
    """Small BEA-style bulk file with a final partial year and footer rows."""
    start = 2005 if table == 'SQGDP1' else 1948
    periods = [f'{year}:Q{q}' for year in range(start, end + 1) for q in range(1, 5)
               if (year < end or q == 1) and (year, q) != skip]
    text = StringIO()
    writer = csv.writer(text)
    writer.writerow(['GeoFIPS', 'GeoName', 'Region', 'TableName', 'LineCode',
                     'IndustryClassification', 'Description', 'Unit', *periods])
    for state, line, unit, first, level in records:
        values = [level if int(p[:4]) >= first else '(NA)' for p in periods]
        writer.writerow(['', state, '', table, line, '...', 'Summary, quarterly', unit, *values])
    writer.writerow(['Note: See the included footnote file.'])
    output = BytesIO()
    with ZipFile(output, 'w') as z:
        z.writestr(f'{table}1__ALL_AREAS_{start}_{end}.csv', 'unrelated')
        z.writestr(f'{table}__ALL_AREAS_{start}_{end}.csv', text.getvalue().encode('utf-8-sig'))
    return output.getvalue()


def gdp_rows(states, base=2017, real=123.4):
    for state in states:
        yield state, 1, f'Millions of chained {base} dollars', 2005, real
        yield state, 2, 'Quantity index', 2005, 96
        yield state, 3, 'Millions of current dollars', 2005, 234.5


def income_rows(states):
    for state in states:
        first = 1950 if state in ('Alaska', 'Hawaii') else 1948
        if first == 1950:
            state += ' *'
        yield state, 1, 'Millions of dollars', first, 345.6
        yield state, 2, 'Number of persons', 2010, 5000
        yield state, 3, 'Dollars', 2010, 69120


class RegionalTests(unittest.TestCase):
    def collect(self, gdp, income):
        self.entries, self.errors = {}, {}

        def add(key, name, code, source, unit, horizon, frequency, definition, aliases,
                points, url=None, group='Economic data'):
            self.assertNotIn(key, self.entries)
            self.entries[key] = dict(name=name, code=code, source=source, unit=unit,
                                     horizon=horizon, frequency=frequency, aliases=aliases,
                                     definition=definition, points=points, url=url, group=group)

        def run(key, fn):
            try:
                fn()  # Like chart_catalog.build, do not return the callback result.
            except (ValueError, OSError, BadZipFile) as exc:
                self.errors[key] = str(exc)

        with patch.object(regional, 'fetch', side_effect=[gdp, income]) as fetch:
            regional.collect(add, run)
        self.assertEqual([c.args[0] for c in fetch.call_args_list],
                         ['https://apps.bea.gov/regional/zip/SQGDP.zip',
                          'https://apps.bea.gov/regional/zip/SQINC.zip'])

    def test_full_coverage_units_and_quarter_starts(self):
        areas = [*regional.STATES.values(), 'United States', 'Far West']
        self.collect(archive('SQGDP1', gdp_rows(areas)), archive('SQINC1', income_rows(areas)))
        self.assertEqual(self.errors, {})
        self.assertEqual(len(self.entries), 204)
        self.assertEqual(len({e['code'] for e in self.entries.values()}), 204)
        for abbr in regional.STATES:
            start = 1950 if abbr in ('AK', 'HI') else 1948
            for measure, year, level in [('rgdp', 2005, 123.4), ('gdp', 2005, 234.5),
                                         ('income', start, 345.6), ('pcpi', 2010, 69120)]:
                item = self.entries[f'state_{measure}_{abbr.lower()}']
                self.assertEqual(item['frequency'], 'Quarterly')
                self.assertEqual(item['unit'], 'dollars' if measure == 'pcpi' else 'usd_millions')
                self.assertTrue(item['horizon'].endswith(', SAAR'))
                self.assertTrue(item['url'].startswith('https://www.bea.gov/'))
                points = item['points']
                self.assertEqual(points[f'{year}-01-01'], level)
                self.assertEqual(len(points), 4 * (2010 - year) + 1)
                self.assertEqual(max(points), '2010-01-01')
        real = self.entries['state_rgdp_tx']
        self.assertEqual(real['horizon'], 'Millions of chained 2017 dollars, SAAR')
        self.assertIn('TXRQGSP', real['aliases'])
        self.assertNotIn('Texas GDP', real['aliases'])
        self.assertIn('Texas GDP', self.entries['state_gdp_tx']['aliases'])
        self.assertIn('Washington DC GDP', self.entries['state_gdp_dc']['aliases'])
        self.assertIn('DC per capita income', self.entries['state_pcpi_dc']['aliases'])
        self.assertEqual([chart_catalog.label(chart_catalog.observation_month(t, 'Quarterly'))
                          for t in list(real['points'])[:4]],
                         ['2005-03', '2005-06', '2005-09', '2005-12'])

    @patch.object(regional, 'STATES', {'TX': 'Texas'})
    def test_refresh_replaces_prior_values_and_follows_new_year_and_base(self):
        for end, base, real in [(2026, 2017, 123.4), (2027, 2022, 150.1)]:
            self.collect(archive('SQGDP1', gdp_rows(['Texas'], base, real), end),
                         archive('SQINC1', income_rows(['Texas']), end))
            self.assertEqual(self.errors, {})
            item = self.entries['state_rgdp_tx']
            self.assertEqual(item['points']['2005-01-01'], real)
            self.assertEqual(max(item['points']), f'{end}-01-01')
            self.assertIn(str(base), item['horizon'])

    @patch.object(regional, 'STATES', {'TX': 'Texas', 'DC': 'District of Columbia'})
    def test_bad_series_do_not_block_other_states_or_lines(self):
        gdp = list(gdp_rows(regional.STATES.values()))
        gdp[-1] = ('District of Columbia', 3, 'Quantity index', 2005, 90)
        gdp.append(gdp[0])  # Duplicate Texas real GDP
        income = list(income_rows(regional.STATES.values()))
        income[0] = ('Texas', 1, 'Millions of dollars', 1949, 1)
        income.pop()  # Missing DC per capita row
        self.collect(archive('SQGDP1', gdp), archive('SQINC1', income))
        self.assertEqual(set(self.errors), {'state_rgdp_tx', 'state_gdp_dc',
                                            'state_income_tx', 'state_pcpi_dc'})
        self.assertEqual(set(self.entries), {'state_gdp_tx', 'state_rgdp_dc',
                                             'state_pcpi_tx', 'state_income_dc'})

    @patch.object(regional, 'STATES', {'TX': 'Texas'})
    def test_bulk_failure_isolated_and_calendar_gaps_rejected(self):
        for bad in (OSError('offline'), b'invalid ZIP',
                    archive('SQGDP1', gdp_rows(['Texas']), skip=(2005, 3))):
            self.collect(bad, archive('SQINC1', income_rows(['Texas'])))
            self.assertEqual(set(self.errors), {'sqgdp1'})
            self.assertEqual(set(self.entries), {'state_income_tx', 'state_pcpi_tx'})

    def test_duplicate_quarter_across_unit_rejected(self):
        raw = BytesIO()
        with ZipFile(raw, 'w') as z:
            z.writestr('SQGDP1__ALL_AREAS_2005_2005.csv',
                       'GeoName,TableName,LineCode,2005:Q1,Unit,2005:Q1\n'
                       'Texas,SQGDP1,3,100,Millions of current dollars,999\n')
        with self.assertRaisesRegex(ValueError, 'Duplicate SQGDP1 quarter 2005:Q1'):
            regional._read_table(raw.getvalue(), 'SQGDP1')

    @patch.object(regional, 'STATES', {'TX': 'Texas'})
    def test_ambiguous_headers_and_misplaced_quarters(self):
        for extra, value in [('LineCode', '1'), ('GeoName', 'Ohio'), ('2005:Q2', '999')]:
            with self.subTest(extra=extra):
                raw = BytesIO()
                with ZipFile(raw, 'w') as z:
                    z.writestr('SQGDP1__ALL_AREAS_2005_2005.csv',
                               f'GeoFIPS,{extra},GeoName,TableName,LineCode,Unit,2005:Q1\n'
                               f'48000,{value},Texas,SQGDP1,3,Millions of current dollars,100\n')
                with self.assertRaises(ValueError):
                    regional._read_table(raw.getvalue(), 'SQGDP1')

    @patch.object(regional, 'STATES', {'TX': 'Texas'})
    def test_padded_duplicate_line_cannot_hide_revision(self):
        for line in ('3 ', '03'):
            with self.subTest(line=line):
                gdp = list(gdp_rows(['Texas']))
                gdp.append(('Texas', line, 'Millions of current dollars', 2005, 999))
                self.collect(archive('SQGDP1', gdp), archive('SQINC1', income_rows(['Texas'])))
                self.assertEqual(set(self.errors), {'state_gdp_tx'})
                self.assertNotIn('state_gdp_tx', self.entries)
                self.assertIn('state_rgdp_tx', self.entries)

    @patch.object(regional, 'STATES', {'TX': 'Texas', 'OH': 'Ohio'})
    def test_duplicate_geofips_with_different_names_isolated_by_line(self):
        raw = BytesIO()
        with ZipFile(raw, 'w') as z:
            z.writestr('SQGDP1__ALL_AREAS_2005_2005.csv',
                       'GeoFIPS,GeoName,TableName,LineCode,Unit,2005:Q1\n'
                       '48000,Texas,SQGDP1,1,Millions of chained 2017 dollars,90\n'
                       '39000,Ohio,SQGDP1,1,Millions of chained 2017 dollars,95\n'
                       '48000,Texas,SQGDP1,3,Millions of current dollars,100\n'
                       '48000,Ohio,SQGDP1,3,Millions of current dollars,999\n')
        self.collect(raw.getvalue(), archive('SQINC1', income_rows(regional.STATES.values())))
        self.assertEqual(set(self.errors), {'state_gdp_tx', 'state_gdp_oh'})
        self.assertEqual({k for k in self.entries if 'gdp' in k}, {'state_rgdp_tx', 'state_rgdp_oh'})

    def test_geofips_padding_and_empty_names(self):
        raw = BytesIO()
        with ZipFile(raw, 'w') as z:
            z.writestr('SQGDP1__ALL_AREAS_2005_2005.csv',
                       'GeoFIPS,GeoName,TableName,LineCode,Unit,2005:Q1\n'
                       '01000,Alabama,SQGDP1,3,Millions of current dollars,150000\n'
                       '02000,Alaska,SQGDP1,3,Millions of current dollars,40000\n'
                       '02000,,SQGDP1,3,Millions of current dollars,999\n'
                       '04000,Arizona,SQGDP1,3,Millions of current dollars,220000\n'
                       '1000,California,SQGDP1,3,Millions of current dollars,999\n')
        _, rows = regional._read_table(raw.getvalue(), 'SQGDP1')
        self.assertEqual(set(rows), {('Alaska', '3'), ('Arizona', '3')})

    def test_territory_fips_collision_with_reordered_metadata(self):
        raw = BytesIO()
        with ZipFile(raw, 'w') as z:
            z.writestr('SQGDP1__ALL_AREAS_2005_2005.csv',
                       'LineCode,GeoName,GeoFIPS,TableName,Unit,2005:Q1\n'
                       '3,United States,00000,SQGDP1,Millions of current dollars,12800000\n'
                       '3,Puerto Rico,72000,SQGDP1,Millions of current dollars,82000\n'
                       '3,Texas,72000,SQGDP1,Millions of current dollars,82000\n'
                       '3,Ohio,39000,SQGDP1,Millions of current dollars,450000\n')
        dates, rows = regional._read_table(raw.getvalue(), 'SQGDP1')
        self.assertEqual(set(rows), {('Ohio', '3')})
        self.assertEqual(regional._points(rows['Ohio', '3'][0], dates, 'gdp', 'OH'),
                         {'2005-01-01': 450000})

    def test_no_interpolation_or_nonfinite_levels(self):
        dates = {'2005:Q1': '2005-01-01', '2005:Q2': '2005-04-01', '2005:Q3': '2005-07-01'}
        for bad in ('(NA)', '', 'nan', 'inf', '0'):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                regional._points({'2005:Q1': '1', '2005:Q2': bad, '2005:Q3': '3'},
                                 dates, 'gdp', 'TX')


if __name__ == '__main__':
    unittest.main()
