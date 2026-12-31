# Fast Chart Genie testing

## Shared dashboard startup

Run `node tools/check-dashboard-startup.cjs` from the dashboard root after changing
`app.js`, the data loader, or the startup tests. It checks syntax, data loading,
saved views, first paint, catalog updates and cache refresh without private inputs.
Pull requests and publication run the same command.

Run `node tools/check-dashboard-startup.cjs --install` once per clone to install
a local pre-push hook shared by linked worktrees. It checks the outgoing commit
when a push to `main` changes startup inputs, even if the working tree differs.
It leaves custom hook configurations and existing hooks alone. For an existing
hook, pass the pre-push input to `node tools/check-dashboard-startup.cjs --pre-push`.
The installed hook is a copy. When updating it, review differences against the
tracked script before replacing an existing hook.

## During a fix

When staging a local site for FOMC or full browser tests, follow
`automation/package_site.py` with `python tools/package_fomc_replication.py PATH_TO_PACKAGED_SITE`.
The FOMC cases download and open the ZIP included in each release.

1. Reproduce the failed request. Add its correct expectation to
   `chart_genie_requests.json`, including setup and follow-ups. A changed
   expectation is a changed regression, even if the request text is unchanged.
2. Run the relevant unit checks and the complete affected request group:

   ```powershell
   python automation/tests/check_chart_genie_requests_parallel.py --site PATH_TO_PACKAGED_SITE --group "scatter" --output targeted.json
   ```

   Repeat `--group` to include neighboring features. Group spelling is checked;
   an unknown group or empty selection fails rather than silently running zero cases.
3. Push after targeted checks pass. The required quick suite runs on GitHub
   before publication. For local diagnosis use the same selection with

   ```powershell
   python automation/tests/check_chart_genie_requests_parallel.py --quick --base HEAD --site PATH_TO_PACKAGED_SITE --output quick.json
   ```

   Use `HEAD` for local uncommitted changes, or an earlier commit for committed
   changes. Publication CI compares the complete push/PR change range and uses
   that same baseline again after deployment. Every feature group
   contributes a safety case. All new/edited regression cases are included,
   without a size cap, plus neighboring cases and clarification/refusal controls.
   Changed lookup modules and chart-edit code also add the complete related
   feature groups. Selection metadata records these affected groups. This is a
   useful heuristic, not a substitute for adding the exact failed regression.
   Existing renderer, interaction and direct-edit checks remain deployment gates.

## Interactive chart reviews

Run the **Interactive chart transitions** group on desktop and mobile to check
every pair of menu entries. It starts with a styled unemployment chart so
returning to the default PCE lines cannot pass by accident. The checks cover
repeated choices, switching between tools, returning to a custom date range,
and reopening selected views after reload.

For a broader review, vary the starting series, edit controls before switching,
and try keyboard and touch input. Include dates near the ends of the available
history. After fixing an issue, repeat the affected checks and try a different
sequence to look for the same failure in related tools. Report which sequences
and screen sizes were tested and distinguish local results from live checks.

## Deployment and background checks

An active publication finishes before the next one starts. Pending pushes
share one slot. The next run pins the latest main revision and compares it
with the live release, so intermediate changes are still covered.

Four runners split the pre-publication request list. Independent browser
checks use the same audited Pages artifact. Live replay uses two partitions
per viewport. Each partition reports its own selected requests and the size
of the full selection. To reproduce one partition locally, add the same
`--partitions` and zero-based `--partition` arguments to the replay command.
Omitting both runs the complete selection.

`Publish dashboard` gates publishing on unit/interaction checks and the quick
browser suite. After deployment it repeats that same selection on desktop and
mobile against the exact release marker. This verifies the actual rendered
series, not merely parser output. Each report records its selected requests.

`Chart Genie background regression` independently runs the full reviewed browser
suite and five million generated parser cases on code pushes, nightly, or manual
dispatch. After a successful publish it runs the full reviewed suite on the live
release on desktop and mobile. These large runs do not delay publishing another
fix. The engine repository also runs its broader deterministic suites separately.

## One million distinct requests

Run the additional parser checks from the dashboard root.

```powershell
node automation/tests/stress_chart_genie.mjs 1000000 variants.json --variants
```

The generator checks 204,000 state comparisons, 196,000 dated catalog codes and
600,000 requests from the standard chart and edit families. It deduplicates input
text after folding case and whitespace. Series codes and history bounds come
from the checked-out public catalog, so use the same revision for comparisons.
These are parser checks. Replay representative failures through the browser
with the reviewed request suite to verify the selected data and displayed dates.
The default five-million-request suite still runs independently.

## Two million interactive recommendations

Run this offline check on the packaged site with Chart Genie tools staged.
Use the default four workers to split requests evenly between desktop and
phone widths. Each worker runs a separate Chrome context with external traffic blocked.

~~~powershell
python automation/tests/check_interactive_request_field.py --site PATH_TO_PACKAGED_SITE --output routing.json
~~~

The fixture assigns destinations before testing. It combines 5,000 interactive
subjects and 800 additional Featured subjects with 20 openings and 20 endings.
It checks 2,320,000 distinct requests, verifying uniqueness ignoring case and
surrounding whitespace. The test dispatches input in the Chart Genie request
box and checks the enabled recommendation button and its destination.
The report gives totals by chart and examples of any misses. These generated
cases test recommendations while typing. For submission, clicks, and rendered
charts, also run the reviewed groups "Interactive chart recommendations"
and "Chart Genie topic wording" on desktop and mobile.

## Conversation and failure replay

A reviewed conversation can set `verifySteps` to a list of expectations, one
per setup request. The runner checks them before the next edit. With
`preserveChart` enabled, a clarification must leave the current series, observations,
styles, analysis, dates and rates unchanged.

Parallel browser reports contain a deduplicated `replay` list. Supply a failed
report directly to `--cases` to reproduce the original requests, setup and
expected results. A passing report cannot masquerade as a successful empty run.
Keep locally exported cases private until their text and expectations are reviewed.
Never promote a failed chart's output to the expected result.

## Failure handling

Expected clarifications, refusals, correct charts and misses have separate counts.
An unexpected clarification is a miss. Every miss fails its job. Browser reports
retain all failed request records and group summaries; generated reports retain
deterministic failure groups and examples. Download the JSON artifacts to diagnose
one cause at a time. Add representative failed cases to the reviewed fixture,
repair the cause, rerun affected groups, then verify the repair live. Review any
remaining groups; do not relabel an actionable failure as a valid clarification.

GitHub runs and diagnoses tests mechanically. Code repairs are done by the agent
working on Chart Genie. A pending background run is not a passing result, and
generated parser checks are not millions of live browser renders.
