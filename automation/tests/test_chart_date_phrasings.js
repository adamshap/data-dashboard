"use strict";

const assert = require("node:assert/strict");
const { bounds, dateOnlySuggestions, parse } = require("../../assets/chart-commands.js");

for (const [phrase, period, series] of [
  ["show from 2000 onwards", ["2000", null]],
  ["From 2000 onward", ["2000", null]],
  ["Show 2000-present", ["2000", null]],
  ["Plot from Mar. 2019 through today", ["Mar 2019", null]],
  ["Show from 3/15/2020 to date", ["2020-03", null]],
  ["Show core PCE from Q2 2000 onwards", ["Q2 2000", null], "core PCE"],
  ["Show real GDP from 1/2016 to Q3 2024", ["2016-01", "Q3 2024"], "real GDP"],
  ["Show core PCE through 15 March 2020", [null, "2020-03"], "core PCE"],
  ["Show from 2000 to 2020", ["2000", "2020"]],
  ["Show Jan 2020 only", ["Jan 2020", "Jan 2020"]],
]) {
  const command = parse(phrase);
  assert.equal(command.action, "range", phrase);
  assert.deepEqual(command.period, period, phrase);
  assert.equal(command.series, series, phrase);
  assert.equal(command.keepEnd, undefined, phrase);
}
assert.equal(parse("Go back to 2000").keepEnd, true);
assert.deepEqual(dateOnlySuggestions("show from 2000 onw"), [{ label: "onwards", value: "show from 2000 onwards" }]);
assert.equal(parse("show 02/30/2020 onwards")?.period, undefined);
assert.equal(parse("Add an event on March 2020 labeled Event").action, "event");
assert.equal(parse("Show the historical average of core between 1990 and 2000").action, "historicalAverage");

const introductions = ["", "Please ", "Kindly ", "Can you ", "Could you ", "Would you ", "Will you ", "Please could you "];
const verbs = ["show ", "show me ", "show us ", "display ", "plot "];
const subjects = ["", "the chart ", "all data ", "the available data ", "everything "];

const windows = [
  ...["from", "since", "starting in", "beginning in", "as of"].flatMap(prefix =>
    ["onward", "onwards", "to date", "through today", "to the present"].map(suffix => ({
      template: prefix + " DATE " + suffix, start: "DATE", end: "2099-12",
    }))),
  ...["through", "until", "up to", "up through", "up until", "to", "ending in", "ending at", "ending on", "no later than"]
    .map(prefix => ({ template: prefix + " DATE", start: "1900-01", end: "DATE" })),
  ...["from DATE to 2030", "from DATE through 2030", "from DATE until 2030", "from DATE up to 2030",
    "between DATE and 2030", "DATE to 2030", "DATE–2030", "over DATE through 2030", "for DATE to 2030",
    "between DATE to 2030"].map(template => ({ template, start: "DATE", end: "2030-12" })),
  ...["in DATE", "during DATE", "for DATE", "DATE only", "DATE alone"]
    .map(template => ({ template, start: "DATE", end: "DATE" })),
];
const dates = Array.from({ length: 40 }, (_, i) => 1986 + i).flatMap(year => [
  [String(year), year + "-12"], ["Jan " + year, year + "-01"], [year + "-01", year + "-01"],
  ["Q1 " + year, year + "-03"], ["1/" + year, year + "-01"],
].map(([text, end]) => ({ text, start: year + "-01", end })));

let tested = 0;
for (const { template, start, end } of windows) for (const date of dates) {
  const expectedStart = start === "DATE" ? date.start : start;
  const expectedEnd = end === "DATE" ? date.end : end;
  const window = template.replace("DATE", date.text);
  for (const introduction of introductions) for (const verb of verbs) for (const subject of subjects) {
    const phrase = introduction + verb + subject + window + "?";
    const command = parse(phrase);
    const period = command?.period && bounds([command.period[0] || "1900-01", command.period[1] || "2099-12"]);
    if (command?.action !== "range" || command.series || command.keepEnd ||
        period?.[0] !== expectedStart || period?.[1] !== expectedEnd) assert.fail(phrase);
    tested++;
  }
}
assert.equal(tested, 2_000_000);
console.log("Date commands passed, including " + tested.toLocaleString() + " generated requests.");
