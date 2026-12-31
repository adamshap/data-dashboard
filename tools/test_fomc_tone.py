import json
import unittest
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

import update_fomc_tone as tone
import update_fomc_statements as statements


class MinutesTest(unittest.TestCase):
    def setUp(self):
        self.rows = json.loads(tone.OUT.read_bytes())[:272]
        self.now = datetime(2026, 12, 30, 20, tzinfo=timezone.utc)
        self.news = tone.FED + "/newsevents/pressreleases/monetary20261230a.htm"
        self.document = self.rows[-1]["source"]
        self.first = self.entry("20261028", "November 18, 2026")
        self.last = self.entry("20261209", "December 30, 2026")
        self.files = {
            tone.CALENDAR: self.first + self.last,
            tone.FEED: (f"<rss><channel><item><title>Minutes of the Federal Open Market Committee, December 8-9, 2026</title>"
                        f"<link>{self.news}</link><pubDate>Wed, 30 Dec 2026 19:00:00 GMT</pubDate></item></channel></rss>").encode(),
            self.news: self.last,
            self.document: (b"<h1>Minutes of the Federal Open Market Committee December 8-9, 2026</h1>"
                            b"<h2>Participants' Views on Current Conditions and the Economic Outlook</h2>"
                            + b"<p>Higher inflation. Unemployment was low. Inflation was lower.</p>"*110
                            + b"<h2>Committee Policy Actions</h2><p>Higher inflation.</p>")
        }

    @staticmethod
    def entry(day, release):
        return f'<div><a href="/monetarypolicy/fomcminutes{day}.htm">HTML</a> (Released {release})</div>'.encode()

    def test_vintage(self):
        tone.validate(self.rows)
        self.assertEqual(sum(r["h"]+r["d"] for r in self.rows), 6738)
        self.assertEqual((self.rows[-1]["h"], self.rows[-1]["d"]), (32,8))
        with TemporaryDirectory() as folder:
            p = Path(folder)/"tone.json"
            tone.save(self.rows,p)
            self.assertEqual(json.loads(p.read_bytes()),self.rows)

    def test_scoring(self):
        lex = tone.load()
        def counts(text):
            return tone.score(text,lex)[1:3]
        self.assertEqual(counts("Higher. Inflation."), (0,0))
        self.assertEqual(counts("Higher core inflation."), (1,0))
        self.assertEqual(counts("Soft consumer spending."), (1,1))
        self.assertEqual(counts("Inflation " + "and "*7 + "lower."), (0,1))
        self.assertEqual(counts("Inflation " + "and "*8 + "lower."), (0,0))
        self.assertIsNone(tone.tone(0,0))

    def test_calendar_and_rss_fallback(self):
        for calendar in (self.first+self.last,self.first):
            self.files[tone.CALENDAR] = calendar
            rows = tone.refresh(self.rows[:-1],self.files.__getitem__,self.now)
            self.assertEqual(rows[:-1], self.rows[:-1])
            self.assertEqual((rows[-1]["h"],rows[-1]["d"]), (220,110))
            self.assertEqual(rows[-1]["release"], "2026-12-30")

    def test_stale_or_partial_documents_are_rejected(self):
        for bad in (b"Unavailable",self.files[self.document].replace(b"2026",b"2025"),
                    self.files[self.document].split(b"Committee Policy Actions")[0]):
            with self.assertRaises(ValueError):
                tone.refresh(self.rows[:-1], {**self.files,self.document:bad}.__getitem__,self.now)

    def test_no_duplicate_or_early_news(self):
        self.assertEqual(tone.refresh(self.rows,self.files.__getitem__,self.now),self.rows)
        self.files[tone.CALENDAR] = self.first
        self.assertEqual(tone.refresh(self.rows[:-1],self.files.__getitem__,self.now.replace(hour=18)),self.rows[:-1])
        with self.assertRaises(ValueError):
            tone.refresh(self.rows,self.files.__getitem__,self.now)


class StatementsTest(unittest.TestCase):
    def setUp(self):
        self.rows = json.loads(statements.OUT.read_bytes())[:244]
        self.now = datetime(2026, 12, 9, 19, tzinfo=timezone.utc)
        self.url = self.rows[-1]["source"]
        self.first = self.entry(self.rows[-2]["source"])
        self.last = self.entry(self.url)
        self.files = {
            tone.CALENDAR: self.first + self.last + (
                b'<div>Implementation Note: <a href="/newsevents/pressreleases/monetary20261209a1.htm">HTML</a></div>'
                b'<div>Statement on Longer-Run Goals: <a href="/newsevents/pressreleases/monetary20261209b.htm">HTML</a></div>'),
            tone.FEED: (f"<rss><channel><item><title>Federal Reserve issues FOMC statement</title>"
                        f"<link>{self.url}</link><pubDate>Wed, 09 Dec 2026 19:00:00 GMT</pubDate></item>"
                        "<item><title>Minutes of the Federal Open Market Committee</title></item></channel></rss>").encode(),
            self.url: self.article(),
        }

    @staticmethod
    def entry(url):
        return f'<div><strong>Statement:</strong><br><a href="{url.removeprefix(tone.FED)}">HTML</a></div>'.encode()

    @staticmethod
    def article(tally=True):
        intro = "The Federal Open Market Committee approved the following statement for release by a 12-0 vote:"
        end = "For media inquiries" if tally else "Voting for the monetary policy action were"
        return (f'<div id="article"><div><p class="article__time">December 09, 2026</p>'
                f'<h3 class="title">Federal Reserve issues FOMC statement</h3></div>'
                f'<div><p>{intro if tally else ""}</p><p>Higher inflation. Lower inflation.</p>'
                '<p>The Committee decided at this meeting to maintain the target range for the federal funds rate.</p>'
                '<p>In making future decisions, the Committee will take into account information available at that time.</p>'
                f'<p>{end} A and B. Higher inflation.</p><p>Implementation Note</p></div></div>').encode()

    def test_archived_counts_and_dates(self):
        statements.validate(self.rows)
        self.assertEqual(self.rows[0]["release"], "1994-02-04")
        self.assertEqual(self.rows[-1]["release"], "2026-12-09")
        self.assertEqual([sum(r[k] for r in self.rows) for k in ("h", "d")], [689, 658])
        self.assertEqual(sum(not r["pairs"] for r in self.rows), 32)
        self.assertEqual([r["release"] for r in self.rows if r["meeting"] != r["release"]],
                         ["2007-08-17", "2008-01-22", "2008-10-08", "2020-03-03"])
        with TemporaryDirectory() as folder:
            path = Path(folder) / "statements.json"
            tone.save(self.rows, path, statements.validate)
            self.assertEqual(json.loads(path.read_bytes()), self.rows)

    def test_same_dictionary_excluding_votes_and_implementation(self):
        for tally in (False, True):
            body = statements.statement(self.article(tally), "2026-12-09")
            self.assertTrue(body.startswith("Higher inflation."))
            self.assertTrue(body.endswith("at that time."))
            self.assertEqual(tone.score(body, tone.load())[:3], (0, 1, 1))
            unmatched = self.article(tally).replace(b"Higher inflation. Lower inflation.", b"The outlook remains uncertain.")
            row = statements.observation("2026-12-09", "2026-12-09", self.url, unmatched, tone.load())
            self.assertEqual((row["h"], row["d"], row["pairs"]), (0, 0, []))

    def test_calendar_and_feed_deduplicate_and_confirm_release(self):
        for calendar in (self.files[tone.CALENDAR], self.first):
            sources = {**self.files, tone.CALENDAR: calendar}
            updated = statements.refresh(self.rows[:-1], sources.__getitem__, self.now)
            self.assertEqual(updated[:-1], self.rows[:-1])
            self.assertEqual((updated[-1]["source"], updated[-1]["h"], updated[-1]["d"]), (self.url, 1, 1))
            self.assertEqual(statements.refresh(updated, sources.__getitem__, self.now), updated)
            before = self.now.replace(hour=18)
            self.assertEqual(statements.refresh(self.rows[:-1], sources.__getitem__, before), self.rows[:-1])
        self.files[tone.FEED] = b"<rss/>"
        self.assertEqual(statements.refresh(self.rows[:-1], self.files.__getitem__, self.now)[-1]["source"], self.url)

    def test_reject_invalid_documents_and_history(self):
        document = self.files[self.url]
        for bad in (document.replace(b"2026", b"2025"), document.split(b"For media inquiries")[0],
                    document.replace(b"FOMC statement", b"Implementation Note"), document.replace(b"federal funds rate", b""),
                    b"<p>Higher inflation.</p>"):
            with self.assertRaises(ValueError):
                statements.refresh(self.rows[:-1], {**self.files, self.url: bad}.__getitem__, self.now)
        for change in (dict(h=999), dict(meeting="2026-12-10"), dict(source=self.url.replace("gov/", "gov.example/"))):
            with self.assertRaises(ValueError):
                statements.validate([dict(self.rows[-1], **change)])
        self.files[tone.CALENDAR] = self.last
        with self.assertRaises(ValueError):
            statements.refresh(self.rows[:-1], self.files.__getitem__, self.now)


if __name__=="__main__":
    unittest.main()
