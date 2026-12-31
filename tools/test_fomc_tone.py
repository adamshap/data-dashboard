import json
import unittest
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

import update_fomc_tone as tone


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


if __name__=="__main__":
    unittest.main()
