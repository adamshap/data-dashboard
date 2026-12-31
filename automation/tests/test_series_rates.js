"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const root=path.join(__dirname,"../.."),source=fs.readFileSync(path.join(root,"app.js"),"utf8");
const dataRoot=process.argv[2] ? path.resolve(process.argv[2]) : root;
// The headline inflation series links to the same monthly index as the detail series.
async function checkQuarterlyRates() {
 const dates=Array.from({length:12},(_,i)=>"2021-"+String(i+1).padStart(2,"0"));
 const levels=[262.687,263.579,264.961,266.614,268.383,270.654,271.903,272.676,273.910,276.550,278.919,280.845];
 const rates={monthly:dates.map(()=>0.25),year:dates.map(()=>2.619763),three:dates.map(()=>10.518564)};
 const cpi={id:"cpi",name:"Headline CPI",frequency:"Monthly",rates,normalizationLevels:levels};
 const detail={id:"cpi_detail_sa0",measure_type:"cpi_detail",levels,rates:{...rates,reported:levels}};
 const gdp={id:"real_gdp",frequency:"Quarterly",rates:{year:[1]}};
 const data={dates,series:[cpi,detail,gdp]},chartRates={cpi:"level"};
 const document={querySelector:()=>null,createElement:()=>({dataset:{},options:[],setAttribute(){},addEventListener(key,fn){this[key]=fn;},
   append(option){this.options.push(option);},get selectedIndex(){return this.options.findIndex(o=>o.value===this.value);}})};
 const ctx=vm.createContext({data,chartRates,document,chartGenie:true,selected:["cpi"],$:()=>null,
   captureChartEdit(){},renderSources(){},draw(){},CSS:{escape:id=>id}});
 const section=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b));
 vm.runInContext(section("function hasReportedMeasures()","function latest()")+
   section("const contributionBreakdowns=","const contributionLabel=")+
   section("function inflationRateGroup(","function timingSeriesIds("),ctx);
 ctx.selected.push("real_gdp");
 const [quarterly]=ctx.chartSeries();
 assert.equal(ctx.selectedSeriesRate(quarterly,"series"),"level","Adding GDP keeps the CPI index");
 assert.ok(Math.abs(ctx.valuesFor(quarterly,"series")[2]-263.742333)<1e-6);
 assert.deepEqual(quarterly.normalizationLevels,quarterly.levels,"Normalization uses the same quarterly averages");
 ctx.selected.pop();
 assert.equal(ctx.valuesFor(ctx.chartSeries()[0],"series"),levels,"Removing GDP restores monthly observations");
 const direct=ctx.quarterGrowthValues(detail,"quarter",[detail.id]);
 assert.ok(Math.abs(direct[11]-2.177793)<1e-6);
 for (const item of [cpi,{...cpi,id:"cpi_food",levels:dates.map(()=>null)}]) {
  assert.equal(ctx.valuesFor(item,"level"),levels);
  assert.deepEqual(ctx.quarterGrowthValues(item,"quarter",[item.id]),direct,item.id+" uses quarterly averages");
  assert.deepEqual(ctx.quarterGrowthValues(item,"quarterAnnualized",[item.id]),quarterly.rates.three);
  assert.equal(ctx.valuesFor(item,"monthly"),rates.monthly);
  assert.equal(ctx.valuesFor(item,"year"),rates.year);
 }
 const unlinked=ctx.asQuarterlySeries({id:"headline",rates},dates);
 assert.equal(unlinked.rates.year[2],rates.year[2]);
 assert.equal(unlinked.rates.three[11],rates.three[11]);
 const missing=ctx.asQuarterlySeries({...cpi,normalizationLevels:levels.with(7,null)},dates);
 assert.equal(missing.levels[8],null);
 assert.equal(missing.rates.three[11],null,"No growth from an incomplete previous quarter");
 for (const [rate,next] of [["level","monthly"],["monthly","level"]]) {
  const menu=ctx.seriesRateControl(cpi);
  assert.equal(menu.options[menu.selectedIndex]?.value,rate,"The Rate selector matches the plotted rate");
  assert.ok(menu.options.some(o=>o.value===next));
  menu.value=next;
  menu.change();
  assert.equal(ctx.selectedSeriesRate(cpi,"series"),next);
 }
 // Select by the visible label, then reopen the editor as after a typed Q/Q command.
 function chooseRate(item,label,expected,stored=expected) {
  const menu=ctx.seriesRateControl(item);
  const matches=menu.options.filter(o=>o.textContent===label);
  assert.deepEqual(matches.map(o=>o.value),[expected],item.id+" has one "+label+" choice");
  menu.value=matches[0].value;
  menu.change();
  assert.equal(chartRates[item.id],stored);
  assert.equal(ctx.selectedSeriesRate(item,"series"),expected);
 }
 const labor={id:"wages",dashboardOrigin:"Labor Market",levels,rates};
 gdp.rates.three=quarterly.rates.three;
 data.series.push(labor);
 for (const item of [cpi,detail,labor,gdp]) {
  ctx.selected=[item.id];
  chartRates[item.id]="quarter";
  chooseRate(ctx.chartSeries()[0],"QoQ ann.","quarterAnnualized");
  assert.equal(ctx.quarterlyChart(),true);
  const menu=ctx.seriesRateControl(ctx.chartSeries()[0]);
  assert.equal(menu.options[menu.selectedIndex]?.textContent,"QoQ ann.");
  assert.equal(menu.options.filter(o=>o.textContent==="QoQ ann.").length,1);
 }
 // Two-quarter growth in Q1 2023 needs the complete Q3 2022 index.
 const index=[294.913,295.097,296.349,298.007,298.786,298.832,300.420,301.450,301.821,302.845,303.334,304.014,
   304.609,306.082,307.276,307.696,308.148,308.741];
 data.dates=index.map((_,i)=>new Date(Date.UTC(2022,6+i)).toISOString().slice(0,7));
 cpi.normalizationLevels=index;
 cpi.rates.three=index.map((v,i)=>i<3 ? null : 100*((v/index[i-3])**4-1));
 cpi.rates.six=index.map((v,i)=>i<6 ? null : 100*((v/index[i-6])**2-1));
 ctx.selected=["cpi"];
 ctx.chartAnalysis=[];
 ctx.$=id=>({start:{value:"2023-01"},end:{value:"2023-12"}})[id];
 vm.runInContext(section("function visibleDates()","function syncPicker(")+
   section("function chartCSVRows(","function pathCSVRows("),ctx);
 chartRates.cpi="quarter";
 chooseRate(ctx.chartSeries()[0],"QoQ ann.","quarterAnnualized");
 const series=ctx.chartSeries(),visible=ctx.visibleDates(),values=ctx.valuesFor(series[0],"series");
 const rows=ctx.chartCSVRows(series,visible,"series",false);
 assert.deepEqual(Array.from(rows,row=>row[0]),["quarter","2023 Q1","2023 Q2","2023 Q3","2023 Q4"]);
 for (const [j,expected] of [3.651358,2.909184,3.460438,2.915099].entries()) {
  assert.ok(Math.abs(values[visible[j].i]-expected)<1e-6);
  assert.equal(rows[j+1][1],values[visible[j].i]);
 }
 const cases=require("./chart_genie_requests.json");
 const {quarterlyPairs:pairs}=cases.find(c=>c.quarterlyPairs);
 const {quarterlyRateEdit:edit}=cases.find(c=>c.quarterlyRateEdit);
 ctx.ScatterChart=require("../../assets/scatter-chart.js");
 ctx.legendSeriesName=s=>s.name;
 vm.runInContext(section("function chartValuesFor(","function chartValueProjection(")+
   section("function pngHorizon(","function pngAnalysisUnits(")+
   section("function mobileHoverName(","function showGenieTooltip(")+
   section("function scatterAxis(","function drawScatter("),ctx);
 data.series.push({id:"unrate",name:"Unemployment",frequency:"Monthly",measure_type:"labor_level",
   dashboardOrigin:"Labor Market",unit:"percent",level_unit:"Percent",horizon:"Percent",
   rates:{reported:[...Array(6).fill(null),3.4,3.7,3.5,3.4,3.6,3.6,3.5,3.7,3.7,3.9,3.7,3.8]}});
 vm.runInContext(section("function legendRateLabel(","const contributionBreakdowns="),ctx);
 const {quarterlyRateLabels,result}=cases.find(c=>c.quarterlyRateLabels);
 const unemployment=data.series.find(s=>s.id==="unrate");
 ctx.selected=result.series.slice();
 for (const item of ctx.chartSeries()) {
  assert.equal(ctx.selectedSeriesRate(item,"series"),result.plottedRates[item.id]);
  assert.equal(ctx.legendRateLabel(item,"series"),quarterlyRateLabels[item.id]);
 }
 ctx.selected=["cpi"];
 assert.equal(ctx.seriesRateLabel(unemployment,"series"),"Percent");
 assert.equal(ctx.legendRateLabel(unemployment,"series"),"%");
 const duration={...unemployment,id:"uempmean",unit:"weeks",level_unit:"Weeks",horizon:undefined};
 assert.equal(ctx.seriesRateLabel(duration,"series"),"Weeks");
 assert.equal(ctx.legendRateLabel(ctx.asQuarterlySeries(duration,data.dates),"series"),"Quarterly average · Weeks");
 assert.equal(ctx.legendRateLabel({...duration,frequency:"Quarterly"},"series"),"Weeks");
 const forecast={id:"exp",measure_type:"expectation",rates:unemployment.rates};
 assert.equal(ctx.seriesRateLabel(forecast,"series"),"Published annual rate");
 assert.equal(ctx.seriesRateLabel({...forecast,horizon:"Next 12 months"},"series"),"Next 12 months");
 const view={x:{id:"unrate"},y:{id:"cpi"},regression:true};
 function checkScatter() {
  const model=ctx.scatterModel(view,"2023-01","2023-12");
  assert.match(model.summary,/paired quarterly observations/);
  assert.equal(model.cadence,"quarterly");
  assert.equal(model.x.shortName,"Unemployment");
  assert.equal(model.points.length,pairs.count);
  const y=ctx.valuesFor(ctx.chartSeries()[0],"series");
  for (const [j,x] of [10.6/3,10.6/3,10.9/3,11.4/3].entries()) {
   const point=model.points[j];
   assert.equal(point.date,visible[j].d);
   assert.ok(Math.abs(point.x-x)<1e-10);
   assert.equal(point.y,y[visible[j].i]);
  }
  return model.plots[0].regression;
 }
 const fitted=checkScatter();
 for (const key of ["slope","r2"]) assert.equal(+fitted[key].toFixed(3),pairs[key]);
 for (const start of ["quarter","quarterAnnualized"]) {
  chartRates.cpi=start;
  checkScatter();
  chooseRate(ctx.chartSeries()[0],edit.label,"six","twoQuarterAnnualized");
  if (edit.reload) {
   ctx.savedView={rates:JSON.parse(JSON.stringify(chartRates))};
   ctx.validViewId=id=>id==="cpi";
   ctx.horizons=["monthly","annualized","three","six","year"];
   delete chartRates.cpi;
   vm.runInContext(section("for(const [id,rate] of Object.entries(savedView.rates","for (const [id,bounds] of Object.entries(savedView.yBounds"),ctx);
  }
  assert.equal(ctx.visibleDates().length,edit.count);
  const menu=ctx.seriesRateControl(ctx.chartSeries()[0]);
  assert.equal(menu.options[menu.selectedIndex].textContent,edit.label);
  const csv=ctx.chartCSVRows(ctx.chartSeries(),ctx.visibleDates(),"series",false);
  assert.deepEqual(csv.map(row=>row[0]),rows.map(row=>row[0]));
  for (const [j,v] of [edit.first,3.279605,3.184443,3.187408].entries())
   assert.ok(Math.abs(csv[j+1][1]-v)<1e-6);
  checkScatter();
  chooseRate(ctx.chartSeries()[0],"QoQ ann.","quarterAnnualized");
  assert.equal(ctx.visibleDates().length,4);
 }
 for (const [label,rate] of [["YoY","year"],["Level","level"]]) {
  chartRates.cpi="quarterAnnualized";
  chooseRate(ctx.chartSeries()[0],label,rate);
  assert.equal(ctx.visibleDates().length,12);
  assert.equal(ctx.valuesFor(cpi,"series"),rate==="level" ? index : rates.year);
 }
 chooseRate(cpi,"6 mo. ann.","six");
 assert.equal(ctx.scatterQuarterly([view.x,view.y]),false);
 assert.equal(ctx.visibleDates().length,12);
 assert.equal(ctx.valuesFor(cpi,"series"),cpi.rates.six);
 chartRates.cpi="monthly";
 chooseRate(cpi,"3 mo. ann.","three");
 assert.equal(ctx.visibleDates().length,12);
 assert.ok(Math.abs(ctx.valuesFor(cpi,"series").at(-1)-1.920762)<1e-6);
 // A typed quarter window must use the same complete quarters as the rate menu,
 // including when no previous rate selection forced the chart to be quarterly.
 vm.runInContext(section("const growthMonths=","function quarterlyFrequencyNotice(")+
   section("async function takePeriodGrowth(","function deriveChartValues("),ctx);
 Object.assign(ctx,{treasuryCurveQuery:null,recessionQuery:null,scatterView:null,contributionStack:null,
   chartStyles:{},chartAxes:{},includeCommandCatalogs:true,selectionRequest:0,DashboardData:{ensure(){}},
   interpretChartGenie:()=>({action:"range",series:"CPI"}),findCommandSeries:()=>({series:cpi}),
   changeSelection(ids,options) {
    ctx.selected=ids;
    if (options.analysis) ctx.chartAnalysis=options.analysis;
   }});
 async function checkGrowthWindows() {
  const signed=ctx.asQuarterlySeries({id:"signed",levels:[100,100,100,-110,-110,-110],rates:{}},dates.slice(0,6));
  assert.equal(signed.rates.three[5],null,"A sign change cannot become a positive annualized gain");
  const sparse=ctx.asQuarterlySeries({id:"sparse",levels:[100,110,121],rates:{}},["2020-12","2021-02","2021-03"]);
  assert.equal(sparse.levels[2],null,"Missing January must not borrow December");
  const expected=cases.find(c=>c.quarterlyGrowthValues).quarterlyGrowthValues;
  const two={window:2,frequency:"quarter",annualize:true,mode:"edit"};
  for (const start of ["year","quarter","quarterAnnualized","twoQuarterAnnualized"]) {
   ctx.selected=["cpi"];
   ctx.chartAnalysis=[];
   chartRates.cpi=start;
   assert.ok((await ctx.takePeriodGrowth(two)).message);
   const saved=JSON.stringify(ctx.chartAnalysis);
   function checkQuarters() {
    const [entry]=ctx.chartAnalysis;
    assert.equal(ctx.scatterQuarterly([{analysis:entry.label}]),true);
    const points=ctx.visibleDates(),{values}=ctx.periodGrowthValues(entry);
    assert.deepEqual(Array.from(points,p=>p.d),["2023-03","2023-06","2023-09","2023-12"]);
    for (const [j,{i}] of points.entries()) assert.ok(Math.abs(values[i]-expected[j])<1e-6,start+" Q"+(j+1));
   }
   checkQuarters();
   await ctx.takePeriodGrowth({window:6,frequency:"month",annualize:true,mode:"edit"});
   assert.equal(ctx.visibleDates().length,12);
   assert.equal(ctx.periodGrowthValues(ctx.chartAnalysis[0]).values,cpi.rates.six);
   ctx.chartAnalysis=JSON.parse(saved);
   checkQuarters();
  }
  await ctx.takePeriodGrowth({...two,mode:"new",series:"CPI"});
  assert.equal(ctx.visibleDates().length,4);
  const average=i=>(index[i]+index[i-1]+index[i-2])/3;
  for (const window of [1,2,3,4]) {
   const {values}=ctx.periodGrowthValues({ids:["cpi"],frequency:"quarter",window,annualize:false});
   assert.equal(values[16],null);
   assert.ok(Math.abs(values[17]-100*(average(17)/average(17-window*3)-1))<1e-9);
  }
  cpi.normalizationLevels=index.with(1,null);
  assert.equal(ctx.periodGrowthValues(ctx.chartAnalysis[0]).values[8],null,"Incomplete base quarter");
 }
 const baskets=["pceExclusion","cpiExclusion"].map(kind=>({kind,quickQuarterly:true,quarterUnannualized:true,exclusionRate:"three"}));
 const mixed=vm.createContext({chartAnalysis:baskets,selected:[],data:{series:[]},scatterView:false,briefingView:false,
   treasuryCurveQuery:false,recessionQuery:false,quarterlyChart:()=>true,$:()=>({value:"2021-03"}),chartInputIds:()=>[],
   deriveChartValues:()=>({values:[1],input:{dates:["2021-03"]}}),draw(){},renderSources(){}});
 vm.runInContext(section("function isBasketLine(","function basketSourceNote(")+
   section("async function setGrowthAnnualization(","function contributionFollowup("),mixed);
 mixed.isQuarterGrowthRate=ctx.isQuarterGrowthRate;
 assert.match((await mixed.setGrowthAnnualization(true)).message || "",/at quarter-end.*at an annual rate/);
 assert.ok(baskets.every(b=>b.quickQuarterly && !b.quarterUnannualized && b.exclusionRate==="three"));
 vm.runInContext(section("function compactBasketLabels(","function renderChartAnalysis("),mixed);
 const overlays=baskets.map((_,analysisIndex)=>({analysisIndex}));
 mixed.compactBasketLabels([],overlays);
 assert.deepEqual(overlays.map(d=>d.basketLabel),["Headline PCE","Headline CPI (NSA)"]);
 assert.ok(overlays.every(d=>d.basketAxis==="q/q ann. (%)"));
 await checkGrowthWindows();
}
for (const [file,spendingView,laborView] of [["data.json",false,false],["spending-data.json",true,false],["labor-data.json",false,true]]) {
 const data=JSON.parse(fs.readFileSync(path.join(dataRoot,file),"utf8"));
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
   const share=["breadth","inflation_share"].includes(s.measure_type);
   assert.deepEqual(ctx.heatmapSeries(s,data.dates,"heatmap").values,share ? s.rates.reported : s.rates.year,s.id+" heat map stays year-over-year when chart rate is "+h);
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
  // Fernald's provider convention is annualized log growth, including
  // when a custom window is requested after a different rate was plotted.
  vm.runInContext(source.slice(source.indexOf("const growthMonths="),source.indexOf("function quarterlyFrequencyNotice(")),ctx);
  for (const id of ["tfp","tfp_util"]) {
   const row=data.series.find(s=>s.id===id);
   const quarterly=ctx.quarterGrowthValues(row,"quarter",[id]);
   assert.ok(quarterly.some(Number.isFinite));
   for (const [i,v] of row.rates.three.entries())
    if (Number.isFinite(v)) assert.equal(quarterly[i],v/4);
   for (const window of [1,2,3,4]) {
    const {values}=ctx.periodGrowthValues({ids:[id],window,frequency:"quarter",annualize:true});
    const published=row.rates[({1:"three",2:"six",4:"year"})[window]];
    if (published) assert.deepEqual(values,published);
    for (const [i,v] of values.entries()) {
     if (!Number.isFinite(v) || !row.levels[i-window*3]) continue;
     const expected=400/window*Math.log(row.levels[i]/row.levels[i-window*3]);
     assert.ok(Math.abs(v-expected)<.0001,id+" "+data.dates[i]+" "+window);
    }
   }
  }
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
 const data=JSON.parse(fs.readFileSync(path.join(dataRoot,"data.json"),"utf8"));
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
 for (const series of data.series.filter(s=>s.unit==="pp")) {
  assert.equal(ctx.periodGrowthValues({ids:[series.id],frequency:"month",window:16,annualize:true}),null,series.id);
 }
 data.dates=["2020-01","2020-03","2020-04"];
 data.series=[{id:"levels",levels:[100,110,121],rates:{}}];
 const changes=window=>ctx.periodGrowthValues({ids:["levels"],frequency:"month",window,annualize:false}).values;
 assert.equal(changes(1)[1],null);
 assert.ok(Math.abs(changes(1)[2]-10)<1e-10);
 assert.ok(Math.abs(changes(2)[1]-10)<1e-10);
}
for (const file of ["index.html","spending.html","labor.html"]) {
 const html=fs.readFileSync(path.join(root,file),"utf8");
 assert.match(html,/id="heatmap-rate"><option value="year">Year over year<\/option><option value="monthly">Month over month/);
 assert.match(html,/id="heatmap-sort"[^<]*>.*<option value="release">Latest release/);
}
assert.ok(!source.includes('seriesRateControl(s,"heatmap")'));
checkQuarterlyRates().then(()=>{
 console.log("All dashboards passed per-series plot rates/axes, heat maps, preserved units, full definitions, quarterly comparisons and typed growth windows.");
}).catch(error=>{console.error(error);process.exitCode=1;});
