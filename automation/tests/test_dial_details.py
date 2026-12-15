import json
import math
from datetime import datetime, timedelta, timezone
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from dial_details import carry_forward, forecast_updates, seed_updates, summarize


class DetailTests(unittest.TestCase):
    def test_updates(self):
        earlier = "2026-12-14T12:00:00Z"
        later = "2026-12-14T14:00:00Z"
        previous = dict(modelVersion="v1", period="2027-01", updates=[[earlier, 3.1]])
        row = dict(modelVersion="v1", period="2027-01", value=3.10000001)
        self.assertEqual(forecast_updates(row, previous, later), previous["updates"])
        row["value"] = 3.2
        self.assertEqual(forecast_updates(row, previous, later), [[earlier, 3.1], [later, 3.2]])
        self.assertEqual(forecast_updates(dict(row,modelVersion="v2"), previous, later), [[later, 3.2]])
        self.assertEqual(forecast_updates(row, dict(previous,modelVersion=None), later), [[later, 3.2]])
        row["period"] = "2027-02"
        self.assertEqual(forecast_updates(row, previous, later), [[later, 3.2]])
        self.assertEqual(forecast_updates(row, {}, later), [[later, 3.2]])

    def test_only_one_baseline_per_dial(self):
        root=Path(__file__).resolve().parents[2]
        baseline=json.loads((root/"automation/dial-baseline.json").read_bytes())
        stamp=datetime.fromisoformat(baseline["observedUTC"].replace("Z","+00:00"))
        self.assertEqual(str(stamp.astimezone(timezone(timedelta(hours=-8))).date()),"2026-12-14")
        rows=baseline["readings"]
        self.assertEqual(len(rows),18)
        seed_updates(root,rows)
        for row in rows.values():
            self.assertEqual(len(row["updates"]),1)
            self.assertEqual(row["updates"][0][1],row["value"])

    def test_publication_uses_last_release_and_resets_each_dial_separately(self):
        stamp = "2026-06-01T10:00:00Z"
        previous = {"core/now": dict(modelVersion="v1", period="2026-05", updates=[[stamp, .2]]),
                    "cpi/now": dict(modelVersion="v1", period="2026-05", updates=[[stamp, .4]])}
        current = {"core/now": dict(modelVersion="v1", period="2026-05", value=.3),
                   "cpi/now": dict(modelVersion="v1", period="2026-06", value=.1),
                   "headline/3": dict(modelVersion="v1", period="2026-08", value=2, updates=[[stamp,2]])}
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/"dial-details.json"
            path.write_text(json.dumps(current),encoding="utf-8")
            carry_forward(path, previous)
            first=json.loads(path.read_bytes())
            carry_forward(path, first)
            self.assertEqual(first,json.loads(path.read_bytes()))
            self.assertEqual([v for _,v in first["core/now"]["updates"]],[.2,.3])
            self.assertEqual([v for _,v in first["cpi/now"]["updates"]],[.1])
            self.assertEqual(first["headline/3"],current["headline/3"])

    def test_reconcile(self):
        terms={"MCOILWTICO":-.4,"a":.2,"b":.4,"c":.1,"d":.3}
        rows=summarize(terms,{},.6)
        self.assertLessEqual(len(rows),4)
        self.assertAlmostEqual(sum(v for _,v in rows),.6)
        self.assertIn(("WTI oil",-.4),rows)
        with self.assertRaises(ValueError):
            summarize(terms,{},-.6)
