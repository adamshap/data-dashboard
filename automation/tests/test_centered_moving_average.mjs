import assert from "node:assert/strict";
import parser from "../../assets/chart-command-parser.mjs";

const sizes = Array.from({length:24},(_,index)=>index+3);
const sizeWords = ["one","two","three","four","five","six","seven","eight","nine","ten","eleven","twelve"];
const monthly = [["month","month"],["months","month"],["mo","month"],["m","month"],["mths","month"]];
const windows = [...monthly,["quarter","quarter"],["qtr","quarter"],["q","quarter"],["quarters","quarter"],
  ["period","period"],["obs","period"],["observations","period"],["yr","year"],["years","year"]];
const modifiers = ["centered","centred","centerd","centerred","cenetered","cntrd","ctr"];
const methods = ["moving average","moving avg","moving avge","mov avg","mv avg","MA","avg","average"];
const openers = ["add ","add a ","show ","plot a ","include a ","overlay ","append a ","put in a ",""];
const polite = ["","please ","could you ","can u ","pls "];
const endings = ["","?","!"," please","."," please?"];
const join = [" ","-",""];
const targets = ["CPI","core CPI","Headline PCE","Core PCE","unemployment rate","real GDP",
  "industrial production","job openings","housing starts","real retail sales","WTI","federal funds rate"];
const scopes = ["this series","the series","both","all series","both lines","the chart","this chart","the current chart"];
const cases = new Set();

let state = 20261208;
function pick(values) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return values[Math.floor((state>>>0)/4294967296*values.length)];
}
function test(query, {window,frequency,series}) {
  const parts=parser.split(query);
  assert.equal(parts.length,1,query);
  const result=parser.parse(parts[0]);
  assert.equal(result?.action,"overlay",query);
  assert.equal(result.kind,"centered",query);
  assert.equal(result.window,window,query);
  assert.equal(result.frequency,frequency,query);
  const chartScope = value => /^(?:(?:the|this|current|the current) )?chart$/i.test(value || "") ? undefined : value?.toLowerCase();
  assert.equal(chartScope(result.series),chartScope(series),query);
}
function family(make) {
  let tested=0;
  for (let attempt=0;tested<10000 && attempt<100000;attempt++) {
    const {query,...expected} = make();
    if (cases.has(query)) continue;
    test(query,expected);
    cases.add(query);
    tested++;
  }
  assert.equal(tested,10000);
}
function sample(units=windows, shape=true) {
  const window=pick(sizes), [unit,frequency]=pick(units);
  const compact=window<=12 && pick([false,true]) ?
    sizeWords[window-1]+pick([" ","-"])+unit : window+pick(join)+unit;
  const modifier=pick(modifiers), method=pick(methods);
  const phrase=shape ? compact+" "+modifier+" "+method : compact+" CMA";
  return {window,frequency,compact,modifier,method,phrase};
}

family(()=>{
  const spec=sample(monthly);
  return {...spec,query:pick(polite)+pick(openers)+spec.phrase+pick(endings)};
});
family(()=>{
  const spec=sample(windows,false);
  return {...spec,query:pick(polite)+pick(openers)+spec.phrase+pick(endings)};
});
family(()=>{
  const spec=sample(), series=pick(targets);
  return {...spec,series,query:pick(polite)+pick(openers)+spec.phrase+pick([" of "," for "," on "])+series+pick(endings)};
});
family(()=>{
  const spec=sample(), series=pick(scopes);
  return {...spec,series,query:pick(polite)+pick(openers)+spec.phrase+pick([" of "," for "," on "," to "])+series+pick(endings)};
});
family(()=>{
  const spec=sample(), series=pick([...targets,"it","this series"]);
  const method=spec.modifier+" "+spec.compact+" "+spec.method;
  return {...spec,series,query:pick(polite)+pick(["smooth ","smth ","filter "])+series+
    pick([" with "," using "," via "])+method+pick(endings)};
});

test("add a 5 month centered moving avg",{window:5,frequency:"month"});
test("centered moving avg",{window:5,frequency:"period"});
test("5m cma",{window:5,frequency:"month"});
test("add a five-month centered moving avg",{window:5,frequency:"month"});
test("add a 5 mo. centered moving avg",{window:5,frequency:"month"});
assert.equal(parser.parse("show the average of CPI")?.kind,"benchmark");
assert.equal(parser.parse("show the 5-period moving average of CPI")?.kind,"rolling");
assert.equal(parser.parse("show the 5-period moving median of CPI")?.kind,"rollingMedian");
assert.equal(parser.parse("show 5 months of CPI")?.kind,undefined);
console.log("Passed "+cases.size.toLocaleString("en-US")+" distinct centered moving-average requests.");
