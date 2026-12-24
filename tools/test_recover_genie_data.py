import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

import recover_genie_data as recovery
from recover_genie_data import due


WORKFLOWS = Path(__file__).resolve().parents[1] / ".github" / "workflows"


class RecoveryWorkflow(unittest.TestCase):
    def test_completion_bursts_cannot_replace_pending_audits(self):
        # Keep these checks in the full checkout, as the clock itself and
        # its tests also run in a two-file sparse checkout.
        source = (WORKFLOWS / "recover-dashboard-updates.yml").read_text(encoding="utf-8")
        workflow, job = source.split("\njobs:\n")
        self.assertIn("group: recover-dashboard-updates-${{ github.event_name == "
                      "'workflow_run' && 'completion' || github.run_id }}", workflow)
        self.assertIn("group: recover-dashboard-updates-serial\n      queue: max\n"
                      "      cancel-in-progress: false", job)
        for tool in ("monitor_release", "check_series_freshness", "recover_gdp", "recover_genie_data"):
            steps = [step for step in job.split("      - name: ")
                     if f"run: python tools/{tool}.py" in step]
            self.assertEqual(len(steps), 1)
            self.assertIn("if: always() && !cancelled() && github.event_name != 'workflow_run'", steps[0])
            self.assertNotIn("continue-on-error", steps[0])

    def test_public_slots_match_release_clock(self):
        # Require the same slots without importing the clock into production.
        import runpy
        clock = runpy.run_path(str(WORKFLOWS.parent / "release_clock.py"))
        self.assertEqual([key for key, workflows in clock["SLOTS"].items()
                          if recovery.WORKFLOW in workflows],
                         [f"{h:02}:{m:02}" for h, m in recovery.SLOTS])


class CatalogRecovery(unittest.TestCase):
    def test_weekend_and_grace(self):
        friday = dict(status="completed", event="schedule", conclusion="success",
                      createdAt="2026-12-18T22:17:00Z")
        self.assertFalse(due(datetime.fromisoformat("2026-12-21T22:41:00Z"), [friday]))
        self.assertTrue(due(datetime.fromisoformat("2026-12-21T22:42:00Z"), [friday]))

    def test_each_missed_slot_and_new_window_grace(self):
        for instant in ("2026-12-18T15:12:00Z", "2026-12-18T19:00:00Z",
                        "2026-12-18T22:17:00Z", "2027-06-18T14:12:00Z"):
            slot = datetime.fromisoformat(instant)
            previous = dict(status="completed", event="schedule", conclusion="success",
                            createdAt=(slot-timedelta(minutes=1)).isoformat())
            self.assertFalse(due(slot, []))
            self.assertFalse(due(slot+timedelta(minutes=24, seconds=59), [previous]))
            self.assertTrue(due(slot+timedelta(minutes=25), [previous]))
            self.assertFalse(due(slot+timedelta(minutes=25), [dict(previous, status="waiting")]))

    def test_failed_clock_and_schedule_get_one_retry(self):
        slot = datetime.fromisoformat("2026-12-18T22:17:00Z")
        now = datetime.fromisoformat("2026-12-19T00:39:00Z")
        failed = dict(status="completed", event="workflow_dispatch", conclusion="failure",
                      createdAt=slot.isoformat(), displayTitle=recovery.PRIMARY)
        schedule = dict(failed, event="schedule", conclusion="timed_out")
        for runs in ([failed], [schedule], [dict(failed, conclusion="timed_out")],
                     [failed, schedule], [schedule, failed]):
            self.assertTrue(due(now, runs))
            retry = dict(failed, createdAt="2026-12-18T23:15:00Z", displayTitle="Public series recovery")
            self.assertFalse(due(now, [*runs, retry]))
            self.assertFalse(due(now, [*runs, dict(failed, conclusion="cancelled")]))
            self.assertFalse(due(now, [*runs, dict(failed, conclusion="success")]))
            self.assertFalse(due(now, [*runs, dict(failed, status="in_progress")]))
        self.assertFalse(due(now, [dict(failed, attempt=2)]))
        self.assertFalse(due(slot+timedelta(minutes=54, seconds=59), [schedule]))
        self.assertTrue(due(slot+timedelta(minutes=55), [schedule]))

    def test_only_clock_dispatch_can_retry(self):
        now = datetime.fromisoformat("2026-12-19T00:39:00Z")
        job = dict(createdAt="2026-12-18T22:17:00Z", status="completed",
                   conclusion="failure", event="workflow_dispatch")
        self.assertTrue(due(now, [dict(job, displayTitle=recovery.PRIMARY)]))
        for title in ("Public series recovery", "Update Chart Genie public series", None):
            self.assertFalse(due(now, [dict(job, displayTitle=title)]))
        self.assertIn(recovery.PRIMARY, (WORKFLOWS / recovery.WORKFLOW).read_text())

    def test_dispatch_error_is_reported(self):
        with patch("builtins.print"), patch.object(recovery, "history", return_value=[]), \
                patch.object(recovery, "due", return_value=True), \
                patch.object(recovery.subprocess, "run", side_effect=OSError) as run:
            with self.assertRaises(OSError):
                recovery.main()
            run.assert_called_once_with(["gh", "workflow", "run", recovery.WORKFLOW,
                                         "--ref", "main", "-f", "origin=recovery"], check=True, timeout=25)

    def test_retry_limit(self):
        now = datetime.fromisoformat("2026-12-19T01:00:00Z")
        failed = dict(status="completed", event="schedule", conclusion="failure",
                      createdAt="2026-12-18T22:17:00Z")
        self.assertTrue(due(now, [failed]))
        for change in [dict(status="queued"), dict(event="workflow_dispatch"),
                       dict(conclusion="cancelled"), dict(conclusion="success"),
                       dict(createdAt="2026-12-19T00:50:00Z")]:
            self.assertFalse(due(now, [dict(failed, **change)]))


if __name__ == "__main__":
    unittest.main()
