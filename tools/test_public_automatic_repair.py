"""Regression tests using synthetic forecasts and simulated Actions reads only."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from io import BytesIO
import json
from unittest import TestCase, main
from unittest.mock import Mock, patch
from zipfile import ZipFile

import repair_forecasts as history
import retry_refresh as retries


class ForecastRepair(TestCase):
    def setUp(self):
        self.verify = Mock()
        a, b = ["2026-12-01T12:00:00Z", .1], ["2026-12-23T12:00:00Z", .11]
        drivers = [["Oil", .01]]
        self.prior = {}
        for _, measure, keys in history.groups():
            for index, key in enumerate(keys):
                period = ("2026-12", "2027-02", "2027-11")[index] if measure else (
                    "2026-12" if key in ("employment-barometer", "unemployment-barometer") else "2026Q4")
                self.prior[key] = dict(period=period, unit="pp", value=.11,
                                       modelVersion="A", terms={"Oil": .11}, releases={"oil": "2026-12"},
                                       updates=[a, b], drivers=drivers, recalculatedThrough=a[0],
                                       movements=[dict(before=a, after=b, drivers=drivers)])
        self.reset = deepcopy(self.prior)
        self.keys = [k for k in self.prior if k.endswith("/now")]
        for key in self.keys:
            row = self.reset[key]
            row.pop("recalculatedThrough")
            row.update(updates=[["2027-01-01T00:00:00Z", .11]], movements=[], drivers=[])

    def test_recover_four_and_repeat(self):
        restored, keys = history.recover(self.prior, self.reset, self.verify)
        self.assertEqual(restored, self.prior)
        self.assertCountEqual(keys, self.keys)
        self.assertEqual(history.recover(self.prior, restored, self.verify), (restored, []))
        self.verify.assert_called_once()
        self.assertEqual(len(self.reset[self.keys[0]]["updates"]), 1)

    def test_no_partial_repair_or_cross_model_copy(self):
        for change in (dict(modelVersion="B"), dict(unit="k"), dict(terms={"Oil": .12}),
                       dict(releases={"oil": "2027-01"}), dict(value=.1100001),
                       dict(value=.12, updates=[["2027-01-01T00:00:00Z", .12]]),
                       dict(updates=[["2026-12-01T00:00:00Z", .11]]),
                       dict(drivers=[["unexplained", .1]])):
            with self.subTest(change=change):
                bad = deepcopy(self.reset)
                bad[self.keys[-1]].update(change)
                with self.assertRaises(ValueError):
                    history.recover(self.prior, bad, self.verify)
        self.verify.assert_not_called()

    def test_new_target_is_left_alone(self):
        for _, measure, keys in history.groups():
            if measure:
                for key, period in zip(keys, ("2027-01", "2027-03", "2027-12")):
                    row = self.reset[key]
                    row.pop("recalculatedThrough", None)
                    row.update(period=period, updates=[["2027-01-01T00:00:00Z", .11]], movements=[], drivers=[])
        self.assertEqual(history.recover(self.prior, self.reset, self.verify), (self.reset, []))
        self.verify.assert_not_called()

    def test_unverified_or_broken_prior_cannot_be_copied(self):
        self.verify.side_effect = ValueError("unverified archive")
        with self.assertRaisesRegex(ValueError, "unverified archive"):
            history.recover(self.prior, self.reset, self.verify)
        self.prior[self.keys[0]]["movements"][0]["drivers"] = []
        with self.assertRaisesRegex(ValueError, "driver"):
            history.recover(self.prior, self.reset, self.verify)

    def test_evidence(self):
        rev = ("42", "1", "a" * 40)
        jobs = [dict(name=f"deploy / release / inspect-live ({device})",
                     steps=[dict(name="Verify Forecast updates and What moved the needle on all dashboards",
                                 conclusion="success")]) for device in ("desktop", "mobile")]
        raw = b"prior"
        data = BytesIO()
        with ZipFile(data, "w") as z:
            z.writestr("candidate-dials.json", raw)
        blob = data.getvalue()
        item = dict(id=7, name="forecast-history-42-1", expired=False, size_in_bytes=len(blob),
                    digest="sha256:" + sha256(blob).hexdigest())

        def check(content=raw, end=rev):
            replies = [json.dumps(dict(jobs=jobs)), json.dumps(dict(artifacts=[item])), blob]
            with patch.object(history, "marker", side_effect=[rev, end]), \
                    patch.object(history, "api", side_effect=replies):
                return history.verify_archive(content)

        self.assertEqual(check(), "42-1")
        with self.assertRaisesRegex(ValueError, "disagree"):
            check(b"other")
        with self.assertRaisesRegex(ValueError, "changed"):
            check(end=("43", "1", "a" * 40))
        with patch.dict(item, digest="wrong"), self.assertRaisesRegex(ValueError, "checksum"):
            check()
        jobs.pop()
        with self.assertRaisesRegex(ValueError, "mobile"):
            check()


class Retry(TestCase):
    def setUp(self):
        self.now = datetime.now(timezone.utc)
        self.run = dict(head_repository=dict(full_name=retries.REPO), head_branch="main",
                        path=".github/workflows/update.yml", event="schedule", head_sha="a",
                        status="completed", conclusion="failure", run_attempt=1,
                        updated_at=self.now.isoformat(), workflow_id=10)
        self.job = dict(id=7, name="update", conclusion="failure",
                        steps=[dict(name="Refresh oil", conclusion="failure")])

    def test_only_temporary_network_errors(self):
        prefix = "2027-01-01T00:00:00.123Z "
        timeout = prefix + "TimeoutError: connection timed out"
        self.assertTrue(retries.transient(timeout))
        self.assertTrue(retries.transient(prefix + "urllib.error.HTTPError: HTTP Error 503: Unavailable"))
        for log in ("", "ValueError: conflicting history", "HTTPError: HTTP Error 404: Not found",
                    timeout + "\n" + prefix + "AssertionError: invalid", "echo TimeoutError:"):
            self.assertFalse(retries.transient(log))

    def test_trust_and_budget(self):
        self.assertTrue(retries.eligible(self.run, self.now))
        for changes in (dict(head_branch="other"), dict(event="pull_request"), dict(run_attempt=2),
                        dict(head_repository=dict(full_name="other/repo")), dict(conclusion="success"),
                        dict(path=".github/workflows/publish.yml")):
            self.assertFalse(retries.eligible(dict(self.run, **changes), self.now))
        self.assertFalse(retries.eligible(self.run, self.now + timedelta(hours=1)))

    def test_recheck_before_retry(self):
        def decide(latest=12, head="a", attempt=1):
            replies = [self.run, dict(total_count=1, jobs=[self.job]),
                       dict(workflow_runs=[dict(id=latest)]), dict(sha=head),
                       dict(self.run, run_attempt=attempt)]
            with patch.object(retries, "get", side_effect=replies), \
                    patch.object(retries, "read", return_value=b"TimeoutError: timeout"):
                return retries.choose(12, self.now)
        self.assertEqual(decide(), 7)
        self.assertIsNone(decide(latest=13))
        self.assertIsNone(decide(head="b"))
        self.assertIsNone(decide(attempt=2))
        self.assertIsNone(retries.retryable_job([self.job, dict(conclusion="success")]))
        self.job["steps"][0]["name"] = "Save validated data"
        self.assertIsNone(decide())


if __name__ == "__main__":
    main()
