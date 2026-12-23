import unittest
from check_pce_pair import check


class TestPair(unittest.TestCase):
    def setUp(self):
        self.manifest = {"bea_through": "2026-07"}
        meta = dict(self.manifest, bea_release_date="2026-11-25", dates=["2026-06", "2026-07"])
        self.data = dict(meta, series=[
            {"code": "DPCERG", "rates": {"monthly": [None, 0.060257]}},
            {"code": "DPCCRG", "rates": {"monthly": [None, 0.137725]}}])
        self.detail = dict(meta, series=[
            {"code": "DPCERG", "levels": [131.106, 131.185]},
            {"code": "DPCCRG", "levels": [129.969, 130.148]}])

    def test_revisions(self):
        check(self.data, self.detail, self.manifest)
        for series, revised in zip(self.data["series"], [0.064833, 0.141572]):
            rates = series["rates"]["monthly"]
            original, rates[1] = rates[1], revised
            with self.assertRaisesRegex(ValueError, series["code"] + " 2026-07"):
                check(self.data, self.detail, self.manifest)
            rates[1] = original

    def test_stale_inputs(self):
        for key, value in [("bea_through", "2026-06"), ("bea_release_date", "2026-12-23")]:
            with self.assertRaises(ValueError):
                check(self.data, dict(self.detail, **{key: value}), self.manifest)
        with self.assertRaises(ValueError):
            check(self.data, self.detail, {"bea_through": "2026-06"})


if __name__ == "__main__":
    unittest.main()
