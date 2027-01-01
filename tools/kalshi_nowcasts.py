"""Licensed display only. The caller supplies the authorized read-only transport.

Use bid/ask midpoints for P(first print > strike). A median may be identified
only up to a reporting bin. Ignore live prices when reconstructing a daily close.
"""
from calendar import month_abbr, month_name
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
import re

API = "https://external-api-read.kalshi.com/trade-api/v2"
# Each allowlisted series has a different definition and release convention.
SERIES = {
    "headline/now": ("KXPCEHEAD", "us-headline-pce-inflation",
                     ("headline pce", "month-over-month", "including food and energy")),
    "core/now": ("KXPCECORE", "us-core-pce-inflation",
                 ("month-over-month", "personal consumption expenditures", "excluding food and energy")),
    "cpi/now": ("KXCPI", "cpi", ("consumer price index (cpi)", "one decimal place")),
    "core_cpi/now": ("KXCPICORE", "cpi-core",
                     ("seasonally adjusted consumer price index", "less food and energy")),
    "activity-barometer": ("KXGDP", "kxgdp", ("real gdp", "seasonally adjusted", "annualized", "advance estimate")),
    "employment-barometer": ("KXPAYROLLS", "jobs-numbers",
                              ("increase in total non-farm payroll employment", "employment situation")),
    "unemployment-barometer": ("KXU3", "kxu3", ("seasonally adjusted unemployment rate", "u-3")),
}


def reference(series, period):
    # GDP and headline PCE use the scheduled release date in their tickers.
    # In all cases confirm the reference period independently in the contract.
    if series == "KXGDP":
        if not re.fullmatch(r"20\d\dQ[1-4]", period):
            raise ValueError("Invalid quarter")
        return f"Q{period[-1]} {period[:4]}", r"\d{2}[A-Z]{3}\d{2}"
    d = date.fromisoformat(period + "-01")
    suffix = f"{d.year % 100:02}{month_abbr[d.month].upper()}"
    return (f"{month_name[d.month]} {d.year}",
            r"\d{2}[A-Z]{3}\d{2}" if series == "KXPCEHEAD" else suffix)


def contract(event, series, terms, target, suffix, cutoff):
    ticker = event["event_ticker"]
    if event["series_ticker"] != series or not re.fullmatch(series + "-" + suffix, ticker):
        return None
    strikes = {}
    for m in event["markets"]:
        rules = " ".join((m["rules_primary"] + " " + (m.get("rules_secondary") or "")).lower().split())
        if (target.lower() not in rules or not all(term in rules for term in terms)
                or any(term in rules for term in ("year-over-year", "twelve months", "12 months"))
                or m["event_ticker"] != ticker or m["strike_type"] != "greater"
                or m["status"] != "active" or m.get("result")
                or not datetime.fromisoformat(m["open_time"]) <= cutoff < datetime.fromisoformat(m["close_time"])):
            return None
        if series == "KXCPI" and ("core cpi" in rules or "less food" in rules):
            return None
        # Store strike and reporting increment in tenths of a percentage
        # point or thousands of jobs. Check the suffix against the API field.
        value = Decimal(str(m["floor_strike"]))
        market = m["ticker"]
        if (not market.startswith(ticker + "-T") or market in strikes or not value.is_finite()
                or value != Decimal(market[len(ticker) + 2:])):
            return None
        units = value / 1000 if series == "KXPAYROLLS" else value * 10
        if units != int(units) or units in strikes.values():
            return None
        strikes[market] = int(units)
    return strikes or None


def quotes(packet, strikes, end):
    # Hourly NO/YES quotes are sparse. A missing bar never licenses use of
    # a later trade or the live bid. Allow at most three hours of carry.
    tickers = packet["market_tickers"]
    if (packet["adjusted_end_ts"] != end or len(tickers) != len(strikes)
            or set(tickers) != set(strikes)):
        return []
    result = []
    for ticker, candles in zip(tickers, packet["market_candlesticks"], strict=True):
        eligible = [c for c in candles if end - 3 * 3600 <= c["end_period_ts"] <= end]
        if not eligible:
            continue
        bar = max(eligible, key=lambda c: c["end_period_ts"])
        bid = bar["yes_bid"].get("close_dollars")
        ask = bar["yes_ask"].get("close_dollars")
        if bid is None or ask is None:
            continue
        bid, ask = Decimal(bid), Decimal(ask)
        if not 0 <= bid <= ask <= 1:
            return []
        if bid > 0 and ask < 1 and ask - bid <= Decimal("0.15"):
            result.append((strikes[ticker], bid, ask))
    return sorted(result)


def median(rows, strikes, jobs):
    lower, upper, ceiling = None, None, 1
    for strike, bid, ask in rows:
        # No decreasing survival curve can fit crossed threshold books.
        if bid > ceiling:
            return None
        ceiling = min(ceiling, ask)
        if bid + ask > 1:
            if upper is not None:
                return None
            lower = strike
        elif bid + ask < 1 and upper is None:
            upper = strike
        # A midpoint exactly at 50% leaves both adjacent outcomes possible.
    def fmt(x):
        return str(x) if jobs else f"{x / 10:.1f}"
    suffix = "k" if jobs else "%"
    if lower is None:
        return "≤" + fmt(upper) + suffix if upper == min(strikes) else None
    if upper is None:
        return "≥" + fmt(lower + 1) + suffix if lower == max(strikes) else None
    left = fmt(lower + 1)
    return (left if upper == lower + 1 else left + "–" + fmt(upper)) + suffix


def estimate(key, period, cutoff, get):
    """Return the median reporting bin and event URL or None. Transport errors propagate."""
    if key not in SERIES or cutoff.utcoffset() is None:
        return None
    series, slug, terms = SERIES[key]
    try:
        target, suffix = reference(series, period)
        packet = get(f"{API}/events?series_ticker={series}&status=open&with_nested_markets=true")
        if packet.get("cursor"):
            return None
        matches = []
        for event in packet["events"]:
            strikes = contract(event, series, terms, target, suffix, cutoff)
            if strikes:
                matches.append((event["event_ticker"], strikes))
        if len(matches) != 1:
            return None
        ticker, strikes = matches[0]
        end = int(cutoff.timestamp())
        bars = get(f"{API}/series/{series}/events/{ticker}/candlesticks"
                   f"?start_ts={end-3*3600}&end_ts={end}&period_interval=60")
        display = median(quotes(bars, strikes, end), strikes.values(), series == "KXPAYROLLS")
        if display:
            return display, f"https://kalshi.com/markets/{series.lower()}/{slug}/{ticker.lower()}"
    except (KeyError, TypeError, ValueError, InvalidOperation, AttributeError, OverflowError):
        return None
    return None
