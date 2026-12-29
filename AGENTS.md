# Chart Genie fixes and tests

Use the fast testing process in `automation/tests/CHART_GENIE_TESTING.md`.
For every Chart Genie fix, add or update a reviewed request in
`automation/tests/chart_genie_requests.json` before testing. Include setup and
follow-ups when the bug depends on the current chart. Run the relevant named
group while editing. Run the relevant unit tests locally. Let publication CI
run the complete quick safety and changed-regression selection for the push,
including desktop and mobile live verification. Run it locally too if diagnosing
a failure, working offline, or the user requests it.

## Keep dashboard verification out of visitor statistics

For every automated dashboard visit, including ad hoc live checks, use an
isolated browser context. Before loading any pages, set localStorage skipgc
to "t" with a context init script and block requests to gc.zgo.at and
goatcounter.com including subdomains. Keep these protections across redirects,
new tabs and companion dashboards. Do not change the user's browser settings.
Use a plain HTTP fetch for release markers and other checks that need no JavaScript.

## Publishing public dashboard changes from Codex Cloud

Run the available public checks and open a ready pull request from a branch
in this repository to `main`. Leave the protected build key in GitHub Actions.
Only when Adam explicitly asks to publish this revision, apply the `publish`
label as the owner. If you cannot label it, link the PR for Adam to label
from his phone. A new commit needs fresh approval and a new label event.

GitHub waits for `public-review` on that commit, merges it, then starts
`Publish dashboard` on `main` for the protected build and live verification.
If a check fails, report it and keep the checks in place.

## Default background monitoring

After pushing, capture the commit and workflow links once, report what is
pending, and return to the user. Avoid foreground watch loops. Leave full
browser and generated suites running on GitHub. Use GitHub Actions for
monitoring and failure reporting. Do not create local or chat-based scheduled
follow-ups. Verify the actual release marker and both live browser checks
before reporting success. Only wait in chat when requested.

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
- Keep “Recalculated” internal, including after future model changes. Omit it
  from forecast history, chart captions, tooltips, explanations and accessibility
  text. Preserve the history metadata. Reserve “Published” for forecasts actually
  issued on the date shown.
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
