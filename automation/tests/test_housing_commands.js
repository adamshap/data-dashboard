"use strict";

const assert = require("node:assert/strict");
const { parse } = require("../../assets/chart-commands.js");

const fixtures = [
  ["show housing starts and permits in levels", ["housing_starts", "housing_permits"]],
  ["plot levels of building permits and housing starts", ["housing_permits", "housing_starts"]],
  ["compare starts with permits as levels", ["housing_starts", "housing_permits"]],
  ["show housing starts and permits in levels from 2016 to 2019", ["housing_starts", "housing_permits"], ["2016", "2019"]],
  ["show levels of housing completions and units under construction", ["housing_completions", "housing_under_construction"]],
  ["show new home sales and residential investment in levels", ["new_home_sales", "real_residential"]],
];
for (const [phrase, ids, period] of fixtures) {
  const command = parse(phrase);
  assert.equal(command.action, "briefingChart", phrase);
  assert.deepEqual(command.broadTopics, ids, phrase);
  assert.equal(command.rate, "level", phrase);
  assert.deepEqual(command.period, period, phrase);
}

function isHousingQuestion(command) {
  return command?.action === "catalogQuestion" && command.series === "housing market";
}
for (const phrase of [
  "How's the housing market doing?", "What’s going on with US housing?",
  "How busy are homebuilders?", "Is homebuilding picking up?",
  "Are builders building fewer homes?", "What do the latest numbers say about housing?",
  "Show me housing market indicators", "Tell me about the real estate market",
]) assert.ok(isHousingQuestion(parse(phrase)), phrase);

for (const phrase of [
  "Show housing starts", "Show housing starts in levels", "How are housing starts doing?",
  "How is residential investment doing?", "Show housing services inflation", "Show the 30-year mortgage rate",
  "Compare housing starts and GDP", "Show housing permits in y/y", "Show housing starts and permits in levels and residential investment in y/y",
]) assert.ok(!isHousingQuestion(parse(phrase)), phrase);

const openers = ["", "Please ", "Kindly ", "Can you tell me ", "Could you tell me ", "Would you tell me ",
  "I’d like to know ", "I want to know ", "Quick question ", "Just wondering "];
const frames = [
  "how is %s doing", "how is %s looking", "how is %s holding up", "how is %s performing", "how is %s trending",
  "how has %s been doing", "how has %s been holding up", "is %s improving", "is %s deteriorating",
  "is %s recovering", "is %s slowing down", "is %s picking up", "is %s cooling off", "is %s heating up",
  "is %s weakening", "is %s getting stronger", "is %s getting worse", "what is happening in %s",
  "what’s going on with %s", "what is new in %s", "what does %s look like", "how strong is %s",
  "how weak is %s", "how active is %s", "what is the state of %s",
];
const subjects = ["the housing market", "the U.S. housing market", "the US housing market", "the American housing market",
  "the domestic housing market", "the residential real estate market", "the real estate market",
  "the property market", "the market for homes", "the residential property market"];
const times = ["", " right now", " as of now", " as of today", " these days", " at the moment", " at present",
  " at this point", " lately", " recently", " today", " currently", " now", " this month", " this quarter",
  " over the past few months", " over the past several months", " in the latest figures",
  " in the latest data", " based on the latest numbers"];
const endings = ["", "?", ".", " please?", " thanks.", " if possible?", " if you can?",
  " and can you show me a chart?", " and could you show me a chart?", " and would you show me a chart?",
  " and can you plot it?", " and could you plot it?", " and would you plot it?",
  " and can you graph it?", " and could you graph it?", " and would you graph it?",
  " and can you chart it?", " and could you chart it?", " and would you chart it?", " and I’d like a chart."];
let tested = 0;
for (const opener of openers) for (const frame of frames) for (const subject of subjects)
  for (const time of times) for (const ending of endings) {
    const phrase = opener + frame.replace("%s", subject) + time + ending;
    if (!isHousingQuestion(parse(phrase))) assert.fail(phrase);
    tested++;
  }
assert.equal(tested, 1_000_000);
console.log("Housing commands passed, including " + tested.toLocaleString() + " broad housing questions.");
