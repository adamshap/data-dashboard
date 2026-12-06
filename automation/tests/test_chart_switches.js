"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parse } = require("../../assets/chart-commands.js");

const target = Number(process.argv[2] || 10_000_000);
assert(Number.isSafeInteger(target) && target > 0);
const source = fs.readFileSync(path.join(__dirname, "../../app.js"), "utf8");
const start = source.indexOf("const primaryPlotCommands=");
const end = source.indexOf("async function executeSubmittedChartCommand", start);
assert(start >= 0 && end > start);

function request(input, effect, action, series) {
  const command = parse(input);
  assert.equal(command?.action, action, input);
  return { input, command, effect, series };
}

const dates = Array.from({ length: 240 }, (_, i) =>
  (2005 + Math.floor(i / 12)) + "-" + String(i % 12 + 1).padStart(2, "0"));
const first = [];
for (const date of dates) {
  first.push(request("Show the Treasury yield curve as of " + date, "curve", "treasuryCurve"));
  first.push(request("Graph the Treasury yield curve as of " + date, "curve", "treasuryCurve"));
}
for (const series of ["Core PCE", "Headline PCE", "real GDP", "unemployment rate", "CPI"]) {
  for (const [earlier, later] of [[1990, 2001], [1990, 2020], [2001, 2007], [2001, 2020], [2007, 2020]]) {
    first.push(request("Compare " + series + " across the " + earlier + " and " + later + " recessions",
      "recession", "recessionCompare"));
  }
  first.push(request("Show " + series, "main", "range", series));
}

const second = [
  request("Show Core PCE", "main", "range", "Core PCE"),
  request("show the unemployment rate", "main", "range", "unemployment rate"),
  request("Add headline PCE as a line", "main", "addChartSeries", "headline PCE"),
  request("Show an indicator that does not exist", "error", "range"),
  request("What is the correlation between the two series?", "statistic", "plottedStatistic"),
  request("price index of gasoline", "completion", "categoryPriceIndex"),
  request("Show S&P 500", "links", "range"),
  request("Show yield curve", "curve", "treasuryCurve"),
  request("Compare Core PCE across the 2007 and 2020 recessions", "recession", "recessionCompare"),
];
const choices = ["Core PCE", "Headline PCE", "unemployment rate", "real GDP", "ECI wages", "real consumer spending"];
outer: for (let i = 0; i < dates.length; i++) {
  for (let j = i + 1; j < dates.length; j++) {
    const period = dates[i] + " to " + dates[j];
    const series = choices[(i + j) % choices.length];
    second.push(request("Show " + series + " from " + period, "main", (series === "real consumer spending" ? "catalogQuestion" : "range"), series));
    second.push(request("Show from " + period, "range", "range"));
    if (second.length * first.length >= target) break outer;
  }
}
assert.equal(new Set(first.map(({input}) => input)).size, first.length);
assert.equal(new Set(second.map(({input}) => input)).size, second.length);
assert(first.length * second.length >= target);

const context = vm.createContext({ assert, first, second, target });
new vm.Script(source.slice(start, end) + String.raw`
let treasuryCurveQuery, recessionQuery, selected, period, chartEditDepth = 0;
let lastChartPlot, active;
const counts = {};
function clearTreasuryCurve() { treasuryCurveQuery = null; }
function clearRecessionComparison() { recessionQuery = null; }
function rememberViewPreferences() {}
function chartViewSnapshot() {
  return { treasuryCurveQuery, recessionQuery, selected, period, lastChartPlot };
}
function captureChartEdit() { return chartViewSnapshot(); }
function rememberChartEdit() {}
const message = { message: "Success" };
function executeSubmittedChartCommand(input, command) {
  assert.equal(input, active.input);
  assert.equal(command, active.command);
  switch (active.effect) {
    case "curve": treasuryCurveQuery = command; break;
    case "recession": recessionQuery = command; break;
    case "main": selected = active.series; break;
    case "range": period = command.period; break;
    case "error": return { error: "Series not found" };
    case "completion": return { completion: {} };
    case "links": return { links: [] };
    case "statistic": lastChartPlot = input; break;
    default: assert.fail(active.effect);
  }
  return message;
}
(async () => {
  for (let i = 0; i < target; i++) {
    treasuryCurveQuery = recessionQuery = period = lastChartPlot = null;
    selected = "Core PCE";
    const initial = first[i % first.length];
    // Schedule the small regression set first and sample it across every initial fixture.
    const followup = second[Math.floor(i / first.length)];
    active = initial;
    await runChartCommand(active.input, active.command);
    const before = chartViewSnapshot();
    active = followup;
    await runChartCommand(active.input, active.command);
    const effect = followup.effect;
    const label = initial.input + " → " + followup.input;
    if (effect === "curve" || effect === "recession") {
      assert.equal(treasuryCurveQuery, effect === "curve" ? followup.command : null, label);
      assert.equal(recessionQuery, effect === "recession" ? followup.command : null, label);
    } else if (effect === "main" || effect === "range") {
      assert.equal(treasuryCurveQuery, null, label);
      assert.equal(recessionQuery, null, label);
      assert.equal(selected, effect === "main" ? followup.series : before.selected, label);
      if (effect === "range") assert.equal(period, followup.command.period, label);
    } else {
      assert.equal(treasuryCurveQuery, before.treasuryCurveQuery, label);
      assert.equal(recessionQuery, before.recessionQuery, label);
      assert.equal(selected, before.selected, label);
      assert.equal(period, before.period, label);
    }
    assert.equal(chartEditDepth, 0, label);
    const kind = initial.effect + " → " + effect;
    counts[kind] = (counts[kind] || 0) + 1;
  }
  return counts;
})()
`, { filename: "app.js transition harness" }).runInContext(context)
  .then((counts) => {
    console.log("Chart switch cases passed:", target.toLocaleString("en-US"));
    console.table(counts);
  })
  .catch((error) => { console.error(error); process.exitCode = 1; });
