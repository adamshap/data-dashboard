"""Synthetic event ladders only. These tests never contact an exchange."""
from datetime import datetime, timedelta
from unittest import TestCase, main
from urllib.parse import parse_qs, urlparse

import kalshi_nowcasts as k

CLOSE = datetime.fromisoformat("2026-12-31T17:00:00-05:00")
END = int(CLOSE.timestamp())


def bar(mid, end=END):
    return {"end_period_ts": end, "yes_bid": {"close_dollars": f"{mid - .01:.4f}"},
            "yes_ask": {"close_dollars": f"{mid + .01:.4f}"}}


class KalshiTests(TestCase):
    def setup_ladder(self, key="cpi/now", ladder=((0.1, .7), (0.2, .3))):
        self.key = key
        series, slug, terms = k.SERIES[key]
        is_gdp = series == "KXGDP"
        self.period = "2026Q4" if is_gdp else "2026-12"
        label = "Q4 2026" if is_gdp else "December 2026"
        event = series + ("-27JAN28" if series in {"KXGDP", "KXPCEHEAD"} else "-26DEC")
        self.event = dict(series_ticker=series, event_ticker=event, markets=[])
        self.packet = {"events": [self.event], "cursor": ""}
        self.bars = dict(adjusted_end_ts=END, market_tickers=[], market_candlesticks=[])
        for price, probability in ladder:
            ticker = event + "-T" + str(price)
            self.event["markets"].append(dict(
                ticker=ticker, event_ticker=event, strike_type="greater", status="active",
                floor_strike=price, result="", rules_primary=" ".join(terms) + " for " + label,
                open_time="2026-12-01T05:00:00Z", close_time="2027-01-28T13:25:00Z"))
            self.bars["market_tickers"].insert(0, ticker)
            self.bars["market_candlesticks"].insert(0, [bar(probability)])
        self.link = f"https://kalshi.com/markets/{series.lower()}/{slug}/{event.lower()}"

    def get(self, url):
        self.assertTrue(url.startswith(k.API + "/"))
        params = parse_qs(urlparse(url).query)
        if url.endswith("candlesticks") or "/candlesticks?" in url:
            self.assertIn("/events/" + self.event["event_ticker"] + "/", url)
            self.assertEqual(params["end_ts"], [str(END)])
            self.assertEqual(params["period_interval"], ["60"])
            return self.bars
        self.assertEqual(params["series_ticker"], [self.event["series_ticker"]])
        self.assertEqual(params["status"], ["open"])
        return self.packet

    def estimate(self):
        return k.estimate(self.key, self.period, CLOSE, self.get)

    def test_seven_series_and_strict_thresholds(self):
        for key in k.SERIES:
            with self.subTest(key=key):
                if key == "employment-barometer":
                    ladder, expected = ((50_000, .66), (75_000, .42)), "51–75k"
                elif key == "activity-barometer":
                    ladder, expected = ((1.0, .66), (1.5, .42)), "1.1–1.5%"
                else:
                    ladder, expected = ((0.1, .66), (0.2, .42)), "0.2%"
                self.setup_ladder(key, ladder)
                self.assertEqual(self.estimate(), (expected, self.link))

    def test_half_probability_keeps_adjacent_outcomes(self):
        self.setup_ladder(ladder=((-0.2, .9), (-0.1, .5), (0, .1)))
        self.assertEqual(self.estimate()[0], "-0.1–0.0%")

    def test_tails_and_sparse_ladder(self):
        for mid, expected in ((.78, "≥0.2%"), (.23, "≤0.1%")):
            self.setup_ladder(ladder=((.1, mid),))
            self.assertEqual(self.estimate()[0], expected)
        self.setup_ladder()
        self.bars["market_candlesticks"][0].clear()
        self.assertIsNone(self.estimate())

    def test_quotes_at_or_before_cutoff_and_expiry(self):
        self.setup_ladder()
        seq = self.bars["market_candlesticks"][0]
        seq[:] = [bar(.6, END + 3600), bar(.2, END - 3600)]
        self.assertEqual(self.estimate()[0], "0.2%")
        seq[:] = [bar(.2, END - 4 * 3600)]
        self.assertIsNone(self.estimate())
        seq[:] = [bar(.2, END + 3600)]
        self.assertIsNone(self.estimate())

    def test_wrong_period_definition_and_inactive_market(self):
        for field, value in (("status", "closed"), ("strike_type", "greater_or_equal"),
                             ("floor_strike", 0.11), ("result", "yes"), ("event_ticker", "X"),
                             ("close_time", CLOSE.isoformat()),
                             ("open_time", (CLOSE + timedelta(seconds=1)).isoformat()),
                             ("rules_primary", "Consumer Price Index (CPI) for November 2026 one decimal place"),
                             ("rules_primary", "Consumer Price Index (CPI) December 2026 one decimal place year-over-year")):
            with self.subTest(field=field):
                self.setup_ladder()
                self.event["markets"][0][field] = value
                self.assertIsNone(self.estimate())
        self.setup_ladder("activity-barometer")
        self.period = "2027Q1"
        self.assertIsNone(self.estimate())
        self.setup_ladder("headline/now")
        self.period = "2027-01"
        self.assertIsNone(self.estimate())

    def test_truncated_or_ambiguous_inputs(self):
        self.setup_ladder()
        self.packet["cursor"] = "more"
        self.assertIsNone(self.estimate())
        self.setup_ladder()
        self.packet["events"].append(self.event)
        self.assertIsNone(self.estimate())
        self.setup_ladder()
        self.bars["adjusted_end_ts"] -= 3600
        self.assertIsNone(self.estimate())
        self.setup_ladder()
        self.bars["market_tickers"].reverse()
        self.assertIsNone(self.estimate())

    def test_crossed_wide_and_corrupt_quotes(self):
        for bid, ask in (("0.5", "0.2"), ("0.08", "0.38"), ("NaN", "0.2"),
                         ("0", "0.1"), ("0.91", "1.1")):
            self.setup_ladder()
            row = self.bars["market_candlesticks"][0][0]
            row["yes_bid"]["close_dollars"] = bid
            row["yes_ask"]["close_dollars"] = ask
            self.assertIsNone(self.estimate())


if __name__ == "__main__":
    main()
