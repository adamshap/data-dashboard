from datetime import datetime
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from recover_dashboard_updates import SCHEDULES, last_slot, retry_reason


def run(at, conclusion="success", status="completed"):
    return {"createdAt": at, "conclusion": conclusion, "status": status, "databaseId": 123}


class DashboardRecoveryTests(unittest.TestCase):
    def test_detects_missed_hourly_slot(self):
        now = datetime.fromisoformat("2026-12-07T18:30:00+00:00")
        reason = retry_reason("update-labor.yml", [run("2026-12-07T16:16:00Z")], now, {})
        self.assertIn("17:15:00", reason)
        self.assertIsNone(retry_reason("update-labor.yml", [run("2026-12-07T17:48:00Z")], now, {}))

    def test_weekday_schedule_uses_eastern_time_and_skips_weekend(self):
        schedule = SCHEDULES["update-financial-fiscal.yml"]
        before_monday_run = datetime.fromisoformat("2026-12-07T18:00:00+00:00")
        self.assertEqual(last_slot(before_monday_run, schedule).isoformat(), "2026-12-05T02:47:00+00:00")
        after_monday_grace = datetime.fromisoformat("2026-12-07T22:20:00+00:00")
        self.assertEqual(last_slot(after_monday_grace, schedule).isoformat(), "2026-12-07T21:47:00+00:00")

    def test_does_not_duplicate_queued_or_recent_refresh(self):
        now = datetime.fromisoformat("2026-12-07T20:00:00+00:00")
        for recent_run in (run("2026-12-07T08:00:00Z", None, "queued"),
                           run("2026-12-07T19:21:00Z", "failure")):
            self.assertIsNone(retry_reason("update-labor.yml", [recent_run], now, {}))

    def test_retries_failure_even_before_next_daily_slot(self):
        now = datetime.fromisoformat("2026-12-07T20:00:00+00:00")
        failed = run("2026-12-07T18:19:00Z", "failure")
        self.assertIn("ended in failure", retry_reason("update-pce-detail.yml", [failed], now, {}))

    def test_retries_missed_late_market_close_refresh(self):
        now = datetime.fromisoformat("2026-12-09T02:10:00+00:00")
        early_run = run("2026-12-08T23:36:00Z")
        self.assertIn("01:33:00", retry_reason("update-chart-price-curves.yml", [early_run], now, {}))

    def test_ny_survey_recovery_accounts_for_release_window(self):
        now = datetime.fromisoformat("2026-12-07T17:20:00+00:00")
        completed = run("2026-12-07T15:55:00Z")
        self.assertIn("NY Fed survey", retry_reason("update.yml", [completed], now, {}))


if __name__ == "__main__":
    unittest.main()
