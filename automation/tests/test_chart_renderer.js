"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const input = process.argv[2] ? path.resolve(process.argv[2]) : root;
const contents = name => fs.readFileSync(path.join(input, name), "utf8");
const helper = vm.runInNewContext(contents("assets/chart-commands.js") + "\nChartCommands;");
assert.equal(typeof helper.bounds, "function");
assert.equal(typeof helper.transform, "function");
for (const entry of ["parse", "split", "suggest", "predictivePhrases", "seriesRequestSuggestions"]) {
  assert.equal(helper[entry], undefined, entry + " must run in the private Worker");
}
const app = contents("app.js");
assert.doesNotMatch(app, /ChartCommands\.(?:parse|split|suggest|predictivePhrases)\b/);
assert.match(app, /https:\/\/chart-genie-engine\.chart-genie-engine\.workers\.dev/);
assert.match(app, /requestChartGenie\("interpret",submitted\)/);
assert.match(app, /requestChartGenie\("complete",current/);
assert.match(contents("chart-genie.html"), /assets\/chart-commands\.js/);
console.log("Chart Genie renders in the browser and keeps the request parser and autocomplete engine on the Worker.");
