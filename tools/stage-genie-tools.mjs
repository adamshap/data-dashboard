// Prepare the default views from this release's public data with the same
// loader and calculator used by the browser. Never bake in a fixed data date.
import assert from "node:assert/strict";
import fs from "node:fs";
import {createHash} from "node:crypto";
import path from "node:path";
import vm from "node:vm";
import {pathToFileURL} from "node:url";

const root=path.resolve(process.argv[2]);
const file=name=>path.join(root,name);
const read=name=>fs.readFileSync(file(name),"utf8");
const json=name=>JSON.parse(read(name));
const page="chart-genie.html",html=read(page);
const manifests=JSON.parse(html.match(/id="packaged-dashboard-manifests">([^<]+)<\/script>/)[1]);
const {ids,inputs,measures}=await import(pathToFileURL(file("assets/core-pce-path.mjs")));
const window={};
vm.runInNewContext(read("assets/data-loader.js"),{window,fetch:async url=>{
  const name=url.split("?")[0];
  assert.match(name,/^assets\/(?:data|coverage)\/[\w-]+\.json$/);
  return {ok:true,json:()=>json(name)};
}});
const loader=window.DashboardData;
const primary=await loader.load(manifests[""],"",[]);
const spending=await loader.load(manifests["pce-detail-"],"pce-detail-",[]);
// Rank once per published vintage, so opening the filter doesn't download
// hundreds of separate category histories. Unstaged builds use the same code.
const {volatilityRanking}=await import(pathToFileURL(file("assets/basket-volatility.mjs")));
const volatility={};
for (const family of ["pce","cpi"]) {
  const prefix=family+"-detail-";
  const detail=family==="pce" ? spending : await loader.load(manifests[prefix],prefix,[]);
  const ranking=await volatilityRanking(detail,family,loader.ensure);
  assert.ok(ranking.length>0,"Missing volatility ranking for "+family);
  volatility[family]={version:detail.version,ranking};
}
const snapshot=loader.combine(primary,[
  {snapshot:spending},{snapshot:json("assets/coverage/manifest.json")}
]);
await loader.ensure(snapshot,ids);
const cpiWeights=json("assets/briefing-cpi-weights.json");
const packed={inflation:primary.version,spending:spending.version,cpiWeights,inputs:{}};
for (const key of Object.keys(measures)) {
  const model=inputs(snapshot,key,cpiWeights);
  assert.ok(model && model.monthly && model.published.at(-1)!=null,"Missing inflation path inputs for "+key);
  packed.inputs[key]=model;
}
const payload=JSON.stringify(packed).replaceAll("<","\\u003c");
assert.deepEqual(JSON.parse(payload),packed,"Calibration must survive serialization");
const tag='<script type="application/json" id="genie-path-inputs">'+payload+'</script>'+
  '<script type="application/json" id="genie-volatility">'+JSON.stringify(volatility).replaceAll("<","\\u003c")+'</script>';
assert.ok(html.includes("</head>"));
// Include the lazy-loaded tools in the version used by Chart Genie imports.
// The dashboards serve the same script. Use one cache key across navigation
// and retain the packager's 12-digit base when staging the same site twice.
const toolsHash=createHash("sha256");
for (const name of ["taylor.mjs","taylor.css","chart-slideshow.mjs","slideshow-data.mjs","core-pce-path.mjs","basket-volatility.mjs"]) toolsHash.update(read("assets/"+name));
const toolsVersion=toolsHash.digest("hex").slice(0,12);
const appVersion=/(src="app\.js\?v=[a-f0-9]{12})(?:[a-f0-9]{12})?"/;
assert.match(html,appVersion);
const baseApp=html.match(appVersion)[1];
const sharedApp=baseApp+toolsVersion+'"';
// Set up navigation before the first frame, without a blocking request.
const entry=fs.readFileSync(new URL("../assets/dashboard-entry.js",import.meta.url),"utf8");
function versionApp(source) {
  assert.equal(source.match(appVersion)?.[1],baseApp,"Expected identical dashboard app versions");
  const versioned=source.replace(appVersion,sharedApp)
    .replace(/<script id="dashboard-entry">[\s\S]*?<\/script>/,"");
  // An inline script placed after a stylesheet blocks parsing until the CSS arrives.
  return versioned.replace('<link rel="stylesheet"', () =>
    '<script id="dashboard-entry">'+entry+'</script><link rel="stylesheet"');
}
fs.writeFileSync(file(page),versionApp(html).replace(/<script type="application\/json" id="genie-(?:path-inputs|volatility)">[^<]*<\/script>/g,"")
  .replace("</head>",()=>tag+"</head>"));

// Preserve the calendar's earliest selectable date as well as recent daily
// observations. Explicit dates and historical charts use the complete archive.
const source=json("assets/implied-path.json");
const {effr,bills}=source;
assert.ok(bills?.length>48 && effr?.length===2 && Number.isFinite(effr[1]));
assert.equal(bills.at(-1)[0],effr[0],"Bill rates and effective fed funds must share the path date");
const last=source.daily.findLastIndex(row=>row[0]===effr[0]);
assert.ok(last>=48,"Missing matching ACM observation");
// Cover six calendar months plus weekends/holidays without downloading
// either full history. The UI verifies coverage before using this window.
const windowSize=150;
const recent={daily:[source.daily[0],...source.daily.slice(Math.max(1,last+1-windowSize),last+1)],
  effr,bills:[bills[0],...bills.slice(Math.max(1,bills.length-windowSize))]};
const {tenors,rows}=json("treasury-curves.json").nominal;
assert.equal(rows.at(-1).length,tenors.length+1,"Invalid latest nominal yield curve");
recent.nominal={tenors,rows:rows.slice(-windowSize)};
fs.writeFileSync(file("assets/implied-path-recent.json"),JSON.stringify(recent));
console.log("Prepared four inflation calibrations and the latest Treasury comparison.");

// The heat map uses EIA monthly spot averages. The identically named chart series use World Bank data.
function oilHistory(dates,averages,series) {
  const heatmap=dates.map(date=>Number.isFinite(averages[date]) ? averages[date] : null);
  const monthly=heatmap.map((price,i)=>{
    const previous=heatmap[i-1];
    return price!==null && previous ? 100*(price-previous)/previous : null;
  });
  // Keep this release's preview, including missing months and the partial month's average.
  // The current daily quote stays in the snapshot and never enters the monthly arrays.
  for (const [values,preview] of [[heatmap,series.heatmap_preview],[monthly,series.heatmap_monthly]]) {
    values.fill(null,-12);
    for (const [i,value] of preview.points) values[i]=value;
  }
  return {heatmap,monthly};
}

// One optional history download per heat map. Keep it out of the initial HTML.
for (const [prefix,overview] of [["","index.html"],["labor-","labor.html"],["spending-","spending.html"]]) {
  const {version}=json(prefix+"manifest.json");
  const {dates,series}=json(prefix+"data.json");
  const rows={};
  for (const {id,rates,chart_only,picker_only} of series) {
    if (chart_only || picker_only) continue;
    const rate="reported" in rates ? "reported" :
      ["year","three","six","annualized","monthly"].find(k=>rates[k]?.some(Number.isFinite));
    rows[id]={heatmap:rates[rate],monthly:rates.monthly};
  }
  if (!prefix) {
    const oil=JSON.parse(fs.readFileSync(new URL("../automation/heatmap-oil.json",import.meta.url),"utf8"));
    assert.deepEqual(primary.dates,dates);
    for (const series of primary.heatmap_oil)
      rows[series.id]=oilHistory(dates,oil[series.id].monthly,series);
  }
  fs.writeFileSync(file("assets/"+prefix+"heatmap-history.json"),JSON.stringify({version,dates,series:rows}));
  const snapshot=manifests[prefix].browser_data;
  assert.match(snapshot,/^assets\/data\/[a-f0-9]{24}\.json$/);
  let source=versionApp(read(overview));
  // Fetch only this page's initial data while the deferred scripts download.
  if (!source.includes('href="'+snapshot+'"'))
    source=source.replace('</head>', '<link rel="preload" as="fetch" crossorigin href="'+snapshot+'"></head>');
  fs.writeFileSync(file(overview),source.includes("data-history-pack") ? source : source.replace("<body ","<body data-history-pack "));
}
