import unittest
from datetime import datetime
from recover_genie_data import due


class CatalogRecovery(unittest.TestCase):
    def test_weekend_and_grace(self):
        friday = dict(status="completed", event="schedule", conclusion="success",
                      createdAt="2026-12-18T22:17:00Z")
        self.assertFalse(due(datetime.fromisoformat("2026-12-21T22:41:00Z"), [friday]))
        self.assertTrue(due(datetime.fromisoformat("2026-12-21T22:42:00Z"), [friday]))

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
