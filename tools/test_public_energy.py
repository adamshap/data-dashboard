"""Offline tests for EIA's weekly history workbooks."""
from datetime import date
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import xlrd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import public_energy as energy


def _sheet(codes, units, *rows, datemode=0):
    """Model the xlrd data sheet, including Excel dates and EIA's two header rows."""
    epoch = date(1904, 1, 1) if datemode else date(1899, 12, 30)
    labels = {'WCESTUS1': 'Crude Oil Stocks Excluding SPR', 'WCSSTUS1': 'Crude Oil Stocks in SPR',
              'WGTSTUS1': 'Total Motor Gasoline Stocks', 'WDISTUS1': 'Distillate Fuel Oil Stocks',
              'W_EPC0_SAX_YCUOK_MBBL': 'Cushing, OK Crude Oil Stocks'}
    cells = [['Back to Contents'], ['Sourcekey', *codes],
             ['Date', *[f"Weekly U.S. {labels.get(code, 'Series')}  ({unit})"
                        for code, unit in zip(codes, units)]]]
    for day, *values in rows:
        cells.append([(date.fromisoformat(day) - epoch).days, *values])

    def cell_type(row, col):
        if isinstance(cells[row][col], str):
            return xlrd.XL_CELL_TEXT
        return xlrd.XL_CELL_DATE if col == 0 else xlrd.XL_CELL_NUMBER

    return SimpleNamespace(book=SimpleNamespace(datemode=datemode), nrows=len(cells),
                           cell_value=lambda r, c: cells[r][c], cell_type=cell_type,
                           row_values=cells.__getitem__)


def _book(*sheets):
    return SimpleNamespace(sheets=lambda: [SimpleNamespace(nrows=0), *sheets])


def _collect(us, cushing, keys):
    entries, errors = {}, {}

    def add(key, name, code, source, unit, horizon, frequency, definition, aliases, points,
            url=None, group='Economic data'):
        entries[key] = dict(code=code, source=source, unit=unit, horizon=horizon, frequency=frequency,
                            aliases=aliases, points=points, url=url)

    def run(key, fn):
        try:
            fn()
        except Exception as exc:
            errors[key] = exc

    selected = [s for s in energy._US if s.key in keys]
    with (
        patch.object(energy, '_US', selected),
        patch.object(energy, 'fetch', return_value=b'XLS') as fetch,
        patch.object(xlrd, 'open_workbook', side_effect=[us, cushing]),
    ):
        energy.collect(add, run)
    return entries, errors, [call.args[0].full_url for call in fetch.call_args_list]


_STOCK = 'Thousand Barrels'
_FLOW = 'Thousand Barrels per Day'


class WeeklyPetroleumTests(unittest.TestCase):
    def setUp(self):
        self.cushing = _book(_sheet(['W_EPC0_SAX_YCUOK_MBBL'], [_STOCK],
                                    ('2004-04-09', 11677), datemode=1))

    def test_exact_keys_units_and_fridays_from_two_downloads(self):
        # Different column order, a discontinued lease-inclusive series, and a late starter.
        stocks = _sheet(['WCRSTUS1', 'WGTSTUS1', 'WCSSTUS1', 'W_EPC0_SAX_NUS_MBBL',
                         'WDISTUS1', 'WCESTUS1'], [_STOCK] * 6,
                        ('1982-08-20', 609219, '', 270455, 999999, 149415, 338764),
                        ('1990-01-05', 904076, 210982, 579854, 999999, 109207, 324222))
        production = _sheet(['WCRFPUS2'], [_FLOW], ('1983-01-07', 8634))
        utilization = _sheet(['WPULEUS3'], ['Percent'], ('1990-11-02', 84), ('1998-08-28', 100.5))
        expected = {
            'eia_crude_stocks': ('WCESTUS1', '1982-08-20', 338764),
            'eia_spr_stocks': ('WCSSTUS1', '1982-08-20', 270455),
            'eia_gasoline_stocks': ('WGTSTUS1', '1990-01-05', 210982),
            'eia_distillate_stocks': ('WDISTUS1', '1982-08-20', 149415),
            'eia_crude_production': ('WCRFPUS2', '1983-01-07', 8634),
            'eia_refinery_utilization': ('WPULEUS3', '1990-11-02', 84),
            'eia_cushing_stocks': ('W_EPC0_SAX_YCUOK_MBBL', '2004-04-09', 11677),
        }
        entries, errors, urls = _collect(_book(stocks, utilization, production), self.cushing, expected)
        self.assertEqual(errors, {})
        self.assertEqual(entries.keys(), expected.keys())
        self.assertEqual(urls, ['https://www.eia.gov/dnav/pet/xls/PET_SUM_SNDW_DCUS_NUS_W.xls',
                                'https://www.eia.gov/dnav/pet/hist_xls/W_EPC0_SAX_YCUOK_MBBLw.xls'])
        for key, (code, first, value) in expected.items():
            item = entries[key]
            self.assertEqual(item['code'], code)
            self.assertEqual(item['frequency'], 'Weekly')
            self.assertIn('EIA', item['source'])
            self.assertIn(f'&s={code}&f=W', item['url'])
            self.assertEqual(min(item['points']), first)
            self.assertEqual(item['points'][first], value)
        self.assertEqual(entries['eia_crude_stocks']['unit'], 'thousand_barrels')
        self.assertEqual(entries['eia_crude_production']['horizon'], 'Thousand barrels per day')
        self.assertEqual(entries['eia_refinery_utilization']['unit'], 'percent')
        self.assertEqual(entries['eia_refinery_utilization']['points']['1998-08-28'], 100.5)
        self.assertIn('gasoline inventories', entries['eia_gasoline_stocks']['aliases'])

    def test_refresh_includes_revisions_earlier_history_and_new_weeks(self):
        key = 'eia_crude_exports'
        for rows in [[('1991-02-08', 138)], [('1991-02-01', 130), ('1991-02-08', 139), ('1991-02-15', 140)]]:
            entries, errors, _ = _collect(_book(_sheet(['WCREXUS2'], [_FLOW], *rows)), self.cushing, [key])
            self.assertFalse(errors)
            self.assertEqual(entries[key]['points'], dict(rows))

    def test_net_imports_keep_zero_and_negative_values_without_filling_gaps(self):
        sheet = _sheet(['WTTNTUS2'], [_FLOW], ('1991-02-08', 5653), ('1991-02-15', ''),
                       ('1991-02-22', 0), ('1991-03-01', 'W'), ('1991-03-15', -125),
                       ('1991-03-22', -0.001), ('1991-03-29', ' W '), ('1991-04-05', '  '),
                       ('1991-04-12', 0.001))
        key = 'eia_petroleum_net_imports'
        entries, errors, _ = _collect(_book(sheet), self.cushing, [key])
        self.assertFalse(errors)
        self.assertEqual(entries[key]['unit'], 'thousand_barrels_per_day')
        self.assertEqual(entries[key]['points'], {
            '1991-02-08': 5653, '1991-02-22': 0, '1991-03-15': -125,
            '1991-03-22': -0.001, '1991-04-12': 0.001,
        })

    def test_reserve_and_commercial_stocks_are_not_interchangeable(self):
        sheet = _sheet(['WCESTUS1', 'WCSSTUS1'], [_STOCK, _STOCK],
                       ('1982-08-20', 338764, 270455))
        row = sheet.row_values(2)
        row[1], row[2] = row[2], row[1]
        keys = {'eia_crude_stocks', 'eia_spr_stocks'}
        _, errors, _ = _collect(_book(sheet), self.cushing, keys)
        self.assertEqual(set(errors), keys)
        self.assertTrue(all('heading' in str(error) for error in errors.values()))

    def test_shifted_same_unit_heading_does_not_publish_wrong_inventory(self):
        sheet = _sheet(['WCESTUS1', 'WCSSTUS1'], [_STOCK] * 2, ('1982-08-20', 149415, 0))
        sheet.row_values(2)[1] = 'Weekly U.S. Ending Stocks of Distillate Fuel Oil (Thousand Barrels)'
        entries, errors, _ = _collect(_book(sheet), self.cushing, ['eia_crude_stocks', 'eia_spr_stocks'])
        self.assertNotIn('eia_crude_stocks', entries)
        self.assertIn('heading', str(errors['eia_crude_stocks']))
        self.assertEqual(entries['eia_spr_stocks']['points'], {'1982-08-20': 0})

    def test_weekly_workbook_short_total_gasoline_heading(self):
        key = 'eia_gasoline_stocks'
        sheet = _sheet(['WGTSTUS1'], [_STOCK], ('1990-01-05', 210982))
        for product in ('Total Gasoline', 'Finished Gasoline', 'Total Gasoline Blending Components'):
            sheet.row_values(2)[1] = f'Weekly U.S. Ending Stocks of {product}  (Thousand Barrels)'
            entries, errors, _ = _collect(_book(sheet), self.cushing, [key])
            if product == 'Total Gasoline':
                self.assertEqual(entries[key]['points'], {'1990-01-05': 210982})
            else:
                self.assertIn('heading', str(errors[key]))
                self.assertNotIn(key, entries)

    def test_finished_gasoline_cannot_replace_total_gasoline(self):
        key = 'eia_gasoline_stocks'
        sheet = _sheet(['WGTSTUS1'], [_STOCK], ('1990-01-05', 210982),
                       ('2020-12-25', ''), ('2021-01-08', 245476))
        for product in ('Finished Motor Gasoline', 'Total Motor Gasoline'):
            sheet.row_values(2)[1] = f'Weekly U.S. Ending Stocks of {product} (Thousand Barrels)'
            entries, errors, _ = _collect(_book(sheet), self.cushing, [key])
            if product == 'Finished Motor Gasoline':
                self.assertNotIn(key, entries)
                self.assertIn('heading', str(errors[key]))
            else:
                self.assertEqual(entries[key]['points'], {'1990-01-05': 210982, '2021-01-08': 245476})

    def test_duplicate_week_with_one_missing_product_measurement(self):
        key = 'eia_product_exports'
        for values in [('', 0), (0, '')]:
            with self.subTest(values=values):
                sheet = _sheet(['WRPEXUS2'], [_FLOW], *(('1991-02-08', v) for v in values))
                entries, errors, _ = _collect(_book(sheet), self.cushing, [key])
                self.assertNotIn(key, entries)
                self.assertIn('duplicate', str(errors[key]))

    def test_bad_columns_do_not_block_other_series(self):
        sheet = _sheet(['WCESTUS1', 'WCSSTUS1', 'WDISTUS1', 'WDISTUS1'], [_FLOW] + [_STOCK] * 3,
                       ('1982-08-20', 338764, 270455, 149415, 149415))
        keys = ['eia_crude_stocks', 'eia_spr_stocks', 'eia_gasoline_stocks', 'eia_distillate_stocks']
        entries, errors, _ = _collect(_book(sheet), self.cushing, keys)
        self.assertEqual(set(entries), {'eia_spr_stocks', 'eia_cushing_stocks'})
        self.assertIn('heading', str(errors['eia_crude_stocks']))
        self.assertIn('found 0', str(errors['eia_gasoline_stocks']))
        self.assertIn('found 2', str(errors['eia_distillate_stocks']))

    def test_rejects_invalid_weeks_numbers_and_truncated_history(self):
        key = 'eia_crude_production'
        for rows in [(('1983-01-07', 1), ('1983-01-07', 2)), (('1983-01-06', 1),),
                     (('1983-01-07', float('nan')),), (('1983-01-07', 'bad'),), (('1983-01-14', 2),)]:
            with self.subTest(rows=rows):
                sheet = _sheet(['WCRFPUS2'], [_FLOW], *rows)
                entries, errors, _ = _collect(_book(sheet), self.cushing, [key])
                self.assertIsInstance(errors[key], ValueError)
                self.assertNotIn(key, entries)

    def test_failed_national_workbook_does_not_block_cushing_or_retry_by_series(self):
        entries, errors, urls = _collect(xlrd.XLRDError('bad file'), self.cushing,
                                         ['eia_crude_stocks', 'eia_crude_production'])
        self.assertEqual(len(urls), 2)
        self.assertEqual(list(errors), ['eia_weekly_supply'])
        self.assertEqual(list(entries), ['eia_cushing_stocks'])


if __name__ == '__main__':
    unittest.main()
