"use strict";
// Run the same public, offline startup checks in Git, pull requests and publication.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {execFileSync, spawnSync} = require("node:child_process");

const suites = ["data_loader", "view_preferences", "fast_startup", "chart_catalog_refresh", "cache_release", "barometer_rendering"]
  .map(name => "automation/tests/test_" + name + ".js");
const inputs = ["app.js", "assets/data-loader.js", "assets/barometer.js", "automation/tests/chart_genie_requests.json", ...suites];
const git = (...args) => execFileSync("git", args, {maxBuffer: 16 * 1024 * 1024});

function check(root) {
  const failed = [];
  for (const args of [["--check", "app.js"], ...suites.map(file => [file])]) {
    const result = spawnSync(process.execPath, args, {cwd: root, stdio: ["ignore", "inherit", "inherit"]});
    if (result.error) throw result.error;
    if (result.status !== 0) failed.push(args.join(" "));
  }
  if (failed.length) throw new Error("Dashboard startup checks failed: " + failed.join(", "));
}

function checkPush() {
  // Git can push a different commit from HEAD, even from a dirty worktree.
  for (const line of fs.readFileSync(0, "utf8").trim().split(/\r?\n/)) {
    const [,next,ref,previous] = line.split(" ");
    if (ref !== "refs/heads/main" || /^0+$/.test(next)) continue;
    const diff = spawnSync("git", ["diff", "--quiet", previous, next, "--", ...inputs, "tools/check-dashboard-startup.cjs"]);
    if (diff.status === 0) continue; // An unknown remote base requires a full check.
    console.error("Checking dashboard startup for " + next.slice(0, 12));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-startup-"));
    try {
      for (const file of inputs) {
        const target = path.join(root, file);
        fs.mkdirSync(path.dirname(target), {recursive: true});
        fs.writeFileSync(target, git("show", next + ":" + file));
      }
      check(root);
    } finally {
      fs.rmSync(root, {recursive: true, force: true});
    }
  }
}

function install() {
  // The common Git directory is shared by linked worktrees. Never replace a user's hook.
  if (spawnSync("git", ["config", "--get", "core.hooksPath"]).status !== 1)
    throw new Error("Custom Git hooks detected. Add the startup check to the existing pre-push hook.");
  const hook = git("rev-parse", "--path-format=absolute", "--git-path", "hooks/pre-push").toString().trim();
  const source = fs.readFileSync(__filename, "utf8").replace(/\r\n/g, "\n");
  const content = "#!/usr/bin/env node\n" + source;
  if (!fs.existsSync(hook) || fs.readFileSync(hook, "utf8") !== content) {
    fs.mkdirSync(path.dirname(hook), {recursive: true});
    fs.writeFileSync(hook, content, {flag: "wx", mode: 0o755});
  }
  console.log("Dashboard startup hook installed at " + hook);
}

try {
  if (path.basename(__filename) === "pre-push" || process.argv[2] === "--pre-push") checkPush();
  else if (process.argv[2] === "--install") install();
  else check(process.cwd());
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
