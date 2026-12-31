import unittest
from incidents import BOT, reconcile


class Alerts(unittest.TestCase):
    def test_incident_lifecycle(self):
        issues, calls = [], []
        def write(path, data):
            calls.append((path, data))
            if path == "issues":
                issues.append(dict(number=len(issues)+1, user={"login": BOT}, **data))

        def check(number, status, step="Download data"):
            jobs = [dict(name="update", conclusion="success" if status=="skipped" else status,
                         steps=[dict(name=step, conclusion=status)])]
            return reconcile("Source", jobs, issues, number, "owner/repo", write)

        self.assertEqual(check(5, "failure"), ["opened"])
        self.assertEqual(calls[0][1]["assignees"], ["owner"])
        self.assertEqual(check(6, "failure"), [])
        self.assertEqual(check(6, "success", "Different stage"), [])
        self.assertEqual(check(7, "skipped"), [])
        self.assertEqual(check(3, "success"), [])
        self.assertEqual(check(7, "failure", "Check release"), ["opened"])
        self.assertEqual(check(8, "success"), ["resolved"])
        self.assertEqual(calls[-1][0], "issues/1")
        self.assertEqual(len(calls), 3)
        issues[1]["user"]["login"] = "other"
        self.assertEqual(check(9, "success", "Check release"), [])

    def test_standalone_build_is_separate_from_publication(self):
        issues = []

        def write(path, data):
            if path == "issues":
                issues.append(dict(number=len(issues)+1, user={"login": BOT}, **data))

        def run(workflow, name, status, number):
            return reconcile(workflow, [dict(name=name, conclusion=status)], issues,
                             number, "owner/repo", write)

        labor = "Validate new labor barometers"
        publish = "Publish dashboard"
        self.assertEqual(run(labor, "build", "timed_out", 10), ["opened"])
        self.assertEqual(run(publish, "prepare / build", "success", 11), [])
        self.assertEqual(run(labor, "build", "success", 12), ["resolved"])
        self.assertEqual(run(publish, "prepare / build", "failure", 13), ["opened"])
        self.assertEqual(run("Update labor market data", "deploy / prepare / build",
                             "success", 14), ["resolved"])

    def test_shared_browser_incident(self):
        issues = []

        def write(path, data):
            if path == "issues":
                issues.append(dict(number=len(issues)+1, user={"login": BOT}, **data))

        def run(*statuses):
            jobs = [dict(name="deploy / check-live (" + view + ")", conclusion=status,
                         steps=[dict(name="Verify dials", conclusion=status)])
                    for view, status in zip(("mobile", "desktop"), statuses)]
            return reconcile("Publish", jobs, issues, 42, "owner/repo", write)

        self.assertEqual(run("failure", "failure"), ["opened"])
        self.assertEqual(run("success", "failure"), [])
        self.assertEqual(run("failure", "success"), [])
        self.assertEqual(run("success", "skipped"), [])
        self.assertEqual(run("success"), [])
        self.assertEqual(run("success", "success"), ["resolved"])
        self.assertEqual(len(issues), 1)

    def test_technical_genie_failures_do_not_assign_owner(self):
        for workflow, step in [("Chart Genie background regression", "Full suite"),
                               ("Publish dashboard", "Check contextual Chart Genie edits"),
                               ("Recover missed dashboard updates", "Recover missing Chart Genie public data once per release"),
                               ("Publish dashboard", "Verify safety cases and changed regressions on the live site")]:
            calls = []
            job = dict(name="build", conclusion="failure", steps=[dict(name=step, conclusion="failure")])
            reconcile(workflow, [job], [], 42, "owner/repo", lambda path, data: calls.append(data))
            self.assertEqual(len(calls), 1)
            self.assertNotIn("assignees", calls[0])

    def test_jobs_without_steps(self):
        result = reconcile("Source", [dict(name="update", conclusion="timed_out")],
                           [], 1, "owner/repo", lambda *args: None)
        self.assertEqual(result, ["opened"])


if __name__ == "__main__":
    unittest.main()
