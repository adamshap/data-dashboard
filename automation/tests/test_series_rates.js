"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const root=path.join(__dirname,"../.."),source=fs.readFileSync(path.join(root,"app.js"),"utf8");
for (const [file,spendingView,laborView] of [["data.json",false,false],["spending-data.json",true,false],["labor-data.json",false,true]]) {
 const data=JSON.parse(fs.readFileSync(path.join(root,file),"utf8"));
 const ctx=vm.createContext({data,spendingView,laborView,selected:[],chartRates:{},heatmapRates:{},horizons:["monthly","annualized","three","six","year"],format:v=>v==null?"—":v.toFixed(2)});
 vm.runInContext(source.slice(source.indexOf("function hasReportedMeasures()"),source.indexOf("function latest()"))+source.slice(source.indexOf("function heatmapSeries("),source.indexOf("function renderHeatmap("))+source.slice(source.indexOf("function comparisonStatistics("),source.indexOf("function rateModeLabel(")),ctx);
 for (const s of data.series) {
  if (!ctx.hasSeriesRates(s)) {
   for (const h of ["monthly","three","year"]) {
    ctx.chartRates[s.id]=h;ctx.heatmapRates[s.id]=h;
    assert.deepEqual(ctx.valuesFor(s,"series"),s.rates.reported,s.id+" keeps its published units");
    assert.deepEqual(ctx.heatmapSeries(s,data.dates,"heatmap").values,s.rates.reported);
   }
  } else for (const h of ["monthly","annualized","three","six","year"]) {
   if (!s.rates[h]?.some(Number.isFinite)) continue;
   ctx.chartRates[s.id]=h;ctx.heatmapRates[s.id]=h;
   assert.deepEqual(ctx.valuesFor(s,"series"),s.rates[h],s.id+" chart "+h);
   assert.deepEqual(ctx.heatmapSeries(s,data.dates,"heatmap").values,s.rates[h],s.id+" heat map "+h);
  }
 }
 if (!spendingView && !laborView) {
  const a=data.series.find(s=>s.id==="headline"),b=data.series.find(s=>s.id==="core");
  ctx.chartRates.headline="monthly";ctx.chartRates.core="year";
  assert.deepEqual(ctx.valuesFor(a,"series"),a.rates.monthly);
  assert.deepEqual(ctx.valuesFor(b,"series"),b.rates.year);
  assert.equal(ctx.comparisonStatistics(a,b,"series",data.dates,"2020-01","2026-10").compatible,false,"Different horizons cannot produce an average gap");
  ctx.chartRates.core="monthly";assert.equal(ctx.comparisonStatistics(a,b,"series",data.dates,"2020-01","2026-10").compatible,true);
 }
 if (spendingView) {
  const pce=data.series.find(s=>s.id==="real_pce"),gdp=data.series.find(s=>s.id==="real_gdp");
  ctx.selected=["real_pce","real_gdp"];ctx.chartRates.real_pce="monthly";ctx.chartRates.real_gdp="year";
  const q=ctx.asQuarterlySeries(pce,data.dates);
  assert.deepEqual(ctx.valuesFor(q,"series"),q.rates.three,"A quarterly chart converts the monthly choice to quarterly growth");
  assert.deepEqual(ctx.valuesFor(gdp,"series"),gdp.rates.year);
 }
}
console.log("Independent chart/heat-map rates: all three datasets, published units, quarterly aggregation and comparison compatibility passed.");
