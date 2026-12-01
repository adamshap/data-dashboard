"use strict";
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../app.js'),'utf8');
const data=JSON.parse(fs.readFileSync(path.join(__dirname,'../../labor-data.json'),'utf8'));
const label={hidden:false}, rate={value:'reported',closest:()=>label,replaceChildren(...v){this.options=v}};
const ctx=vm.createContext({laborView:true,spendingView:false,data,selected:['unrate','jtsjor'],activityChartStyle:'line',previousRate:'year',chartRates:{},heatmapRates:{},$:()=>rate,document:{createElement:()=>({})},format:v=>v==null?'—':v.toFixed(2)});
vm.runInContext(source.slice(source.indexOf('function hasReportedMeasures()'),source.indexOf('function latest()'))+source.slice(source.indexOf('function heatmapSeries('),source.indexOf('function renderHeatmap('))+source.slice(source.indexOf('function chartValuesFor('),source.indexOf('function draw(')),ctx);
const get=id=>data.series.find(s=>s.id===id);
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
assert.equal(ctx.laborDisplay(get('payems_change'),100,'reported'),'100.00 thousand');
assert.equal(ctx.laborDisplay(get('unemployment_gap'),-.3,'reported'),'-0.30 pp');
ctx.selected=['eciwag','ces0500000003'];rate.value='year';assert.equal(ctx.quarterlyChart(),true);assert.ok(!ctx.rateChoices(null).some(([v])=>v==='monthly'));
ctx.syncRateMode();assert.equal(label.hidden,true,'Wage growth has per-series controls');
ctx.chartRates.ces0500000003='monthly';ctx.chartRates.ahetpi='year';
assert.deepEqual(ctx.valuesFor(get('ces0500000003'),'series'),get('ces0500000003').rates.monthly);
assert.deepEqual(ctx.valuesFor(get('ahetpi'),'series'),get('ahetpi').rates.year);
ctx.heatmapRates.ces0500000003='three';
assert.deepEqual(ctx.heatmapSeries(get('ces0500000003'),data.dates,'heatmap').values,get('ces0500000003').rates.three);
assert.deepEqual(ctx.valuesFor(get('unrate'),'series'),get('unrate').rates.reported);
assert.equal(ctx.laborDisplay(get('icsa'),198.345,'reported'),'198.3 thousand');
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
for (const [group,ids] of data.groups) {
 const original=ids.map(id=>get(id).name),short=ids.map(id=>ctx.laborSeriesName(get(id),true));
 if (new Set(original).size === ids.length) assert.equal(new Set(short).size,ids.length,group+' must keep each measure distinguishable');
}
const html=fs.readFileSync(path.join(__dirname,'../../labor.html'),'utf8');assert.ok(html.includes('data-dashboard="labor"'));assert.ok(html.includes('id="share"'));assert.ok(html.includes('id="labor-heatmap-family"'));
console.log('Labor: native units, mixed-unit comparison, quarterly rates, growth/level separation, heat-map baselines and mobile sharing passed.');
