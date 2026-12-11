import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const college = "bachelor's degree or higher";
const groups = [
  [`women with ${college}`, ["college educated women", "college-educated women", "women with a college degree", "women with bachelor's degrees", "colledge-educated women", "female college grads"]],
  [`men with ${college}`, ["college educated men", "college-educated men", "men with a college degree", "male college graduates", "college educated males"]],
  ["women with bachelor's degree only", ["women with a bachelor's degree only", "bachelors only women"]],
  ["men with advanced degree", ["men with graduate degrees", "advanced degree men", "men with an advanced degree"]],
  ["women with some college or associate degree", ["women with some college", "some college women"]],
  ["men with high school no college", ["men with high school no college", "high school diploma men"]],
  ["women with less than high school", ["women with less than high school", "women with no high school diploma"]],
  ["women with associate degree", ["women with an associate degree", "associate degree women"]],
  ["black women", ["Black women", "African American women", "Black females"]],
  ["black men", ["Black men", "African American men", "Black males"]],
  ["asian women", ["Asian women", "Asian female workers", "Asian females"]],
  ["asian men", ["Asian men", "Asian male workers"]],
  ["hispanic women", ["Hispanic women", "Latino women"]],
  ["white men", ["White men", "White male workers"]],
  ["prime age women", ["prime-age women", "women aged 25-54", "women 25-54"]],
  ["ages 55-64 men", ["men aged 55-64", "men age 55-64"]],
  ["prime age", ["prime-age", "prime age workers", "ages 25-54"]],
  ["ages 16-24", ["young adults", "youth", "ages 16-24"]],
  ["age 55+", ["older workers", "age 55+", "older adults"]],
  ["women", ["women", "female workers", "females"]],
  ["men", ["men", "male workers", "males"]],
  ["mothers", ["moms", "mothers", "women with children under 18"]],
  ["fathers", ["dads", "fathers", "men with children under 18"]],
  [college, ["college grads", "college educated", "people with a college degree", "bachelor's degree or higher"]],
  ["less than high school", ["no high school diploma", "high school dropouts", "less than high school"]],
  ["high school no college", ["high school no college", "high school only", "high school diploma"]],
  ["some college or associate degree", ["some college", "some college or an associate degree"]],
  ["associate degree", ["associate degree holders", "people with an associate degree", "associate degree"]],
  ["advanced degree", ["advanced degrees", "graduate degree holders"]],
  ["black", ["Black workers", "African American"]],
  ["white", ["White workers", "White Americans"]],
  ["hispanic", ["Hispanic", "Latino workers"]],
  ["asian", ["Asian", "Asian Americans"]],
  ["foreign born", ["foreign-born workers", "immigrants"]],
  ["native born", ["native born", "native-born workers"]],
  ["disability", ["people with disabilities", "disabled workers"]],
  ["no disability", ["people without disabilities", "nondisabled people"]],
  ["veterans", ["veterans", "military veterans"]],
  ["nonveterans", ["nonveterans", "non-veterans"]],
];
const measures = [
  ["participation", ["labor force participation rate", "labour force participation", "LFPR", "LFP", "participaton rate"], null],
  ["unemployment", ["unemployment rate", "jobless rate", "UR", "unemploymnt rate"], null],
  ["unemployment", ["unemployment count", "unemployment level"], "countOnly"],
  ["employment", ["employment count", "employment level"], "countOnly"],
  ["employment", ["employment-population ratio", "employment rate", "EPOP"], "ratioOnly"],
  ["weekly earnings", ["weekly earnings", "usual weekly pay"], null],
  ["wages", ["wage growth", "earnings growth", "wage groth"], "growth"],
];
const starts = ["", "show ", "show me ", "plot ", "graph ", "chart ", "could you show ", "pls plot ", "what's the ", "shwo ", "let me see "];
const joins = [" vs ", " versus ", " against ", " alongside ", " compared with ", " and "];
const connectors = [" for ", " of ", " among ", " in ", " across "];
const endings = ["", "?", "!", " please"];

function cases(count) {
  let seed = 0x5a17b1;
  const next = n => {
    seed = (Math.imul(seed, 1664525)+1013904223)>>>0;
    return (seed>>>1)%n;
  };
  const choose = values => values[next(values.length)];
  const records = new Map();
  const exact = "show labor force participation rate of college-educated women";
  records.set(exact,{text:exact,expected:[groups[0][0]],measure:"participation",type:"exact"});
  while (records.size<count) {
    const [left,leftNames] = choose(groups);
    const [right,rightNames] = choose(groups);
    const [measure,labels,flag] = choose(measures);
    const m=choose(labels), a=choose(leftNames), b=choose(rightNames);
    const family=next(20);
    const comparison=family>=12 && family<=17;
    if (comparison && (left===right ||
      ((left==="women" || left==="men") && /^(?:women|men) with /.test(right)) ||
      ((right==="women" || right==="men") && /^(?:women|men) with /.test(left)))) continue;
    const join=choose(joins), op=choose(connectors), lead=choose(starts);
    const reverse=family%4===0 && !lead.startsWith("what");
    const add=family>=18;
    const people=comparison ? a+join+b : a;
    const shape=add ? "add "+m+op+people : reverse ? lead+people+" "+m : lead+m+op+people;
    const year=1996+next(28), month=String(1+next(12)).padStart(2,"0");
    const range=next(6);
    const period=range===0 ? undefined : range<=4 ? [String(year),null] : [year+"-"+month,"2026-11"];
    const window=!period ? "" : range<=4 ? " since "+period[0] : " from "+period.join(" to ");
    const text=shape+window+choose(endings);
    if (records.has(text)) continue;
    records.set(text,{text,expected:comparison ? [left,right] : [left],measure,flag,period,add,
      type:add ? "add" : comparison ? "comparison" : reverse ? "group first" : "measure first"});
  }
  return [...records.values()];
}

async function run(records) {
  const path=process.env.CHART_GENIE_PARSER;
  const {default:parser}=await import(path ? pathToFileURL(path) : new URL("../../assets/chart-command-parser.mjs",import.meta.url));
  const standard=new Map();
  for (const file of ["education-data.json","demographics-data.json"]) {
    const catalog=JSON.parse(readFileSync(new URL("../../"+file,import.meta.url),"utf8"));
    for (const row of catalog.series) {
      standard.set(row.id,[row.demographic_group || row.education_group,row.demographic_measure || row.education_measure]);
    }
  }
  for (const [suffix,group] of [["00002","women"],["00001","men"],["00060","prime age"],["24887","ages 16-24"],["24230","age 55+"]]) {
    for (const [prefix,measure] of [["lns113","participation"],["lns140","unemployment"],["lns120","employment"],["lns123","employment_ratio"]])
      standard.set(prefix+suffix,[group,measure]);
  }
  const totals={}, samples=[];
  for (const test of records) {
    const result=parser.parse(test.text);
    const stats=totals[test.type] ??= {requests:0,failures:0};
    stats.requests++;
    const target=test.measure==="employment" && test.flag==="ratioOnly" ? "employment_ratio" :
      test.measure==="unemployment" && test.flag==="countOnly" ? "unemployment_count" : test.measure;
    const direct=standard.get(result?.series?.match(/^\[([\w_]+)\]$/)?.[1]);
    const exact=result?.action==="demographics" && result.measure===test.measure &&
      result.groups?.join("|")===test.expected.join("|") &&
      (!test.flag || result[test.flag]===true) && Boolean(result.addToChart)===Boolean(test.add);
    const correctPublishedSeries=result?.action===(test.add ? "select" : "range") &&
      test.expected.length===1 && direct?.[0]===test.expected[0] && direct?.[1]===target;
    const ok=(exact || correctPublishedSeries) && result.period?.join()===test.period?.join();
    if (!ok) {
      stats.failures++;
      if (samples.length<35) samples.push({...test,actual:result});
    }
  }
  return {totals,samples};
}

if (!isMainThread) parentPort.postMessage(await run(workerData));
else {
  const count=Number(process.argv[2] || 500_000);
  const jobs=Number(process.env.CHART_GENIE_JOBS || 4);
  assert.ok(Number.isSafeInteger(count) && count>0 && count<=1_000_000);
  assert.ok(Number.isSafeInteger(jobs) && jobs>0 && jobs<=16);
  const records=cases(count);
  const rows=await Promise.all(Array.from({length:jobs},(_,i)=>new Promise((resolve,reject)=>{
    const shard=records.slice(Math.floor(i*count/jobs),Math.floor((i+1)*count/jobs));
    const worker=new Worker(new URL(import.meta.url),{workerData:shard});
    worker.once("message",resolve);
    worker.once("error",reject);
    worker.once("exit",code=>{if (code) reject(Error("Worker exit "+code));});
  })));
  const totals={};
  for (const row of rows) for (const [type,stats] of Object.entries(row.totals)) {
    const group=totals[type] ??= {requests:0,failures:0};
    group.requests+=stats.requests;
    group.failures+=stats.failures;
  }
  const failures=Object.values(totals).reduce((sum,row)=>sum+row.failures,0);
  const report={uniqueRequests: records.length, failures, totals, samples:rows.flatMap(row=>row.samples).slice(0,80)};
  if (process.argv[3]) writeFileSync(process.argv[3],JSON.stringify(report,null,2)+"\n");
  console.log(JSON.stringify({...report,samples:report.samples.slice(0,12)},null,2));
  if (failures) process.exitCode=1;
}
