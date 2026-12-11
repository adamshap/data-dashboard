"""Check committed publisher snapshots and fiscal calculations."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

AUTOMATION = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(AUTOMATION))
import financial_fiscal as finance


class FinanceCatalogTests(unittest.TestCase):
    def load(self, prefix):
        raw = (finance.ROOT / f"{prefix}-data.json").read_bytes()
        manifest = json.loads((finance.ROOT / f"{prefix}-manifest.json").read_bytes())
        self.assertEqual(manifest["version"], hashlib.sha256(raw.replace(b"\r\n", b"\n")).hexdigest()[:16])
        snapshot = json.loads(raw)
        dates = snapshot["dates"]
        series = {item["id"]: item for item in snapshot["series"]}
        self.assertEqual(len(series), len(snapshot["series"]))
        self.assertEqual(sorted(id for _, ids, _ in snapshot["groups"] for id in ids), sorted(series))
        for item in series.values():
            values = item["rates"]["reported"]
            self.assertEqual(len(values), len(dates))
            minimum = {"chicago_labor":1, "published_news_tables":3}.get(item.get("feed"),8)
            self.assertGreaterEqual(sum(value is not None for value in values), minimum)
            self.assertEqual(item["through"], next(d for d, v in reversed(list(zip(dates, values))) if v is not None))
            self.assertTrue(item["source_url"].startswith("https://"))
            for field in ("name", "provider_name", "source", "definition"):
                self.assertNotRegex(item[field], r"[�ÃÂ]|â€")

            if item["frequency"] == "Quarterly":
                self.assertTrue(all(int(d[-2:]) % 3 == 0 for d, v in zip(dates, values) if v is not None))
        return {id: item["rates"]["reported"] for id, item in series.items()}

    def test_financial_snapshot_and_spreads(self):
        values = self.load("financial")
        for long, short, spread in zip(values["treasury_10y"], values["treasury_2y"], values["treasury_10y_2y"]):
            if None not in (long, short, spread):
                self.assertAlmostEqual(long-short, spread, places=5)
        midpoint = values["fed_funds_midpoint"]
        for lower, upper, value in zip(values["fed_funds_lower"], values["fed_funds_upper"], midpoint):
            if None not in (lower, upper, value):
                self.assertAlmostEqual((lower+upper)/2, value, places=5)

    def test_stock_fund_proxies_are_absent(self):
        series = self.load("financial")
        self.assertFalse({"oneq_total_return", "qqqm_total_return", "tsp_c_fund", "tsp_s_fund"} & series.keys())

    def test_new_publisher_series_preserve_units_and_sparse_dates(self):
        snapshot = json.loads((finance.ROOT / "financial-data.json").read_bytes())
        series = {item["id"]: item for item in snapshot["series"]}
        dates = snapshot["dates"]
        profits = series["corporate_profits"]["rates"]["reported"]
        self.assertGreater(next(value for value in reversed(profits) if value is not None), 100)
        rates = series["export_prices_yoy"]["rates"]["reported"]
        levels = series["export_prices"]["rates"]["reported"]
        for previous, current, change in zip(levels, levels[12:], rates[12:]):
            if None not in (previous, current):
                self.assertAlmostEqual(100*(current/previous-1), change, places=5)
            else:
                self.assertIsNone(change)
        projection = series["bls_projection_total"]
        observed = [month for month, value in zip(dates, projection["rates"]["reported"]) if value is not None]
        self.assertEqual(observed, [projection["projection_range"][0], projection["projection_base"],
                                    projection["projection_range"][1]])

    def test_sf_fed_proxy_is_monthly_and_keeps_negative_rates(self):
        snapshot = json.loads((finance.ROOT / "financial-data.json").read_bytes())
        item = next(item for item in snapshot["series"] if item["id"] == "sf_fed_proxy_funds_rate")
        values = [value for value in item["rates"]["reported"] if value is not None]
        self.assertEqual(item["frequency"], "Monthly")
        self.assertEqual(item["unit"], "percent")
        self.assertEqual(item["source_url"], finance.SF_FED_PROXY)
        self.assertGreaterEqual(len(values), 600)
        self.assertLess(min(values), 0)

    def test_fiscal_snapshot_and_identities(self):
        values = self.load("fiscal")
        self.assertFalse(any(key.startswith("treasury_debt_r_e_a_series_") for key in values))
        self.assertNotIn("treasury_debt_federal_financing_bank_public", values)
        self.assertNotIn("treasury_debt_floating_rate_notes_intragov", values)
        self.assertIn("treasury_debt_floating_rate_notes_public", values)
        for receipts, outlays, deficit, balance in zip(values["federal_receipts"], values["federal_outlays"],
                                                       values["federal_deficit"], values["federal_budget_balance"]):
            if None not in (receipts, outlays, deficit, balance):
                self.assertAlmostEqual(outlays-receipts, deficit, places=5)
                self.assertAlmostEqual(-deficit, balance, places=6)
        for public, govt, gross in zip(values["federal_debt_public"], values["federal_debt_intragov"], values["federal_debt_gross"]):
            if None not in (public, govt, gross):
                self.assertAlmostEqual(public+govt, gross, places=5)
        for receipts, outlays, deficit in zip(values["federal_receipts_gdp"], values["federal_outlays_gdp"], values["federal_deficit_gdp"]):
            if None not in (receipts, outlays, deficit):
                self.assertAlmostEqual(outlays-receipts, deficit, places=5)

    def test_source_failure_retains_verified_observations(self):
        old = {"example": ({"id": "example", "feed": "treasury", "through": "2026-10"}, {"2026-10": 100})}
        self.assertEqual(finance.safely("treasury", lambda: [], old), list(old.values()))
        self.assertEqual(finance.safely("treasury", lambda: [({"id": "example", "through": "2026-09"}, {})], old),
                         list(old.values()))

    def test_unchanged_snapshot_reuses_version(self):
        item = (dict(id="test", group="Test"), {"2026-09": 2, "2026-10": 3})
        with tempfile.TemporaryDirectory() as output, patch.object(finance, "ROOT", Path(output)):
            finance.write_catalog("test-", ["Test"], [item])
            path = Path(output) / "test-manifest.json"
            original = path.read_bytes(), path.stat().st_mtime_ns
            finance.write_catalog("test-", ["Test"], [item])
            self.assertEqual(original, (path.read_bytes(), path.stat().st_mtime_ns))

    def test_duplicate_series_fail_before_writing_snapshot(self):
        item = (dict(id="iorb", group="Test"), {"2026-10": 3})
        with tempfile.TemporaryDirectory() as output, patch.object(finance, "ROOT", Path(output)):
            finance.write_catalog("test-", ["Test"], [item])
            paths = sorted(Path(output).iterdir())
            original = [path.read_bytes() for path in paths]
            with self.assertRaisesRegex(ValueError, "duplicate series IDs: iorb"):
                finance.write_catalog("test-", ["Test"], [item, item])
            self.assertEqual([path.read_bytes() for path in paths], original)


if __name__ == "__main__":
    unittest.main()
