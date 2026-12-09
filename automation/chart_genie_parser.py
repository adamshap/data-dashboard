"""Verify the Chart Genie bundle generated in the private engine repository."""
from hashlib import sha256
import json
from pathlib import Path
from urllib.request import urlopen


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
    with urlopen(f"{site}{ASSET}?sha256={digest}", timeout=30) as response:
        verify_parser(root, response.read())
    print("Live Chart Genie parser matches the checked-in build:", digest)


if __name__ == "__main__":
    verify_live_parser(ROOT)
