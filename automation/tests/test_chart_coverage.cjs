"use strict";
// Exercise the lazy public catalog with the same chart, CSV and PNG builders as app.js.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const source = read("app.js");
function section(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i + 1);
  assert.ok(i >= 0 && j > i, start);
  return source.slice(i, j);
}
const data = JSON.parse(read("assets/coverage/manifest.json"));
const controls = {start:{value:"2024-01"}, end:{value:"2025-12"}, rate:{value:"series"}};
const ctx = vm.createContext({
  data, window:{}, fetch:async url=>({ok:true,json:()=>JSON.parse(read(url.split("?")[0]))}),
  chartGenie:true, chartAnalysis:[], chartRates:{}, chartAxes:{}, chartStyles:{}, chartText:{},
  selected:[], spendingView:false, laborView:false, colors:["#123456","#654321"],
  $:id=>controls[id], isBasketLine:()=>false, preservesRate:()=>false,
  monthlyAnalysis:()=>false, selectedChartType:()=>"line"
});
vm.runInContext(read("assets/data-loader.js"), ctx);
vm.runInContext(
  section("function hasReportedMeasures()", "function latest()") +
  section("function axisLabel(", "function syncPicker(") +
  section("function chartValuesFor(", "function chartDatasets(") +
  section("function chartCSVRows(", "function pathCSVRows(") +
  section("function pngHorizon(", "function canvasLines(") +
  section("function chartAnalysisDatasets(", "function compactBasketLabels(") +
  section("function commandRateChoice(", "function chartWindowLine("), ctx);

// Use the bundled Chart.js segment builder. A numeric spanGaps alone cannot
// break a line across a run of nulls on a category axis.
const Chart = require(path.join(root, "assets/chart.umd.min.js"));
function strokes(dataset) {
  // Chart.js checks for a plain options object in its own JS realm.
  if (dataset.segment) dataset={...dataset,segment:{...dataset.segment}};
  const canvas={width:600,height:300,getContext:()=>pen};
  const pen=new Proxy({canvas,measureText:()=>({width:10})},{get:(o,k)=>k in o ? o[k] : ()=>{}});
  const chart=new Chart(canvas,{type:"line",data:{labels:dataset.data.map((_,i)=>i),datasets:[dataset]},
    options:{animation:false,responsive:false,plugins:{legend:false}}});
  try {
    return chart.getDatasetMeta(0).dataset.segments
      .filter(s=>s.style?.borderColor!=="transparent").map(s=>[s.start,s.end]);
  } finally {
    chart.destroy();
  }
}

async function check() {
  const sf="local_cpi_san_francisco", gdp="state_gdp_ca", rent=sf+"_rent";
  const half="local_cpi_tampa_semiannual", weekly="eia_refinery_utilization";
  const ids=[sf,gdp,rent,half,weekly,"state_payroll_ca","claims_initial_ca","local_cpi_denver"];
  await ctx.window.DashboardData.ensure(data,ids);
  const item=id=>data.series.find(s=>s.id===id);
  const csv=()=>ctx.chartCSVRows(ctx.chartSeries(),ctx.visibleDates(),"series",false);
  ctx.selected=[sf,gdp];
  assert.equal(ctx.quarterlyChart(),false);
  assert.equal(ctx.chartSeries()[0].through,item(sf).through);
  const rows=csv();
  assert.equal(rows.length,25);
  assert.equal(rows[1][1],"");
  assert.equal(rows[1][2],"");
  assert.equal(rows[2][1],345.151);
  assert.equal(typeof rows[3][2],"number");
  assert.equal(rows[22][1],"","October 2025 remains absent");
  const line=ctx.chartDataset(item(sf),ctx.visibleDates(),"series","line",0);
  assert.deepEqual(strokes(line),[[1,19]],"No stroke across the missing October release");
  assert.equal(line.pointRadius[23],3,"Isolated December is still visible");
  const png=ctx.pngDataset(line);
  assert.deepEqual(strokes(png),strokes(line));
  assert.equal(png.data[21],null);
  assert.match(png.label,/1982/);
  assert.equal(ctx.commandRateChoice(item(sf),"quarter"),undefined);
  ctx.chartRates[sf]="year";
  assert.equal(ctx.plottedUnit(item(sf)),"Percent");
  assert.equal(ctx.chartDataset(item(sf),ctx.visibleDates(),"series","line",0).unit,"percent");
  assert.notEqual(ctx.seriesAxis(item(sf)),ctx.seriesAxis(item(gdp)));
  assert.equal(csv()[1][1],"");
  assert.ok(Math.abs(csv()[2][1]-100*(345.151/csvIndex("2023-02")-1))<1e-8);
  function csvIndex(month) { return item(sf).levels[data.dates.indexOf(month)]; }

  ctx.selected=[half,rent];
  for (const id of ctx.selected)
    assert.match(ctx.chartDataset(item(id),ctx.visibleDates(),"series","line",0).label,/\bNSA\b/);
  assert.equal(ctx.commandRateChoice(item(half),"monthly"),undefined);
  assert.equal(ctx.commandRateChoice(item(half),"six"),"six");
  assert.equal(item(rent).rates.monthly[data.dates.indexOf("2025-11")],null,"October is missing");
  ctx.selected=[half,gdp];
  assert.equal(ctx.quarterlyChart(),false);
  assert.equal(csv().slice(1).filter(row=>row[1]!=="").length,4);
  ctx.selected=[rent,gdp];
  assert.equal(ctx.quarterlyChart(),true,"Monthly housing still produces complete quarterly averages");
  assert.equal(csv()[1][0],"2024 Q1");
  assert.equal(csv().at(-1)[1],"","An incomplete quarter has no average");
  ctx.selected=["local_cpi_denver"];
  controls.start.value="1986-01";
  controls.end.value="2018-12";
  const denver=ctx.chartDataset(item(ctx.selected[0]),ctx.visibleDates(),"series","line",0);
  assert.ok(strokes(denver).every(([a,b])=>b<12 || a>=31*12),"No bridge across decades");
  assert.ok(strokes(denver).length>0);

  ctx.selected=[weekly];
  controls.start.value="2024-01";
  controls.end.value="2024-03";
  const original=csv();
  assert.ok(original.length>12);
  ctx.chartAnalysis=[{kind:"reference",level:90,sourceUnit:"percent",label:"90%",ids:[weekly]}];
  assert.deepEqual(csv(),original,"A reference line preserves weekly CSV dates and values");
  const dates=ctx.visibleDates(), inputs=ctx.chartSeries();
  const base=ctx.chartDataset(inputs[0],dates,"series","line",0);
  const [reference]=ctx.chartAnalysisDatasets([base],dates,inputs,"series");
  ctx.assignAnalysisUnits([base],[reference]);
  assert.equal(reference.yAxisID,base.yAxisID,"The reference uses the weekly percentage axis");
  assert.equal(reference.data.length,dates.length);
  assert.ok(reference.data.every(n=>n===90));
  assert.deepEqual(Array.from(ctx.pngDataset(reference).data),Array(dates.length).fill(90));
  assert.deepEqual(Array.from(ctx.pngDataset(base).data),Array.from(original.slice(1),row=>row[1]));
  ctx.chartAnalysis=[];
  ctx.selected=[weekly,"state_payroll_ca"];
  assert.equal(csv().length,4);
  assert.equal(csv()[1][1],original.filter(row=>row[0].startsWith("2024-01")).at(-1)[1]);
  const monthly=csv().slice(1).map(row=>row[1]);
  ctx.selected=[weekly,gdp];
  assert.equal(csv()[1][1],monthly.reduce((a,b)=>a+b,0)/3);
  for (const id of [gdp,"state_payroll_ca","claims_initial_ca"])
    assert.equal(ctx.commandRateChoice(item(id),"level"),"reported",id);
  assert.equal(ctx.commandRateChoice(item(weekly),"level"),undefined);
  assert.equal(ctx.commandRateChoice(item(sf),"level"),"level");
  console.log("Public CPI, mixed periods, weekly references, levels, axes and exports passed.");
}
check().catch(error=>{console.error(error);process.exitCode=1;});
