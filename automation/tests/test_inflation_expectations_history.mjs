import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {expectationConfig,expectationIds,expectationModel,expectationRows} from "../../assets/inflation-expectations.mjs";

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

// On phones, the comparison table leaves the earlier reading to the tooltip.
// Include the active horizon, both dates and the same signed change as the table.
const requests=JSON.parse(readFileSync(new URL("./chart_genie_requests.json",import.meta.url),"utf8"));
const {change,range,checkPng,repeatAfterSwitch}=requests.find(c=>c.checkExpectationHover).checkExpectationHover;
const forecasts=estimate=>Object.fromEntries(["1","5","10","5y5y"].map(key=>
  [key,{p25:2.12,estimate,p75:2.67,n:29}]));
const snapshot={
  dates:["2026-01","2026-08","2026-11"],
  series:expectationIds.map(id=>({id,rates:{reported:id.startsWith("exp_spf_")?[null,2.5,2.49]:[3.6,3.4,3.3]}})),
  spf_inflation:{survey:"2026 Q4",cpi:forecasts(2.44),pce:forecasts(2.36)}
};
{
  const history={expectView:"history",expectSources:[0,4,1,3,2,5,4,42]};
  const m=expectationModel(history,snapshot);
  assert.deepEqual(m.lines.map(l=>l.index),[0,4,1,3,2,5]);
  assert.equal(expectationRows(m)[0].length,8);
  for (const exporting of [false,true]) {
    const config=expectationConfig(m,exporting,[]);
    assert.equal(config.options.plugins.legend.display,exporting);
    assert.equal(new Set(config.data.datasets.map(d=>d.borderColor)).size,6);
    assert.ok(config.data.datasets.every((d,i)=>d.spanGaps===m.lines[i].id.startsWith("spf_")));
  }
  for (const [horizon,absent] of [[1,0],[2,1]]) {
    const changed=expectationModel({...history,expectHorizon:horizon},snapshot);
    assert.deepEqual(changed.lines.map(l=>l.index),m.lines.map(l=>l.index).filter(i=>i!==absent));
    assert.match(changed.note,/unavailable/);
  }
  assert.equal(expectationModel({...history,expectSources:[5]},snapshot).lines.length,1);
  assert.throws(()=>expectationModel({...history,expectSources:[0],expectHorizon:1},snapshot),/unavailable/);
}
// A calendar range can start and end between SPF surveys. A new release
// extends a rolling range without changing a user-pinned end month.
{
  const dates=Array.from({length:40},(_,i)=>new Date(Date.UTC(2020,i,1)).toISOString().slice(0,7));
  const sample=n=>({dates:dates.slice(0,n),series:expectationIds.map(id=>({id,rates:{
    reported:dates.slice(0,n).map((_,i)=>id.startsWith("exp_spf_") && (i<4 || i%3!==1)?null:i/10)}}))});
  const c={expectView:"history",expectStart:"2020-03",expectEnd:"2021-10",end:"2020-08"};
  const m=expectationModel(c,sample(38));
  assert.deepEqual(m.months,dates.slice(2,22));
  assert.equal(m.date,c.expectEnd);
  assert.deepEqual(expectationRows(m).at(-1),["2021-10","1 year",2.1,""]);
  assert.equal(m.lines[1].reading,"1.90% · Aug");
  assert.deepEqual(expectationModel(c,sample(40)).months,m.months);
  assert.equal(expectationModel({...c,expectEnd:undefined},sample(40)).date,dates.at(-1));
  for (const years of ["1","2","3","5","10","15","20","all"]) {
    const model=expectationModel({expectView:"history",expectYears:years},sample(40));
    assert.equal(model.months.length,years==="all"?40:Math.min(40,12*Number(years)+1));
    assert.equal(model.window,years);
  }
  assert.throws(()=>expectationModel({...c,expectStart:"2022-01"},sample(40)),/start month/);
}
// A missing detail alone still puts a dash in the selected survey month.
const detail=requests.find(c=>c.missingSurveyDetail).missingSurveyDetail;
for (const blank of [null,""]) {
  const series=snapshot.series.map(s=>s.id===detail.id?{...s,rates:{reported:[3.6,blank,3.3]}}:s);
  const older=expectationModel({end:detail.month},{...snapshot,series});
  assert.ok(older.extra.some(e=>e.value===null));
  assert.ok(older.note.includes(detail.note));
  assert.ok(!expectationModel({},{...snapshot,series}).note.includes(detail.note));
}
for (const exporting of checkPng?[false,true]:[false]) {
  const hover=command=>expectationConfig(expectationModel(command,snapshot),exporting,[]).options.plugins.tooltip.callbacks;
  const bar=hover({expectView:"bars",end:"2026-08"});
  assert.equal(bar.title([{dataIndex:3,parsed:{y:2.5}}]),"SPF CPI · 2.50% · Aug 2026");
  assert.equal(bar.label({dataIndex:3}),"Next 4 quarters");
  assert.equal(bar.title([{dataIndex:1,parsed:{y:null}}]),"NY Fed · — · Aug 2026");
  assert.equal(bar.title([{dataIndex:1,parsed:{y:0}}]),"NY Fed · 0.00% · Aug 2026");
  function checkChange() {
    const tip=hover({expectView:"change",expectHorizon:change.horizon,expectFrom:change.compare});
    assert.equal(tip.title([{dataIndex:0}]),"Michigan* · 10 years");
    assert.deepEqual(tip.label({dataIndex:0}),["Jan 2026  3.60%","Nov 2026  3.30%","Change  −0.30 pp"]);
    assert.deepEqual(tip.label({dataIndex:2}),["Jan 2026  —","Nov 2026  2.49%","Change  —"]);
  }
  checkChange();
  for (const index of range.index) {
    const estimate=index==="CPI"?2.44:2.36;
    const tip=hover({expectView:"range",expectIndex:index});
    assert.equal(tip.title([{dataIndex:0}]),index+" · 1 year · Nov 2026");
    assert.deepEqual(tip.label({dataIndex:0}),["Estimate  "+estimate+"%","Middle 50%  2.12% – 2.67%","29 forecasters"]);
  }
  if (repeatAfterSwitch) checkChange();
}

// The five-year series start late and skip August. Other horizons still report.
{
  const dates=["2025-11","2026-05","2026-08","2026-11"];
  const series=expectationIds.map(id=>({id,rates:{reported:
    id.endsWith("_5")?[null,2,null,2.5]:[1,2,3,4]}}));
  const change=(expectHorizon,expectFrom)=>expectationModel(
    {expectView:"change",expectHorizon,expectFrom},{dates,series});
  assert.equal(change(0).from,"2026-08");
  assert.equal(change(1).from,"2026-05");
  assert.equal(change(1).rows[0].delta,.5);
  assert.throws(()=>change(1,"1y"),/unavailable/);
  assert.equal(change(2).from,"2026-08");
}
