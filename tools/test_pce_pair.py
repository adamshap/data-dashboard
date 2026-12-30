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

        for row, item in zip(self.data["series"], self.detail["series"]):
            a, b = item["levels"]
            row["rates"]["annualized"] = [None, 100*((b/a)**12-1)]
        for code in ("DGDSRG", "DSERRG"):
            self.data["series"].append(dict(self.data["series"][0], code=code))
            self.detail["series"].append(dict(self.detail["series"][0], code=code))

    def test_all_scopes_horizons_and_older_revisions(self):
        dates = [f"{2025+i//12}-{1+i%12:02}" for i in range(27)]
        self.manifest["bea_through"] = dates[-1]
        for panel in (self.data, self.detail):
            panel.update(dates=dates, bea_through=dates[-1])
        for row, item in zip(self.data["series"], self.detail["series"]):
            item["levels"] = [100] * len(dates)
            row["rates"] = {key: [None]*lag + [0]*(len(dates)-lag)
                            for key, lag in [("monthly",1), ("annualized",1), ("three",3),
                                             ("six",6), ("year",12)]}
        check(self.data, self.detail, self.manifest)
        for row in self.data["series"]:
            for key, values in row["rates"].items():
                values[12] = 0.001
                with self.assertRaisesRegex(ValueError, row["code"] + " 2026-01 " + key):
                    check(self.data, self.detail, self.manifest)
                values[12] = 0
        self.detail["series"][2]["levels"][1] = 101
        with self.assertRaisesRegex(ValueError, "DGDSRG 2025-02"):
            check(self.data, self.detail, self.manifest)

    def test_missing_month_or_sector(self):
        for detail in (dict(self.detail, dates=["2026-05", "2026-07"]),
                       dict(self.detail, series=self.detail["series"][:-1])):
            with self.assertRaises(ValueError):
                check(self.data, detail, self.manifest)

    def test_duplicate_release_month_cannot_hide_conflicting_rates(self):
        self.data["dates"] = [*self.data["dates"], "2026-07"]
        for row in self.data["series"]:
            row["rates"] = {key: values + [99] for key, values in row["rates"].items()}
        with self.assertRaisesRegex(ValueError, "calendars"):
            check(self.data, self.detail, self.manifest)

    def test_repeated_aggregate_codes_check_every_row(self):
        first = self.data["series"][0]
        duplicate = dict(first, rates=first["rates"].copy())
        self.data["series"].insert(0, duplicate)
        check(self.data, self.detail, self.manifest)
        duplicate["rates"]["monthly"] = [None, 0.064833]
        for reverse in (False, True):
            if reverse:
                self.data["series"].reverse()
            with self.assertRaisesRegex(ValueError, "DPCERG 2026-07 monthly"):
                check(self.data, self.detail, self.manifest)

    def test_repeated_detail_codes_must_agree(self):
        # A price index can appear in two branches of the same table.
        first = self.detail["series"][0]
        duplicate = dict(first, levels=first["levels"][:])
        self.detail["series"].append(duplicate)
        check(self.data, self.detail, self.manifest)
        duplicate["levels"][0] += 0.01
        for reverse in (False, True):
            if reverse:
                self.detail["series"].reverse()
            with self.assertRaisesRegex(ValueError, "Conflicting.*DPCERG"):
                check(self.data, self.detail, self.manifest)

    def test_boolean_is_not_an_unchanged_price_or_rate(self):
        series = self.data["series"][0]
        detail = self.detail["series"][0]
        series["rates"] = {"monthly": [None, 0], "annualized": [None, 0]}
        detail["levels"] = [1, 1]
        check(self.data, self.detail, self.manifest)
        for row, invalid in ((detail["levels"], True), (series["rates"]["monthly"], False)):
            old, row[1] = row[1], invalid
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, "DPCERG"):
                check(self.data, self.detail, self.manifest)
            row[1] = old

    def test_stale_detail_period(self):
        self.detail["series"][0]["through"] = "2026-06"
        with self.assertRaisesRegex(ValueError, "DPCERG.*2026-07"):
            check(self.data, self.detail, self.manifest)

    def test_matching_interior_gap(self):
        for panel in (self.data, self.detail):
            panel["dates"] = ["2026-04", "2026-05", "2026-06", "2026-07"]
        for row, item in zip(self.data["series"], self.detail["series"]):
            item["levels"] = [100, None, 100, 100]
            row["rates"] = {key: [None, None, None, 0]
                            for key in ("monthly", "annualized", "three")}
        with self.assertRaisesRegex(ValueError, "DPCERG 2026-05"):
            check(self.data, self.detail, self.manifest)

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
