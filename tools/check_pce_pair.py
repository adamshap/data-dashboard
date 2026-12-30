"""Check the public BEA snapshots before either refresh job commits them."""
import gzip
import json
import math
import sys
from pathlib import Path


HORIZONS = {"monthly": (1, 1), "annualized": (1, 12), "three": (3, 4),
            "six": (6, 2), "year": (12, 1)}


def check(data, detail, manifest):
    month = data["bea_through"]
    if not month or detail["bea_through"] != month or manifest["bea_through"] != month:
        raise ValueError(f"PCE months disagree: aggregate {month}, "
                         f"detail {detail['bea_through']}, manifest {manifest['bea_through']}")
    if not data["bea_release_date"] or data["bea_release_date"] != detail["bea_release_date"]:
        raise ValueError(f"PCE release dates disagree: {data['bea_release_date']} "
                         f"vs {detail['bea_release_date']}")
    # Releases can revise older months without changing the latest date.
    # Check every shared price series, including the four contribution baskets.
    end = data["dates"].index(month)
    dates = data["dates"][:end + 1]
    if detail["dates"] != dates or data["dates"] != sorted(set(data["dates"])):
        raise ValueError("PCE aggregate and detail calendars disagree")
    for previous, current in zip(dates, dates[1:]):
        year, number = map(int, previous.split("-"))
        if current != f"{year + number//12}-{number%12+1:02}":
            raise ValueError(f"Missing PCE month before {current}")

    required = {"DPCERG", "DPCCRG", "DGDSRG", "DSERRG"}
    price_codes = required | {row["code"] for row in data["series"]
                              if row.get("source") == "BEA" and row.get("code")}
    indexes = {}
    for row in detail["series"]:
        code = row["code"]
        if code not in price_codes:
            continue
        if any(v is not None and (type(v) not in (int, float) or not math.isfinite(v) or v <= 0)
               for v in row["levels"]):
            raise ValueError(f"{code} invalid price level")
        # BEA repeats some prices under multiple headings. The readings
        # and coverage must agree regardless of which heading appears first.
        prior = indexes.setdefault(code, row)
        if (prior["levels"] != row["levels"] or
                prior.get("through", month) != row.get("through", month)):
            raise ValueError(f"Conflicting detail for {code}")
    shared = [row for row in data["series"]
              if row.get("code") in indexes and
              (row.get("source") == "BEA" or row.get("code") in required)]
    if missing := required - {row["code"] for row in shared}:
        raise ValueError(f"Missing PCE price series: {sorted(missing)}")
    for series in shared:
        code = series["code"]
        item = indexes[code]
        levels = item["levels"]
        if (len(levels) != len(dates) or series.get("through", month) != month
                or item.get("through", month) != month):
            raise ValueError(f"{code} does not cover {month}")
        # Some indexes start later, but cannot skip months once reporting.
        started = False
        for date, level in zip(dates, levels):
            if level is not None:
                started = True
            elif started:
                raise ValueError(f"{code} {date} missing detail level")
        for key, (lag, power) in HORIZONS.items():
            if end < lag:
                continue
            rates = series["rates"].get(key)
            if not rates or len(rates) != len(data["dates"]) or rates[end] is None:
                raise ValueError(f"{code} {month} missing {key}")
            for i, date in enumerate(dates):
                target = rates[i]
                if target is None and (i < lag or levels[i] is None or levels[i-lag] is None):
                    continue
                if (i < lag or type(target) not in (int, float) or not math.isfinite(target)
                        or levels[i] is None or levels[i-lag] is None):
                    raise ValueError(f"{code} {date} missing {key} input")
                actual = 100 * ((levels[i] / levels[i-lag]) ** power - 1)
                if not math.isclose(actual, target, abs_tol=0.000001, rel_tol=0):
                    raise ValueError(f"{code} {date} {key}: detail {actual:.6f}, "
                                     f"aggregate {target:.6f}")


if __name__ == "__main__":
    try:
        with gzip.open("pce-detail-data.json.gz", "rt") as source:
            check(json.loads(Path("data.json").read_bytes()), json.load(source),
                  json.loads(Path("pce-detail-manifest.json").read_bytes()))
    except (ValueError, KeyError, OSError, EOFError, StopIteration, TypeError,
            IndexError, ArithmeticError) as exc:
        sys.exit(f"PCE refresh required: {exc}")
