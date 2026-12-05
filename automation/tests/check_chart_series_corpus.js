"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const grammar = require("../../assets/chart-commands.js");

const root=path.join(__dirname,"../..");
const source=fs.readFileSync(path.join(root,"app.js"),"utf8");
const section=(from,to)=>source.slice(source.indexOf(from),source.indexOf(to));
const datasets={inflation:"data.json",spending:"spending-data.json",labor:"labor-data.json"};
const openers=["Show me","Plot","Graph for me","Can I take a look at","I'd love to see","View",
  "I'd like to plot","Could I have a look at","Bring up the chart for","I want see","Track","Pull up the data for"];
const months=["January","February","March","April","May","June","July","August","September","October","November","December"];

function createView(tab,dir) {
  const data=JSON.parse(fs.readFileSync(path.join(dir,datasets[tab]),"utf8"));
  const ctx=vm.createContext({data,ChartCommands:grammar,isLaborView:()=>tab==="labor"});
  const sliceFunction=(name,next)=>section("function "+name+"(","function "+next+"(");
  vm.runInContext([
    section("let seriesGroups = [","const month = (s)"),
    source.match(/^function isLaborSeries\(s\).*$/m)[0],
    sliceFunction("laborSeriesName","displaySeriesName"),
    source.slice(source.indexOf("function displaySeriesName("),source.indexOf("\n}",source.indexOf("function displaySeriesName("))+2),
    sliceFunction("pickerSeriesName","pickerSourceTag"),
    sliceFunction("legendSeriesName","legendRateLabel"),
    section("const normalizeCommandName =","function analysisLabel("),
    section("const earningsPercentiles=","function demographicSuggestions("),
    tab==="inflation" ? "" : "seriesGroups=data.groups;",
    "commandCatalog();",
  ].join("\n"),ctx);
  const cache=new Map();
  function resolve(operand) {
    if (!cache.has(operand)) cache.set(operand,ctx.findCommandSeries(operand,data.series));
    return cache.get(operand);
  }
  function resolveRequest(phrase) {
    const parsed=grammar.parse(phrase);
    if (parsed?.action==="demographics") {
      const ids=(parsed.measures || [parsed]).flatMap(measure=>{
        const source=ctx.demographicSeries(measure).find(choices=>parsed.groups.every(group=>choices.has(group)));
        return source ? parsed.groups.map(group=>source.get(group)) : [];
      });
      const candidates=[...new Set(ids)].map(id=>data.series.find(item=>item.id===id));
      return candidates.length===1 ? {series:candidates[0]} : {candidates};
    }
    return resolve(parsed?.series || phrase.replace(/[?!.]+$/,""));
  }
  return {entries:ctx.commandCatalog(),resolve,resolveRequest};
}
function* mutations(alias) {
  for (const match of alias.matchAll(/[a-z]{4,}/gi)) {
    for (let i=match.index+1;i<match.index+match[0].length;i++) {
      const [left,right]=[alias.slice(0,i),alias.slice(i+1)];
      yield [left+right,"deletion"];
      yield [left+(alias[i]==="x" ? "q" : "x")+right,"substitution"];
      yield [left+alias[i]+alias[i]+right,"insertion"];
      if (/^[a-z]/i.test(right) && right[0]!==alias[i]) yield [left+right[0]+alias[i]+right.slice(1),"transposition"];
    }
  }
}
function matches(result,id) {
  return result.series?.id===id || result.candidates?.some(item=>item.id===id);
}
function buildCases(view) {
  const cases=[],missing=[];
  for (const {item,aliases} of view.entries) {
    const byType=new Map();
    const seen=new Set();
    for (const alias of aliases) {
      if (!matches(view.resolve(alias),item.id)) continue;
      for (const [typo,type] of mutations(alias)) {
        const key=typo.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        if ((byType.get(type)?.length || 0)>=3) continue;
        const parsed=grammar.parse("Show me "+typo);
        if (parsed?.action!=="range" || !matches(view.resolve(parsed.series),item.id)) continue;
        if (!byType.has(type)) byType.set(type,[]);
        byType.get(type).push({id:item.id,typo,type});
      }
      if (byType.size===4 && [...byType.values()].every(values=>values.length>=3)) break;
    }
    if (byType.size!==4) missing.push([item.id,item.name,[...byType.keys()]]);
    cases.push(...[...byType.values()].flat());
  }
  assert.equal(missing.length,0,JSON.stringify(missing));
  return cases;
}

const dir=process.argv[3] ? path.resolve(process.argv[3]) : root;
const views=Object.fromEntries(Object.keys(datasets).map(tab=>[tab,createView(tab,dir)]));
for (const [tab,query,expect] of [
  ["inflation","inflation","headline"],["inflation","inflaion","headline"],["labor","employment","payems_change"],
  ["inflation","prices","headline"],["inflation","price growth","headline"],["inflation","core prices","core"],
  ["inflation","CPI prices","cpi"],["inflation","core CPI prices","core_cpi"],["inflation","price breadth",12],
  ["inflation","price expectations",18],
  ["inflation","service prices","services"],["inflation","services price growth","services"],
  ["inflation","serivce prices","services"],["inflation","prices of services","services"],
  ["inflation","core service prices","core_services"],["inflation","goods prices","goods"],
  ["inflation","housing services prices","housing"],["inflation","CPI food prices","cpi_food"],
  ["inflation","non-housing services","pce_nonhousing_services"],["inflation","super core","pce_nonhousing_services"],
  ["inflation","suprecore","pce_nonhousing_services"],["inflation","nonhousing servcies","pce_nonhousing_services"],
  ["labor","emploment","payems_change"],["inflation","breadth",12],["inflation","braedth",12],
  ["inflation","PCE breadth",6],["inflation","CPI equal weighted breadth",3],
  ["inflation","inflation expectations",18],["inflation","treasury breakeven",4],
  ["spending","capacity utilization",4],["spending","total capacity utilization","capacity_utilization"],
  ["spending","industrial production by market",5],["labor","employment cost index",10],
  ["labor","employment cost indx",10],["labor","ADP",2],["labor","total private average hourly earnings","ces0500000003"],
]) {
  const result=views[tab].resolve(query);
  if (typeof expect==="string") assert.equal(result.series?.id,expect,tab+" Â· "+query);
  else if (expect===2) assert.ok(result.candidates?.length>=expect,tab+" Â· "+query);
  else assert.equal(result.candidates?.length,expect,tab+" Â· "+query);
}
for (const [tab,request,expected] of [
  ["labor","Show me unemployment rates by age",["lns14000060","lns14000012"]],
  ["labor","Show me unemploymnet rate by age groups",["lns14000060","lns14000012"]],
  ["labor","Show the age breakdown of jobless rates",["lns14000060","lns14000012"]],
  ["labor","What is the breakdown of unemployment by age?",["lns14000060","lns14000012"]],
  ["labor","Show unemployment rates for ages 25 to 54","lns14000060"],
  ["labor","Show unemployment rate 16-19","lns14000012"],
  ["labor","Show teen unemployment","lns14000012"],
  ["labor","Show unemployment broken down by race and ethnicity",["lns14000003","lns14000006","lns14000009"]],
  ["labor","Show labor force participation across men and women",["lns11300001","lns11300002"]],
  ["labor","Show jobless claims initial weekly","icsa"],
  ["labor","Plot AHE manufacturing","ces3000000003"],
  ["labor","Show weather adjusted payrolls","sf_fed_weather_payrolls"],
  ["inflation","Show CPI-U","cpi"],
  ["inflation","Plot the GDP deflator","gdp_prices"],
  ["inflation","Show OER","cpi_oer"],
  ["inflation","Show producer prices","ppi"],
  ["inflation","Show treasury breakevens by maturities",["exp_market_1","exp_market_5","exp_market_10","exp_market_5_5"]],
  ["spending","Show real DPI","real_disposable_income"],
  ["spending","Plot auto production","vehicle_assemblies"],
  ["spending","Show the exports breakdown by type",["real_exports_goods","real_exports_services"]],
  ["spending","Plot industrial output grouped by sector",["manufacturing_production","ip_durable","ip_nondurable","ip_mining","ip_utilities","ip_motor_vehicles"]],
]) {
  const result=views[tab].resolveRequest(request);
  if (typeof expected==="string") assert.equal(result.series?.id,expected,request);
  else assert.deepEqual((result.candidates || []).map(item=>item.id).sort().join(),expected.sort().join(),request);
}
for (const [tab,view] of Object.entries(views)) {
  for (const {item,aliases} of view.entries) {
    const plain=aliases.filter(alias=>alias!==item.id && alias!==item.code && /[a-z]{2}/i.test(alias))
      .sort((a,b)=>a.length-b.length);
    assert.ok(plain.some(alias=>matches(view.resolveRequest("Show "+alias),item.id)),tab+" · "+item.name);
  }
  console.log(tab+": "+view.entries.length+" series verified with a readable request");
}
const cases=Object.fromEntries(Object.entries(views).map(([tab,view])=>{
  const cases=buildCases(view);
  console.log(tab+": "+view.entries.length+" catalog series, "+cases.length+" verified single-letter typo cases");
  return [tab,cases];
}));
const limit=Number(process.argv[2] || 50_000);
assert.ok(Number.isSafeInteger(limit) && limit>0);
const seen=new Set();
const coverage={};
let count=0;
outer: for (let offset=1;offset<=10;offset++) {
  for (let year=1990;year+offset<=2025;year++) for (const month of months) {
    const start=month+" "+year,end=month+" "+(year+offset);
    for (const [tab,requests] of Object.entries(cases)) for (const {id,typo,type} of requests)
      for (const opener of openers) {
        const text=opener+" "+typo+" between "+start+" and "+end;
        const identity=text.toLowerCase();
        if (seen.has(identity)) continue;
        const parsed=grammar.parse(text);
        assert.ok(parsed?.action==="range" && parsed.period?.[0]===start && parsed.period?.[1]===end,
          tab+" Â· "+text+" Â· "+JSON.stringify(parsed));
        assert.ok(matches(views[tab].resolve(parsed.series),id),tab+" Â· "+text+" Â· "+id);
        seen.add(identity);
        coverage[type]=(coverage[type] || 0)+1;
        if (++count%500_000===0) console.log(count.toLocaleString("en-US")+" requests verified");
        if (count===limit) break outer;
      }
  }
}
assert.equal(seen.size,limit);
console.log(count.toLocaleString("en-US")+" distinct typo and alternative-wording requests verified.",coverage);
