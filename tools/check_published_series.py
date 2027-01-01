"""Compare the deployed data catalogs with the exact files staged for Pages."""
import concurrent.futures
import hashlib
from http.client import HTTPException
import json
import os
from pathlib import Path
import re
import sys
import time
from urllib.request import urlopen

PANELS = ("", "labor-", "spending-", "financial-", "fiscal-", "education-", "demographics-",
          "pce-detail-", "cpi-detail-", "bea-quantity-", "stock-")
SUPPLEMENT = ("assets/coverage/manifest.json", "assets/sep-dots.json", "assets/implied-path.json",
              "assets/implied-path-recent.json", "assets/brent-futures.json", "assets/brent-history.json",
              "assets/state-education.json", "assets/wti-futures.json", "assets/briefing-compensation.json",
              "assets/russell-2000-year-end.json", "assets/nowcast-markets.json", "treasury-curves.json")


def fingerprint(prefix, read):
    if prefix in SUPPLEMENT:
        return hashlib.sha256(read(prefix)).hexdigest()
    manifest = read(prefix + "manifest.json")
    path = json.loads(manifest)["browser_data"]
    if not re.fullmatch(r"assets/data/[0-9a-f]+\.json", path):
        raise ValueError(f"Unexpected browser catalog path for {prefix}: {path}")
    # Includes through dates, release metadata, and immutable URLs of histories.
    return hashlib.sha256(manifest + b"\0" + read(path)).hexdigest()


def compare(key, expected, read):
    if fingerprint(key, read) != expected:
        raise ValueError(f"Stale or mixed live data for {key or 'inflation'}")


def live(path):
    with urlopen("https://econheatmap.org/" + path + "?check=" + str(time.time_ns()), timeout=18) as response:
        return response.read()


def verify(expected):
    if set(expected) != set(PANELS + SUPPLEMENT):
        raise ValueError("Incomplete staged release fingerprints")
    pending = list(expected)
    for delay in (0, 12, 35):
        time.sleep(delay)
        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
            checks = {key: pool.submit(compare, key, expected[key], live) for key in pending}
            pending = []
            for key, future in checks.items():
                try:
                    future.result()
                except (ValueError, KeyError, OSError, HTTPException) as exc:
                    print(key or "inflation", exc, flush=True)
                    pending.append(key)
        if not pending:
            print(f"All {len(PANELS)} dashboard catalogs and {len(SUPPLEMENT)} supporting files match the build.")
            return
    raise SystemExit("Live release still differs from staged files: " + str(pending))


if __name__ == "__main__":
    if sys.argv[1:] == ["--live"]:
        verify(json.loads(os.environ["EXPECTED_CATALOGS"]))
    else:
        root = Path(sys.argv[1])
        print(json.dumps({key: fingerprint(key, lambda path: (root / path).read_bytes())
                          for key in PANELS + SUPPLEMENT}, separators=(",", ":")))
