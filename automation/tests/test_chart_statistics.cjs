"use strict";
const vm=require("node:vm"),fs=require("node:fs"),assert=require("node:assert/strict");
const read=name=>fs.readFileSync(__dirname+"/../../"+name,"utf8");
const app=read("app.js");
const stat=vm.runInNewContext(read("assets/chart-commands.js")+"\n"+
  app.slice(app.indexOf("function chartStatistic("),app.indexOf("function showPlottedStatistic("))+"\nchartStatistic");
const {fit}=require("../../assets/scatter-chart.js");
const pairs=(xs,ys)=>xs.map((x,i)=>({x,y:ys[i]}));

for (const kind of ["variance","standard deviation","std dev"]) {
  assert.equal(stat(kind,[.1,null,.1,.1]).value,0);
  assert.equal(stat(kind,[.1]).value,null);
}
assert.equal(stat("correlation",[.1,.1,.1],[1,2,3]).value,null);
assert.equal(stat("covariance",[.1,.1,.1],[1,2,3]).value,0);
const offsetCurve=fit(pairs([0,1,2,3,4].map(x=>1e12+x),[1,2,5,10,17]),2);
assert.ok(offsetCurve.equation.includes("1000000000002"));
assert.equal(offsetCurve.r2,1);
assert.equal(fit(pairs([1,null,2,3],[2,100,4,6])).slope,2);
assert.equal(fit(pairs([1,2,3,4],[1,4,9,Infinity]),2).r2,1);
assert.equal(fit(pairs([1,null,2],[1,2,3])),null);
for (const p of [-1,101,NaN,undefined]) assert.equal(stat("percentile",[10,20,30],[],p).value,null);
assert.equal(stat("percentile",[10,20,30],[],100).value,30);
assert.equal(stat("average",[1e16,1,-1e16]).value,1/3);
assert.equal(stat("average",[1e308,1e308]).value,1e308);
assert.equal(stat("count",[null,null]).value,0);
for (const k of [1,1e-100,1e-200,1e100,1e200]) {
  assert.ok(Math.abs(stat("correlation",[k,2*k,3*k],[k,3*k,2*k]).value-.5)<1e-12);
}
assert.equal(fit(pairs([1e8,1e8+1,1e8+2],[1,3,5])).equation,"ŷ = 3 + 2 × (x − 100000001)");
assert.ok(fit(pairs([-1,0,1],[1.0001,0,-1.0001])).equation.includes("1.0001"));
assert.equal(stat("median",[-Number.MAX_VALUE,Number.MAX_VALUE]).value,0);
assert.equal(stat("percentile",[-Number.MAX_VALUE,Number.MAX_VALUE],[],25).value,-Number.MAX_VALUE/2);

{
  const dates=["2025-01","2025-02","2025-03","2025-04","2025-05"];
  const gap={kind:"subtract",ids:["headline","core"],selectedGap:true,sourceUnit:"percent",sourceRates:["year","year"]};
  const series=gap.ids.map(id=>({id}));
  const slice=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)));
  const context={data:{dates,series},chartAnalysis:[gap],chartSeries:()=>series,quarterlyChart:()=>false,
    $:id=>({value:id==="start"?dates[0]:dates.at(-1)}),pngHorizon:()=>"y/y",
    deriveChartValues:()=>({input:{dates},values:[null,-0.2,null,0.6,null]})};
  vm.runInNewContext(read("assets/chart-commands.js")+"\n"+
    slice("function analysisInput(","const growthMonths")+
    slice("function pngAnalysisUnits(","function pngDatasetUnits(")+
    slice("function applyAnalysisSeriesCommand(","function showPlottedStatistic(")+
    slice("const formatAnalysisValue =","const analysisObservationCount =")+
    app.match(/const analysisObservationCount = .*/)[0],context);
  assert.equal(context.applyAnalysisSeriesCommand({action:"stat",kind:"mean"},0).message,
    "Mean of the gap = 0.2 pp · 2025-02 to 2025-04 · 2 observations.");
}
