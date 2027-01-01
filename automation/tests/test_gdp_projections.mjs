// Run with node automation/tests/test_gdp_projections.mjs. Add --print-index
// to regenerate the two revision sets in assets/budget-projections.mjs.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {gunzipSync} from "node:zlib";
import {gdpVintages,gdpComparison,gdpComparisonRows,latestGdpComparison,sepProjection,snapshot,restore} from "../../assets/budget-projections.mjs";

const root=new URL("../../projection-data/",import.meta.url);
const index=JSON.parse(readFileSync(new URL("index.json",root)));
const start=v=>v.startsWith("omb") ? Number(v.slice(4))-1 : Number(v.slice(4,8));
const end=item=>Number(item.dates.at(-1)[0].slice(0,4));

// Check the public archives locally by title, independently of the lookup codes.
const expected=new Map(),withGdp=[],withoutGdp=[];
for (const [vintage,{file,version}] of Object.entries(index)) {
  const rows=JSON.parse(gunzipSync(readFileSync(new URL(file,root))));
  const annual=rows.filter(r=>r.frequency==="Annual" && r.basis==="Calendar year" && r.unit==="Percent");
  const item=vintage.startsWith("omb-") ? annual.find(r=>r.name==="Real GDP growth, year/year") :
    annual.find(r=>r.name==="Real GDP, percentage change (annual rate)") ?? annual.find(r=>r.name==="Growth of real GDP");
  const dates=item?.dates.filter(([date])=>Number(date.slice(0,4))>=start(vintage));
  if (dates?.length && dates.every(([date,value],i)=>date===(start(vintage)+i)+"-12" && Number.isFinite(value))) {
    expected.set(vintage,{...item,vintage});
    withGdp.push(version);
  } else withoutGdp.push(version);
}

function formatRevisions(name,versions) {
  const lines=[];
  for(let i=0;i<versions.length;i+=5) lines.push("  "+versions.slice(i,i+5).map(v=>JSON.stringify(v)).join(","));
  return "const "+name+" = new Set([\n"+lines.join(",\n")+"\n]);";
}

if (process.argv.includes("--print-index")) {
  console.log(formatRevisions("withGdp",withGdp));
  console.log(formatRevisions("withoutGdp",withoutGdp));
  process.exit(0);
}

const calls=[],fixtures=new Map();
function fixture(vintage,rows) {
  const body=JSON.stringify(rows);
  const file=vintage+".json.gz";
  index[vintage]={file,version:createHash("sha256").update(body).digest("hex").slice(0,16)};
  fixtures.set(file,body);
}

const originalFetch=globalThis.fetch;
try {
  globalThis.fetch=async url=>{
    const file=url.pathname.split("/").pop();
    calls.push(file);
    if (file==="index.json") return Response.json(index);
    if (file==="spf-gdp.json" || file==="dsge-gdp.json") return new Response(fixtures.get(file) ?? readFileSync(url));
    assert.equal(url.searchParams.get("v"),index[file.split(".")[0]].version);
    return new Response(fixtures.get(file) ?? readFileSync(url));
  };

  const vintages=await gdpVintages();
  const sorted=[...expected.keys()].sort().reverse();
  assert.deepEqual(vintages,["cbo","omb"].flatMap(agency=>sorted.filter(v=>v.startsWith(agency))));
  assert.deepEqual(calls.splice(0),["index.json"],"Refresh the revision sets with --print-index");
  const cbo="cbo-2026-02",omb="omb-2027";
  const {items}=await gdpComparison(cbo,omb);
  assert.deepEqual(calls.splice(0),["index.json",index[cbo].file,index[omb].file]);
  assert.deepEqual(items,[expected.get(cbo),expected.get(omb)]);
  const rows=gdpComparisonRows(items);
  assert.deepEqual(rows.years,Array.from({length:11},(_,i)=>2026+i));
  assert.deepEqual(rows.values[0].slice(0,2),[2.364,1.861]);
  assert.deepEqual(rows.values[1].slice(0,2),[3.1,3.1]);
  assert.ok(!Object.hasOwn(rows,"gap"));
  assert.ok(Math.abs(rows.indices[0][1]-104.26899404)<1e-10);
  assert.ok(Math.abs(rows.indices[1][1]-106.2961)<1e-10);
  const reversed=gdpComparisonRows((await gdpComparison(omb,cbo)).items);
  assert.deepEqual(reversed.values,rows.values.slice().reverse());
  assert.deepEqual(reversed.indices[1],rows.indices[0]);
  assert.deepEqual(calls.splice(0),["index.json"]);
  const latest=await latestGdpComparison();
  assert.equal(latest.add,false);
  assert.deepEqual(latest.items,["cbo","omb"].map(agency=>expected.get(vintages.find(v=>v.startsWith(agency)))));
  const ombPair=await gdpComparison("omb-2018",omb);
  assert.deepEqual(gdpComparisonRows(ombPair.items).years,[2026,2027]);
  const cboPair=await gdpComparison(cbo,"cbo-2025-09");
  assert.deepEqual(gdpComparisonRows(cboPair.items).years,[2026,2027,2028]);

  // Exercise each release through the loader and every distinct pair in memory.
  for (const first of expected.values()) for (const second of expected.values()) {
    if (first===second) continue;
    const from=Math.max(start(first.vintage),start(second.vintage));
    const through=Math.min(end(first),end(second));
    if (from>through) {
      assert.throws(()=>gdpComparisonRows([first,second]),/no overlapping/);
      continue;
    }
    const result=gdpComparisonRows([first,second]);
    assert.deepEqual(result.years,Array.from({length:through-from+1},(_,i)=>from+i));
    for (const series of [result.years,...result.values,...result.indices]) {
      assert.equal(series.length,result.years.length);
      assert.ok(series.every(Number.isFinite));
    }
  }

  for (const vintage of vintages) {
    const partner=vintages.find(v=>v!==vintage && start(v)<=end(expected.get(vintage)) &&
      start(vintage)<=end(expected.get(v)));
    if (!partner) continue;
    const {items}=await gdpComparison(vintage,partner);
    assert.deepEqual(items,[expected.get(vintage),expected.get(partner)]);
  }

  await assert.rejects(gdpComparison(cbo,cbo),/distinct/);
  await assert.rejects(gdpComparison(cbo,"omb-2017"),/annual calendar-year/);
  await assert.rejects(gdpComparison(cbo,"omb-1000"),/annual calendar-year/);
  const sample=dates=>[{vintage:cbo,dates},items[1]];
  assert.throws(()=>gdpComparisonRows(sample([["2026-12",1],["2028-12",1]])),/Missing/);
  assert.throws(()=>gdpComparisonRows(sample([["2026-12",null]])),/Missing/);
  assert.throws(()=>gdpComparisonRows(sample([["2026-12",1],["2026-12",2]])),/duplicate/);
  assert.throws(()=>gdpComparisonRows([items[0],{...items[1],name:"Real GDP growth, Q4/Q4"}]),/invalid/);
  assert.throws(()=>gdpComparisonRows([{...items[0],basis:"Fiscal year"},items[1]]),/invalid/);
  const single=gdpComparisonRows(sample([["2025-12",5],["2026-12",0]]));
  assert.deepEqual(single.years,[2026]);
  assert.deepEqual(single.indices[0],[100]);

  const sep={date:"2026-12-09",years:[2026,2027,2028,2029],growth:[2.9,2.5,2.2,2.3],longG:2.2};
  assert.equal(sepProjection(),undefined);
  for (const bad of ["{","null",JSON.stringify({...sep,growth:[1,2,null,3]}),
      JSON.stringify({...sep,years:[2026,2027,2029,2030]}),JSON.stringify({...sep,growth:[2]})])
    assert.equal(sepProjection(bad),undefined);
  globalThis.document={getElementById:id=>id==="okun-sep"?{textContent:JSON.stringify(sep)}:null};
  const forecasts=(await gdpComparison(cbo,omb,"sep")).items;
  assert.deepEqual(await latestGdpComparison(),{items:forecasts,add:false});
  assert.equal(forecasts[2].url,"https://www.federalreserve.gov/monetarypolicy/fomcprojtabl20261209.htm");
  const projected=gdpComparisonRows(forecasts);
  assert.deepEqual(projected.years,sep.years);
  assert.deepEqual(projected.values[2],sep.growth);
  assert.ok(Math.abs(projected.values[0][0]-100*(24573.2/24037.6-1))<1e-10);
  assert.deepEqual(projected.values[1],[3.5,3.1,3.1,3.1]);
  assert.ok(Math.abs(projected.indices[2][1]-102.9*1.025)<1e-10);
  const ids=snapshot(forecasts).snapshot.series.map(s=>s.id);
  assert.deepEqual(await restore(ids),forecasts);
  assert.deepEqual(gdpComparisonRows((await gdpComparison("sep","cbo-2025-09")).items).years,[2026,2027,2028]);
  await assert.rejects(gdpComparison("sep","cbo-2025-03"),/no Q4/);
  assert.throws(()=>gdpComparisonRows([...items,forecasts[2]]),/invalid/);
  await assert.rejects(gdpComparison(cbo,omb,"cbo-2024-02"),/valid GDP/);
  assert.deepEqual((await gdpComparison(cbo,omb)).items,items);
  await assert.rejects(gdpComparison("spf","sep"),/annual averages/);
  await assert.rejects(gdpComparison("spf","dsge"),/annual averages/);
  const dsgeFile="dsge-gdp.json";
  const published=JSON.parse(readFileSync(new URL("../../assets/dsge-gdp.json",import.meta.url)));
  const current=(await gdpComparison("dsge",cbo)).items[0];
  assert.deepEqual(current.dates.map(p=>p[1]),published.growth);
  const model={year:2026,month:12,growth:[2.6,1.6,1.6,1.6],
    path:"/2026/12/the-new-york-fed-dsge-model-forecast-december-2026/"};
  fixtures.set(dsgeFile,JSON.stringify(model));
  const dsge=(await gdpComparison(cbo,omb,"dsge")).items;
  assert.deepEqual(dsge.slice(0,2),forecasts.slice(0,2));
  assert.equal(dsge[2].releaseLabel,"NY Fed DSGE Dec 2026");
  assert.deepEqual(gdpComparisonRows(dsge).values[2],model.growth);
  assert.deepEqual(await restore(snapshot(dsge).snapshot.series.map(s=>s.id)),dsge);
  assert.deepEqual(gdpComparisonRows((await gdpComparison("sep","dsge")).items).values,[sep.growth,model.growth]);
  for (const bad of [{month:0},{growth:[2.6,1,null,3]},{growth:[2.6,1,2]},{path:"/wrong-release/"}]) {
    fixtures.set(dsgeFile,JSON.stringify({...model,...bad}));
    await assert.rejects(gdpComparison(cbo,"dsge"),/unavailable/);
  }
  fixtures.delete(dsgeFile);
  const survey=JSON.parse(readFileSync(new URL("../../assets/spf-gdp.json",import.meta.url)));
  assert.equal(survey.growth.length,4);
  fixtures.set("spf-gdp.json",JSON.stringify({year:2026,quarter:4,growth:[2.4,2.3,2.1,2.2]}));
  const annual=(await gdpComparison(cbo,omb,"spf")).items;
  assert.deepEqual(annual.slice(0,2),items);
  const spf=gdpComparisonRows(annual);
  assert.deepEqual(spf.years,[2026,2027,2028,2029]);
  assert.deepEqual(spf.values[2],[2.4,2.3,2.1,2.2]);
  assert.equal(annual[2].releaseLabel,"SPF Q4 2026");
  assert.ok(Math.abs(spf.indices[2][1]-102.4*1.023)<1e-9);
  assert.deepEqual(await restore(snapshot(annual).snapshot.series.map(s=>s.id)),annual);
  assert.deepEqual((await gdpComparison("spf",cbo)).items,[annual[2],items[0]]);
  fixtures.set("spf-gdp.json",JSON.stringify({year:2026,quarter:4,growth:[2.4,null,2.1,2.2]}));
  await assert.rejects(gdpComparison(cbo,"spf"),/unavailable/);
  fixtures.delete("spf-gdp.json");
  for (const source of ["cbo","omb","sep","dsge","spf"]) {
    const solo=await latestGdpComparison([source]);
    assert.equal(solo.items.length,1);
    assert.equal(solo.items[0].vintage,({cbo,omb})[source] ?? source);
    assert.ok(gdpComparisonRows(solo.items).values[0].every(Number.isFinite));
    assert.deepEqual(await restore(snapshot(solo.items).snapshot.series.map(s=>s.id)),solo.items);
  }
  const four=await latestGdpComparison(["cbo","omb","sep","dsge"]);
  assert.deepEqual(four.items,[...forecasts,dsge[2]]);
  assert.equal(gdpComparisonRows(four.items).indices.length,4);
  await assert.rejects(latestGdpComparison(["spf","sep"]),/annual averages/);
  await assert.rejects(latestGdpComparison(["dsge","spf"]),/annual averages/);
  await assert.rejects(latestGdpComparison(["cbo","cbo"]),/distinct/);
  await assert.rejects(latestGdpComparison([]),/distinct/);
  delete globalThis.document;

  // New archives and replacements are discovered without scanning unchanged releases.
  fixture("omb-2017",[{...items[1],dates:[["2016-12",2]]}]);
  fixture("omb-2099",[{...items[1],name:"Real GDP growth, Q4/Q4",dates:[["2098-12",2]]}]);
  fixture("cbo-2099-01",[{...items[0],basis:"Fiscal year",dates:[["2099-09",3]]}]);
  fixture("omb-2098",[{...items[1],dates:[["2097-12",2],["2099-12",2]]}]);
  calls.length=0;
  const updated=await gdpVintages();
  assert.deepEqual(updated,[...vintages,"omb-2017"]);
  assert.deepEqual(calls.splice(0),["index.json","omb-2017.json.gz","omb-2099.json.gz","cbo-2099-01.json.gz","omb-2098.json.gz"]);
  assert.deepEqual(await gdpVintages(),updated);
  assert.deepEqual(calls,["index.json"]);
  await assert.rejects(gdpComparison("omb-2017",cbo),/no overlapping/);
  await assert.rejects(gdpComparison("omb-2099",cbo),/annual calendar-year/);
  await assert.rejects(gdpComparison("cbo-2099-01",cbo),/annual calendar-year/);
  // A later annual-only outlook must not displace the most recent
  // quarterly release or silently switch the comparison back to averages.
  fixture("cbo-2026-03",[items[0]]);
  globalThis.document={getElementById:()=>({textContent:JSON.stringify(sep)})};
  assert.deepEqual(await latestGdpComparison(),{items:forecasts,add:false});
  delete globalThis.document;
  assert.equal((await latestGdpComparison(["cbo","spf"])).items[0].vintage,"cbo-2026-03");
  assert.equal((await latestGdpComparison(["cbo","dsge"])).items[0].vintage,cbo);
  console.log("GDP projection checks passed for "+vintages.length+" vintages.");
} finally {
  globalThis.fetch=originalFetch;
}
