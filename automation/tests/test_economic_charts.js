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
// Check mismatches by injecting incorrect render state independently of the parser.
const state={
  chart:{data:{datasets:lines}},selected:["cpi","core_cpi"],chartText:{},chartAnalysis:[],chartEvents:[],
  calculatorView:null,briefingView:null,scatterView:null,treasuryCurveQuery:null,recessionQuery:null,
  $:id=>({value:id==="start"?"2015-01":"2025-12",checked:false})
};
vm.runInNewContext(source.slice(source.indexOf("function inconclusiveChart("),source.indexOf("async function runChartCommand(")),state);
const ok={message:"OK"};
const verify=(command,proof)=>state.checkChartResult(ok,command,proof);
assert.equal(verify({action:"range"},{ids:["cpi"]}),ok);
const comparison={action:"compare"}, partial={ids:["cpi","core_cpi"],unavailableIds:["core_cpi"]};
const missingCore={...lines[1],data:[null,null]};
state.chart.data.datasets=[lines[0],missingCore];
assert.equal(verify(comparison,partial),ok);
assert(verify(comparison,{ids:partial.ids}).verificationFailed);
assert(verify(comparison,{...partial,rates:["year","monthly"]}).verificationFailed);
state.chart.data.datasets=[{...lines[0],data:[null,null]},missingCore];
assert(verify(comparison,partial).verificationFailed);
state.chart.data.datasets=lines;
for (const [action,proof] of [
  ["range",{ids:["unrate"]}],["compare",{ids:["cpi","core"]}],["deselect",{removed:["cpi"]}],
  ["range",{window:["2016-01","2025-12"]}],["rate",{ids:["cpi"],rates:["monthly"]}],
  ["style",{ids:["cpi"],types:["bar"]}],["scatterPlot"],["openCalculator"]
]) assert(verify({action},proof).verificationFailed,action);
for (const command of [{action:"recessions",enabled:true},{action:"chartText",key:"title",text:"Other"},
    {action:"chartGridlines",hidden:true},{action:"event",label:"Event"},{action:"seriesLabelMode",mode:"direct"}])
  assert(verify(command).verificationFailed,command.action);
state.chartAnalysis.push({kind:"rolling"});
assert(verify({action:"overlay",kind:"rolling"}).verificationFailed);
const clarification={clarification:true,error:"Which one?"};
assert.equal(state.checkChartResult(clarification,{action:"scatterPlot"}),clarification);
const {requestWording:rewrite,regressionExample:fixture,economicChoice:choice}=context;
assert.equal(rewrite("plto core CPI infaltion"),"plot core CPI inflation");
assert.equal(rewrite('set title to "plto my infaltion"'),'set title to "plto my infaltion"');
assert.equal(rewrite("show CPI followed by hide gridlines and finally add PCE"),"show CPI; hide gridlines; add PCE");
assert.equal(choice("show 5 year inflation expectations"),undefined);
assert.equal(choice("show inflation excluding food and energy").candidates.length,2);
assert.equal(fixture("show plto CPI inflation private"),undefined);
assert.equal(fixture("comapre headline and core CPI inflation").result.series.join(","),"cpi,core_cpi");
assert.equal(fixture("move CPI to the right axis").result.seriesAxes.cpi,"right");
assert.equal(fixture("remove unemployment rate").setup[0],"compare CPI and unemployment rate");
assert.equal(fixture("scatter CPI vs unemployment").result.scatterX,"unrate");
assert.equal(fixture("show real GDP").result.series[0],"real_gdp");
assert.equal(fixture("hide gridlines").checkGridlines,"zeroOnly");
console.log("Command wording, step boundaries, clarification, plot verification and local test generation passed.");
