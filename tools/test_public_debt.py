from datetime import date
from io import BytesIO
from pathlib import Path
import sys
import unittest
from unittest.mock import call, patch

import openpyxl

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chart_catalog
import public_debt as debt


HOST = 'https://www.newyorkfed.org'
REPORT = HOST + '/xls/HHD_C_Report_2004Q2.xlsx?v=2&lang=en'
ARCHIVE = HOST + '/history/pre2003_data.xlsx'
INDEX = b"""
<a href='/xls/hhd_c_report_2003q4.xlsx'>Older data</a>
<a href="/xls/HHD_C_Report_2004Q2.xlsx?v=2&amp;lang=en">Data Underlying Report</a>
<a href="https://example.org/hhd_c_report_2099q4.xlsx">Unrelated</a>
<a href="/xls/hhd_c_report_2004q1.xlsx">Previous quarter</a>
<a href="/history/pre2003_data.xlsx">Historical Data (Pre-2003)</a>
"""


def book_bytes(book):
    stream = BytesIO()
    book.save(stream)
    return stream.getvalue()


def report():
    # Rearrange sheets and columns independently of their order in the real file.
    book = openpyxl.Workbook()
    book.active.title = 'Contents'

    def table(name, title, columns, values, unit='Percent', start=2003):
        sheet = book.create_sheet(name)
        sheet.append([title])
        sheet.append([unit])
        sheet.append(['Return to Table of Contents'])
        sheet.append([None, *columns])
        for year in range(start, 2005):
            for q in range(1, 5 if year < 2004 else 3):
                row = list(values)
                if name in ('early', 'serious') and year == 2003:
                    row[columns.index('STUDENT LOAN')] = None
                sheet.append([f'{year % 100:02}:Q{q}', *row])

    table('balances', 'Total Debt Balance and Its Composition',
          ['Student Loan', 'Credit Card', 'Mortgage', 'HE Revolving', 'Auto Loan', 'Other', 'Total'],
          [.25, .6843, 5, .5, .65, .4, 7.4843], 'Trillions of $')
    table('stock', 'Percent of Balance 90+ Days Delinquent by Loan Type ',
          ['MORTGAGE', 'HELOC', 'AUTO', 'CC', 'STUDENT LOAN', 'OTHER', 'ALL'],
          [1, 2, 3, 4, 5, 6, 2.45])
    table('status', 'Total Balance by Delinquency Status', ['Current', 'Total'], [95.25, 100])
    table('early', 'New Delinquent* Balances by Loan Type',
          ['CC', 'AUTO', 'MORTGAGE', 'HELOC', 'STUDENT LOAN', 'OTHER', 'Total'],
          [9, 8, 7, 6, 5, 4, 6.25])
    table('serious', 'New Seriously Delinquent* Balances by Loan Type',
          ['AUTO', 'CC', 'MORTGAGE', 'HELOC', 'STUDENT LOAN', 'OTHER', 'ALL'],
          [3, 7, 1.5, 0, 4, 2.1, 3.25])
    for i, label in enumerate(('', ' for Auto Loans', ' for Credit Cards', ' for Mortgages',
                               ' for Student Loans')):
        table(f'age{i}', f'Transition into Serious Delinquency (90+){label} by Age',
              ['18-29', 'all'], [99, i + .5], start=2000)
    return book


def historical():
    book = openpyxl.Workbook()
    dates = [date(year, month, 1) for year in range(1999, 2003) for month in (3, 6, 9, 12)]
    labels = [f'{d.year % 100:02}:Q{d.month // 3}' for d in dates]
    balance = book.active
    balance.append(['Total Debt Balance and Its Composition'])
    balance.append(['Trillions'])
    balance.append([None, None, None, *labels])
    for i, label in enumerate(('Mortgage', 'HE Revolving', 'Auto Loan', 'Credit Card', 'Other', 'Total')):
        balance.append([label, None, None, *([.1 * (i + 1)] * 16)])
    stock = book.create_sheet()
    stock.append(['Percent of Balance 90+ Days Delinquent by Loan Type'])
    stock.append(['Percent'])
    stock.append([])
    stock.append([None, *dates])
    for i, label in enumerate(('MORTAGE', 'HELOC', 'AUTO', 'CC', 'OTHER', 'ALL')):
        stock.append([label, *([i + .15] * 16)])
    status = book.create_sheet()
    status.append(['Total Balance by Delinquency Status'])
    status.append(['Percent'])
    status.append([None, *labels])
    status.append(['current', *([95.5] * 16)])
    flow = book.create_sheet()
    flow.append(['New Seriously Delinquent* Balances by Loan Type'])
    flow.append(['Billions of $'])
    flow.append([None, *labels])
    flow.append(['AUTO', *([55] * 16)])
    return book_bytes(book)


class DebtTests(unittest.TestCase):
    def collect(self, workbook, archive=None):
        entries, errors = {}, {}

        def add(key, name, code, source, unit, horizon, frequency, definition, aliases,
                points, url=None, group='Economic data'):
            self.assertNotIn(key, entries)
            entries[key] = dict(name=name, code=code, source=source, unit=unit, horizon=horizon,
                                frequency=frequency, definition=definition, aliases=aliases,
                                points=points, url=url, group=group)

        def run(key, fn):
            try:
                fn()  # chart_catalog.run does not return its callback's result.
            except (ValueError, OSError, KeyError) as exc:
                errors[key] = str(exc)

        with patch.object(debt, 'fetch', side_effect=[
                INDEX, INDEX, book_bytes(workbook), historical() if archive is None else archive]) as fetch:
            debt.collect(add, run)
        self.assertEqual(fetch.call_args_list, [call(debt.BANK), call(debt.FRAME), call(REPORT), call(ARCHIVE)])
        return entries, errors

    def test_full_catalog_and_quarter_convention(self):
        entries, errors = self.collect(report())
        self.assertEqual(errors, {})
        keys = {f'hhdebt_{loan}{suffix}'
                for loan in ('auto', 'credit_card', 'student_loan', 'heloc', 'mortgage', 'other', 'total')
                for suffix in ('', '_delinquency', '_transition_30', '_transition_90')}
        self.assertEqual(set(entries), keys | {'hhdebt_total_delinquency_30'})
        for key, item in entries.items():
            self.assertEqual(item['source'], 'New York Fed Consumer Credit Panel / Equifax')
            self.assertEqual(item['url'], debt.BANK)
            self.assertIn('Quarterly Report on Household Debt and Credit', item['definition'])
            self.assertEqual(item['frequency'], 'Quarterly')
            self.assertTrue(item['aliases'])
            self.assertEqual(max(item['points']), '2004-04-01')
            self.assertEqual(chart_catalog.observation_month(max(item['points']), item['frequency']),
                             chart_catalog.idx('2004-06'))
            expected = ('percent', 'Percent') if '_transition_' in key or '_delinquency' in key else (
                'usd_billions', 'Billions of dollars')
            self.assertEqual((item['unit'], item['horizon']), expected)
        self.assertIn('credit card debt', entries['hhdebt_credit_card']['aliases'])
        self.assertNotIn('mortgage delinquency rate', entries['hhdebt_mortgage_delinquency']['aliases'])

    def test_archive_units_and_distinct_flows(self):
        entries, errors = self.collect(report())
        self.assertFalse(errors)
        points = {key[7:]: item['points'] for key, item in entries.items()}
        self.assertEqual(points['credit_card']['1999-01-01'], 400)
        self.assertEqual(points['credit_card']['2003-01-01'], 684.3)
        self.assertEqual(points['mortgage_delinquency']['1999-01-01'], .15)
        self.assertEqual(points['auto_delinquency']['2002-10-01'], 2.15)
        self.assertEqual(points['auto_delinquency']['2003-01-01'], 3)
        self.assertEqual(points['total_delinquency_30']['1999-01-01'], 4.5)
        self.assertEqual(points['total_delinquency_30']['2003-01-01'], 4.75)
        self.assertEqual(points['total_delinquency']['2003-01-01'], 2.45)
        self.assertEqual(points['credit_card_transition_90']['2000-01-01'], 2.5)
        self.assertEqual(points['credit_card_transition_90']['2003-01-01'], 7)
        self.assertEqual(points['credit_card_transition_30']['2003-01-01'], 9)
        self.assertEqual(points['heloc_transition_90']['2003-01-01'], 0)
        self.assertEqual(min(points['auto_transition_90']), '2000-01-01')
        self.assertEqual(min(points['other_transition_90']), '2003-01-01')
        self.assertEqual(min(points['auto_transition_30']), '2003-01-01')
        self.assertEqual(min(points['student_loan']), '2003-01-01')
        for days in (30, 90):
            self.assertEqual(min(points[f'student_loan_transition_{days}']), '2004-01-01')

    def test_excel_percentage_and_plain_percentage_points(self):
        book = report()
        book['status']['B6'] = .9525
        book['status']['B6'].number_format = '0.00%'
        book['stock']['B6'] = .15
        entries, errors = self.collect(book)
        self.assertFalse(errors)
        self.assertAlmostEqual(entries['hhdebt_total_delinquency_30']['points']['2003-04-01'], 4.75)
        self.assertEqual(entries['hhdebt_mortgage_delinquency']['points']['2003-04-01'], .15)

    def test_multisection_and_literal_percent_formats(self):
        expected, errors = self.collect(report())
        self.assertFalse(errors)
        book = report()
        book['stock']['B6'] = .01
        book['stock']['B6'].number_format = '0.0%;[Red](0.0%)'
        book['stock']['C6'].number_format = r'0.00\%'
        book['stock']['D6'].number_format = '0.00;[Red](0.0%)'
        entries, errors = self.collect(book)
        self.assertFalse(errors)
        self.assertEqual(entries, expected)

    def test_bad_cells_are_isolated_and_history_is_never_truncated(self):
        book = report()
        book['stock']['D6'] = 101
        book['balances']['C10'] = None
        book['serious']['C7'] = None
        entries, errors = self.collect(book)
        self.assertEqual(set(errors), {'hhdebt_auto_delinquency', 'hhdebt_credit_card',
                                       'hhdebt_credit_card_transition_90'})
        self.assertEqual(len(entries), 26)

    def test_wrong_units_and_duplicate_dates_fail_closed(self):
        book = report()
        book['early']['A2'] = 'Billions of $'
        book['status']['A6'] = '03:Q1'
        entries, errors = self.collect(book)
        self.assertEqual(len(errors), 8)
        self.assertIn('hhdebt_total_delinquency_30', errors)
        self.assertIn('hhdebt_total_transition_30', errors)
        self.assertIn('hhdebt_total_transition_90', entries)

    def test_dated_note_before_current_header_is_not_an_observation(self):
        book = report()
        book["status"]["A3"] = date(2004, 4, 30)
        entries, errors = self.collect(book)
        self.assertFalse(errors)
        self.assertIn("hhdebt_total_delinquency_30", entries)

    def test_duplicate_headers_beyond_six_rows_fail_closed(self):
        book = report()
        sheet = book['status']
        sheet.insert_rows(4, 4)
        sheet['C3'] = 'Current'
        sheet['C8'] = ' CURRENT '
        archive = openpyxl.load_workbook(BytesIO(historical()))
        archive.active.insert_cols(4, 4)
        archive.active['G4'] = 'Mortage'
        entries, errors = self.collect(book, book_bytes(archive))
        self.assertEqual(set(errors), {'hhdebt_total_delinquency_30', 'hhdebt_mortgage'})
        self.assertEqual(len(entries), 27)

    def test_archive_revision_date_and_quarter_header(self):
        archive = openpyxl.load_workbook(BytesIO(historical()))
        sheet = archive.active
        sheet.insert_rows(3)
        sheet['A3'], sheet['B3'] = 'Revised', date(2025, 1, 8)
        sheet['G5'], sheet['H5'] = .12, .13
        entries, errors = self.collect(report(), book_bytes(archive))
        self.assertFalse(errors)
        points = entries['hhdebt_mortgage']['points']
        self.assertEqual(points['1999-10-01'], 120)
        self.assertEqual(points['2000-01-01'], 130)

        sheet.append([cell.value for cell in sheet[4]])
        entries, errors = self.collect(report(), book_bytes(archive))
        self.assertIn('hhdebt_mortgage', errors)

        sheet.delete_rows(sheet.max_row)
        sheet.delete_rows(3, 2)
        entries, errors = self.collect(report(), book_bytes(archive))
        self.assertIn('hhdebt_mortgage', errors)
        self.assertIn('hhdebt_mortgage_delinquency', entries)

    def test_archive_failure_preserves_independent_updates(self):
        entries, errors = self.collect(report(), OSError('offline'))
        self.assertIn('hhdebt_archive', errors)
        self.assertNotIn('hhdebt_auto', entries)
        self.assertIn('hhdebt_auto_transition_90', entries)
        self.assertIn('hhdebt_student_loan', entries)

    def test_report_iframe_can_supply_new_quarter(self):
        links = (b'<a href="/data/HHD_C_Report_2031Q4">Data</a>'
                 b'<a href="/history/pre2003_data.xlsx">Archive</a>')
        for page in (b'no link', OSError('offline'), INDEX + b'<a href="/pdf/hhdc_2031q4.pdf">Report</a>'):
            with self.subTest(page=page), patch.object(debt, 'fetch', side_effect=[page, links]) as fetch:
                self.assertEqual(debt._workbooks(), ('2031-10-01', HOST + '/data/HHD_C_Report_2031Q4', ARCHIVE))
                self.assertEqual(fetch.call_args_list, [call(debt.BANK), call(debt.FRAME)])

    def test_complete_bank_index_can_lag_the_iframe(self):
        newer = b'<a href="/data/HHD_C_Report_2004Q3">Data</a>'
        with patch.object(debt, 'fetch', side_effect=[INDEX, newer]):
            self.assertEqual(debt._workbooks(), ('2004-07-01', HOST + '/data/HHD_C_Report_2004Q3', ARCHIVE))
        with patch.object(debt, 'fetch', side_effect=[INDEX, b'<a href="/hhdc_2004q3.pdf">Report</a>']):
            with self.assertRaises(ValueError):
                debt._workbooks()
        with patch.object(debt, 'fetch', side_effect=[INDEX, OSError('offline')]):
            self.assertEqual(debt._workbooks(), ('2004-04-01', REPORT, ARCHIVE))

    def test_four_digit_year_is_not_a_two_digit_year(self):
        with patch.object(debt, 'fetch', side_effect=[INDEX, b'<a href="/hhdc_0031q3.pdf">Invalid</a>']):
            self.assertEqual(debt._workbooks(), ('2004-04-01', REPORT, ARCHIVE))
        book = report()
        book['status']['A10'] = '0004Q2'
        entries, errors = self.collect(book)
        self.assertEqual(set(errors), {'hhdebt_total_delinquency_30'})
        self.assertNotIn('hhdebt_total_delinquency_30', entries)

    def test_newer_observation_is_not_silently_truncated(self):
        book = report()
        book['status'].append(['04:Q3', 88, 100])
        book['balances']['C5'] = .61  # Same-vintage revision to a past quarter.
        entries, errors = self.collect(book)
        self.assertEqual(set(errors), {'hhdebt_total_delinquency_30'})
        self.assertEqual(entries['hhdebt_credit_card']['points']['2003-01-01'], 610)

    def test_older_workbook_does_not_count_as_a_successful_refresh(self):
        index = INDEX + b'<a href="/pdf/hhdc_2004q3.pdf">New report</a>'
        with patch.object(debt, 'fetch', side_effect=[index, INDEX]), self.assertRaises(ValueError):
            debt._workbooks()
        book = report()
        book['stock'].delete_rows(10)  # All seven columns end one quarter too early.
        entries, errors = self.collect(book)
        self.assertEqual(len(errors), 7)
        self.assertNotIn('hhdebt_auto_delinquency', entries)
        self.assertIn('hhdebt_auto_transition_90', entries)


if __name__ == '__main__':
    unittest.main()
