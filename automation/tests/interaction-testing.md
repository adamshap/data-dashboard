# Contextual Chart Genie regression tests

`interaction_cases.cjs` deterministically generates four-turn conversations with
independently specified expected series, chart edits and clarifications. The full
cohort contains 2.5 million distinct conversations (10 million contextual request
steps), with repeated short utterances used in different chart contexts. It is
synthetic coverage, not a measurement of real users' success rates.

Run the complete grammar/model check:

```sh
node --max-old-space-size=8192 automation/tests/check_interactions.mjs 2500000 interaction-report.json
```

The report separates correct requests, clarifications, misses and downstream
turns blocked by a miss. It records distinct utterances and a SHA-256 of the full
ordered cohort. The existing private engine stress workflow runs this check in
the background; publication runs a 5,000-conversation sample.

Exercise the actual command form, rendered data and retained calculations:

```sh
node automation/tests/emit_interaction_cases.cjs interaction-cases
python automation/tests/check_interactions_browser.py --channel chrome --cases interaction-cases/browser-cases.json --output interaction-browser.jsonl
python automation/tests/check_interactions_browser.py --channel chrome --aliases --cases interaction-cases/aliases.json --output interaction-aliases.jsonl
```

The browser set has 640 conversations and 192 reviewed variable names. It checks
scatter-to-line/bar transitions, presets, adding series, existing detrends,
anchored growth, normalization, projected pretrends and unchanged numeric values
when adding a series with a different frequency. Ambiguous fragments and a
three-series scatter without an X choice must clarify without changing the chart.
`--site PATH` checks a packaged candidate; `--release RELEASE` waits for the live
deployment. `--viewport mobile` checks mobile. Outputs are append/resume files;
use a new output filename when source changes. Publication checks 21 regression
conversations before deploy and on live desktop and mobile afterward.

The model runner does not render ten million charts. Browser replay is a separate,
smaller integration test and must be reported separately. Both use rules only.

## Separate second cohort

`interaction_round2_cases.cjs` uses a different set of ten conversation families:
growth annualization toggles, smoothing, residualization, axis limits/fonts/reset,
scatter-axis changes and regression, targets/gridlines, title resets on new charts,
polynomial fits/dot colors, relative means and smoothing, and removal/undo. It
includes 24 additional indicators and 128 reviewed names. Quarterly indicators
are tested as comparisons and added variables; arbitrary monthly windows use
monthly source data.

```sh
node --max-old-space-size=8192 automation/tests/check_interactions_round2.mjs 2500000 round2.json
node automation/tests/check_interaction_cohort_overlap.cjs 2500000 overlap.json
node automation/tests/emit_interaction_round2.cjs round2-cases
python automation/tests/check_interactions_browser.py --channel chrome --cases round2-cases/browser-cases.json --output round2-browser.jsonl
```

The overlap check compares complete four-turn request texts against the original
2.5-million-conversation cohort. The second corpus has its own hash and outcome
report. The browser checks also verify regression lines actually render, numerical
samples survive additions, targets change rather than multiply, and undo restores
the removed series. Publication runs 30 of these conversations before deployment
and on live desktop/mobile; the background stress job runs both complete corpora.
