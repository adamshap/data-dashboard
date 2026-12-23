import assert from "node:assert/strict";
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
    "quarterly core PCE","show monthly CPI","PCE trend bar chart",
    "convert monthly GDP to quarterly","title this quarterly core CPI calculator","plot core CPI q/q"])
  assert.equal(parse(text),null,text);
assert.equal(parse("what would get us to 3% core PCE this quarter?").target,3);
assert.equal(parse("convert monthly CPI to quarterly").measure,"cpi");
assert.equal(parse("quarterly CPI calculator 0.5% q/q").annualized,false);
for (const sign of ["−","-"])
  assert.deepEqual(parse("quarterly CPI calculator "+sign+"0.5% q/q"),{measure:"cpi",target:-.5,annualized:false});
for (const [text,target,annualized] of [
  ["− 0.25% q/q",-.25,false],["- 0.25 percent Q / Q",-.25,false],["− .25% q/q",-.25,false],
  ["+0.75% Q / Q",.75,false],["+ 0.75% Q/ Q",.75,false],["2.4% q/q at an annual rate",2.4,true],
  ["− 0.25% quarter on quarter",-.25,false],["0.5% q-o-q",.5,false],["0.5% quarter-on-quarter",.5,false],
  ["2.4% Q-o-Q at annual rates",2.4,true],["2.4% q/q not at annual rates",2.4,false],
  ["2.4% Q / Q at an annual rate",2.4,true],["2.4% q/q not at an annual rate",2.4,false]
]) assert.deepEqual(parse("quarterly CPI calculator "+text),{measure:"cpi",target,annualized},text);
for (const units of ["Y / Y","y-o-y","year on year","Q4 to Q4","Q4 / Q4"])
  assert.equal(parse("quarterly CPI calculator 2.4% "+units),null,units);
for (const units of ["annualized quarterly rate","quarterly rate annualised","q/q SAAR"])
  assert.equal(parse("quarterly PCE calculator 2% "+units).annualized,true,units);
for (const units of ["nonannualized","non-annualized","non annualized","not annualized","unannualized","quarterly rate"])
  assert.equal(parse("quarterly PCE calculator 2% "+units).annualized,false,units);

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
