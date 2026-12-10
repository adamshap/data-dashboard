"""Release ordering, Eastern daylight time and forecast input vintages."""
from datetime import datetime, timezone
from pathlib import Path
import sys
import unittest

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from barometer import live_bls_features
from bls_price_calendar import expected_prices, parse_schedule
from recover_dashboard_updates import retry_reason


def release(name, date, reference):
    return (f'<tr><td><p>{date}</p></td><td>08:30 AM</td>'
            f'<td><strong>{name}</strong> for {reference}</td></tr>')


class BLSPriceReleaseTests(unittest.TestCase):
    def test_each_release_advances_on_its_own_embargo_in_either_order(self):
        for cpi_first in (True, False):
            with self.subTest(cpi_first=cpi_first):
                previous = parse_schedule(
                    release('Consumer Price Index', 'Friday, June 12, 2026', 'May 2026') +
                    release('Producer Price Index', 'Thursday, June 11, 2026', 'May 2026'))
                current = parse_schedule(
                    release('Consumer Price Index', 'Tuesday, July 14, 2026' if cpi_first else 'Thursday, July 16, 2026', 'June 2026') +
                    release('Producer Price Index', 'Thursday, July 16, 2026' if cpi_first else 'Tuesday, July 14, 2026', 'June 2026'))
                fetch = lambda month: previous if month.month == 6 else current
                check = lambda day, minute: expected_prices(datetime(2026, 7, day, 12, minute, tzinfo=timezone.utc), fetch)
                self.assertEqual(check(14, 29), {'cpi': '2026-05', 'ppi': '2026-05'})
                self.assertEqual(check(14, 31), {'cpi': '2026-06' if cpi_first else '2026-05',
                                                  'ppi': '2026-05' if cpi_first else '2026-06'})
                self.assertEqual(check(16, 31), {'cpi': '2026-06', 'ppi': '2026-06'})

    def test_recovery_prioritizes_missing_bls_release_and_avoids_duplicate_run(self):
        now = datetime(2026, 12, 10, 15, 0, tzinfo=timezone.utc)
        prior = {'createdAt': '2026-12-10T14:40:00+00:00', 'status': 'completed',
                 'conclusion': 'success', 'databaseId': 7}
        self.assertIn('BLS', retry_reason('update.yml', [prior], now, {}, True))
        self.assertIsNone(retry_reason('update.yml', [{**prior, 'status':'in_progress'}], now, {}, True))

    def test_live_forecast_uses_each_new_price_input_without_advancing_pce_origin(self):
        dates = pd.period_range('2021-01', '2026-12', freq='M')
        pce = str(dates[-3])
        config = {'predictors': [{'id': key, 'rate': 'year'} for key in ('cpi', 'ppi')]}
        old = list(range(len(dates)-2))
        fresh = old + [91]
        for first in ('cpi', 'ppi'):
            rows = [{'id': key, 'rates': {'year': (fresh + [None]) if key == first else old + [None, None]}}
                    for key in ('cpi', 'ppi')]
            data = {'bea_through': pce, 'series': rows}
            values, months = live_bls_features(data, config, dates)
            self.assertEqual(months, {first: '2026-11'})
            self.assertGreater(values[first][1], 10)
            other = next(row for row in rows if row['id'] != first)
            other['rates']['year'][-2] = 88
            _, months = live_bls_features(data, config, dates)
            self.assertEqual(months, {'cpi': '2026-11', 'ppi': '2026-11'})
            self.assertEqual(data['bea_through'], pce)
