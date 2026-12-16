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
