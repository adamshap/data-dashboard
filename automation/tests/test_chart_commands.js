"use strict";
const assert = require("node:assert/strict");
const commands = require("../../assets/chart-commands.js");

assert.deepEqual(commands.split("Add CPI then show the average of CPI between 2016 and 2019; show CPI as bars"), [
  "Add CPI", "show the average of CPI between 2016 and 2019", "show CPI as bars",
]);
assert.deepEqual(commands.split("What is the correlation between CPI and PCE and then remove PCE?"), [
  "What is the correlation between CPI and PCE", "remove PCE?",
]);
assert.deepEqual(commands.parse("Compare y/y core PCE inflation against the average level between 2016 and 2019"), {
  action:"overlay", kind:"benchmark", series:"y/y core PCE inflation", period:["2016","2019"],
});
assert.deepEqual(commands.seriesQuery("y/y core PCE inflation"), {name:"core PCE inflation",rate:"year"});
assert.deepEqual(commands.bounds(["2016","2019"]), ["2016-01","2019-12"]);
assert.equal(commands.bounds(["2020-13","2021"]), null);
assert.equal(commands.bounds(["2021","2019"]), null);
for (const example of commands.examples) assert.ok(commands.parse(example),example);
const run = (command,values,sample=values,other,dates=[])=>commands.transform(command,values,sample,other,dates);
assert.deepEqual(run({kind:"benchmark"},[1,2,5],[1,null,5]), [3,3,3]);
assert.deepEqual(run({kind:"rolling",window:2},[1,3,null,4,6]), [null,2,null,null,5]);
assert.deepEqual(run({kind:"rollingMedian",window:3},[1,10,3,4]), [null,null,3,4]);
assert.deepEqual(run({kind:"ema",window:3},[2,4,null,6,8]), [2,3,null,6,7]);
assert.deepEqual(run({kind:"divide"},[2,0,3,null],undefined,[2,0,null,5]), [1,null,null,null]);
assert.deepEqual(run({kind:"multiply"},[2,0,3],undefined,[2,0,null]), [4,0,null]);
assert.deepEqual(run({kind:"log"},[0,-2,1,Math.E]), [null,null,0,1]);
assert.deepEqual(run({kind:"rebase",base:"2019-02"},[2,4,8],undefined,undefined,["2019-01","2019-02","2019-03"]),[50,100,200]);
assert.deepEqual(commands.statistic("standard deviation",[1,2,3]), {value:1,indices:[0,1,2]});
assert.equal(commands.statistic("correlation",[1,2,3,null],[7,null,9,99]).value,1);
assert.equal(commands.statistic("correlation",[1,1],[3,4]).value,null);
for (const [type,expected] of [
  ["linear",[1,3,5,7]], ["quadratic",[1,4,9,16]], ["cubic",[1,8,27,64]],
  ["exponential",[1,2,4,8]], ["logarithmic",[1,2,3,4].map(Math.log)], ["power",[1,4,9,16]],
]) {
  const fitted=run({kind:"trend",trend:type},expected);
  assert.ok(fitted.every((value,i)=>Math.abs(value-expected[i])<1e-9), type);
  assert.ok(run({kind:"detrend",trend:type},expected).every(value=>Math.abs(value)<1e-9),type);
}
assert.ok(Math.abs(run({kind:"trend",trend:"linear"},[1,null,5])[1]-3)<1e-9);
assert.ok(run({kind:"hpCycle"},[1,3,null,7,9]).every(v=>v===null || Math.abs(v)<1e-8));
const hp=run({kind:"hpCycle",quarterly:true},[1,4,2,10,3,8]);
assert.ok(Math.abs(hp.reduce((sum,v)=>sum+v,0))<1e-8,"HP cycle has zero mean");
assert.deepEqual(run({kind:"trailingCycle",years:1,quarterly:true},[1,2,3,4,5]),[null,null,null,1.5,1.5]);
assert.equal(commands.parse("show me y/y core pce inflation against the dallas fed trimmed mean").action,"compare");
assert.equal(commands.parse("detrend the trimmed mean using the HP filter").kind,"hpCycle");
assert.equal(commands.parse("detrend the trimmed mean using the 10-year trailing average").years,10);
console.log("Command grammar, benchmarks, transformations, trend fits and paired statistics passed.");
