import unittest
from unittest.mock import patch
from subprocess import CompletedProcess
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from lxml import html
from chart_genie_test_plan import select_cases, load_cases, partition_cases


class PlanTests(unittest.TestCase):
    def setUp(self):
        self.cases = [{"group": group, "request": f"{group}-{index}", "result": {}}
                      for group in ("labor", "prices", "scatter") for index in range(5)]

    def test_partition_then_shard_covers_each_request_exactly_once(self):
        for partitions in (1, 2, 4):
            for workers in (1, 3, 4):
                seen = []
                for index in range(partitions):
                    part, metadata = partition_cases(self.cases, {"selected": len(self.cases)}, index, partitions)
                    self.assertEqual(len(part), metadata["selected"])
                    if partitions > 1:
                        self.assertEqual([case["request"] for case in part], metadata["requests"])
                        self.assertEqual(metadata["totalSelected"], len(self.cases))
                    for worker in range(workers):
                        seen.extend(part[worker::workers])
                self.assertCountEqual(self.cases, seen)

    def test_invalid_partitions_fail(self):
        for index, count in ((0, 0), (-1, 2), (2, 2), (15, 16)):
            with self.assertRaises(ValueError):
                partition_cases(self.cases, {}, index, count)

    def test_quick_covers_every_group(self):
        selected = select_cases(self.cases, self.cases, quick=True)
        self.assertEqual([row["request"] for row in selected], ["labor-0", "prices-0", "scatter-0"])

    def test_release_always_checks_multi_step_regressions(self):
        cases = json.loads(Path(__file__).with_name("chart_genie_requests.json").read_text(encoding="utf8"))
        selected = select_cases(cases, cases, quick=True)
        self.assertEqual({row["checkPendingChange"] for row in selected if row.get("checkPendingChange")},
                         {"labor", "inflation", "custom", "flows", "trend", "waterfall", "breadth"})
        self.assertTrue(any(row.get("checkBasketHelp") for row in selected))
        for group, minimum in (
            ("Slideshow playback and return", 3), ("Scatter axis transformations", 4),
            ("Custom inflation transitions", 3),
            ("Flow date readouts", 1), ("Stack average index edits", 2),
            ("Treasury comparison continuity", 3),
            ("Inflation path category edits", 3),
            ("Oil comparison edits", 4),
            ("Waterfall comparisons and readings", 4),
            ("Genie keyboard navigation", 3),
            ("Forecast control recovery", 3),
            ("Labor subgroup history", 2),
            ("Horizon export and timing comparison", 2),
            ("Inflation measure and unit switches", 3),
            ("Compact legend axis history", 2),
            ("Inflation view switch persistence", 2),
            ("History range endpoints", 2),
            ("Flat paired observations", 2),
            ("Goods contribution categories", 2),
            ("Picker punctuation", 2),
            ("Loan delinquency scope", 3),
            ("JOLTS follow-up units", 5),
            ("Cumulative chart readings", 2),
            ("Interrupt add series before calculator", 2),
            ("Real GDP per person", 2),
            ("OMB debt units", 2), ("Scatter equality switch", 2),
            ("Employment direction", 3),
            ("Custom CPI core goods", 1),
            ("Mobile Options transitions", 1),
        ):
            expected = [row for row in cases if row["group"] == group]
            self.assertGreaterEqual(len(expected), minimum)
            self.assertEqual([row for row in selected if row["group"] == group], expected)
        for feature, key, value in (
            ("checkDirectPng", "keepRateTogether", True),
            ("checkIterateCustom", "scenario", "dismissOverlap"),
            ("checkCustomReview", "scenario", "restoredWarning"),
        ):
            self.assertTrue(any(case.get(feature, {}).get(key) == value for case in selected))
        self.assertTrue(any(case.get("checkCommandBox") == "menus" for case in selected))
        for key, minimum in (
            ("calculatorTransition", 3), ("checkYieldLegend", 2),
            ("checkTaylorScenario", 3), ("checkQuarterExport", 3), ("checkSurveySelection", 1),
        ):
            expected = [row[key] for row in cases if row.get(key)]
            self.assertGreaterEqual(len(expected), minimum)
            self.assertEqual([row[key] for row in selected if row.get(key)], expected)

    def test_changed_expectation_and_setup_are_not_skipped(self):
        current = [dict(row) for row in self.cases]
        current[9] = {**current[9], "result": {"series": ["core"]}, "setup": ["show CPI"]}
        current.append({"group": "new", "request": "new regression", "result": {}})
        selected = select_cases(current, self.cases, quick=True)
        self.assertIn(current[9], selected)
        self.assertIn(current[-1], selected)
        self.assertTrue(all(current[i] in selected for i in (5, 6, 7)))

    def test_all_changed_cases_remain_even_when_large(self):
        self.assertEqual(select_cases(self.cases, [], quick=True), self.cases)

    def test_clarifications_and_refusals_are_kept(self):
        current = self.cases + [{"group": "prices", "request": "which price?", "clarification": {}},
                                {"group": "prices", "request": "private source", "decline": "unavailable"}]
        selected = select_cases(current, current, quick=True)
        self.assertIn(current[-1], selected)
        self.assertIn(current[-2], selected)

    def test_explicit_group_is_complete_and_validated(self):
        self.assertEqual(len(select_cases(self.cases, groups=["prices"])), 5)
        with self.assertRaises(ValueError):
            select_cases(self.cases, groups=["typo"])

    def test_replay_report_retains_setup_and_oracle(self):
        with TemporaryDirectory() as tmp:
            report = Path(tmp)/"replay.json"
            case = dict(group="history", setup=["plot CPI"], request="hide gridlines",
                        result={"gridHidden": True})
            report.write_text(json.dumps({"replay":[case],"failures":[{"detail":"wrong"}]}))
            self.assertEqual(load_cases(report)[0], [case])
            report.write_text('{"replay":[]}')
            with self.assertRaises(ValueError):
                load_cases(report)

    def test_full_never_samples(self):
        self.assertEqual(select_cases(self.cases), self.cases)

    def test_interactive_navigation_checks_cover_all_menu_entries(self):
        path = Path(__file__).with_name("chart_genie_requests.json")
        raw = path.read_text(encoding="utf-8")
        diff = "@@ -1 +1 @@\n-  syncCommandBox();\n+  syncCommandBox(true);"
        with patch("chart_genie_test_plan.subprocess.run", side_effect=[
            CompletedProcess([], 0, value) for value in (raw, "app.js", diff)
        ]):
            selected, _ = load_cases(path, quick=True)
        routes = [c["checkToolTransitions"] for c in selected if "checkToolTransitions" in c]
        entries = {r["first"] for r in routes}
        topics = next(c["chartTopics"] for c in json.loads(raw) if "chartTopics" in c)
        # Check the actual interactive menu, excluding presets under Examples.
        page = html.fromstring((path.parents[2] / "chart-genie.html").read_text(encoding="utf-8"))
        menu = page.xpath('//*[@id="menu-interactive"]//button/@data-preset')
        reviewed = [key for group in topics.values() for key in group]
        self.assertIn("fomc-tone", menu)
        self.assertEqual(menu, reviewed)
        recommendations = {case["checkRecommendation"]["key"] for case in json.loads(raw)
                           if "checkRecommendation" in case}
        self.assertEqual(recommendations, set(page.xpath("//button/@data-preset")))
        embedded = page.xpath('//*[@id="expectations-tools"]//button[@data-expect-view="forecast"]/@data-preset')
        self.assertEqual(embedded, ["forecast"])
        destinations = menu + embedded
        self.assertCountEqual(destinations, entries)  # No duplicate or missing destinations.
        self.assertCountEqual([r["first"] for r in routes], destinations)
        for route in routes:
            with self.subTest(start=route["first"]):
                self.assertCountEqual(route["next"], destinations)

    def test_changed_source_area_adds_complete_group(self):
        selected = select_cases(self.cases, self.cases, quick=True, affected=["scatter"])
        self.assertEqual(len(selected), 7)
        self.assertTrue(all(row in selected for row in self.cases if row["group"] == "scatter"))


if __name__ == "__main__":
    unittest.main()
