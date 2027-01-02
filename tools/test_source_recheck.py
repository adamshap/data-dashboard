"""Source recheck safety tests. No network requests or workflow changes."""
from datetime import datetime, timezone
from unittest import TestCase, main
from unittest.mock import patch

import recheck_sources as recovery


class SourceRecheck(TestCase):
    def setUp(self):
        self.now = datetime(2027, 1, 1, 7, tzinfo=timezone.utc)
        self.source = dict(sha="source", commit=dict(committer=dict(date="2027-01-01T06:59:00Z")))
        self.run = dict(id=10, path=".github/workflows/update.yml", head_sha="base",
                        event="workflow_dispatch", status="completed", conclusion="failure",
                        head_branch="main", head_repository=dict(full_name=recovery.REPO),
                        updated_at="2027-01-01T06:00:00Z", run_attempt=1)
        self.job = dict(id=11, name="update", conclusion="failure",
                        steps=[dict(name="Verify official inflation sources", conclusion="failure")])
        self.log = "2027-01-01T05:58:00Z RuntimeError: Expectations · Markets: HTTP Error 404: Not Found"

    def test_mixed_or_unknown_failure_stops(self):
        self.assertTrue(recovery.matches("update", self.job, self.log))
        self.assertFalse(recovery.matches("update", self.job, self.log + "\nValueError: invalid observation"))
        self.assertFalse(recovery.matches("update", self.job, "HTTPError: HTTP Error 404: Not Found"))
        self.job["steps"].append(dict(name="Commit", conclusion="failure"))
        self.assertFalse(recovery.matches("update", self.job, self.log))

    def test_both_feeds_must_match(self):
        name = "update-chart-price-curves"
        self.job["steps"] = [dict(name=s, conclusion="failure") for s in recovery.CHECKS[name]]
        log = "urllib.error.HTTPError: HTTP Error 404: Not Found"
        self.assertFalse(recovery.matches(name, self.job, log))
        log += "\nValueError: BLS API returned REQUEST_SUCCEEDED: ['No Data Available for Series LNS123 Year: 2027']"
        self.assertTrue(recovery.matches(name, self.job, log))
        self.assertFalse(recovery.matches(name, self.job, log.replace("REQUEST_SUCCEEDED", "REQUEST_FAILED")))

    def test_stale_or_repeated_or_newer_refresh_stops(self):
        for changes in (dict(run_attempt=2), dict(head_branch="other"), dict(event="pull_request"),
                        dict(status="in_progress"), dict(conclusion="success"),
                        dict(updated_at="2027-01-01T06:59:30Z"), dict(updated_at="2026-12-31T19:00:00Z")):
            with patch.object(recovery, "latest", return_value=dict(self.run, **changes)), \
                    patch.object(recovery, "get", side_effect=AssertionError):
                self.assertIsNone(recovery.candidate("update", self.source, self.now))

    def test_only_current_main_once(self):
        def check(head="tip", prior="old", newest=10):
            calls = [[self.source], [dict(sha=prior)], dict(total_count=1, jobs=[self.job]), dict(sha=head)]
            with patch.object(recovery, "latest", side_effect=[self.run, dict(self.run, id=newest), None]), \
                    patch.object(recovery, "get", side_effect=calls), \
                    patch.object(recovery, "read", return_value=self.log.encode()), \
                    patch("builtins.print"), \
                    patch.object(recovery.subprocess, "run") as post:
                recovery.recheck("tip", self.now)
            return post
        post = check()
        self.assertEqual(post.call_count, 1)
        self.assertEqual(post.call_args.args[0][-3:], [
            "repos/adamshap/data-dashboard/actions/workflows/update.yml/dispatches", "-f", "ref=main"])
        check(head="moved").assert_not_called()
        check(newest=12).assert_not_called()
        check(prior="source").assert_not_called()


if __name__ == "__main__":
    main()
