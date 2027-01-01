"""Read FOMC policy statements, including unscheduled releases on the Board calendar."""
from collections import Counter
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import json
import re
from xml.etree import ElementTree

import update_fomc_tone as tone

OUT = tone.ROOT.parent / "assets/fomc-statements.json"
PATH = re.compile(r"/newsevents/(?:pressreleases/monetary|press/monetary/)(\d{8})[a-z]\.htm")
# The historical calendar's June 28, 2007 link uses June 18 in the file name.
JUNE_2007 = "/newsevents/press/monetary/20070618a.htm"


def released(url):
    path = url.removeprefix(tone.FED)
    match = PATH.fullmatch(path)
    if not url.startswith(tone.FED + "/") or not match:
        raise ValueError("Unexpected statement URL")
    return datetime.strptime("20070628" if match[1] == "20070618" else match[1], "%Y%m%d").date()


def calendar(raw):
    links = {}
    for a in tone.parse(raw).xpath("//a[@href]"):
        text = tone.norm(a.text_content())
        parent = tone.norm(a.getparent().text_content())
        if text != "Statement" and not (text == "HTML" and parent.startswith("Statement:")):
            continue
        path = a.get("href").strip().removeprefix(tone.FED)
        # The archive also lists an implementation-only notice under Statement.
        if path == "/newsevents/pressreleases/monetary20191011a.htm":
            continue
        url = tone.FED + path
        if path == JUNE_2007:
            url = tone.FED + "/newsevents/pressreleases/monetary20070618a.htm"
        day = released(url)
        if links.setdefault(day, url) != url:
            raise ValueError("Conflicting FOMC statements on " + str(day))
    if not links:
        raise OSError("No statements on the Board calendar")
    return links


def announcements(raw, now, pending=None):
    feed = ElementTree.fromstring(raw)
    if not feed.findall(".//item"):
        raise OSError("Empty Fed feed")
    for item in feed.findall(".//item"):
        if not re.fullmatch(r"(?:Federal Reserve issues )?FOMC statement", item.findtext("title", "").strip(), re.I):
            continue
        published = parsedate_to_datetime(item.findtext("pubDate", ""))
        url = item.findtext("link", "").strip()
        day = released(url)
        if published > now:
            if pending is not None:
                pending.add(day)
            continue
        if published.date() != day:
            raise ValueError("Statement date disagrees with announcement")
        yield day, url


def statement(raw, day):
    page = tone.parse(raw)
    heading = tone.norm(page.findtext(".//title", ""))
    if not re.search(r"\bFOMC statement\b", heading, re.I):
        raise ValueError("Not a policy statement")
    paragraphs = [tone.norm(p.text_content()) for p in page.xpath("//div[contains(@class,'col-sm-8')]/p")]
    if len(paragraphs) < 3 or datetime.strptime(paragraphs[0], "%B %d, %Y").date() != day:
        raise ValueError("Wrong statement date for " + str(day))
    if not re.match(r"For (?:immediate release|release at)", paragraphs[1]):
        raise ValueError("Missing release header")
    body = []
    for p in paragraphs[2:]:
        if p.startswith(("Voting ", "For media inquiries", "Implementation Note", "Information on Related Actions",
                         "In a related action", "Statements by Other Central Banks", "U.S. Dollar Liquidity Swap")):
            break
        if not p or p.startswith("The Federal Open Market Committee approved the following statement for release"):
            continue
        body.append(p.replace("Federal Reserve ActionsThe", "The"))
    text = tone.norm(" ".join(body))
    if not 55 <= len(text.split()) <= 900 or not re.search(r"Federal Reserve|Federal Open Market|funds rate|Committee", text):
        raise ValueError("Unexpected statement length or text on " + str(day))
    return text


def observation(url, raw, dictionary):
    day = released(url)
    _, h, d, matches = tone.score(statement(raw, day), dictionary)
    counts = Counter((x["side"], x["term"], x["modifier"]) for x in matches)
    pairs = [[term, modifier, n if side == "hawk" else -n]
             for (side, term, modifier), n in counts.most_common()]
    # A short statement may have no pairs. Keep its date, never infer neutral.
    return dict(meeting=day.isoformat(), source=url, h=h, d=d, pairs=pairs)


def validate(rows):
    last = ""
    if not rows:
        raise ValueError("No FOMC statements")
    for r in rows:
        if not last < r["meeting"] == released(r["source"]).isoformat():
            raise ValueError("Invalid statement link or order")
        counts = [n for term, modifier, n in r["pairs"]]
        if (not all(type(n) is int and n for n in counts)
                or sum(max(n, 0) for n in counts) != r["h"] or sum(max(-n, 0) for n in counts) != r["d"]):
            raise ValueError("Invalid statement match counts")
        last = r["meeting"]


def refresh(rows, fetcher=tone.fetch, now=None, rebuild=False):
    now = now or datetime.now(timezone.utc)
    if not rebuild:
        validate(rows)
    try:
        links = calendar(fetcher(tone.CALENDAR))
    except (OSError, tone.html.etree.ParserError) as error:
        if rebuild:
            raise
        print("::warning::Statement calendar unavailable, checking announcements", error)
        links = {}
    if rebuild:
        for year in range(2006, min(links).year):
            links.update(calendar(fetcher(tone.FED + f"/monetarypolicy/fomchistorical{year}.htm")))
    try:
        pending = set()
        for day, url in announcements(fetcher(tone.FEED), now, pending):
            if links.setdefault(day, url) != url:
                raise ValueError("Conflicting statement links")
        for day in pending:
            links.pop(day, None)
    except (OSError, ElementTree.ParseError) as error:
        if not rows or not links or max(links).isoformat() <= rows[-1]["meeting"]:
            raise RuntimeError("Could not cross-check statements") from error
        print("::warning::Statement feed unavailable, using calendar")
    by_day = {r["meeting"]: r for r in rows}
    if rows and (not links or max(links).isoformat() < rows[-1]["meeting"]):
        raise ValueError("Calendar and feed do not confirm latest statement")
    dictionary = tone.load()
    for day, url in sorted(links.items()):
        if day <= now.date() and day.isoformat() not in by_day:
            by_day[day.isoformat()] = observation(url, fetcher(url), dictionary)
    result = [by_day[d] for d in sorted(by_day)]
    validate(result)
    return result


def save(rows, path=OUT):
    validate(rows)
    tmp = path.with_suffix(".json.tmp")
    lines = (json.dumps(row, separators=(",", ":")) for row in rows)
    tmp.write_bytes(("[\n" + ",\n".join(lines) + "\n]\n").encode())
    tmp.replace(path)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rebuild", action="store_true")
    args = parser.parse_args()
    old = json.loads(OUT.read_bytes()) if OUT.exists() else []
    current = refresh([] if args.rebuild else old, rebuild=args.rebuild)
    if current != old:
        save(current, tone.candidate(OUT))
    print("Verified", len(current), "statements through", current[-1]["meeting"])
