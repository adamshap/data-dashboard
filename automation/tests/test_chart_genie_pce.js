
"use strict";

const assert = require("node:assert/strict");
const {parse, pceExclusionRates} = require("../../assets/chart-commands.js");

const periods=[];
for (let year=1990;year<=2026;year++) for (let month=1;month<=12;month++)
  if (year!==2026 || month<=10) periods.push(year+"-"+String(month).padStart(2,"0"));
const windows=[];
for (let i=0;i<periods.length-12;i++) for (let j=i+12;j<periods.length;j++)
  windows.push([periods[i],periods[j]]);

const categories=["Health care","Finance","Financial services and insurance","Housing","Housing and utilities",
  "Tenant rent","Rent","Shelter","Gasoline","Gasoline and other motor fuel","Food","Groceries","Energy",
  "Electricity","Medical care","Dental services","Pharmaceutical products","Air transportation","Recreation services",
  "Food services","Health care and housing","Finance and insurance","Electricity and gas","Food and energy",
  "New motor vehicles","Motor vehicle maintenance and repair","Clothing and footwear","Furnishings and durable household equipment",
  "Motor vehicle insurance","Personal care","Education","Transportation services","Alcoholic beverages",
  "Tobacco","Games, toys, and hobbies","Other services"];
const statements=[];
for (const basis of ["headline","core"])
  for (const [prefix,addToChart] of [["Show me ",false],["Plot ",false],["Calculate ",false],["Graph ",false],["Add ",true],["Include ",true]])
    for (const [connector,exclusion] of [["less",""],["minus",""],["excluding",""],["without",""],
      ["ex",""],["leaving out",""],["except",""],["except for",""]])
      for (const category of categories)
        statements.push({base:prefix+(basis==="core" ? "core PCE" : "PCE")+ " "+connector+" "+category+exclusion,
          basis,category,addToChart});

const limit = Number(process.argv[2] || 3_000_000);
assert.ok(limit >= statements.length && limit <= statements.length * windows.length);
for (const [index,{base,basis,category,addToChart}] of statements.entries()) {
  const count=Math.floor(limit/statements.length)+(index<limit%statements.length ? 1 : 0);
  for (let i=0;i<count;i++) {
    const period=windows[Math.floor(i*windows.length/count)];
    const result=parse(base+" from "+period.join(" to "));
    if (result?.action!=="pceBasket" || result.basis!==basis || result.exclude.toLowerCase()!==category.toLowerCase() ||
        result.addToChart!==addToChart || result.period?.[0]!==period[0] || result.period?.[1]!==period[1])
      assert.fail(JSON.stringify({base,period,result,basis,category,addToChart}));
  }
}
console.log(limit.toLocaleString()+" distinct PCE-exclusion requests passed.");

const horizonStatements=[];
for (const lead of ["Show me ","Plot ","Chart ","Graph ","Calculate ","Compute ","Give me ","What is "])
  for (const connector of [" minus "," less "," versus "," vs "," relative to "," against "," over "])
    for (const [source,family] of [["",""],["Treasury ","market"],["Michigan ","michigan"],["New York Fed ","ny"],
      ["Cleveland Fed ","cleveland"],["SPF ","spf"]])
      for (const [long,short] of [["long run","short run"],["long-run","short-run"],["long term","short term"],
        ["long horizon","short horizon"],["longer run","shorter run"],["longer term","shorter term"]])
        horizonStatements.push({request:lead+source+long+connector+short+" inflation expectations",family});
assert.equal(new Set(horizonStatements.map(x=>x.request)).size,horizonStatements.length);
for (const {request,family} of horizonStatements.slice(0,1000)) {
  const actual=parse(request);
  assert.equal(actual?.action,"expectationsSpread",request);
  assert.equal(actual.source || "",family,request);
  assert.equal(actual.reverse,false,request);
}
console.log("1,000 distinct inflation-expectations spread requests passed.");

assert.deepEqual(parse("Show Cleveland 10-year minus 1-year inflation expectations"),
  {action:"expectationsSpread",source:"cleveland",longYears:10,shortYears:1,reverse:false,period:undefined,months:undefined});
assert.equal(parse("Add monthly core PCE less health care").rate,"monthly");
assert.equal(parse("core PCE less health care over the last 5 years").months,60);
assert.equal(parse("core PCE minus its 2016 to 2019 average").kind,"relative");

const r=pceExclusionRates([100,102,104.04],[100,120,144],[[[100,101,102.01],[20,24,28.8]]],"monthly");
const manual=100*Math.expm1((Math.log(1.02)-.2*Math.log(1.01))/.8);
assert.equal(r[0],null);
assert.ok(Math.abs(r[1]-manual)<1e-10);
assert.ok(Math.abs(r[2]-manual)<1e-10);
