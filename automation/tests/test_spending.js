"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const root=path.join(__dirname,"../.."),source=fs.readFileSync(path.join(root,"app.js"),"utf8"),data=JSON.parse(fs.readFileSync(path.join(root,"spending-data.json"),"utf8"));
const nominalRows=data.series.filter(s=>s.chart_only);
assert.equal(nominalRows.length,37);
assert.ok(nominalRows.every(s=>s.dashboard_only && s.price_basis==="Nominal" && s.levels.some(Number.isFinite)));
data.series=data.series.filter(s=>!s.chart_only);
const rate={value:"year",options:[],closest:()=>({}),replaceChildren(...v){this.options=v}},ctx=vm.createContext({spendingView:true,data,selected:["real_pce","news_sentiment"],previousRate:"year",chartRates:{},heatmapRates:{},$:()=>rate,document:{createElement:()=>({})},format:v=>v==null?"â€”":v.toFixed(2),axisLabel:()=>"Percent"});
ctx.chartGenie=false;
vm.runInContext(source.slice(source.indexOf("function hasReportedMeasures()"),source.indexOf("function latest()"))+source.slice(source.indexOf("function heatmapSeries("),source.indexOf("function renderHeatmap("))+source.slice(source.indexOf("function chartValuesFor("),source.indexOf("function draw(")),ctx);
assert.equal(ctx.selectedChartType(),"bar","Real activity defaults to bars");
ctx.activityChartStyle="line";assert.equal(ctx.selectedChartType(),"line");
ctx.activityChartStyle="bar";ctx.spendingView=false;assert.equal(ctx.selectedChartType(),"line","Inflation must remain a line chart");
ctx.spendingView=true;
const fixtureDates=["2026-01","2026-02","2026-03","2026-04","2026-05","2026-06","2026-07"];
const monthlyFixture={id:"fixture",frequency:"Monthly",through:"2026-07",levels:[90,100,110,110,130,150,200],rates:{}};
const quarterlyFixture=ctx.asQuarterlySeries(monthlyFixture,fixtureDates);
const annualClose={frequency:"Annual",rates:{reported:[null,null,null,null,null,123,null]}};
assert.equal(ctx.asQuarterlySeries(annualClose,fixtureDates),annualClose,"Preserve annual closes on their recorded dates in mixed-frequency plots");
assert.equal(quarterlyFixture.through,"2026-06","An incomplete quarter must not become an observation");
assert.equal(quarterlyFixture.levels[2],100);assert.equal(quarterlyFixture.levels[5],130);
assert.ok(Math.abs(quarterlyFixture.rates.three[5]-((130/100)**4-1)*100)<1e-10,"Growth uses quarterly average levels, not end-month rates");
assert.ok(quarterlyFixture.rates.monthly.every(v=>v===null));
const missingFixture=ctx.asQuarterlySeries({...monthlyFixture,levels:[90,null,110,110,130,150,200]},fixtureDates);
assert.equal(missingFixture.levels[2],null);assert.equal(missingFixture.rates.three[5],null);
const sentimentFixture=ctx.asQuarterlySeries({...monthlyFixture,measure_type:"sentiment",rates:{reported:[1,2,3,4,5,6,7]}},fixtureDates);
assert.equal(sentimentFixture.rates.reported[2],2);assert.equal(sentimentFixture.rates.reported[5],5);
const utilization=ctx.asQuarterlySeries({...monthlyFixture,measure_type:'utilization',unit:'percent',rates:{reported:[70,71,72,73,74,75,76]}},fixtureDates);
assert.equal(utilization.rates.reported[2],71);assert.equal(utilization.rates.reported[5],74);
assert.ok(utilization.rates.year.every(v=>v===null),'Capacity utilization is never a growth rate');
assert.equal(ctx.hasSeriesRates(utilization),false);
const official=data.series.find(s=>s.id==='real_pce');
assert.equal(ctx.asQuarterlySeries(official,data.dates).aggregation,"BEA published quarterly levels");
for(const s of data.series.filter(s=>s.id.startsWith('real_services_'))){
 assert.ok(s.quarterly?.rates.three.some(Number.isFinite),s.id+' retains published quarterly data');
 assert.equal(ctx.displaySeriesName(s,true).includes('Real PCE'),false,'Avoid repeating the services parent label');
}
assert.ok(data.groups.some(g=>g[0]==='Businesses · Industrial production by market'));
for(const id of ['census_materials','census_orders']){
 const s=data.series.find(s=>s.id===id);
 assert.equal(s.frequency,'Quarterly');assert.equal(ctx.hasSeriesRates(s),false);
 assert.ok(s.rates.reported.some(Number.isFinite));
 for(const rate of ['monthly','annualized','three','six','year']) assert.ok(s.rates[rate].every(v=>v===null),'QPC shares must never become growth rates');
 assert.ok(s.rates.reported.every((v,i)=>v===null || +data.dates[i].slice(5)%3===0),'QPC observations remain at quarter ends');
}
for(const s of data.series){
 const stats=ctx.heatmapSeries(s,data.dates,"year");
 assert.equal(stats.n,s.benchmark_unavailable ? 0 : s.frequency==="Quarterly"?16:s.observation_schedule==="beige_book"?32:48,s.id);
 if(s.benchmark_unavailable) assert.equal(stats.mean,null,s.id+' must not invent a pre-pandemic benchmark');
 else assert.ok(stats.sd>0,s.id+" sample standard deviation");
 if(["sentiment","index"].includes(s.measure_type)){
  assert.equal(ctx.seriesAxis(s),"sentiment");
  for(const horizon of ["monthly","annualized","three","six","year","sentiment"])
   assert.deepEqual(ctx.valuesFor(s,horizon),s.rates.reported,s.id+" index must never be transformed");
  const plotted=ctx.chartValuesFor(s,"year"),baseline=plotted.filter((v,i)=>data.dates[i]>="2016-01"&&data.dates[i]<="2019-12"&&v!==null),mean=baseline.reduce((a,b)=>a+b,0)/baseline.length;
  assert.ok(Math.abs(mean)<1e-10);
  assert.ok(Math.abs(baseline.reduce((a,b)=>a+(b-mean)**2,0)/(baseline.length-1)-1)<1e-10);
  assert.ok(!ctx.displayValue(s,2).includes("%"));
  assert.equal(ctx.heatmapSeries(s,data.dates,"monthly").mean,stats.mean);
 } else if(["real_flow","activity_level"].includes(s.measure_type)) {
  assert.equal(ctx.seriesAxis(s),"right","Dollar flows use a separate axis beside growth rates");
  assert.equal(ctx.hasSeriesRates(s),false);
  for(const horizon of ["monthly","annualized","three","six","year"])
   assert.deepEqual(ctx.valuesFor(s,horizon),s.rates.reported,"Signed flows must never become percentage growth");
  assert.ok(ctx.displayValue(s,-12).includes(s.unit === "billions" ? "bn" : s.unit === "thousands" ? "thousand" : "mn"));
  assert.ok(!ctx.displayValue(s,-12).includes("%"));
  const saved=ctx.selected;ctx.selected=[s.id];assert.equal(ctx.seriesAxis(s),"y");ctx.selected=saved;
 } else assert.equal(ctx.seriesAxis(s),"y");
}
{
 const investment=structuredClone(data.series.find(s=>s.id==="real_residential"));
 const i=data.dates.indexOf(investment.through);
 investment.levels[i-12]=null;
 investment.rates.year[i]=null;
 ctx.chartRates[investment.id]="level";
 assert.equal(ctx.valuesFor(investment,"series")[i],investment.levels[i]);
 const stats=ctx.heatmapSeries(investment,data.dates,ctx.heatmapRowRate(investment,true));
 assert.equal(stats.values[i],null,"Missing year-ago investment leaves quarterly growth blank");
 assert.equal(stats.latestIndex,i-3);
 assert.equal(ctx.heatmapPeriod(investment,data.dates[stats.latestIndex],true,ctx.heatmapCurrent(stats)),
   ctx.heatmapPeriod(investment,data.dates[i-3],false,investment.rates.year[i-3]),"Date the latest growth by its own quarter");
 delete ctx.chartRates[investment.id];
}
const kept=ctx.selected;ctx.selected=["real_pce","housing_starts","vehicle_assemblies"];
const housing=data.series.find(s=>s.id==="housing_starts"),vehicles=data.series.find(s=>s.id==="vehicle_assemblies");
assert.equal(ctx.seriesAxis(housing),"y");assert.equal(ctx.seriesAxis(vehicles),"right");
for(const horizon of ["year","six","three","annualized","monthly"]) {
 assert.deepEqual(Array.from(ctx.chartValuesFor(housing,horizon)),housing.rates[horizon]);
 assert.deepEqual(ctx.valuesFor(housing,horizon),housing.rates[horizon]);
}
assert.equal(ctx.hasSeriesRates(housing),true);
assert.equal(ctx.legendRateLabel(housing,"year"),"12-month");ctx.selected=kept;
for(const id of ["real_residential","housing_starts","housing_permits","housing_under_construction","housing_completions","new_home_sales"]) {
 const series=data.series.find(s=>s.id===id);
 assert.ok(ctx.rateChoices(null,[series]).some(([rate])=>rate==="level"),id);
 ctx.chartRates[id]="level";
 assert.equal(ctx.selectedSeriesRate(series,"series"),"level",id);
 assert.deepEqual(ctx.valuesFor(series,"series"),series.levels,id);
 assert.deepEqual(ctx.heatmapSeries(series,data.dates,"heatmap").values,series.rates.year,id);
 assert.equal(ctx.seriesRateLabel(series,"series"),series.level_unit,id);
 delete ctx.chartRates[id];
}
ctx.selected=["housing_starts","real_residential"];
Object.assign(ctx.chartRates,{housing_starts:"level",real_residential:"level"});
assert.equal(ctx.seriesAxis(housing),"y");
assert.equal(ctx.seriesAxis(data.series.find(s=>s.id==="real_residential")),"right");
ctx.selected=kept;
delete ctx.chartRates.housing_starts;
delete ctx.chartRates.real_residential;
const foreign=data.groups.find(g=>g[0]==="Foreign · Net exports");
assert.ok(foreign,"One net-exports group replaces the separate trade-balance heading");
const trade=ctx.heatmapHierarchy(foreign[1].map(id=>data.series.find(s=>s.id===id)));
for(const id of ["real_exports","real_imports"]) {
 const row=trade.find(r=>r.series.id===id);assert.equal(row.parent,"real_net_exports");assert.equal(row.depth,1);
}
for(const id of ["real_exports_goods","real_exports_services","real_imports_goods","real_imports_services"]) assert.equal(trade.find(r=>r.series.id===id).depth,2);
ctx.syncRateMode();assert.equal(rate.value,"series");assert.equal(ctx.valueScales(12).sentiment.display,true);assert.equal(ctx.valueScales(12).y.display,true);
for(const basis of ["real","nominal"]){
 const groups=ctx.manufacturingGroups(data.groups,data.series,basis),ids=groups.flatMap(g=>g[1]),manufacturing=groups.filter(g=>g[3]);
 assert.equal(ids.length,data.series.length-7,"Manufacturing must appear once rather than as duplicate nominal and real lists");
 assert.equal(new Set(ids).size,data.series.length-7);assert.equal(manufacturing.length,1);assert.equal(manufacturing[0][1].length,7);
 assert.ok(manufacturing[0][1].every(id=>id.startsWith(basis+"_")));
 assert.equal(ctx.manufacturingVariant("real_gdp",basis,data.series),"real_gdp");
 assert.equal(ctx.manufacturingVariant("real_pce",basis,data.series),"real_pce");
}
for(const s of data.series.filter(s=>s.price_basis==="PPI-adjusted estimate")){
 const nominal=ctx.manufacturingVariant(s.id,"nominal",data.series);
 assert.equal(data.series.find(s=>s.id===nominal).price_basis,"Nominal");
 assert.equal(ctx.manufacturingVariant(nominal,"real",data.series),s.id);
}
ctx.selected=["news_sentiment"];ctx.syncRateMode();assert.equal(rate.value,"series");assert.equal(ctx.valueScales(12).y.display,false);assert.equal(ctx.valueScales(12).sentiment.position,"right");
ctx.selected=["real_pce"];ctx.syncRateMode();assert.equal(rate.value,"series");assert.equal(ctx.valueScales(12).sentiment.display,false);
ctx.selected=["real_gdp","real_pce"];rate.value="monthly";ctx.syncRateMode();
assert.equal(rate.value,"series");


ctx.selected=["real_gdp"];rate.value="three";ctx.syncRateMode();
assert.equal(rate.value,"series");
assert.equal(ctx.seriesRateLabel(data.series.find(s=>s.id==='real_gdp'),'three'),"Quarterly annualized");
assert.equal(ctx.seriesRateLabel(data.series.find(s=>s.id==='real_pce'),'three'),"3-month annualized");
ctx.selected=["real_gdp","news_sentiment"];ctx.syncRateMode();
ctx.selected=["real_pce"];ctx.syncRateMode();
assert.equal(ctx.heatmapScaleMax(),3);
assert.equal(ctx.heatmapColor(-18),ctx.heatmapColor(-3));
assert.equal(ctx.heatmapColor(18),ctx.heatmapColor(3));
assert.equal(new Set([0,1,2,3].map(v=>ctx.heatmapColor(v))).size,4);
assert.equal(ctx.heatmapScore(18,0,1),18,"Display scale must not clip the reported deviation");
assert.ok(ctx.heatmapLegendGradient().startsWith("linear-gradient(to right, "+ctx.heatmapColor(-3)+" 0%"));
assert.ok(ctx.heatmapLegendGradient().endsWith(ctx.heatmapColor(3)+" 100%)"));
const html=fs.readFileSync(path.join(root,"spending.html"),"utf8");
const genie=fs.readFileSync(path.join(root,"chart-genie.html"),"utf8");
const shown=[...genie.matchAll(/data-source-series="([^"]+)"/g)].flatMap(m=>m[1].split(/\s+/));
for(const s of data.series)assert.ok(shown.includes(s.id),s.id+" selected-source explanation");
assert.ok(html.includes('aria-current="page">Real activity'));
assert.ok(fs.readFileSync(path.join(root,"index.html"),"utf8").includes('<h1 class="sr-only">Inflation</h1>'));
assert.ok(source.includes('spendingView ? ["real_pce"] : ["headline", "core"]'));
ctx.previousRate="year";ctx.selected=["output_gap"];ctx.syncRateMode();assert.equal(rate.value,"series");
const gap=data.series.find(s=>s.id==="output_gap");
assert.equal(gap.unit,"percent");
assert.deepEqual(gap.levels,gap.rates.reported);
const gaps=gap.rates.reported.filter(Number.isFinite);
assert.ok(gaps.length && gaps.every(x=>x>=-50 && x<=100),"Check the units of actual and potential GDP before publishing");
for(const h of ["monthly","three","year","gap"]) assert.deepEqual(ctx.valuesFor(gap,h),gap.rates.reported);
assert.equal(ctx.valueScales(12).y.display,true);
ctx.selected=["output_gap","real_pce"];ctx.syncRateMode();assert.equal(rate.value,"series");
console.log("Spending: all live series, quarterly gaps, sentiment units/right axis, pre-pandemic standardization, source definitions and unchanged inflation title passed.");

ctx.selected=["gscpi","epu"];ctx.syncRateMode();assert.equal(rate.value,"series");assert.equal(ctx.valueScales(12).y.display,false);assert.equal(ctx.valueScales(12).sentiment.title.text,"Indexes (std. dev.)");
ctx.selected=["real_gdp","gscpi"];ctx.syncRateMode();const qPressure=ctx.asQuarterlySeries(data.series.find(s=>s.id==="gscpi"),data.dates);assert.ok(qPressure.rates.reported.some(Number.isFinite));assert.ok(qPressure.rates.year.every(v=>v===null));

for (const id of ['bbscdi','scb_sentiment']) {
 const s=data.series.find(s=>s.id===id),i=data.dates.indexOf('2026-08');
 assert.equal(s.rates.reported[i],null,'Non-release months remain missing');
 const q=ctx.asQuarterlySeries(s,data.dates),j=data.dates.indexOf('2026-09');
 const values=s.rates.reported.slice(j-2,j+1).filter(Number.isFinite);
 assert.equal(q.rates.reported[j],values.reduce((a,b)=>a+b,0)/values.length);
 assert.equal(q.aggregation,'Quarterly average of Beige Book releases');
 assert.ok(q.through<=s.through,'Quarterly averages cannot extend beyond the source vintage');
 assert.equal(+q.through.slice(5)%3,0,'Quarterly averages are placed at quarter ends');
 if (+s.through.slice(5)%3) {
  const end=s.through.slice(0,5)+String(Math.ceil(+s.through.slice(5)/3)*3).padStart(2,'0');
  assert.equal(q.rates.reported[data.dates.indexOf(end)] ?? null,null,'An incomplete quarter is not synthesized');
 }
}
