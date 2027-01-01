"""Refresh behavior in a disposable Git repository. No private data required."""
import json
import math
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest

import stable_forecasts as stable


class Stabilization(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.git("init", "-q")
        self.base = {"version": "v1", "value": 1.234, "as_of": "2026-11",
                     "input_vintages": {"x": "2026-10"}, "source_sha256": "original",
                     "history": [{"value": 2.5, "date": "2026-11"}],
                     "importance": {"x": 0.25}, "contributions": {"x": 1.234}}
        for names in stable.FILES.values():
            for name in names:
                (self.root / name).write_text(json.dumps(self.base))
        self.git("add", ".")
        self.git("-c", "user.name=test", "-c", "user.email=test@example.org", "commit", "-qm", "baseline")

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root)

    def test_noise_reuses_original_bytes_and_does_not_change_other_files(self):
        for group, names in stable.FILES.items():
            for name in names:
                row = dict(self.base, value=1.234000000000002)
                row["history"] = [{"value": 2.500000000000002, "date": "2026-11"}]
                (self.root / name).write_text(json.dumps(row))
        unrelated = self.root / "data.json"
        unrelated.write_text("preserve")
        self.git("add", "data.json")
        for group, names in stable.FILES.items():
            self.assertEqual(stable.stabilize(self.root, group), list(names))
            self.assertEqual(stable.stabilize(self.root, group), [])
        self.assertEqual(self.git("diff", "--name-only"), b"")
        self.assertEqual(self.git("diff", "--cached", "--name-only"), b"data.json\n")
        self.assertEqual(unrelated.read_text(), "preserve")

    def test_metadata_or_meaningful_movement_retains_whole_candidate(self):
        for change in [{"source_sha256": "revision"}, {"as_of": "2026-12"},
                       {"input_vintages": {"x": "2026-11"}}, {"version": "v2"},
                       {"history": []}, {"importance": {}}, {"value": 1.234000000001},
                       {"value": True}, {"value": None}, {"value": -1.234},
                       {"contributions": {"x": 0}}, {"new_field": 0.1}]:
            data = json.dumps({**self.base, "value": 1.234000000000001, **change})
            path = self.root / stable.FILES["activity"][0]
            path.write_text(data)
            self.assertEqual(stable.stabilize(self.root, "activity"), [])
            self.assertEqual(path.read_text(), data)

    def test_never_approximate_raw_fields_or_cross_zero(self):
        for k in ("target_rate", "wti_monthly_change", "unknown"):
            self.assertFalse(stable.equivalent({k: 0.1}, {k: math.nextafter(0.1, 1)}))
        self.assertFalse(stable.equivalent({"value": 0.0}, {"value": 1e-15}))
        self.assertFalse(stable.equivalent({"value": 1}, {"value": 1.0}))
        self.assertFalse(stable.equivalent({"value": 1e-17}, {"value": 2e-17}))

    def test_nested_forecasts_and_invalid_json(self):
        a = {"version": "a", "measures": {"core": {"3": {"importance": {"x": 0.2}}}}}
        raw = json.dumps(a)
        self.assertTrue(stable.roundoff(raw, raw.replace("0.2", "0.2000000000000001")))
        for bad in ("NaN", "Infinity", "1e400", '0.2, "x": 0.2'):
            with self.assertRaises(ValueError):
                stable.roundoff(raw, raw.replace("0.2", bad))

    def test_staged_and_linked_files_are_never_replaced(self):
        path = self.root / stable.FILES["labor"][0]
        path.write_text(json.dumps(dict(self.base, value=1.234000000000001)))
        self.git("add", path.name)
        with self.assertRaises(RuntimeError):
            stable.stabilize(self.root, "labor")
        self.git("restore", "--staged", path.name)
        path.unlink()
        path.symlink_to(self.root / stable.FILES["labor"][1])
        with self.assertRaises(ValueError):
            stable.stabilize(self.root, "labor")


if __name__ == "__main__":
    unittest.main()
