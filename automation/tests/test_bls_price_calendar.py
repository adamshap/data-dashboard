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
from pce_nowcast import historical_example, release_signals


def release(name, date, reference):
    return (f'<tr><td><p>{date}</p></td><td>08:30 AM</td>'
            f'<td><strong>{name}</strong> for {reference}</td></tr>')


class BLSPriceReleaseTests(unittest.TestCase):
    def test_cpi_nowcast_uses_its_own_lags_and_only_pre_release_signals(self):
        history = {
            "core_cpi": {"2026-01": ("2026-02-10", 0.1), "2026-02": ("2026-03-10", 0.2),
                         "2026-03": ("2026-04-10", 0.3), "2026-04": ("2026-05-10", 0.4)},
            "ppi": {"2026-04": ("2026-05-10", 0.8)},
        }
        self.assertNotIn("cpi", release_signals("core_cpi"))
        self.assertIsNone(historical_example(history, "2026-04", 1, ("ppi",), measure="core_cpi"))
        history["ppi"]["2026-04"] = ("2026-05-09", 0.8)
        values, target, _, cutoff = historical_example(history, "2026-04", 1, ("ppi",), measure="core_cpi")
        self.assertEqual(values[0], 0.3)
        self.assertAlmostEqual(values[1], 0.2)
        self.assertEqual((values[2], target, cutoff), (0.8, 0.4, "2026-05-09"))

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

    def test_import_prices_wait_for_their_own_release(self):
        previous=parse_schedule(release('U.S. Import and Export Price Indexes','Tuesday, November 17, 2026','October 2026'))
        current=parse_schedule(release('U.S. Import and Export Price Indexes','Tuesday, December 15, 2026','November 2026'))
        for code,name in [('cpi','Consumer Price Index'),('ppi','Producer Price Index')]:
            previous.update(parse_schedule(release(name,'Tuesday, November 10, 2026','October 2026')))
            current.update(parse_schedule(release(name,'Thursday, December 10, 2026','November 2026')))
        fetch=lambda month:previous if month.month==11 else current
        self.assertEqual(expected_prices(datetime(2026,12,13,15,tzinfo=timezone.utc),fetch,True),{'cpi':'2026-11','ppi':'2026-11','imports':'2026-10'})
        self.assertEqual(expected_prices(datetime(2026,12,15,13,31,tzinfo=timezone.utc),fetch,True)['imports'],'2026-11')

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
