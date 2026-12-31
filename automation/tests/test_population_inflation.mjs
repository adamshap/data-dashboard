// Regression families from the population, volatility and projection requests.
// Exercise the same request normalization, series resolver and outlook model as the page.
// Browser replays cover submission, rendering, editing and each recommendation target.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {parse,makeModel,csvRows,seriesIds} from "../../assets/briefing-charts.mjs";
const read=file=>fs.readFileSync(new URL("../../"+file,import.meta.url),"utf8");
const app=read("app.js"), ctx={};
function section(start,end) {
  const i=app.indexOf(start),j=app.indexOf(end,i);
  assert.ok(i>=0 && j>i,start);
  return app.slice(i,j);
}
vm.runInNewContext(section("function requestWording(","function chartConflict(")+
  section("const participationAges =","async function runChartRequest(")+
  section("function volatilityBasketRequest(","async function customInflationPreset("),ctx);
const catalog=JSON.parse(read("assets/coverage/manifest.json")).series;
const byId=new Map(catalog.map(s=>[s.id,s]));
const seen=new Set(),counts={};
function exercise(name,n,axes,check) {
  // Sample without replacement across the whole product, not its first n rows.
  const size=axes.reduce((k,axis)=>k*axis.length,1);
  assert.ok(size>=n,name);
  let step=7919;
  while (size%step===0) step++;
  for (let i=0;i<n;i++) {
    let k=(i*step+47)%size;
    const args=axes.map(axis=>{const item=axis[k%axis.length];k=Math.floor(k/axis.length);return item;});
    const [request,verify]=check(...args);
    const key=request.toLowerCase().replace(/[?.!]+$/,"").replace(/\s+/g," ").trim();
    assert.ok(!seen.has(key),request);
    seen.add(key);
    verify(ctx.requestWording(request));
  }
  counts[name]=n;
}
const verbs=["","show ","plot ","chart ","graph ","display ","show me ","can you plot ","could you show me ","give me a graph of "];
const race=["00003","00006","32183","35243","35553","92154"].map(code=>"lnu000"+code);
const ethnicity=["lnu00000009","civilian_population_non_hispanic"],total=["civilian_population"];
const groups={"":total," by race":race," by ethnicity":ethnicity," ethni":ethnicity," by ethni":ethnicity,
  " by sex":["lnu00000001","lnu00000002"]," by age":["24887","00089","00091","00093","24230"].map(k=>"lnu000"+k)};
const populationNames=["USCPTOT","USCPTOT Index","CNP16OV","civilian population",...["","US ","U.S. ","United States "]
  .flatMap(place=>["noninstitutional","non institutional","non-institutional","noninstitutionalized"].map(adj=>place+"civilian "+adj+" population"))];
const dates=["",...["since ","from "].flatMap(word=>[2003,2005,2007,2009,2010,2012,2015,2018,2019,2020,2021,2022,2023,2024,2025].map(y=>" "+word+y))];
exercise("population",20000,[verbs,populationNames,Object.keys(groups),dates],(verb,name,split,period)=>{
  const request=verb+name+split+period;
  return [request,q=>{
    const plan=ctx.cpsLaborRequest(q,[],catalog);
    assert.deepEqual(Array.from(plan?.broadTopics||[]),groups[split],request);
    assert.equal(plan.period?.[0],period?period.slice(-4)+"-01":undefined,request);
    if (split) {
      const suggestion=ctx.chartRecommendation(q,groups[split]);
      assert.equal(suggestion?.key,"labor-outcomes",request);
      assert.equal(suggestion?.measure,"population",request);
    }
  }];
});
const levels=id=>{
  const s=byId.get(id);
  assert.equal(s.unit,"thousands");
  const {start,values}=JSON.parse(read(s.history_url.split("?")[0])).rates.reported;
  assert.ok(values.some(Number.isFinite));
  return new Map(values.flatMap((v,i)=>Number.isFinite(v)?[[start+i,v]]:[]));
};
const all=levels(total[0]);
for (const subset of [race,ethnicity,groups[" by sex"]]) {
  const parts=subset.map(levels);
  const latest=Math.min(...parts.map(m=>Math.max(...m.keys())),Math.max(...all.keys()));
  assert.ok(Math.abs(parts.reduce((sum,m)=>sum+m.get(latest),0)-all.get(latest))<=parts.length/2);
  if (subset===ethnicity) for (const [i,v] of parts[1]) assert.equal(parts[0].get(i)+v,all.get(i));
}
const prices=[["CPI","cpi"],["consumer price inflation","cpi"],["headline consumer price inflation","cpi"],["headline CPI inflation","cpi"],
  ["PCE","pce"],["PCE inflation","pce"],["headline PCE inflation","pce"],["personal consumption expenditures inflation","pce"]];
exercise("volatility",18000,[verbs,["","year-over-year ","YoY ","12-month ","y/y "],prices,[" ex "," excluding "," less "," without the "],
  [5,10,25],["% most volatile "," percent most volatile ","% of the most volatile "],["categories","components","items","prices"]],(v,rate,[index,family],op,percent,cut,unit)=>{
  const request=v+rate+index+op+percent+cut+unit;
  return [request,q=>{
    const plan=ctx.volatilityBasketRequest(q);
    assert.equal(plan?.family,family,request);
    assert.equal(plan.percent,percent,request);
  }];
});
const data=JSON.parse(read("data.json")),extra=JSON.parse(read("assets/taylor-data.json"));
const years=Object.keys(extra.sep.years),checked=new Set();
exercise("projections",12000,[verbs,["","Fed ","FOMC ","SEP "],
  ["inflation","PCE","headline inflation","core inflation","PCE inflation","core PCE inflation","headline PCE inflation"],
  [" forecast "," forecasts "," projection "," projections "],["to ","through ","until ","out to ","thru "],years],(v,source,measure,what,until,year)=>{
  const request=v+source+measure+what+until+year,id=measure.startsWith("core")?"core":"headline";
  return [request,q=>{
    const cmd=parse(q);
    assert.equal(cmd?.source,"sep",request);
    assert.deepEqual(seriesIds(cmd),[id],request);
    assert.equal(cmd.endYear,Number(year),request);
    if (checked.has(id+year)) return;
    const model=makeModel(cmd,data,extra,()=>false);
    assert.deepEqual(model.terms,years.filter(y=>y<=year));
    assert.deepEqual(model.bars[0].forecasts.map(p=>p.estimate),model.terms.map(y=>extra.sep.years[y][id]));
    assert.equal(csvRows(model).at(-1)[0],year);
    checked.add(id+year);
  }];
});
assert.equal(seen.size,50000);
for (const bad of ["CPI excluding 25%","core CPI ex 25% most volatile items","CPI ex 15% most volatile items","set title to CPI ex 25% most volatile items"])
  assert.equal(ctx.volatilityBasketRequest(bad),undefined,bad);
for (const bad of ["CPI forecasts to 2029","SPF inflation projections through 2029","inflation forecasts to 2029 excluding energy"])
  assert.notEqual(parse(bad)?.source,"sep",bad);
for (const edit of ["add a line","rename inflation expectations","set title to GDP contributions","remove inflation expectations","label by age","undo"])
  assert.equal(ctx.chartRecommendation(edit),undefined,edit);
assert.ok(!ctx.chartRecommendation("How broad is CPI inflation?").broad);
assert.equal(ctx.chartRecommendation("what is the CBO debt to GDP forecast?"),undefined);
const beyond=makeModel(parse("inflation forecasts through 2099"),data,extra,()=>false);
assert.deepEqual(beyond.terms,years);
assert.ok(beyond.subtitle.includes(years.at(-1)));
const reviewed=JSON.parse(read("automation/tests/chart_genie_requests.json")).filter(c=>c.checkRecommendation);
const presets=new Set([...read("chart-genie.html").matchAll(/data-preset="([^"]+)"/g)].map(m=>m[1]));
assert.deepEqual(new Set(reviewed.map(c=>c.checkRecommendation.key)),presets);
for (const c of reviewed) assert.equal(ctx.chartRecommendation(ctx.requestWording(c.request))?.key,c.checkRecommendation.key,c.request);
// A broad follow-up should not recommend reopening the current interactive chart.
Object.assign(ctx,{briefingView:null,treasuryCurveQuery:null,scatterView:null,recessionQuery:null,
  $:id=>({hidden:id!=="job-flows"})});
for (const [question,key] of [["tell me about labor market flows","job-flows"],
    ["What do people expect for inflation?","expectations"],["how is the yield curve?","path"]]) {
  const plan=ctx.chartRecommendation(ctx.requestWording(question));
  assert.equal(plan.key,key);
  assert.ok(plan.broad);
  assert.equal(ctx.recommendationAlreadyOpen(key),key==="job-flows");
}
ctx.briefingView={command:{kind:"expectations"}};
assert.ok(ctx.recommendationAlreadyOpen("expectations"));
assert.ok(!ctx.recommendationAlreadyOpen("job-flows"));
ctx.briefingView=null;
ctx.treasuryCurveQuery={mode:"nominal"};
assert.ok(ctx.recommendationAlreadyOpen("path"));
assert.ok(!ctx.recommendationAlreadyOpen("job-flows"));
ctx.treasuryCurveQuery=null;
// A topic inside an explicit chart edit should not hijack it.
for (const verb of ["add","remove","hide","rename","overlay","subtract","label","set title to"]) {
  for (const {request} of reviewed) {
    const edit=verb+" "+request;
    assert.equal(ctx.chartRecommendation(ctx.requestWording(edit)),undefined,edit);
  }
}
for (const ordinary of ["inflation","GDP","unemployment rate","employment cost index","real GDP per capita",
  "Treasury debt outstanding","price of oil","price of chicken","chart mortgage rates","new home sales",
  "show me CPI since 2010","PCE inflation last year","US civilian noninstitutional population total"])
  assert.equal(ctx.chartRecommendation(ctx.requestWording(ordinary)),undefined,ordinary);
console.log(seen.size,"distinct requests verified",counts,"and",presets.size,"chart destinations.");
