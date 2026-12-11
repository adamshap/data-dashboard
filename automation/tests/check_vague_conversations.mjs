import assert from "node:assert/strict";
import {readFileSync, writeFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {pathToFileURL} from "node:url";

const parserUrl = process.env.CHART_GENIE_PARSER
  ? pathToFileURL(process.env.CHART_GENIE_PARSER) : new URL("../../assets/chart-command-parser.mjs", import.meta.url);
const {default:parser} = await import(parserUrl);
const app = readFileSync(new URL("../../app.js",import.meta.url),"utf8");
const grammar = runInNewContext(readFileSync(new URL("../../assets/chart-commands.js",import.meta.url),"utf8")+"\nChartCommands;");
const gridlines = runInNewContext(app.slice(app.indexOf("const gridlineObject="),app.indexOf("function setChartGridlines("))+"\nchartGridlineRequest;");

const topics = [
  {ids:["gscpi","bbscdi","shortage"], words:["supply pressure","supply pressures","supply chain stress","supply strain","supply-chain bottlenecks","shipping pressure","supply bottlenecks","suply pressure"]},
  {ids:["vacancy_unemployment","unrate","jtsqur"],words:["labor tightness","job market tightness","tight jobs market","labour tightness","labor market slack","job market slack","labor tighness","labor market tightness"]},
  {ids:["headline","core","trimmed"],words:["inflation pressure","price pressures","pricing pressure","inflation heat","inflationary pressure","price pressure","inflaton pressure","inflation pressures"]},
  {ids:["real_gdp","industrial_production","payems_change"],words:["growth gauges","macro activity","real activity","real economy gauges","economic growth indicators","economic momentum","real-side activity","econ growth gauges"]},
  {ids:["real_pce","real_retail","consumer_sentiment"],words:["consumer demand gauges","household demand metrics","consumer demand indicators","consumer spending gauges","household spending gauges","consumer demnd gauges","consumer demand trends","household demand readings"]},
  {ids:["housing_starts","housing_permits","mortgage_rate_30y"],words:["housing activity","housing gauges","housing momentum","building activity","housing market pulse","houisng activity","housing market activity","homebuilding activity"]},
  {ids:["eciwag","ces0500000003","hcompbs"],words:["wage pressure","pay pressure","wage heat","wage growth gauges","salary pressure","pay growth gauges","wage pressurs","wage pressures"]},
  {ids:["nfci","excess_bond_premium","treasury_10y_2y"],words:["financial conditions","financial tightness","credit conditions","credit tightness","financial conditions gauges","financial condition metrics","finanical conditions","fin conditions"]},
];
const starts = ["","show ","plot ","chart ","graph ","pull up ","show me ","can you show ","can i see ","lemme see ","could u plot ","shwo "];
const tails = ["","?","!"," pls"," please"];
const openers = topics.flatMap(topic=>topic.words.flatMap(word=>starts.flatMap(lead=>tails.map(tail=>
  ({family:"topic",text:lead+word+tail,ids:topic.ids})))));
const windows = [];
for (const years of [2,3,4,5,7,8,10,12,15]) {
  for (const form of ["last %y","just % yrs","past %y","%y only","last % years only","only the last % years","zoom to %y","% yrs","show % years","last %y instead"]) {
    windows.push({family:"window",text:form.replace("%",years),years});
  }
}
const format = (family,texts,extra={})=>texts.map(text=>({family,text,...extra}));
const edits = [
  ...windows,
  ...format("add",["add oil","oil too","and oil","throw in oil","put oil in","include oil","oil as well","add crude"],{id:"commodity_wti"}),
  ...format("add",["add claims","claims too","show claims too","add jobless claims","and claims","throw in claims","add initial claims"],{id:"icsa"}),
  ...format("style",["as bars","bars instead","make it bars","bar chart","use bars","as columns","columns please"],{type:"bar"}),
  ...format("style",["as a line","lines instead","back to lines","lines","line chart","use lines","make it lines"],{type:"line"}),
  ...format("grid",["no grid","grid off","hide gridlines","no grids","gridlines off","no grid lines","ditch the grid"],{hidden:true}),
  ...format("grid",["grid back","grid on","gridlines on","bring back the grid","show gridlines","restore the grid"],{hidden:false}),
];
const nextEdits = [...edits,
  ...format("scatter",["scatter","scatter this","as scatter","scatter both","make this a scatter","scatter it","scater this"]),
  ...format("clarify",["change it","fix it","make it better","do something else","adjust this","make it different","do it differently"]),
];
const variants = (rows)=>rows.flatMap(row=>["","now ","pls ","could you "].flatMap(lead=>
  ["","?"," please"].filter(tail=>!row.text.endsWith("please") || tail!==" please").map(tail=>({...row,text:lead+row.text+tail}))));
const firstEdits = variants(edits), lastEdits = variants(nextEdits);
const catalog = new Set();
for (const file of ["data","spending-data","labor-data","financial-data"]) {
  const source=JSON.parse(readFileSync(new URL("../../"+file+".json",import.meta.url),"utf8"));
  source.series.forEach(item=>catalog.add(item.id));
}
const cache=new Map();
function interpret(text) {
  if (!cache.has(text)) {
    const parts=parser.split(text);
    const command=gridlines(text) || (parts.length===1 && parser.parse(parts[0])) || null;
    cache.set(text,{command,intent:grammar.chartRequestIntent(command,text)});
  }
  return cache.get(text);
}
function apply(row,ids) {
  const {command,intent}=interpret(row.text);
  if (row.family==="topic") {
    if (command?.action==="briefingChart" && intent==="replace" &&
        command.broadTopics?.join()===row.ids.join() && row.ids.every(id=>catalog.has(id)))
      return {ids:command.broadTopics};
  } else if (row.family==="add") {
    if (["select","addChartSeries"].includes(command?.action) && intent==="add" && command.series==="["+row.id+"]" && catalog.has(row.id))
      return {ids:grammar.chartSelectionAfter(intent,ids,[row.id])};
  } else if (intent==="edit" && ids.length) {
    if (row.family==="window" && command?.action==="range" && !command.series &&
        Number(command.years || command.months/12)===row.years) return {ids};
    if (row.family==="style" && command?.action==="styleAll" && command.type===row.type) return {ids};
    if (row.family==="grid" && command?.action==="chartGridlines" && command.hidden===row.hidden) return {ids};
    if (row.family==="scatter" && command?.action==="scatterPlot" && !command.series && !command.other &&
        !command.pairRequired && ids.length>=3) return {ids,clarification:true};
    if (row.family==="clarify" && command?.action==="clarifyChartEdit") return {ids,clarification:true};
  }
  return {ids,miss:true,command};
}
const count=Number(process.argv[2] || 1_000_000), output=process.argv[3];
assert(Number.isSafeInteger(count) && count>0 && count<=openers.length*firstEdits.length*lastEdits.length);
const report={conversations:count,turns:3*count,complete:0,correct:0,clarifications:0,misses:0,blocked:0,failures:{}};
let seed=225719;
const choose = rows=>{
  seed ^= seed<<13; seed ^= seed>>>17; seed ^= seed<<5;
  return rows[(seed>>>0)%rows.length];
};
const seen=new Set();
while (seen.size<count) {
  const start=choose(openers), first=choose(firstEdits), last=choose(lastEdits);
  const history=[start.text,first.text,last.text];
  const key=history.join("\n");
  if (seen.has(key)) continue;
  seen.add(key);
  let ids=[], complete=true, opened=false;
  for (const [turn,row] of [start,first,last].entries()) {
    if (turn && !opened) {report.blocked++; continue;}
    const result=apply(row,ids);
    if (turn===0) opened=!result.miss;
    if (result.miss) {
      complete=false;
      report.misses++;
      const group=report.failures[row.family] ??= {count:0, examples:{}};
      group.count++;
      group.examples[row.text] ??= {history,command:result.command};
    } else if (result.clarification) report.clarifications++;
    else report.correct++;
    ids=result.ids;
  }
  if (complete) report.complete++;
}
report.distinctUtterances=cache.size;
assert.equal(report.correct+report.clarifications+report.misses+report.blocked,report.turns);
if (output) writeFileSync(output,JSON.stringify(report,null,2)+"\n");
const {failures,...counts}=report;
console.log(JSON.stringify({...counts, failures:Object.fromEntries(Object.entries(failures).map(([name,value])=>
  [name,{count:value.count,distinct:Object.keys(value.examples).length,samples:Object.keys(value.examples).slice(0,15)}]))},null,2));
if (report.misses) process.exitCode=1;
