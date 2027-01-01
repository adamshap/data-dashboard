"""Offline coverage for the two clocks and public comparison snapshot."""
from datetime import datetime, timedelta
import json
import unittest
from unittest.mock import Mock, patch

import nowcast_markets as m
from test_public_cleveland_nowcasts import panel

KEY = "headline/now"
TARGET = {KEY: "2026-12"}
MONDAY = datetime(2027, 1, 4, 10, 15, tzinfo=m.EAST)
CLOSE = m.close(MONDAY)
KALSHI = ("0.1%", "https://kalshi.com/markets/kx/test")


def chart(_url):
    return json.dumps([panel()]).encode()


class ComparisonTests(unittest.TestCase):
    def test_daily_new_york_close_including_weekends_and_dst(self):
        for utc, expected in [
            ("2027-01-03T21:59:59Z", "2027-01-02T17:00:00-05:00"),
            ("2027-01-03T22:00:00Z", "2027-01-03T17:00:00-05:00"),
            ("2027-03-14T20:59:00Z", "2027-03-13T17:00:00-05:00"),
            ("2027-03-14T21:00:00Z", "2027-03-14T17:00:00-04:00"),
            ("2027-11-07T21:59:00Z", "2027-11-06T17:00:00-04:00"),
            ("2027-11-07T22:00:00Z", "2027-11-07T17:00:00-05:00"),
        ]:
            self.assertEqual(m.close(datetime.fromisoformat(utc)).isoformat(), expected)

    def test_morning_fed_changes_without_repricing_previous_close(self):
        market = Mock(return_value=KALSHI)
        previous, _ = m.collect(TARGET, CLOSE, {}, {"kalshi": market}, download=chart)
        self.assertEqual(previous["rows"][KEY]["cleveland"]["date"], "2026-12-31")
        latest, errors = m.collect(TARGET, CLOSE, previous, {"kalshi": market},
                                   download=chart, fed_asof=MONDAY)
        self.assertFalse(errors)
        market.assert_called_once_with(KEY, TARGET[KEY], CLOSE, m.get)
        self.assertEqual(latest["asOf"], "2027-01-03T17:00:00-05:00")
        self.assertEqual(latest["rows"][KEY]["cleveland"]["date"], "2027-01-04")
        self.assertEqual(latest["rows"][KEY]["cleveland"]["value"], "0.41%")
        self.assertEqual(latest["rows"][KEY]["kalshi"], previous["rows"][KEY]["kalshi"])

    @patch("builtins.print")
    def test_missing_source_retried_independently(self, _log):
        market = Mock(return_value=KALSHI)
        other = Mock(side_effect=[OSError(), ("0.2%", "https://polymarket.com/event/test")])
        sources = {"kalshi": market, "polymarket": other}
        previous, errors = m.collect(TARGET, CLOSE, {}, sources, download=chart)
        self.assertEqual(errors, [(KEY, "polymarket")])
        latest, errors = m.collect(TARGET, CLOSE, previous, sources, download=chart)
        self.assertFalse(errors)
        self.assertEqual(market.call_count, 1)
        self.assertEqual(set(latest["rows"][KEY]), {"period", "kalshi", "polymarket", "cleveland"})

    @patch("builtins.print")
    def test_outage_does_not_redate_old_prices_or_cross_reference_months(self, _log):
        prior, _ = m.collect(TARGET, CLOSE, {}, {"kalshi": Mock(return_value=KALSHI)}, download=chart)
        missing, offline = {"kalshi": Mock(return_value=None)}, Mock(side_effect=OSError())
        current, _ = m.collect(TARGET, CLOSE + timedelta(days=1), prior, missing, download=offline)
        self.assertNotIn("kalshi", current["rows"][KEY])
        self.assertEqual(current["rows"][KEY]["cleveland"]["date"], "2026-12-31")
        for targets, cutoff in [({KEY: "2027-01"}, CLOSE), (TARGET, CLOSE + timedelta(days=8))]:
            current, _ = m.collect(targets, cutoff, prior, missing, download=offline)
            self.assertFalse(current["rows"])

    def test_new_actual_clears_fed_estimate(self):
        prior, _ = m.collect(TARGET, CLOSE, {}, {}, download=chart)
        data = panel()
        data["dataset"][3]["data"][1]["value"] = "0.2"
        current, _ = m.collect(TARGET, CLOSE, prior, {}, fed_asof=MONDAY,
                               download=lambda _: json.dumps([data]).encode())
        self.assertFalse(current["rows"])

    def test_wrong_unit_or_link_is_omitted(self):
        for value, url in [("1k", KALSHI[1]), ("0.1%", "https://kalshi.com.evil.test/markets/x"),
                           ("1%", KALSHI[1]+"?redirect=any"), ("NaN%", KALSHI[1])]:
            self.assertFalse(m.valid("kalshi", KEY, value, url))

    def test_racing_release_is_rejected(self):
        dials = json.dumps({KEY: {"value": 0.2, "period": "2026-12"}}).encode()
        first, second = b"1-1 " + b"a"*40, b"2-1 " + b"b"*40
        with patch.object(m, "read", side_effect=[first, dials, second]), self.assertRaises(ValueError):
            m.periods()
        with patch.object(m, "read", side_effect=[first, dials, first]):
            self.assertEqual(m.periods(), TARGET)


if __name__ == "__main__":
    unittest.main()
