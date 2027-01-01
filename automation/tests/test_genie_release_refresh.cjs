"use strict";
// Run with node automation/tests/test_genie_release_refresh.cjs. No browser or live data.
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const read=file=>fs.readFileSync(path.resolve(__dirname,"../..",file),"utf8");
const app=read("app.js");
function section(start,end,source=app) {
  const i=source.indexOf(start),j=source.indexOf(end,i+start.length);
  assert(i>=0 && j>i,start);
  return source.slice(i,j);
}
const noop=()=>{},fields={},$=id=>fields[id]??={hidden:true};
const preset={dataset:{years:"1"},setAttribute:noop};
let pressed=null,asset,needed;
const ctx=vm.createContext({
  $,document:{body:{removeAttribute:noop},querySelector:s=>s.startsWith(".chart-commands")?$("reply"):pressed,querySelectorAll:()=>[preset]},
  presetFileCaches:new WeakMap(),
  window:{dispatchEvent:noop},CustomEvent:class{},requestAnimationFrame:noop,
  chartGenie:true,spendingView:false,isLaborView:()=>false,chartText:{},chartRates:{},loadRequest:1,
  defaultSeries:["headline"],pendingSelection:null,selectionRequest:0,chartAnalysis:[],appliedCatalogs:[],calculatorView:null,
  briefingView:null,treasuryCurveQuery:null,treasuryCurveChart:null,recessionQuery:null,
  startChartEditLoad:()=>({finish:noop}),changeSelection:ids=>{ctx.selected=ids;return true;},
  DashboardData:{ensure:async(s,ids)=>{needed=ids;},download:async()=>asset},
  latest:()=>ctx.data.bea_through,chartHistoryStart:()=>ctx.data.dates[0],chartHistoryEnd:()=>ctx.data.bea_through,
  timingHistoryIds:ids=>ids,month:d=>d,seriesWithIds:ids=>ids,inflationPathInputs:()=>null,
  syncRateMode:noop,syncPicker:noop,renderSources:noop,warmChartRequests:noop,draw:noop
});
vm.runInContext([
  section("function chartInputIds(","function timingHistoryIds("),
  section("function expectationCaption(","function showExpectationControls("),
  section("function briefingAsset(","const seriesLabelInteractions="),
  section("function fomcDataFile(","function fomcToneShortcut("),
  section("function setRangeInputs(","function setRange("),
  "async function poll(request,m,refreshed,initial=false){"+section("  let activityChanged=false;","  const needed=chartInputIds(pendingSelection")+"}",
  section("async function refreshTreasuryChart(","function save(blob"),
  section("const cpiBasketWeights=","async function showCpiBasket(")
].join("\n"),ctx);
function start(s) {
  ctx.data=s;ctx.selected=[s.series[0].id];ctx.version="A";ctx.briefingView=null;
  $("start").value="2025-11";$("end").value=s.bea_through;
}
function refresh(s) {
  return ctx.displayChartSnapshot(1,{version:"B",bea_through:s.bea_through},s,[],false);
}
async function check() {
  const engine=await import("../../assets/briefing-charts.mjs");
  const {expectationIds}=await import("../../assets/inflation-expectations.mjs");
  const waterfall={kind:"waterfall",family:"pce",only:"headline",from:null,to:null};
  const horizon={kind:"headline",family:"pce",years:["2025","2025"]};
  const dates=["2025-10","2025-11","2025-12","2026-10","2026-11","2026-12"];
  function snapshot(n,revision=3) {
    const months=dates.slice(0,n);
    return {dates:months,bea_through:months.at(-1),series:[...engine.seriesIds(waterfall),"core"].map((id,i)=>({
      id,through:months.at(-1),levels:months.map(()=>id==="pce_detail_nominal_376"?5:2),
      rates:Object.fromEntries(["year","annualized","six","three"].map(key=>
        [key,i?months.map(()=>.5):[2,2,2,2,revision,4].slice(0,n)]))
    }))};
  }
  async function open(command) {
    const result=await ctx.executeBriefing(command,engine,{newChart:true});
    assert(!result.error,result.error);
  }
  for (const command of [waterfall,{...waterfall,waterfallMonths:1},horizon,{...waterfall,from:"2025-11",to:"2026-11"},
      {...waterfall,from:"2025-11"},{...horizon,end:"2026-11"}]) {
    start(snapshot(5));
    await open(command);
    for (const next of [snapshot(5,3.6),snapshot(6)]) {
      $("reply").textContent=ctx.briefingView.model.summary;
      await refresh(next);
      if (command.kind==="waterfall") assert.equal($("reply").textContent,ctx.briefingView.model.summary);
      for (const id of engine.seriesIds(command)) assert(needed.includes(id),id);
      const expected=engine.csvRows(engine.makeModel(command,next));
      assert.deepEqual(engine.csvRows(ctx.briefingView.model),expected);
      assert.deepEqual(engine.csvRows(engine.makeModel(ctx.briefingView.command,next)),expected);
      if (command.kind==="waterfall" && command.from && !command.to) {
        const active=ctx.briefingView.command;
        assert.equal(active.to,ctx.briefingView.model.to);
        assert.equal(active.followLatest,true);
        const pinned=engine.edit("through November 2026",active);
        assert.equal(engine.makeModel(pinned,next).to,"2026-11");
      }
    }
  }
  const partial=snapshot(6);
  partial.series.at(-1).rates.six[5]=null;
  partial.series[1].rates.year[5]=null;
  assert.equal(engine.makeModel(horizon,partial).date,"2026-11");
  assert.equal(engine.makeModel(waterfall,partial).to,"2026-11");
  for (const id of ["bands_pce_weighted_0","above_pce_weighted_2","pce_contrib_headline_energy"]) {
    const current=snapshot(5),next=snapshot(6);
    current.series[0].id=next.series[0].id=id;
    start(current);pressed=preset;
    $("labor-outcomes").statusWindow="cached";
    await refresh(next);
    assert.deepEqual(Array.from(ctx.selected),[id]);
    assert.equal($("start").value,"2025-12");
    assert.equal($("end").value,"2026-12");
    assert.equal($("labor-outcomes").statusWindow,null);
    pressed=null;
    $("start").value="2025-10";$("end").value="2026-10";
    await refresh(next);
    assert.equal($("start").value,"2025-10");assert.equal($("end").value,"2026-10");
  }
  const surveys=dates=>({dates,bea_through:dates.at(-1),
    series:expectationIds.map(id=>({id,rates:{reported:dates.map((_,i)=>i+1)}}))});
  start(surveys(["2025-11","2026-08","2026-11"]));
  await open({kind:"expectations",expectView:"change",expectFrom:"1y"});
  const next=surveys([...ctx.data.dates,"2027-02"]);
  await refresh(next);
  assert.equal(ctx.data,next);assert.equal(ctx.version,"B");
  assert.match($("chart-feedback").textContent,/previous chart.*unavailable/i);
  assert.equal(ctx.briefingView.command.expectFrom,"1y");
  assert.equal(ctx.briefingView.model.date,"2026-11");
  await refresh(surveys(["2025-11","2026-02","2026-08","2026-11","2027-02"]));
  assert.equal(ctx.briefingView.model.date,"2027-02");
  assert.equal(ctx.briefingView.model.from,"2026-02");
  assert.equal($("chart-feedback").textContent,"");

  // Every compared source follows the same refresh. A failure in one file
  // must preserve the entire last verified chart, including its selection.
  {
    const files={"assets/fomc-tone.json":JSON.parse(read("assets/fomc-tone.json")),
      "assets/fomc-press.json":JSON.parse(read("assets/fomc-press.json"))};
    const prior=ctx.DashboardData.download;
    const calls=[];
    ctx.DashboardData.download=async path=>{calls.push(path);return files[path];};
    const command={kind:"fomcTone",toneCompare:["minutes","press"],years:5};
    const view={command,engine};
    const first=await ctx.updatedBriefing(view,snapshot(5),[]);
    assert.equal(first.model.series.length,2);
    assert.deepEqual(calls,Object.keys(files));
    command.release=first.model.rows[0].comparisonKey;
    const refreshed=await ctx.updatedBriefing(view,snapshot(6),[]);
    assert.equal(refreshed.model.index,0);
    delete files["assets/fomc-press.json"];
    const missing=await ctx.updatedBriefing(view,snapshot(6),[]);
    assert.match(missing.warning,/previous chart/i);
    assert.equal(missing.model,undefined);
    ctx.DashboardData.download=prior;
  }

  start(snapshot(5));
  const cmd={kind:"oilCurve",benchmark:"wti"};
  asset={asOf:"2026-11-20",points:Array.from({length:6},(_,i)=>
    [new Date(Date.UTC(2026,11+i)).toISOString().slice(0,7),60+i])};
  ctx.briefingView={command:cmd,engine,model:engine.makeModel(cmd,ctx.data,asset)};
  asset=structuredClone(asset);
  asset.points[0][1]=70;
  await refresh(snapshot(5));
  assert.equal(ctx.briefingView.model.points[0][1],70);
  asset=structuredClone(asset);
  asset.points[0][1]=71;
  await ctx.poll(1,{version:"B"},[]);
  assert.equal(ctx.briefingView.model.points[0][1],71);
  const query={mode:"nominal",dates:["latest","2025-11-05"]};
  let refreshed=false;
  start(snapshot(5));ctx.treasuryCurveQuery=query;ctx.treasuryCurveChecked=123;
  ctx.showTreasuryCurve=async q=>{assert.equal(q,query);assert.equal(ctx.treasuryCurveChecked,0);refreshed=true;};
  await refresh(snapshot(6));
  assert(refreshed);
  refreshed=false;
  ctx.briefingView=undefined;
  ctx.presetFileCaches.set(ctx.data,new Map([["implied-path",{}]]));
  await ctx.poll(1,{version:"B"},[]);
  assert(refreshed);
  assert(!ctx.presetFileCaches.get(ctx.data).has("implied-path"));
  ctx.treasuryCurveQuery=null;

  // A revision of a component file must redraw even without a manifest change.
  {
    const oldDraw=ctx.draw;
    let draws=0;
    ctx.draw=()=>{draws++;};
    ctx.activityState=()=>({tool:"imports"});
    ctx.activityPacks=new Map([["imports",{pack:{computers:[10]}}]]);
    ctx.prepareActivity=async key=>ctx.activityPacks.set(key,{pack:{computers:[12]}});
    await ctx.poll(1,{version:"B"},[]);
    assert.equal(draws,1);
    await ctx.poll(1,{version:"B"},[]);
    ctx.prepareActivity=async()=>{throw Error("temporary outage");};
    await ctx.poll(1,{version:"B"},[]);
    assert.equal(draws,1);
    assert.equal(ctx.activityPacks.get("imports").pack.computers[0],12);
    delete ctx.activityPacks;
    ctx.draw=oldDraw;
  }

  const pathEngine=await import("../../assets/core-pce-path.mjs");
  const months=["1995-01",...Array.from({length:13},(_,i)=>new Date(Date.UTC(2026,i)).toISOString().slice(0,7))];
  const jan={dates:months,bea_through:"2027-01",series:pathEngine.ids.map(id=>({id,through:"2027-01",
    rates:{year:months.map(()=>2),monthly:months.map(()=>.2)}}))};
  asset={2026:{core_goods:20,housing:30,services:60,cpiCore:80,food:15,energy:5}};
  ctx.chartAnalysis=[{kind:"exclusionEffect",ids:["cpi"],basketInput:{lessCoreGoods:true}}];
  await refresh(jan);
  assert.equal(vm.runInContext("cpiBasketWeights.get(data)",ctx),asset);
  ctx.chartAnalysis=[];
  let updated;
  ctx.calculatorView={ids:pathEngine.ids,preparedInputs:()=>null,refresh(s,options){
    updated=pathEngine.inputs(s,"cpi",options.cpiWeights);
  }};
  await refresh(structuredClone(jan));
  assert.equal(updated.date,"2027-01");
  assert(needed.includes("cpi_services_ex_energy"));
  ctx.calculatorView=null;

  const qi=read("assets/quarterly-inflation.mjs");
  const embedded={"packaged-dashboard-manifests":{"":{version:"A"}},
    "inflation-references":{core:{nowcast:{period:"2027-01",value:.3},forecast:{period:"2027-03",value:2.4}}}};
  const scope={snapshot:{version:"A"},period:{dates:["2027-01","2027-02","2027-03"],count:0},
    document:{getElementById:id=>({textContent:JSON.stringify(embedded[id])})}};
  const reference=vm.runInNewContext(section("const references=JSON.parse(","measure.value=Object",qi)+
    "function read(id){"+section("function renderReferences(id) {","const nowcast=get(",qi).split("{").slice(1).join("{")+
    "return reference;} read",scope);
  assert.equal(reference("core").nowcast.value,.3);
  scope.snapshot.version="B";
  assert.equal(reference("core"),null);
  scope.snapshot.version="A";scope.period.count=1;
  assert.equal(reference("core"),null);
  console.log("Chart Genie release revisions, rolling and fixed dates, comparisons, weights and calculators passed.");
}
check().catch(error=>{console.error(error);process.exitCode=1;});
