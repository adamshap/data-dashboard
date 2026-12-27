"""Check the net-flow chart in the jobs report against the two adjacent CPS months."""
from copy import deepcopy
import unittest

from stage_release_days import jobs_flows


def snapshot():
    rows = {
        "unemploy": [7068, 6868], "clf16ov": [170683, 170505],
        "lns17100000": [None, 1484], "lns17400000": [None, 1170],
        "lns17600000": [None, 1695], "lns17900000": [None, 1607],
        "lns17800000": [None, 4642], "lns17200000": [None, 4351],
    }
    # The dashboard can already contain a partial later month.
    return {"dates": ["2026-10", "2026-11", "2026-12"],
            "series": [{"id": key, "levels": values + [None]} for key, values in rows.items()]}


class JobsFlows(unittest.TestCase):
    def test_november_report(self):
        chart = jobs_flows(snapshot(), "2026-11")
        self.assertEqual([round(chart[key], 3) for key in ("start", "end", "change", "adjustment")],
                         [4.141, 4.028, -0.113, 0.015])
        self.assertEqual([row["count"] for row in chart["net"]], [314, 88, 291])
        self.assertEqual([round(row["effect"], 3) for row in chart["net"]], [-0.184, 0.049, 0.007])
        self.assertAlmostEqual(sum(row["effect"] for row in chart["net"]) + chart["adjustment"],
                               chart["end"] - chart["start"])

    def test_reverse_and_balanced_flows(self):
        data = snapshot()
        data["dates"] = ["2026-12", "2027-01", "2027-02"]
        for a, b in zip(data["series"][2::2], data["series"][3::2]):
            a["levels"], b["levels"] = b["levels"], a["levels"]
        rows = jobs_flows(data, "2027-01")["net"]
        self.assertEqual([row["count"] for row in rows], [-314, -88, -291])
        self.assertEqual([round(row["effect"], 3) for row in rows], [0.184, -0.049, -0.007])
        for row in data["series"][2:]:
            row["levels"][1] = 0
        self.assertTrue(all(not x["effect"] for x in jobs_flows(data, "2027-01")["net"]))

    def test_no_stale_or_partial_substitution(self):
        data = snapshot()
        self.assertIsNone(jobs_flows(data, "2026-12"))
        self.assertIsNone(jobs_flows(data, "2027-01"))
        for row in data["series"]:
            missing = deepcopy(data)
            missing["series"].remove(row)
            self.assertIsNone(jobs_flows(missing, "2026-11"))
        data["dates"][0] = "2026-09"
        self.assertIsNone(jobs_flows(data, "2026-11"))


if __name__ == "__main__":
    unittest.main()
