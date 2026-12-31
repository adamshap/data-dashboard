"""Offline fault injection, replay and rollback tests. No remote writes."""
import contextlib
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import approved_spelling as rules
import display_repairs as display
import rollback_genie as rollback


class Repairs(unittest.TestCase):
    def test_recovery(self):
        original = rules.APP.read_text(encoding="utf8")
        cases = rules.CASES.read_bytes()
        row = next(r for r in json.loads(cases) if rules.family(r) == "jobless" and rules.eligible(r))
        name, line, good, bad, _, _, digest = display.RULES[0]
        broken = original.replace(line, line.replace(good, bad))
        self.assertNotEqual(broken, original, name)
        for ticket, source in [(rules.key(row), original), ("display-" + digest, broken)]:
            with tempfile.TemporaryDirectory() as tmp, contextlib.chdir(tmp), patch.dict(
                    os.environ, CASE_KEY=ticket, GITHUB_OUTPUT="result"):
                def git(*args):
                    subprocess.run(["git", *args], check=True, stdout=subprocess.DEVNULL)
                git("init", "-q")
                git("config", "core.autocrlf", "false")
                git("config", "user.name", "github-actions[bot]")
                git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com")
                rules.CASES.parent.mkdir(parents=True)
                rules.CASES.write_bytes(cases)
                rules.APP.write_bytes(source.encode())
                git("add", "app.js", rules.CASES.as_posix())
                git("commit", "-m", "baseline")
                rules.main("fixture")
                rules.main("apply")
                updated = json.loads(rules.CASES.read_bytes())
                self.assertEqual(updated[:-1], json.loads(cases))
                display.permanent(rules.APP.read_text(encoding="utf8"), updated)
                if source == broken:
                    self.assertEqual(rules.APP.read_bytes(), original.encode())
                    with self.assertRaises(ValueError):
                        display.permanent(broken, updated)
                for file, n in (("prior", len(updated)-1), ("after", len(updated)), ("fixed", 1)):
                    Path(file+".json").write_text(json.dumps({"counts": {
                        d: {"correct": n} for d in ("desktop", "mobile")}}))
                rules.main("complete")
                Path("prior.sha").write_text("changed")
                with self.assertRaises(ValueError):
                    rules.main("complete")
                git("commit", "-am", "Restore verified Chart Genie behavior",
                    "-m", "Chart-Genie-Repair: " + ticket)
                self.assertEqual(rollback.previous(), source.encode())
                rules.APP.write_bytes(b"new edit")
                self.assertIsNone(rollback.previous())
                git("commit", "-am", "new edit")
                self.assertIsNone(rollback.previous())

    def test_display_repairs(self):
        original = rules.APP.read_text(encoding="utf8")
        self.assertEqual(list(display.matches(original)), [])
        self.assertEqual(len({rule[-1] for rule in display.RULES}), len(display.RULES))
        for name, line, good, bad, _, _, digest in display.RULES:
            with self.subTest(rule=name):
                self.assertEqual(original.splitlines().count(line), 1)
                self.assertEqual(line.count(good), 1)
                fault = line.replace(good, bad)
                broken = original.replace("\n" + line + "\n", "\n" + fault + "\n")
                ticket = "display-" + digest
                self.assertEqual(display.select(broken), ticket)
                self.assertEqual(display.restore(broken, ticket), original)
                with self.assertRaises(ValueError):
                    display.restore(broken, "display-" + "0" * 64)
                # Unreviewed edits nearby or a second matching site must block repair.
                changed = broken.replace("\n" + fault + "\n", "\n" + fault + "\n// changed\n")
                for unsafe in (changed, broken + "\n" + broken):
                    self.assertIsNone(display.select(unsafe))
                    with self.assertRaises(ValueError):
                        display.restore(unsafe, ticket)

    def test_evidence(self):
        event = dict(id=12, run_attempt=1, name="Publish dashboard", head_sha="abc")
        live = ("12", "1", "abc")
        jobs = json.dumps({"jobs":[{"id":1,"steps":[{"conclusion":"failure",
            "name":"Verify safety cases and changed regressions on the live site"}]}]}).encode()
        with patch.object(subprocess, "check_output", side_effect=[
                jobs,b"| desktop | 11 | 0 | 1 | 1 |",jobs,b"timeout"]):
            self.assertTrue(rollback.confirmed(event,live))
            self.assertFalse(rollback.confirmed(event,live))
            self.assertFalse(rollback.confirmed(event,("12","2","abc")))

    def test_source(self):
        import chart_catalog as catalog
        url = "https://www.atlantafed.org/old/WuXiaShadowRate.xlsx"
        new = url.replace("/old/", "/new/")
        link = '<a href="'+new+'">download</a>'
        book = BytesIO()
        with ZipFile(book,"w") as z:
            z.writestr("xl/workbook.xml","stub")
        for html in (link,link+link.replace("/new/","/other/"),link.replace("www.","other.")):
            with patch("urllib.request.build_opener") as opener:
                opener.return_value.open.side_effect=[BytesIO(html.encode()),BytesIO(book.getvalue())]
                if html == link:
                    self.assertEqual(catalog.relocated(url),(new,book.getvalue()))
                else:
                    with self.assertRaises(ValueError):
                        catalog.relocated(url)
                self.assertIsNone(opener.call_args.args[0]().redirect_request())


if __name__ == "__main__":
    unittest.main()
