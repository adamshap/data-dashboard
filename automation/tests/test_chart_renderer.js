"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const input = process.argv[2] ? path.resolve(process.argv[2]) : root;
const contents = name => fs.readFileSync(path.join(input, name), "utf8");
const helper = vm.runInNewContext(contents("assets/chart-commands.js") + "\nChartCommands;");
assert.equal(typeof helper.bounds, "function");
assert.equal(typeof helper.transform, "function");
const app = contents("app.js");
assert.doesNotMatch(app, /https:\/\/chart-genie-(?:engine|standby)\.chart-genie-engine\.workers\.dev/);
assert.match(app, /import\("\.\/assets\/chart-command-parser\.mjs\?v="\+/);
assert.match(contents("chart-genie.html"), /assets\/chart-commands\.js/);
async function checkParser() {
  const { default: parser } = await import(pathToFileURL(path.join(input, "assets/chart-command-parser.mjs")).href);
  assert.equal(parser.parse("plot CPI").series, "[cpi]");
  assert.equal(parser.parse("U to E").series, "[lns17100000]");
  assert.equal(parser.parse("for the staff briefing plot core PCE").series, "[core]");
  assert.deepEqual(parser.split("plot CPI; add core PCE"), ["plot CPI", "add core PCE"]);
  assert.ok(Array.isArray(parser.complete("plot core").choices));
  console.log("Chart Genie renders and interprets commands in the browser.");
}
checkParser().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
