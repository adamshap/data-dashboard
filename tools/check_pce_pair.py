"""Check the public BEA snapshots before either refresh job commits them."""
import gzip
import json
import math
import sys
from pathlib import Path


def check(data, detail, manifest):
    month = data["bea_through"]
    if not month or detail["bea_through"] != month or manifest["bea_through"] != month:
        raise ValueError(f"PCE months disagree: aggregate {month}, "
                         f"detail {detail['bea_through']}, manifest {manifest['bea_through']}")
    if not data["bea_release_date"] or data["bea_release_date"] != detail["bea_release_date"]:
        raise ValueError(f"PCE release dates disagree: {data['bea_release_date']} "
                         f"vs {detail['bea_release_date']}")
    end = data["dates"].index(month)
    for code in ("DPCERG", "DPCCRG"):
        rates = next(s for s in data["series"] if s.get("code") == code)["rates"]["monthly"]
        levels = next(s for s in detail["series"] if s.get("code") == code)["levels"]
        for i in range(max(1, end - 11), end + 1):
            date = data["dates"][i]
            j = detail["dates"].index(date)
            if j == 0 or detail["dates"][j - 1] != data["dates"][i - 1]:
                raise ValueError(f"Missing preceding PCE month for {date}")
            actual = 100 * (levels[j] / levels[j - 1] - 1)
            if not math.isclose(actual, rates[i], abs_tol=0.000001, rel_tol=0):
                raise ValueError(f"{code} {date} monthly: detail {actual:.6f}, "
                                 f"aggregate {rates[i]:.6f}")


if __name__ == "__main__":
    try:
        with gzip.open("pce-detail-data.json.gz", "rt") as source:
            check(json.loads(Path("data.json").read_bytes()), json.load(source),
                  json.loads(Path("pce-detail-manifest.json").read_bytes()))
    except (ValueError, KeyError, OSError, EOFError, StopIteration, TypeError,
            IndexError, ArithmeticError) as exc:
        sys.exit(f"PCE refresh required: {exc}")
