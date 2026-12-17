import unittest
from datetime import datetime, timedelta
from refresh_slot import SOURCES, covered, off_peak


class RefreshTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime.fromisoformat("2026-12-17T06:20:00+00:00")
        self.env = dict(GITHUB_WORKFLOW_REF="owner/project/.github/workflows/update-labor.yml@refs/heads/main",
                        GITHUB_EVENT_NAME="schedule", GITHUB_RUN_ATTEMPT="1", GITHUB_RUN_ID="8",
                        GITHUB_REF="refs/heads/main", GITHUB_SHA="current", SLOT="15 * * * *")
        self.current = dict(id=8, created_at=(self.now-timedelta(minutes=5)).isoformat())
        self.other = dict(id=7, head_sha="current", conclusion="success", updated_at=self.now.isoformat())
        self.step = dict(name="Refresh labor market sources", conclusion="success",
                         started_at=(self.now-timedelta(minutes=3)).isoformat())
        self.job = dict(name="update", conclusion="success", steps=[self.step])

    def get(self, path):
        if path.startswith("workflows/"):
            return {"workflow_runs": [self.current, self.other]}
        self.assertEqual(path, "runs/7/jobs")
        return {"jobs": [self.job]}

    def check(self):
        return covered(self.env, self.now, "current", self.get)

    def test_overlap(self):
        for workflow, (slot, name) in SOURCES.items():
            self.env.update(GITHUB_WORKFLOW_REF=workflow, SLOT=slot)
            self.step.update(name=name)
            self.assertTrue(self.check())
            self.step.update(name="unrelated")
            self.assertFalse(self.check())

    def test_late_completion_is_not_a_new_fetch(self):
        self.step.update(started_at=self.current["created_at"])
        self.assertFalse(self.check())

    def test_failures_skips_revisions_and_partial_runs_never_count(self):
        for item, field, value in [(self.step, "conclusion", "skipped"), (self.job, "conclusion", "failure"),
                                   (self.other, "conclusion", "cancelled"), (self.other, "head_sha", "old"),
                                   (self.current, "created_at", (self.now-timedelta(hours=1)).isoformat()),
                                   (self.step, "started_at", (self.now-timedelta(minutes=6)).isoformat())]:
            previous = item[field]
            item[field] = value
            self.assertFalse(self.check())
            item[field] = previous

    def test_release_windows_do_not_call_github(self):
        for date in ("2026-12-17T13:31:00Z", "2026-07-01T12:31:00Z", "2026-12-17T15:01:00Z"):
            now = datetime.fromisoformat(date)
            self.assertFalse(off_peak(now))
            self.assertFalse(covered(self.env, now, "current", self.fail))

    def test_dispatch_retry_and_special_slots_always_run(self):
        for key, val in [("GITHUB_EVENT_NAME","workflow_dispatch"), ("SLOT","31,41,51 8 * * *"),
                         ("GITHUB_RUN_ATTEMPT","2"), ("GITHUB_SHA","old"), ("GITHUB_REF","refs/heads/dev")]:
            self.assertFalse(covered({**self.env, key:val}, self.now, "current", self.fail))


if __name__ == "__main__":
    unittest.main()
