import assert from "node:assert/strict";
import parser from "../../assets/chart-command-parser.mjs";

const ai = "ai_sensitive_imports", balance = "bopgstb",
  gold = "trade_balance_ex_gold", goldOil = "trade_balance_ex_gold_oil";

const lead = [
  "", "show ", "show me ", "plot ", "chart ", "graph ", "display ", "pull up ", "give me ",
  "can you show ", "could you chart ", "could we see ", "please plot ", "pls show ", "plz plot ",
  "I want to see ", "I'd like to see ", "let me see ", "shwo ", "track ",
  "make a chart showing ", "can I see a chart of ", "show the history of ", "plot the trend in ",
];
const add = ["add ", "include ", "overlay ", "can you add ", "could you include ", "pls add ", "please overlay "];
const ranges = ["", " over the last 5 years", " over the past three years", " over the last 12 months",
  " since 2015", " since 2019", " since March 2020", " from 2021-01 to 2025-12",
  " from 2016 through 2019", " since 2022", " between 2017 and 2023", " from 2018 to 2024",
  " over the last 2 years", " last 10 years", " over the past ten years", " since 2023",
  " from 2020 to 2025", " since 2016", " since 2021", " over the last six months",
];
const punctuation = ["", "?", " please"];
const metrics = [
  ["nominal GDP", "nominal_gdp"], ["unemployment rate", "unrate"], ["consumer credit", "totalsl"],
  ["headline CPI", "cpi"], ["housing starts", "housing_starts"], ["real GDP", "real_gdp"],
];
const comparisons = [
  (left,right)=>left+" vs "+right, (left,right)=>"plot "+left+" against "+right,
  (left,right)=>"compare "+left+" with "+right, (left,right)=>"show "+right+" versus "+left,
  (left,right)=>"compare "+right+" to "+left,
];
const imports = [
  "AI-sensitive imports", "AI sensitive imports", "AI-related imports", "AI related imports",
  "AI-linked imports", "AI driven imports", "AI exposed imports", "artificial intelligence imports",
  "artificial intelligence related imports", "imports exposed to data centers", "imports exposed to data centres",
  "imports in categories exposed to data centers", "imports in categories exposed to data centers and other AI-related investment",
  "data center imports", "data-center imports", "data centre imports", "data centers imports",
  "AI data center imports", "imports for AI data centers", "imports for data centre infrastructure",
  "imports supporting data center investment", "imports tied to data center buildout",
  "imports tied to AI investment", "imports associated with data center investment",
  "imports related to AI infrastructure", "imports linked to AI build-out", "imports sensitive to AI",
  "imports exposed to artificial intelligence", "US AI-sensitive imports", "U.S. data center imports",
  "monthly AI sensitive imports", "AI-sensitive improts", "impots for data centers", "imports exposed to dta centers",
  "imports in categories related to AI", "data center equipment imports", "data center linked imports",
];
const headline = [
  "trade balance", "U.S. trade balance", "US trade balance", "monthly U.S. trade balance", "US monthly trade balance",
  "United States trade balance", "American trade balance", "US trade deficit", "trade deficit", "U.S. trade deficit",
  "trade gap", "the trade balance", "US trade gap", "monthly trade deficit", "international trade balance",
  "external trade balance", "balance of trade", "goods and services trade balance", "net exports of goods and services",
  "monthly trade balance", "headline trade balance", "official trade balance", "total trade balance",
  "BOPGSTB", "trad balance", "trade ballance", "trade defecit", "trade balnce",
];
const goldOnly = ["excluding gold", "without gold", "ex gold", "less gold", "minus gold", "net of gold",
  "excluding nonmonetary gold", "excluding gold trade", "stripping out gold flows",
  "adjusted for gold", "leaving out gold"];
const both = ["excluding gold and oil", "without gold and excess oil exports", "adjusted for gold and petroleum exports",
  "excluding gold and the increase in oil exports since Feb 2026",
  "excluding gold and the rise in petroleum exports since February 2026",
  "minus gold and incremental oil exports after 2026-02", "net of gold and extra oil exports",
  "excluding nonmonetary gold and excess petroleum exports"];

let seed=20261208;
function shuffled(rows) {
  const copy=[...rows];
  for (let index=copy.length-1;index>0;index--) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const partner=seed%(index+1);
    [copy[index],copy[partner]]=[copy[partner],copy[index]];
  }
  return copy;
}
function casesFor(names, action, series, other, openers=lead, suffixes=ranges) {
  return names.flatMap(name=>openers.flatMap(opener=>suffixes.flatMap(suffix=>punctuation.map(end=>
    ({query:opener+name+suffix+end,action,series,other,timed:ranges.includes(suffix) && Boolean(suffix)})))));
}
function compareWith(names, series) {
  return names.flatMap(name=>metrics.flatMap(([label,id])=>comparisons.flatMap(phrase=>ranges.slice(0,9).map(range=>
    ({query:phrase(name,label)+range,action:"compare",series,other:id,timed:Boolean(range),swap:true})))));
}
function batch(groups) {
  const used=new Set();
  return groups.flatMap(([count,possible])=>{
    const batch=[];
    for (const entry of shuffled(possible)) {
      const key=entry.query.toLowerCase();
      if (used.has(key)) continue;
      used.add(key);
      batch.push(entry);
      if (batch.length===count) break;
    }
    assert.equal(batch.length,count);
    return batch;
  });
}
const aiCases=batch([
  [7200,casesFor(imports,"range",ai)],
  [1300,casesFor(imports,"select",ai,undefined,add,[""," to this chart"," too"," on the same chart"])],
  [1500,compareWith(imports,ai)],
]);
const balanceCases=batch([
  [4800,casesFor(headline,"range",balance)],
  [2100,casesFor(headline.slice(0,16).flatMap(name=>goldOnly.map(tail=>name+" "+tail)),"compare",balance,gold)],
  [2100,casesFor(headline.slice(0,16).flatMap(name=>both.map(tail=>name+" "+tail)),"compare",balance,goldOil)],
  [1000,casesFor(headline.slice(0,16).flatMap(name=>[...goldOnly,...both].map(tail=>name+" "+tail))
    .filter(name=>!/\band\b/.test(name)),"select",gold,undefined,add,[""," too"," to this chart"])],
]);
for (const [label,cases] of [["AI-sensitive imports",aiCases],["trade balance",balanceCases]]) {
  assert.equal(cases.length,10000);
  let errors=0;
  for (const {query,action,series,other,timed,swap} of cases) {
    const operands=other ? ["["+series+"]","["+other+"]"] : ["["+series+"]"];
    const result=parser.parse(query);
    const correct=result?.action===action && (swap
      ? operands.includes(result.series) && operands.includes(result.other) && result.series!==result.other
      : result.series===operands[0] && result.other===operands[1]);
    const dateOk=!timed || Boolean(result?.period || result?.months || result?.years || result?.fullHistory);
    if (!correct || !dateOk) {
      errors++;
      if (errors<=18) console.error(JSON.stringify({query,action,operands,timed,result}));
    }
  }
  console.log(label+": "+(cases.length-errors)+"/"+cases.length+" correct");
  if (errors) process.exitCode=1;
}
assert.equal(parser.parse("show the trade balance").tradeGoldPrompt,true);
assert.equal(parser.parse("show only the headline trade balance").tradeGoldPrompt,undefined);
assert.equal(parser.parse("show the AI-sensitive imports").tradeGoldPrompt,undefined);
