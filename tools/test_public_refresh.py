"""Offline regressions for staged refreshes and the independent freshness monitor."""
from contextlib import redirect_stdout
from datetime import date, timedelta
from io import StringIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chart_catalog as cc
import update_public_groups as groups


class RefreshTests(unittest.TestCase):
    def test_jolts_peers_checked_after_both_stages(self):
        rows = {
            'openings': dict(source='BLS · JOLTS', frequency='Monthly', through='2026-11'),
            'hires': dict(source='BLS · JOLTS', frequency='Monthly', through='2026-10',
                          refresh_group='jolts'),
        }
        today = date(2027, 1, 10)
        self.assertFalse(cc.coverage_issues(rows, None, today, include_groups=False))
        with (patch.object(groups, '_catalog', return_value=rows),
              patch.object(cc, 'check_histories') as histories,
              patch.object(cc, 'publication_months', return_value=('', '')),
              patch.object(groups, 'date') as clock, redirect_stdout(StringIO())):
            clock.today.return_value = today
            with self.assertRaises(SystemExit) as stale:
                groups.check()
            self.assertEqual(stale.exception.code, 3)
            rows['hires']['through'] = '2026-11'
            groups.check()
            self.assertEqual(histories.call_count, 2)
            rows['hires']['through'] = '2026-12'
            with self.assertRaises(SystemExit):
                groups.check()
            histories.side_effect = ValueError('Wrong history version')
            with self.assertRaisesRegex(ValueError, 'Wrong history version'):
                groups.check()

    def test_payroll_release_does_not_advance_partially(self):
        rows = {k: dict(through='2026-11', frequency='Monthly', refresh_group='jobs')
                for k in ('state_payroll_tx', 'state_payroll_dc')}
        tx = dict(points={'2026-12-01': 10})
        for new in ({'state_payroll_tx': tx},
                    {'state_payroll_tx': tx, 'state_payroll_dc': dict(points={})},
                    {'state_payroll_tx': tx, 'state_payroll_dc': dict(points={'2026-11-01': 20})}):
            with (self.subTest(keys=list(new)), patch.object(groups, '_catalog', return_value=rows),
                  patch.object(groups, 'refresh', return_value=(new, [])),
                  patch.object(cc, 'series_writer') as writer, patch.object(cc, 'write_manifest'),
                  patch.object(groups, '_verify', return_value=[]), redirect_stdout(StringIO())):
                with self.assertRaises(SystemExit):
                    groups.update(('jobs',))
                writer.return_value.assert_not_called()
        rows['state_payroll_tx']['through'] = '2026-12'
        issues = cc.coverage_issues(rows, None, date(2027, 1, 25))
        self.assertEqual(issues, ['state_payroll_dc through 2026-11, expected 2026-12'])

    def test_truncated_payroll_retains_entire_release(self):
        with TemporaryDirectory() as tmp, patch.object(cc, 'OUT', Path(tmp)):
            catalog, rows = {}, {}
            add = cc.series_writer(catalog, None, {})
            for key in ('state_payroll_dc', 'state_payroll_tx'):
                row = dict(key=key, name=key, code=key, source='BLS', unit='jobs',
                           horizon='Jobs', frequency='Monthly', definition='', aliases=[],
                           points={'2026-10-01': 10, '2026-11-01': 11})
                add(**row)
                catalog[key]['refresh_group'] = 'jobs'
                rows[key] = row
                row['points']['2026-12-01'] = 12
            del rows['state_payroll_tx']['points']['2026-10-01']
            before = {key: (cc.OUT / (key+'.json')).read_bytes() for key in rows}
            with (patch.object(groups, '_catalog', return_value=catalog),
                  patch.object(groups, 'refresh', return_value=(rows, [])),
                  patch.object(cc, 'write_manifest'), patch.object(groups, '_verify', return_value=[]),
                  redirect_stdout(StringIO()), self.assertRaises(SystemExit)):
                groups.update(('jobs',))
            for key in rows:
                self.assertEqual(catalog[key]['through'], '2026-11')
                self.assertEqual((cc.OUT / (key+'.json')).read_bytes(), before[key])

    def test_openings_and_quits_include_annual_revisions(self):
        ids = ['JTS100000000000000' + kind for kind in ('JOL', 'QUL')]
        requests = []

        def read(request):
            query = json.loads(request.data)
            requests.append((query['startyear'], query['endyear']))
            year = '2027' if query['endyear'] == '2027' else '2022'
            return cc.encode(dict(status='REQUEST_SUCCEEDED', Results=dict(series=[
                dict(seriesID=sid, data=[dict(year=year, period='M01', value='4')])
                for sid in query['seriesid']])))

        result = cc.jolts_updates(ids, 2027, dict.fromkeys(ids, '2026-07-01'), read)
        self.assertEqual(requests, [('2025', '2027'), ('2022', '2024')])
        for sid in ids:
            self.assertEqual(result[sid], {'2022-01-01': 4, '2027-01-01': 4})

    def test_weekly_deadlines_and_mississippi_exception(self):
        def check(key, last, today):
            return cc.weekly_issue(key, {'stock_closes': [[last, 1]]}, today, last[:7])

        for key, days in [('bank_deposits', 15), ('eia_crude_stocks', 15),
                          ('claims_initial_tx', 15), ('claims_continued_tx', 21)]:
            start = date(2026, 12, 5)
            self.assertFalse(check(key, start.isoformat(), start + timedelta(days=days)))
            self.assertTrue(check(key, start.isoformat(), start + timedelta(days=days+1)))
        for key, last in [('claims_initial_ms', '2026-12-12'), ('claims_continued_ms', '2026-12-05')]:
            self.assertFalse(check(key, last, date(2026, 12, 31)))
            self.assertTrue(check(key, last, date(2027, 1, 1)))

    def test_claims_friday_cannot_mask_stale_saturday(self):
        for key in ('claims_initial_tx', 'claims_continued_tx'):
            for points in ([], [['2026-12-05', 10], ['2026-12-25', 11]]):
                self.assertTrue(cc.weekly_issue(key, {'stock_closes': points},
                                                date(2026, 12, 28), '2026-12'))

    def test_monitor_uses_weekly_history_even_in_current_month(self):
        # Only the coverage monitor is under test. Other release providers need
        # authenticated build inputs that are absent from public checkouts.
        providers = ('release_clock', 'release_inputs', 'release_calendar', 'source_releases',
                     'bls_price_calendar', 'bls_labor_calendar', 'check_pce_pair',
                     'check_published_series', 'pce_companions')
        with (patch.dict(sys.modules, {name: Mock() for name in providers}),
              patch.object(sys, 'path', sys.path.copy())):
            import check_series_freshness as monitor

        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            file = root/'assets/coverage/bank_deposits.json'
            file.parent.mkdir(parents=True)
            row = dict(id='bank_deposits', through='2026-12', frequency='Weekly',
                       source='fixture', rates={'reported': []})
            data = dict(series=[row], dates=['2026-12'])
            for points, stale in [([['2026-12-02', 10]], True),
                                  ([['2026-12-16', 10]], False), ([], True)]:
                payload = dict(id=row['id'], rates=dict(reported=dict(start=0, values=[10])),
                               stock_closes=points)
                file.write_bytes(cc.encode(payload))
                issues = monitor.coverage_issues(root, data, '', date(2026, 12, 23), {})
                self.assertEqual(bool(issues), stale, issues)


if __name__ == '__main__':
    unittest.main()
