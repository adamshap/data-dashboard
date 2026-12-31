from io import BytesIO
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

    def test_marker_rejects_trailing_html_with_old_revision(self):
        body = (b"123-2 " + b"a" * 40 + b"\n").ljust(256)
        body += b'<html><script type="application/json">{"revision":"old"}</script></html>'
        with patch.object(monitor, "urlopen", side_effect=lambda *a, **kw: BytesIO(body)), \
                patch.object(monitor.time, "sleep"):
            with self.assertRaisesRegex(ValueError, "Invalid release marker"):
                monitor.marker()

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

    def test_live_prerequisite_failed_before_summary(self):
        for job in self.jobs:
            job.update(status="queued", conclusion=None)
        for name in ("replay-live (mobile, 1)", "inspect-live (desktop)", "check-pce"):
            self.jobs.append({"name": "publish / " + name, "conclusion": "success"})
        for job in self.jobs[2:]:
            for result in ("failure", "cancelled"):
                with self.subTest(job=job["name"], result=result):
                    job["conclusion"] = result
                    with self.assertRaisesRegex(RuntimeError, result):
                        self.check_release()
            job["conclusion"] = "success"

    def test_pending_then_stalled(self):
        self.jobs.pop()
        self.check_release()
        self.started = "2026-12-18T11:59:00Z"
        with self.assertRaisesRegex(RuntimeError, "mobile"):
            self.check_release()


if __name__ == "__main__":
    unittest.main()
