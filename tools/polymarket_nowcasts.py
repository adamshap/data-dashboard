"""As-of medians for the public Polymarket release contracts. No model inputs."""
from calendar import month_name
from datetime import datetime, timedelta
from decimal import Decimal
import json
import re
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

SEARCH = "https://gamma-api.polymarket.com/public-search?"
HISTORY = "https://data-api.polymarket.com/v2/prices-history?"
EASTERN = ZoneInfo("America/New_York")
GDP, JOBS, RATE = "activity-barometer", "employment-barometer", "unemployment-barometer"
TITLES = {
    "headline/now": "PCE MoM - {month} {year}",
    "core/now": "Core PCE MoM - {month} {year}",
    "cpi/now": "{month} Inflation US - Monthly",
    "core_cpi/now": "Core CPI MoM - {month} {year}",
    JOBS: "How many jobs added in {month}?",
    RATE: "{month} Unemployment Rate",
}


def target(key, period):
    if key == GDP:
        if not re.fullmatch(r"\d{4}Q[1-4]", period):
            raise ValueError("Invalid GDP period")
        year, quarter = map(int, period.split("Q"))
        label = f"Q{quarter} {year}"
        title, month = f"US GDP growth in {label}?", quarter * 3
    else:
        if not re.fullmatch(r"\d{4}-(0[1-9]|1[012])", period):
            raise ValueError("Invalid monthly period")
        year, month = map(int, period.split("-"))
        label = f"{month_name[month]} {year}"
        title = TITLES[key].format(month=month_name[month], year=year)
    after = datetime(year + month // 12, month % 12 + 1, 1, tzinfo=EASTERN)
    return title, label.lower(), after


def matches(key, label, description):
    rules = " ".join(description.lower().split())
    if key == GDP:
        rules = re.sub(r"(q[1-4]) of (\d{4})", r"\1 \2", rules)
    if label not in rules:
        return False
    if key == GDP:
        return ("advance estimate" in rules and "seasonally adjusted" in rules
                and "annualized" in rules and "bea.gov" in rules)
    if key == JOBS:
        return "nonfarm payroll" in rules and "employment situation" in rules and "bls" in rules
    if "seasonally adjusted" not in rules or "not seasonally adjusted" in rules:
        return False
    if key == RATE:
        return "unemployment rate" in rules and "u-3" in rules and "bureau of labor statistics" in rules
    # Headline PCE rules end with a disclaimer explicitly excluding core.
    definition = rules.partition("the resolution source")[0]
    is_core = "excluding food and energy" in definition or "less food and energy" in definition
    if is_core != key.startswith("core") or not re.search(r"\b(?:one|1)-month\b", rules):
        return False
    if "cpi" in key:
        return "consumer price index for all urban consumers" in rules and "bls" in rules
    return "personal consumption expenditures" in rules and "bureau of economic analysis" in rules


def instant(s):
    dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        raise ValueError("Missing zone")
    return dt


def eligible(row, cutoff, after):
    end = instant(row["endDate"])
    return (row["active"] is True and row["closed"] is False and not row.get("archived")
            and after <= end <= after + timedelta(days=75) and end > cutoff
            and (not row.get("startDate") or instant(row["startDate"]) <= cutoff))


def bucket(key, raw):
    """Represent each bucket as [lo, hi), in tenths or thousands."""
    s = raw.strip().replace("−", "-").lower()
    jobs = key == JOBS
    unit = "k" if jobs else "%"
    # Payroll brackets can include a bare zero. All other values require units.
    atom = r"(?:-?\d+k|0)" if jobs else r"-?\d+\.\d%"
    def value(v):
        return int(v.removesuffix("k")) if jobs else int(v[:-1].replace(".", ""))
    def show(n):
        return str(n) if jobs else f"{n / 10:.1f}"
    if key in (JOBS, GDP):
        interval = re.fullmatch(f"({atom}) to ({atom})", s)
        if interval:
            lo, hi = map(value, interval.groups())
            if lo >= hi:
                raise ValueError("Reversed interval")
            return lo, hi, f"{show(lo)}–{show(hi)}{unit}"
    match = re.fullmatch(f"([<≤≥]?)({atom})([+]?)", s)
    if not match:
        raise ValueError("Unknown outcome")
    sign, raw_value, plus = match.groups()
    n = value(raw_value)
    if plus and sign:
        raise ValueError("Conflicting bounds")
    if sign == "≥" or plus:
        return n, None, f"≥{show(n)}{unit}"
    if sign in ("≤", "<"):
        return None, n + int(sign == "≤"), f"{sign}{show(n)}{unit}"
    if key in (JOBS, GDP):
        raise ValueError("Expected a bracket")
    return n, n + 1, show(n) + unit


def yes_token(market):
    def array(k):
        raw = market[k]
        return json.loads(raw) if isinstance(raw, str) else raw
    sides, tokens = array("outcomes"), array("clobTokenIds")
    if sorted(sides) != ["No", "Yes"] or len(tokens) != 2 or tokens[0] == tokens[1]:
        raise ValueError("Invalid binary outcome")
    token = tokens[sides.index("Yes")]
    if not re.fullmatch(r"[0-9]{1,78}", token):
        raise ValueError("Invalid token")
    return token


def estimate(key, period, cutoff, get):
    """Only quote one complete, mutually exclusive market for this exact release."""
    try:
        title, label, after = target(key, period)
        if cutoff.tzinfo is None:
            return None
        query = urlencode({"q": title, "limit_per_type": 25})
        events = get(SEARCH + query)["events"]
        candidates = [e for e in events if e["title"] == title and eligible(e, cutoff, after)]
        if len(candidates) != 1:
            return None
        event, = candidates
        if (event.get("negRisk") is not True or not re.fullmatch("[a-z0-9-]+", event["slug"])
                or not 3 <= len(event["markets"]) <= 40):
            return None
        bins = []
        for m in event["markets"]:
            if (not eligible(m, cutoff, after) or m.get("acceptingOrders") is not True or
                    not matches(key, label, m["description"])):
                return None
            bins.append((*bucket(key, m["groupItemTitle"]), yes_token(m)))
        bins.sort(key=lambda b: (b[0] is not None, b[0]))
        if (bins[0][0] is not None or bins[-1][1] is not None or
                len({b[3] for b in bins}) != len(bins) or
                any(a[1] is None or a[1] != b[0] for a, b in zip(bins, bins[1:]))):
            return None
        # The Data API as_of parameter is inclusive. A late runner must never use
        # current prices for a past cutoff, even when the order book is still open.
        epoch = int(cutoff.timestamp())
        prices = []
        for _, _, _, token in bins:
            row, = get(HISTORY + urlencode({"token_id": token, "as_of": epoch}))["data"]
            if (type(row["timestamp"]) is not int or not 0 <= epoch - row["timestamp"] <= 3600
                    or type(row["price"]) not in (int, float) or not 0 <= row["price"] <= 1):
                return None
            prices.append(Decimal(str(row["price"])))
        total = sum(prices)
        if not Decimal("0.90") <= total <= Decimal("1.10"):
            return None
        cumulative = Decimal(0)
        for (_, _, display, _), price in zip(bins, prices):
            cumulative += price
            if cumulative * 2 >= total:
                return display, "https://polymarket.com/event/" + event["slug"]
    except (ArithmeticError, AttributeError, IndexError, KeyError, TypeError, ValueError):
        return None
