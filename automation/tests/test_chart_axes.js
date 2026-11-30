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
const rate = {value:"monthly",options:[],replaceChildren(...options){this.options=options}};
const ctx = vm.createContext({data:{series:[ismi,pce,forecast]},selected:["headline","ismi"],previousRate:"year",$:()=>rate,document:{createElement:()=>({})},axisLabel:()=>"Percent",format:String});
vm.runInContext(functions,ctx);
assert.equal(ctx.observationLabel({source_period:"2026 Q4",through:"2026-11"}),"2026 Q4");
assert.equal(ctx.observationLabel({source_as_of:"2026-11-27",through:"2026-11"}),"Nov 27, 2026");
assert.equal(ctx.observationLabel({through:"2026-10"}),"Oct 2026");
assert.equal(ctx.seriesLabel({name:"Import prices",seasonal_adjustment:"NSA"}),"Import prices (NSA)");
assert.equal(ctx.sourceReleaseKey({id:"median_pce",source:"Cleveland Fed"}),"Cleveland Fed · PCE");
assert.equal(ctx.sourceReleaseKey({id:"median_cpi",source:"Cleveland Fed"}),"Cleveland Fed · CPI");
ctx.data.source_releases={BEA:{period:"2026-10",date:"2026-11-25"}};
assert.equal(ctx.matchingRelease("BEA",[{through:"2026-10"}]).date,"2026-11-25");
assert.equal(ctx.matchingRelease("BEA",[{through:"2026-11"}]),null);
assert.equal(ctx.matchingRelease("BEA",[{through:"2026-10"},{through:"2026-11"}]),null);
const periods=[{start:"2020-03",end:"2020-05"}];
assert.equal(JSON.stringify(ctx.recessionBands(["2020-02","2020-03","2020-04","2020-05"],periods)),JSON.stringify([[.5,2.5]]));
assert.equal(JSON.stringify(ctx.recessionBands(["2020-04","2020-05"],periods)),JSON.stringify([[-.5,.5]]));
assert.equal(ctx.recessionBands(["2021-01"],periods).length,0);
const rectangles=[];
const shadeChart={data:{labels:["2020-04"]},chartArea:{left:100,right:300,top:10,bottom:210},scales:{x:{getPixelForValue:n=>100+n*10}},ctx:{save(){},restore(){},fillRect(...args){rectangles.push(args)}}};
const shadePlugin=vm.runInContext("recessionPlugin",ctx);
shadePlugin.beforeDraw(shadeChart,null,{enabled:false,periods});assert.equal(rectangles.length,0);
shadePlugin.beforeDraw(shadeChart,null,{enabled:true,periods});assert.deepEqual(rectangles[0],[100,10,200,200]);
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
assert.deepEqual(rate.options.map(o=>o.value),["year","six","three","annualized","monthly"]);
ctx.selected=["ismi"];ctx.syncRateMode();assert.equal(rate.value,"index");
assert.deepEqual(rate.options.map(o=>o.value),["index"]);
assert.equal(ctx.valueScales(12).y.display,false);
assert.equal(ctx.valueScales(12).ismi.display,true);
ctx.selected=["ismi","forecast"];ctx.syncRateMode();assert.equal(rate.value,"reported");
assert.deepEqual(rate.options.map(o=>o.textContent),["As reported"]);
ctx.selected=["ismi","headline"];ctx.syncRateMode();assert.equal(rate.value,"monthly");
assert.equal(rate.options.some(o=>["reported","index"].includes(o.value)),false);
ctx.selected=["forecast"];ctx.syncRateMode();assert.equal(rate.value,"reported");
ctx.selected=["headline"];ctx.syncRateMode();assert.equal(rate.value,"monthly");
ctx.selected=["headline"];assert.equal(ctx.valueScales(12).ismi.display,false);
console.log("ISMI axes and rate transformations passed for live and PNG font sizes.");
