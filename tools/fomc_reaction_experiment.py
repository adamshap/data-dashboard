"""Offline candidate for FOMC minutes tone. No production writes.

Evaluate incremental, participant-attributed reaction-function features against
unchanged historical quotes and reader labels. Full-text selection is separate
because the original reader panel saw only five sentences per meeting.
"""
from __future__ import annotations

import argparse
import csv
from dataclasses import dataclass
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import json
import re
from pathlib import Path

import fomc_ai as ai
import fomc_features as old
import update_fomc_tone as minutes
import numpy as np

TOPICS = ('guidance', 'inflation', 'labor', 'financial', 'neutral')
GROUP = (r'(?:(?P<quant>almost all|nearly all|virtually all|all but (?:one|two)|'
         r'a vast majority of|a majority of|a substantial majority of|most|many|'
         r'a number of|several|some|a few|few|a couple of|two|one|a single|no|all)\s+(?:of\s+)?(?:the\s+)?'
         r'(?P<people>participants|members|policymakers|participant|member|policymaker)\b|'
         r'(?P<collective>participants generally|members generally|the participants|the members|'
         r'participants|members|policymakers|the committee|the fomc)\b)')
WEIGHTS = {'all': 1., 'almost all': .9, 'nearly all': .9, 'virtually all': .9,
           'all but one': .9, 'all but two': .85, 'a vast majority of': .85,
           'a substantial majority of': .8, 'most': .75, 'a majority of': .65,
           'many': .6, 'a number of': .5, 'several': .4, 'some': .35,
           'a few': .2, 'few': .2, 'a couple of': .1, 'two': .1,
           'one': .05, 'a single': .05, 'no': 0.}
# Only a new explicit subject starts a different attribution. Contrast clauses
# otherwise inherit the local subject rather than borrowing a later quantifier.
SUBJECT = GROUP.replace('?P<quant>', '?:').replace('?P<people>', '?:').replace('?P<collective>', '?:')
SPLIT = re.compile(r'(?:;\s*|,?\s+\b(?:and|but|while|whereas|although|however)\b,?\s+)(?='
                   + SUBJECT + r'|(?:the )?staff\b|market participants\b)', re.I)
ATTR = re.compile(GROUP, re.I)
NOT_VIEWS = re.compile(r'\b(?:staff (?:forecast|project|outlook|assess|review|expect|judge)\w*|'
                       r'the staff|market participants|market contacts|survey respondents|'
                       r'investors|foreign central banks|private forecasters)\b', re.I)
REPORTING = re.compile(r'\b(?:noted|observed|judged|expected|thought|saw|viewed|assessed|'
                       r'believed|considered|indicated|argued|expressed|emphasized|agreed|anticipated|'
                       r'commented|suggested|remarked|were concerned|stressed|estimated|reported|'
                       r'pointed|highlighted|stated|recognized|concluded|preferred|favored|supported)\b', re.I)
# Deliberately narrow patterns: an isolated word such as inflation, strong or
# restrictive is not directional evidence. Interpret signs as policy pressure,
# conditional on the other objectives, not as observed policy actions.
PATTERNS = {
    'inflation': (
        r'(?:progress (?:on|toward|in) (?:lowering|reducing|bringing down|returning) inflation.{0,65}(?:stall\w*|slow\w*|halt\w*)|disinflation.{0,30}(?:stall\w*|slow\w*)|inflation.{0,45}(?:above (?:the |its )?(?:2 percent|two percent|target|objective)|remain\w* elevated|more widespread|persisten\w*|reaccelerat\w*|too high|higher than expected)|(?:upside risks? to (?:the )?inflation|risks? (?:to|around) (?:the |their )?inflation.{0,40}(?:upside|tilted upward)|inflation risks?.{0,40}(?:upside|tilted upward)|price pressures.{0,35}(?:persistent|more widespread))|(?:inflation|price) pressures.{0,30}(?:persist\w*|intensif\w*|continue|increase\w*))',
        r'(?:inflation.{0,45}(?:below (?:the |its )?(?:2 percent|two percent|target|objective)|lower than expected|declin\w* faster|eas\w* faster)|(?:downside risks? to (?:the )?inflation|risks? (?:to|around) (?:the |their )?inflation.{0,40}downside|inflation risks?.{0,40}downside)|(?:inflation|price) pressures.{0,30}(?:abating|easing|diminishing)|(?:further|continued|substantial|meaningful) progress (?:on|toward|in) (?:lowering|reducing|returning) inflation)'),
    'labor': (
        r'(?:labor market.{0,45}(?:tight\b|tighten\w*|firm\w* modestly|overheat\w*|beyond maximum employment)|(?:upside risks? to employment|labor demand.{0,35}exceed\w* supply))',
        r'(?:labor market.{0,42}(?:weaken\w*|deteriorat\w*|soften\w*|slack)|unemployment.{0,35}(?:ris\w* sharply|above.{0,15}(?:natural|longer.run))|(?:downside risks? to employment|risks? to (?:the )?(?:employment|labor market).{0,32}downside))'),
    'financial': (
        r'(?:financial conditions.{0,100}(?:not restrain\w*|not restrictive|insufficiently restrictive|too accommodative|eas\w* significantly|loosen\w* significantly)|(?:not sufficiently|insufficiently) restrictive (?:policy|stance))',
        r'(?:financial conditions.{0,55}(?:overly restrictive|too restrictive|overly tight|tighten\w* significantly|restrictive enough)|(?:overly|too) restrictive (?:policy|stance))'),
    'neutral': (
        r'(?:(?:higher|raise\w*|increas\w*) .{0,42}(?:neutral|longer.run neutral|natural) (?:interest )?rate|(?:neutral|natural) (?:interest )?rate.{0,45}(?:higher|risen|increased|above earlier estimates))',
        r'(?:(?:lower|reduc\w*|decreas\w*) .{0,42}(?:neutral|longer.run neutral|natural) (?:interest )?rate|(?:neutral|natural) (?:interest )?rate.{0,45}(?:lower|fallen|decreased|below earlier estimates))'),
}
PATTERNS = {topic: tuple(re.compile(r'\b' + p + r'\b', re.I) for p in pair)
            for topic, pair in PATTERNS.items()}
CONDITIONAL = re.compile(r'\b(?:if|unless|in the event|could|might|may|scenario|possibility)\b', re.I)
NEGATION = re.compile(r'\b(?:not|no longer|unlikely to|did not|without)\b(?:\s+\w+){0,4}\s*$', re.I)


@dataclass(frozen=True)
class Signal:
    topic: str
    sign: int
    weight: float
    sentence: str


def attributed_clauses(sentence):
    """Conservative attribution. Unresolved pronouns and external forecasts abstain."""
    if '?' in sentence:
        return
    weight = None
    for part in SPLIT.split(sentence):
        t = ' '.join(part.lower().replace('’', "'").split())
        if not t:
            continue
        if NOT_VIEWS.search(t):
            weight = None
            continue
        m = ATTR.search(t)
        if m:
            if re.search(r'\b(?:of those|among those|of the)\s*$', t[:m.start()]):
                weight = None
                continue
            # Prevent incidental references to other participants from becoming speakers.
            if (m.start() > 40 and not (m.start() < 150 and t[:m.start()].rstrip().endswith(','))) or not REPORTING.search(t[m.end():]):
                weight = None
                continue
            q = m['quant']
            weight = WEIGHTS[q] if q else (.8 if 'generally' in m['collective'] else .7)
        if weight:
            yield t, weight


def signals(excerpts):
    out = []
    for sentence in excerpts:
        for clause, breadth in attributed_clauses(sentence):
            # Apply the legacy direction and conditional screens to each local view.
            # The old breadth is undone because its granularity differs.
            clean = old.clean(clause)
            for hit in old.emit(clause, 'minutes', 0):
                if hit.topic == 'rates':
                    out.append(Signal('guidance', hit.sign, hit.strength / old.broad(clean) * breadth, sentence))
            discount = .5 if CONDITIONAL.search(clause) else 1.
            for topic, (hawk, dove) in PATTERNS.items():
                for sign, pattern in ((1, hawk), (-1, dove)):
                    for match in pattern.finditer(clause):
                        if NEGATION.search(clause[:match.start()]):
                            continue
                        # Negated inflation/labor/neutral phrases are not positive
                        # evidence. Explicit lack of financial restraint is itself
                        # the hawkish proposition; keep that specific construction.
                        if re.search(r'\b(?:not|no longer|unlikely to)\b', match[0]) and not (
                                topic == 'financial' and sign == 1 and re.search(r'\bnot (?:restrain|restrictive)', match[0])):
                            continue
                        out.append(Signal(topic, sign, breadth * discount, sentence))
    return out


def components(excerpts):
    evidence = signals(excerpts)
    # Maximal evidence avoids counting repeated views as additional voters.
    return np.array([max((s.weight for s in evidence if s.topic == topic and s.sign == 1), default=0.) -
                     max((s.weight for s in evidence if s.topic == topic and s.sign == -1), default=0.)
                     for topic in TOPICS])


def select_full_text(body, limit=15, guidance_excerpts=None):
    """Preserve original guidance quotes; add up to two distinct quotes per topic.

    Not used in the historical comparison unless equivalent official bodies are
    available, since the reader labels were based on the original five quotes.
    """
    if limit < 5:
        raise ValueError('limit must be at least five')
    keep = list(old.select(body, 'M', 5) if guidance_excerpts is None else guidance_excerpts)
    evidence = signals(s for s in old.sentences(body) if 35 <= len(s) <= 650)
    for topic in TOPICS[1:]:
        for sign in (1, -1):
            candidates = sorted((s for s in evidence if s.topic == topic and s.sign == sign),
                                key=lambda s: -s.weight)
            if candidates and candidates[0].sentence not in keep and len(keep) < limit:
                keep.append(candidates[0].sentence)
    return keep


def load_bodies(rows, labels, cache):
    """Fetch public Fed text; fail closed on missing/mismatched panel vintage."""
    cache.mkdir(parents=True, exist_ok=True)
    docs = {r['meeting']: r for r in ai.read(minutes.OUT)}
    minutes.validate(list(docs.values()))
    dictionary = minutes.load()
    by_day = {r['meeting']: r for r in rows}

    def verify(day, body):
        doc = docs[day]
        _, h, d, matches = minutes.score(body, dictionary)
        counts = Counter((x['side'], x['term'], x['modifier']) for x in matches)
        pairs = [[k[1], k[2], n if k[0] == 'hawk' else -n] for k, n in counts.most_common()]
        # Four early archived quotes include the site's removed navigation label.
        # Compare after removing that exact label; retain the original training quotes.
        archived = [q.removeprefix('Return to top ') for q in by_day[day]['excerpts']]
        if (h, d, pairs) != (doc['h'], doc['d'], doc['pairs']) or not all(q in body for q in archived):
            raise ValueError('Minutes vintage does not match archived evidence: ' + day)

    def one(label):
        day = label['meeting']
        doc = docs[day]
        if ai.identity(doc) != ai.identity(label):
            raise ValueError('Panel identity mismatch: ' + day)
        path = cache / (day + '.json')
        if path.exists():
            cached = json.loads(path.read_text())
            if cached['meeting'] != day:
                raise ValueError('Cache date mismatch: ' + day)
            body = cached['body']
        else:
            body = minutes.minutes(minutes.fetch(doc['source']))
        verify(day, body)
        if not path.exists():
            path.write_text(json.dumps({'meeting': day, 'body': body}), encoding='utf-8')
        return day, body

    with ThreadPoolExecutor(max_workers=6) as pool:
        return dict(pool.map(one, labels))


def fit_predict(train, test, y, extra_train, extra_test):
    # Fit baseline and candidate with exactly the same vocabulary/IDF and penalty.
    vocab, idf, coef = ai.fit(train, y)
    xtr, xte = ai.matrix(train, vocab, idf), ai.matrix(test, vocab, idf)
    base = np.clip(xte @ coef, -2, 2)
    # Keep the existing model's guidance in the baseline; append the candidate
    # signals, including clause-local guidance, on their signed [-1,1] scale.
    xtr = np.column_stack((xtr, extra_train))
    xte = np.column_stack((xte, extra_test))
    beta = xtr.T @ np.linalg.solve(xtr @ xtr.T + np.eye(len(xtr)), y)
    candidate = np.clip(xte @ beta, -2, 2)
    return base, candidate, xte[:, -len(TOPICS):] * beta[-len(TOPICS):]


def metrics(y, p):
    return {'n': len(y), 'correlation': float(np.corrcoef(y, p)[0, 1]),
            'rmse': float(np.sqrt(np.mean((y-p)**2))), 'mae': float(np.mean(abs(y-p)))}


def backtest(rows, labels, chronological=False, bodies=None):
    sample = ai.training(rows, labels)
    by_day = {r['meeting']: r for r in rows}
    days = sorted(sample)
    examples = [sample[d][0] for d in days]
    target = np.array([sample[d][1] for d in days])
    if bodies is not None and set(days) != set(bodies):
        raise ValueError('Full-text evaluation requires all panel documents')
    extras = np.array([components(by_day[d]['excerpts'] if bodies is None else select_full_text(bodies[d], guidance_excerpts=by_day[d]['excerpts'])) for d in days])
    result = []
    for year in sorted({d[:4] for d in days}):
        train = [i for i, d in enumerate(days) if (d[:4] < year if chronological else d[:4] != year)]
        test = [i for i, d in enumerate(days) if d[:4] == year]
        if chronological:
            first_release = min(by_day[days[i]]['release'] for i in test)
            train = [i for i in train if by_day[days[i]]['release'] < first_release]
        if len(train) < 60:
            continue
        paired = [max(0, i-1) for i in test]
        scoring = test + paired
        b, c, attribution = fit_predict([examples[i] for i in train], [examples[i] for i in scoring],
                                        target[train], extras[train], extras[scoring])
        n = len(test)
        for j, (i, baseline, candidate, parts) in enumerate(zip(test, b, c, attribution)):
            result.append({'meeting': days[i], 'release': by_day[days[i]]['release'],
                           'target': float(target[i]), 'baseline': float(baseline), 'candidate': float(candidate),
                           'baseline_change': float(baseline-b[n+j]) if i else None,
                           'candidate_change': float(candidate-c[n+j]) if i else None,
                           **{topic: float(v) for topic, v in zip(TOPICS, parts)}})
    return result


def summarize(result):
    y = np.array([r['target'] for r in result])
    summary = {key: metrics(y, np.array([r[key] for r in result])) for key in ('baseline', 'candidate')}
    # Paired year-block bootstrap, preserving within-year dependence. Exploratory,
    # not an independent significance test after feature development.
    years = sorted({r['meeting'][:4] for r in result})
    blocks = [np.array([i for i, r in enumerate(result) if r['meeting'].startswith(year)]) for year in years]
    b = np.array([r['baseline'] for r in result]); c = np.array([r['candidate'] for r in result])
    rng = np.random.default_rng(2027)
    delta = []
    for _ in range(2000):
        idx = np.concatenate([blocks[i] for i in rng.integers(len(blocks), size=len(blocks))])
        delta.append(np.sqrt(np.mean((y[idx]-c[idx])**2))-np.sqrt(np.mean((y[idx]-b[idx])**2)))
    summary['rmse_difference_year_bootstrap_95'] = [float(v) for v in np.quantile(delta, [.025,.975])]
    return summary


def market_check(result, path, column):
    """Optional user-supplied CSV: release date ISO, signed rate *change*, not level.

    Use minutes-release event windows only. Change in tone relative to preceding
    minutes is a crude news proxy, not a measure of unexpected policy news.
    Do not use market outcomes in estimation or choose models by this result.
    """
    with path.open(newline='', encoding='utf-8-sig') as f:
        changes = {}
        for r in csv.DictReader(f):
            d = r['release']
            if d in changes:
                raise ValueError('Duplicate minutes release in event file: ' + d)
            if r[column].strip():
                v = float(r[column])
                if not np.isfinite(v):
                    raise ValueError('Nonfinite event data')
                changes[d] = v
    return market_metrics(result, changes)


def market_metrics(result, changes):
    joined = [(r, changes[r['release']]) for r in result if r['release'] in changes and r['baseline_change'] is not None]
    if len(joined) < 20:
        raise ValueError('Too few matching minutes-release events')
    return {'n': len(joined), **{k: float(np.corrcoef([r[k+'_change'] for r,v in joined],
                                                    [v for r,v in joined])[0,1])
                                for k in ('baseline', 'candidate')}}


def event_workbook(path, column):
    # Optional dependency; the reader backtest requires only the existing packages.
    from openpyxl import load_workbook
    with path.open('rb') as f:
        book = load_workbook(f, read_only=True, data_only=True)
        try:
            rows = book['Minutes'].values
            header = next(rows)
            day_idx, value_idx = header.index('Date'), header.index(column)
            changes = {}
            for row in rows:
                if row[day_idx] is None or row[value_idx] is None:
                    continue
                date = row[day_idx].date().isoformat()
                value = float(row[value_idx])
                if date in changes or not np.isfinite(value):
                    raise ValueError('Duplicate or invalid event: ' + date)
                changes[date] = value
            return changes
        finally:
            book.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--event-csv', type=Path)
    parser.add_argument('--event-column', default='rate_change')
    parser.add_argument('--event-workbook', type=Path, help='USMPD workbook, Minutes sheet only')
    parser.add_argument('--full-cache', type=Path, help='Verify/fetch all official minutes; use broader topic quotes')
    parser.add_argument('--details-dir', type=Path, help='Optional directory outside the dashboard for per-meeting research CSVs')
    args = parser.parse_args()
    rows, labels = ai.read(ai.FILES['minutes']), ai.read(ai.READERS)
    bodies = load_bodies(rows, labels, args.full_cache) if args.full_cache else None
    for evidence in ([None, bodies] if bodies is not None else [None]):
        for chronological in (False, True):
            result = backtest(rows, labels, chronological, evidence)
            summary = summarize(result)
            if args.details_dir:
                args.details_dir.mkdir(parents=True, exist_ok=True)
                name = ('full' if evidence is not None else 'quotes') + ('-past-only.csv' if chronological else '-leave-year-out.csv')
                with (args.details_dir / name).open('w', newline='', encoding='utf-8') as f:
                    writer = csv.DictWriter(f, fieldnames=list(result[0]))
                    writer.writeheader()
                    writer.writerows(result)
            if args.event_csv and chronological:
                summary['market_tone_change_correlation'] = market_check(result, args.event_csv, args.event_column)
            if args.event_workbook and chronological:
                summary['market_tone_change_correlation'] = {column: market_metrics(result, event_workbook(args.event_workbook, column))
                                                              for column in ('ED4','UST2Y')}
            print(json.dumps({'protocol': 'past_only' if chronological else 'leave_year_out',
                              'evidence': 'full_text_topics' if evidence is not None else 'published_quotes',
                              'first': result[0]['meeting'], 'last': result[-1]['meeting'], **summary}, indent=2), flush=True)


if __name__ == '__main__':
    main()
