"use strict";

const assert = require("node:assert/strict");
const { parse } = require("../../assets/chart-commands.js");

const wagePercentiles = ["10th percentile", "25th percentile", "median", "75th percentile", "90th percentile"];

function isWageDistribution(command) {
  if (command?.action === "catalogQuestion") return command.series === "weekly earnings distribution";
  return command?.action === "demographics" && command.measure === "weekly earnings" &&
    command.groups?.join() === wagePercentiles.join();
}

for (const phrase of [
  "do you have data on wages", "Do you track any wages?", "What wage data are available?",
  "Is there data on salaries?", "Do you have wage growth data?",
]) assert.equal(parse(phrase)?.series, "main wage indicators", phrase);

for (const phrase of [
  "do you wage data by percentile", "Do you have earnings data by quartile?", "What does the pay distribution look like?",
  "How are wages spread out?", "Do you have data on wages by precentile?", "Is there data for pay percentiles?",
]) assert.equal(parse(phrase)?.series, "weekly earnings distribution", phrase);

for (const phrase of ["show me the distribution of wages", "Plot weekly earnings by percentile", "Show the wage distrubution"]) {
  const command = parse(phrase);
  assert.equal(command.action, "demographics", phrase);
  assert.deepEqual(command.groups, wagePercentiles, phrase);
}
assert.deepEqual(parse("Show me the distribution of wages from 2019 to 2024").period, ["2019", "2024"]);
assert.deepEqual(parse("Show the 25th percentile of weekly earnings").groups, ["25th percentile"]);
assert.equal(parse("Show wages for construction workers")?.action, "industry");
assert.deepEqual(parse("Show wages for Black workers").groups, ["black"]);
assert.ok(!isWageDistribution(parse("Show the distribution of inflation")));

const openers = ["", "Please ", "Kindly ", "Can you tell me ", "Could you tell me ", "Would you tell me ",
  "I'd like to know ", "I want to know ", "Quick question ", "Just wondering "];
const frames = [
  "what does the distribution of %s look like", "what does the spread of %s look like",
  "how are %s distributed", "how are %s spread out", "how are %s broken down",
  "how do %s vary by percentile", "how do %s differ by percentile", "how do %s compare across percentiles",
  "how wide is the range of %s", "how large is the spread in %s",
  "do you have data on the distribution of %s", "do you track the distribution of %s",
  "do you have statistics on %s by percentile", "do you have %s data split by quartile",
  "do you have figures for %s across percentiles", "do you have %s by decile",
  "is there data on %s by percentile", "are there numbers on the distribution of %s",
  "does this dashboard have %s by percentile", "can i get data on the distribution of %s",
  "could i see %s by percentile", "show me the distribution of %s", "plot %s across percentiles",
  "graph the percentiles of %s", "give me a chart of %s by percentile",
];
const subjects = ["wages", "earnings", "pay", "salaries", "weekly wages", "weekly earnings",
  "weekly pay", "usual weekly earnings", "full-time weekly earnings", "employee pay"];
const times = ["", " right now", " as of now", " as of today", " these days", " at the moment", " at present",
  " at this point", " lately", " recently", " today", " currently", " now", " this month", " this quarter",
  " over the past few months", " over the past several months", " in the latest figures",
  " in the latest data", " based on the latest numbers"];
const endings = ["", "?", ".", " please?", " thanks.", " if possible?", " if you can?",
  " and can you show me a chart?", " and could you show me a chart?", " and would you show me a chart?",
  " and can you plot it?", " and could you plot it?", " and would you plot it?",
  " and can you graph it?", " and could you graph it?", " and would you graph it?",
  " and can you chart it?", " and could you chart it?", " and would you chart it?", " and I'd like a chart."];
let tested = 0;
for (const opener of openers) for (const frame of frames) for (const subject of subjects)
  for (const time of times) for (const ending of endings) {
    const phrase = opener + frame.replace("%s", subject) + time + ending;
    if (!isWageDistribution(parse(phrase))) assert.fail(phrase);
    tested++;
  }
assert.equal(tested, 1_000_000);
console.log("Wage commands passed, including " + tested.toLocaleString() + " distribution questions.");
