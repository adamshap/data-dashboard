"use strict";
const assert=require("node:assert/strict"), fs=require("node:fs"), vm=require("node:vm"), path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../../app.js"),"utf8"), ctx=vm.createContext({});
vm.runInContext(source.slice(source.indexOf("function heatmapSeries("),source.indexOf("function renderHeatmap(")),ctx);
const dates=["2014-12","2015-01","2016-01","2019-12","2020-01","2026-10","2026-11"],
  s={rates:{year:[99,1,2,3,99,4,null]}};
let r=ctx.heatmapSeries(s,dates);
assert.equal(r.mean,2);assert.equal(r.sd,1);assert.equal(r.n,3);assert.equal(r.latestIndex,5);
assert.equal(r.values[6],null);
assert.equal(ctx.heatmapScore(3,r.mean,r.sd),1);
assert.equal(ctx.heatmapScore(1,r.mean,r.sd),-1);
assert.equal(ctx.heatmapScore(2,r.mean,r.sd),0);
assert.equal(ctx.heatmapScore(9,r.mean,r.sd),2);
assert.equal(ctx.heatmapScore(-9,r.mean,r.sd),-2);
assert.equal(ctx.heatmapScore(null,r.mean,r.sd),null);
r=ctx.heatmapSeries({rates:{reported:[99,0,null,2,99,-.1,null],year:[9,9,9,9,9,9,9]}},dates);
assert.equal(r.mean,1);assert.equal(r.n,2);assert.equal(r.latestIndex,5);
r=ctx.heatmapSeries({rates:{reported:[null,null,null,null,null,3,4]}},dates);
assert.equal(r.mean,null);assert.equal(ctx.heatmapScore(4,r.mean,r.sd),null);
assert.equal(r.latestIndex,6);
assert.equal(ctx.heatmapScore(1,1,0),0);
assert.equal(ctx.heatmapScore(2,1,0),2);
assert.equal(ctx.heatmapScore(0,1,0),-2);
assert.equal(ctx.heatmapColor(null),"transparent");
assert.equal(ctx.heatmapColor(0),"rgb(247, 248, 247)");
assert.equal(ctx.heatmapColor(-2),"rgb(173, 205, 228)");
assert.equal(ctx.heatmapColor(2),"rgb(231, 171, 159)");
const data=JSON.parse(fs.readFileSync(path.join(__dirname,"../../data.json"),"utf8"));
assert.equal(data.dates.slice(-12).length,12);
for(const series of data.series){
  const stats=ctx.heatmapSeries(series,data.dates);
  if(stats.mean!==null) assert.ok(Number.isFinite(stats.sd),series.id);
  assert.equal(stats.values.length,data.dates.length,series.id);
  if(stats.latestIndex>=0) assert.ok(Number.isFinite(stats.values[stats.latestIndex]),series.id);
}
assert.equal(ctx.heatmapSeries(data.series.find(s=>s.id==="exp_ny_5"),data.dates).mean,null);
console.log("Heat map: fixed 2015–19 baseline, sample SD, colors, missing months, reported units and all live measures passed.");
