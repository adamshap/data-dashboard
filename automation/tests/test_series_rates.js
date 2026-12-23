"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const root=path.join(__dirname,"../.."),source=fs.readFileSync(path.join(root,"app.js"),"utf8");
for (const [file,spendingView,laborView] of [["data.json",false,false],["spending-data.json",true,false],["labor-data.json",false,true]]) {
 const data=JSON.parse(fs.readFileSync(path.join(root,file),"utf8"));
 const ctx=vm.createContext({data,spendingView,laborView,selected:[],chartRates:{},heatmapRates:{},chartAxes:{},horizons:["monthly","annualized","three","six","year"],format:v=>v==null?"—":v.toFixed(2),$:()=>({value:"series"})});
 ctx.chartGenie=false;
 vm.runInContext(source.slice(source.indexOf("function hasReportedMeasures()"),source.indexOf("function latest()"))+source.slice(source.indexOf("function heatmapSeries("),source.indexOf("function renderHeatmap("))+source.slice(source.indexOf("function axisLabel("),source.indexOf("function syncPicker("))+source.slice(source.indexOf("function chartValuesFor("),source.indexOf("function draw(")),ctx);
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
   assert.deepEqual(ctx.heatmapSeries(s,data.dates,"heatmap").values,s.measure_type==="breadth" ? s.rates.reported : s.rates.year,s.id+" heat map stays year-over-year when chart rate is "+h);
  }
 }
 if (!laborView) {
  const movable=data.series.find(s=>ctx.hasSeriesRates(s));ctx.selected=[movable.id];
  const before=ctx.valuesFor(movable,"series");ctx.chartAxes[movable.id]="right";
  assert.equal(ctx.seriesAxis(movable),"right");assert.equal(ctx.valueScales(12).right.position,"right");
  assert.equal(ctx.valueScales(12).right.display,true);assert.equal(ctx.valueScales(12).y.display,false);
  assert.deepEqual(ctx.valuesFor(movable,"series"),before,"Axis changes never transform observations");
  ctx.chartAxes[movable.id]="left";assert.equal(ctx.seriesAxis(movable),"y");
  for (const item of data.series) assert.ok(ctx.fullSeriesDefinition(item).startsWith(item.provider_name || item.name));
  const index=data.series.find(s=>ctx.isIndexMeasure(s));
  if (index) {
   ctx.selected=[index.id];const values=ctx.chartValuesFor(index,"series");ctx.chartAxes[index.id]="left";
   assert.equal(ctx.seriesAxis(index),"sentimentLeft");assert.equal(ctx.valueScales(12).sentimentLeft.position,"left");
   assert.deepEqual(ctx.chartValuesFor(index,"series"),values,"Moving an index keeps its standardized scale");
  }
  if (data.series.some(s=>s.id==="ismi")) {
   for (const id of ["ismi","ismi_core_pce","ismi_cpi","ismi_core_cpi"]) {
    const row=data.series.find(s=>s.id===id);
    assert.ok(row && row.measure_type==="momentum" && row.unit==="share",id);
    ctx.chartAxes[id]="left";
    assert.equal(ctx.seriesAxis(row),"ismi","ISMI always retains its independent share axis");
    assert.equal(ctx.hasSeriesRates(row),false,id);
    assert.deepEqual(ctx.valuesFor(row,"year"),row.rates.reported,id);
    assert.equal(ctx.heatmapNumber(row,-.114),"-0.114");
    assert.equal(ctx.heatmapNumber(row,-.000499),"0.000");
    assert.equal(ctx.displaySeriesName(row,true),row.name);
   }
  }
 }
 if (laborView) {
  for (const item of data.series.filter(s=>ctx.hasSeriesRates(s) && !ctx.isEmploymentCount(s))) {
   ctx.selected=[item.id];ctx.chartRates[item.id]="level";
   assert.equal(ctx.selectedSeriesRate(item,"series"),"level",item.id+" keeps the Levels selection");
   assert.deepEqual(ctx.valuesFor(item,"series"),item.levels,item.id+" Levels use source observations");
   assert.deepEqual(ctx.chartValuesFor(item,"series"),item.levels,item.id+" single-series level chart");
   assert.equal(ctx.seriesRateLabel(item,"series"),item.level_unit,item.id+" level units");
   assert.equal(ctx.axisLabel("y"),item.level_unit,item.id+" level axis title");
   assert.deepEqual(ctx.heatmapSeries(item,data.dates,"heatmap").values,item.rates.year,item.id+" level choice does not change heat map");
   ctx.chartRates[item.id]="year";
   assert.deepEqual(ctx.valuesFor(item,"series"),item.rates.year,item.id+" switching back restores growth");
  }
 }
 if (laborView) {
  const earnings=data.series.find(s=>s.id==="leu0252911300q"),hourly=data.series.find(s=>s.id==="ces0500000003");
  ctx.selected=[earnings.id,hourly.id];ctx.chartRates[earnings.id]="level";ctx.chartRates[hourly.id]="level";
  const quarterly=ctx.chartSeries(),qHourly=quarterly.find(s=>s.id===hourly.id);
  assert.equal(qHourly.frequency,"Quarterly");
  assert.deepEqual(ctx.valuesFor(qHourly,"series"),qHourly.levels,"Monthly levels keep quarterly aggregation when a quarterly series is selected");
  const qi=qHourly.levels.findIndex(Number.isFinite);
  assert.ok(Math.abs(qHourly.levels[qi]-hourly.levels.slice(qi-2,qi+1).reduce((a,b)=>a+b,0)/3) < 1e-10);
  assert.deepEqual(ctx.valuesFor(quarterly.find(s=>s.id===earnings.id),"series"),earnings.levels);
  const u=data.series.find(s=>s.id==="unrate"),jobs=data.series.find(s=>s.id==="payems_change");
  ctx.selected=[u.id,jobs.id];
  assert.equal(ctx.laborNormalized("series"),true,"Different units on one labor axis are standardized");
  ctx.chartAxes[jobs.id]="right";
  assert.equal(ctx.laborNormalized("series"),false,"Separate axes keep native units");
  assert.deepEqual(ctx.chartValuesFor(u,"series"),u.rates.reported);
  assert.deepEqual(ctx.chartValuesFor(jobs,"series"),jobs.rates.reported);
  assert.equal(ctx.axisLabel("y"),"Percent");
  assert.ok(ctx.axisLabel("right").toLowerCase().includes("thousand"));
 }
 for (const item of data.series) assert.ok(ctx.briefSeriesDefinition(item).length <= 180,item.id+" brief definition");
 const sample=[{yAxisID:"y",data:[-2,3]},{yAxisID:"right",data:[100,500]}];
 const bounds=ctx.barAxisBounds(sample),fraction=b=>-b.min/(b.max-b.min);
 assert.ok(Math.abs(fraction(bounds.y)-fraction(bounds.right)) < 1e-12,"Bar axes put zero at the same relative height");
 assert.ok(bounds.y.min <= -2 && bounds.y.max >= 3 && bounds.right.max >= 500);
 ctx.activityChartStyle="bar";ctx.selected=[data.series[0].id];
 if (ctx.selectedChartType() === "bar") assert.ok(Number.isFinite(ctx.valueScales(12,sample).y.min));
 ctx.activityChartStyle="line";assert.equal(ctx.valueScales(12,sample).y.min,undefined,"Line chart scaling remains independent");
 if (!spendingView && !laborView) {
  const a=data.series.find(s=>s.id==="headline"),b=data.series.find(s=>s.id==="core");
  ctx.chartRates.headline="monthly";ctx.chartRates.core="year";
  assert.deepEqual(ctx.valuesFor(a,"series"),a.rates.monthly);
  assert.deepEqual(ctx.valuesFor(b,"series"),b.rates.year);
 }
 if (spendingView) {
  const pce=data.series.find(s=>s.id==="real_pce"),gdp=data.series.find(s=>s.id==="real_gdp");
  ctx.selected=["real_pce","real_gdp"];ctx.chartRates.real_pce="monthly";ctx.chartRates.real_gdp="year";
  const q=ctx.asQuarterlySeries(pce,data.dates);
  assert.deepEqual(ctx.valuesFor(q,"series"),q.rates.three,"A quarterly chart converts the monthly choice to quarterly growth");
  assert.deepEqual(ctx.valuesFor(gdp,"series"),gdp.rates.year);
 }
}
// Direct monthly-window commands must agree with the plotted dashboard rates,
// even when compounding monthly observations would omit the latest CPI month.
{
 const data=JSON.parse(fs.readFileSync(path.join(root,"data.json"),"utf8"));
 const ctx=vm.createContext({data,growthMonths:{month:1,year:12}});
 vm.runInContext(source.slice(source.indexOf("function standardInflationRate("),source.indexOf("function quarterlyFrequencyNotice(")),ctx);
 for (const id of ["headline","core","cpi","core_cpi"]) {
  const item=data.series.find(s=>s.id===id);
  for (const [window,annualize,rate] of [[1,false,"monthly"],[1,true,"annualized"],[3,true,"three"],
          [6,true,"six"],[12,false,"year"],[12,true,"year"]]) {
   const line=ctx.periodGrowthValues({ids:[id],frequency:"month",window,annualize});
   assert.deepEqual(line.values,item.rates[rate],id+" "+rate);
  }
  assert.equal(ctx.standardInflationRate(id,3,false),undefined);
  assert.equal(ctx.standardInflationRate(id,16,true),undefined);
 }
 assert.equal(ctx.standardInflationRate("real_gdp",12,false),undefined);
}
for (const file of ["index.html","spending.html","labor.html"]) {
 const html=fs.readFileSync(path.join(root,file),"utf8");
 assert.match(html,/id="heatmap-rate"><option value="year">Year over year<\/option><option value="monthly">Month over month/);
 assert.match(html,/id="heatmap-sort"[^<]*>.*<option value="release">Latest release/);
}
assert.ok(!source.includes('seriesRateControl(s,"heatmap")'));
console.log("All dashboards: per-series plot rates/axes, yearly and monthly heat maps, preserved units, full definitions and quarterly comparisons passed.");
