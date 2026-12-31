"""One owner alert per unresolved check. Never copy logs, inputs or PR content."""
import hashlib
import json
import os
import re
import subprocess
import time

PREFIX = "<!-- econheatmap-incident:v1 "
BOT = "github-actions[bot]"


def key(value):
    return hashlib.sha256(value.encode()).hexdigest()[:20]


def viewport_groups(workflow):
    # Also recognize alerts opened before the two viewport checks were combined.
    for name, scope in (("check-live", "publication"), ("full-live", workflow)):
        yield name, key(scope + "/" + name), [key(scope + "/" + name + " (" + device + ")")
                                             for device in ("mobile", "desktop")]


def checks(workflow, jobs):
    results = {}
    for job in jobs:
        if job["conclusion"] not in ("success", "failure", "timed_out"):
            continue
        name = job["name"].split(" / ")[-1]
        # A release check shared by several publishing workflows is the same incident.
        publication_build = job["name"].split(" / ")[-2:] == ["prepare", "build"]
        shared = publication_build or name == "deploy" or name.startswith("check-live (")
        scope = "publication" if shared else workflow
        group = key(scope + "/" + name)
        broken = job["conclusion"] != "success"
        failures = [s for s in job.get("steps", []) if s["conclusion"] in ("failure", "timed_out")]
        for step in job.get("steps", []):
            if step["conclusion"] not in ("success", "failure", "timed_out"):
                continue
            identity = group + "-" + key(step["name"])
            results[identity] = (step["conclusion"] != "success", name, step["name"])
        if not broken or not failures:
            results[group + "-job"] = (broken, name, "runner or timeout")
    # One regression can break both viewports. Either failure opens one issue.
    # Require both checks to pass before closing it, even on partial reruns.
    for name, group, variants in viewport_groups(workflow):
        steps = {k.split("-", 1)[1] for k in results if k.split("-", 1)[0] in variants}
        for step in steps:
            outcomes = [results.pop(k + "-" + step) for k in variants if k + "-" + step in results]
            failed = any(entry[0] for entry in outcomes)
            if failed or len(outcomes) == len(variants):
                results[group + "-" + step] = (failed, name, outcomes[0][2])
    return results


def reconcile(workflow, jobs, issues, run, repo, write):
    opened = {}
    for issue in issues:
        if issue.get("user", {}).get("login") != BOT or "pull_request" in issue:
            continue
        match = re.match(re.escape(PREFIX) + r"([0-9a-f]+-(?:[0-9a-f]+|job)) (\d+) -->", issue.get("body") or "")
        if match:
            group, step = match[1].split("-", 1)
            for _, shared, variants in viewport_groups(workflow):
                if group in variants:
                    group = shared
                    break
            opened.setdefault(group + "-" + step, []).append((issue["number"], int(match[2])))
    changes = []
    for identity, (failed, name, step) in checks(workflow, jobs).items():
        existing = opened.get(identity)
        if failed and not existing:
            # Only trusted workflow labels and a numeric run link. No error text.
            label = re.sub(r"[^a-zA-Z0-9 /()._-]", "", name)[:48]
            title = step if not step.startswith("Run ") else "automated check"
            title = re.sub(r"[^a-zA-Z0-9 /()._-]", "", title)[:78]
            text = f"{PREFIX}{identity} {run} -->\n[First failed run](https://github.com/{repo}/actions/runs/{run})"
            text += "\n\nRepeat failures are grouped here. This closes when the same check passes."
            issue = {"title": f"EconHeatmap · {label} · {title}", "body": text}
            # Technical incidents remain in GitHub. Only a concrete, independently
            # verified Chart Genie choice is assigned by the recovery workflow.
            if ("chart genie" not in (workflow + " " + step).lower()
                    and workflow != "Recover Chart Genie checks"
                    and step not in ("Verify safety cases and changed regressions on the live site",
                                     "Check desktop y-axis number controls",
                                     "Check live revision, publication lag and both browser checks")):
                issue["assignees"] = [repo.split("/")[0]]
            write("issues", issue)
            changes.append("opened")
        elif not failed and existing:
            for number, first_run in existing:
                if run >= first_run:
                    write("issues/" + str(number), {"state": "closed", "state_reason": "completed"})
                    changes.append("resolved")
    return changes


def api(repo, path, body=None):
    cmd = ["gh", "api", "repos/" + repo + "/" + path]
    if body is None:
        cmd += ["--paginate", "--slurp"]
    else:
        cmd += ["--method", "POST" if path == "issues" else "PATCH", "--input", "-"]
    for attempt in range(3):
        result = subprocess.run(cmd, input=json.dumps(body) if body else None,
                                stdout=subprocess.PIPE, text=True, timeout=45)
        if not result.returncode:
            return json.loads(result.stdout)
        # Never replay a possibly committed write.
        if body is not None or attempt == 2:
            raise RuntimeError("Could not synchronize GitHub incident state")
        time.sleep(2 ** attempt)


def main():
    repo = os.environ["GITHUB_REPOSITORY"]
    run = int(os.environ["CHECKED_RUN"])
    issues = [i for page in api(repo, "issues?state=open&creator=github-actions%5Bbot%5D&per_page=100") for i in page]
    if not issues and os.environ["CHECKED_RESULT"] == "success":
        return
    jobs = [j for page in api(repo, f"actions/runs/{run}/jobs?per_page=100") for j in page["jobs"]]
    actions = reconcile(os.environ["CHECKED_WORKFLOW"], jobs, issues, run, repo,
                        lambda path, body: api(repo, path, body))
    print(f"Opened {actions.count('opened')}. Resolved {actions.count('resolved')}. No duplicate alerts.")


if __name__ == "__main__":
    main()
