"""Offline GDP packet and release-boundary tests."""
from datetime import datetime
from http.client import BadStatusLine, IncompleteRead
from io import BytesIO
import json
import recover_gdp as recovery
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import call, patch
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


def report(stage):
    item = packet(stage)
    item["series"] = {code: {"q": values[-20:]} for code, values in item.pop("values").items()}
    return item


def spending(stage=3):
    item = packet(stage)
    rows = []
    for key, code in recovery.GROWTH.items():
        value = item["values"][code][-1]
        if value is None:
            continue
        row = dict(id=key, through="2026-09", source_release_date=item["released"],
                   rates={"three": [None, value, None]})
        if key == "real_pce":
            row = dict(id=key, through="2026-10", quarterly=row, rates={"three": [1, 2, 3]})
        rows.append(row)
    for key, codes in recovery.CONTRIBUTIONS.items():
        value = round(sum(item["values"][code][-1] for code in codes), 2)
        rows.append(dict(id=key, through="2026-09", source_release_date=item["released"],
                         rates={"reported": [None, value, None]}))
    return dict(dates=["2026-08", "2026-09", "2026-10"], series=rows)


def row(data, key):
    return next(s for s in data["series"] if s["id"] == key)


class SpendingRecovery(unittest.TestCase):
    def test_quarter_end_and_vintages(self):
        for stage in (1, 2, 3):
            self.assertIsNone(recovery.spending_issue(report(stage), spending(stage)))
        self.assertIsNone(recovery.spending_issue(report(2), spending(3)))
        data = spending()
        row(data, "real_gdp")["rates"]["three"][1] = 4.250803
        row(data, "gdp_contrib_investment")["rates"]["reported"][1] = 3.79
        self.assertIsNone(recovery.spending_issue(report(3), data))
        row(data, "real_gdi")["source_release_date"] = "2026-11-25"
        self.assertIn("real_gdi", recovery.spending_issue(report(3), data))
        data = spending()
        row(data, "real_business")["through"] = "2026-06"
        self.assertIn("real_business", recovery.spending_issue(report(3), data))
        data["dates"][1] = "2026-07"
        self.assertIn("2026-09", recovery.spending_issue(report(3), data))

    def test_live_history_offset_and_identity(self):
        catalog = "assets/data/" + "a"*24 + ".json"
        path = "assets/data/" + "b"*24 + ".json"
        key = "gdp_contrib_consumption"
        meta = dict(id=key, rates={"reported": []}, history_url=path)
        history = dict(id=key, rates={"reported": dict(start=1, values=[2.64])})

        def read(url):
            if "spending-manifest.json?" in url:
                return json.dumps(dict(browser_data=catalog))
            return json.dumps({catalog: dict(series=[meta]), path: history}[url.split(".org/")[1]])

        with patch.object(recovery, "download", side_effect=read):
            live = recovery.spending_on_pages()
            self.assertEqual(row(live, key)["rates"]["reported"], [None, 2.64])
            history["id"] = "gdp_contrib_government"
            with self.assertRaisesRegex(ValueError, "Mismatched"):
                recovery.spending_on_pages()

    def check_dispatch(self, expected, saved, live, runs=(), stage=3, published=3,
                       now=NOW.replace(hour=10, minute=9), calendar=CALENDAR):
        with patch.object(recovery, "download", side_effect=[calendar]), \
                patch.object(recovery, "gdp_packets", return_value=[report(stage)]), \
                patch.object(recovery, "on_pages", return_value=[report(published)]), \
                patch.object(recovery, "spending_snapshot", return_value=saved), \
                patch.object(recovery, "spending_on_pages", return_value=live), \
                patch.object(recovery.subprocess, "check_output", side_effect=lambda args: json.dumps(
                    runs.get(args[4], []) if isinstance(runs, dict) else runs)) as history, \
                patch.object(recovery.subprocess, "run") as send:
            recovery.recover(now)
            workflows = expected if isinstance(expected, list) else ([expected] if expected else [])
            self.assertEqual(send.call_args_list, [
                call(["gh", "workflow", "run", name, "--ref", "main"], check=True) for name in workflows
            ])

    def test_revision_without_headline_change(self):
        old, current = spending(2), spending()
        self.assertEqual(row(old, "real_gdp")["rates"], row(current, "real_gdp")["rates"])
        self.check_dispatch(None, current, current)
        self.check_dispatch(recovery.SPENDING, old, old)
        self.check_dispatch([recovery.PUBLISH, recovery.SPENDING], old, old, published=2)
        self.check_dispatch(recovery.UPDATE, old, old, stage=2, published=2)
        self.check_dispatch(None, old, old, stage=2, published=3, now=NOW)
        self.check_dispatch(None, old, old, now=NOW.replace(minute=49))
        mixed = spending()
        key = "gdp_contrib_consumption"
        row(mixed, key)["rates"] = row(old, key)["rates"]
        issue = recovery.spending_issue(report(3), mixed)
        self.assertIn("2.78", issue)
        self.assertIn("2.64", issue)
        self.check_dispatch(recovery.SPENDING, mixed, mixed, calendar=IncompleteRead(b"bad"))
        self.check_dispatch(recovery.PUBLISH, current, mixed)

    def test_staged_comparison_does_not_trigger_republication_or_hide_live_spending(self):
        from release_comparison import attach

        saved = [report(i) for i in (1, 2, 3)]
        reports = dict(gdp=json.loads(json.dumps(saved)), pce={}, cpi={}, jobs={})
        with patch("release_comparison.fetch", side_effect=AssertionError):
            attach(reports, {}, {}, gdp.EASTERN)
        live = json.loads(json.dumps(reports["gdp"]))
        self.assertTrue(all(p["comparison"] for p in live))
        with (patch.object(recovery, "download", return_value=CALENDAR),
              patch.object(recovery, "gdp_packets", return_value=saved),
              patch.object(recovery, "on_pages", return_value=live),
              patch.object(recovery, "spending_snapshot", return_value=spending()),
              patch.object(recovery, "spending_on_pages", return_value=spending()) as pages,
              patch.object(recovery, "dispatch_if_due") as send):
            now = NOW.replace(hour=10)
            recovery.recover(now)
            send.assert_not_called()
            pages.assert_called_once()
            pages.return_value = spending(2)
            recovery.recover(now)
            send.assert_called_once_with(recovery.PUBLISH, now)
            send.reset_mock()
            pages.reset_mock()
            live[0]["series"]["A191RL"]["q"][-1] += 1
            recovery.recover(now)
            send.assert_called_once_with(recovery.PUBLISH, now)
            pages.assert_not_called()

    def test_pages_outage_still_checks_saved_spending(self):
        now = NOW.replace(hour=10)
        for error in (TimeoutError(), IncompleteRead(b"partial"), ValueError("invalid packet")):
            with (self.subTest(error=error), patch.object(recovery, "download", return_value=CALENDAR),
                  patch.object(recovery, "gdp_packets", return_value=[report(3)]),
                  patch.object(recovery, "on_pages", side_effect=error),
                  patch.object(recovery, "spending_snapshot", return_value=spending(2)) as local,
                  patch.object(recovery, "spending_on_pages") as pages,
                  patch.object(recovery, "dispatch_if_due") as send):
                with self.assertRaises(type(error)):
                    recovery.recover(now)
                send.assert_called_once_with(recovery.SPENDING, now)
                local.return_value = spending()
                with self.assertRaises(type(error)):
                    recovery.recover(now)
                send.assert_called_once_with(recovery.SPENDING, now)
                pages.assert_not_called()

    def test_stale_spending_cannot_suppress_gdp_publication(self):
        now = NOW.replace(hour=9, minute=9)
        recent = dict(event="schedule", status="completed", createdAt=now.replace(minute=6).isoformat())
        for blocked, expected in ((recovery.SPENDING, recovery.PUBLISH), (recovery.PUBLISH, recovery.SPENDING)):
            self.check_dispatch(expected, spending(2), spending(2), runs={blocked: [recent]},
                                published=2, now=now)

    def test_publication_error_does_not_block_spending_recovery(self):
        with patch.object(recovery, "download", return_value=CALENDAR), \
                patch.object(recovery, "gdp_packets", return_value=[report(3)]), \
                patch.object(recovery, "on_pages", return_value=[report(2)]), \
                patch.object(recovery, "spending_snapshot", return_value=spending(2)), \
                patch.object(recovery, "dispatch_if_due", side_effect=[OSError("publish failed"), None]) as send:
            now = NOW.replace(hour=9, minute=9)
            with self.assertRaisesRegex(OSError, "publish failed"):
                recovery.recover(now)
            self.assertEqual(send.call_args_list, [call(recovery.PUBLISH, now), call(recovery.SPENDING, now)])

    def test_spending_cooldown(self):
        run = dict(event="schedule", status="completed", createdAt=NOW.replace(hour=9, minute=36).isoformat())
        for blocked in (dict(run, status="in_progress"), dict(run, event="workflow_dispatch"),
                        dict(run, createdAt=NOW.replace(hour=10, minute=6).isoformat())):
            self.check_dispatch(None, spending(2), spending(2), runs=[blocked])
        self.check_dispatch(recovery.SPENDING, spending(2), spending(2), runs=[run])


class Releases(unittest.TestCase):
    def test_ambiguous_publication_header(self):
        import openpyxl

        for dates in (("A6",), ("A5", "A6")):
            with self.subTest(dates=dates):
                book = openpyxl.Workbook()
                sheet = book.active
                sheet.title = "T20307-Q"
                for cell in dates:
                    sheet[cell] = "Data published December 23, 2026"
                sheet["D8"] = "1990Q1"
                sheet.append([1, "Core PCE", "DPCCRV", 2.1])
                raw = BytesIO()
                book.save(raw)
                with self.assertRaises(ValueError):
                    gdp.cells(raw.getvalue(), "1990Q1", NOW.date(), 2)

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

    def test_recovery_during_quarter_rollover(self):
        dates = gdp.release_calendar(CALENDAR)
        first = dates["2026Q4", 1]
        current = [dict(period="2026Q4", stage=1)]
        self.assertFalse(missing_release(dates, current, first))
        self.assertFalse(missing_release(dates, [packet(3)], first))
        self.assertTrue(missing_release(dates, [packet(3)], first.replace(minute=50)))

    def test_broken_responses_and_incomplete_calendar_are_retried(self):
        partial = CALENDAR.split(b"BEGIN:VEVENT\nSUMMARY:GDP (Advance")[0]
        with self.assertRaises(ValueError):
            gdp.release_calendar(partial)
        for response in (BytesIO(partial), IncompleteRead(b"partial"), BadStatusLine("HT")):
            with patch.object(gdp, "urlopen", side_effect=[response, BytesIO(CALENDAR)]) as read, \
                    patch.object(gdp, "sleep"):
                self.assertEqual(gdp.download(gdp.CALENDAR), CALENDAR)
                self.assertEqual(read.call_count, 2)

    def test_damaged_archive_and_feed_do_not_prevent_calendar_capture(self):
        with TemporaryDirectory() as name:
            root = Path(name)
            for n in (1, 2):
                (root / f"2026Q3-{n}.json").write_text(json.dumps(packet(n)))
            with patch.object(gdp, "download", side_effect=[IncompleteRead(b"["), BadStatusLine("HT"), CALENDAR]), \
                    patch.object(gdp, "snapshot", side_effect=[IncompleteRead(b"PK"), packet(3)]) as capture:
                gdp.refresh(root, NOW)
            self.assertTrue(capture.call_args.kwargs["live"])
            self.assertTrue((root / "2026Q3-3.json").is_file())

    def test_calendar_failure_still_recovers_unpublished_packet(self):
        with patch.object(recovery, "download", side_effect=IncompleteRead(b"bad")), \
                patch.object(recovery, "gdp_packets", return_value=[report(3)]), \
                patch.object(recovery, "spending_snapshot", return_value=spending()), \
                patch.object(recovery, "on_pages", return_value=[report(2)]), \
                patch.object(recovery.subprocess, "check_output", return_value=b"[]"), \
                patch.object(recovery.subprocess, "run") as send:
            recovery.recover()
            self.assertIn(recovery.PUBLISH, send.call_args.args[0])

    def test_null_archive_entry_and_missing_rss_value_do_not_block_packets(self):
        entries = json.loads(INDEX)
        entries["FileArray"].insert(1, None)
        bad_feed = FEED.replace(b"<percentChange>+4.3</percentChange>", b"")
        with TemporaryDirectory() as name, patch.object(gdp, "download",
                side_effect=[json.dumps(entries).encode(), bad_feed, CALENDAR]), \
                patch.object(gdp, "snapshot", side_effect=lambda q,i,d: packet(i)):
            gdp.refresh(Path(name), NOW)
            self.assertEqual(len(list(Path(name).glob("*.json"))), 3)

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
                self.assertFalse({"DPCERV", "DPCCRV", "A712RV"} & series.keys())
                self.assertEqual(series["A191RL"]["q"], packet(i)["values"]["A191RL"][-20:])
                self.assertIn("DPCERL", series)

    def test_boolean_is_not_a_gdp_reading(self):
        for stage, code in ((1, "A008RL"), (3, "A261RL")):
            item = packet(stage)
            item["values"][code][-1] = False
            with self.assertRaisesRegex(ValueError, code):
                gdp.validate(item)

    def test_gdi_required_only_when_due(self):
        for stage in (2, 3):
            item = packet(stage)
            item["values"]["A261RL"][-1] = None
            with self.assertRaisesRegex(ValueError, "A261RL"):
                gdp.validate(item)
            item.update(period="2026Q4",released="2027-03-31")
            for values in item["values"].values():
                values.append(values[-1])
            item["values"]["A261RL"][-2] = 4.6
            if stage == 2:
                gdp.validate(item)
            else:
                with self.assertRaisesRegex(ValueError, "A261RL"):
                    gdp.validate(item)

    def test_invalid_rss_encoding_does_not_block_valid_archive(self):
        broken = b'<?xml version="1.0" encoding="BAD-UNKNOWN"?>' + FEED
        with TemporaryDirectory() as name, patch.object(gdp, "download",
                side_effect=[INDEX, broken, CALENDAR]), patch.object(gdp, "snapshot",
                side_effect=lambda q,i,d: packet(i)):
            gdp.refresh(Path(name), NOW)
            self.assertEqual(len(list(Path(name).glob("*.json"))), 3)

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
