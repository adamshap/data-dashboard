# FOMC minutes reaction-function experiment

This is an offline challenger, not a replacement for the published AI Generated
reading. No live inputs, models, forecast targets, dictionary scores, historic
assets, workflow schedules or frontend behavior are changed.

## Design

The published model uses word/bigram features from five archived quotes and a
forward guidance feature. The challenger retains all of those features, adding
five signed incremental predictors: clause-level forward rate guidance,
inflation, labor, financial restraint and neutral-rate assessments. Each added
feature is the strongest weighted hawkish signal minus the strongest weighted
dovish signal for that topic. No mention is not a directional view; a neutral
assessment does not get a positive score by default. The strongest evidence
rather than a sum limits the influence of repetition. The weights are heuristic
confidence/breadth weights, not estimates of actual participant counts. Conditional
views receive discounts. Unattributed, staff and external views are screened.
The explicit absence of restraint is distinguished from tight financial conditions.

Two comparisons use the identical published word features and labels. The first
uses the archived five quotes exclusively. The second also looks through the
verified official minutes for a strong quote of either sign in each of the four
additional topics, preserving the original five for guidance and word features.
The historical AI readers saw only the five original excerpts. Their labels are
therefore an imperfect benchmark for the extra information in the complete minutes.
The model minimizes the existing unit-penalty ridge objective, keeping vocabulary,
IDF and label training inside each fold. No market response is a training feature
or target. Each score is clipped to the existing -2 to +2 range. Optional detail
CSVs show the five **incremental** fitted contributions, not a decomposition of
the entire candidate score, along with the legacy and candidate scores.

## Reproduce

From a checkout with the normal FOMC Python dependencies (NumPy and lxml):

```sh
python tools/fomc_reaction_experiment.py
python -m unittest discover -s tools -p 'test_fomc_reaction_experiment.py'
```

For broader coverage and market validation, retrieve the public [US Monetary
Policy Event-Study Database](https://www.frbsf.org/research-and-insights/data-and-indicators/us-monetary-policy-event-study-database/)
workbook (USMPD.xlsx, updated December 10, 2026 for this run). Install `openpyxl`
for the optional workbook reader. Use scratch paths outside the repository:

```sh
python tools/fomc_reaction_experiment.py --full-cache /tmp/fomc-text \
  --event-workbook /tmp/USMPD.xlsx --details-dir /tmp/fomc-results
```

The full-text cache uses only official Board documents. It verifies dictionary
pair counts and the exact archived quotes against each extracted discussion;
four early meetings require removing the obsolete `Return to top ` navigation
prefix when checking the quotes. The original reader evidence is not modified.
A missing document or disagreement aborts the full-panel evaluation; it is never
silently replaced. The market workbook is not committed. The run used SHA-256
`5feac163a18b67d403b65007df31ee17d4e99c5d05d823f828908bb74b265bae`.

The leave-year-out comparison mirrors the existing retrospective benchmark.
The chronological comparison uses only earlier meeting years and releases that
predate the first test release of each year, requiring at least 60 training
meetings. The calendar-year block bootstrap describes paired RMSE differences;
its intervals are exploratory because the feature rules were developed using
historical text. Neither protocol is a genuinely independent prospective test.

For market validation, match the `Minutes` sheet by publication date, use `ED4`
(quarter-four money-market futures rate change) and `UST2Y` (two-year Treasury
rate change), and correlate with the difference in scores from the previous
minutes under the same fitted model. Changes in tone are only a proxy for news
relative to expectations; the comparison is not a causal or forecast test.

## Results (1993–2026 panel)

| Protocol | Evidence | N | Legacy correlation | Candidate correlation | Legacy RMSE | Candidate RMSE | Legacy MAE | Candidate MAE |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Leave year out | Five original quotes | 272 | 0.7163 | 0.7264 | 0.7047 | 0.6940 | 0.5247 | 0.5047 |
| Leave year out | Expanded topics | 272 | 0.7163 | 0.7292 | 0.7047 | 0.6911 | 0.5247 | 0.5048 |
| Past only (2001–2026) | Five original quotes | 208 | 0.7466 | 0.7482 | 0.7769 | 0.7637 | 0.6028 | 0.5807 |
| Past only (2001–2026) | Expanded topics | 208 | 0.7466 | 0.7455 | 0.7769 | 0.7626 | 0.6028 | 0.5849 |

For expanded topics, candidate-minus-legacy RMSE year-block bootstrap 95%
intervals were [-0.0376, 0.0117] (leave year out) and [-0.0333, 0.0092]
(past only). Both include zero, and the past-only correlation does not improve.

Market results, chronological folds, 203 matched minutes releases:

| Outcome | Baseline tone change correlation | Five-quote candidate | Expanded-topic candidate |
|---|---:|---:|---:|
| ED4 | -0.0169 | -0.0110 | -0.0143 |
| UST2Y | 0.0057 | 0.0052 | 0.0052 |

There is no materially improved market association or clear independent
performance gain. Keep this as a research challenger. A future evaluation
should use new reader labels based on the full discussion, and a genuinely
unseen release sample. Do not replace or silently backfill the published series
on the strength of these results alone. Statements, press conferences and speeches
were not separately validated; none of their scoring rules are altered here.
