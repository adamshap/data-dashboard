# Chart Genie fixes and tests

Use the fast testing process in `automation/tests/CHART_GENIE_TESTING.md`.
For every Chart Genie fix, add or update a reviewed request in
`automation/tests/chart_genie_requests.json` before testing. Include setup and
follow-ups when the bug depends on the current chart. Run the relevant named
group while editing, then the quick safety/changed-regression suite once.
Do not repeatedly run millions of generated cases during diagnosis.

Before declaring the task finished, inspect current relevant GitHub test
reports, fix actionable failures, and verify the changed requests on the live
site. Keep appropriate clarifications and expected refusals separate from
correct charts and misses. Unexpected clarifications are failures. Do not
weaken expectations or silently discard failures to obtain a passing run.
If a background run is still pending, state that explicitly; do not claim it
passed. GitHub executes tests and groups failures; it does not autonomously
repair code. Review grouped failures when working on Chart Genie.

The parser source is `adamshap/chart-genie-engine`. Regenerate its public
bundle and lock together instead of editing the generated parser. Preserve
concurrent edits by reading the working tree and diffs before modifying files.

# Barometer forecast updates

Keep model and methodology changes out of the public forecast-update charts and
“What moved the dial?” disclosures. Show changes from incoming data for the same
target under a comparable model. If the history needs a historical comparison,
use verified releases available on each date and hold the model fixed. Keep
those estimates distinct from previously published readings in the data.

## Private dashboard inputs

Keep proprietary source changes in the private EconHeatmap models repository. A fresh checkout contains the public website, UI tests, workflow definitions and authenticated, encrypted build inputs. No private job, new server or running maintainer machine is needed to publish the site.

- Use `node tools/private-build.cjs restore` in a clean, trusted checkout before packaging or running forecast tests. On the owner's Windows profile the maintainer tool uses DPAPI. GitHub supplies the key to individual trusted steps. Never print or commit the key or use it on a pull request.
- To change models or data processing, edit and commit the source in the private repository first. Review its diff, push it, then run `node tools/private-build.cjs release ../econheatmap-models` from the dashboard. Check the staged encrypted inputs in a fresh checkout. The public automation folder contains ignored local copies that never belong in public Git. Restore refuses to overwrite different files. Preserve all edits and use a fresh directory if sources or incoming state differ.
- Current mutable data lives in the per-file encrypted snapshots. Scheduled jobs save only their own state. Do not copy initial backup data over current inputs. Never add a model, parameter file, raw diagnostic, private test or training file to a public commit, log, artifact, or Pages output. Run `node tools/private-build.cjs audit` before publishing.
- Manual research artifacts are encrypted. Download the artifact and run `node tools/private-build.cjs report labor PATH` or use `inflation` to open it under scratch.
