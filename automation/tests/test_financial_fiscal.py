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
            self.assertGreaterEqual(sum(value is not None for value in values), 8)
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

    def test_equity_funds_use_the_last_published_share_price(self):
        csv = b"Date,C Fund,S Fund\n" + b"".join(
            f"2025-{month:02d}-01,10,25\n2025-{month:02d}-25,{10+month},{25+month}\n".encode()
            for month in range(1, 10)
        )
        with patch.object(finance, "fetch", side_effect=[OSError("test outage"), csv]):
            funds = {info["id"]: (info, values) for info, values in finance.stock_funds()}
        c_fund, values = funds["tsp_c_fund"]
        self.assertEqual(c_fund["source_as_of"], "2025-09-25")
        self.assertEqual(c_fund["unit"], "usd_share")
        self.assertEqual(values["2025-01"], 11)
        self.assertEqual(values["2025-09"], 19)
        self.assertIn("tspfolio", c_fund["source_url"])

    def test_fiscal_snapshot_and_identities(self):
        values = self.load("fiscal")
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


if __name__ == "__main__":
    unittest.main()
