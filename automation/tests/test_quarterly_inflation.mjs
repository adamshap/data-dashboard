import assert from "node:assert/strict";
import {calculate,quarter,parse,diagram} from "../../assets/quarterly-inflation.mjs";

const dates=["2026-07","2026-08","2026-09","2026-10","2026-11","2026-12"];
const levels=[130.148,130.505,130.929,131.312,131.7,132];
const monthly=levels.map((v,i)=>i?100*(v/levels[i-1]-1):null);
function sample(n,fromRates=false){
  return {dates,series:[{id:"price",through:dates[n-1],levels:fromRates?undefined:levels,rates:{monthly}}]};
}
const q4=quarter(sample(4),"price");
assert.equal(q4.label,"Q4 2026");
assert.equal(q4.count,1);
const result=calculate(q4,[null,.2,.2]);
assert.equal(result.annualized.toFixed(4),"3.2488");
assert.equal(result.quarterly.toFixed(4),"0.8025");
assert.equal(calculate(q4,[null,.2],{target:3,lastOnly:true}).rates[2].toFixed(3),"0.019");
assert.equal(quarter(sample(6),"price").label,"Q1 2027");
const gap=sample(5,true);
gap.series[0].rates={monthly:monthly.map((v,i)=>i===2?null:v)};
assert.equal(quarter(gap,"price"),null);
assert.equal(calculate(q4,[null,NaN,.2]),null);
assert.equal(calculate(q4,[null,.2,.2],{target:-100}),null);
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
console.log(checks+" forward/inverse checks passed");
