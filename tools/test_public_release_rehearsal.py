"""Replay the public PCE workflow gates offline. All snapshots are synthetic."""
from contextlib import chdir, redirect_stdout
import gzip
from io import BytesIO, StringIO
import json
import os
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit


TOOLS = Path(__file__).resolve().parent
DATES = [f"{2025 + i // 12}-{i % 12 + 1:02d}" for i in range(25)]
DEC, JAN = DATES[-2:]
ISMI, SD = "ismi-webapp", "supply-demand-webapp"
VERSION = "a" * 64
DATA = Path("data.json")
DETAIL = Path("pce-detail-data.json.gz")
MANIFEST = Path("pce-detail-manifest.json")
OUTPUT = Path("actions-output")


def snapshot(month, *, benchmark=False):
    dates = DATES[:DATES.index(month) + 1]
    meta = dict(dates=dates, bea_through=month,
                bea_release_date={DEC: "2027-01-29", JAN: "2027-02-26"}[month])
    data, detail = dict(meta, series=[]), dict(meta, series=[])
    for key, code in zip(("headline", "core", "goods", "services"),
                         ("DPCERG", "DPCCRG", "DGDSRG", "DSERRG")):
        levels = [100.0] * len(dates)
        if benchmark and code == "DGDSRG":
            levels[dates.index("2025-12")] = 100.25
        detail["series"].append(dict(code=code, levels=levels))
        rates = {}
        for field, lag, power in (("monthly", 1, 1), ("annualized", 1, 12),
                                  ("three", 3, 4), ("six", 6, 2), ("year", 12, 1)):
            rates[field] = [None] * lag + [
                100 * ((b / a) ** power - 1) for a, b in zip(levels, levels[lag:])]
        data["series"].append(dict(id=key, code=code, source="BEA", through=month, rates=rates))
    for key in ("ismi", "ismi_core_pce"):
        data["series"].append(dict(id=key, through=month, rates={"reported": [0] * len(dates)}))
    for scope in ("headline", "core"):
        for kind in ("supply", "demand", "ambiguous"):
            data["series"].append(dict(id=f"{kind}_{scope}_pce", through=month,
                                       rates={k: [0] * len(dates) for k in ("monthly", "year")}))
    return data, detail


def stage(data, detail):
    DATA.write_text(json.dumps(data))
    DETAIL.write_bytes(gzip.compress(json.dumps(detail).encode()))
    MANIFEST.write_text(json.dumps({"bea_through": detail["bea_through"]}))


class PublicReleaseRehearsal(unittest.TestCase):
    def setUp(self):
        self.enterContext(chdir(self.enterContext(TemporaryDirectory())))
        self.enterContext(patch("socket.socket.connect", side_effect=AssertionError("network")))
        self.responses = {}
        self.requests = []

    def read_fixture(self, url, timeout):
        path = urlsplit(url).path
        self.requests.append(path)
        if path not in self.responses:
            self.fail(f"Unexpected download: {path}")
        payload = self.responses[path]
        if isinstance(payload, Exception):
            raise payload
        return BytesIO(payload.encode())

    def poll(self, *, refresh=False, revisions=False):
        """Run the same entry points as update.yml, including the Actions output file."""
        files = (DATA, DETAIL, MANIFEST)
        before = [f.read_bytes() for f in files]
        self.requests.clear()
        OUTPUT.write_text("")
        env = {"GITHUB_OUTPUT": str(OUTPUT), "CHECK_REVISIONS": str(revisions).lower()}
        with patch.dict(os.environ, env), patch("urllib.request.urlopen", self.read_fixture), \
                redirect_stdout(StringIO()) as log:
            runpy.run_path(str(TOOLS / "pce_companions.py"), run_name="__main__")
            runpy.run_path(str(TOOLS / "check_pce_pair.py"), run_name="__main__")
        self.assertEqual(OUTPUT.read_text(), "refresh=true\n" if refresh else "", log.getvalue())
        self.assertEqual([f.read_bytes() for f in files], before)
        return log.getvalue()

    def test_year_boundary_outage_simultaneous_publications_and_partial_recovery(self):
        dec, old_detail = snapshot(DEC)
        stage(dec, old_detail)
        self.poll()
        jan, detail = snapshot(JAN)
        rows = {r["id"]: r for r in jan["series"]}
        rows["ismi_core_pce"]["through"] = DEC
        rows["ismi_core_pce"]["rates"]["reported"][-1] = None
        # Even with a January label, one missing supply/demand reading needs a retry.
        rows["demand_core_pce"]["rates"]["year"][-1] = None
        stage(jan, old_detail)
        with self.assertRaisesRegex(SystemExit, "PCE months disagree"):
            runpy.run_path(str(TOOLS / "check_pce_pair.py"), run_name="__main__")

        stage(jan, detail)
        for repo in (ISMI, SD):
            self.responses[f"/{repo}/data-manifest.json"] = TimeoutError()
        self.assertEqual(self.poll().count("unavailable"), 2)
        for repo in (ISMI, SD):
            self.responses[f"/{repo}/data-manifest.json"] = json.dumps({"version": VERSION})
            self.responses[f"/{repo}/data/{VERSION}/data-update.json"] = json.dumps({"data_through": JAN})
        self.poll(refresh=True)
        self.assertCountEqual(self.requests, self.responses.keys())

        rows["ismi_core_pce"].update(through=JAN, rates={"reported": [0] * len(DATES)})
        stage(jan, detail)
        self.poll(refresh=True)
        self.assertEqual(self.requests, [p for p in self.responses if p.startswith(f"/{SD}/")])
        rows["demand_core_pce"]["rates"]["year"][-1] = 0
        stage(jan, detail)
        self.responses.clear()
        self.poll()
        self.poll()
        self.assertFalse(self.requests)

    def test_benchmark_revision_with_unchanged_release_date_and_companion_outage(self):
        jan, detail = snapshot(JAN)
        stage(jan, detail)
        self.poll()
        revised, new_detail = snapshot(JAN, benchmark=True)
        stage(jan, new_detail)
        with self.assertRaisesRegex(SystemExit, "DGDSRG 2025-12 monthly"):
            self.poll()
        stage(revised, new_detail)
        self.poll()

        # The monthly fast path must stay cheap. The daily revision pass sees the
        # older ISMI correction even while the other CSV is unreachable.
        self.responses[f"/{ISMI}/ism_data.csv"] = (
            "date,ismi_headline_ar1_k3,ismi_core_ar1_k3\n2025-12,0,-0.5\n2027-01,0,0\n")
        self.responses[f"/{SD}/supply_demand_ambiguous.csv"] = TimeoutError()
        self.assertIn("unavailable", self.poll(revisions=True, refresh=True))
        core = next(row for row in revised["series"] if row["id"] == "ismi_core_pce")
        core["rates"]["reported"][DATES.index("2025-12")] = -0.5
        stage(revised, new_detail)
        columns = [f"{c}_{s}_{r}" for c in ("sup", "dem", "amb")
                   for s in ("core", "hdln") for r in ("mom", "yoy")]
        self.responses[f"/{SD}/supply_demand_ambiguous.csv"] = (
            "date," + ",".join(columns) + "\n2027m1" + ",0" * len(columns) + "\n")
        self.assertNotIn("unavailable", self.poll(revisions=True))
        self.assertCountEqual(self.requests, self.responses.keys())
        self.poll()
        self.assertFalse(self.requests)


if __name__ == "__main__":
    unittest.main()
