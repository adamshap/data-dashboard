"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const root=path.join(__dirname,"../.."),source=fs.readFileSync(path.join(root,"app.js"),"utf8"),data=JSON.parse(fs.readFileSync(path.join(root,"spending-data.json"),"utf8"));
const rate={value:"year",options:[],replaceChildren(...v){this.options=v}},ctx=vm.createContext({spendingView:true,data,selected:["real_pce","news_sentiment"],previousRate:"year",$:()=>rate,document:{createElement:()=>({})},format:v=>v==null?"—":v.toFixed(2),axisLabel:()=>"Percent"});
vm.runInContext(source.slice(source.indexOf("function hasReportedMeasures()"),source.indexOf("function latest()"))+source.slice(source.indexOf("function heatmapSeries("),source.indexOf("function renderHeatmap("))+source.slice(source.indexOf("function chartValuesFor("),source.indexOf("function draw(")),ctx);
assert.equal(ctx.selectedChartType(),"bar","Real activity defaults to bars");
ctx.activityChartStyle="line";assert.equal(ctx.selectedChartType(),"line");
ctx.activityChartStyle="bar";ctx.spendingView=false;assert.equal(ctx.selectedChartType(),"line","Inflation must remain a line chart");
ctx.spendingView=true;
const fixtureDates=["2026-01","2026-02","2026-03","2026-04","2026-05","2026-06","2026-07"];
const monthlyFixture={id:"fixture",frequency:"Monthly",through:"2026-07",levels:[90,100,110,110,130,150,200],rates:{}};
const quarterlyFixture=ctx.asQuarterlySeries(monthlyFixture,fixtureDates);
assert.equal(quarterlyFixture.through,"2026-06","An incomplete quarter must not become an observation");
assert.equal(quarterlyFixture.levels[2],100);assert.equal(quarterlyFixture.levels[5],130);
assert.ok(Math.abs(quarterlyFixture.rates.three[5]-((130/100)**4-1)*100)<1e-10,"Growth uses quarterly average levels, not end-month rates");
assert.ok(quarterlyFixture.rates.monthly.every(v=>v===null));
const missingFixture=ctx.asQuarterlySeries({...monthlyFixture,levels:[90,null,110,110,130,150,200]},fixtureDates);
assert.equal(missingFixture.levels[2],null);assert.equal(missingFixture.rates.three[5],null);
const sentimentFixture=ctx.asQuarterlySeries({...monthlyFixture,measure_type:"sentiment",rates:{reported:[1,2,3,4,5,6,7]}},fixtureDates);
assert.equal(sentimentFixture.rates.reported[2],2);assert.equal(sentimentFixture.rates.reported[5],5);
const official=data.series.find(s=>s.id==='real_pce');
assert.equal(ctx.asQuarterlySeries(official,data.dates).aggregation,"BEA published quarterly levels");
for(const s of data.series){
 const stats=ctx.heatmapSeries(s,data.dates,"year");
 assert.equal(stats.n,s.frequency==="Quarterly"?16:48,s.id);
 assert.ok(stats.sd>0,s.id+" sample standard deviation");
 if(["sentiment","index"].includes(s.measure_type)){
  assert.equal(ctx.seriesAxis(s),"sentiment");
  for(const horizon of ["monthly","annualized","three","six","year","sentiment"])
   assert.deepEqual(ctx.valuesFor(s,horizon),s.rates.reported,s.id+" index must never be transformed");
  const plotted=ctx.chartValuesFor(s,"year"),baseline=plotted.filter((v,i)=>data.dates[i]>="2016-01"&&data.dates[i]<="2019-12"&&v!==null),mean=baseline.reduce((a,b)=>a+b,0)/baseline.length;
  assert.ok(Math.abs(mean)<1e-10);
  assert.ok(Math.abs(baseline.reduce((a,b)=>a+(b-mean)**2,0)/(baseline.length-1)-1)<1e-10);
  assert.ok(!ctx.displayValue(s,2).includes("%"));
  assert.equal(ctx.heatmapSeries(s,data.dates,"monthly").mean,stats.mean);
 } else assert.equal(ctx.seriesAxis(s),"y");
}
ctx.syncRateMode();assert.equal(rate.value,"year");assert.equal(ctx.valueScales(12).sentiment.display,true);assert.equal(ctx.valueScales(12).y.display,true);
for(const basis of ["real","nominal"]){
 const groups=ctx.manufacturingGroups(data.groups,data.series,basis),ids=groups.flatMap(g=>g[1]),manufacturing=groups.filter(g=>g[3]);
 assert.equal(ids.length,66,"Manufacturing must appear once rather than as duplicate nominal and real lists");
 assert.equal(new Set(ids).size,66);assert.equal(manufacturing.length,1);assert.equal(manufacturing[0][1].length,7);
 assert.ok(manufacturing[0][1].every(id=>id.startsWith(basis+"_")));
 assert.equal(ctx.manufacturingVariant("real_gdp",basis,data.series),"real_gdp");
 assert.equal(ctx.manufacturingVariant("real_pce",basis,data.series),"real_pce");
}
for(const s of data.series.filter(s=>s.price_basis==="PPI-adjusted estimate")){
 const nominal=ctx.manufacturingVariant(s.id,"nominal",data.series);
 assert.equal(data.series.find(s=>s.id===nominal).price_basis,"Nominal");
 assert.equal(ctx.manufacturingVariant(nominal,"real",data.series),s.id);
}
ctx.selected=["news_sentiment"];ctx.syncRateMode();assert.equal(rate.value,"sentiment");assert.equal(ctx.valueScales(12).y.display,false);assert.equal(ctx.valueScales(12).sentiment.position,"right");
ctx.selected=["real_pce"];ctx.syncRateMode();assert.equal(rate.value,"year");assert.equal(ctx.valueScales(12).sentiment.display,false);
ctx.selected=["real_gdp","real_pce"];rate.value="monthly";ctx.syncRateMode();
assert.equal(rate.value,"year","Adding quarterly data must replace an unsupported monthly rate");
assert.deepEqual(rate.options.map(o=>o.value),["year","six","three"]);
assert.equal(rate.options[2].textContent,"Quarterly (ann.)");
ctx.selected=["real_gdp"];rate.value="three";ctx.syncRateMode();
assert.equal(rate.value,"three");assert.equal(rate.options[2].textContent,"Quarterly (ann.)");
assert.equal(ctx.seriesRateLabel(data.series.find(s=>s.id==='real_gdp'),'three'),"Quarterly annualized");
assert.equal(ctx.seriesRateLabel(data.series.find(s=>s.id==='real_pce'),'three'),"3-month annualized");
ctx.selected=["real_gdp","news_sentiment"];ctx.syncRateMode();assert.equal(rate.options.length,3);
ctx.selected=["real_pce"];ctx.syncRateMode();assert.deepEqual(rate.options.map(o=>o.value),["year","six","three","annualized","monthly"]);
assert.equal(ctx.heatmapScaleMax(),3);
assert.equal(ctx.heatmapColor(-18),ctx.heatmapColor(-3));
assert.equal(ctx.heatmapColor(18),ctx.heatmapColor(3));
assert.equal(new Set([0,1,2,3].map(v=>ctx.heatmapColor(v))).size,4);
assert.equal(ctx.heatmapScore(18,0,1),18,"Display scale must not clip the reported deviation");
assert.ok(ctx.heatmapLegendGradient().startsWith("linear-gradient(to right, "+ctx.heatmapColor(-3)+" 0%"));
assert.ok(ctx.heatmapLegendGradient().endsWith(ctx.heatmapColor(3)+" 100%)"));
const html=fs.readFileSync(path.join(root,"spending.html"),"utf8");
const shown=[...html.matchAll(/data-source-series="([^"]+)"/g)].flatMap(m=>m[1].split(/\s+/));
for(const s of data.series)assert.ok(shown.includes(s.id),s.id+" selected-source explanation");
assert.ok(html.includes('aria-current="page">Real activity'));
assert.ok(fs.readFileSync(path.join(root,"index.html"),"utf8").includes('<h1>Inflation dashboard</h1>'));
assert.ok(source.includes('spendingView ? ["real_pce"] : ["headline", "core"]'));
ctx.previousRate="year";ctx.selected=["output_gap"];ctx.syncRateMode();assert.equal(rate.value,"gap");
const gap=data.series.find(s=>s.id==="output_gap");
for(const h of ["monthly","three","year","gap"]) assert.deepEqual(ctx.valuesFor(gap,h),gap.rates.reported);
assert.equal(ctx.valueScales(12).y.display,true);
ctx.selected=["output_gap","real_pce"];ctx.syncRateMode();assert.equal(rate.value,"three","Restore the rate selected before viewing the output gap");
console.log("Spending: all 73 series, quarterly gaps, sentiment units/right axis, pre-pandemic standardization, source definitions and unchanged inflation title passed.");

ctx.selected=["gscpi","epu"];ctx.syncRateMode();assert.equal(rate.value,"sentiment");assert.equal(rate.options[0].textContent,"Index level");assert.equal(ctx.valueScales(12).y.display,false);assert.equal(ctx.valueScales(12).sentiment.title.text,"Indexes (std. dev.)");
ctx.selected=["real_gdp","gscpi"];ctx.syncRateMode();assert.equal(rate.options.length,3);const qPressure=ctx.asQuarterlySeries(data.series.find(s=>s.id==="gscpi"),data.dates);assert.ok(qPressure.rates.reported.some(Number.isFinite));assert.ok(qPressure.rates.year.every(v=>v===null));
