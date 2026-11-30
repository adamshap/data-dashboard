"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../../app.js"), "utf8");
const functions = source.slice(source.indexOf("function hasReportedMeasures()"), source.indexOf("function latest()"));
const ismi = { id: "ismi", name: "ISMI", measure_type: "momentum", rates: {reported:[-.085],year:[999],monthly:[888]} };
const pce = {id:"headline",rates:{year:[3.8],monthly:[.3]}};
const forecast = {id:"forecast",measure_type:"expectation",rates:{reported:[2.5]}};
const rate = {value:"monthly",options:["monthly","year","reported","index"].map(value=>({value}))};
const ctx = vm.createContext({data:{series:[ismi,pce,forecast]},selected:["headline","ismi"],previousRate:"year",$:()=>rate,axisLabel:()=>"Percent",format:String});
vm.runInContext(functions,ctx);
for(const [width,ticks] of [[320,3],[375,3],[380,4],[390,4],[639,4],[640,7],[768,7],[1024,7],[1366,7]]) {
 assert.equal(ctx.responsiveTickLimit(width),ticks);
}
assert.equal(ctx.seriesAxis(ismi),"ismi");
assert.equal(ctx.seriesAxis(pce),"y");
for(const horizon of ["monthly","annualized","three","six","year","reported","index"]){assert.equal(ctx.valuesFor(ismi,horizon)[0],-.085);}
for(const size of [12,24]){
 const scales=ctx.valueScales(size);
 assert.equal(scales.ismi.position,"right");
 assert.equal(scales.ismi.display,true);
 assert.equal(scales.ismi.grid.drawOnChartArea,false);
 assert.equal(scales.y.display,true);
}
ctx.syncRateMode();assert.equal(rate.value,"monthly");
ctx.selected=["ismi"];ctx.syncRateMode();assert.equal(rate.value,"index");
assert.equal(ctx.valueScales(12).y.display,false);
assert.equal(ctx.valueScales(12).ismi.display,true);
ctx.selected=["ismi","forecast"];ctx.syncRateMode();assert.equal(rate.value,"reported");
ctx.selected=["ismi","headline"];ctx.syncRateMode();assert.equal(rate.value,"monthly");
ctx.selected=["headline"];assert.equal(ctx.valueScales(12).ismi.display,false);
console.log("ISMI axes and rate transformations passed for live and PNG font sizes.");
