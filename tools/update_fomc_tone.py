"""Public FOMC minutes adapter. See tools/fomc_tone.md for provenance."""
from collections import Counter
from datetime import date, datetime, timezone
from email.utils import parsedate_to_datetime
import json
import os
from pathlib import Path
import re
import unicodedata
from urllib.request import Request, urlopen
from xml.etree import ElementTree
from lxml import html

ROOT = Path(__file__).resolve().parent
OUT = ROOT.parent / "assets/fomc-tone.json"
FED = "https://www.federalreserve.gov"
CALENDAR = FED + "/monetarypolicy/fomccalendars.htm"
FEED = FED + "/feeds/press_monetary.xml"

def sentences(body):
    # Keep initials and common abbreviations together. Treat decimal points as internal.
    body = re.sub(r'(?i)\b(U\.S|U\.K|Mr|Mrs|Dr|Ms|St|Inc|etc|e\.g|i\.e)\.(?= )', r'\1@DOT@', body)
    for s in re.split(r'(?<=[.?!])\s+(?=[A-Z0-9"(])', body):
        yield s.replace('@DOT@', '.')

def compile_list(items):
    patterns = [re.escape(k).replace(r'\*', '[a-z]*') for k in items]
    return re.compile(r'\b(?:' + '|'.join(patterns) + r')\b')

def load():
    lex = json.loads((ROOT / 'fomc_dictionary.json').read_bytes())
    return compile_list(sorted(lex, key=len, reverse=True)), {
        noun: tuple(compile_list(items) for items in pair) for noun, pair in lex.items()
    }

def pairs(sentence, dictionary):
    """Count all distinct, nonoverlapping noun and modifier occurrences in one sentence."""
    nouns, modifiers = dictionary
    text = re.sub('[^a-z0-9-]+', ' ', sentence.lower()).strip()
    for noun in nouns.finditer(text):
        for side, regex in zip(('hawk', 'dove'), modifiers[noun[0]]):
            for hit in regex.finditer(text):
                if hit.end() <= noun.start():
                    left, right = hit, noun
                elif hit.start() >= noun.end():
                    left, right = noun, hit
                else:
                    continue
                gap = len(text[left.end():right.start()].split())
                if gap <= 7:
                    yield dict(side=side, term=noun[0], modifier=hit[0], gap=gap,
                               term_word=1+len(text[:noun.start()].split()),
                               modifier_word=1+len(text[:hit.start()].split()))

def tone(hawks, doves):
    total = hawks + doves
    return 100 * (hawks - doves) / total if total else None

def score(body, dictionary):
    matches = [dict(sentence_id=i, **match, sentence=s)
               for i,s in enumerate(sentences(body), 1) for match in pairs(s, dictionary)]
    h = sum(m['side']=='hawk' for m in matches)
    d = len(matches) - h
    return tone(h,d), h, d, matches

def norm(s):
    s=unicodedata.normalize('NFKC',s)
    s=s.translate(str.maketrans("’‘“”–‑‐−⁄","''\"\"----/")).replace('\xad','')
    return ' '.join(s.split())
def parse(b):
    try:s=b.decode('utf-8-sig')
    except UnicodeDecodeError:s=b.decode('cp1252',errors='replace')
    d=html.fromstring(s)
    for node in d.xpath('//script|//style|//noscript|//sup'):node.drop_tree()
    return d
def minutes(b):
    doc=parse(b)
    for e in doc.xpath('//p|//br|//h1|//h2|//h3|//strong|//b|//li|//div|//pre'):
        e.text=' '+(e.text or '');e.tail=' '+(e.tail or '')
    text=norm(doc.text_content()).replace('Return to top ','').replace('\ufffds ',"'s ")
    start=re.search(r"(?:(?:In (?:the Committee's|their)|The Committee's(?= discussion of current and prospective)) (?:discussion|review) of (?:current and prospective|prospective economic conditions|current conditions and the economic outlook|the outlook for economic activity and inflation|the economic (?:outlook|situation|developments))|In the Committee's discussion, (?:the )?members (?:commented|(?:generally )?agreed)|Participants' Views (?:on Current (?:Economic )?Conditions and (?:the )?Economic Outlook|and Committee Policy Action)|Policymakers' Discussion of Current Conditions, the Economic Outlook, and [^\.]*?Monetary Policy)",text,re.I)
    if not start:raise ValueError('No start of participant discussion')
    section=text[start.start():]
    end=re.compile(r'(?:Committee Policy Actions? |The information reviewed at this meeting suggests |At the conclusion of (?:this|the|its) discussion, (?:the Committee|members) voted to (?:authorize|direct)|(?:the Committee|members) (?:then )?voted to authorize and direct|(?:The )?Federal Reserve Bank of New York was authorized)',re.I).search(section,max(100,len(start.group())))
    if not end:raise ValueError('No end of discussion')
    body=section[:end.start()]
    body=re.sub(r"(?:In (?:keeping|accordance|conformity|compliance) with |As required by )[^.]{0,110}(?:Balanced Growth Act|Humphrey-Hawkins Act).*?(?=(?:In the Committee's discussion of|Turning to) (?:monetary )?policy for the (?:(?:upcoming )?intermeeting period|period until the next meeting))"," ",body,flags=re.I)
    body=norm(body[:body.rfind('.')+1])
    if not 820<len(body.split())<5900:raise ValueError('Unexpected length of discussion')
    # Drop modern section headings before matching.
    body=re.sub(r"^(?:Participants' Views (?:on Current (?:Economic )?Conditions and (?:the )?Economic Outlook|and Committee Policy Action)|Policymakers' Discussion of Current Conditions, the Economic Outlook, and Monetary Policy(?: Considerations)?) ","",body,flags=re.I)
    return body


# Only validated public Board URLs may be fetched or included in the output.
DOC = re.compile(r"/monetarypolicy/fomcminutes(\d{8})\.htm")
NOTICE = re.compile(re.escape(FED) + r"/newsevents/pressreleases/monetary(\d{8})[a-z]\.htm")


def fetch(url):
    request = Request(url, headers={"User-Agent":"EconHeatmap.org FOMC minutes reader", "Cache-Control":"no-cache"})
    with urlopen(request, timeout=25) as response:
        if not response.geturl().startswith(FED + "/"):
            raise ValueError("Unexpected redirect for Fed document")
        return response.read()


def candidate(path):
    # The three scheduled readers run in separate steps before NumPy is
    # installed. Keep unpaired changes outside the checkout until AI succeeds.
    if os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("RUNNER_TEMP"):
        return Path(os.environ["RUNNER_TEMP"]) / path.name
    return path


def discovery(fetcher, now):
    """Calendar catches missed meetings. The release feed can arrive before the calendar."""
    releases = {}

    def record(path, released):
        meeting = datetime.strptime(DOC.fullmatch(path)[1], "%Y%m%d").date()
        if not meeting < released <= now.date() or (released-meeting).days > 90:
            raise ValueError("Unexpected minutes dates for " + path)
        key = meeting.isoformat()
        if releases.setdefault(key, released.isoformat()) != released.isoformat():
            raise ValueError("Conflicting release dates for " + key)

    page = parse(fetcher(CALENDAR))
    for a in page.xpath('//a[@href]'):
        path = a.get("href").removeprefix(FED)
        if not DOC.fullmatch(path):
            continue
        text = norm(a.getparent().text_content())
        match = re.search(r"Released\s+([A-Za-z]+ \d{1,2}, \d{4})", text, re.I)
        if not match:
            raise ValueError("Missing release date for " + path)
        record(path, datetime.strptime(match[1], "%B %d, %Y").date())
    if not releases:
        raise OSError("No FOMC minutes in Board calendar")
    return releases


def check_feed(fetcher, releases, latest, now):
    feed = ElementTree.fromstring(fetcher(FEED))
    if not feed.findall(".//item"):
        raise OSError("Empty Federal Reserve news feed")
    for item in feed.findall(".//item"):
        if not item.findtext("title", "").strip().lower().startswith("minutes of the federal open market committee"):
            continue
        url = item.findtext("link", "").strip()
        ref = NOTICE.fullmatch(url)
        if not ref:
            raise ValueError("Unexpected Board press release URL")
        pub = parsedate_to_datetime(item.findtext("pubDate", ""))
        released = datetime.strptime(ref[1], "%Y%m%d").date().isoformat()
        if pub > now:
            for meeting in list(releases):
                if releases[meeting] == released:
                    del releases[meeting]
            continue
        if released < latest or released in releases.values():
            continue
        links = {a.removeprefix(FED) for a in parse(fetcher(url)).xpath("//a/@href")}
        docs = [DOC.fullmatch(link)[1] for link in links if DOC.fullmatch(link)]
        if len(docs) != 1 or pub.date().isoformat()!=released:
            raise ValueError("Announced minutes still unavailable or unexpected announcement date")
        day = datetime.strptime(docs[0], "%Y%m%d").date().isoformat()
        if releases.setdefault(day, released) != released:
            raise ValueError("Conflicting dates for announced minutes")


def observation(meeting, release, source, raw, dictionary):
    _, h, d, matches = score(minutes(raw), dictionary)
    counts = Counter((x["side"], x["term"], x["modifier"]) for x in matches)
    if not counts:
        raise ValueError("No matches in FOMC minutes " + meeting)
    # Store pair counts once. The browser computes the exact balance from these counts.
    pairs = [[k[1], k[2], count if k[0]=="hawk" else -count]
             for k, count in counts.most_common()]
    return dict(meeting=meeting, release=release, source=source, h=h, d=d, pairs=pairs)


def validate(rows):
    if not rows:
        raise ValueError("Missing history")
    last_meeting = last_release = ""
    for r in rows:
        m, t = r["meeting"], r["release"]
        gap = (date.fromisoformat(t)-date.fromisoformat(m)).days
        if not (last_meeting < m and last_release < t and 0 < gap <= 90):
            raise ValueError("Unordered FOMC minutes " + m)
        if not r["source"].startswith(FED + "/"):
            raise ValueError("Unexpected minutes link")
        counts = [x[2] for x in r["pairs"]]
        if (not counts or not all(isinstance(x,int) and x for x in counts)
                or sum(x for x in counts if x>0)!=r["h"] or -sum(x for x in counts if x<0)!=r["d"]):
            raise ValueError("Invalid FOMC match counts " + m)
        last_meeting, last_release = m,t


def refresh(rows, fetcher=fetch, now=None):
    now = now or datetime.now(timezone.utc)
    validate(rows)
    latest = rows[-1]
    try:
        releases = discovery(fetcher, now)
        calendar_available = True
    except (OSError, html.etree.ParserError) as error:
        print("::warning::Minutes calendar unavailable, checking announcements", error)
        releases = {}
        calendar_available = False
    feed_error = None
    try:
        combined = releases.copy()
        check_feed(fetcher, combined, latest["release"], now)
        releases = combined
    except (OSError, ElementTree.ParseError) as error:
        feed_error = error
    confirmed = releases.get(latest["meeting"])
    if confirmed != latest["release"] and (confirmed or calendar_available or not any(
            m > latest["meeting"] and t > latest["release"] for m,t in releases.items())):
        raise ValueError("Neither source confirms the latest minutes or a newer release")
    result = list(rows)
    dictionary = load()
    for m,t in sorted(releases.items()):
        if m <= latest["meeting"]:
            continue
        url = FED + "/monetarypolicy/fomcminutes" + m.replace("-", "") + ".htm"
        raw = fetcher(url)
        # Confirm the meeting in the document rather than scoring a stale page at a new URL.
        intro = norm(" ".join(parse(raw).itertext()))
        start = intro.rfind("Minutes of the Federal Open Market Committee")
        day = date.fromisoformat(m)
        if start < 0 or not re.search(r"\b"+str(day.day)+r",\s*"+str(day.year)+r"\b", intro[start:start+610]) or (
                day.strftime("%B") not in intro[start:start+610]):
            raise ValueError("Unexpected minutes heading for " + m)
        result.append(observation(m,t,url,raw,dictionary))
    if feed_error and len(result)==len(rows):
        raise RuntimeError("Unable to cross-check the release feed") from feed_error
    validate(result)
    return result


def save(rows, path=OUT):
    validate(rows)
    tmp = path.with_suffix(".json.tmp")
    lines = (json.dumps(row, separators=(",",":")) for row in rows)
    tmp.write_bytes(("[\n" + ",\n".join(lines) + "\n]\n").encode())
    tmp.replace(path)


if __name__ == "__main__":
    previous = json.loads(OUT.read_bytes())
    current = refresh(previous)
    if current != previous:
        save(current, candidate(OUT))
    print("Verified", len(current), "releases through", current[-1]["release"])
