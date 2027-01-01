import json
import unittest
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

import update_fomc_tone as tone
import update_fomc_press as press


class ConferenceTest(unittest.TestCase):
    def setUp(self):
        self.history = json.loads(press.OUT.read_bytes())
        self.day = datetime(2026, 12, 9).date()
        self.page = tone.FED + "/monetarypolicy/fomcpresconf20261209.htm"
        self.url = tone.FED + "/mediacenter/files/FOMCpresconf20261209.pdf"
        self.files = {
            tone.CALENDAR: b'<a href="/monetarypolicy/fomcpressconf20261028.htm">Previous</a>'
                           b'<a href="/monetarypolicy/fomcpresconf20261209.htm">Press conference</a>',
            self.page: b'<a href="/mediacenter/files/FOMCpresconf20261209.pdf">Transcript</a>',
            self.url: b"test PDF"
        }
        header = "December 9, 2026 Chair Example's Press Conference FINAL\nPage "
        filler = "A discussion of the outlook. " * 100
        self.pages = [
            header + "1 of 2\nCHAIR EXAMPLE. Higher inflation. " + filler + "Lower",
            header + "2 of 2\ninflation. " + filler +
            "\nREPORTER SMITH. Higher inflation. Higher inflation.\nCHAIR EXAMPLE. Lower inflation.\n"
            "QUESTION. Higher inflation.\nCHAIR EXAMPLE. Thank you.\n"
            "VICTORIA McGRANE. Higher inflation.\nCHAIR EXAMPLE. Thank you.\n"
            "MODERATOR. Higher inflation.\nCHAIR EXAMPLE. Thank you."
        ]

    def test_archive(self):
        press.validate(self.history)
        self.assertGreaterEqual(len(self.history), 97)
        self.assertEqual(self.history[0]["meeting"], "2011-04-27")
        self.assertEqual(self.history[96]["meeting"], "2026-12-09")
        self.assertEqual(sum(r["h"]+r["d"] for r in self.history[:97]), 3472)

    def test_only_chair_including_opening_and_answer(self):
        row = press.observation(self.day, self.url, self.pages, tone.load())
        self.assertEqual((row["chair"], row["h"], row["d"]), ("Example", 1, 2))
        self.assertEqual(press.transcript_url(self.day, b"<p>Video player</p>"), self.url)
        with self.assertRaises(ValueError):
            press.transcript_url(self.day, self.files[self.page].replace(b"1209",b"1028"))

    def test_wrong_date_truncated_or_unrecognized_pdf(self):
        for pages in [self.pages[:1], [p.replace("December 9","December 8") for p in self.pages],
                      [p.replace("CHAIR EXAMPLE.", "CHAIR EXAMPLE") for p in self.pages]]:
            with self.assertRaises(ValueError):
                press.chair_turns(pages, self.day)
        with self.assertRaises(ValueError):
            press.observation(self.day, self.url, [p.replace("inflation", "weather") for p in self.pages], tone.load())

    def test_incremental_and_preliminary_transcript(self):
        rows = self.history[:96]
        update = lambda old: press.refresh(old, self.files.__getitem__, self.day, lambda raw: self.pages)
        pending = press.refresh(rows, self.files.__getitem__, self.day,
                                lambda raw: [p.replace("FINAL", "PRELIMINARY") for p in self.pages])
        self.assertTrue(pending[-1]["preliminary"])
        final = update(pending)
        self.assertEqual(final[:-1], rows)
        self.assertNotIn("preliminary", final[-1])
        self.assertEqual(final, update(final))
        with TemporaryDirectory() as folder:
            path = Path(folder) / "history.json"
            press.save(final, path)
            with self.assertRaises(ValueError):
                press.save(final + final[-1:], path)
            self.assertEqual(final, json.loads(path.read_bytes()))

    def test_failed_preliminary_does_not_block_new_conference(self):
        old = self.history[:96]
        old[-1] = dict(old[-1], preliminary=True)
        def fetch(url):
            if "20261028" in url:
                raise OSError("old PDF unavailable")
            return self.files[url]
        errors = []
        result = press.refresh(old, fetch, self.day, lambda _: self.pages, errors=errors)
        self.assertEqual(result[:-1], old)
        self.assertEqual(result[-1]["meeting"], "2026-12-09")
        self.assertIn("2026-10-28", errors[0])

    def test_late_transcript_retries_then_alerts(self):
        def delayed(url):
            if url == self.url:
                raise press.HTTPError(url, 404, "Not yet posted", {}, None)
            return self.files[url]
        rows = self.history[:96]
        self.assertEqual(press.refresh(rows, delayed, self.day), rows)
        with self.assertRaises(press.HTTPError) as caught:
            press.refresh(rows, delayed, self.day + press.timedelta(days=3))
        caught.exception.close()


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
        # The same announcement still confirms yesterday's feed-only result.
        self.assertEqual(tone.refresh(self.rows,self.files.__getitem__,self.now),self.rows)
        self.files[tone.FEED] = b"<rss><item><title>Other</title></item></rss>"
        with self.assertRaises(ValueError):
            tone.refresh(self.rows,self.files.__getitem__,self.now)

    def test_independent_discovery(self):
        def offline(url):
            if url == tone.CALENDAR:
                raise OSError("calendar down")
            return self.files[url]
        rows = tone.refresh(self.rows[:-1], offline, self.now)
        self.assertEqual(rows[-1]["meeting"],"2026-12-09")
        self.assertEqual(tone.refresh(rows, offline, self.now),rows)
        self.assertEqual(tone.refresh(self.rows[:-1],self.files.__getitem__,self.now.replace(hour=18)),self.rows[:-1])
        self.files[tone.FEED] = b"<rss/>"
        self.assertEqual(tone.refresh(self.rows[:-1],self.files.__getitem__,self.now),rows)
        with self.assertRaises(ValueError):
            tone.refresh(self.rows[:-1],offline,self.now)


if __name__=="__main__":
    unittest.main()
