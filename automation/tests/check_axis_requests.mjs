import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {pathToFileURL,fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const parser=(await import(pathToFileURL(process.env.CHART_GENIE_PARSER || path.join(root,"assets/chart-command-parser.mjs")))).default;
const helper=vm.runInNewContext(fs.readFileSync(path.join(root,"assets/chart-commands.js"),"utf8")+"\nChartCommands;");
const app=fs.readFileSync(path.join(root,"app.js"),"utf8");
const fonts=vm.runInNewContext(app.slice(app.indexOf("const axisTitleName="),app.indexOf("function setAxisTitleFont("))+"\nchartAxisFontRequest;");
const scatter=require(path.join(root,"assets/scatter-edits.js"));
const cases=require("./axis_request_cases.js")();
const results=[],counts={},failures={};
function seriesKey(value){return String(value||"").toLowerCase().replace(/[\[\]]/g,"").replaceAll("_"," ").replace(/\s+/g," ").trim();}
const aliases={"core":"core pce","unrate":"unemployment rate","effective fed funds":"fed funds","commodity wti":"wti"};
for(const c of cases){
  let actual;
  actual=parser.axisRequest?.(c.text,{scatter:c.context==="scatter"});
  if(!actual && c.context==="scatter")actual=scatter.parse(c.text);
  else if(!actual && c.expected.action==="chartText"){
    const label=helper.chartLabelRequest(c.text);actual=label&&{action:"chartText",...label};
  } else if(!actual && ["axisTitleFont","axisTickFont"].includes(c.expected.action))actual=fonts(c.text)||parser.parse(c.text);
  else if(!actual)actual=parser.parse(c.text);
  const mismatches=Object.entries(c.expected).filter(([key,value])=>{
    if(key==="series"){
      const got=seriesKey(actual?.[key]);return (aliases[got]||got)!==seriesKey(value);
    }
    return actual?.[key]!==value;
  }).map(([key])=>key);
  const outcome=mismatches.length?"miss":c.expected.action==="axisClarification"?"clarification":"correct";
  counts[c.family]||={correct:0,clarification:0,miss:0};counts[c.family][outcome]++;
  const row={...c,outcome,actual,mismatches};results.push(row);
  if(outcome==="miss"){
    const key=c.family+" / "+(actual?.action||"unrecognized");
    failures[key]||={count:0,examples:[]};failures[key].count++;
    if(failures[key].examples.length<3)failures[key].examples.push(row);
  }
}
const total=results.reduce((s,r)=>(s[r.outcome]++,s),{correct:0,clarification:0,miss:0});
console.log(JSON.stringify({requests:results.length,total,counts,failures},null,2));
if(process.env.AXIS_RESULTS)fs.writeFileSync(process.env.AXIS_RESULTS,results.map(r=>JSON.stringify(r)).join("\n")+"\n");
if(process.env.AXIS_CASES)fs.writeFileSync(process.env.AXIS_CASES,cases.map(r=>JSON.stringify(r)).join("\n")+"\n");
process.exitCode=total.miss?1:0;
