import unittest
from datetime import datetime, timezone
from unittest.mock import patch
import monitor_release as monitor


class ReleaseChecks(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 18, 18, tzinfo=timezone.utc)
        self.jobs = [{"name": "publish / check-live (" + v + ")", "conclusion": "success"}
                     for v in ("desktop", "mobile")]
        self.started = "2026-12-18T15:00:00Z"
        self.status = "ahead"

    def api(self, path):
        if path.startswith("commits?"):
            self.assertIn("until=2026-12-18T12:00:00Z", path)
            return [{"sha": "old"}]
        if path.startswith("compare/"):
            return {"status": self.status}
        if path.endswith("/jobs?per_page=100"):
            return {"jobs": self.jobs}
        return {"run_started_at": self.started}

    def check_release(self):
        with patch.object(monitor, "api", self.api):
            monitor.audit("123", "2", "new", self.now)

    def test_superseding_deployment(self):
        self.check_release()

    def test_stale_or_unrelated_deployment(self):
        for self.status in ("behind", "diverged"):
            with self.assertRaisesRegex(RuntimeError, "unpublished"):
                self.check_release()

    def test_failed_mobile(self):
        self.jobs[1]["conclusion"] = "failure"
        with self.assertRaisesRegex(RuntimeError, "mobile"):
            self.check_release()

    def test_pending_then_stalled(self):
        self.jobs.pop()
        self.check_release()
        self.started = "2026-12-18T11:59:00Z"
        with self.assertRaisesRegex(RuntimeError, "mobile"):
            self.check_release()


if __name__ == "__main__":
    unittest.main()
