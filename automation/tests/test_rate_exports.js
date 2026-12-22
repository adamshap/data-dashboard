"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const root=path.join(__dirname,"../.."),source=fs.readFileSync(path.join(root,"app.js"),"utf8");
const section=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b));
(async()=>{
 let cases=0;
 for (const [file,spendingView,laborView] of [["data.json",false,false],["spending-data.json",true,false],["labor-data.json",false,true]]) {
  const data=JSON.parse(fs.readFileSync(path.join(root,file),"utf8"));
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
  ctx.briefingView=ctx.treasuryCurveQuery=ctx.recessionQuery=undefined;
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
      assert.equal(exported.options.layout.padding.top,exported.data.legendHeight,"PNG reserves space above the plot");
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
