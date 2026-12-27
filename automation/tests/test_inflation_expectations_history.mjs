import assert from "node:assert/strict";
import {expectationConfig} from "../../assets/inflation-expectations.mjs";

function checkHistory(count,width,exporting,minLabels) {
  const months=Array.from({length:count},(_,i)=>
    (2007+Math.floor(i/4))+"-"+["02","05","08","11"][i%4]);
  const model={view:"history",months,lines:[]};
  const {options}=expectationConfig(model,exporting,[]);
  const label=options.scales.x.ticks.callback;
  const shown=months.flatMap((month,i)=>{
    const text=label.call({width},i);
    if (!text) return [];
    const [year,m]=month.split("-");
    assert.equal(text,({ "02":"Feb", "05":"May", "08":"Aug", "11":"Nov" })[m]+" "+year);
    return [i];
  });
  assert.equal(shown[0],0);
  assert.equal(shown.at(-1),count-1);
  assert.ok(shown.length>=minLabels,"Too few dates for "+count+" observations at "+width+"px");
  for (let i=1;i<shown.length;i++) {
    const spacing=(shown[i]-shown[i-1])*width/(count-1);
    assert.ok(spacing>=(exporting?148:74),
      "Crowded ticks "+shown[i-1]+" and "+shown[i]+" at "+width+"px for "+count+" observations");
  }
}

// The five- and ten-year windows include the first and last quarterly survey.
for (const count of [21,41,80]) {
  checkHistory(count,2120,true,10);
  checkHistory(count,880,false,8);
  checkHistory(count,284,false,3);
}
checkHistory(1,284,false,1);
checkHistory(2,284,false,2);
checkHistory(5,880,false,5);
