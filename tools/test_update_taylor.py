"""Exercise release changes and independent fallback without a network connection."""
from datetime import date
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import update_taylor as data


def forecasts(day, rate=3.4):
    release = date.fromisoformat(day)
    projection = dict(u=4.2, core=2.5, headline=2.3, dot=3.5)
    count = 4 if release.month >= 9 else 3
    return dict(date=day, longU=4.2, longRate=rate, target=2,
                years={str(release.year + i): dict(projection) for i in range(count)})


@patch.object(data, 'TODAY', date(2027, 3, 19))
class RefreshTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.file = Path(folder.name) / 'data.json'
        self.old = forecasts('2026-12-09')
        self.new = forecasts('2027-03-17', rate=3.1)
        self.new['years']['2027'].update(core=2.2, dot=4.2)
        self.saved = dict(sep=self.old, lw=dict(date='2026-07-01', value=1.5), priorYears={})
        self.file.write_text(json.dumps(self.saved))

    def test_new_release_and_outage(self):
        def unavailable(get):
            raise TimeoutError('Site unavailable')
        sources = dict(sep=lambda get: self.new, lw=unavailable)
        self.assertEqual(data.refresh(self.file, sources), ['lw'])
        result = json.loads(self.file.read_bytes())
        self.assertEqual(result['priorYears'], {'2026': self.old['years']['2026']})
        self.assertEqual(result['lw'], self.saved['lw'])
        self.assertEqual(result['sep'], self.new)
        self.assertFalse(self.file.with_suffix('.tmp').exists())

    def test_older_future_and_bad_releases_preserve_last_good(self):
        original = self.file.read_bytes()
        for bad in [forecasts('2026-09-16'), forecasts('2027-06-16'),
                    dict(self.new, longRate=float('nan')), dict(self.new, years={})]:
            with self.subTest(day=bad['date']):
                self.assertEqual(data.refresh(self.file, dict(sep=lambda get: bad)), ['sep'])
                self.assertEqual(self.file.read_bytes(), original)

    def test_sep_revision_preserves_final_year(self):
        revision = forecasts('2026-12-09')
        del revision['years']['2029']
        original = self.file.read_bytes()
        self.assertEqual(data.refresh(self.file, dict(sep=lambda get: revision)), ['sep'])
        self.assertEqual(self.file.read_bytes(), original)

    def test_revision_is_idempotent(self):
        revision = forecasts('2026-12-09', rate=3.3)
        sources = dict(sep=lambda get: revision)
        self.assertFalse(data.refresh(self.file, sources))
        self.assertEqual(json.loads(self.file.read_bytes())['sep'], revision)
        with patch.object(data.os, 'replace', side_effect=AssertionError('Unchanged file written')):
            self.assertFalse(data.refresh(self.file, sources))

    def test_missing_initial_release(self):
        with self.assertRaises(ValueError):
            data.refresh(self.file, dict(lm=lambda get: None))

    def test_midpoint_ignores_future_and_missing_rows(self):
        rows = (b'observation_date,DFEDTARL,DFEDTARU\n'
                b'2027-03-16,4,4.25\n2027-03-17,.,.\n2027-03-18,4.25,4.5\n'
                b'2027-03-19,4.25,4.5\n2027-03-20,3,3.25\n')
        self.assertEqual(data.policy(lambda url: rows), dict(date='2027-03-18',
                         changes={'2027-03-16': 4.125, '2027-03-18': 4.375}))

    def test_dsge_revisions_and_rolling_horizon(self):
        def path(first, start, count, rate):
            return dict(date=first, quarters={
                f'{2026+i//4}-Q{i%4+1}': rate for i in range(start, start+count)})
        def update(record):
            return data.refresh(self.file, dict(dsge=lambda get: record))

        self.assertFalse(update(path('2026-10-01', 3, 10, 1.2)))
        original = self.file.read_bytes()
        for bad in [path('2027-01-01', 4, 8, 1.3), path('2027-01-01', 3, 10, 1.3)]:
            with self.subTest(bad=bad):
                self.assertEqual(update(bad), ['dsge'])
                self.assertEqual(self.file.read_bytes(), original)
        for good in [path('2026-10-01', 3, 10, 1.4), path('2027-01-01', 4, 9, 1.5)]:
            self.assertFalse(update(good))
            self.assertEqual(json.loads(self.file.read_bytes())['dsge'], good)

    def test_conflicting_or_malformed_fred_rows(self):
        rows = b'observation_date,UNRATE\n2027-01-01,4.3\n'
        for bad in [b'2027-01-01,4.4', b'2027-01-02,4.4', b'2027-02-01,4,3',
                    b'2027-02-01,4_3', b'2027-02-01,NaN']:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                data.macro(lambda url: rows + bad)
        self.assertEqual(data.macro(lambda url: rows + b'2027-01-01,4.30')['months'], {'2027-01': 4.3})

    def test_effr_duplicate_and_boolean(self):
        rows = [dict(type='EFFR', effectiveDate=(data.TODAY-data.timedelta(days=i)).isoformat(),
                     percentRate=4.25) for i in range(70)]
        def read(extra):
            return data.effective(lambda url: json.dumps(dict(refRates=rows + [extra])))
        self.assertEqual(len(read(rows[0])['observations']), 70)
        for bad in [dict(rows[0], percentRate=4.5), dict(rows[-1], effectiveDate='2026-12-01', percentRate=True)]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                read(bad)

    def test_monthly_revisions(self):
        rows = b'observation_date,UNRATE\n2027-01-01,4.3\n2027-02-01,4.2\n2027-03-01,.\n'
        self.assertEqual(data.macro(lambda url: rows)['months'], {'2027-01': 4.3, '2027-02': 4.2})
        prices = b'observation_date,PCEPI,PCEPILFE\n2027-01-01,129.6,130.8\n2027-02-01,130.1,.\n'
        self.assertEqual(data.prices(lambda url: prices)['months'], {'2027-01': [129.6, 130.8]})


if __name__ == '__main__':
    unittest.main()
