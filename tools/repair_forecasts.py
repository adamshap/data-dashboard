"""Repair a lost timeline only for an otherwise identical published forecast."""
from datetime import datetime
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import subprocess
import sys
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "automation" / "tests"))
from check_forecast_disclosures import groups, validate
from monitor_release import marker

HISTORY = {"updates", "drivers", "movements", "recalculatedThrough"}
IDENTITY = {"period", "unit", "modelVersion", "value", "releases"}
RESET = ": same-target forecast tracking restarted"


def api(path):
    return subprocess.check_output(
        ["gh", "api", "repos/adamshap/data-dashboard/actions/" + path], timeout=30)


def verify_archive(raw):
    # A failed unrelated live test need not invalidate the two forecast tests.
    run, attempt, sha = marker()
    release = f"{run}-{attempt}"
    base = f"runs/{run}"
    jobs = json.loads(api(f"{base}/attempts/{attempt}/jobs?per_page=100"))["jobs"]
    for device in ("desktop", "mobile"):
        if not any(j["name"].endswith(f"release / inspect-live ({device})")
                   and any(s["name"] == "Verify Forecast updates and What moved the needle on all dashboards"
                           and s["conclusion"] == "success" for s in j["steps"]) for j in jobs):
            raise ValueError(f"No verified {device} forecast history for {release}")
    name = "forecast-history-" + release
    items = json.loads(api(f"{base}/artifacts?name={name}"))["artifacts"]
    [item] = [a for a in items if a["name"] == name and not a["expired"]]
    if not 0 < item["size_in_bytes"] <= 16_000_000:
        raise ValueError("Invalid forecast archive size")
    data = api(f"artifacts/{int(item['id'])}/zip")
    if "sha256:" + sha256(data).hexdigest() != item["digest"]:
        raise ValueError("Forecast artifact checksum mismatch")
    with ZipFile(BytesIO(data)) as archive:
        [entry] = [f for f in archive.infolist() if f.filename == "candidate-dials.json"]
        if entry.file_size != len(raw) or archive.read(entry) != raw:
            raise ValueError("Archived and public forecast histories disagree")
    if marker() != (run, attempt, sha):
        raise ValueError("Public revision changed during forecast recovery")
    return release


def recover(previous, candidate, verify):
    try:
        validate(candidate, previous, require_intervals=True)
        return candidate, []
    except ValueError as exc:
        failures = str(exc).splitlines()
        if not failures or not all(line.endswith(RESET) for line in failures):
            raise
    # Never paper over an invalid endpoint or mismatched explanation.
    validate(previous, previous, require_intervals=True)
    validate(candidate, {}, require_intervals=True)
    affected = [line[:-len(RESET)] for line in failures]
    allowed = {k for _, _, keys in groups() for k in keys}
    result = candidate.copy()
    for key in affected:
        old, new = previous[key], candidate[key]
        if (key not in allowed or not IDENTITY <= old.keys() or not old["modelVersion"]
                or not old["releases"] or "dataComparison" in old or "dataComparison" in new
                or len(old["updates"]) < 2 or len(new["updates"]) != 1
                or new.get("drivers") or new.get("movements")
                or new.get("recalculatedThrough") not in (None, old.get("recalculatedThrough"))):
            raise ValueError(f"{key}: cannot prove a simple baseline reset")
        changed = {field for field in (old.keys() | new.keys()) - HISTORY
                   if field not in old or field not in new or old[field] != new[field]}
        if changed:
            reason = ", ".join(sorted(changed & (IDENTITY | {"date", "terms", "releaseDetails"})))
            raise ValueError(f"{key}: conflicting forecast {reason or 'metadata'}")
        stamp, endpoint = new["updates"][0]
        prior_stamp, prior_endpoint = old["updates"][-1]
        if (endpoint != prior_endpoint or
                datetime.fromisoformat(stamp) < datetime.fromisoformat(prior_stamp)):
            raise ValueError(f"{key}: incompatible forecast endpoint")
        result[key] = old
    verify()
    validate(result, previous, require_intervals=True)
    return result, affected


def main(previous_path, staged_path):
    raw = previous_path.read_bytes()
    candidate = json.loads(staged_path.read_bytes())
    result, keys = recover(json.loads(raw), candidate, lambda: verify_archive(raw))
    if keys:
        # The release digest and artifact must both describe the file Pages serves.
        tmp = staged_path.with_suffix(".repair")
        tmp.write_text(json.dumps(result, allow_nan=False, separators=(",", ":")), encoding="utf8")
        tmp.replace(staged_path)
        print("Restored matching, archive-verified forecast histories for " + ", ".join(keys))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
