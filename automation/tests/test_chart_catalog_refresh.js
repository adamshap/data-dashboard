"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const app=fs.readFileSync(path.join(__dirname,"../../app.js"),"utf8");
const scenario=require("./chart_genie_requests.json").find(c=>c.checkStartupCatalog);
const {prefix,cached,expected}=scenario.checkStartupCatalog;
const [id]=scenario.verifySteps[0].series,rate=scenario.verifySteps[0].plottedRates[id];

async function startup(changed,primaryOffline=false) {
  // Coverage is already fetched live. Only manifests embedded in HTML can be stale.
  const coverage="assets/coverage/",sources=["",prefix,"spending-",coverage];
  const packaged=Object.fromEntries(sources.slice(0,-1).map(key=>[key,{version:"old"}]));
  const manifests=[],loads=[],paints=[];
  const ctx=vm.createContext({
    chartGenie:true,overviewPage:false,includeCommandCatalogs:true,loadRequest:0,version:null,data:null,
    dashboardSources:sources.map(prefix=>({prefix})),dataPrefix:"",foreignCatalogs:new Map(),
    catalogRequest:null,appliedCatalogs:[],savedView:null,scatterView:null,pendingSelection:null,selected:["core"],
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
        const [through,value]=version==="new" ? expected : cached;
        return {series:key===prefix ? [{id,through,rates:{[rate]:[value]}}] : []};
      }
    }
  });
  const section=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)));
  vm.runInContext(section("function readDashboardManifest(","async function displayChartSnapshot("),ctx);
  ctx.displayChartSnapshot=async (request,m,native,catalogs)=>{
    ctx.version=m.version;
    ctx.data=native;
    ctx.appliedCatalogs=catalogs;
    paints.push(catalogs.find(c=>c.prefix===prefix)?.snapshot.series[0]);
  };
  vm.runInContext(section("const refreshDashboard=","function refreshVisibleDashboard("),ctx);
  await vm.runInContext("initialReleaseCheck",ctx);
  const last=paints.at(-1);
  assert.deepEqual([last.through,last.rates[rate].at(-1)],changed===prefix ? expected : cached,scenario.setup[0]);
  assert.deepEqual(manifests.sort(),[...sources].sort(),"one live check per source, including coverage");
  assert.deepEqual(loads.filter(([,version])=>version==="old").map(([key])=>key).sort(),[...sources].sort());
  assert.deepEqual(loads.filter(([,version])=>version==="new"),changed===null ? [] : [[changed,"new"]]);
  assert.equal(paints[0],undefined,"default chart paints before secondary catalogs");
  assert.equal(paints.length,changed===null ? 2 : 3,"only a changed release needs another draw");
}
(async()=>{
  for (const changed of [prefix,null,"spending-",""]) await startup(changed);
  await startup(prefix,true);
  console.log("Chart Genie checks each startup manifest once and loads only changed snapshots.");
})().catch(error=>{console.error(error);process.exitCode=1;});
