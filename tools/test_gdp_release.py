"""Offline GDP packet and release-boundary tests."""
from datetime import datetime
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import BadZipFile

import gdp_release as gdp
from stage_release_days import gdp_packets
from recover_gdp import missing_release, retry_allowed


def packet(stage):
    return json.loads((gdp.PACKETS / f"2026Q3-{stage}.json").read_bytes())


FEED = b"""<rss><channel><item name="GDP">
<vintage>3rd</vintage><data><main><current><infoDate>Q3 2026</infoDate>
<percentChange>+4.3</percentChange></current></main></data>
<pubDate>Wed, 23 Dec 2026 08:30:00 EST</pubDate></item></channel></rss>"""
INDEX = json.dumps({"FileArray": [
    "Releases/GDP_and_PI\\2026\\Q3\\" + name for name in (
        "Advance_October-29-2026", "Second_November-25-2026", "Third_December-23-2026",
        "Advance_October-29-2026\\UND",
    )]}).encode()
CALENDAR = b"""BEGIN:VCALENDAR
BEGIN:VEVENT
SUMMARY:GDP (Third Estimate), Industries, Corporate Profits,
  3rd Quarter 2026
DTSTART;VALUE=DATE-TIME:20261223T133000Z
END:VEVENT
BEGIN:VEVENT
SUMMARY:GDP (Advance Estimate), 4th Quarter and Year 2026
DTSTART;VALUE=DATE-TIME:20270128T133000Z
END:VEVENT
END:VCALENDAR"""
NOW = datetime(2026, 12, 23, 8, 30, tzinfo=gdp.EASTERN)


class Releases(unittest.TestCase):
    def test_recovery(self):
        dates = gdp.release_calendar(CALENDAR)
        later = NOW.replace(hour=11)
        self.assertFalse(missing_release(dates, [packet(2)], NOW))
        self.assertTrue(missing_release(dates, [packet(2)], later))
        self.assertFalse(missing_release(dates, [packet(3)], later))
        run = dict(status="in_progress", event="push", createdAt=NOW.isoformat())
        self.assertFalse(retry_allowed([run], later))
        run["status"] = "completed"
        self.assertFalse(retry_allowed([run], NOW))
        self.assertTrue(retry_allowed([run], later))

    def test_packets(self):
        self.assertTrue(gdp_packets())
        for path in gdp.PACKETS.glob("*.json"):
            item = json.loads(path.read_bytes())
            gdp.validate(item)
            self.assertEqual(path.stem, f'{item["period"]}-{item["stage"]}')

    def test_latest_quarter_replaces_prior_estimates(self):
        with TemporaryDirectory() as folder, patch("stage_release_days.PACKETS", Path(folder)):
            def add(filename):
                (Path(folder) / filename).write_bytes((gdp.PACKETS / filename).read_bytes())

            for i in (1, 2, 3):
                add(f"2026Q2-{i}.json")
            self.assertEqual(gdp_packets()[-1]["slug"], "gdp-2026q2-3")
            for i in (1, 2, 3):
                add(f"2026Q3-{i}.json")
                active = gdp_packets()
                self.assertEqual([r["slug"] for r in active],
                                 [f"gdp-2026q3-{k}" for k in range(1, i + 1)])
                series = active[-1]["series"]
                self.assertFalse({"DPCERV", "DPCCRV"} & series.keys())
                self.assertEqual(series["A191RL"]["q"], packet(i)["values"]["A191RL"][-20:])
                self.assertIn("DPCERL", series)
                self.assertIn("A712RV", series)

    def test_official_revisions(self):
        # BEA comparison workbooks rev1 and rev2, 2026 Q3.
        rows = [packet(i)["values"] for i in (1, 2, 3)]
        self.assertEqual([r["A191RL"][-1] for r in rows], [3.4, 4.3, 4.3])
        self.assertEqual([r["A261RL"][-1] for r in rows], [None, 4.4, 4.6])
        self.assertEqual([r["PB000003"][-1] for r in rows], [4.9, 5.8, 5.5])
        for i, changes in enumerate(([.26, .44, -.01, .03, .11, .07],
                                     [-.14, -.08, -.03, .18, .07, -.02])):
            self.assertEqual([round(rows[i+1][k][-1] - rows[i][k][-1], 2)
                              for k in gdp.TABLES["T10102-Q"].split()], changes)
        bad = packet(1)
        bad["values"]["A019RY"][-1] *= -1
        with self.assertRaisesRegex(ValueError, "reconcile"):
            gdp.validate(bad)

    def test_release_clock_and_immutable_backfill(self):
        with TemporaryDirectory() as name, patch.object(gdp, "download", side_effect=lambda url:
                {gdp.FEED: FEED, gdp.INDEX: INDEX, gdp.CALENDAR: CALENDAR}[url]), patch.object(gdp, "snapshot",
                side_effect=lambda q, i, d: packet(i)) as capture:
            root = Path(name)
            gdp.refresh(root, NOW.replace(minute=29))
            self.assertEqual(len(list(root.glob("*.json"))), 2)
            gdp.refresh(root, NOW)
            self.assertEqual(len(list(root.glob("*.json"))), 3)
            gdp.refresh(root, NOW)
            self.assertEqual(capture.call_count, 3)

    def test_calendar_when_feed_and_archive_lag(self):
        self.assertEqual(gdp.release_calendar(CALENDAR)["2026Q4", 1].month, 1)
        delayed = INDEX.replace(b"Third_", b"Pending_")
        with TemporaryDirectory() as root, patch.object(gdp, "download",
                side_effect=[delayed, b"<rss/>", CALENDAR]), patch.object(
                gdp, "snapshot", side_effect=lambda q, i, d: packet(i)):
            gdp.refresh(Path(root), NOW)
            self.assertTrue((Path(root) / "2026Q3-3.json").exists())
        with TemporaryDirectory() as root, patch.object(gdp, "download",
                side_effect=[INDEX, FEED.replace(b"08:30", b"10:00"), CALENDAR]), patch.object(
                gdp, "snapshot", side_effect=lambda q, i, d: packet(i)):
            gdp.refresh(Path(root), NOW)
            self.assertFalse((Path(root) / "2026Q3-3.json").exists())

    def test_stale_feed_and_late_archive(self):
        with TemporaryDirectory() as name, patch.object(gdp, "download",
                side_effect=[INDEX, FEED.replace(b"3rd", b"2nd").replace(
                    b"23 Dec", b"25 Nov"), CALENDAR]), patch.object(gdp, "snapshot",
                side_effect=lambda q, i, d: packet(i)):
            gdp.refresh(Path(name), NOW)
            self.assertTrue((Path(name) / "2026Q3-3.json").exists())
        with TemporaryDirectory() as name, patch.object(gdp, "download", side_effect=[INDEX, FEED, CALENDAR]), \
                patch.object(gdp, "snapshot", side_effect=[packet(1), packet(2),
                                                         BadZipFile(), packet(3)]) as capture:
            gdp.refresh(Path(name), NOW)
            self.assertTrue(capture.call_args.kwargs["live"])

    def test_wrong_vintage_or_missing_predecessor(self):
        for index, feed in [(b'{"FileArray":[]}', FEED), (INDEX, FEED.replace(b"+4.3", b"+3.4"))]:
            with TemporaryDirectory() as name, patch.object(gdp, "download", side_effect=[index, feed, OSError()]), \
                    patch.object(gdp, "snapshot", side_effect=lambda q, i, d: packet(i)):
                with self.assertRaises(ValueError):
                    gdp.refresh(Path(name), NOW)
                self.assertFalse(list(Path(name).glob("*.json")))


if __name__ == "__main__":
    unittest.main()
