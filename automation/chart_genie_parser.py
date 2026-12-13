"""Verify the Chart Genie bundle generated in the private engine repository."""
from hashlib import sha256
import json
from pathlib import Path
from time import sleep
from urllib.error import URLError
from urllib.request import Request, urlopen


ASSET = "assets/chart-command-parser.mjs"
LOCK = "automation/chart-genie-parser.lock.json"
ROOT = Path(__file__).resolve().parents[1]


def verify_parser(root, bundle=None):
    lock = json.loads((root / LOCK).read_bytes())
    if bundle is None:
        bundle = (root / ASSET).read_bytes()
    digest = sha256(bundle).hexdigest()
    if lock.get("schema") != 1 or digest != lock.get("sha256"):
        raise ValueError("Chart Genie parser differs from its build lock. "
                         "Regenerate the bundle and lock from chart-genie-engine.")
    return digest


def verify_live_parser(root):
    digest = verify_parser(root)
    site = "https://adamshap.github.io/data-dashboard/"
    # Pages can report deployment complete before every edge serves the bundle.
    # Retry only the remote check; a broken local build must fail immediately.
    for attempt, delay in enumerate((0, 5, 15, 30)):
        if delay:
            sleep(delay)
        request = Request(f"{site}{ASSET}?sha256={digest}&attempt={attempt}",
                          headers={"Cache-Control": "no-cache"})
        try:
            with urlopen(request, timeout=30) as response:
                verify_parser(root, response.read())
            break
        except (URLError, TimeoutError, ConnectionError, ValueError):
            if attempt == 3:
                raise
            print("Live parser is not ready; retrying deployment propagation.", flush=True)
    print("Live Chart Genie parser matches the checked-in build:", digest)


if __name__ == "__main__":
    verify_live_parser(ROOT)
