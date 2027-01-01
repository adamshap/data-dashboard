"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const root=path.join(__dirname,"../.."),source=fs.readFileSync(path.join(root,"app.js"),"utf8");
const dataRoot=process.argv[2] ? path.resolve(process.argv[2]) : root;
const section=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b));
function testCumulativeReadings() {
 const chartAnalysis=[
  {kind:"cumulativeGrowth",ids:["cpi"],sourceUnit:"cumulative_percent"},
  {kind:"normalizedIndex",ids:["core"],sourceUnit:"normalized_index"}
 ];
 const datasets=chartAnalysis.map(({sourceUnit,ids},analysisIndex)=>({
  isAnalysis:true,analysisIndex,unit:sourceUnit,label:ids[0],data:analysisIndex ? [100,105] : [0,-1.2]
 }));
 const ctx=vm.createContext({chartAnalysis,chart:{data:{datasets},isDatasetVisible:()=>true},
  data:{series:[]},visibleDates:()=>[{d:"2020-01"},{d:"2020-04"}],month:d=>d,chartDateLabel:d=>d,
  scatterView:false,briefingView:false,treasuryCurveQuery:null,recessionQuery:null,$:()=>null});
 vm.runInContext(section("function pngHorizon(","function canvasLines(")+
  section("function endpointText(","function readingOptions(")+
  section("function chartTooltipEntry(","function chartTooltipLines(")+
  source.match(/const formatAnalysisValue = .*;/)[0]+
  section("function latestChartReadings(","async function inflationReading(")+
  section("function plottedReading(","// A curve or recession comparison"),ctx);
 const [growth,index]=datasets.map(d=>ctx.pngDataset(d));
 assert.equal(growth.pngUnit,"% cumulative");
 assert.equal(index.pngUnit,"index (base 100)");
 assert.equal(ctx.endpointText(growth,-1.2),"-1.2%");
 assert.equal(ctx.endpointText(index,105),"105");
 assert.equal(ctx.chartTooltipEntry({dataset:growth,raw:0}).reading,"0%");
 assert.equal(ctx.chartTooltipEntry({dataset:index,raw:105}).reading,"105");
 assert.equal(ctx.latestChartReadings().message,"Latest shown · cpi (2020-04) -1.2% · core (2020-04) 105");
 assert.equal(ctx.plottedReading({date:"2020-01"}),"cpi · 2020-01 · 0% · core · 2020-01 · 100");
}
function testQuarterlySelectors() {
 const cases=require("./chart_genie_requests.json");
 const dates=Array.from({length:18},(_,i)=>new Date(Date.UTC(2022,6+i)).toISOString().slice(0,7));
 function price(id,index) {
  const growth=(lag,power)=>index.map((v,i)=>i<lag ? null : 100*((v/index[i-lag])**power-1));
  return {id,name:id,frequency:"Monthly",normalizationLevels:index,rates:{three:growth(3,4),six:growth(6,2),year:growth(12,1)}};
 }
 const cpi=price("cpi",[294.913,295.097,296.349,298.007,298.786,298.832,300.420,301.450,301.821,
  302.845,303.334,304.014,304.609,306.082,307.276,307.696,308.148,308.741]);
 const core=price("core_cpi",[295.088,296.535,298.226,299.399,300.325,301.394,302.642,304.123,305.147,
  306.534,307.652,308.322,308.960,309.580,310.539,311.457,312.392,313.195]);
 const data={dates,series:[cpi,core,{id:"real_gdp",frequency:"Quarterly",rates:{year:[1]}}]};
 const status={},nodes={start:{value:"2023-01"},end:{value:"2023-12"}};
 const document={querySelector:q=>q.includes(".command-result") ? status : null,
  createElement:()=>({dataset:{},options:[],setAttribute(){},append(o){this.options.push(o);},
   addEventListener(key,fn){this[key]=fn;},get selectedOptions(){return this.options.filter(o=>o.value===this.value);}})};
 const ctx=vm.createContext({data,document,chartGenie:true,chartAnalysis:[],chartRates:{},$:id=>nodes[id],
  captureChartEdit(){},renderSources(){},draw(){},interactiveChartOpen:()=>false,CSS:{escape:id=>id}});
 vm.runInContext(section("function hasReportedMeasures()","function latest()")+
  section("const contributionBreakdowns=","const contributionLabel=")+section("function inflationRateGroup(","function timingSeriesIds(")+
  section("function visibleDates()","function syncPicker(")+section("function chartCSVRows(","function pathCSVRows("),ctx);
 function choose(id,label) {
  const menu=ctx.seriesRateControl(ctx.chartSeries().find(s=>s.id===id));
  const matches=menu.options.filter(o=>o.textContent===label);
  assert.equal(matches.length,1,id+" "+label);
  menu.value=matches[0].value;
  menu.change();
 }
 function observations(id) {
  const series=ctx.chartSeries().find(s=>s.id===id);
  return ctx.chartCSVRows([series],ctx.visibleDates(),"series",false).slice(1).map(row=>row.slice());
 }
 for (const edit of cases.find(c=>c.selectBeforeRemoval).selectBeforeRemoval) {
  ctx.selected=["cpi","real_gdp"];
  ctx.chartRates={};
  choose("cpi",edit.label);
  assert.ok(status.textContent.includes(edit.label));
  const before=observations("cpi");
  assert.equal(before.length,edit.count);
  assert.ok(Math.abs(before[0][1]-edit.first)<1e-6);
  ctx.selected=["cpi"];
  assert.deepEqual(observations("cpi"),before,edit.label+" survives removing GDP");
  assert.equal(ctx.chartRates.cpi,edit.rate);
  assert.equal(ctx.seriesRateControl(ctx.chartSeries()[0]).selectedOptions[0].textContent,edit.label);
 }
 const {independentRateEdits:pair}=cases.find(c=>c.independentRateEdits);
 ctx.selected=["cpi","core_cpi"];
 ctx.chartRates={cpi:"quarter"};
 choose(...pair.choices[0]);
 const coreBefore=observations("core_cpi");
 choose(...pair.choices[1]);
 assert.deepEqual(ctx.chartRates,pair.rates);
 assert.deepEqual(observations("core_cpi"),coreBefore);
 assert.equal(coreBefore.length,pair.count);
 assert.ok(Math.abs(coreBefore[0][1]-5.020294)<1e-6);
 const {rateStatusEdit:edit}=cases.find(c=>c.rateStatusEdit);
 ctx.selected=["cpi"];
 ctx.chartRates={cpi:"quarterAnnualized"};
 status.textContent=edit.stale;
 choose("cpi",edit.label);
 assert.equal(ctx.chartRates.cpi,edit.rate);
 assert.equal(observations("cpi").length,edit.count);
 assert.doesNotMatch(status.textContent,/quarter-over-quarter/i);
 assert.ok(status.textContent.includes(edit.label));
 // Interactive tools own their captions and use the original rate slots.
 ctx.interactiveChartOpen=()=>true;
 ctx.selected=["cpi","real_gdp"];
 status.textContent="Tool caption";
 choose("cpi","2 qtr. ann.");
 assert.equal(ctx.chartRates.cpi,"six");
 choose("cpi","QoQ ann.");
 assert.equal(ctx.chartRates.cpi,"three");
 assert.equal(status.textContent,"Tool caption");
}
function testDailyShortRates() {
 const ctx=vm.createContext({});
 vm.runInContext(section("function pathCutoff(","function rateViewControls(")+
   section("function impliedPathData(","function pathTooltipTitle(")+
   section("function rateTimeline(","async function pathCommand("),ctx);
 const source=JSON.parse(fs.readFileSync(path.join(root,"assets/implied-path.json"),"utf8"));
 const pathData=ctx.impliedPathData(source);
 const rows=ctx.dailyShortRates(pathData,0);
 const dates=new Map(source.daily.map(r=>[r[0],r]));
 assert.equal(rows.length,source.bills.filter(r=>dates.has(r[0])).length);
 assert.equal(rows[0][0],"2002-01-02");
 let previous="";
 for(const [day,a,b,c] of rows){
  assert.ok(day>previous);
  previous=day;
  const r=dates.get(day),[,three,six]=pathData.quotes.get(day);
  const points=pathData.points(r);
  assert.equal(a,three);
  assert.ok(Math.abs((a+b)/2-six)<1e-10);
  assert.ok(Math.abs((a+b+2*c)/4-r[1])<1e-10);
  [a,b,c].forEach((v,i)=>assert.equal(v,points[i].y));
 }
 // Never borrow a bill quote from another day or treat a missing value as zero.
 const sparse=ctx.impliedPathData({
  daily:[["2024-02-28",4],["2024-02-29",4],["2024-03-01",4],["2025-02-28",3],["2025-03-03",2]],
  bills:[["2024-02-28",1,2],["2024-02-29",2,3],["2024-03-01",null,4],["2025-02-28",0,-.5]]
 });
 assert.equal(JSON.stringify(ctx.dailyShortRates(sparse,0)),JSON.stringify([
  ["2024-02-28",1,3,6],["2024-02-29",2,4,5],["2025-02-28",0,-1,6.5]
 ]));
 assert.equal(ctx.dailyShortRates(sparse,3).length,1);
 assert.equal(ctx.dailyShortRates(sparse,12).length,3);
 assert.equal(ctx.dailyShortRates(ctx.impliedPathData({daily:source.daily.slice(0,5)}),12).length,0);
 const nominal=JSON.parse(require("node:zlib").gunzipSync(fs.readFileSync(path.join(root,"treasury-curves.json.gz")))).nominal;
 const archive={tenors:["10 yr","30 yr"],rows:[["2026-12-21",4,5],["2026-12-22",null,6],["2026-12-23",null,null]]};
 assert.equal(ctx.dailyParYields(archive,["10 yr"],3).observations.length,1);
 assert.equal(ctx.dailyParYields(archive,archive.tenors,3).observations.length,2);
 assert.equal(ctx.dailyParYields(archive,["2 yr"],3).observations.length,0);
 const full=["2026-12-21",...Array(10).fill(4)];
 const partial={daily:[full,["2026-12-22",5]],bills:[["2026-12-21",3,4],["2026-12-22",3,4]]};
 assert.equal(ctx.impliedPathData(partial,true).daily.at(-1),full);
 assert.equal(ctx.dailyShortRates(ctx.impliedPathData(partial),0).length,2);
 const history=ctx.dailyParYields(nominal,nominal.tenors,0);
 assert.equal(history.terms.length,nominal.tenors.length);
 assert.equal(history.observations.length,nominal.rows.length);
 assert.equal(history.observations[0][0],"1990-01-02");
 assert.equal(new Set(history.lines.map(l=>l.pathKey)).size,nominal.tenors.length);
 history.lines.forEach((line,i)=>{
  assert.equal(line.data.length,nominal.rows.length);
  assert.ok(line.data.every((v,j)=>v===nominal.rows[j][i+1]),line.label);
 });
 const thirty=history.lines.find(l=>l.caption==="30 yr");
 assert.equal(thirty.data[nominal.rows.findIndex(r=>r[0]==="2004-06-01")],null);
 const recent=ctx.dailyParYields(nominal,undefined,12);
 assert.equal(recent.lines.map(l=>l.caption).join(),"3 mo,6 mo,1 yr");
 assert.ok(recent.observations.length>200 && recent.observations.length<270);
 const selected=ctx.dailyParYields(nominal,["10 yr","30 yr"],3);
 assert.equal(selected.lines.length,2);
 assert.equal(selected.lines[1].color,thirty.color);
 assert.equal(selected.lines[1].data.at(-1),thirty.data.at(-1));
 console.log(history.terms.length+" maturities match "+history.observations.length+" dates in the published Treasury archive");
 const pathView={mode:"impliedPath",history:false,styles:{2:{hidden:true}},title:"My path",bounds:{min:3},directLabels:false,comparisons:[{months:4,key:1}]};
 const daily=ctx.rateTimeline(pathView,true);
 assert.equal(daily.styles,undefined);
 const back=ctx.rateTimeline({...daily,dailyMonths:60,title:"Past estimates",styles:{window2:{hidden:true}}},false);
 assert.equal(back.title,pathView.title);
 assert.equal(back.styles,pathView.styles);
 assert.equal(back.bounds,pathView.bounds);
 assert.equal(back.directLabels,false);
 assert.equal(back.comparisons,pathView.comparisons);
 const again=ctx.rateTimeline(back,true);
 assert.equal(again.title,"Past estimates");
 assert.equal(again.dailyMonths,60);
 assert.equal(again.styles.window2.hidden,true);
 console.log(rows.length+" daily observations match the first three steps of the Treasury path");
}
async function testTreasuryCurves() {
 const friday="2024-01-05",monday="2024-01-08",caption="U.S. Treasury par yield curves";
 // Still December 25 in New York, even though UTC has rolled over.
 let now=Date.parse("2026-12-26T02:00:00Z");
 class FixedDate extends Date {
  constructor(...args){super(...(args.length ? args : [now]));}
  static now(){return now;}
 }
 const history={
  nominal:{tenors:["10 yr"],rows:[["2001-12-31",5.07],[friday,4],[monday,4.1],["2025-12-31",4.2],["2026-12-23",5.03],["2026-12-24",5.04]]},
  real:{tenors:["10 yr"],rows:[[friday,2],[monday,2.1],["2025-12-31",2.2],["2026-12-24",2.3]]}
 };
 const sourceNode={prepend(text){this.textContent=text+this.textContent;}};
 const nodes={"treasury-curve-source":sourceNode,"treasury-curve-title":{},
  "treasury-curve-canvas":{setAttribute(name,value){this[name]=value;}}};
 const painted=[],pen={scale(){},fillRect(){},drawImage(){},measureText:t=>({width:t.length*6}),fillText:t=>painted.push(t)};
 const ctx=vm.createContext({
  Date:FixedDate,treasuryCurveData:history,treasuryCurveChecked:now,treasuryCurveChart:null,treasuryCurveQuery:null,
  $:id=>nodes[id],curvePanel(){sourceNode.textContent=caption;},
  document:{fonts:{ready:Promise.resolve()},createElement:()=>({getContext:()=>pen,toBlob:fn=>fn({type:"image/png"})})},
  Chart:class {constructor(canvas,config){Object.assign(this,config,{canvas,width:420,height:250});}destroy(){}},
  colors:["blue"],chartAxisEditPlugin:{},applyAuxiliaryAxisStyles:s=>s,applyGridlineMode:s=>s,
  updateChartDownloadControls(){},rememberViewPreferences(){}
 });
 vm.runInContext(section("function pathCutoff(","function pathDateControls(")+
  section("function treasuryCurveRow(","const comparisonKeys=")+
  section("function editCurveText(","function editImpliedPath(")+
  section("function pathCSVRows(","// A blank comparison date")+
  section("function drawTreasuryLabels(","const chartUndoHistory=")+
  section("function canvasLines(","async function exportChart("),ctx);
 for (const mode of ["nominal","real","breakeven","both"]) {
  for (const dates of [[friday],[friday,"2024-01-06"],["2024-01-07",friday],["2024","2024-01",monday]]) {
   const day=dates.includes(monday)?monday:friday;
   const {message}=await ctx.showTreasuryCurve({mode,dates});
   const plot=ctx.treasuryCurveChart;
   assert.equal(plot.data.datasets.length,mode==="both"?2:1);
   assert.equal(plot.options.plugins.legend.display,mode==="both");
   assert.equal(plot.canvas["aria-label"],ctx.currentExportTitle()+" at "+day);
   assert.equal(message,"Showing "+ctx.currentExportTitle()+" · "+day+".");
   painted.length=0;
   await ctx.createChartPNG();
   assert.ok(painted.includes(day+" · "+caption),mode+" PNG "+dates);
  }
  const original=ctx.currentExportTitle();
  ctx.editCurveText({key:"title",text:"Treasury outlook"});
  assert.equal(ctx.treasuryCurveChart.canvas["aria-label"],"Treasury outlook at "+monday);
  await ctx.showTreasuryCurve(ctx.treasuryCurveQuery);
  painted.length=0;
  await ctx.createChartPNG();
  assert.equal(painted[0],"Treasury outlook");
  const plot=ctx.treasuryCurveChart;
  plot.isDatasetVisible=()=>true;
  const rows=ctx.yieldCurveCSVRows(plot,ctx.currentExportTitle());
  assert.equal(rows[1][0],mode==="both"?"Nominal":"Treasury outlook");
  ctx.editCurveText({key:"title",clear:true});
  assert.equal(ctx.currentExportTitle(),original);
 }
 // A fixed date can temporarily coincide with a rolling comparison.
 const originalRows=history.nominal.rows;
 history.nominal.rows=[["2026-10-22",4],["2026-10-23",5],["2026-11-23",6]];
 const query={mode:"nominal",dates:["latest","1mo-ago","2026-10-23"],curveSlots:[0,1,3]};
 await ctx.showTreasuryCurve(query,ctx.treasuryCurveChart);
 assert.equal(ctx.treasuryCurveChart.data.datasets.length,2);
 assert.deepEqual([...ctx.treasuryCurveQuery.dates],query.dates);
 assert.deepEqual([...ctx.treasuryCurveQuery.curveSlots],query.curveSlots);
 history.nominal.rows.push(["2026-11-24",7],["2026-11-25",null]);
 history.nominal.rows.splice(2,0,["2026-10-24",4.5]);
 await ctx.showTreasuryCurve(ctx.treasuryCurveQuery);
 assert.deepEqual([...ctx.treasuryCurveChart.curveDates],["2026-11-24","2026-10-24","2026-10-23"]);
 history.nominal.rows=[["2026-11-26",null]];
 const previousChart=ctx.treasuryCurveChart;
 assert.ok((await ctx.showTreasuryCurve({mode:"nominal",dates:["latest"]})).error);
 assert.equal(ctx.treasuryCurveChart,previousChart);
 history.nominal.rows=originalRows;
 ctx.treasuryCurveQuery={mode:"impliedPath"};
 ctx.pathStyleButtons=()=>{};
 ctx.treasuryCurveChart.pathTitle="Treasury-implied rate path";
 ctx.treasuryCurveChart.data.datasets=[{label:friday,stepped:true,data:[{x:0,y:4}]}];
 const before=ctx.pathCSVRows(ctx.treasuryCurveChart,false);
 ctx.editCurveText({key:"title",text:"Policy outlook"});
 painted.length=0;
 await ctx.createChartPNG();
 assert.equal(painted[0],"Policy outlook");
 assert.deepEqual(ctx.pathCSVRows(ctx.treasuryCurveChart,false),before);
 ctx.editCurveText({key:"title",clear:true});
 assert.equal(ctx.currentExportTitle(),"Treasury-implied rate path");
 for (const reference of ["2026","2026-12","2026-12-25"]) {
  assert.equal(ctx.treasuryCurveRow(history.nominal.rows,reference)[0],"2026-12-24",reference);
 }
 assert.equal(ctx.treasuryCurveRow(history.nominal.rows,"2026-12-26"),undefined);
 // The seven-day fallback starts on February 28 in a non-leap year.
 const leapRows=[["2023-02-21",4],["2023-03-01",4.1],["2024-02-29",4.2]];
 assert.equal(ctx.treasuryCurveRow(leapRows,"year-ago"),leapRows[0]);
 await ctx.showTreasuryCurve({mode:"nominal",dates:["yesterday","previous"]});
 assert.deepEqual(Array.from(ctx.treasuryCurveChart.data.datasets,d=>[d.label,d.data[0].y]),
  [["2026-12-24",5.04],["2026-12-23",5.03]]);
 // Monday evening in New York. Sunday's curve falls back to Friday, even with Monday available.
 now=Date.parse("2024-01-09T02:00:00Z");
 assert.equal(ctx.treasuryCurveRow(history.nominal.rows,"yesterday")[0],friday);
 now=ctx.treasuryCurveChecked;
 await ctx.showTreasuryCurve({mode:"nominal",dates:[friday,"2024-01-06",monday]});
 const prior=ctx.treasuryCurveChart;
 assert.equal(prior.data.datasets.map(d=>d.label).join(),friday+","+monday);
 assert.equal(prior.options.plugins.legend.display,false);
 assert.equal(prior.data.datasets.map(d=>d.caption).join(),friday+","+monday);
 await ctx.showTreasuryCurve({...ctx.treasuryCurveQuery,directLabels:false});
 assert.equal(ctx.treasuryCurveChart.options.plugins.legend.display,true);
 await ctx.showTreasuryCurve({...ctx.treasuryCurveQuery,directLabels:true});
 const labeled=ctx.treasuryCurveChart;
 assert.equal(labeled.options.plugins.legend.display,false);
 assert.equal(sourceNode.textContent,caption);
 for (const dates of [["2026-12-29"],[friday,"2026-12-29"],["2099-12-29"]]) {
  const reply=await ctx.showTreasuryCurve({mode:"nominal",dates});
  assert.equal(reply.error,"No Treasury curve is available for "+dates.at(-1)+".");
  assert.ok(reply.keepChart && reply.noSuggestions);
  assert.equal(ctx.treasuryCurveChart,labeled);
 }
 for (const dates of [["2001","2025"],[friday,"2024-01-06","2001"]]) {
  const reply=await ctx.showTreasuryCurve({mode:"both",dates});
  assert.equal(reply.error,"No real Treasury curve is available for 2001. A nominal curve is available.");
  assert.ok(reply.keepChart && reply.noSuggestions);
  assert.equal(ctx.treasuryCurveChart,labeled);
 }
 // Relative comparisons are anchored to the last observation. Clamp month
 // ends, then take the last published yield on or before each target.
 const issueDates=["2023-09-29","2023-10-02","2024-02-29","2024-03-01","2024-03-31"];
 history.nominal.rows=issueDates.map((date,i)=>[date,i]);
 assert.equal(ctx.pathCutoff({months:1},"2024-03-31"),"2024-02-29");
 assert.equal(ctx.pathCutoff({months:6},"2024-03-31"),"2023-09-30");
 await ctx.showTreasuryCurve({mode:"nominal",dates:["latest"]});
 assert.equal(ctx.treasuryCurveChart.data.datasets.map(d=>d.label).join(),"2024-03-31,2024-02-29,2023-09-29");
 assert.equal(ctx.treasuryCurveQuery.dates.join(),"latest");
 // Even coincident yields near the edge should get three distinct captions.
 for (const y of [0,100]) {
  const positions=[];
  ctx.drawTreasuryLabels({data:ctx.treasuryCurveChart.data,width:360,
   chartArea:{top:0,bottom:100,height:100,right:292},
   isDatasetVisible:()=>true,getDatasetMeta:()=>({data:[{x:292,y}]}),
   ctx:{save(){},restore(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},
    fillText:(text,x,top)=>positions.push(top)}
  },d=>d.caption);
  assert.equal(positions.length,3);
  assert.ok(positions[0]>=6 && positions[2]<=94 && positions[1]-positions[0]>=14 && positions[2]-positions[1]>=14);
 }
 assert.equal(ctx.treasuryCurveChart.data.datasets.map(d=>d.caption).join(),"Latest,1 mo ago,6 mo ago");
 assert.equal(ctx.treasuryCurveChart.options.plugins.legend.display,false);
 history.nominal.rows.push(["2024-04-01",5]);
 await ctx.showTreasuryCurve(ctx.treasuryCurveQuery);
 assert.equal(ctx.treasuryCurveChart.data.datasets.map(d=>d.label).join(),"2024-04-01,2024-03-01,2023-09-29");
}
(async()=>{
 testCumulativeReadings();
 testQuarterlySelectors();
 testDailyShortRates();
 await testTreasuryCurves();
 let cases=0;
 for (const [file,spendingView,laborView] of [["data.json",false,false],["spending-data.json",true,false],["labor-data.json",false,true]]) {
  const data=JSON.parse(fs.readFileSync(path.join(dataRoot,file),"utf8"));
  const nodes={rate:{value:"series"},start:{value:data.dates[0]},end:{value:data.dates.at(-1)},recessions:{checked:false},"chart-note":{textContent:""}};
  const painted=[];let exported;
  // Legend measurement temporarily changes the export canvas font.
  const savedFonts=[];
  const pen={
    save(){savedFonts.push(this.font);},
    restore(){assert.ok(savedFonts.length,"Unmatched canvas restore");this.font=savedFonts.pop();},
    fillRect(){},drawImage(){},measureText:t=>({width:t.length*12}),fillText:t=>painted.push(t)
  };
  const document={fonts:{ready:Promise.resolve()},createElement:()=>({getContext:()=>pen,toBlob:fn=>fn({type:"image/png"})})};
  const ctx=vm.createContext({data,spendingView,laborView,displayedScatter:undefined,selected:[],chartRates:{},chartAxes:{},chartYBounds:{},chartText:{},horizons:["monthly","annualized","three","six","year"],colors:["#174f7c"],activityChartStyle:spendingView?"bar":"line",format:v=>v==null?"—":v.toFixed(2),$:id=>nodes[id],document,month:d=>d,recessionPlugin:{},recessionOptions:()=>({}),chartEvents:[],Chart:class {constructor(canvas,config){exported=config;}destroy(){}},visibleDates:()=>ctx.dates});
  ctx.chartGenie=false;
  // The standalone dashboards have no active Chart Genie overlay.
  ctx.scatterView=ctx.briefingView=ctx.treasuryCurveQuery=ctx.recessionQuery=undefined;
  vm.runInContext(section("const inflationHeatmap=","const timingMonths="),ctx);
  vm.runInContext(section("function hasReportedMeasures()","function latest()")+section("function axisLabel(","function syncPicker(")+section("function heatmapSeries(","function renderHeatmap(")+section("function chartValuesFor(","function draw(")+section("function chartCSVRows(",'if (!overviewPage) $("csv").onclick')+section("function chartTitle()","async function exportChart("),ctx);
  for (const raw of data.series) {
   ctx.selected=[raw.id];ctx.chartAxes={};
   const item=ctx.chartSeries()[0];
   const choices=ctx.hasSeriesRates(item) ? ctx.rateChoices(null,[item]).filter(([h])=>h==="change" ? ctx.employmentChangeValues(item).some(Number.isFinite) : h==="level" ? item.levels?.some(Number.isFinite) : item.rates[h]?.some(Number.isFinite)).map(([h])=>h) : ["reported"];
   for (const rate of choices) {
    cases++;ctx.chartRates[raw.id]=rate;
    const expected=rate==="change" ? data.series.find(s=>s.id===item.id+"_change").rates.reported : rate==="level" ? item.levels : item.rates[rate];
    assert.ok(expected?.some(Number.isFinite),raw.id+" "+rate+" source values");
    assert.equal(ctx.selectedSeriesRate(item,"series"),rate,raw.id+" "+rate+" selected");
    ctx.dates=data.dates.map((d,i)=>({d,i})).filter(x=>!ctx.quarterlyChart() || +x.d.slice(5)%3===0);
    const plotted=ctx.chartDatasets([item],ctx.dates,"series",ctx.selectedChartType());
    const dataset=plotted[0];
    if (Array.isArray(dataset.pointRadius)) {
      assert.equal(dataset.spanGaps,false);
      assert.deepEqual(Array.from(dataset.pointRadius),dataset.data.map((value,i)=>
        Number.isFinite(value) && !Number.isFinite(dataset.data[i-1]) && !Number.isFinite(dataset.data[i+1]) ? 3 : 0));
    }
    if (dataset.type==='line' && !dataset.spanGaps && !Array.isArray(dataset.pointRadius))
      assert.ok(dataset.data.every((value,i)=>!Number.isFinite(value) ||
        Number.isFinite(dataset.data[i-1]) || Number.isFinite(dataset.data[i+1])), "Every observation has a segment or a marker");
    assert.deepEqual(dataset.pointHoverRadius,dataset.pointRadius,"Isolated markers remain visible on hover");
    assert.deepEqual(Array.from(plotted[0].rawValues),ctx.dates.map(x=>expected[x.i]),raw.id+" "+rate+" raw chart data");
    if (!ctx.isIndexMeasure(item)) assert.deepEqual(Array.from(plotted[0].data),ctx.dates.map(x=>expected[x.i]),raw.id+" "+rate+" plotted values");
    const rows=ctx.chartCSVRows([item],ctx.dates,"series",false);
    if (!laborView && item.unit === "index") {
     ctx.chartAxes[item.id]="left";assert.ok(ctx.chartCSVRows([item],ctx.dates,"series",false)[0][1].includes("left axis"),"CSV follows index axis assignment");ctx.chartAxes[item.id]="right";
    }
    assert.deepEqual(Array.from(rows.slice(1),r=>r[1]),ctx.dates.map(x=>expected[x.i]??""),raw.id+" "+rate+" CSV observations");
    const unit=ctx.seriesRateLabel(item,"series");
    if (laborView) assert.ok(rows[0][1].includes(unit),raw.id+" "+rate+" CSV unit/horizon");
    const legendRate=ctx.legendRateLabel(item,"series");
    assert.ok(plotted[0].label.includes(legendRate),raw.id+" "+rate+" PNG legend unit/horizon");
    if(item.measure_type === 'breadth'){
     assert.ok(plotted[0].label.includes(rate==='monthly' ? '1-month annualized' : '12-month'));
     assert.ok(rows[0][1].includes(rate==='monthly' ? '1-month' : '12-month'),raw.id+" CSV breadth horizon");
     assert.ok(plotted[0].label.includes(item.id.includes('_weighted_') ? 'expenditure weighted' : 'equal weight'));
     assert.ok(plotted[0].label.includes(({ge3:'≥3%',ge4:'≥4%',lt0:'<0%'})[item.id.split('_').at(-1)]));
    }
    if(!ctx.hasSeriesRates(item) && /12-month/.test(item.horizon || '')) assert.ok(plotted[0].label.includes('12-month'),raw.id+' preserves its published horizon');
    if(raw.id==='vacancy_unemployment') assert.ok(plotted[0].label.startsWith('Job openings / unemployed'),'Ratio name states the denominator once');
    ctx.chart={data:{labels:ctx.dates.map(x=>x.d),datasets:plotted}};painted.length=0;
    await ctx.createChartPNG();
    assert.deepEqual(Array.from(exported.data.datasets[0].data),Array.from(plotted[0].data),raw.id+" "+rate+" PNG values match chart");
    assert.equal(savedFonts.length,0,"PNG measurement restores the canvas state");
    if (dataset.data.some(Number.isFinite)) {
      assert.ok(exported.data.legendHeight>0,"Legend height measured for "+raw.id);
      assert.ok(exported.options.layout.padding.top>=exported.data.legendHeight+20,"PNG reserves room for the legend and the top half of the first tick");
    }
    const png=exported.data.datasets[0];
    if (Array.isArray(dataset.pointRadius))
      assert.deepEqual(Array.from(png.pointRadius),Array.from(dataset.pointRadius,radius=>radius*2));
    assert.ok(png.pngUnit && png.label.includes(png.pngUnit),raw.id+" "+rate+" exported unit");
    const horizon=ctx.pngHorizon(rate,item.frequency==="Quarterly");
    if(horizon) assert.ok(png.label.includes(horizon),raw.id+" "+rate+" exported horizon");
    assert.equal(painted.some(t=>t.includes("Rates and horizons")),false);
    assert.equal(exported.options.scales[ctx.seriesAxis(item)].display,true,raw.id+" PNG axis");
    if (raw.id==="headline" && rate==="year") {
     ctx.chartYBounds.y={min:0,max:8};
     await ctx.createChartPNG();
     assert.equal(exported.options.scales.y.min,0,"PNG follows the manual minimum");
     assert.equal(exported.options.scales.y.max,8,"PNG follows the manual maximum");
     delete ctx.chartYBounds.y;
     ctx.chartText={title:"Custom chart title",x:"Reporting date",y:"Custom inflation units"};
     painted.length=0;
     await ctx.createChartPNG();
     assert.ok(painted.includes("Custom chart title"));
     assert.equal(exported.options.scales.x.title.text,"Reporting date");
     assert.equal(exported.options.scales.y.title.text,"Custom inflation units");
     ctx.chartText={};
    }
   }
  }
 }
 console.log("All "+cases+" available series/rate combinations passed: chart values, CSV observations/units, PNG values/legends/axes.");
})().catch(error=>{console.error(error);process.exitCode=1;});
