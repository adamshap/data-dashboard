import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {calculate,quarter,parse,diagram,impliedMonthlyRates,monthlyReferenceRate} from "../../assets/quarterly-inflation.mjs";

for (const [value,rate] of [[-.051,"-0.05"],[.021,"0.02"],[.4,"0.40"],[.175,"0.18"],[-.002,"0.00"]]) {
  assert.deepEqual(monthlyReferenceRate(value,true),{rate,canApply:true});
  assert.deepEqual(monthlyReferenceRate(value,false),{rate,canApply:false});
}
assert.equal(monthlyReferenceRate(-99.999,true).canApply,false);
const dates=["2026-07","2026-08","2026-09","2026-10","2026-11","2026-12"];
const levels=[130.148,130.505,130.929,131.312,131.7,132];
const monthly=levels.map((v,i)=>i?100*(v/levels[i-1]-1):null);
function sample(n,fromRates=false){
  return {dates,series:[{id:"price",through:dates[n-1],levels:fromRates?undefined:levels,rates:{monthly}}]};
}
const q4=quarter(sample(4),"price");
assert.equal(q4.label,"Q4 2026");
assert.equal(q4.count,1);
assert.deepEqual(q4.dates,["2026-10","2026-11","2026-12"]);
const result=calculate(q4,[null,.2,.2]);
assert.equal(result.annualized.toFixed(4),"3.2488");
assert.equal(result.quarterly.toFixed(4),"0.8025");
assert.equal(calculate(q4,[null,.2],{target:3,lastOnly:true}).rates[2].toFixed(3),"0.019");
const q1=quarter(sample(6),"price");
assert.equal(q1.label,"Q1 2027");
assert.deepEqual(q1.dates,["2027-01","2027-02","2027-03"]);
const gap=sample(5,true);
gap.series[0].rates={monthly:monthly.map((v,i)=>i===2?null:v)};
assert.equal(quarter(gap,"price"),null);
assert.equal(calculate(q4,[null,NaN,.2]),null);
assert.equal(calculate(q4,[null,.2,.2],{target:-100}),null);
// The fourth power can be finite while the percentage overflows.
const november=quarter(sample(5),"price");
assert.ok(Number.isFinite(calculate(november,[null,null,1e78]).annualized));
assert.equal(calculate(november,[null,null,1.1e79]),null);
// CPI can finish a quarter weeks before PCE. Exercise every calendar boundary.
for (let last=3;last<=12;last+=3) {
  const dates=Array.from({length:6},(_,i)=>new Date(Date.UTC(2026,last-6+i,1)).toISOString().slice(0,7));
  const series=["headline","core","cpi","core_cpi"].map(id=>({
    id,through:dates[id.includes("cpi")?5:4],levels:id.includes("cpi")?undefined:levels,rates:{monthly}
  }));
  const snapshot={dates,series};
  for (const row of series) {
    const next="Q"+(last/3%4+1)+" "+(last===12?2027:2026);
    if (!row.id.includes("cpi")) {
      assert.equal(quarter(snapshot,row.id).label,"Q"+last/3+" 2026");
      assert.equal(quarter(snapshot,row.id).count,2);
      row.through=dates[5];
    }
    const period=quarter(snapshot,row.id);
    assert.equal(period.label,next);
    assert.equal(period.count,0);
    assert.equal(period.levels.length,3);
    assert.ok(Math.abs(period.levels[2]/period.levels[0]-levels[5]/levels[3])<1e-10);
  }
}
let checks=0;
for(const n of [3,4,5,6]) for (const fromRates of [true,false]){
  const period=quarter(sample(n,fromRates),"price");
  for (const annualized of [false,true]) for (const lastOnly of [false,true]){
    for(let i=-20;i<=40;i++){
      const target=i/10;
      const inverse=calculate(period,[.12,-.3,.2],{target,annualized,lastOnly});
      const check=calculate(period,inverse.rates);
      const {points,prior,average,flatAnnualized}=diagram(period,inverse);
      assert.equal(points.length,4);
      assert.deepEqual(points.slice(0,period.count+1),period.levels.slice(2));
      assert.ok(Math.abs(100*(average/prior-1)-check.quarterly)<1e-9);
      const flat=calculate({...period,count:0,levels:period.levels.slice(0,3)},[0,...inverse.rates.slice(1)]);
      assert.ok(Math.abs(flatAnnualized-flat.annualized)<1e-9);
      assert.ok(Math.abs(check[annualized?"annualized":"quarterly"]-target)<1e-9);
      if(!lastOnly) assert.equal(new Set(inverse.rates.slice(period.count)).size,1);
      checks++;
    }
  }
}
for (const text of ["inflation calculator","inf calc","pi calc","  INF   CALC  ","Pi Calc?"])
  assert.deepEqual(parse(text),{measure:"headline",target:null,annualized:true},text);
for (const text of ["pi","inf","plot PI","show personal income","title this pi calc",
    "quarterly core PCE","show monthly CPI","PCE trend bar chart","I need quarterly CPI since 2020",
    "convert monthly GDP to quarterly","title this quarterly core CPI calculator","plot core CPI q/q"])
  assert.equal(parse(text),null,text);
assert.equal(parse("what would get us to 3% core PCE this quarter?").target,3);
assert.deepEqual(parse("What monthly core CPI inflation is needed to hit 2% annualized this quarter?"),
  {measure:"core_cpi",target:2,annualized:true});
assert.deepEqual(parse("What monthly CPI inflation is needed to reach a 2% annualized quarterly target?"),
  {measure:"cpi",target:2,annualized:true});
for (const text of [
  "What monthly core CPI inflation is required for a 2% annualized quarterly reading?",
  "Quarterly CPI less food and energy calculator target 2% annualized",
  "What month-over-month CPI excluding food and energy change is required to hit 2% annualized this quarter?"
]) assert.deepEqual(parse(text),{measure:"core_cpi",target:2,annualized:true},text);
assert.deepEqual(parse("Quarterly headline CPI calculator target 2% annualized"),
  {measure:"cpi",target:2,annualized:true});
assert.deepEqual(parse("What monthly core CPI inflation do we need to hit 0.5% quarter to quarter?"),
  {measure:"core_cpi",target:.5,annualized:false});
assert.deepEqual(parse("Quarterly core CPI calculator target 0.5% quarter-to-quarter"),
  {measure:"core_cpi",target:.5,annualized:false});
for (const [phrase,target] of [
  ["a 0.5% decrease this quarter",-.5],["a 0.5% increase this quarter",.5],
  ["a decline of 0.5% this quarter",-.5],["this quarter a gain of 0.5%",.5],
  ["a 0.5% decrease over the quarter",-.5],["a 0.5% increase during this quarter",.5],
  ["a fall of 0.5% over the current quarter",-.5],["0.5% over the quarter",.5],
  ["0.5% per quarter",.5],["0.5 percent per qtr",.5],["0.5% a quarter",.5],
  ["0.5% quarterly",.5],["a per-quarter decline of 0.5%",-.5],
  ["a 0.5% decline q/q",-.5],["a decline of 0.5% per quarter",-.5],
  ["a 0.5% q/q decrease",-.5],["a quarterly drop of .5 percent",-.5],
  ["a 0.5% increase q/q",.5],["a 0.5% fall quarter over quarter",-.5]
]) {
  const text="Quarterly core CPI calculator target "+phrase;
  const request=parse(text);
  assert.deepEqual(request,{measure:"core_cpi",target,annualized:false},text);
  const solved=calculate(november,[],request);
  assert.ok(Math.abs(calculate(november,solved.rates).quarterly-target)<1e-9,text);
}
for (const [name,measure] of [
  ["core CPI","core_cpi"],["headline CPI","cpi"],["core PCE","core"],["headline PCE","headline"],
  ["consumer price index","cpi"],["PCE excluding food and energy","core"]
]) for (const [word,target] of [
  ["increase",.5],["rise",.5],["gain",.5],["decrease",-.5],["decline",-.5],["fall",-.5],["drop",-.5]
]) {
  const stem="What monthly inflation is needed for ";
  for (const text of [
    stem+"a quarterly "+name+" "+word+" of 0.5%",
    stem+"a quarterly "+word+" of 0.5% in "+name,
    stem+"a quarterly "+word+" in "+name+" of 0.5%",
    stem+"a quarterly 0.5% "+word+" in "+name,
    stem+name+" to "+word+" by 0.5% this quarter",
    "What monthly "+name+" inflation is needed to "+word+" by 0.5% this quarter",
    "Quarterly "+name+" calculator for a 0.5% "+word,
    "Quarterly "+name+" calculator target a 0.5% "+word,
    "Quarterly "+name+" calculator "+word+" by 0.5%",
    "Quarterly "+name+" calculator "+word+" 0.5%"
  ]) for (const [ending,annualized] of [["?",false],[" at an annual rate?",true]]) {
    assert.deepEqual(parse(text+ending),{measure,target,annualized},text+ending);
  }
}
assert.deepEqual(parse("Quarterly core CPI calculator target 0.5%"),
  {measure:"core_cpi",target:.5,annualized:true});
assert.deepEqual(parse("What monthly core CPI rate would hit a quarterly increase of 0.5%?"),
  {measure:"core_cpi",target:.5,annualized:false});
assert.deepEqual(parse("What monthly CPI inflation is needed to reach a 0.5% decline per quarter?"),
  {measure:"cpi",target:-.5,annualized:false});
assert.deepEqual(parse("What would it take to get core CPI to 2% annualized this quarter?"),
  {measure:"core_cpi",target:2,annualized:true});
assert.deepEqual(parse("Quarterly CPI calculator with a 2% annualized target"),
  {measure:"cpi",target:2,annualized:true});
assert.deepEqual(parse("What monthly rate do we need for 2.5 percent headline CPI this quarter?"),
  {measure:"cpi",target:2.5,annualized:true});
for (const phrase of [
  "with 0.3% each month","with 0.3% a month","target 0.3 percent every month",
  "target 0.3% for each remaining month","target 0.3% per week","target 0.3% monthly q/q",
  "with 0.3% already reported","with 0.3%","using 0.3% as a starting rate",
  "target an increase of 0.5% in", "target an increase of 0.5% in monthly CPI",
  "target a decrease of 0.5% in CPI assuming flat prices", "increase by -0.5%",
  "target 0.5% below forecast","target +0.5% decline q/q","target -0.5% increase q/q",
  "target a rise of 0.5% decline q/q","target 0.5% per quarter annualized",
  "target 0.5% annualized and not annualized","target 0.5% q/q for an unspecified period"
]) {
  const request=parse("Quarterly CPI calculator "+phrase);
  assert.equal(request.clarify,"target",phrase);
  assert.equal(request.target,null,phrase);
}
for (const when of ["the quarter just ended","the most recently completed quarter",
    "the quarter that just closed","the just-finished quarter","the latest full qtr"]) {
  const text="Quarterly CPI calculator target 2% annualized for "+when;
  assert.deepEqual(parse(text),{measure:"cpi",target:null,annualized:true,clarify:"period"},text);
}
for (const text of [
  "If October inflation was 0.3%, what monthly CPI inflation is needed to reach a 2% annualized quarterly target?",
  "quarterly PCE calculator 2% or 3% annualized", "quarterly CPI calculator 2 or 3 percent",
  "quarterly CPI calculator 2.5", "quarterly CPI calculator 1,5%", "quarterly CPI calculator 2..5%",
  "quarterly inflation calculator assuming monthly inflation is 0.3%",
  "quarterly CPI calculator with monthly inflation of 0.3%", "quarterly CPI calculator minus 0.5%",
  "quarterly CPI calculator 0.3% m/m", "convert monthly CPI of 0.2% to quarterly",
  "Quarterly CPI calculator 0.3% month-over-month", "Quarterly CPI calculator with a monthly change of 0.3%",
  "quarterly CPI calculator month to month increase of 0.3%", "quarterly CPI calculator 0.3 percent month on month",
  "quarterly CPI calculator 0.3% m-o-m", "Quarterly CPI calculator month-over-month change: 0.3%",
  "quarterly core CPI calculator target unknown", "quarterly PCE calculator 2% with monthly rate TBD"
]) {
  const request=parse(text);
  assert.equal(request.clarify,"target",text);
  assert.equal(request.target,null,text);
}
for (const when of ["next quarter","last quarter","in the first quarter of 2027","in the fourth quarter","in Q1","in 2027Q1",
    "in the quarter after this one","in the coming quarter","a quarter ago","in the quarter before this one"]) {
  const text="What monthly core CPI inflation is needed to hit 2% annualized "+when+"?";
  assert.deepEqual(parse(text),{measure:"core_cpi",target:null,annualized:true,clarify:"period"},text);
}
for (const when of ["in Q1 2027","for 2027Q1","in Q3","in 2027","for Jan. 2027","in October","as of 12/25/2026"]) {
  const text="quarterly core CPI calculator 2% annualized "+when;
  assert.deepEqual(parse(text),{measure:"core_cpi",target:null,annualized:true,clarify:"period"},text);
}
assert.equal(parse("quarterly inflation calculator for next quarter").clarify,"period");
assert.equal(parse("What monthly CPI inflation was needed to hit 2% annualized a quarter ago?").clarify,"period");
assert.equal(parse("convert monthly CPI to quarterly").measure,"cpi");
assert.equal(parse("quarterly CPI calculator 0.5% q/q").annualized,false);
for (const sign of ["−","-"])
  assert.deepEqual(parse("quarterly CPI calculator "+sign+"0.5% q/q"),{measure:"cpi",target:-.5,annualized:false});
for (const [text,target,annualized] of [
  ["− 0.25% q/q",-.25,false],["- 0.25 percent Q / Q",-.25,false],["− .25% q/q",-.25,false],
  ["+0.75% Q / Q",.75,false],["+ 0.75% Q/ Q",.75,false],["2.4% q/q at an annual rate",2.4,true],
  ["− 0.25% quarter on quarter",-.25,false],["0.5% q-o-q",.5,false],["0.5% quarter-on-quarter",.5,false],
  ["0.5% quarter over quarter",.5,false],["0.5% quarter-to-quarter annualized",.5,true],
  ["2.4% Q-o-Q at annual rates",2.4,true],["2.4% q/q not at annual rates",2.4,false],
  ["2.4% Q / Q at an annual rate",2.4,true],["2.4% q/q not at an annual rate",2.4,false]
]) assert.deepEqual(parse("quarterly CPI calculator "+text),{measure:"cpi",target,annualized},text);
for (const units of ["Y / Y","y-o-y","year on year","Q4 to Q4","Q4 / Q4"])
  assert.equal(parse("quarterly CPI calculator 2.4% "+units),null,units);
for (const units of ["annualized quarterly rate","quarterly rate annualised","q/q SAAR"])
  assert.equal(parse("quarterly PCE calculator 2% "+units).annualized,true,units);
for (const units of ["nonannualized","non-annualized","non annualized","not annualized","unannualized","quarterly rate"])
  assert.equal(parse("quarterly PCE calculator 2% "+units).annualized,false,units);

// Exercise the app's routing before the quarterly calculator can consume a path target.
const app=readFileSync(new URL("../../app.js",import.meta.url),"utf8");
const route=runInNewContext(app.slice(app.indexOf("async function calculatorRequest("),app.indexOf("let commandChoiceReducer;"))+
  "\ncalculatorRequest;",{chartGenie:true,calculatorView:null,corePcePathCalculator:measure=>({path:measure}),
    quarterlyInflationModule:()=>({parse}),quarterlyIds:{}});
for (const target of ["2%","2.0%","2.00 %","2.00 percent","two percent"])
  assert.equal((await route("core CPI path to "+target+" calculator")).path,"core_cpi",target);
assert.equal((await route("show path back to 2.0% for headline CPI")).path,"cpi");
for (const target of ["3%","2.01 percent","-2%"]) {
  const request=await route("core CPI path to "+target+" calculator");
  assert.equal(request.action,"clarifyCalculator",target);
  assert.match(request.error,/2%/);
}
assert.equal((await route("quarterly core CPI calculator 3%")).request.target,3);

for (const first of [-.5,0,.4]) for (const annualized of [-3,0,4]) {
  const path=impliedMonthlyRates({period:"2026-11",value:first},{period:"2027-01",value:annualized});
  assert.equal(path.second.toISOString().slice(0,7),"2026-12");
  assert.equal(path.third.toISOString().slice(0,7),"2027-01");
  const rebuilt=100*(((1+first/100)*(1+path.rate/100)**2)**4-1);
  assert.ok(Math.abs(rebuilt-annualized)<1e-10);
}
assert.equal(impliedMonthlyRates({period:"2026-12",value:.2},{period:"2027-01",value:4}),null);
assert.equal(impliedMonthlyRates({period:"2026-11",value:.2},{period:"2027-02",value:4}),null);
assert.equal(impliedMonthlyRates({period:"2026-11",value:null},{period:"2027-01",value:4}),null);
assert.equal(impliedMonthlyRates({period:"2026-11",value:.2},{period:"2027-01",value:-100}),null);
console.log(checks+" forward/inverse checks passed");
