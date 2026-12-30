"use strict";
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'../..'),source=fs.readFileSync(path.join(root,'app.js'),'utf8');
const ctx=vm.createContext({});
vm.runInContext(source.slice(source.indexOf('function dateSliderState('),source.indexOf('let sliderMonths=')),ctx);
const dates=Array.from({length:12},(_,i)=>'2025-'+String(i+1).padStart(2,'0')).concat(Array.from({length:12},(_,i)=>'2026-'+String(i+1).padStart(2,'0')));
let s=ctx.dateSliderState(dates,'2025-01','2026-10','2025-04','2026-09',false);
assert.equal(s.months[s.start],'2025-04');assert.equal(s.months[s.end],'2026-09');
s=ctx.dateSliderState(dates,'2025-01','2026-10','2025-04','2026-09',true);
assert.equal(s.months[s.start],'2025-06');assert.equal(s.months[s.end],'2026-09');assert.ok(s.months.every(d=>+d.slice(5)%3===0));
s=ctx.dateSliderState(dates,'2025-01','2026-11','2025-04','2026-11',false);
assert.equal(s.months.at(-1),'2026-11','Newly released months become available without storing observations');
assert.equal(s.months[s.end],'2026-11');
for(const [start,end] of [['1900-01','2099-12'],['2099-01','2099-12'],['1900-01','1900-01'],['2026-04','2026-04']]) {
 s=ctx.dateSliderState(dates,'2025-01','2026-10',start,end,false);
 assert.ok(s.start>=0 && s.end<s.months.length && s.start<=s.end);
}
assert.equal(ctx.dateSliderState([], '2025-01','2026-10','','',false).months.length,0);
// Moving To on a quarterly comparison must leave January available when
// the quarterly series is removed. At the calendar edge both handles can move.
const controls={start:{value:"2025-01"},end:{value:"2025-12"},
  "slider-start":{value:"0"},"slider-end":{value:"2"}};
const slider=vm.createContext({$:id=>controls[id],sliderMonths:dates.filter(d=>+d.slice(5)%3===0),
  chartGenie:false,document:{querySelectorAll:()=>[]},syncDateSlider(){},updateDateRangeLabel(){},sliderDrawPending:true});
vm.runInContext(source.slice(source.indexOf("function applyDateSlider("),
  source.indexOf('for(const side of ["start","end"]) $("slider-"+side)')),slider);
slider.applyDateSlider("end");
assert.equal(controls.start.value,"2025-01");
assert.equal(controls.end.value,"2025-09");
controls["slider-end"].value="0";
slider.applyDateSlider("start");
assert.equal(controls.start.value,"2025-03");
assert.equal(controls.end.value,"2025-06");
for(const page of ['chart-genie.html']) {
 const html=fs.readFileSync(path.join(root,page),'utf8');
 assert.ok(!html.includes('selected-table-section'),'Removed table is absent from '+page);
 const chart=html.indexOf('id="chart"'), slider=html.indexOf('id="date-slider"'), notes=html.indexOf('class="sources"');
 const footer=html.indexOf('<footer>');
 const options=html.indexOf('id="chart-options"'), downloads=html.indexOf('id="chart-export"');
 assert.ok(options>0 && options<downloads && downloads<chart,'Options and Export precede the chart in '+page);
 assert.ok(chart<notes && notes<footer,'Sources follow the chart before the footer in '+page);
 assert.ok(chart<slider && slider<notes,'Date controls follow the chart and precede notes in '+page);
 for (const id of ['slider-start-button','slider-start','slider-end','slider-end-button','date-range-picker','start','end']) {
  const position=html.indexOf('id="'+id+'"');
  assert.ok(position>slider && position<notes,id+' is below the chart in '+page);
 }
 for (const id of ['status','source-dates'])
  assert.ok(html.indexOf('id="'+id+'"')>footer,id+' is in the footer of '+page);
}
console.log('Date sliders preserve monthly/quarterly bounds. Date controls follow the chart and release details sit in the footer.');

for (const page of ["index.html","spending.html","labor.html"]) {
 const html=fs.readFileSync(path.join(root,page),"utf8");
 assert.ok(html.includes('href="chart-genie.html">Chart Genie</a>'));
 assert.ok(html.includes('id="heatmap-table"') && html.includes('barometer-dial'));
 assert.ok(!html.includes('id="chart"') && !html.includes('id="series-picker"') && !html.includes('assets/chart-commands.js'));
}
const genie=fs.readFileSync(path.join(root,"chart-genie.html"),"utf8");
assert.ok(genie.includes('href="chart-genie.html" aria-current="page">Chart Genie</a>'));
assert.ok(genie.includes('id="series-picker"') && !genie.includes('id="heatmap-table"'));

// Loading a fiscal catalog must not change a labor chart's selectable dates.
ctx.data={dates:['1790-01','1948-01','1990-01'],nativeDates:['1990-01'],series:[
  {id:'fiscal',rates:{reported:[1,null,null]}},
  {id:'labor',rates:{reported:[null,0,1]}},
  {id:'price',levels:[null,null,1]}]};
ctx.chartInputIds=()=>['labor','price'];
vm.runInContext(source.slice(source.indexOf('function seriesWithIds('),source.indexOf('function asQuarterlySeries(')),ctx);
vm.runInContext(source.slice(source.indexOf('function chartHistoryStart('),source.indexOf('function chartHistoryEnd(')),ctx);
assert.equal(ctx.chartHistoryStart(),'1948-01');
ctx.chartInputIds=()=>['fiscal'];
assert.equal(ctx.chartHistoryStart(),'1790-01');
ctx.data={dates:['1947-01','1947-02','1947-03'],series:[
  {id:'gdp',frequency:'Quarterly',levels:[null,null,123]}]};
ctx.chartInputIds=()=>['gdp'];
assert.equal(ctx.chartHistoryStart(),'1947-01');
