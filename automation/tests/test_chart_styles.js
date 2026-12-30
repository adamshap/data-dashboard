"use strict";
require("./test_chart_readings.cjs");
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../../app.js"),"utf8");
const slice=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b));
const palette=["#174f7c","#8b4857","#669c99","#a88340","#6974a0"];
const ctx=vm.createContext({colors:palette,chartStyles:{},chartText:{},spendingView:false,displayedScatter:undefined,isLaborView:()=>false,selected:["headline"],data:{series:[{id:"headline",name:"Headline PCE",family:"PCE"},{id:"core",name:"Core PCE",family:"PCE"}]},displaySeriesName:s=>s.name});
vm.runInContext(slice("function spectrumColor(","function bindStyleColorPicker("),ctx);
for (const [hue,color] of ["#ff0000","#ffff00","#00ff00","#00ffff","#0000ff","#ff00ff","#ff0000"].entries())
  assert.equal(ctx.spectrumColor(hue*60,1,1),color);
assert.equal(ctx.spectrumColor(180,0,.5),"#808080");
assert.equal(ctx.spectrumColor(240,.5,0),"#000000");
vm.runInContext(slice("const inflationHeatmap=","const timingMonths="),ctx);
vm.runInContext(slice("function seriesColor(","function quarterlyChart(")+slice("function chartTitle()","async function createChartPNG("),ctx);
for (const [fine, hover] of [[false,false],[true,false],[false,true],[true,true]]) {
  ctx.matchMedia=query=>{
    assert.equal(query,"(any-pointer: fine) and (any-hover: hover)");
    return {matches:fine && hover};
  };
  assert.equal(ctx.desktopChartStyling(),fine && hover,"Style editing requires a fine pointer with hover");
}
{
  const screen=vm.createContext({matchMedia:()=>({matches:true})});
  vm.runInContext(slice("const chartStylePointerQuery","function seriesChartType("),screen);
  const device=(width,userAgent,platform="",maxTouchPoints=5)=>{
    screen.innerWidth=width;
    screen.navigator={userAgent,platform,maxTouchPoints};
    return screen.desktopChartStyling();
  };
  assert.equal(device(390,"Desktop Chrome","Win32",0),false,"Phone-sized viewports are read-only on the canvas");
  assert.equal(device(1280,"Desktop Chrome","Win32",0),true);
  vm.runInContext("chartMouseSeen=true",screen);
  assert.equal(device(932,"Mozilla/5.0 (iPhone) Mobile Safari"),false,"Landscape phones ignore compatibility mouse events");
  assert.equal(device(912,"Mozilla/5.0 (Linux; Android 15)"),false);
  assert.equal(device(1024,"Mozilla/5.0 (iPad) Mobile Safari"),false,"A mouse event must not enable iPad editing");
  assert.equal(device(1366,"Mozilla/5.0 (Macintosh) Safari","MacIntel"),false,"iPadOS desktop mode");
  assert.equal(device(1024,"Mozilla/5.0 (Macintosh) Safari","",5),false,"Desktop UA with a hidden platform");
  assert.equal(device(1366,"Mozilla/5.0 (Macintosh) Safari","MacIntel",0),true,"Mac mouse editing");
  screen.matchMedia=()=>({matches:false});
  vm.runInContext("chartMouseSeen=false",screen);
  assert.equal(device(768,"Mozilla/5.0 (iPad) Mobile Safari"),false);
  assert.equal(device(512,"Mozilla/5.0 (Macintosh) Mobile Safari","MacIntel"),false,"iPadOS split view");
}
vm.runInContext(slice("function seriesAtChartClick(", "function draw("), ctx);
{
  const state={chartText:{y:"Inflation",axisTitleSizes:{y:18},hideGridlines:true}};
  vm.runInNewContext(slice("function chartGridlineWidth(","function chartHeading("),state);
  for (const size of [12,40]) {
    const axis=()=>state.labeledAxes({y:{title:{display:true,text:"Percent"}}},size).y;
    state.chartText.hiddenAxisTitles={};
    const visible=axis();
    assert.equal(state.timeSeriesUnit(visible),"Inflation");
    assert.equal(visible.title.font.size,size*1.5);
    assert.equal(visible.grid.lineWidth({tick:{value:2}}),0);
    assert.equal(visible.grid.lineWidth({tick:{value:0}}),1);
    state.chartText.hiddenAxisTitles.y=true;
    assert.equal(state.timeSeriesUnit(axis()),"","SF Fed exports must omit hidden axis titles");
  }
}
const gridChart={
  chartArea:{left:10,right:180,top:10,bottom:180},
  scales:{y:{options:{display:true},ticks:[{value:2},{value:0},{value:-2}],getPixelForTick:i=>[30,95,160][i]}},
};
assert.equal(ctx.hitsChartGridline(gridChart,{x:80,y:31}),true);
assert.equal(ctx.hitsChartGridline(gridChart,{x:80,y:95}),false,"Zero is a reference line");
assert.equal(ctx.hitsChartGridline(gridChart,{x:5,y:31}),false);
ctx.chartText.hideGridlines=true;
assert.equal(ctx.hitsChartGridline(gridChart,{x:80,y:31}),false);
delete ctx.chartText.hideGridlines;
const axisChart={scales:{
  y:{id:"y",axis:"y",left:0,right:70,top:15,bottom:245,options:{position:"left",title:{text:"Percent"}}},
  right:{id:"right",axis:"y",left:300,right:370,top:15,bottom:245,options:{position:"right",title:{text:"Dollars"}}},
}};
assert.equal(ctx.chartAxisEditTarget(axisChart,{x:60,y:35}).key,"y");
assert.equal(ctx.chartAxisEditTarget(axisChart,{x:310,y:35}).key,"right");
assert.equal(ctx.chartAxisEditTarget(axisChart,{x:140,y:35}),undefined);
axisChart.ctx={save(){},restore(){},measureText:()=>({width:18})};
axisChart.scales.y.options.ticks={display:true};
axisChart.scales.y.getLabelItems=()=>[{label:"2.6",font:{string:"12px sans-serif",lineHeight:14},textOffset:0,
  options:{translation:[64,55],textAlign:"right"}}];
assert.equal(ctx.chartAxisEditTarget(axisChart,{x:56,y:55}).kind,"value");
assert.equal(ctx.chartAxisEditTarget(axisChart,{x:9,y:55}).kind,"title");
const mixedChart = {
  data: {datasets:[{seriesId:"headline"},{seriesId:"core"}]},
  getSortedVisibleDatasetMetas:()=>[
    {index:0,type:"bar",data:[{y:20,base:60,inRange:(x,y)=>x>=24 && x<=36 && y>=20 && y<=60}]},
    {index:1,type:"line",data:[{x:0,y:40},{x:60,y:20}]},
  ],
};
assert.equal(ctx.seriesAtChartClick(mixedChart,{x:30,y:30}),"core","Clicking a line segment over bars selects the line");
assert.equal(ctx.seriesAtChartClick(mixedChart,{x:30,y:52}),"headline","Clicking within the bar chooses its own style");
assert.equal(ctx.seriesAtChartClick(mixedChart,{x:80,y:52}),undefined,"Clicking empty space keeps the style menu closed");
mixedChart.data.datasets[1]={seriesId:"core",isAnalysis:true,analysisIndex:0};
assert.equal(ctx.seriesAtChartClick(mixedChart,{x:30,y:30}),0,"The first analysis overlay can be styled independently");
assert.equal(ctx.chartTitle(),"PCE Inflation");
ctx.selected=[0,1,2,3,4,5].map(i=>"bands_core_cpi_weighted_"+i);
assert.equal(ctx.chartTitle(),"Core CPI inflation breadth · 12-month contributions");
ctx.selected.splice(1,1);
assert.equal(ctx.chartTitle(),"Core CPI inflation breadth · 12-month contributions · selected bands");
ctx.selected=["headline","core"];
assert.equal(ctx.chartTitle(),"PCE Inflation");
const originalSeries=ctx.data.series;
ctx.data.series=JSON.parse(fs.readFileSync(path.join(__dirname,'../../data.json'),'utf8')).series;
ctx.selected=['pce_breadth_weighted_ge3'];
assert.equal(ctx.chartTitle(),'Inflation Breadth');
for(const selection of [['pce_breadth_weighted_ge3','pce_breadth_raw_ge4'],['pce_breadth_weighted_ge3','cpi_breadth_weighted_ge3'],['pce_breadth_raw_ge3','pce_breadth_raw_ge4','cpi_breadth_raw_lt0']]){
 ctx.selected=selection;assert.equal(ctx.chartTitle(),'Inflation Breadth');
}
for(const selection of [['headline','cpi'],['core','core_cpi'],['headline','core','cpi']]){
 ctx.selected=selection;assert.equal(ctx.chartTitle(),'PCE and CPI Inflation');
}
ctx.selected=['cpi','core_cpi'];assert.equal(ctx.chartTitle(),'CPI Inflation');
ctx.selected=['core','median_pce'];assert.equal(ctx.chartTitle(),'PCE Inflation');
ctx.selected=['pce_breadth_weighted_ge3','core'];assert.notEqual(ctx.chartTitle(),'Inflation Breadth','A mixed selection must not be called breadth');
ctx.selected=['exp_ny_1','exp_market_10'];assert.equal(ctx.chartTitle(),'Inflation Expectations');
ctx.selected=['headline','ismi'];assert.equal(ctx.chartTitle(),'Inflation Indicators');
ctx.selected=['ppi','import_prices'];assert.equal(ctx.chartTitle(),'Producer and Import Price Inflation');
ctx.spendingView=true;assert.equal(ctx.chartTitle(),'Real Activity');ctx.spendingView=false;
ctx.isLaborView=()=>true;assert.equal(ctx.chartTitle(),'Labor Market');ctx.isLaborView=()=>false;
ctx.data.series=originalSeries;ctx.selected=['headline','core'];
assert.equal(ctx.seriesColor({id:"headline"},0),palette[0]);
assert.equal(ctx.seriesColor({id:"supply_headline_pce"},1,true),palette[1],
  "Dashboards without the optional SF Fed helper use their own contribution colors");
vm.runInContext(fs.readFileSync(path.join(__dirname,"../../assets/sf-fed-format.js"),"utf8"),ctx);
for (const [group,color] of Object.entries({housing:"#8fad3c",supercore:"#2d5c86",food:"#79c8e3",energy:"#505050",core_goods:"#ffc428"})) {
  const part={id:"pce_contrib_headline_"+group};
  assert.equal(ctx.seriesColor(part,2,true),color);
  assert.equal(ctx.seriesColor(part,0,true),color,"Stack order must not change category colors");
  ctx.chartStyles[part.id]={color:"#112233"};
  assert.equal(ctx.seriesColor(part,2,true),"#112233","Explicit colors override contribution defaults");
  delete ctx.chartStyles[part.id];
}
for (const [scope,food,energy] of [["pce_contrib_goods_","food","energy"],["cpi_contrib_cpiGoods_","saf1","sace"]]) {
  const groups=[food,energy,"durables","core_nondurables"];
  assert.deepEqual(groups.map(group=>ctx.seriesColor({id:scope+group},1,true)),
    ["#79c8e3","#505050","#2d5c86","#ffc428"]);
}
assert.equal(ctx.seriesColor({id:"supply_headline_pce"},1,true),"#8fad3c");
assert.equal(ctx.chartText.sfFed,undefined,"Default colors do not enable presentation mode");
assert.equal(ctx.seriesLineStyle({id:"headline"}).width,2.8);
ctx.chartStyles.headline={width:2.4};
assert.equal(ctx.seriesLineStyle({id:"headline"}).width,2.4,"Preserve explicit line widths");
ctx.chartStyles.headline={color:palette[2],line:"bold"};
assert.equal(ctx.seriesColor({id:"headline"},0),palette[2]);
assert.equal(ctx.seriesLineStyle({id:"headline"}).width,4);
assert.equal(ctx.seriesColor({id:"core"},1),palette[1],"Styling one series must not change another");
ctx.chartStyles.headline.type="bar";
assert.equal(ctx.seriesChartType("headline","line"),"bar");
assert.equal(ctx.seriesChartType("core","line"),"line","Chart type overrides apply to individual series");

ctx.chartStyles.headline.line="dashed";
assert.deepEqual(Array.from(ctx.seriesLineStyle({id:"headline"}).dash),[8,5]);
ctx.chartStyles.headline.line="dotted";
assert.deepEqual(Array.from(ctx.seriesLineStyle({id:"headline"}).dash),[2,4]);
assert.equal(ctx.datasetLinePattern({borderDash:[2,4]}),"dotted");
ctx.chartStyles.headline.line="regular";
assert.equal(ctx.seriesLineStyle({id:"headline"}).dash.length,0);
const boxes=[],texts=[],strokes=[];
const pen={save(){},restore(){},measureText:t=>({width:t.length*14}),fillRect(...args){boxes.push(args)},fillText(t){texts.push(t)},setLineDash(d){strokes.push(Array.from(d))},beginPath(){},moveTo(){},lineTo(){},stroke(){}};
const labels=["Headline PCE · Year-over-year","A longer indicator name with a quarterly annualized growth rate and right axis"];
vm.runInContext("exportInsetLegend",ctx).afterDraw({ctx:pen,chartArea:{left:100,top:80,width:1800,height:1000},config:{type:"line"},data:{datasets:labels.map(label=>({label,data:[1,2],borderColor:palette[0],borderWidth:4,borderDash:[14,8]}))}});
assert.ok(boxes[0][0]>=100 && boxes[0][1]>=80,"Legend stays inside the plot");
assert.ok(boxes[0][0]+boxes[0][2]<1900 && boxes[0][1]+boxes[0][3]<1080,"Legend remains within the chart bounds");
assert.equal(texts.join(" "),labels.join(" "),"Wrapped legend retains every word");
assert.deepEqual(strokes[0],[14,8],"Legend shows the exported line style");
ctx.selectedSeriesRate=()=>"monthly";
ctx.chartAnalysis=[
  {kind:"relative",ids:["core"],sourceRates:["year"],sourceUnit:"percent"},
  {kind:"hpCycle",ids:["core"],sourceRates:["three"],sourceUnit:"percent"},
  {kind:"cumulativeGrowth",ids:["core"],sourceUnit:"cumulative_percent"},
];
for (const [index,label,expected] of [
  [0,"Core PCE minus its 2016–2019 average (pp)","Core PCE minus its 2016–2019 average · pp (y/y basis)"],
  [1,"Core PCE · HP cycle","Core PCE · HP cycle · pp (3-mo. ann. basis)"],
  [2,"Core PCE · Cumulative growth","Core PCE · Cumulative growth · % cumulative"],
]) assert.equal(ctx.pngDataset({label,isAnalysis:true,analysisIndex:index,data:[1,2],borderWidth:2}).label,expected);
ctx.chartAnalysis.push({kind:"standardize",ids:["core"],seriesInput:ctx.chartAnalysis[0]});
assert.equal(ctx.pngDataset({label:"Core PCE gap · z-score",isAnalysis:true,analysisIndex:3,data:[1,2],borderWidth:2}).label,
  "Core PCE gap · z-score · std. dev. (y/y basis)");

ctx.chartAnalysis.push(
  {kind:"normalizedIndex",base:"2026-02",ids:["pce_detail_real_115"],sourceUnit:"normalized_index"},
  {kind:"normalizedIndex",base:"2026-02",ids:["pce_detail_price_115"],sourceUnit:"normalized_index"}
);
const orange=ctx.pngDataset({label:"PCE",unit:"percent",data:[1,2],borderColor:"#b56f4d",borderWidth:2});
assert.equal(orange.borderColor,"#b56f4d");
assert.equal(orange.labelInk,vm.runInContext('SFFedFormat.labelColor("#b56f4d")',ctx),"Orange direct PNG label");
const normalized=ctx.chartAnalysis.slice(4).map((entry,i)=>ctx.pngDataset({
  label:"Gasoline and other motor fuel "+(i===0 ? "spending (real PCE)" : "prices (PCE)")+" · 100 in Feb 2026",
  isAnalysis:true,analysisIndex:i+4,data:[100,105],borderWidth:2,borderColor:palette[i],
}));
assert.equal(normalized[0].pngUnit,"index (base 100)","Rebased axes retain their unit");
assert.equal(normalized[0].label,"Gasoline & other motor fuel (PCE quantity index) · Feb 2026 = 100");
assert.equal(normalized[1].label,"Gasoline & other motor fuel (PCE price index) · Feb 2026 = 100");
const legend=vm.runInContext("exportInsetLegend",ctx);
const normalizedChart={ctx:pen,chartArea:{left:100,top:80,width:1800,height:1000},
  config:{type:"line"},data:{datasets:normalized}};
boxes.length=0;
texts.length=0;
legend.afterDraw(normalizedChart);
assert.deepEqual(texts,["Gasoline & other motor fuel (PCE quantity index)","Gasoline & other motor fuel (PCE price index)","Feb 2026 = 100"]);
assert.ok(boxes[0][2]<780 && boxes[0][3]<200,"Shared-base legend fits in a compact inset");
assert.equal(pen.font,'40px "Source Sans"',"Shared base uses a secondary font size");
texts.length=0;
normalized[1].pngRebase.base="Jan 2026";
normalized[1].label=normalized[1].pngRebase.label+" · Jan 2026 = 100";
legend.afterDraw(normalizedChart);
const distinctBases=texts.join(" ");
assert.match(distinctBases,/Feb 2026 = 100/);
assert.match(distinctBases,/Jan 2026 = 100/);
const signSwatches=[];
legend.afterDraw({...normalizedChart,ctx:{...pen,fillRect(x,y,w,h){if(h===12)signSwatches.push(this.fillStyle);}},
  data:{datasets:[{label:"Energy",type:"bar",stack:"contributions",data:[1,-2,3],
    backgroundColor:["#1974b8","#cb553b","#1974b8"]}]}});
assert.deepEqual(signSwatches,["#1974b8","#cb553b"],"PNG legend paints both sign colors once");
const readings=vm.createContext({data:{series:[{id:"headline"},{id:"unrate",name:"Unemployment rate"}]},
  inflationBasketOf:s=>s.id==="headline"?"pce":undefined});
vm.runInContext(slice("function hasReading(","function positionChartOptions("),readings);
const price={seriesId:"headline",unit:"percent",data:[3.8,null],yAxisID:"right"};
const jobs={...price,seriesId:"unrate",yAxisID:"y"};
assert.equal(readings.inflationGuide([jobs]),undefined);
assert.equal(readings.inflationGuide([jobs,price]).axis,"right");
assert.equal(readings.inflationGuide([{...price,economicRate:"level"}]),undefined);
for (const [periods,attrs] of [[12,{monthlyGrowth:true}],[4,{economicRate:"quarter"}],[1,{}]]) {
  const rate=readings.inflationGuide([{...price,...attrs}]).value;
  assert.ok(Math.abs((1+rate/100)**periods-1.02)<1e-10);
}
assert.equal(readings.endpointText(price,3.8),"3.8%");
assert.equal(readings.endpointText({...price,monthlyGrowth:true},-.12),"-0.12%");
const actions={png:{},share:{},"png-title":{value:" CPI "}};
const exportModes=[];
vm.runInNewContext(slice('if (!overviewPage) $("png").onclick', "async function loadOverview("),{
  overviewPage:false,
  $:id=>actions[id],
  exportChart:(mode,title)=>{assert.equal(title,"CPI");exportModes.push(mode);},
});
for (const method of ["mouse","touch","keyboard"]) {
  const event=method==="keyboard" ? {} : {pointerType:method};
  actions.png.onclick(event);
  actions.share.onclick(event);
}
assert.deepEqual(exportModes,["download","share","download","share","download","share"]);
{
  const series=[
    {id:"real_gdp"},{id:"gdp_contrib_investment",contribution_scope:"gdp"},
    {id:"supply_core_pce"},{id:"cpi_contrib_core_housing",contribution_scope:"cpiCore"},
    {id:"bands_pce_weighted_5",contribution_scope:"bands_pce_weighted",measure_type:"inflation_band",contribution_group:"5"},
    {id:"timing_core_10",timing_scope:"core",contribution_scope:"timing_core"},
    {id:"timing_core_total",timing_scope:"core"},{id:"unrate"}
  ];
  const custom="#123456", styles=Object.fromEntries(series.map(s=>[s.id,{color:custom,barWidth:.6}]));
  const state={chartStyles:styles,chartText:{signColors:true},selected:["real_gdp","gdp_contrib_investment"],
    window:{performance:{getEntriesByType:()=>[{type:"reload"}]}}};
  vm.runInNewContext(slice("const inflationHeatmap=","const colors = ")+
    slice("const contributionBreakdowns=","function quarterGrowthValues(")+
    slice("function timingSeriesIds(","// Only a horizontal reference"),state);
  state.resetReopenedContributionColors({contributionPalette:1},series);
  assert.ok(series.every(s=>styles[s.id].color===custom),"Reload preserves edits from the current palette");
  state.resetReopenedContributionColors({},series);
  assert.equal(state.chartText.signColors,undefined);
  assert.deepEqual(series.map(s=>styles[s.id].color),
    [undefined,undefined,undefined,undefined,"#921b31","#247eb3","#172f47",custom],
    "Stale component and total colors reset, preserving heat scales and unrelated series");
  assert.ok(series.every(s=>styles[s.id].barWidth===.6));
  styles.gdp_contrib_investment.color=custom;
  state.window.performance.getEntriesByType=()=>[{type:"back_forward"}];
  state.resetReopenedContributionColors({contributionPalette:1},series);
  assert.equal(styles.gdp_contrib_investment.color,undefined,"Restoring a closed tab resets contribution colors");
}
console.log("Chart styles stay independent; formal titles and inset legends preserve labels and dash styles.");

