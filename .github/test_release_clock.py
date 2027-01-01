from datetime import datetime, timedelta, timezone
import json
import unittest
from unittest.mock import call, patch
import release_clock as clock


class ClockTest(unittest.TestCase):
    def test_consensus_capture_before_winter_and_summer_releases(self):
        for day, hour in (("2027-01-08", 13), ("2027-07-09", 12)):
            label = day + " 08:15"
            target = clock.parse_target("data-dashboard", label)
            self.assertEqual((target.hour, target.minute), (hour, 15))
            with patch.object(clock.time, "time", return_value=target.timestamp()), \
                    patch.object(clock, "runs", return_value=[]), \
                    patch.object(clock, "dispatch") as start:
                clock.fire("data-dashboard", label)
                start.assert_any_call(clock.LABOR)
                start.assert_any_call("capture-consensus.yml")

    def test_fomc_minutes_dispatch_in_winter_and_summer(self):
        for day,hour in (("2026-12-30",19),("2027-06-23",18)):
            label = day + " 14:00"
            target = clock.parse_target("data-dashboard", label)
            self.assertEqual(target.hour, hour)
            with patch.object(clock.time, "time", return_value=target.timestamp()), \
                    patch.object(clock, "runs", return_value=[]), \
                    patch.object(clock, "dispatch") as start:
                clock.fire("data-dashboard", label)
                start.assert_any_call("update-fomc-tone.yml")
                start.assert_any_call(clock.ACTIVITY)
                start.assert_any_call(clock.PUBLIC, origin="clock")

    def test_brent_evening_checks(self):
        for label in ["2026-12-23 18:43", "2027-06-23 19:43"]:
            target = clock.parse_target("data-dashboard", label)
            with patch.object(clock.time, "time", return_value=target.timestamp()), \
                    patch.object(clock, "runs", return_value=[]), \
                    patch.object(clock, "dispatch") as start:
                clock.fire("data-dashboard", label)
                start.assert_called_once_with("update-brent.yml")

    def test_real_delayed_trigger_leaves_enough_time(self):
        # Last regular price job before the Wednesday release actually began at 05:40 ET.
        seed = datetime.fromisoformat("2026-12-23T10:40:05+00:00")
        for repo in ["data-dashboard", *clock.COMPANIONS]:
            self.assertIn("2026-12-23 08:30", clock.targets(repo, seed))
            t = clock.parse_target(repo, "2026-12-23 08:30")
            self.assertEqual(t.hour, 13)
            self.assertEqual(clock.parse_target(repo, "2027-06-23 08:30").hour, 12)
            self.assertIn("2026-12-23 08:45", clock.targets(repo, t+timedelta(minutes=1)))
        self.assertIn("2026-12-23 10:00", clock.targets("data-dashboard", seed))

    def test_pmms_noon_thursday_and_holiday_wednesday(self):
        repo = "data-dashboard"
        for day, utc_hour in [("2026-12-24", 17), ("2027-06-24", 16),
                              ("2026-11-25", 17), ("2025-12-31", 17),
                              ("2027-11-10", 17), ("2025-06-18", 16),
                              ("2024-07-03", 16), ("2025-12-24", 17)]:
            label = day + " 12:05"
            target = clock.parse_target(repo, label)
            self.assertEqual((target.hour, target.minute), (utc_hour, 5))
            self.assertIn(label, clock.targets(repo, target - timedelta(hours=23)))
            with patch.object(clock.time, "time", return_value=target.timestamp()), \
                    patch.object(clock, "runs", return_value=[]), \
                    patch.object(clock, "dispatch") as start:
                clock.fire(repo, label)
                self.assertEqual(start.call_args_list, [call(clock.MARKETS), call(clock.ACTIVITY)])
        for day in ["2026-12-23", "2026-11-26", "2027-01-08", "2026-01-01"]:
            label = day + " 12:05"
            self.assertNotIn(label, clock.targets(repo, datetime.fromisoformat(day+"T08:00:00Z")))
            with self.assertRaises(ValueError):
                clock.parse_target(repo, label)
        for companion in clock.COMPANIONS:
            with self.assertRaises(ValueError):
                clock.parse_target(companion, "2026-12-24 12:05")

    def test_completion_hook_does_not_replace_live_audit(self):
        repo, label = "data-dashboard", "2026-12-23 08:56"
        t = clock.parse_target(repo, label)
        row = dict(created_at=t.isoformat(), status="completed", conclusion="success")
        with patch.object(clock.time, "time", return_value=t.timestamp()+30), \
                patch.object(clock, "runs", return_value=[dict(row, event="workflow_run")]*3), \
                patch.object(clock, "dispatch") as start:
            clock.fire(repo, label)
            start.assert_called_once_with(clock.RECOVERY)
        for event in ("schedule", "workflow_dispatch"):
            full = dict(row, event=event)
            self.assertTrue(clock.covered([full], t, clock.RECOVERY))
            self.assertTrue(clock.covered([dict(full, status="pending", conclusion=None)],
                                          t, clock.RECOVERY))
            self.assertFalse(clock.covered([dict(full, conclusion="failure")], t, clock.RECOVERY))

    def test_partial_refresh_is_not_source_coverage(self):
        t = datetime.fromisoformat("2026-12-23T13:30:00Z")
        row = dict(id=123, created_at=t.isoformat(), event="workflow_dispatch",
                   status="completed", conclusion="success")
        for workflow, (mode, source) in clock.SOURCE_STEPS.items():
            self.assertFalse(clock.covered([dict(row, inputs={mode: True})], t, workflow))
            self.assertTrue(clock.covered([dict(row, inputs={mode: "false"})], t, workflow))
            self.assertFalse(clock.covered([dict(row, status="queued", conclusion=None)], t, workflow))
            with patch.object(clock.subprocess, "check_output") as api:
                self.assertTrue(clock.covered([row, dict(row, event="schedule")], t, workflow))
                api.assert_not_called()
                for result, expected in [("skipped", False), ("failure", False), ("success", True)]:
                    step = dict(name=source, status="completed", conclusion=result)
                    api.return_value = json.dumps(dict(jobs=[dict(name="update", steps=[step])]))
                    self.assertEqual(clock.covered([row], t, workflow), expected)

    def test_public_clock_leaves_retry_to_recovery(self):
        t = datetime.fromisoformat("2026-12-23T19:00:00Z")
        row = dict(created_at=t.isoformat(), status="completed", conclusion="failure")
        self.assertTrue(clock.covered([dict(row, event="workflow_dispatch")], t, clock.PUBLIC))
        self.assertTrue(clock.covered([dict(row, conclusion="cancelled")], t, clock.PUBLIC))
        self.assertFalse(clock.covered([dict(row, event="schedule")], t, clock.PUBLIC))

    def test_timers_never_cross_a_release(self):
        t = datetime(2027,1,28,13,30,tzinfo=timezone.utc)
        allowed = {5,10,15,30,45,60,120,180,240,480,720,960,1200}
        for minute in range(1441):
            plan = clock.delays(t, t-timedelta(minutes=minute))
            waits = [int(v.rsplit("-",1)[-1][:-1]) for v in plan.values() if v]
            self.assertTrue(set(waits) <= allowed)
            self.assertTrue(0 <= minute-sum(waits) < 7)
        with self.assertRaises(ValueError):
            clock.delays(t,t-timedelta(days=2))

    def test_pre_release_run_or_failure_is_not_coverage(self):
        t = datetime(2026,12,23,13,30,tzinfo=timezone.utc)
        row = dict(created_at=t.isoformat(),status="completed",conclusion="success")
        self.assertTrue(clock.covered([row],t))
        self.assertFalse(clock.covered([row],t+timedelta(seconds=1)))
        self.assertFalse(clock.covered([dict(row, conclusion="failure")],t))
        self.assertTrue(clock.covered([dict(row, status="queued", conclusion=None)],t))

    def test_weekends_off_calendar_and_privileged_modes(self):
        for label in ["2027-01-02 08:30","2026-12-23 08:29"]:
            with self.assertRaises(ValueError):
                clock.parse_target("data-dashboard",label)
        with patch.object(clock,"runs",return_value=[]), patch.object(clock,"dispatch") as start:
            for repo, workflow in clock.COMPANIONS.items():
                label = "2026-12-23 08:30"
                with patch.object(clock.time,"time",return_value=clock.parse_target(repo,label).timestamp()):
                    clock.fire(repo,label)
                start.assert_called_with(workflow, mode="update",follow_calendar="true")

    def test_catchup_slots_leave_room_for_a_failed_refresh(self):
        for initial, audit, following in (("10:12", "11:30", "14:00"), ("12:05", "13:17", "14:00"),
                                          ("14:00", "16:47", "17:17"), ("17:17", "21:47", "23:59")):
            self.assertIn(clock.RECOVERY, clock.SLOTS[audit])
            start, check, end = [datetime.fromisoformat("2026-12-24T" + stamp)
                                 for stamp in (initial, audit, following)]
            # A stale successful result is eligible for recovery only after cooldown.
            self.assertGreater(check - start, timedelta(minutes=55))
            self.assertLess(check, end)

    def test_public_clock_dispatch_is_identifiable(self):
        target = clock.parse_target("data-dashboard", "2026-12-18 10:12")
        with patch.object(clock, "runs", return_value=[]), patch.object(clock, "dispatch") as start, \
                patch.object(clock.time, "time", return_value=target.timestamp()):
            clock.fire("data-dashboard", "2026-12-18 10:12")
            start.assert_called_once_with(clock.PUBLIC, origin="clock")

    def test_failed_dispatch_does_not_block_others(self):
        t = datetime(2026,12,23,13,30,tzinfo=timezone.utc)
        with patch.object(clock,"runs",return_value=[]), patch.object(
                clock,"dispatch",side_effect=[OSError(),None,None,None]) as start:
            with self.assertRaisesRegex(RuntimeError,"08:30"):
                clock.arm("ismi-webapp",t)
            self.assertEqual(start.call_count,4)

    def test_duplicate_trigger_and_failed_clock(self):
        t = datetime(2026,12,23,13,30,tzinfo=timezone.utc)
        row = dict(display_title="Release 2026-12-23 08:30 ET",status="waiting",conclusion=None)
        with patch.object(clock,"runs",return_value=[row]), patch.object(clock,"dispatch") as start:
            clock.arm("data-dashboard",t)
            self.assertNotIn(row["display_title"][8:-3], [call.kwargs["slot"] for call in start.call_args_list])
            row.update(status="completed",conclusion="failure")
            clock.arm("data-dashboard",t)
            start.assert_any_call(clock.CLOCK,slot="2026-12-23 08:30")


if __name__ == "__main__":
    unittest.main()
