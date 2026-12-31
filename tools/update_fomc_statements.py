"""Postmeeting policy statements using the unchanged FOMC minutes dictionary."""
from datetime import date, datetime, timezone
from email.utils import parsedate_to_datetime
import json
import re
from xml.etree import ElementTree

import update_fomc_tone as tone
from update_fomc_tone import CALENDAR, FED, FEED, NOTICE, norm, parse

OUT = tone.OUT.with_name("fomc-statements.json")

# Statement URLs changed several times. Check the dated part even for old formats.
ARCHIVE = re.compile(re.escape(FED) + r"/(?:fomc/\d{8}default\.htm|"
                     r"boarddocs/press/(?:general|monetary)/\d{4}/\d{8}/(?:default\.htm)?|"
                     r"newsevents/press/monetary/\d{8}[a-z]\.htm)", re.I)


def release_date(source):
    if not (NOTICE.fullmatch(source) or ARCHIVE.fullmatch(source)):
        raise ValueError("Invalid FOMC statement URL")
    stamp = re.search(r"\d{8}", source)[0]
    # The Board links to 20070618a.htm for its June 28 statement.
    if source == FED + "/newsevents/press/monetary/20070618a.htm":
        return "2007-06-28"
    return datetime.strptime(stamp, "%Y%m%d").date().isoformat()


def validate(rows):
    if not rows:
        raise ValueError("Missing statement history")
    last_release = last_meeting = ""
    for row in rows:
        release, meeting = row["release"], row["meeting"]
        delay = (date.fromisoformat(release) - date.fromisoformat(meeting)).days
        if (not (last_release < release and last_meeting < meeting and 0 <= delay <= 1)
                or release_date(row["source"]) != release):
            raise ValueError("Unexpected statement dates for " + release)
        counts = [p[2] for p in row["pairs"]]
        if (not all(type(c) is int and c for c in counts)
                or sum(c for c in counts if c > 0) != row["h"]
                or -sum(c for c in counts if c < 0) != row["d"]):
            raise ValueError("Invalid match counts for " + release)
        last_release, last_meeting = release, meeting


def statement(raw, release):
    """Read a dated FOMC statement. Reject unrecognized releases or incomplete text."""
    day = date.fromisoformat(release)
    doc = parse(raw)
    if day.year < 2006:
        # The archived releases use presentation tables and sometimes unclosed <p>s.
        title = norm(doc.findtext('.//title', ''))
        text = norm(' '.join(doc.xpath('//body//text()')))
        start = re.search(r'Release Date:\s*([A-Za-z]+ \d{1,2}, \d{4}) For immediate release\s+', text, re.I)
        if (not re.search(r'FOMC statement', title, re.I) or not start or
                datetime.strptime(start[1], '%B %d, %Y').date() != day):
            raise ValueError('Unexpected archived statement heading for ' + release)
        # Roll calls began in 2002. Earlier notices close with Board or navigation details.
        if release >= '2002-03-19':
            boundary = r'Voting for |The Committee decided to include in its announcements following its meetings the roll call'
        else:
            boundary = r'In taking the discount(?: rate)? action, |\d{4} Monetary policy\b|Home\s*\|'
        end = re.compile(boundary, re.I).search(text, start.end())
        if not end:
            raise ValueError('Missing archived statement boundary for ' + release)
        body = text[start.end():end.start()].strip()
        body = body.removeprefix("The Federal Reserve released the following statement after today's Federal Open Market Committee meeting: ")
    else:
        headings = doc.xpath('//*[@id="article"]//h3[@class="title"]')
        dates = doc.xpath('//*[@id="article"]//p[@class="article__time"]')
        columns = doc.xpath('//*[@id="article"]/div[p and not(h3)]')
        heading = r'(?:Federal Reserve issues )?FOMC statement'
        if release == '2006-05-10':
            heading += r' and Board approval of discount rate requests .*'
        if release == '2008-10-08':
            heading += r': Federal Reserve and other central banks announce reductions in policy interest rates'
        if (len(headings) != 1 or len(dates) != 1 or len(columns) != 1 or
                datetime.strptime(norm(dates[0].text_content()), '%B %d, %Y').date() != day or
                not re.fullmatch(heading, norm(headings[0].text_content()), re.I)):
            raise ValueError('Unexpected FOMC statement heading for ' + release)
        # The June 2009 roll call is bare text following an empty paragraph.
        chunks = columns[0].xpath('./p | ./text()')
        paragraphs = [norm(p if isinstance(p, str) else p.text_content()) for p in chunks]
        paragraphs = list(filter(None, paragraphs))
        # Since June 2026, a tally precedes the decision. A unanimous release
        # then goes straight from the last policy paragraph to the media line.
        tally = paragraphs and re.fullmatch(
            r'The Federal Open Market Committee approved the following statement for release by a \d+\s*-\s*\d+ vote:',
            paragraphs[0])
        if tally:
            paragraphs.pop(0)
        for i, p in enumerate(paragraphs):
            if p.startswith(('Voting for ', 'Voting (by notation) for ', 'Voting in favor of ')):
                break
            if tally and p.startswith(('Voting against ', 'For media inquiries')):
                break
        else:
            raise ValueError('Missing end of statement for ' + release)
        body = ' '.join(paragraphs[:i])
        if release == '2008-10-08':
            # The coordinated rate cut has a separate U.S. statement after the joint preamble.
            body = body.partition('Federal Reserve Actions')[2].strip()
        if day.year >= 2021 and (i < 3 or 'federal funds rate' not in body):
            raise ValueError('Incomplete policy decision for ' + release)
    if (not 30 <= len(body.split()) <= 1200 or not body.endswith('.') or
            not re.search(r'\b(?:Committee|FOMC|Federal Reserve)\b', body) or
            re.search(r'\b(?:Voting|vote|Implementation Note|media inquiries|Accessibility|Last Update)\b', body, re.I)):
        raise ValueError('Invalid statement text for ' + release)
    return body


def observation(meeting, release, source, raw, dictionary):
    if release_date(source) != release:
        raise ValueError("Unexpected FOMC statement date")
    return tone.scored_row(meeting, release, source, statement(raw, release), dictionary)


def discover(fetcher, now):
    # Match the Statement block, never the similarly dated implementation note,
    # economic projections, or statement on longer-run goals.
    links = {}
    def record(source):
        if not NOTICE.fullmatch(source):
            raise ValueError("Unrecognized statement link")
        day = release_date(source)
        if day <= now.date().isoformat() and links.setdefault(day, source) != source:
            raise ValueError("Conflicting FOMC statement links for " + day)

    calendar = parse(fetcher(CALENDAR))
    for a in calendar.xpath("//a[@href]"):
        if norm(a.text_content()) == "HTML" and norm(a.getparent().text_content()).startswith("Statement:"):
            path = a.get("href")
            record(FED + path if path.startswith("/") else path)
    if not links:
        raise ValueError("No statements in the FOMC calendar")
    # Feed items can appear before the meeting calendar rolls forward.
    try:
        items = ElementTree.fromstring(fetcher(FEED)).findall(".//item")
    except (OSError, ElementTree.ParseError):
        items = []  # The calendar still provides independent confirmation.
    for item in items:
        if norm(item.findtext("title", "")).lower() != "federal reserve issues fomc statement":
            continue
        source = item.findtext("link", "").strip()
        published = parsedate_to_datetime(item.findtext("pubDate", ""))
        if published.date().isoformat() != release_date(source):
            raise ValueError("FOMC statement publication date mismatch")
        if published <= now:
            record(source)
        else:
            links.pop(release_date(source), None)
    return links


def refresh(rows, fetcher=tone.fetch, now=None):
    validate(rows)
    links = discover(fetcher, now or datetime.now(timezone.utc))
    latest = rows[-1]["release"]
    if links.get(latest) != rows[-1]["source"]:
        raise ValueError("Latest stored statement missing from the calendar and feed")
    result = list(rows)
    dictionary = tone.load()
    for release, source in sorted(links.items()):
        if release > latest:
            result.append(observation(release, release, source, fetcher(source), dictionary))
    validate(result)
    return result


if __name__ == "__main__":
    previous = json.loads(OUT.read_bytes())
    current = refresh(previous)
    if current != previous:
        tone.save(current, OUT, validate)
    print("Verified", len(current), "policy statements through", current[-1]["release"])
