"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../../app.js"), "utf8");
const functions = source.slice(source.indexOf("function hasReportedMeasures()"), source.indexOf("function latest()"));
const ismi = { id: "ismi", name: "ISMI", measure_type: "momentum", rates: {reported:[-.085],year:[999],monthly:[888]} };
const pce = {id:"headline",rates:{year:[3.8],monthly:[.3]}};
const forecast = {id:"forecast",measure_type:"expectation",rates:{reported:[2.5]}};
const rate = {value:"monthly",options:[],closest:()=>({}),replaceChildren(...options){this.options=options}};
const ctx = vm.createContext({data:{series:[ismi,pce,forecast]},selected:["headline","ismi"],previousRate:"year",chartRates:{headline:"monthly"},heatmapRates:{},$:()=>rate,document:{createElement:()=>({})},axisLabel:()=>"Percent",format:String});
ctx.chartGenie=false;
vm.runInContext(functions,ctx);
assert.equal(ctx.observationLabel({source_period:"2026 Q4",through:"2026-11"}),"2026 Q4");
assert.equal(ctx.observationLabel({source_as_of:"2026-11-27",through:"2026-11"}),"Nov 27, 2026");
assert.equal(ctx.observationLabel({through:"2026-10"}),"Oct 2026");
assert.equal(ctx.seriesLabel({name:"Import prices",seasonal_adjustment:"NSA"}),"Import prices (NSA)");
assert.equal(ctx.sourceReleaseKey({id:"median_pce",source:"Cleveland Fed"}),"Cleveland Fed · PCE");
assert.equal(ctx.sourceReleaseKey({id:"median_cpi",source:"Cleveland Fed"}),"Cleveland Fed · CPI");
ctx.data.source_releases={BEA:{period:"2026-10",date:"2026-11-25"}};
assert.equal(ctx.matchingRelease("BEA",[{through:"2026-10"}]).date,"2026-11-25");
assert.equal(ctx.matchingRelease("BEA",[{through:"2026-11"}]),null);
assert.equal(ctx.matchingRelease("BEA",[{through:"2026-10"},{through:"2026-11"}]),null);
const periods=[{start:"2020-03",end:"2020-05"}];
assert.equal(JSON.stringify(ctx.recessionBands(["2020-02","2020-03","2020-04","2020-05"],periods)),JSON.stringify([[.5,2.5]]));
assert.equal(JSON.stringify(ctx.recessionBands(["2020-04","2020-05"],periods)),JSON.stringify([[-.5,.5]]));
assert.equal(ctx.recessionBands(["2021-01"],periods).length,0);
assert.equal(JSON.stringify(ctx.recessionBands(["2019-12","2020-03","2020-06","2020-09"],periods,true)),JSON.stringify([[.5,2.5]]),"Quarterly shading includes quarters overlapping a recession, not only their final months");
const rectangles=[];
const shadeChart={data:{labels:["2020-04"]},chartArea:{left:100,right:300,top:10,bottom:210},scales:{x:{getPixelForValue:n=>100+n*10}},ctx:{save(){},restore(){},fillRect(...args){rectangles.push(args)}}};
const shadePlugin=vm.runInContext("recessionPlugin",ctx);
shadePlugin.beforeDraw(shadeChart,null,{enabled:false,periods});assert.equal(rectangles.length,0);
shadePlugin.beforeDraw(shadeChart,null,{enabled:true,periods});assert.deepEqual(rectangles[0],[100,10,200,200]);
{
 const plugin=vm.runInContext("chartEventPlugin",ctx);
 function drawEvents(labels,events,quarterly=false,fontSize=12) {
  const lines=[],bands=[];
  const pen={
   save(){},restore(){},beginPath(){},rect(){},clip(){},setLineDash(){},fillText(){},
   measureText:text=>({width:text.length*6}),
   moveTo(x){this.x=x;},lineTo(x){assert.equal(x,this.x);},stroke(){lines.push([this.x,this.strokeStyle]);},
   fillRect(left,top,width,height){if (height===200) bands.push([left,left+width]);}
  };
  const chart={data:{labels},ctx:pen,chartArea:{...shadeChart.chartArea,width:200,height:200},scales:shadeChart.scales};
  plugin.afterDatasetsDraw(chart,null,{events,quarterly,fontSize});
  return {lines,bands,hits:chart.eventHits};
 }
 const days=["2008-08-29","2008-09-02","2008-09-12","2008-10-13","2008-11-12","2008-11-28","2008-12-01"];
 const marker={period:["2008-09","2008-09"],label:"Lehman",color:"#b51212"};
 const shade={period:["2008-09","2008-11"],label:"Selloff",shaded:true};
 for (const size of [12,30]) {
  const {lines,bands,hits}=drawEvents(days,[marker,shade],false,size);
  assert.deepEqual(lines,[[110,marker.color]],"The first September close gets one line on screen and in PNGs");
  assert.equal(hits.length,1);
  assert.equal(hits[0].x,110);
  assert.ok(hits[0].box);
  assert.deepEqual(bands,[[105,155]],"Include every close through November and exclude December");
 }
 assert.deepEqual(drawEvents(days,[{...shade,period:marker.period}]).bands,[[105,125]]);
 assert.equal(drawEvents(["2008-08-29","2008-10-01"],[marker]).hits.length,0);
 const monthly=drawEvents(["2008-08","2008-09","2008-10","2008-11","2008-12"],[marker,shade]);
 assert.deepEqual(monthly.lines,[[110,marker.color]]);
 assert.deepEqual(monthly.bands,[[105,135]]);

 const closes=["2022-06-01","2022-06-16","2022-06-29"];
 const rate={...marker,label:"Rate",period:["2022-06-16","2022-06-16"]};
 const moved={...rate,period:["2022-06-29","2022-06-29"]};
 for (const size of [12,30]) {
  assert.deepEqual(drawEvents(closes,[rate],false,size).lines,[[110,rate.color]]);
  assert.equal(drawEvents(closes,[moved],false,size).hits[0].x,120);
  assert.equal(drawEvents(closes.slice(1),[moved],false,size).hits[0].x,110);
  assert.equal(drawEvents(closes.slice(0,2),[moved],false,size).hits.length,0);
 }
 assert.deepEqual(drawEvents(["2022-05","2022-06"],[rate]).lines,[[110,rate.color]]);
 const april={...rate,period:["2022-04-15","2022-04-15"]};
 assert.deepEqual(drawEvents(["2022-03","2022-06"],[april],true).lines,[[110,rate.color]]);

 const controls={start:{min:"2019-01",value:"2020-01"},end:{value:"2020-12"}};
 const range=vm.createContext({$:id=>controls[id],latest:()=>"2021-05",document:{querySelectorAll:()=>[]},
  chartGenie:true,selected:["real_gdp"],chartRates:{},data:{series:[{id:"real_gdp",frequency:"Quarterly"}],
   dates:["2020-12","2021-01","2021-02","2021-03","2021-04","2021-05"]}});
 const section=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b));
 vm.runInContext(functions+section("function visibleDates(","function syncPicker(")
  +section("function setCommandDateRange(","function recentCommandPeriod(")
  +section("function eventPeriodError(","const cyclicalPceChoiceKey"),range);
 const january=["2021-01","2021-01"];
 assert.equal(range.showEventPeriod(january),true);
 assert.equal(controls.end.value,"2021-03");
 assert.equal(controls.start.value,"2020-01");
 assert.deepEqual(january,["2021-01","2021-01"]);
 const labels=range.visibleDates().map(item=>item.d);
 assert.deepEqual(drawEvents(labels,[{...marker,period:january}],true).lines,[[110,marker.color]]);
 assert.equal(range.showEventPeriod(["2021-04","2021-04"]),false,"An unavailable quarter cannot display a marker");
 assert.equal(controls.end.value,"2021-03");
 controls.end.value="2021-01";
 assert.equal(range.showEventPeriod(january),true);
 assert.equal(controls.end.value,"2021-03","A control ending mid-quarter still needs the quarter-end observation");
 range.data.series=[{id:"cpi",frequency:"Monthly"}];
 range.selected=["cpi"];
 controls.end.value="2020-12";
 assert.equal(range.showEventPeriod(january),true);
 assert.equal(controls.end.value,"2021-01","Monthly charts keep the requested end month");
 range.data.series=[{id:"NASDAQCOM",stock_closes:closes.map((day,i)=>[day,[11994.46,10646.10,11177.89][i]])}];
 range.selected=["NASDAQCOM"];
 range.chartAnalysis=[];
 range.latest=()=>"2022-06";
 assert.equal(range.eventPeriodError(["2022-06-18","2022-06-18"]).clarification,true);
 assert.equal(controls.end.value,"2021-01","A weekend cannot widen the chart");
 assert.equal(range.eventPeriodError(rate.period),undefined);
 assert.equal(controls.end.value,"2022-06","A valid close in the latest month widens the month control");
 assert.equal(range.eventPeriodError(moved.period),undefined);
 const restored=vm.createContext({savedView:{events:[moved,marker,shade,
  {...rate,period:["2022-02-29","2022-02-29"]}],eventLineIndex:0},chartEvents:[],validEventDate:range.validEventDate});
 vm.runInContext(section("  if (Array.isArray(savedView.events))","  for(const [id,rate] of Object.entries(savedView.rates"),restored);
 assert.deepEqual(restored.chartEvents,[moved,marker,shade]);
 assert.equal(restored.recentEventLine,moved);
}
for(const [width,ticks] of [[320,3],[375,3],[380,4],[390,4],[639,4],[640,7],[768,7],[1024,7],[1366,7]]) {
 assert.equal(ctx.responsiveTickLimit(width),ticks);
}
assert.equal(ctx.responsiveTickLimit(390,0,18),3);
assert.equal(ctx.responsiveTickLimit(390,100,18),2);
assert.equal(ctx.seriesAxis(ismi),"ismi");
assert.equal(ctx.seriesAxis(pce),"y");
for(const horizon of ["monthly","annualized","three","six","year","reported","index"]){assert.equal(ctx.valuesFor(ismi,horizon)[0],-.085);}
for(const size of [12,24]){
 const scales=ctx.valueScales(size);
 assert.equal(scales.ismi.position,"right");
 assert.equal(scales.ismi.display,true);
 assert.equal(scales.ismi.grid.drawOnChartArea,false);
 assert.equal(scales.y.display,true);
}
const enlarged=ctx.valueScales(12,[],{},{y:16});
assert.equal(enlarged.y.ticks.font.size,16);
assert.equal(enlarged.y.title.font.size,12);
const pngAxes=ctx.valueScales(40,[],{},{y:16});
assert.equal(pngAxes.y.ticks.font.size,53);
assert.equal(pngAxes.ismi.ticks.font.size,40);
const enlargedRight=ctx.valueScales(12,[],{},{right:14});
assert.equal(enlargedRight.right.ticks.font.size,14);
assert.equal(enlargedRight.y.ticks.font.size,12);
ctx.syncRateMode();assert.equal(rate.value,"series");
assert.equal(ctx.hasSeriesRates(ismi),false);
assert.equal(ctx.hasSeriesRates(forecast),false);
assert.equal(ctx.hasSeriesRates(pce),true);
assert.deepEqual(ctx.valuesFor(pce,"series"),pce.rates.monthly);
assert.deepEqual(ctx.valuesFor(forecast,"series"),forecast.rates.reported);
assert.deepEqual(ctx.valuesFor(ismi,"series"),ismi.rates.reported);
ctx.selected=["ismi"];ctx.syncRateMode();assert.equal(ctx.valueScales(12).y.display,false);
assert.equal(ctx.valueScales(12).ismi.grid.drawOnChartArea,false);
ctx.chartGenie=true;
ctx.chartAxes={import_nonfuel:"right"};
assert.equal(ctx.seriesLabel({id:"import_nonfuel",name:"Import prices",seasonal_adjustment:"NSA"}),
  "Import prices (NSA) (right axis)");
ctx.chartAxes={};
const rightOnly=ctx.valueScales(12);
assert.notEqual(rightOnly.ismi.grid.drawOnChartArea,false,"Chart Genie uses the visible axis for the grid");
assert.equal(rightOnly.ismi.grid.color({tick:{value:0}}),rightOnly.y.grid.color({tick:{value:0}}));
ctx.selected=["headline","ismi"];
assert.equal(ctx.valueScales(12).ismi.grid.drawOnChartArea,false,"A second axis does not draw a second grid");
ctx.selected=["headline"];ctx.syncRateMode();assert.equal(ctx.valueScales(12).ismi.display,false);
console.log("ISMI axes and rate transformations passed for live and PNG font sizes.");
