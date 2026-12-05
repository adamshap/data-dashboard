"use strict";

const assert = require("node:assert/strict");
const { parse } = require("../../assets/chart-commands.js");

for (const [phrase, series, rate, period] of [
  ["How are consumers feeling?", "consumer mood"],
  ["What are families buying?", "consumer purchases"],
  ["consumer spending on transportation", "[real_services_transport]"],
  ["transportation spending", "[real_services_transport]"],
  ["show nominal consumer spending on transportation", "[nominal_services_transport]", "level"],
  ["household spending on health care in current dollars", "[nominal_services_health]", "level"],
  ["nominal business investment in data centers", "[nominal_data_centers]", "level"],
  ["What have families been buying?", "consumer purchases"],
  ["Where are companies putting their money?", "business investment choices"],
  ["How much have households spent on health care?", "[real_services_health]", "level"],
  ["Are American families spending more on services?", "[real_services]", "year"],
  ["How much are shoppers buying?", "[real_pce]", "level"],
  ["How are firms feeling?", "business mood"],
  ["What are companies buying?", "business investment choices"],
  ["How much have firms invested in equipment?", "[real_equipment]", "level"],
  ["How much are firms investing in data centers from 2020 to 2024?", "[real_data_centers]", "level", ["2020", "2024"]],
  ["What are manufacturers making?", "business output choices"],
  ["Are manufacturers producing more?", "[manufacturing_production]"],
]) {
  const command = parse(phrase);
  assert.ok(command?.activityQuestion, phrase);
  assert.equal(command.series, series, phrase);
  assert.equal(command.rate || "year", rate || "year", phrase);
  assert.deepEqual(command.period, period, phrase);
}
assert.equal(parse("How much are families spending on groceries?").unavailableActivity, "groceries");
assert.ok(!parse("What inflation do consumers expect?")?.activityQuestion);
assert.ok(!parse("Show core PCE against business activity outlook")?.activityQuestion);

const consumers = ["consumers", "households", "families", "shoppers", "people", "Americans", "buyers",
  "customers", "U.S. households", "American families"];
const businesses = ["businesses", "firms", "companies", "corporations", "enterprises", "employers",
  "manufacturers", "factories", "U.S. businesses", "American firms"];

const consumerFrames = [
  ["how are ACTOR feeling", "consumer mood"],
  ["how do ACTOR feel about the economy", "consumer mood"],
  ["are ACTOR optimistic about the economy", "consumer mood"],
  ["how confident are ACTOR", "consumer mood"],
  ["what are ACTOR expecting for the economy", "[consumer_expectations]"],
  ["what are ACTOR buying", "consumer purchases"],
  ["what do ACTOR spend their money on", "consumer purchases"],
  ["how are ACTOR holding up", "consumer activity choices"],
  ["how much are ACTOR saving", "[personal_saving_rate]"],
  ["do you have data on ACTOR", "consumer activity choices"],
];
for (const [category, id] of [
  ["goods", "real_goods"], ["durable goods", "real_durables"], ["nondurable goods", "real_nondurables"],
  ["services", "real_services"], ["housing and utilities", "real_services_housing"], ["health care", "real_services_health"],
  ["transportation services", "real_services_transport"], ["recreation", "real_services_recreation"],
  ["restaurants", "real_services_food"], ["financial services and insurance", "real_services_finance"],
]) consumerFrames.push(
  ["how much are ACTOR spending on " + category, "[" + id + "]", "level"],
  ["are ACTOR spending more on " + category, "[" + id + "]"],
);

const businessFrames = [
  ["how are ACTOR feeling", "business mood"],
  ["how do ACTOR feel about the outlook", "business mood"],
  ["are ACTOR optimistic about business conditions", "business mood"],
  ["how confident are ACTOR", "business mood"],
  ["what are ACTOR expecting for the economy", "[business_outlook]"],
  ["what are ACTOR buying", "business investment choices"],
  ["what are ACTOR producing", "business output choices"],
  ["how are ACTOR doing", "business activity choices"],
  ["are ACTOR producing more", "[industrial_production]"],
  ["do you have data on ACTOR", "business activity choices"],
];
for (const [category, id] of [
  ["equipment", "real_equipment"], ["buildings", "real_structures"], ["data centers", "real_data_centers"],
  ["intellectual property", "real_intellectual"], ["capital", "real_business"],
]) businessFrames.push(
  ["how much are ACTOR investing in " + category, "[" + id + "]", "level"],
  ["how much have ACTOR invested in " + category, "[" + id + "]", "level"],
  ["how much money are ACTOR spending on " + category, "[" + id + "]", "level"],
  ["are ACTOR investing more in " + category, "[" + id + "]"],
);

const intros = ["", "Please ", "Kindly ", "Can you tell me ", "Could you tell me ", "Would you tell me ",
  "I'd like to know ", "I want to know ", "Quick question ", "Just wondering "];
const times = ["", " right now", " as of now", " as of today", " these days", " at the moment", " at present",
  " at this point", " lately", " recently", " today", " currently", " now", " this month", " this quarter",
  " over the past few months", " over the past several months", " in the latest figures",
  " in the latest data", " based on the latest numbers"];
const endings = ["", " please", " thanks", " thank you", " if possible",
  ...["can you", "could you", "would you", "will you", "can we"].flatMap(verb =>
    ["plot", "chart", "graph", "show"].map(action => " and " + verb + " " + action + " it"))];

let tested = 0;
for (const [actors, frames] of [[consumers, consumerFrames], [businesses, businessFrames]])
  for (const [pattern, series, rate] of frames) for (const actor of actors) {
    const question = pattern.replace("ACTOR", actor);
    for (const intro of intros) for (const time of times) for (const ending of endings) {
      const phrase = intro + question + time + ending + "?";
      const command = parse(phrase);
      const expected=series==="[industrial_production]" && ["manufacturers","factories"].includes(actor)
        ? "[manufacturing_production]" : series;
      if (!command?.activityQuestion || command.series !== expected || command.rate !== rate) assert.fail(phrase);
      tested++;
    }
  }
assert.equal(tested, 3_000_000);
console.log("Consumer and business questions passed, including " + tested.toLocaleString() + " generated requests.");
