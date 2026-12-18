"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const source=fs.readFileSync(path.join(__dirname,"../../app.js"),"utf8");
let saved="",idle;
const context={window:{requestIdleCallback:f=>{idle=f;}},localStorage:{
  getItem:()=>saved,setItem:(_,v)=>{saved=v;}
}};
vm.runInNewContext(source.slice(source.indexOf("function economicChartRequest("),source.indexOf("function outlookEdit(")),context);
const {economicChartRequest:plan,chartMismatch:check,queueRegression:queue,localRegressions:rows}=context;
const query="compare headline and core CPI inflation";
const expected=plan(query);
const lines=["cpi","core_cpi"].map(seriesId=>({seriesId,economicRate:"year",data:[null,2]}));
assert.equal(check(expected,lines),undefined);
assert.equal(check(expected,lines.slice(1)),"series");
assert.equal(check(expected,[lines[0],lines[0]]),"series");
assert.equal(check(expected,[lines[0],{...lines[1],economicRate:"monthly"}]),"rate");
assert.equal(check(expected,[lines[0],{...lines[1],data:[null,NaN]}]),"observations");
assert.equal(check({...expected,period:["2015-01"]},lines,"2015-01"),undefined);
assert.equal(check({...expected,period:["2015"]},lines,"2020-01"),"dates");
for (const q of ["add CPI inflation","CPI and PCE food inflation","PCE shelter inflation",
  "CPI inflation vs SPF forecasts","year over year CPI inflation vs monthly PCE inflation",
  "CPI inflation contribution","core CPI inflation as a bar chart"]) assert.equal(plan(q),undefined,q);
queue(query);
assert.equal(saved,"");
idle();
queue(query);idle();
assert.equal(rows()[0].count,2);
assert.equal(rows()[0].result.series.join(","),"cpi,core_cpi");
queue("SPF CPI 5y5y");idle();
assert.equal(rows()[1].result.series[0],"exp_spf_cpi_5_5");
queue("Alex private@example.org CPI inflation");idle();
assert.equal(rows().length,2);
assert(!saved.includes("Alex"));
saved="bad JSON";
assert.equal(rows().length,0);
context.localStorage.setItem=()=>{throw Error("quota");};
queue(query);idle();
console.log("Economic chart plans, mismatch detection and private regression cases passed.");
