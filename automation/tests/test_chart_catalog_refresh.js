"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const app=fs.readFileSync(path.join(__dirname,"../../app.js"),"utf8");
const cases=require("./chart_genie_requests.json");
const scenario=cases.find(c=>c.checkStartupCatalog);
const {prefix,cached,expected}=scenario.checkStartupCatalog;
const [id]=scenario.verifySteps[0].series,rate=scenario.verifySteps[0].plottedRates[id];
const sourceList=app.slice(app.indexOf("const dashboardSources ="),app.indexOf("const foreignCatalogs="));
const dashboardSources=vm.runInNewContext(sourceList+"dashboardSources");

async function startup(changed,primaryOffline=false,reopen) {
  // Coverage is already fetched live. Only manifests embedded in HTML can be stale.
  const delayed=["education-","bea-quantity-"];
  const sources=Array.from(dashboardSources,source=>source.prefix);
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const packaged=Object.fromEntries(sources.filter(key=>key!=="assets/coverage/").map(key=>[key,{version:"old"}]));
  const manifests=[],loads=[],paints=[];
  const ctx=vm.createContext({
    chartGenie:true,overviewPage:false,includeCommandCatalogs:true,loadRequest:0,version:null,data:null,
    dashboardSources,dataPrefix:"",foreignCatalogs:new Map(),
    catalogRequest:null,appliedCatalogs:[],savedView:reopen ? {selected:reopen.result.series} : null,
    scatterView:null,pendingSelection:null,selected:reopen?.result.series || ["core"],
    chartAnalysis:[],defaultSeries:["headline","core"],linkedPreset:false,
    chartInputIds:ids=>ids,warmChartRequests(){},setInterval(){},console,
    window:{addEventListener(){}},
    document:{visibilityState:"visible",addEventListener(){},
      getElementById:()=>({textContent:JSON.stringify(packaged)})},
    DashboardData:{
      async download(url,mode) {
        assert.equal(mode,"no-store");
        const key=url.split("manifest.json")[0];
        manifests.push(key);
        if (primaryOffline && !key) throw Error("Inflation manifest unavailable");
        return {version:key===changed ? "new" : "old"};
      },
      async load({version},key) {
        loads.push([key,version]);
        if (reopen && delayed.includes(key)) await gate;
        if (!key) return {series:[{id:"core"}]};
        if (key==="education-") return {series:[{id:"lns11327659"}]};
        const [through,value]=version==="new" ? expected : cached;
        return {series:key===prefix ? [{id,through,rates:{[rate]:[value]}}] : []};
      }
    }
  });
  const section=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)));
  vm.runInContext(section("function readDashboardManifest(","async function displayChartSnapshot("),ctx);
  ctx.displayChartSnapshot=async (request,m,native,catalogs)=>{
    if (reopen) for (const selected of ctx.selected)
      assert.ok([native,...catalogs.map(c=>c.snapshot)].some(snapshot=>snapshot.series.some(s=>s.id===selected)),
        "Never show a partial chart while waiting for "+selected);
    ctx.version=m.version;
    ctx.data=native;
    ctx.appliedCatalogs=catalogs;
    paints.push(catalogs.find(c=>c.prefix===prefix)?.snapshot.series[0]);
  };
  vm.runInContext(section("const refreshDashboard=","function refreshVisibleDashboard("),ctx);
  if (reopen) {
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(paints.length,Number(reopen.checkFastReopen),reopen.request);
    release();
  }
  await vm.runInContext("initialReleaseCheck",ctx);
  const last=paints.at(-1);
  assert.deepEqual([last.through,last.rates[rate].at(-1)],changed===prefix ? expected : cached,scenario.setup[0]);
  assert.deepEqual(manifests.sort(),[...sources].sort(),"one live check per source, including coverage");
  assert.deepEqual(loads.filter(([,version])=>version==="old").map(([key])=>key).sort(),[...sources].sort());
  assert.deepEqual(loads.filter(([,version])=>version==="new"),changed===null ? [] : [[changed,"new"]]);
  if (!reopen) assert.equal(paints[0],undefined,"default chart paints before secondary catalogs");
  const initialPaints=reopen?.checkFastReopen===false ? 1 : 2;
  assert.equal(paints.length,initialPaints+Number(changed!==null),"only a changed release needs another draw");
}
async function checkForegroundIndexing() {
  const prepare=app.slice(app.indexOf("async function prepareChartRequests("),app.indexOf("// After the first chart is up"));
  let clock=0,slices=0,ticks=0,pending=false;
  const ctx=vm.createContext({
    chartGenie:true,performance:{now:()=>clock},console,
    setTimeout(resolve) {
      pending=true;
      return setImmediate(()=>{pending=false;ticks++;resolve();});
    },
    clearTimeout(timer){clearImmediate(timer);pending=false;},
    chartRequestIndexesReady(more) {
      assert.ok(pending,"Queue the next turn before spending time on this slice");
      assert.equal(ticks,slices,"Yield between slices");
      assert.ok(more());
      clock+=13;
      assert.ok(!more());
      return ++slices===5;
    },
  });
  await vm.runInContext(prepare+"; prepareChartRequests()",ctx);
  assert.equal(slices,5);
  assert.equal(ticks,4);
  assert.ok(!pending,"Cancel the final unused timer");
}
(async()=>{
  await checkForegroundIndexing();
  for (const changed of [prefix,null,"spending-",""]) await startup(changed);
  await startup(prefix,true);
  for (const test of cases.filter(c=>"checkFastReopen" in c)) await startup(prefix,false,test);
  console.log("Chart Genie checks each startup manifest once and loads only changed snapshots.");
})().catch(error=>{console.error(error);process.exitCode=1;});
