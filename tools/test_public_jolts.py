from datetime import date
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import public_jolts as jolts


INDUSTRIES = json.loads(Path(__file__).with_name('jolts_industries.json').read_bytes())
HIRES = 'JTS230000000000000HIL'
LAYOFFS = 'JTS300000000000000LDL'


def flat_file(prefix):
    lines = ['series_id\tyear\tperiod\tvalue\tfootnote_codes']
    for industry in INDUSTRIES:
        for suffix, value in [('L', '25'), ('R', '1.2')]:
            sid = f'JTS{industry}000000000{prefix}{suffix}'
            for month in range(2000 * 12 + 11, 2026 * 12 + 7):
                lines.append(f'{sid}   \t{month // 12}\tM{month % 12 + 1:02}\t{value}')
            # Annual average, unadjusted, geographic and size-specific variants.
            lines.extend([f'{sid} 2025 M13 900', f'JTU{sid[3:]} 2025 M12 901',
                          f'{sid[:9]}010000000{sid[-3:]} 2025 M12 902',
                          f'{sid[:9]}000000001{sid[-3:]} 2025 M12 903'])
    return '\n'.join(lines).encode()


class PublicJoltsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files = {'3.Hires': flat_file('HI'), '6.LayoffsDischarges': flat_file('LD')}

    def setUp(self):
        self.entries, self.errors = {}, {}
        self.downloads, self.batches = [], []

    def fetch(self, request, timeout=30):
        if isinstance(request, str):
            self.downloads.append(request)
            return self.files[request.split('jt.data.')[1]]
        self.assertEqual(request.full_url, 'https://api.bls.gov/publicAPI/v2/timeseries/data/')
        body = json.loads(request.data)
        self.assertEqual((body['startyear'], body['endyear']), ('2024', '2026'))
        batch = body['seriesid']
        self.batches.append(batch)
        output = []
        for sid in reversed(batch):
            values = [378, 375, 307, 358] if sid.endswith('L') else [0.7, 0.7, 0.8, 0.7]
            records = [dict(year='2026', period=f'M{month:02}', value=str(value))
                       for month, value in zip([10, 9, 8, 7], values)]
            output.append(dict(seriesID=sid, data=records))
        return json.dumps(dict(status='REQUEST_SUCCEEDED', Results=dict(series=output))).encode()

    def collect(self, today=date(2026, 12, 29), read=None):
        def add(key, name, code, source, unit, horizon, frequency, definition, aliases,
                points, url=None, group='Economic data'):
            self.assertNotIn(key, self.entries)
            self.assertEqual((key, source, frequency, group),
                             (code.lower(), 'BLS · JOLTS', 'Monthly', 'JOLTS by industry'))
            self.assertIn(url.rsplit('/', 1)[1], definition)
            self.entries[key] = dict(name=name, url=url, aliases=aliases, unit=unit,
                                     horizon=horizon, points=points)

        def run(key, fn):
            try:
                fn()
            except (OSError, ValueError) as exc:
                self.errors[key] = str(exc)

        with patch.object(jolts, 'date') as clock, patch.object(jolts, 'fetch', read or self.fetch):
            clock.today.return_value = today
            jolts.collect(add, run)

    def test_industries_rates_revisions_and_new_months(self):
        self.collect()
        self.assertEqual(self.errors, {})
        self.assertEqual(len(self.downloads), 2)
        self.assertEqual(list(map(len, self.batches)), [25, 25, 25, 25, 8])
        self.assertEqual(len({sid for batch in self.batches for sid in batch}), 108)
        self.assertEqual(len(self.entries), 108)
        for suffix in ['hil', 'ldl', 'hir', 'ldr']:
            self.assertEqual(sum(k.endswith(suffix) for k in self.entries), 27)
        for entry in self.entries.values():
            points = entry['points']
            self.assertEqual(len(points), 311)
            self.assertEqual(list(points), sorted(points))
            self.assertEqual((min(points), max(points)), ('2000-12-01', '2026-10-01'))
        hires = self.entries['jts2300hil']
        self.assertEqual(hires['url'], 'https://data.bls.gov/timeseries/' + HIRES)
        self.assertEqual((hires['name'], hires['unit']), ('Hires · Construction', 'thousands'))
        self.assertEqual(hires['points']['2025-12-01'], 25)
        self.assertEqual(list(hires['points'].values())[-4:], [358, 307, 375, 378])
        self.assertTrue(self.entries['jts3000ldl']['url'].endswith(LAYOFFS))
        self.assertIn('Manufacturing layoffs', self.entries['jts3000ldl']['aliases'])
        rate = self.entries['jts3000ldr']
        self.assertEqual((rate['unit'], rate['horizon']), ('percent', 'Percent'))
        self.assertEqual(rate['points']['2026-10-01'], 0.7)
        self.assertEqual(self.entries['jts5100hir']['name'], 'Hires rate · Information')
        self.assertEqual(self.entries['jts510099hir']['name'], 'Hires rate · Financial activities')

    def test_current_bulk_uses_alternate_host_without_api(self):
        def read(url, timeout):
            if url.startswith('https://downloadt.'):
                raise OSError('unavailable')
            return self.fetch(url, timeout)

        self.collect(date(2026, 9, 10), read)
        self.assertEqual(self.errors, {})
        self.assertEqual(len(self.entries), 108)
        self.assertTrue(all(u.startswith('https://download.bls.gov/') for u in self.downloads))
        self.assertEqual(self.batches, [])

    def test_bulk_isolates_missing_and_duplicate_cells_and_keeps_zero(self):
        def read(url, timeout):
            raw = self.fetch(url, timeout)
            if not url.endswith('3.Hires'):
                return raw
            cell = (HIRES + '   \t2025\tM12\t').encode()
            rate = cell.replace(b'HIL', b'HIR')
            duplicate = cell.replace(b'230000', b'300000') + b'25'
            return (raw.replace(cell + b'25', cell + b'   \t1')
                    .replace(rate + b'1.2', rate + b'0.0') + b'\n' + duplicate)

        self.collect(date(2026, 9, 10), read)
        self.assertEqual(set(self.errors), {'jts2300hil', 'jts3000hil'})
        self.assertEqual(len(self.entries), 106)
        self.assertEqual(self.entries['jts2300hir']['points']['2025-12-01'], 0)

    def test_duplicate_bulk_month_cannot_trigger_release_probe(self):
        def read(request, timeout=30):
            raw = self.fetch(request, timeout)
            if isinstance(request, str) and request.endswith('3.Hires'):
                raw += f'\n{HIRES} 2026 M08 25\n{HIRES} 2026 M08 26'.encode()
            return raw

        self.collect(date(2026, 9, 10), read)
        self.assertEqual(self.batches, [])
        self.assertEqual(set(self.errors), {'jts2300hil'})
        self.assertEqual(len(self.entries), 107)

    def test_suppressed_api_gap_cannot_advance_release(self):
        def read(request, timeout=30):
            raw = self.fetch(request, timeout)
            if isinstance(request, str):
                return raw
            response = json.loads(raw)
            for row in response['Results']['series']:
                if row['seriesID'] == HIRES:
                    row['data'][0]['value'] = '-'
                    row['data'].insert(0, dict(year='2026', period='M11', value='25'))
            return json.dumps(response).encode()

        self.collect(read=read)
        self.assertEqual(set(self.errors), {'jts2300hil'})
        self.assertEqual(len(self.entries), 107)
        self.assertEqual(max(self.entries['jts3000ldl']['points']), '2026-10-01')

    def test_future_month_does_not_set_release_for_other_industries(self):
        def read(request, timeout=30):
            raw = self.fetch(request, timeout)
            if isinstance(request, str):
                if request.endswith('6.LayoffsDischarges'):
                    raw += f'\n{LAYOFFS} 2026 M12 999'.encode()
                return raw
            response = json.loads(raw)
            for row in response['Results']['series']:
                if row['seriesID'] == HIRES:
                    row['data'].insert(0, dict(year='2026', period='M12', value='999'))
            return json.dumps(response).encode()

        self.collect(date(2026, 11, 30), read)
        self.assertEqual(set(self.errors), {'jts2300hil', 'jts3000ldl'})
        self.assertEqual(len(self.entries), 106)
        self.assertTrue(all(max(entry['points']) == '2026-10-01'
                            for entry in self.entries.values()))

    def test_failed_api_batch_does_not_publish_frozen_data(self):
        def read(request, timeout=30):
            if not isinstance(request, str) and HIRES in json.loads(request.data)['seriesid']:
                return b'{"status":"REQUEST_FAILED"}'
            return self.fetch(request, timeout)

        self.collect(read=read)
        self.assertEqual(set(self.errors), {'jolts_recent_1'})
        self.assertNotIn('jts2300hil', self.entries)
        self.assertEqual(len(self.entries), 83)
        self.assertEqual(max(self.entries['jts3000ldl']['points']), '2026-10-01')

    def test_duplicate_missing_or_disconnected_months_are_rejected(self):
        start = ('2000-12-01', '10')
        january = ('2001-01-01', '11')
        for rows in ([january], [start, start, january], [start], [start, ('2001-01-01', 'nan')]):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                jolts._publish(None, 'JTS2300HIL', 'Construction', HIRES, rows,
                               {'2001-02-01': 12}, '2001-02')

    def test_january_benchmark_updates_prior_five_years(self):
        with patch('chart_catalog.bls_recent', side_effect=[
                {HIRES: {'2027-01-01': 345}}, {HIRES: {'2022-01-01': 320}}]) as api:
            points = jolts.jolts_updates([HIRES], 2027, {HIRES: '2026-12-01'}, self.fetch)
        self.assertEqual([call.args[1] for call in api.call_args_list], [2027, 2024])
        self.assertEqual(points[HIRES], {'2027-01-01': 345, '2022-01-01': 320})


if __name__ == '__main__':
    unittest.main()
