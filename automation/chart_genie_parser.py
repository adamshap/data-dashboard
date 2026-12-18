"""Verify the Chart Genie bundle generated in the public parser repository."""
from hashlib import sha256
import json
import subprocess
import sys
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
                         "Regenerate the bundle and lock from chart-genie-parser.")
    return digest


def restore_locked_parser(root):
    """Recover only byte-identical generated output in a disposable CI checkout."""
    path = root / ASSET
    try:
        return verify_parser(root)
    except (FileNotFoundError, ValueError):
        pass
    # Require an intact lock. No dependency on the network when the file is healthy.
    lock = json.loads((root / LOCK).read_bytes())
    if lock.get("schema") != 1 or not isinstance(lock.get("sha256"), str):
        raise ValueError("Invalid parser lock")
    def previous():
        return subprocess.check_output(["git", "show", "HEAD^:" + ASSET], cwd=root,
                                       stderr=subprocess.DEVNULL)

    def deployed():
        with urlopen("https://econheatmap.org/" + ASSET, timeout=12) as response:
            return response.read(16 * 1024 * 1024)

    for source in (previous, deployed):
        try:
            candidate = source()
            verify_parser(root, candidate)
        except (ValueError, OSError, subprocess.CalledProcessError):
            continue
        path.write_bytes(candidate)
        print("::warning::Recovered exact locked Chart Genie parser from " + source.__name__)
        return verify_parser(root)
    raise ValueError("No exact copy of locked Chart Genie parser available")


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
    if sys.argv[1:] == ["--restore-locked"]:
        restore_locked_parser(ROOT)
    else:
        verify_live_parser(ROOT)
