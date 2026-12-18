"""Public New York Fed ACM annual forwards, compared with the reviewed chart."""
import json
from pathlib import Path
import unittest

from unittest.mock import patch
from update_implied_path import annual_forwards, verified_forwards


class ImpliedPath(unittest.TestCase):
    def test_repair_only_from_complete_curve(self):
        rates = [3 + i / 8 for i in range(10)]
        expected = annual_forwards(rates)
        with patch("update_implied_path.annual_forwards", return_value=[1] * 10):
            self.assertEqual(verified_forwards(rates), expected)
            for invalid in (rates[:-1], [float("nan")] + rates[1:]):
                with self.assertRaises(ValueError):
                    verified_forwards(invalid)

    def test_reviewed_vintages(self):
        source = Path(__file__).resolve().parents[1] / "assets/implied-path.json"
        payload = json.loads(source.read_bytes())
        reference = {
            "2026-12-16": [4.59, 4.51, 4.43, 4.36, 4.31, 4.27, 4.22, 4.18, 4.15, 4.11],
            "2026-11-16": [4.37, 4.56, 4.51, 4.45, 4.39, 4.33, 4.28, 4.24, 4.20, 4.16],
        }
        # Freeze the model inputs because the Fed can re-estimate historical yields.
        reviewed = {
            "2026-12-16": [4.59403491720472, 4.549920937298324, 4.508313772355185, 4.47197337536376, 4.439774447394876, 4.4106500286711805, 4.383844960360245, 4.3588472720294025, 4.335312739958005, 4.313009843309655],
            "2026-11-16": [4.374279496159886, 4.46643161776571, 4.482440681448522, 4.474482051632466, 4.457507927905296, 4.436981953159085, 4.415148788432847, 4.393004767827872, 4.371022504736973, 4.349441271022348],
        }
        rows = {date: values for date, *values in payload["daily"]}
        for date, values in reference.items():
            self.assertIn(date, rows)
            self.assertEqual([round(v, 2) for v in annual_forwards(reviewed[date])], values)
        if payload["effr"][0] == "2026-12-16":
            self.assertEqual(payload["effr"][1], 4.14)
        self.assertEqual(payload["monthly"][0][0][:4], "1961")
        self.assertEqual(payload["daily"][-1][0], max(rows))
        self.assertTrue(all(len(row) == 3 for row in payload["monthly"]))


if __name__ == "__main__":
    unittest.main()
