"use strict";
// Exercise the real breakdown history and picker state without a browser.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const app=fs.readFileSync(path.join(__dirname,"../../app.js"),"utf8");
function section(start,end) {
  const i=app.indexOf(start),j=app.indexOf(end,i);
  assert.ok(i>=0 && j>i,start);
  return app.slice(i,j);
}
const nodes={},panel={};
const $=id=>nodes[id]??={
  querySelectorAll:()=>[],querySelector:()=>({}),replaceChildren(){},setAttribute(){},removeAttribute(){}
};
const ctx=vm.createContext({$,Option:class {},month:d=>d,allFlowChart:r=>r.date,netFlowChart:r=>r.date});
vm.runInContext(section("const flowSeries=","const flowLabel=")+
  section("const driverPairs=","function netFlowChart(")+
  section("function showFlowDrivers(","function jobFlowInputs("),ctx);
const snapshot={dates:["2026-08","2026-09","2026-10","2026-11"],
  series:vm.runInContext('[...driverCodes.map(c=>flowSeries[c]),"unemploy","clf16ov"]',ctx)
    .map(id=>({id,levels:Array(4).fill(id==="clf16ov"?100:10)}))};
const render=()=>ctx.showFlowDrivers(panel,snapshot,panel.drivers);
render();
assert.equal($("fd-month").value,"2026-11");
assert.equal(panel.drivers.date,null);
panel.setDriverView({date:"2026-10",mode:"all"});
snapshot.series[0].levels[2]=null;
render();
assert.equal(panel.drivers.date,"2026-10");
assert.match($("fd-chart").textContent,/unavailable|No flow breakdown/);
assert.equal($("fd-month").value,"");
snapshot.dates.push("2026-12");
for (const s of snapshot.series) s.levels.push(s.levels[3]);
snapshot.series[0].levels[2]=0;
render();
assert.equal($("fd-month").value,"2026-10");
assert.equal(panel.drivers.mode,"all");
panel.setDriverView({date:null});
assert.equal($("fd-month").value,"2026-12");
snapshot.series[0].levels[4]=null;
render();
assert.equal($("fd-month").value,"2026-11");
snapshot.series[0].levels[4]=2;
render();
assert.equal($("fd-month").value,"2026-12");
console.log("Rolling, missing and restored fixed labor-flow months passed.");

// Only public inputs are needed for the market release checks.
(async()=>{
  const {makeModel}=await import("../../assets/briefing-charts.mjs");
  const brentSource=JSON.parse(fs.readFileSync(path.join(__dirname,"../../assets/brent-futures.json"),"utf8"));
  const brent={kind:"oilCurve",benchmark:"brent"};
  // Settlement days can be replaced within the current month. Never resolve
  // an unavailable selection into a different month.
  const initial={...brentSource,asOf:"2026-11-23",history:[]};
  const next={...initial,asOf:"2026-11-24"};
  const saved={...brent,oilDates:[initial.asOf],directLabels:false};
  const revised=makeModel(saved,null,next);
  assert.equal(revised.date,next.asOf);
  assert.equal(revised.directLabels,false);
  const later={...next,asOf:"2026-12-01",history:[next]};
  assert.equal(makeModel(saved,null,later).date,next.asOf);
  assert.equal(makeModel(brent,null,later).date,later.asOf);
  assert.throws(()=>makeModel(saved,null,{...later,history:[]}),/unavailable/);
  assert.throws(()=>makeModel(brent,null,{...next,asOf:"2026-11-31"}),/Invalid/);
  const wti=JSON.parse(fs.readFileSync(path.join(__dirname,"../../assets/wti-futures.json"),"utf8"));
  const history={kind:"oilCurve",benchmark:"wti",oilHistory:"monthly",oilRanges:{monthly:6}};
  wti.history.splice(1,1);
  wti.points=wti.points.slice(0,6);
  const model=makeModel(history,null,wti);
  assert.equal(model.months,6);
  assert.ok(Number.isFinite(model.rows.at(-1).values[0]));
  assert.equal(model.rows.at(-1).values[2],null);
  assert.ok(model.rows.some(row=>!row.reported));
  console.log("Oil settlement revisions, pinned months and missing WTI readings passed.");
})().catch(error=>{console.error(error);process.exitCode=1;});
