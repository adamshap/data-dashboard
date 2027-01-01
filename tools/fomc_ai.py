"""Replicate the EconHeatmap AI tone model from the published readers and excerpts."""
import os

# Make the small solves reproducible across machines.
for key in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[key] = "1"

from collections import Counter
from datetime import date
from functools import lru_cache
import json
import hashlib
from pathlib import Path
import re
import csv
import traceback
import numpy as np

import fomc_features as features
import update_fomc_tone as minutes
import update_fomc_press as press
import update_fomc_statements as statements

ASSETS = Path(__file__).resolve().parents[1] / "assets"
SOURCES = {"minutes": (minutes, "M"), "statement": (statements, "S"), "press": (press, "C")}
READERS = ASSETS / "fomc-readers.json"
FILES = {source: ASSETS / f"fomc-ai-{source}.json" for source in SOURCES}
LABEL_KEYS = ("meeting", "release", "source", "chair", "preliminary", "speaker", "bank", "title", "pdf", "transcript")
END = "2026-12-09"


def read(path):
    return json.loads(path.read_bytes())


def identity(record):
    return {k: record[k] for k in LABEL_KEYS if k in record}


def extract(source, record, raw):
    """Verify that we read the same public document as the dictionary job."""
    url = record["source"]
    day = date.fromisoformat(record["meeting"])
    dictionary = minutes.load()
    if source == "press":
        pages = press.extract(raw)
        check = press.observation(day, url, pages, dictionary)
        body = " ".join(press.chair_turns(pages, day)[1])
    elif source == "statement":
        check = statements.observation(url, raw, dictionary)
        body = statements.statement(raw, day)
    elif source == "minutes":
        check = minutes.observation(record["meeting"], record["release"], url, raw, dictionary)
        body = minutes.minutes(raw)
    else:
        raise ValueError("Unknown source")
    if check != record:
        raise ValueError("Document differs from verified dictionary vintage " + url)
    return features.select(body, SOURCES[source][1], 5)


def vintage(row):
    return hashlib.sha256(json.dumps(row, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def evidence(source, records, previous, fetcher=minutes.fetch, *, published=None, errors=None, retained=None):
    prior = {r["meeting"]: r for r in previous}
    result = []
    for row in records:
        old = prior.get(row["meeting"])
        baseline = (published or {}).get(row["meeting"])
        # Legacy AI rows have no fingerprint. Only trust the matching, already
        # published dictionary vintage when evaluating a staged candidate.
        same = old and identity(old) == identity(row) and (
            old["vintage"] == vintage(row) if "vintage" in old else baseline == row)
        if same and not row.get("preliminary"):
            result.append(old)
            continue
        try:
            excerpts = extract(source, row, fetcher(row["source"]))
            predictors(source, tuple(excerpts))
        except Exception as error:
            if errors is None:
                raise
            errors.append(f"{source} {row['meeting']}: {error}")
            if old and baseline and identity(old) == identity(baseline) and (
                    "vintage" not in old or old["vintage"] == vintage(baseline)):
                result.append(old)
                if retained is not None:
                    retained.add(row["meeting"])
            continue
        result.append({**identity(row), "vintage": vintage(row), "excerpts": excerpts})
    return result


@lru_cache(maxsize=2048)
def policy_evidence(source, excerpts):
    rejected = []
    hits = [hit for j, s in enumerate(excerpts) for hit in features.emit(s, source, j, rejected)]
    return hits, rejected


def featured_quote(source, excerpts, guidance, value):
    """Point to one illustrative source sentence, without changing the score."""
    hits, rejected = policy_evidence(source, tuple(excerpts))
    if not hits and len(rejected) == 1:
        i, sign = rejected[0]
        if "?" not in excerpts[i]:
            return {"index": i, "topic": "noHike" if sign > 0 else "noCut"}
    if abs(value) < .005 or guidance*value <= 0 or abs(guidance) < abs(value)/2:
        return None
    topic = "rates" if any(h.topic == "rates" for h in hits) else "assets"
    strength = features.best(hits)[topic, 1 if guidance > 0 else -1]
    candidates = [h for h in hits if h.topic == topic and h.sign*guidance > 0 and h.strength == strength
                  and "?" not in h.text and not any(i == h.sentence for i, _ in rejected)
                  and not any(k.sentence == h.sentence and k.sign != h.sign for k in hits)]
    if candidates:
        hit = min(candidates, key=lambda h: len(h.text))
        return {"index": hit.sentence, "topic": topic}
    return None


@lru_cache(maxsize=2048)
def predictors(source, excerpts):
    if not 1 <= len(excerpts) <= 5 or any(not isinstance(s, str) or not 35 <= len(s) <= 650 for s in excerpts):
        raise ValueError("Incomplete or malformed AI evidence")
    if source == "speech":
        guidance = features.speech_signal(excerpts)[0] or 0.
    else:
        hits, _ = policy_evidence(source, excerpts)
        guidance = features.stance(features.best(hits))
    words = Counter()
    for s in excerpts:
        tokens = re.findall("[a-z]+", s.lower())
        words.update(tokens)
        words.update(a+" "+b for a, b in zip(tokens, tokens[1:]))
    return words, guidance


def matrix(examples, vocab, idf):
    x = np.zeros((len(examples), len(vocab)+2))
    for i, (counts, guidance) in enumerate(examples):
        for token, n in counts.items():
            if token in vocab:
                x[i, vocab[token]] = n
        x[i, -2:] = (guidance, 1.)
    terms = x[:, :-2]
    terms[:] = np.log1p(terms) * idf
    norm = np.linalg.norm(terms, axis=1, keepdims=True)
    if np.any(norm == 0):
        raise ValueError("No recognized language in policy excerpts")
    terms /= norm
    return x


def fit(examples, targets):
    """Unit-penalty ridge in the dual, including the guidance signal and constant."""
    freq = Counter(word for words, _ in examples for word in words)
    vocab = {w: i for i, w in enumerate(sorted(w for w, n in freq.items() if 3 <= n <= .8*len(examples)))}
    idf = np.log((1+len(examples))/np.array([1+freq[w] for w in vocab]))
    x = matrix(examples, vocab, idf)
    coef = x.T @ np.linalg.solve(x @ x.T + np.eye(len(x)), targets)
    return vocab, idf, coef


def training(minutes_rows, labels):
    if len(labels) != 272 or labels[-1]["meeting"] != END:
        raise ValueError("The training panel must remain fixed")
    rows = {r["meeting"]: r for r in minutes_rows}
    sample = {}
    for row in labels:
        day, votes = row["meeting"], row["votes"]
        if (day in sample or identity(rows[day]) != identity(row) or len(votes) != 6
                or any(type(v) is not int or abs(v) > 2 for v in votes)):
            raise ValueError("Invalid reader ratings or dates")
        sample[day] = predictors("minutes", tuple(rows[day]["excerpts"])), sum(votes)/6
    return sample


def train(sample, exclude=None):
    selected = [v for day, v in sample.items() if day[:4] != exclude]
    examples, targets = zip(*selected)
    return fit(examples, targets)


def score(source, rows, model):
    groups = {}
    # Omit the entire meeting year, including for statements and conferences.
    # Future releases always use the same fixed 272-meeting training panel.
    for i, row in enumerate(rows):
        day = row["meeting"]
        groups.setdefault(day[:4] if day <= END else None, []).append(i)
    out = [None]*len(rows)
    for year, indices in groups.items():
        vocab, idf, coef = model(year)
        examples = [predictors(source, tuple(rows[i]["excerpts"])) for i in indices]
        x = matrix(examples, vocab, idf)
        parts = np.column_stack((x[:, :-2] @ coef[:-2], x[:, -2:] * coef[-2:]))
        if not np.isfinite(parts).all():
            raise ValueError("Nonfinite AI result")
        for i, terms in zip(indices, parts):
            r = rows[i]
            # Publish all three additive components, including the intercept.
            numbers = [round(float(n), 6) for n in terms]
            value = round(max(-2., min(2., sum(numbers))), 6)
            out[i] = {**identity(r), "value": value, "parts": numbers, "excerpts": r["excerpts"]}
            if "vintage" in r:
                out[i]["vintage"] = r["vintage"]
            if source == "speech":
                signal, focus = features.speech_signal(r["excerpts"])
                if signal is None or (signal and signal * value <= 0):
                    out[i].update(value=None, parts=[None]*3)
                    continue
                if not signal:  # Explicit preference for unchanged rates.
                    out[i].update(value=0., parts=[0.]*3)
            else:
                focus = featured_quote(source, r["excerpts"], numbers[1], value)
            if focus is not None:
                out[i]["focus"] = focus
    return out


def save(rows, path):
    body = "[\n" + ",\n".join(json.dumps(r, separators=(",", ":"), ensure_ascii=False) for r in rows) + "\n]\n"
    tmp = path.with_suffix(".json.tmp")
    tmp.write_bytes(body.encode())
    tmp.replace(path)


def weights(year=None):
    """Emit full precision coefficients and IDF weights for independent calculations."""
    import sys
    sample = training(read(FILES["minutes"]), read(READERS))
    vocab, idf, coef = train(sample, year)
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(["Predictor", "IDF", "Coefficient"])
    for word, i in vocab.items():
        writer.writerow([word, float(idf[i]), float(coef[i])])
    writer.writerow(["[guidance]", "", float(coef[-2])])
    writer.writerow(["[intercept]", "", float(coef[-1])])


def run(refresh=False):
    previous = {src: read(path) for src, path in FILES.items()}
    sample = training(previous["minutes"], read(READERS))
    model = lru_cache(maxsize=None)(lambda year: train(sample, year))
    errors = []
    for src, (adapter, _) in SOURCES.items():
        try:
            published = read(adapter.OUT)
            adapter.validate(published)
            path = minutes.candidate(adapter.OUT)
            staged = refresh and path != adapter.OUT and path.exists()
            records = read(path) if staged else published
            adapter.validate(records)
            old = previous[src]
            baseline = {r["meeting"]: r for r in published}
            by_day = {r["meeting"]: r for r in records}
            if not refresh:
                inputs = old
            else:
                if not baseline.keys() <= by_day.keys():
                    raise ValueError("Candidate dropped a published document")
                retained = set()
                inputs = evidence(src, records, old, published=baseline, errors=errors, retained=retained)
                if staged:
                    # Keep both halves of failed revisions. Never drop existing
                    # releases or skip a gap in the append-only minutes series.
                    accepted = {r["meeting"] for r in inputs}
                    if not baseline.keys() <= accepted or (src == "minutes" and accepted != by_day.keys()):
                        raise ValueError("Incomplete evidence for " + src)
                    records = [baseline[day] if day in retained else doc
                               for day, doc in by_day.items() if day in accepted]
                    adapter.validate(records)
            if (list(map(identity, inputs)) != list(map(identity, records)) or
                    any("vintage" in r and r["vintage"] != vintage(doc)
                        for r, doc in zip(inputs, records))):
                raise ValueError("AI and Fed vintages differ")
            result = score(src, inputs, model)
            if not result or [r["meeting"] for r in result] != sorted({r["meeting"] for r in result}):
                raise ValueError("Incomplete or unordered scores")
            if any("value" in row and row != scored for row, scored in zip(inputs, result)):
                raise ValueError("Existing scores do not reproduce")
            if result != old:
                if not refresh:
                    raise ValueError("Published scores do not reproduce")
                save(result, FILES[src])
            if staged and records != published:
                adapter.save(records)
            print(src, len(result), "verified through", result[-1].get("release", result[-1]["meeting"]))
        except Exception:
            traceback.print_exc()
            errors.append(src)
    # Run the full historical check during replication and CI. New speeches
    # are collected separately so this cannot delay a meeting-day refresh.
    if not refresh:
        import fed_speeches
        fed_speeches.replay(model)
    if errors:
        raise RuntimeError("AI scoring failed for " + ", ".join(errors))


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--refresh", action="store_true", help="Check for unscored Fed releases and save updates")
    mode.add_argument("--weights", metavar="YEAR", choices=["full"]+[str(i) for i in range(1993,2027)],
                      help="Print the model for the specified historical year or 'full' for new releases")
    args = parser.parse_args()
    if args.weights:
        weights(None if args.weights == "full" else args.weights)
    else:
        run(args.refresh)
