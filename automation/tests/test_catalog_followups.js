"use strict";

const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const source=fs.readFileSync(path.join(__dirname,"../../app.js"),"utf8");
const start=source.indexOf("function breadthFollowup(");
const end=source.indexOf("async function runChartCommand(",start);
const context={};
vm.runInNewContext(source.slice(start,end),context);

const breadth=(q,ids)=>Array.from(context.breadthFollowup(q,ids)||[]);
assert.deepEqual(breadth("the expenditure-weighted measure",["cpi_breadth_raw_ge4"]),["cpi_breadth_weighted_ge4"]);
assert.deepEqual(breadth("<0",["pce_breadth_weighted_ge3"]),["pce_breadth_weighted_lt0"]);
assert.deepEqual(breadth("equal-weighted, at least 4%",["pce_breadth_weighted_lt0"]),["pce_breadth_raw_ge4"]);
assert.deepEqual(breadth("below zero",["pce_breadth_raw_ge3","cpi_breadth_weighted_ge4"]),["pce_breadth_raw_lt0","cpi_breadth_weighted_lt0"]);
for(const q of ["above 3%","equal and expenditure weighted","<2%"]) assert.deepEqual(breadth(q,["cpi_breadth_raw_ge4"]),[]);
for (const request of ["CPI breadth above 5%", "CPI breadth 3% or more vs PCE", "unweighted and weighted CPI categories", "CPI breadth m/m y/y"])
  assert.equal(context.parseBreadthRequest(request),null,request);
assert.equal(context.followupLabel("plot core CPI please"),null);
assert.equal(context.followupLabel("could you also add the private sector one to my chart?"),"private sector one");
const group=[
  {id:"a",key:"job openings: total private",parts:["job openings","total private"]},
  {id:"b",key:"job openings: total private",parts:["job openings","total private"]},
];
assert.deepEqual(Array.from(context.catalogFollowupIds("total private measure",[group],new Set())),["a","b"]);
assert.equal(context.catalogFollowupIds("total private measure",[group],new Set(["total private"])),null);

Object.assign(context,{chartGenie:true,scatterView:null,selected:["original","added"],
  lastChartPlot:{kind:"series",ids:["added"]},data:{series:[
    {id:"original",name:"First measure"},{id:"added",name:"Second measure"},{id:"next",name:"Third measure"}]},
  chartGenieGroups:()=>[["group",["original","added","next"]]],pickerContributionGroups:()=>[]});
assert.equal(context.contextualAddition("pls remvoe that line thanks").series,"[added]");
const change=context.contextualAddition("can you swich it to Third measure versoin");
assert.equal(change.source,"added");
assert.deepEqual(Array.from(change.candidates),["next"]);
context.lastChartPlot={kind:"series",ids:["original","added"]};
assert.equal(context.contextualAddition("drop that one").action,"catalogEditSource");
assert.equal(context.recentCatalogEdit("drop that one","original").series,"[original]");
assert.equal(context.contextualAddition("switch it to a bar chart"),null);
