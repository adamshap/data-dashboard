import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import approved_spelling as rules
import owner_choice
import copilot_patch


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.row = dict(group="Command typos", request="grpah core CPI", result=dict(series=["core_cpi"]))
        # Exercise a clean handler even if the working revision already has this correction.
        clean = rules.APP.read_text(encoding="utf8").replace(
            rules.MARK + '    if (token==="grpah") return prefix+"graph";\n', "")
        self.original = clean

    def test_deterministic_edit(self):
        original = self.original
        fixed = rules.patch(original, self.row)
        line = rules.MARK + '    if (token==="grpah") return prefix+"graph";\n'
        self.assertEqual(fixed.replace(line, "", 1), original)
        self.assertNotEqual(original, fixed)
        with self.assertRaises(ValueError):
            rules.patch(fixed, self.row)
        for request in ("graph core CPI", "drop tables", "grpah; eval()"):
            with self.assertRaises(ValueError):
                rules.patch(original, dict(self.row, request=request))

    def test_full_counts_required(self):
        success = {"correct": 17, "clarification": 2, "declined": 1}
        report = dict(counts=dict(desktop=success, mobile=success))
        rules.check_report(report, 20, 0)
        for item in (dict(correct=19), dict(correct=19, miss=1)):
            with self.assertRaises(ValueError):
                rules.check_report(dict(counts=dict(desktop=success, mobile=item)), 20, 0)

    def test_decision_requires_conflicting_reviewed_expectations(self):
        row = dict(self.row, request="show inflation", group="Prices", result=dict(series=["cpi"]))
        other = dict(row, result=dict(series=["pce"]))
        for unrelated in (row, dict(other, setup=["show unemployment"]), dict(other, request="show PCE")):
            self.assertFalse(owner_choice.alternatives(row, [row, unrelated]))
        self.assertEqual(owner_choice.alternatives(row, [row, other]), ["cpi", "pce"])

    def test_duplicate_decision_is_silent(self):
        rows = [self.row, dict(self.row, result=dict(series=["other"]))]
        with tempfile.TemporaryDirectory() as out, patch.dict(os.environ, {
            "GITHUB_REPOSITORY": "adamshap/data-dashboard", "GITHUB_RUN_ID": "42",
            "CHOICE_KEY": rules.key(self.row)
        }), patch.object(owner_choice, "CASES", Path(out)/"cases"), \
                patch.object(owner_choice.subprocess, "check_output") as previous, \
                patch.object(owner_choice.subprocess, "run") as send:
            owner_choice.CASES.write_text(json.dumps(rows))
            previous.return_value = "Chart Genie decision: grpah core CPI\n"
            owner_choice.main()
            send.assert_not_called()
            previous.return_value = ""
            owner_choice.main()
            self.assertEqual(send.call_count, 1)
            self.assertIn("adamshap", send.call_args.args[0])

    def test_approved_template_matches_tested_source(self):
        with tempfile.TemporaryDirectory() as out, patch.dict(os.environ, {"GITHUB_OUTPUT": out + "/result"}), \
                patch.object(copilot_patch, "TMP", Path(out)), \
                patch.object(copilot_patch, "source", return_value=self.original), patch.object(copilot_patch, "context", return_value=(["Browser"], [], [self.row])):
            copilot_patch.prepare()
            token, answer = json.loads((Path(out)/"approved.json").read_text())
            self.assertEqual(token, rules.key(self.row))
            original = copilot_patch.source("app.js")
            self.assertEqual(original.replace(answer["old"], answer["new"], 1), rules.patch(original, self.row))


if __name__ == "__main__":
    unittest.main()
