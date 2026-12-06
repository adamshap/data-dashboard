
"use strict";
const assert=require("node:assert/strict");
const {parse}=require("../../assets/chart-commands.js");

const limit=Number(process.argv[2] || 100000);
const names=["yield curve","Treasury yield curve","US Treasury yield curve","par yield curve","bond yield curve",
  "Treasury curve","Treasury yields by maturity","term structure of yields","term structure of interest rates"];
const verbs=["Show","Show me","Plot","Graph","Draw","Display","Give me","Pull up","Bring up","Let me see","Chart"];
const variants=[["","nominal"],["nominal ","nominal"],["real ","real"],["TIPS ","real"],
  ["inflation-adjusted ","real"],["nominal and real ","both"],["real and nominal ","both"],["breakeven ","breakeven"]];
const dates=[];
for (let year=2003;year<=2026;year++) for (let month=1;month<=12;month++)
  dates.push(year+"-"+String(month).padStart(2,"0"));
const cases=[];
for (const [modifier,mode] of variants) for (const verb of verbs) for (const name of names)
  for (const lead of ["on","as of","for","in"]) cases.push([verb+" the "+modifier+name+" "+lead,mode]);
assert.ok(limit>0 && limit<=cases.length*dates.length);
const picked=new Set();
for (let i=0;i<limit;i++) {
  const [phrase,mode]=cases[i%cases.length], when=dates[Math.floor(i/cases.length)];
  const pair=i%3===0;
  const input=phrase+" "+when+(pair?" versus "+(Number(when.slice(0,4))-1)+when.slice(4):"");
  const expected=pair ? [when,(Number(when.slice(0,4))-1)+when.slice(4)] : [when];
  assert.ok(!picked.has(input));
  picked.add(input);
  assert.deepEqual(parse(input),{action:"treasuryCurve",mode,dates:expected},input);
}
assert.deepEqual(parse("Show the yield curve"),{action:"treasuryCurve",mode:"nominal",dates:["latest"]});
assert.deepEqual(parse("Compare the Treasury yield curve today with February 2020"),{action:"treasuryCurve",mode:"nominal",dates:["latest","2020-02"]});
assert.deepEqual(parse("What does the real Treasury yield curve look like as of March 15, 2022?"),
  {action:"treasuryCurve",mode:"real",dates:["2022-03-15"]});
assert.equal(parse("is the yield curve inverted").series,"[treasury_10y_2y]");
assert.equal(parse("show the 3-month 10-year yield curve spread").series,"[treasury_10y_3m]");
assert.deepEqual(parse("price index of gasoline"),{action:"categoryPriceIndex",category:"gasoline",kind:undefined});
assert.deepEqual(parse("CPI price index for gasoline"),{action:"categoryPriceIndex",category:"gasoline",kind:"CPI"});
assert.deepEqual(parse("consumer price index for gasoline"),{action:"categoryPriceIndex",category:"gasoline",kind:"CPI"});
assert.deepEqual(parse("price index of new motor vehicles (PCE)"),{action:"categoryPriceIndex",category:"new motor vehicles",kind:"PCE"});
assert.equal(parse("normalize both series to March 2020").count,2);
assert.equal(parse("normalize all series to March 2020").series,undefined);
assert.equal(parse("show the contribution of services to core PCE").action,"contributions");
console.log(limit.toLocaleString()+" distinct Treasury curve requests passed.");
