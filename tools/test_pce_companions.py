from io import BytesIO
import json
import unittest
from unittest.mock import patch

from pce_companions import GROUPS, published, should_refresh, revised


class CompanionTiming(unittest.TestCase):
    def setUp(self):
        self.data = {"bea_through": "2026-11", "dates": ["2026-10", "2026-11"], "series": [
            {"id": key, "through": "2026-10",
             "rates": {field: [1, 0] for field in ("reported", "monthly", "year")}}
            for ids in GROUPS.values() for key in ids
        ]}

    def test_invalid_release_month_rejected_by_reader(self):
        for month in ("", None, "2026-13", "2026-11-01"):
            responses = [BytesIO(json.dumps(payload).encode()) for payload in
                         ({"version": "a" * 64}, {"data_through": month})]
            with self.subTest(month=month), patch("pce_companions.urlopen", side_effect=responses):
                with self.assertRaises(ValueError):
                    published("ismi-webapp")

    def test_missing_local_bea_month_requests_refresh(self):
        for override in ({"bea_through": ""}, {"bea_through": None}, {"dates": ["2026-10"]}):
            with self.subTest(override=override):
                self.assertTrue(should_refresh(self.data | override, self.fail))
        del self.data["bea_through"]
        self.assertTrue(should_refresh(self.data, self.fail))

    def test_either_can_publish_first(self):
        for first in GROUPS:
            self.assertTrue(should_refresh(
                self.data, lambda repo: "2026-11" if repo == first else "2026-10"))

    def test_same_month_revisions_are_detected_separately_from_new_releases(self):
        for row in self.data["series"]:
            row["through"] = "2026-11"
        rows = [{"date": month, "ismi_headline_ar1_k3": n, "ismi_core_ar1_k3": n}
                for month, n in [("2026-10", 1), ("2026-11", 0)]]
        self.assertFalse(revised(self.data, "ismi-webapp", rows))
        rows[0]["ismi_core_ar1_k3"] = -.01
        self.assertTrue(revised(self.data, "ismi-webapp", rows))
        rows[-1]["date"] = "2026-12"
        self.assertFalse(revised(self.data, "ismi-webapp", rows))
        newer = [{"date": "2026m11", **{f"{c}_{s}_{r}": "0.0" for c in ("sup", "dem", "amb")
                                      for s in ("core", "hdln") for r in ("mom", "yoy")}}]
        self.assertFalse(revised(self.data, "supply-demand-webapp", newer))
        newer[0]["amb_core_yoy"] = "0.05"
        self.assertTrue(revised(self.data, "supply-demand-webapp", newer))
        newer[0]["amb_core_yoy"] = "nan"
        with self.assertRaises(ValueError):
            revised(self.data, "supply-demand-webapp", newer)

    def test_revision_outage_cannot_hide_other_publication(self):
        def check(data, repo):
            if repo == "ismi-webapp":
                raise OSError("unavailable")
            return True
        for row in self.data["series"]:
            row["through"] = "2026-11"
        self.assertTrue(should_refresh(self.data, lambda repo: self.fail(repo), revisions=check))

    def test_before_and_after_release(self):
        self.assertFalse(should_refresh(self.data, lambda repo: "2026-10"))
        self.assertFalse(should_refresh(self.data, lambda repo: "2026-12"))
        for row in self.data["series"]:
            row["through"] = "2026-11"
        self.assertFalse(should_refresh(self.data, lambda repo: self.fail(repo)))

    def test_local_month_mismatch_requires_matching_publication(self):
        for row in self.data["series"]:
            row["through"] = "2026-11"
        for month in ("2026-00", "2026-13", "2026-12"):
            with self.subTest(month=month):
                self.data["series"][0]["through"] = month
                for available in ("2026-00", "2026-13", "2026-12"):
                    self.assertFalse(should_refresh(self.data, lambda repo: available))
                self.assertTrue(should_refresh(
                    self.data, lambda repo: "2026-11" if repo == "ismi-webapp" else self.fail(repo)))

    def test_current_label_with_empty_or_missing_series(self):
        for row in self.data["series"]:
            row["through"] = "2026-11"
        self.data["series"][-1]["rates"]["year"][1] = None
        self.assertTrue(should_refresh(self.data, lambda repo: "2026-11"))
        self.data["series"].pop()
        self.assertTrue(should_refresh(self.data, lambda repo: "2026-11"))

    def test_invalid_current_rates_require_matching_publication(self):
        for row in self.data["series"]:
            row["through"] = "2026-11"
        for rates in (None, {"year": None}, {"year": [1, "NA"]}, {"year": [1, False]}):
            with self.subTest(rates=rates):
                self.data["series"][-1]["rates"] = None if rates is None else {"monthly": [1, 0], **rates}
                self.assertFalse(should_refresh(self.data, lambda repo: "2026-10"))
                self.assertTrue(should_refresh(self.data, lambda repo: "2026-11"))

    def test_core_pce_ismi_alone_can_trigger_a_retry(self):
        for row in self.data["series"]:
            if row["id"] != "ismi_core_pce":
                row["through"] = "2026-11"
        self.assertTrue(should_refresh(self.data, lambda repo: "2026-11" if repo == "ismi-webapp" else self.fail(repo)))

    def test_one_source_offline(self):
        def release(repo):
            if repo == "ismi-webapp":
                raise TimeoutError()
            return "2026-11"
        self.assertTrue(should_refresh(self.data, release))


if __name__ == "__main__":
    unittest.main()
