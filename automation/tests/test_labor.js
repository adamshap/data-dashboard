"use strict";
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../app.js'),'utf8');
const data=JSON.parse(fs.readFileSync(path.join(__dirname,'../../labor-data.json'),'utf8'));
const label={hidden:false}, rate={value:'reported',closest:()=>label,replaceChildren(...v){this.options=v}};
const ctx=vm.createContext({laborView:true,spendingView:false,data,selected:['unrate','jtsjor'],activityChartStyle:'line',previousRate:'year',chartRates:{},heatmapRates:{},$:()=>rate,document:{createElement:()=>({})},format:v=>v==null?'—':v.toFixed(1)});
vm.runInContext(source.slice(source.indexOf('function hasReportedMeasures()'),source.indexOf('function latest()'))+source.slice(source.indexOf('function heatmapEligible('),source.indexOf('function renderHeatmap('))+source.slice(source.indexOf('function chartValuesFor('),source.indexOf('function draw(')),ctx);
const get=id=>data.series.find(s=>s.id===id);
assert.equal(ctx.heatmapUnits(get("payems_change"),false)," (Thousands of jobs)");
assert.equal(ctx.heatmapUnits(get("ce16ov_change"),false)," (Thousands of persons)");
assert.equal(ctx.laborDisplay(get('payems_change'),-6,'reported'),'-6 thousand');
assert.equal(ctx.laborDisplay(get('payems_change'),181.6,'reported'),'181.6 thousand');
assert.equal(ctx.laborDisplay(get('unrate'),4,'reported'),'4.0%');
assert.equal(ctx.selectedChartType(),'line');ctx.syncRateMode();assert.equal(rate.value,'series');
assert.equal(label.hidden,true,'Shared rate control is hidden; transformations belong to individual series');
assert.equal(ctx.laborNormalized('reported'),false);
assert.deepEqual(ctx.valuesFor(get('unrate'),'three'),get('unrate').rates.reported,'Unemployment is never compounded');
for (const s of data.series.filter(s=>s.measure_type === 'labor_level')) for(const h of ['year','six','three','annualized','monthly','level','reported']) {
 assert.deepEqual(ctx.valuesFor(s,h),s.rates.reported,s.id+' always retains published values');
 assert.deepEqual(ctx.heatmapSeries(s,data.dates,h).values,s.rates.reported,s.id+' heat map never compounds rates or flows');
}
ctx.selected=['unrate','payems_change'];assert.equal(ctx.laborNormalized('reported'),true);
const standardized=ctx.chartValuesFor(get('unrate'),'reported');const base=standardized.filter((v,i)=>data.dates[i]>='2016-01'&&data.dates[i]<='2019-12'&&Number.isFinite(v));
assert.ok(Math.abs(base.reduce((a,b)=>a+b,0)/base.length)<1e-10);
assert.equal(ctx.laborDisplay(get('payems_change'),100,'reported'),'100 thousand');
assert.equal(ctx.laborDisplay(get('unemployment_gap'),-.3,'reported'),'-0.3 pp');
ctx.selected=['eciwag','ces0500000003'];rate.value='year';assert.equal(ctx.quarterlyChart(),true);assert.ok(!ctx.rateChoices(null).some(([v])=>v==='monthly'));
ctx.syncRateMode();assert.equal(label.hidden,true,'Wage growth has per-series controls');
ctx.chartRates.ces0500000003='monthly';ctx.chartRates.ahetpi='year';
assert.deepEqual(ctx.valuesFor(get('ces0500000003'),'series'),get('ces0500000003').rates.monthly);
assert.deepEqual(ctx.valuesFor(get('ahetpi'),'series'),get('ahetpi').rates.year);
ctx.heatmapRates.ces0500000003='three';
assert.deepEqual(ctx.heatmapSeries(get('ces0500000003'),data.dates,'heatmap').values,get('ces0500000003').rates.year);
assert.deepEqual(ctx.valuesFor(get('unrate'),'series'),get('unrate').rates.reported);
assert.equal(ctx.laborDisplay(get('icsa'),198.345,'reported'),'198.3 thousand');
assert.equal(ctx.heatmapEligible(get('ner_pulse') || {id:'ner_pulse',unit:'thousands',observation_schedule:'weekly',rates:{reported:[1.25]}}),true,'Weekly employment changes belong in the heat map');
const quarterlyWage=ctx.asQuarterlySeries(get('ces0500000003'),data.dates);assert.deepEqual(ctx.valuesFor(quarterlyWage,'series'),quarterlyWage.rates.three,'Monthly choices become quarterly growth in a quarterly chart');
const transformed=ctx.asQuarterlySeries(get('unrate'),data.dates);assert.ok(transformed.rates.reported,'Quarterly averaging of a monthly rate stays a rate');assert.ok(transformed.rates.year.every(v=>v===null));
for(const s of data.series){const stats=ctx.heatmapSeries(s,data.dates,'year');if(s.benchmark_unavailable)assert.equal(stats.mean,null,s.id);}
for(const h of ['monthly','three','six','year']) {
 const s=get('ces0500000003'),stats=ctx.heatmapSeries(s,data.dates,h),raw=s.rates[h].filter((v,i)=>data.dates[i]>='2016-01'&&data.dates[i]<='2019-12'&&Number.isFinite(v));
 assert.ok(Math.abs(stats.mean-raw.reduce((a,b)=>a+b,0)/raw.length)<1e-10);
 assert.deepEqual(ctx.heatmapSeries(get('wgt_data_overall_overall'),data.dates,h).values,get('wgt_data_overall_overall').rates.reported,'Published wage growth stays unchanged across rate choices');
}
assert.equal(ctx.laborSeriesName(get('eciwag'),true),'Wages & salaries · Private industry');
assert.equal(ctx.laborSeriesName(get('eciwag')),'ECI: Wages & salaries · Private industry');
assert.equal(ctx.laborSeriesName(get('ces3000000003'),true),'Manufacturing');
assert.equal(ctx.laborSeriesName(get('ahetpi'),true),'Total Private · Production & nonsupervisory');
assert.equal(ctx.laborSeriesName(get('ces0500000003')),'Hourly earnings · Total Private');
assert.equal(ctx.laborSeriesName(get('real_ces0500000003')),'Real hourly earnings · Total Private');
assert.ok(get('ces0500000003').name.startsWith('Average Hourly Earnings of All Employees'),'Provider names remain intact');
for (const [group,ids] of ctx.heatmapGroups(data.groups)) {
 const original=ids.map(id=>get(id).name),short=ids.map(id=>ctx.laborSeriesName(get(id),true));
 if (new Set(original).size === ids.length) assert.equal(new Set(short).size,ids.length,group+' must keep each measure distinguishable');
}
const html=fs.readFileSync(path.join(__dirname,'../../labor.html'),'utf8');assert.ok(html.includes('data-dashboard="labor"'));assert.ok(!html.includes('id="share"'));assert.ok(fs.readFileSync(path.join(__dirname,'../../chart-genie.html'),'utf8').includes('id="share"'));assert.ok(html.includes('id="labor-heatmap-family"'));
console.log('Labor: native units, mixed-unit comparison, quarterly rates, growth/level separation, heat-map baselines and mobile sharing passed.');

vm.runInContext(source.slice(source.indexOf("function laborPickerGroups("),source.indexOf("function renderPicker("))+source.slice(source.indexOf("function heatmapHierarchy("),source.indexOf("function renderHeatmap(")),ctx);
const picker=ctx.laborPickerGroups(data.groups),pickerIds=picker.flatMap(g=>g[1]);
assert.deepEqual([...pickerIds].sort(),data.groups.flatMap(g=>g[1]).filter(id=>!id.endsWith("_change") || !data.series.some(item=>item.id===id.slice(0,-7) && ctx.isEmploymentCount(item))).sort(),"Every labor measure stays available once, with employment changes in its dropdown");
for (const [key,count] of [["atlanta",3],["adp",3],["indeed",1]]) {
 const extra=picker.filter(g=>g[4]?.key===key);
 assert.ok(extra.length>0,key+" detailed measures remain expandable");
 const prefix=key==="atlanta"?"wgt_":key+"_";
 const main=picker.filter(g=>!g[4]).flatMap(g=>g[1]).filter(id=>id.startsWith(prefix));
 assert.equal(main.length,count,key+" concise main measures");
}
const hourly=data.series.filter(s=>s.group==="Wages · Average hourly earnings");
const nested=ctx.heatmapHierarchy(hourly);
assert.equal(nested.find(r=>r.series.id==="ces0600000003").depth,1);
assert.equal(nested.find(r=>r.series.id==="ces3000000003").depth,2);
assert.ok(nested.findIndex(r=>r.series.id==="ces0600000003")<nested.findIndex(r=>r.series.id==="ces3000000003"));
console.log("Labor picker: compact main wage measures, all details retained exactly once, and visible wage subcategory nesting passed.");

vm.runInContext(source.slice(source.indexOf("function pickerSeriesName("),source.indexOf("function renderPicker(")),ctx);
const cost=picker.filter(g=>g[5]==="Employment cost index");
assert.equal(cost.length,3,"ECI groups separate wages, compensation and benefits");
assert.equal(ctx.pickerSeriesName(get("eciwag")),"Private industry");
assert.equal(ctx.pickerSeriesName(get("ahetpi")),"Production & nonsupervisory");
assert.equal(ctx.pickerSeriesName(get("jtshir")),"Hiring rate");
const vacancies=picker.filter(g=>g[5]==="Job openings");
assert.equal(vacancies.length,2,"Job opening rates and levels have distinct subcategory headings");
assert.ok(vacancies.find(g=>g[0].includes("Rates")).at(1).every(id=>get(id).unit==="percent"));
assert.ok(vacancies.find(g=>g[0].includes("Levels")).at(1).every(id=>get(id).unit==="thousands"));

const laborCosts=picker.filter(g=>g[2]==="Compensation & unit labor costs");
assert.equal(laborCosts.length,3,"Labor costs organized once by sector");
assert.equal(laborCosts.find(g=>g[0].endsWith("Nonfarm business sector"))[1].length,3);
assert.equal(ctx.pickerSeriesName(get("compnfb")),"Hourly compensation");
assert.equal(ctx.pickerSeriesName(get("comprnfb")),"Real hourly compensation");
assert.equal(ctx.pickerSeriesName(get("ulcnfb")),"Unit labor costs");
assert.ok(get("ulcnfb").name.startsWith("Nonfarm Business Sector:"),"Full provider name retained");
assert.equal(ctx.pickerSeriesName(get("lns12500000_change")),"Full-time");
assert.equal(picker.find(g=>g[0]==="Employment · Household survey")[1].length,3);

assert.equal(ctx.pickerSourceTag(data.groups.find(g=>g[0]==="Wages · Real earnings")[1]),"BLS data");
assert.equal(ctx.pickerSourceTag(["ce16ov"]),"BLS");
assert.equal(ctx.pickerSourceTag(["icsa","ccsa"]),"DOL");
for (const item of data.series.filter(s=>ctx.isEmploymentCount(s))) {
 ctx.selected=[item.id];ctx.chartRates[item.id]="level";
 assert.deepEqual(ctx.valuesFor(item,"series"),item.levels,item.id+" source levels");
 ctx.chartRates[item.id]="change";
 assert.deepEqual(Array.from(ctx.valuesFor(item,"series")),data.series.find(s=>s.id===item.id+"_change").rates.reported,item.id+" absolute monthly changes match validated series");
 assert.equal(ctx.seriesRateLabel(item,"series"),"Monthly change (thousands)");
 assert.deepEqual(Array.from(ctx.rateChoices(null,[item]),r=>r[0]),["level","change"],"No percentage growth options for employment counts");
 assert.deepEqual(ctx.heatmapSeries(item,data.dates,"heatmap").values,item.rates.reported,"Chart change choice does not alter heat map units");
}

ctx.selected=["ce16ov","eciwag"];ctx.chartRates.ce16ov="change";
const qEmployment=ctx.chartSeries().find(s=>s.id==="ce16ov");
assert.equal(ctx.seriesRateLabel(qEmployment,"series"),"Quarterly change (thousands)");
const qChange=ctx.valuesFor(qEmployment,"series");
for (let i=0;i<data.dates.length;i++) {
 const expected=Number.isFinite(qEmployment.levels[i]) && Number.isFinite(qEmployment.levels[i-3]) ? qEmployment.levels[i]-qEmployment.levels[i-3] : null;
 assert.equal(qChange[i],expected,"Quarterly changes use complete-quarter averages and do not bridge missing quarters");
}
console.log("Employment controls: one entry, absolute level/change choices, source-matched monthly changes, and quarterly aggregation passed.");

assert.equal(picker.filter(g=>g[5]==="Real earnings").length,2,"Real earnings separates hourly and weekly groups beneath the source heading");
for (const group of picker.filter(g=>g[5]==="Real earnings")) assert.equal(new Set(group[1].map(id=>ctx.pickerSeriesName(get(id)))).size,group[1].length,"No indistinguishable real-earnings labels within a subgroup");

assert.equal(ctx.laborSeriesName(get('compnfb'),true),'Hourly Compensation');
assert.equal(ctx.laborSeriesName(get('ulcnfb'),true),'Unit Labor Costs');
assert.equal(ctx.laborSeriesName(get('compnfb')),'Nonfarm Business · Hourly Compensation');
