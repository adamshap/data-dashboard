# Chart Genie fixes and tests

Use the fast testing process in `automation/tests/CHART_GENIE_TESTING.md`.
For every Chart Genie fix, add or update a reviewed request in
`automation/tests/chart_genie_requests.json` before testing. Include setup and
follow-ups when the bug depends on the current chart. Run the relevant named
group while editing. Run the relevant unit tests locally. Let publication CI
run the complete quick safety and changed-regression selection for the push,
including desktop and mobile live verification. Run it locally too if diagnosing
a failure, working offline, or the user requests it.

## Default background monitoring

After pushing, capture the commit and workflow links once, report what is
pending, and return to the user. Avoid foreground watch loops. Leave full
browser and generated suites running on GitHub. Use one bounded background
follow-up per deployment in Codex, combining related pushes in the same watch.
Use the live release-revision.txt marker to identify the actual commit and
run, including when an earlier queued workflow publishes a later commit.
Confirm ancestry and both live verification jobs before reporting success.
Report a failure with its run link promptly. Suppress intermediate queue
messages and duplicate alerts. End the watch after the result or report
a stalled deployment once after six hours. Only wait in chat when requested.

Keep correct charts, expected clarifications and refusals separate. Never
weaken expectations. Diagnose actionable failures and verify affected cases
live. Report pending suites separately from passed checks.

The parser source is `adamshap/chart-genie-parser`. Keep its tests independent of private build inputs. Regenerate its public
bundle and lock together instead of editing the generated parser. Preserve
concurrent edits by reading the working tree and diffs before modifying files.

# Forecast model changes

Whenever Adam changes a forecast model, automatically backfill Forecast updates
and “What moved the needle?” for every affected inflation, labor market and real
activity forecast. Include this work in the same release without waiting for a
separate request.

- For each active target, recover the verified publication history and the data
  vintages available immediately before and after each release. Use the new
  specification on both sides, including the same training rules and cutoffs.
  Prevent look-ahead. Keep published records separate from recalculated estimates.
- Attribute only changes from newly released observations or dated source
  revisions. Check that the drivers reconcile with each change. A change of
  method, a code repair, a delayed download of old data or a deployment is
  never a news item. Never connect an old-model value to a new-model value.
- Keep the reviewed history ID for a verified equivalent change. For a real
  model change, supply a labeled, comparable replay for the prior release dates.
  Do not reuse old-model values or explanations to fill a gap. A new target
  starts its own history.
- Verify the release twice with identical inputs. Require the second build to
  preserve the visible readings and explanations. If an input vintage is
  missing, recover it or keep the last verified release live and report the gap.
- Run the protected release check before publishing. Verify all 18 forecasts
  and their explanations on the live site on desktop and mobile after deployment.
  Keep model inputs, replay code and diagnostics in the private repository.

## Private dashboard inputs

Keep proprietary source changes in the private EconHeatmap models repository. A fresh checkout contains the public website, UI tests, workflow definitions and authenticated, encrypted build inputs. No private job, new server or running maintainer machine is needed to publish the site.

- Use `node tools/private-build.cjs restore` in a clean, trusted checkout before packaging or running forecast tests. On the owner's Windows profile the maintainer tool uses DPAPI. GitHub supplies the key to individual trusted steps. Never print or commit the key or use it on a pull request.
- To change models or data processing, edit and commit the source in the private repository first. Review its diff, push it, then run `node tools/private-build.cjs release ../econheatmap-models` from the dashboard. Check the staged encrypted inputs in a fresh checkout. The public automation folder contains ignored local copies that never belong in public Git. Restore refuses to overwrite different files. Preserve all edits and use a fresh directory if sources or incoming state differ.
- Current mutable data lives in the per-file encrypted snapshots. Scheduled jobs save only their own state. Do not copy initial backup data over current inputs. Never add a model, parameter file, raw diagnostic, private test or training file to a public commit, log, artifact, or Pages output. Run `node tools/private-build.cjs audit` before publishing.
- Manual research artifacts are encrypted. Download the artifact and run `node tools/private-build.cjs report labor PATH` or use `inflation` to open it under scratch.
