"use strict";

const assert=require("node:assert/strict");
const grammar=require("../../assets/chart-commands.js");

const openers=["Please can you","Please will you","Kindly could you","Kindly would you","Can you kindly please","Would you kindly please"];
const months=["January","February","March","April","May","June","July","August","September","October","November","December"];
const names=[
  "Headline PCE","Core PCE","Headline CPI","Core CPI","Dallas Fed trimmed mean","Median CPI","PPI",
  "PCE goods","Core goods PCE","PCE services","Core services PCE","Shelter CPI",
  "Real GDP","Real consumer spending","Real GDP per capita","Real PCE goods","Real PCE services",
  "Industrial production","Housing starts","Housing permits","Real personal income","Real retail sales",
  "Unemployment rate","V/U ratio","Labor force participation rate","Employment-population ratio",
  "Hiring rate","Quits rate","Job openings rate","Average hourly earnings","Nonfarm business unit labor costs",
];
const types=[["lines","line"],["bars","bar"],["columns","bar"],["line charts","line"],["bar graphs","bar"]];
const typesForAdding=types.slice(0,3);
const requestVerbs=["show","plot","display","draw","chart","graph","view","visualize","pull up","bring up"];
const appendVerbs=["add","include","insert","overlay","layer","superimpose","append","put in"];
const rateEdits=[["1m annualized","annualized"],["m/m","monthly"],["monthly","monthly"],["y/y","year"],
  ["year-over-year","year"],["3m annualized","three"],["six-month annualized","six"]];
const stable="__existing_comparison__";

function* windows() {
  for (const size of [12,24,36,6,18,3,9,48]) {
    for (let index=0;index<45*12-size;index++) {
      yield [index,index+size].map(value=>months[value%12]+" "+(1980+Math.floor(value/12)));
    }
  }
}
function* requests(family,period) {
  const dates=" from "+period[0]+" to "+period[1];
  for (const opener of openers) {
    if (family==="edit") {
      for (const verb of ["make","set","switch","change","convert","turn","replot","format","adjust","reformat"])
        for (const scope of ["both series","them both","the two charts","both plotted series","both of them"]) {
          for (const [format,type] of types)
            yield [opener+" "+verb+" "+scope+" as "+format+dates,
              {action:"styleAll",type,count:2,period},[],[stable,"Core PCE"],[stable,"Core PCE"]];
          for (const [label,rate] of rateEdits)
            yield [opener+" "+verb+" "+scope+" to "+label+dates,
              {action:"rateAll",rate,count:2,period},[],[stable,"Core PCE"],[stable,"Core PCE"]];
        }
      continue;
    }
    for (const [i,name] of names.entries()) {
      const other=names[(i+3)%names.length];
      const current=[stable,name];
      if (family==="replace") {
        for (const verb of requestVerbs) for (const [format,type] of types.slice(0,3))
          yield [opener+" "+verb+" "+other+" as "+format+dates,
            {action:"style",series:other,type},[other],current,[other]];
        for (const verb of requestVerbs) for (const link of ["alongside","against","with","versus"])
          yield [opener+" "+verb+" "+name+" "+link+" "+other+dates,
            {action:"compare",series:name,other,period},[name,other],current,[name,other]];
      } else if (family==="add") {
        for (const verb of appendVerbs.slice(0,6)) for (const [format,type] of typesForAdding)
          yield [opener+" "+verb+" "+other+" as "+format+dates,
            {action:"addChartSeries",series:other,type,period},[other],current,[...current,other]];
        for (const verb of ["add","include","insert","overlay","layer","superimpose"])
          for (const relation of ["relative to","minus","less"])
            yield [opener+" "+verb+" "+other+" "+relation+" its historical average"+dates,
              {action:"overlay",series:other,kind:"relative",addToChart:true,period},[other],current,[...current,other]];
      } else {
        for (const [intro,label,kind] of [
          ["filter","the HP filter","hpTrend"],["filter","a moving average","rolling"],["filter","a moving median","rollingMedian"],
          ["detrend","the HP filter","hpCycle"],["detrend","a linear trend","detrend"],["detrend","a quadratic trend","detrend"],
        ]) for (const link of ["using","with"]) {
          yield [opener+" "+intro+" "+name+" "+link+" "+label+dates,
            {action:"overlay",series:name,kind,period},[name],current,[stable]];
          yield [opener+" "+intro+" "+other+" "+link+" "+label+dates,
            {action:"overlay",series:other,kind,period},[other],current,[]];
        }
        for (const verb of ["show","plot","calculate","compute"]) for (const relation of ["minus","relative to","less"])
          yield [opener+" "+verb+" "+name+" "+relation+" "+other+dates,
            {action:"namedGap",series:name,other,period},[name,other],[name,other],[]];
        for (const verb of requestVerbs) for (const relation of ["relative to","minus","less"])
          yield [opener+" "+verb+" "+name+" "+relation+" its average"+dates,
            {action:"overlay",series:name,kind:"relative",period},[name],current,[stable]];
      }
    }
  }
}
function validate(family,count) {
  const seen=new Set();
  for (const period of windows()) for (const [text,expected,requested,current,next] of requests(family,period)) {
    const key=text.toLowerCase();
    if (seen.has(key)) continue;
    const parsed=grammar.parse(text);
    assert.ok(parsed,text);
    for (const [key,value] of Object.entries(expected)) assert.deepEqual(parsed[key],value,text+" · "+key);
    const intent=grammar.chartRequestIntent(parsed,text);
    assert.equal(intent,family,text);
    assert.deepEqual(grammar.chartSelectionAfter(intent,current,requested),next,text);
    seen.add(key);
    if (seen.size%100_000===0) console.log(family+": "+seen.size.toLocaleString("en-US")+" passed");
    if (seen.size===count) {
      console.log(family+": "+count.toLocaleString("en-US")+" distinct requests verified");
      return;
    }
  }
  assert.equal(seen.size,count,family);
}
const count=process.argv[2]==="--full" ? 500_000 : Number(process.argv[2] || 1000);
const families=["replace","add","transform","edit"];
assert.ok(Number.isSafeInteger(count) && count>0);
if (process.argv[3]) {
  assert.ok(families.includes(process.argv[3]));
  validate(process.argv[3],count);
} else for (const family of families) validate(family,count);
