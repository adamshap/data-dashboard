"""Check a proposed private release in isolation before updating the public pin."""
import base64
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]


def live_history():
    for delay in (0, 2, 6):
        time.sleep(delay)
        try:
            url = "https://econheatmap.org/assets/dial-details.json?preflight=" + str(time.time_ns())
            with urlopen(url, timeout=20) as response:
                payload = response.read()
            if json.loads(payload):
                return payload
        except (OSError, ValueError):
            pass
    raise RuntimeError("Could not verify live forecast history. The release pin was left unchanged.")


def preview(folder, inputs):
    # Use the maintainer's current public data (including pending model outputs).
    # Only the proposed source revision and authenticated state supply private files.
    paths = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT).decode().split("\0")
    for name in filter(None, paths):
        rel = Path(name)
        if rel.parts[0] in (".github", "tools"):
            continue
        source = (ROOT / rel).resolve(strict=True)
        if not source.is_relative_to(ROOT) or not source.is_file():
            raise ValueError("Unexpected tracked path")
        dest = folder / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, dest)
    for name, encoded in inputs.items():
        dest = (folder / name).resolve()
        if not dest.is_relative_to(folder / "automation"):
            raise ValueError("Invalid forecast input")
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open("xb") as handle:
            handle.write(base64.b64decode(encoded, validate=True))

    def run(*args):
        subprocess.run([sys.executable, "-B", "-X", "utf8", *args], cwd=folder, check=True)

    run("-m", "unittest", "discover", "-s", "automation/tests", "-p", "test_dial_details.py")
    run("automation/package_site.py", "--output", "_site")
    previous = folder / "previous-dials.json"
    previous.write_bytes(live_history())
    candidate = folder / "_site/assets/dial-details.json"
    original = candidate.read_bytes()
    for prior in (previous, folder / "verified-dials.json"):
        candidate.write_bytes(original)
        run("automation/dial_details.py", str(candidate), str(prior))
        run("automation/tests/check_forecast_disclosures.py", "--previous", str(prior), "--candidate", str(candidate))
        if prior == previous:
            (folder / "verified-dials.json").write_bytes(candidate.read_bytes())
        elif json.loads(candidate.read_bytes()) != json.loads(prior.read_bytes()):
            raise RuntimeError("Repeated publication changed a forecast or its history without new inputs.")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="forecast-release-") as tmp:
        preview(Path(tmp).resolve(), json.load(sys.stdin.buffer))
