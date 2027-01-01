import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import "./test_inflation_expectations_history.mjs";
import {parse,edit,makeModel,seriesIds,csvRows,configuration,horizonPanel,resolveOilMonth,comparisonMonth} from "../../assets/briefing-charts.mjs";

{
  const history=JSON.parse(readFileSync(new URL("../../assets/chicago-fed-labor-probabilities.json",import.meta.url)));
  const kind="unemploymentHistogram";
  const probabilities=(date,edition,direction=false,source=history)=>makeModel({kind,date,edition,direction},{},source);
  assert.deepEqual(seriesIds({kind}),[]);
  for(const [date,editions] of Object.entries(history)) {
    for(const [edition,bins] of Object.entries(editions)) {
      const m=probabilities(date,edition);
      assert.deepEqual(m.bins,bins);
      assert.deepEqual(configuration(m,true).data.datasets[0].data,bins.map(row=>row[1]));
      assert.deepEqual(csvRows(m).slice(1).map(r=>r.slice(2,4)),bins);
      assert.ok(m.source.includes("Federal Reserve Bank of Chicago") && m.source.includes("sheet 4"));
      const grouped=probabilities(date,edition,true);
      if(grouped.canGroup) {
        const total=values=>values.reduce((sum,row)=>sum+row[1],0);
        assert.equal(grouped.bins.length,3);
        assert.ok(Math.abs(total(grouped.bins)-total(bins))<1e-8);
      }
    }
  }
  const compare=probabilities("2026-11","compare",true);
  assert.deepEqual(compare.series[1].bins,[["Lower",32],["No change",29.5],["Higher",38.4]]);
  const onscreen=configuration(compare).data, png=configuration(compare,true).data;
  assert.deepEqual(onscreen.labels,png.labels);
  assert.deepEqual(onscreen.datasets.map(d=>({...d,maxBarThickness:Math.round(d.maxBarThickness*2.4)})),png.datasets);
  assert.equal(csvRows(compare).length,7);
  assert.equal(probabilities("2025-10","compare",true).direction,false);
  const one={"2026-11":history["2026-11"],"2026-12":{advance:history["2026-11"].advance}};
  assert.equal(probabilities(null,"final",false,one).date,"2026-11");
  assert.deepEqual(probabilities("2026-12","advance",false,one).choices,["advance"]);
  assert.throws(()=>probabilities("2026-12","compare",false,one),/No published/);
  const mismatch={"2026-11":{advance:history["2026-11"].advance,final:history["2025-10"].final}};
  assert.throws(()=>probabilities("2026-11","compare",false,mismatch),/No published/);
}

{
  const request={kind:"expectations"};
  const snapshot={dates:["2024-02","2024-05","2024-08"],
    spf_inflation:{survey:"2024 Q2",pce:{1:{estimate:2.14}}},
    series:seriesIds(request).map(id=>({id,rates:{reported:[1,2,id==="exp_market_1"?null:3]}}))};
  snapshot.series.push({id:"exp_spf_pce_next",rates:{reported:[9,9,9]}});
  snapshot.series.find(s=>s.id==="exp_spf_pce_1").rates.reported=[2.25,2.14,2.05];
  snapshot.series.find(s=>s.id==="exp_mich_5_10").rates.reported=[3.1,3.2,3.3];
  snapshot.series.find(s=>s.id==="exp_ny_5").rates.reported=[null,2.9,3.1];
  const model=makeModel(request,snapshot);
  assert.equal(model.view,"bars");
  assert.deepEqual(model.dates,["2024-05","2024-02"]);
  assert.equal(model.groups[0].bars[4].value,2.14);
  assert.deepEqual(model.groups.map(g=>g.bars.length),[6,5,5]);
  assert.deepEqual(model.groups.map(g=>g.bars[0].label),["Michigan","NY Fed*","Michigan*"]);
  for (const group of model.groups) {
    assert.equal(group.bars.find(b=>b.index===5).label,"Market-based");
  }
  assert.deepEqual(csvRows(model).filter(row=>row[2]==="Market-based").map(row=>row[1]),
    ["1 year","5 years","10 years"]);
  assert.ok(model.extra.some(row=>row.label==="Market-based · Years 6–10"));
  assert.match(model.source,/U\.S\. Treasury/);
  assert.deepEqual(csvRows(model)[7],["2024-05","5 years","NY Fed","Fifth year only",2.9]);
  assert.deepEqual(csvRows(model)[12],["2024-05","10 years","Michigan","Next 5–10 years",3.2]);
  const prior=makeModel(edit("February 2024",request),snapshot);
  assert.equal(prior.groups[0].bars[4].value,2.25);
  assert.equal(prior.groups[1].bars[0].value,null);
  assert.deepEqual(csvRows(prior)[5],["2024-02","1 year","SPF PCE","Next 4 quarters",2.25]);
  snapshot.series.find(s=>s.id==="exp_spf_pce_1").rates.reported[0]=null;
  const missing=makeModel({...request,end:"2024-02"},snapshot);
  assert.equal(missing.groups[0].bars[4].value,null);
  assert.equal(csvRows(missing)[5][4],"");
  assert.throws(()=>makeModel({...request,end:"2024-03"},snapshot),/survey month/);
  snapshot.series.find(s=>s.id==="exp_market_1").rates.reported[2]=0;
  const updated=makeModel(request,snapshot);
  assert.equal(updated.date,"2024-08");
  assert.equal(updated.groups[0].bars[5].value,0);
  assert.equal(updated.groups[0].bars[4].value,2.05);
  const change=makeModel({...request,expectView:"change",expectFrom:"1y"},
    {...snapshot,dates:["2023-08","2024-05","2024-08"]});
  assert.equal(change.from,"2023-08");
  assert.equal(change.date,"2024-08");
  assert.deepEqual(csvRows(change).at(-1),["Market-based","1 year",1,0,-1]);
  assert.equal(change.rows[4].delta,null);
  assert.deepEqual(csvRows(change)[5],["SPF PCE","1 year","",2.05,""]);
  const latest=makeModel({...request,expectView:"change",expectHorizon:2},snapshot);
  assert.equal(latest.rows.length,5);
  assert.equal(latest.rows[0].label,"Michigan*");
  assert.equal(latest.rows[0].delta,.1);
  assert.match(latest.note,/Michigan.*5–10 years/);
  assert.doesNotMatch(latest.note,/NY Fed/);
  assert.match(csvRows(latest)[1][0],/Michigan.*5–10 years/);
  const five=makeModel({...request,expectView:"change",expectHorizon:1},snapshot);
  assert.equal(five.rows[0].label,"NY Fed*");
  assert.doesNotMatch(five.note,/Michigan/);
  assert.equal(latest.from,"2024-05");
  const history={...request,expectView:"history",expectHorizon:1,expectPair:[1,5],expectYears:"all"};
  const pinned=edit("from March 2020 to October 2023",history);
  assert.equal(pinned.expectStart,"2020-03");
  assert.equal(pinned.expectEnd,"2023-10");
  assert.equal(edit("since 2007",pinned).expectStart,"2007-01");
  assert.equal(edit("past 2 years",pinned).expectYears,"2");
  assert.equal(edit("all history",pinned).expectEnd,undefined);
  const saved={...pinned,end:"1981-08"};
  assert.match(edit("as of August 2024",saved).error,/Bar chart/);
  assert.equal(edit("through August 2024",saved).expectEnd,"2024-08");
  assert.equal(edit("through August 2024",saved).end,saved.end);
  assert.equal(edit("latest month",saved).expectEnd,undefined);
  assert.equal(saved.expectEnd,"2023-10");
  const lines=makeModel(history,snapshot);
  assert.deepEqual(csvRows(lines)[1],["2024-02","5 years","",1]);
  assert.deepEqual(lines.lines.map(l=>l.label),["NY Fed*","Market-based"]);
  const long=makeModel({...history,expectHorizon:2},snapshot);
  assert.deepEqual(long.lines.map(l=>l.label),["Michigan*","Market-based"]);
  assert.deepEqual(long.lines[0].values,[3.1,3.2,3.3]);
  assert.match(csvRows(long)[0][2],/Michigan.*5–10 years/);
  assert.match(long.note,/Michigan.*5–10 years/);
  assert.doesNotMatch(lines.note,/Michigan/);
  assert.doesNotMatch(makeModel({...history,expectHorizon:2,expectPair:[2,4]},snapshot).note,/Michigan/);
  assert.throws(()=>makeModel({...request,expectView:"range"},snapshot),/SPF range/);
  for (const index of ["cpi","pce"]) {
    snapshot.spf_inflation[index]=Object.fromEntries(["1","5","10","5y5y"].map((term,i)=>[term,
      {p25:1.9,estimate:index==="pce"?2.14:2.35,p75:2.6,n:30-i}]));
  }
  const range=makeModel({...request,expectView:"range"},snapshot);
  assert.equal(range.date,"2024-05");
  assert.deepEqual(csvRows(range).at(-1),["2024-05","PCE","Years 6–10",1.9,2.14,2.6,27]);
  const cpiRange=makeModel({...request,expectView:"range",expectIndex:"CPI"},snapshot);
  assert.equal(cpiRange.rows[0].estimate,2.35);
}

// Relative comparisons follow the latest complete survey, including across years.
{
  const request={kind:"expectations",expectView:"change"};
  const dates=["2006-08","2024-08","2025-08","2025-11","2026-01","2026-05","2026-08","2026-11","2027-01","2027-02"];
  const snapshot={dates,series:seriesIds(request).map(id=>({id,rates:{reported:[
    1,2,3,4,id.startsWith("exp_spf_")?null:4.5,5,6,null,null,null]}}))};
  const compare=expectFrom=>makeModel({...request,expectFrom},snapshot);
  assert.equal(compare().from,"2026-05");
  const ytd=compare("ytd");
  assert.equal(ytd.from,"2026-01");
  assert.equal(ytd.rows[0].delta,1.5);
  assert.equal(ytd.rows[3].before,null);
  assert.equal(ytd.rows[4].delta,null);
  assert.equal(csvRows(ytd)[0][2],"2026-01 (%)");
  assert.equal(csvRows(ytd)[5][4],"");
  assert.equal(compare("1y").from,"2025-08");
  assert.equal(compare("2y").from,"2024-08");
  assert.equal(compare("20y").rows[0].delta,5);
  assert.throws(()=>compare("10y"),/unavailable/);
  for(const s of snapshot.series)s.rates.reported[7]=7;
  assert.equal(compare("1y").from,"2025-11");
  assert.equal(compare("ytd").from,"2026-01");
  assert.equal(compare("2025-08").from,compare().from);
  for(const s of snapshot.series)s.rates.reported[9]=8;
  assert.throws(()=>compare("ytd"),/unavailable/);
  for(const s of snapshot.series)if(!s.id.startsWith("exp_spf_"))s.rates.reported[8]=7.75;
  assert.equal(compare("ytd").from,"2027-01");
  assert.equal(compare("ytd").rows[0].delta,.25);
  assert.throws(()=>compare("1y"),/unavailable/);
}

// A named index belongs to the series picker, even after a horizon chart.
for (const name of ["ISMI", "Inflation Shock Momentum Index", "inflation momentum"]) {
  for (const basket of ["core CPI", "headline CPI", "core PCE", "headline PCE"]) {
    assert.equal(parse(basket+" "+name),null);
    assert.equal(parse(name+" for "+basket),null);
  }
}
{
  const request={kind:"waterfall",family:"pce",only:"core",from:"2023-06",to:"2024-06"};
  const ids=seriesIds(request);
  assert.deepEqual(ids,["core","pce_contrib_core_core_goods","pce_contrib_core_housing","pce_contrib_core_supercore",
    "pce_detail_nominal_375","pce_detail_nominal_153","pce_detail_nominal_376"]);
  const values=[[2,3],[1,-1],[.5,2],[1,1.8],[3,2],[2,1],[7,8]];
  const snapshot={dates:["2023-05",request.from,"2024-05",request.to],series:ids.map((id,i)=>{
    const [a,b]=values[i];
    return i<4?{id,rates:{year:[null,a,null,b]}}:{id,levels:[a,99,b,99]};
  })};
  const model=makeModel(request,snapshot);
  const preset={...request,from:null,to:null};
  assert.deepEqual(makeModel(preset,snapshot),model);
  const gap=structuredClone(snapshot);
  gap.dates[0]="2022-05";
  gap.dates[1]="2022-06";
  assert.throws(()=>makeModel(preset,gap),/full year/);
  assert.equal(model.change,1);
  assert.equal(comparisonMonth("Sept. 2024"),"2024-09");
  assert.equal(comparisonMonth("06/2023"),"2023-06");
  assert.equal(comparisonMonth("2023"),null);
  const tooltip=configuration(model).options.plugins.tooltip;
  assert.equal(tooltip.intersect,false);
  assert.equal(tooltip.callbacks.label({dataIndex:0}),"2.0%");
  assert.equal(tooltip.callbacks.label({dataIndex:1}),"−1.81 pp");
  assert.deepEqual(edit("through April 2024",request),{...request,to:"2024-04"});
  assert.throws(()=>makeModel(edit("through June 2023",request),snapshot),/unavailable/);
  assert.deepEqual(makeModel(edit("latest",{...request,to:"2023-12"}),snapshot),model);
  assert.match(edit("benchmark 2015-2019",request).error,/benchmark/);
  assert.deepEqual(model.bars.slice(1,-1).map(b=>b.label),["Core goods","Housing","Supercore"]);
  const expected=[[.85,-.96],[.4,2.02],[.75,1.94]];
  expected.forEach(([a,b],i)=>{
    const step=model.bars[i+1];
    assert.ok(Math.abs(step.first-a)<1e-10 && Math.abs(step.last-b)<1e-10);
    assert.ok(Math.abs(step.delta-(b-a))<1e-10);
    assert.deepEqual(csvRows(model)[i+2],[step.label,step.first,step.last,step.delta]);
  });
  assert.ok(Math.abs(model.bars.at(-2).high-3)<1e-8);
  assert.throws(()=>makeModel({...request,to:request.from},snapshot),/unavailable/);
  for (const [from,to] of [["2023-06","2024-07"],["2025-01","2025-02"],["2020-01","2020-02"]]) {
    const switched=makeModel({...request,from,to,adjustDates:true},snapshot);
    assert.deepEqual([switched.from,switched.to],[request.from,request.to]);
    assert.match(switched.summary,/Dates adjusted/);
  }
  snapshot.series[1].rates.year[1]=null;
  assert.throws(()=>makeModel(request,snapshot),/unavailable/);
  snapshot.series[1].rates.year[1]=1;
  snapshot.series.at(-1).levels[0]=null;
  assert.throws(()=>makeModel(request,snapshot),/unavailable/);
}
{
  const cmd={kind:"waterfall",family:"cpi",only:"headline",from:"2022-12",to:"2023-01"};
  const data={dates:[cmd.from,cmd.to],series:seriesIds(cmd).map((id,k)=>({id,rates:{year:k?[.2,.8]:[2,3]}}))};
  const weights={2021:{energy:5,food:15,core_goods:20,housing:20,services:60},
    2022:{energy:10,food:10,core_goods:20,housing:25,services:60}};
  const model=makeModel(cmd,data,weights);
  const steps=model.bars.slice(1,-1);
  assert.deepEqual(steps.map(b=>b.label),["Energy","Food","Core goods","Shelter","Supercore"]);
  steps.forEach((bar,k)=>{
    assert.ok(Math.abs(bar.first-[.25,.35,.4,.4,.6][k])<1e-10);
    assert.ok(Math.abs(bar.last-[.7,.7,.6,.55,.45][k])<1e-10);
  });
  assert.ok(Math.abs(steps.at(-1).high-3)<1e-10);
  assert.throws(()=>makeModel(cmd,data,{}),/unavailable/);
}
const oil=parse("Show the WTI crude oil futures curve");
assert.deepEqual(oil,{kind:"oilCurve",benchmark:"wti"});
assert.deepEqual(parse("WTI futures prices"),oil);
const brent={kind:"oilCurve",benchmark:"brent"};
for (const text of ["oil futures","oil future yield curve","oil yield curve","crude oil forward curve",
    "show Brent crude futures","ICE Brent futures","Brent crude oil futures curve"])
  assert.deepEqual(parse(text),brent);
const brentSource=JSON.parse(readFileSync(new URL("../../assets/brent-futures.json",import.meta.url)));
for (const item of [brentSource,...brentSource.history])
  assert.deepEqual(Object.keys(item).filter(k=>k!=="history").sort(),["asOf","count","high","image","low","offset"]);
const historical=JSON.parse(readFileSync(new URL("../../assets/brent-history.json",import.meta.url)));
assert.deepEqual(Object.keys(historical).sort(),["asOf","blocks"]);
assert.equal(historical.asOf,brentSource.asOf);
for (const block of historical.blocks) {
  assert.deepEqual(Object.keys(block).sort(),["dates","high","image","low"]);
  assert.ok(/^iVBOR/.test(block.image));
}
const daily=makeModel({...brent,oilHistory:"brent"},null,historical);
assert.deepEqual(csvRows(daily),[]);
assert.ok(daily.rows.length>=250 && daily.rows.every(r=>Object.keys(r).join()==="day"));
assert.ok(daily.rows[0].day<="2025-12-23");
assert.deepEqual(daily.rows.map(r=>r.day),[...new Set(historical.blocks.flatMap(b=>b.dates))]);
assert.ok(daily.ranges.includes(12));
for (const n of daily.ranges) {
  const clipped=makeModel({...brent,oilHistory:"brent",oilRanges:{brent:n}},null,historical);
  assert.equal(clipped.rows.at(-1).day,historical.asOf);
  assert.deepEqual(csvRows(clipped),[]);
  for (const b of clipped.blocks) b.dates.forEach((day,i)=>{
    if (b.index+i>=0) assert.equal(clipped.rows[b.index+i].day,day);
  });
}
const mixed=makeModel({...brent,oilHistory:"brent"},null,{asOf:"2026-01-20",
  blocks:[["02","05"],["05","06"],["07"],["19","20"]].map(days=>({
    ...historical.blocks[0],dates:days.map(d=>"2026-01-"+d)
  }))});
assert.deepEqual(mixed.blocks.map(b=>b.index),[0,1,3,4]);
assert.equal(mixed.blocks.at(-1).gap,true);
assert.equal(mixed.rows.length,6);
assert.deepEqual(csvRows(mixed),[]);
assert.equal(daily.rows.at(-1).day,historical.asOf);
assert.deepEqual(configuration(daily).data.datasets.map(l=>l.data),[[],[],[]]);
assert.throws(()=>makeModel({...brent,oilHistory:"brent"},null,{...historical,blocks:historical.blocks.toReversed()}));
const display=makeModel(brent,null,brentSource);
assert.equal(display.source,"Intercontinental Exchange (ICE)");
assert.equal(display.displayOnly,true);
assert.deepEqual(csvRows(display),[]);
assert.deepEqual(configuration(display).data.datasets[0].data,[]);
assert.equal(configuration(display).options.plugins.briefingLabels.enabled,false);
assert.equal(configuration(display).data.labels.length,Math.max(...display.curves.map(c=>c.offset+c.months.length))-
  Math.min(...display.curves.map(c=>c.offset)));
assert.equal(configuration(makeModel({...brent,oilDates:[brentSource.asOf]},null,brentSource)).data.labels.length,brentSource.count);
assert.throws(()=>makeModel(brent,null,{...brentSource,offset:1}),/unavailable/);
assert.throws(()=>makeModel(brent,null,{...brentSource,image:undefined}),/unavailable/);
for (const text of ["WTI crude oil","oil prices","Brent spot price","oil futures in 2020","oil futures vs CPI"])
  assert.notEqual(parse(text)?.kind,"oilCurve");
const oilData={asOf:"2026-12-03",points:[84.648,83.544,82.39,81.192,80.004,78.838,77.718,76.652,75.646,74.696,73.836,73.05]
  .map((p,i)=>["2027-"+String(i+1).padStart(2,"0"),p])};
const monthlyOil=makeModel({...oil,oilHistory:"monthly"},null,oilData);
assert.deepEqual(csvRows(monthlyOil)[1].slice(1,4),[82.39,78.838,73.05]);
assert.deepEqual(configuration(monthlyOil).data.datasets.map(l=>l.data[0]),[82.39,78.838,73.05]);
const curve=makeModel(oil,null,oilData);
assert.equal(curve.curves.length,1);
assert.equal(curve.source,"EIA Short-Term Energy Outlook");
assert.ok(csvRows(curve).slice(1).every(row=>row.at(-1)===curve.source));
assert.deepEqual(configuration(curve).data.datasets[0].data,oilData.points.map(p=>p[1]));
assert.deepEqual(csvRows(curve).slice(1).map(row=>row.slice(0,2)),oilData.points);
assert.throws(()=>makeModel(oil,null,{...oilData,points:oilData.points.slice(1)}));
assert.equal(edit("September 2025",oil),null);

const archive=JSON.parse(readFileSync(new URL("../../assets/wti-futures.json",import.meta.url)));
for (const [command,source] of [[brent,brentSource],[oil,archive]]) {
  const latest=makeModel(command,null,source);
  const dates=[source,...source.history.slice(0,2)].map(row=>row.asOf);
  assert.deepEqual(latest.curves.map(c=>c.asOf),dates);
  assert.equal(latest.directLabels,true);
  const legend=makeModel({...command,directLabels:false},null,source);
  for (const exporting of [true,false]) {
    assert.equal(configuration(latest,exporting).options.plugins.legend.display,false);
    assert.equal(configuration(legend,exporting).options.plugins.legend.display,true);
  }
  const previous=makeModel({...command,oilDates:[dates[1]]},null,source);
  assert.deepEqual(previous.curves.map(c=>c.asOf),[dates[1]]);
  const repeated=makeModel(command,null,{...source,history:[source,...source.history]});
  assert.deepEqual(repeated.curves.map(c=>c.asOf),dates);
}
const january=makeModel(parse("show WTI crude oil futures curve for January 2024"),null,archive);
assert.equal(january.date,"2024-01-04");
assert.equal(january.curves.length,1);
assert.equal(csvRows(january).length,23);
assert.equal(csvRows(january)[1][1],71.936);
for (const month of ["January 2024","Jan. 2024","2024-01"]) {
  const request=parse("show WTI futures curve as of "+month);
  const {date}=resolveOilMonth(month,january.available);
  assert.equal(date,january.date);
  assert.deepEqual(csvRows(makeModel(request,null,archive)),csvRows(january));
  assert.equal(makeModel({...request,oilDates:[archive.asOf,date]},null,archive).curves.length,2);
}
for (const month of ["January 1900","2099-01","2024-13"]) {
  assert.match(resolveOilMonth(month,january.available).error,/WTI dropdown/);
  assert.throws(()=>makeModel(parse("WTI futures for "+month),null,archive),/WTI dropdown/);
}
assert.equal(resolveOilMonth("CPI",january.available),null);
const archivedWorkbook=makeModel({...oil,oilDates:["2025-03-06","2026-11-05"]},null,archive);
const workbookLines=configuration(archivedWorkbook).data.datasets;
assert.deepEqual(workbookLines[0].data.slice(0,2),[null,67.402]);
assert.equal(workbookLines[1].data[0],95.062);
assert.ok(workbookLines.every(line=>!line.label.includes("≈")));
assert.ok(csvRows(archivedWorkbook).slice(1).every(row=>row[3]==="Published workbook"));
const allDates=[archive.asOf,...archive.history.map(r=>r.asOf)];
assert.equal(new Set(allDates.map(day=>day.slice(0,7))).size,allDates.length);
for (const day of allDates.slice(1)) {
  const overlay=makeModel({...oil,oilDates:[archive.asOf,day]},null,archive);
  const prior=overlay.curves[1];
  const line=configuration(overlay,true).data.datasets[1];
  assert.ok(line.label.includes(prior.through));
  assert.equal(line.label.includes("≈"),!!prior.estimated);
  assert.deepEqual(line.data.filter(Number.isFinite),prior.points.map(row=>row[1]));
  assert.equal(line.data.findIndex(Number.isFinite),prior.offset-1);
  assert.deepEqual(csvRows(overlay).filter(row=>row[2]===day).map(row=>row.slice(0,2)),prior.points);
}
assert.throws(()=>makeModel({...oil,oilDates:[archive.asOf,archive.asOf]},null,archive));
assert.throws(()=>makeModel({...oil,oilDates:["1900-01-01"]},null,archive));

const before=["","plot ","show ","graph ","chart ","could you show ","for the briefing show "];
const dates=[" for September 2026"," as of 2026-09"," in Sep 2026"," September 2026"];
const benchmarks=[""," vs 2016-19 average"," with 2016–2019 benchmark"];
let checked=0;
function check(request,expected) {
  const result=parse(request);
  for (const [field,value] of Object.entries(expected)) assert.deepEqual(result?.[field],value,request);
  checked++;
}
for (const lead of before) for (const date of dates) for (const avg of benchmarks) {
  for (const family of ["CPI","PCE"]) {
    for (const wording of [" inflation trends"," momentum"," snapshot"," horizons"," 12m 6m 3m 1m"," 1/3/6/12 grouped bars"]) {
      // “in September” without an explicit date-bearing noun still supplies a month.
      check(lead+family+wording+date+avg,{kind:"headline",family:family.toLowerCase(),end:"2026-09",years:["2016","2019"]});
    }
  }
  for (const wording of ["core CPI categories","CPI inflation breakdown","core CPI key spending categories","CPI supercore vs shelter vs core goods"]) {
    check(lead+wording+date+avg,{kind:"components",end:"2026-09",years:["2016","2019"]});
  }
}
for (const lead of before) for (const request of ["real labor income","real labour income growth","real aggregate payrolls","PCE-deflated compensation","CES vs ECI vs NIPA","compensation adjusted for PCE"]) {
  check(lead+request+" since 2018",{kind:"labor",start:"2018-01"});
}
const shorthandDates=["Sep26","Sep '26","Sept. 26","9/26","09/2026","2026m9","2026-09"];
const headlineShorthand=["CPI run rates","CPI quick look","CPI pulse","CPI snap","CPI 1m/3m/6m/12m","CPI 3m 6m","headline/core CPI","headline+core CPI","CPI 12/6/3/1"];
const categoryShorthand=["core CPI mix","core CPI comps","CPI buckets","core CPI breakout","CPI category bars","supercore/shelter/core goods"];
for (const lead of before) for (const when of shorthandDates) {
  for (const q of headlineShorthand) {
    check(lead+q+" "+when,{kind:"headline",family:"cpi",end:"2026-09"});
    check(lead+when+" "+q+" vs '17–'19",{kind:"headline",end:"2026-09",years:["2017","2019"]});
  }
  for (const q of categoryShorthand) check(lead+q+" "+when,{kind:"components",end:"2026-09"});
}
for (const lead of before) for (const q of ["real wage bill","real payroll income","labor income, real","real labor comp","CES/ECI/NIPA y/y"]) {
  for (const suffix of ["2018+","2018-now","since '18"])
    check(lead+q+" "+suffix,{kind:"labor",start:"2018-01"});
}
for (const ordinary of ["plot CPI over the last 12 months","add a linear trend to CPI","plot 1-month CPI since 2018","plot CPI against unemployment"])
  assert.equal(parse(ordinary),null,ordinary);
for (const [request, family] of [
  ["show me the CPI trend bar chart","cpi"],
  ["show me the PCE trend bar chart","pce"],
  ["show me the bar chart of pce by frequency","pce"],
  ["PCE frequency chart","pce"],
  ["show PCE inflation by window","pce"],
  ["PCE inflation pace","pce"],
  ["PCE bar chart by timeframe","pce"],
  ["CPI inflation pace","cpi"],
  ["CPI-U trend bars", "cpi"],
  ["Consumer Price Index trend bars", "cpi"],
]) check(request,{kind:"headline",family});
check("core CPI trend bar chart by category Sep26",{kind:"components",end:"2026-09"});
check("PCE trend bar chart Sep26 vs '17-'19",{kind:"headline",family:"pce",end:"2026-09",years:["2017","2019"]});
for (const ordinary of ["show PCE as a bar chart","CPI bars over the last 12 months","plot a frequency distribution of CPI","plot CPI and add a linear trend"])
  assert.equal(parse(ordinary),null,ordinary);

const names=new Set();
const leads=["","plot ","show ","show me ","chart ","graph ","give me ","pull up ","display ","can you show "];
const forms=["bar chart","bar plot","bar graph","bars","columns","grouped bars","grouped bar chart","clustered bars","side by side bars","column chart"];
const cues=["by frequency","by horizon","across inflation frequencies","across lookback windows","by time window","by time span","at four horizons","by growth intervals","over different time windows","for several period lengths"];
const layouts=[
  (family,form,cue)=>family+" "+form+" "+cue,
  (family,form,cue)=>form+" of "+family+" "+cue,
  (family,form,cue)=>cue+", "+family+" "+form,
  (family,form,cue)=>form+" "+cue+" for "+family,
  (family,form,cue)=>family+", "+cue+", "+form
];
for (const lead of leads) for (const form of forms) for (const cue of cues) for (const family of ["CPI","PCE"]) for (const layout of layouts) {
  const request=lead+layout(family,form,cue);
  assert.ok(!names.has(request),request);
  names.add(request);
  check(request,{kind:"headline",family:family.toLowerCase(),end:null});
}
assert.equal(names.size,10000);
const headline=parse("CPI inflation trends Sep 2026");
check("PCE trend bar chart vs 2009-12 average",{end:null,years:["2009","2012"]});
check("PCE trend bar chart vs 2009-12 average April 2020",{end:"2020-04",years:["2009","2012"]});
check("PCE trend bar chart 2009-12",{end:"2009-12",years:["2016","2019"]});
check("Core CPI by horizon as of June 2022",{only:"core",end:"2022-06"});
check("Headline PCE by horizon June 2022",{only:"headline",end:"2022-06"});
check("Headline and core PCE by horizon",{only:null});
assert.deepEqual(seriesIds(parse("Core CPI by horizon")),["core_cpi"]);
assert.deepEqual(seriesIds(parse("Headline PCE by horizon")),["headline"]);
assert.deepEqual(seriesIds(parse("Headline and core PCE by horizon")),["headline","core"]);
check("PCE categories by horizon June 2022",{kind:"components",family:"pce",end:"2022-06"});
for (const name of ["frequency bar chart","bar chart by frequency"]) {
  check(name,{kind:"headline",family:"pce",end:null});
  check("show me the "+name,{kind:"headline",family:"pce",end:null});
  check("PCE "+name,{kind:"headline",family:"pce",end:null});
  check("CPI "+name,{kind:"headline",family:"cpi",end:null});
  assert.deepEqual(parse(name,headline),headline);
}
assert.equal(edit("use Aug 2026",headline).end,"2026-08");
assert.deepEqual(edit("baseline 2017-19",headline).years,["2017","2019"]);
assert.equal(edit("Oct26",headline).end,"2026-10");
assert.equal(edit("last print",headline).end,null);
const pce = edit("same chart for PCE",headline);
assert.deepEqual(pce,{...headline,family:"pce"});
assert.deepEqual(edit("CPI version",pce),headline);
assert.equal(edit("switch to PCE",parse("core CPI buckets")),null);
assert.deepEqual(edit("avg '17-'19",headline).years,["2017","2019"]);
assert.deepEqual(edit("17-19 avg",headline).years,["2017","2019"]);
assert.equal(edit("through Sep26",parse("real wage bill")).end,"2026-09");
const read=name=>JSON.parse(readFileSync(new URL("../../"+name,import.meta.url),"utf8"));
const inflation=read("data.json"), weights=read("automation/cpi-contribution-weights.json");
const outlook=parse("CPI and PCE inflation with forecasts");
assert.equal(outlook?.kind,"spfOutlook");
for (const lead of before) for (const request of ["PCE vs CPI with SPF forecasts","CPI & PCE outlook",
    "consumer price index and personal consumption expenditures projections","CPI PCE fcsts"])
  check(lead+request,outlook);
for (const request of ["CPI vs PCE","CPI and PCE without forecasts","core PCE and core CPI forecasts",
    "CPI and PCE nowcasts","CPI and PCE forecast errors","CPI forecast"])
  assert.notEqual(parse(request)?.kind,"spfOutlook",request);
// A short measure substitution must not reset the chart template, its
// benchmark or its forecast settings, even when the measure name is exact.
const substitutions=new Set();
for (const target of ["CPI","PCE"]) {
  const from=target==="CPI"?"PCE":"CPI";
  const trend=parse(from+" trend bar chart Sep26 vs 2017-19 average");
  const forecast=edit("use NY Fed 3 year expectations",parse(from+" with forecasts"));
  for (const prefix of ["","now ","please ","can you ","could you "])
    for (const action of ["show","show me","plot","graph","do","run","give me","display","try","repeat"])
      for (const what of ["","this ","that ","the same ","the same chart "])
        for (const via of ["for ","using ","with ","in "])
          for (const end of [""," instead"," please"," now"," inflation"]) {
            const request=prefix+action+" "+what+via+target+end;
            substitutions.add(request);
            assert.deepEqual(edit(request,trend),{...trend,family:target.toLowerCase()},request);
            assert.deepEqual(edit(request,forecast),{...forecast,measure:target==="CPI"?"cpi":"headline"},request);
          }
}
assert.equal(substitutions.size,10000);
for (const command of ["headline PCE","core CPI","CPI","show core PCE","plot core CPI","show CPI","show CPI y/y","PCE vs unemployment","CPI less used cars","new chart of CPI","label this CPI"])
  for (const start of [headline,outlook]) assert.equal(edit(command,start),null,command);
console.log(substitutions.size+" measure substitutions preserved both the trend and forecast charts.");
const spf=read("automation/spf-inflation.json");
const chart=makeModel(outlook,{...inflation,spf_inflation:spf},null,()=>false);
assert.equal(chart.dates.length,120);
assert.equal(csvRows(chart).length,247);
for (const [i,key] of ["cpi","pce"].entries()) {
  const {id,values}=chart.lines[i],{forecasts}=chart.bars[i];
  const data=inflation.series.find(s=>s.id===id);
  assert.deepEqual(values,chart.dates.map(date=>data.rates.year[inflation.dates.indexOf(date)]));
  for (const {term,...f} of forecasts) {
    assert.deepEqual(f,spf[key][term]);
    assert.ok(Number.isFinite(f.estimate) && f.p25<=f.p75 && f.n>=5);
  }
}
for (const exporting of [true,false]) {
  const config=configuration(chart,exporting);
  assert.deepEqual(config.data.datasets.map(d=>d.type),["line","line","bar","bar"]);
  for (const [i,d] of config.data.datasets.slice(2).entries())
    assert.deepEqual(d.data.filter(Number.isFinite),chart.bars[i].forecasts.map(f=>f.estimate));
}
for (const [label,id,source] of [["CPI","cpi","BLS"],["PCE","headline","BEA"]]) {
  for (const lead of before) for (const join of ["with","plus","including","w/","and","+" ]) {
    for (const forecast of ["forecasts","SPF projections","outlook","1, 5 and 10 year forecasts"])
      check(lead+label+" inflation "+join+" "+forecast,{kind:"spfOutlook",measure:id});
  }
  const request=parse(label+" with forecasts");
  assert.deepEqual(seriesIds(request),[id]);
  const key=label.toLowerCase();
  const [series]=inflation.series.filter(s=>s.id===id);
  const solo=makeModel(request,{dates:inflation.dates,series:[series],
    spf_inflation:{survey:spf.survey,[key]:spf[key]}},null,()=>false);
  assert.equal(solo.title,label+" inflation");
  assert.equal(solo.dates.length,120);
  assert.equal(solo.dates.at(-1),series.through);
  assert.equal(solo.source,source+" and Philadelphia Fed Survey of Professional Forecasters");
  const rows=csvRows(solo);
  assert.equal(rows.length,124);
  assert.ok(rows.slice(1).every(r=>r[1]===label));
  assert.deepEqual(rows.slice(-3).map(r=>r[4]),[1,5,10]);
  for (const exportPNG of [true,false]) {
    const config=configuration(solo,exportPNG);
    const datasets=config.data.datasets;
    assert.deepEqual(datasets.map(s=>s.type),["line","bar"]);
    assert.equal(datasets[0].seriesId,id);
    assert.equal(datasets[0].borderColor,datasets[1].backgroundColor);
    assert.equal(datasets[0].borderColor,configuration(chart).data.datasets.find(d=>d.seriesId===id).borderColor);
    for (const f of solo.bars[0].forecasts) {
      const k=config.data.labels.indexOf(f.term+"Y");
      assert.equal(datasets[1].data[k],spf[key][f.term].estimate);
    }
  }
}
for (const request of ["Core CPI with forecasts","PCE with no forecasts","CPI with Cleveland Fed forecasts",
    "CPI with forecast errors","10-year SPF CPI","Real PCE with forecasts","PCE nowcast",
    "CPI and unemployment with forecasts","PCE with projections from CBO"])
  assert.notEqual(parse(request)?.kind,"spfOutlook",request);
const snapshot=makeModel(headline,inflation,weights);
assert.equal(snapshot.groups.length,2);
assert.equal(snapshot.title,"CPI by horizon");
assert.equal(snapshot.labels.length,5);
const pceSnapshot=makeModel(pce,inflation,weights);
assert.deepEqual(pceSnapshot.labels,snapshot.labels);
assert.deepEqual(pceSnapshot.groups.map(group=>group.label),["Headline PCE","Core PCE"]);
for (const [i,id] of ["headline","core"].entries()) {
  const rates=inflation.series.find(series=>series.id===id).rates;
  const month=inflation.dates.indexOf(pce.end);
  assert.deepEqual(pceSnapshot.groups[i].values.slice(0,4),["year","six","three","annualized"].map(rate=>rates[rate][month]));
}
assert.equal(snapshot.groups[0].values[3],inflation.series.find(s=>s.id==="cpi").rates.annualized[inflation.dates.indexOf("2026-09")]);
const pceHistory=makeModel(parse("PCE frequency chart April 2020 vs 2017-19 average"),inflation,weights);
const panels=pceHistory.groups.map((group,i)=>horizonPanel(pceHistory,i));
const download=configuration(pceHistory,true);
const pceRows=csvRows(pceHistory);
assert.deepEqual(pceRows[0],["Measure","Observation month","Category",...pceHistory.labels]);
assert.equal(download.data.datasets.length,5);
for (const [i,panel] of panels.entries()) {
  assert.deepEqual(panel.data.labels,["y/y","6m ann.","3m ann.","1m ann.",["2017–19","avg"]]);
  const [dataset]=panel.data.datasets;
  assert.equal(dataset.label,pceHistory.groups[i].label);
  assert.deepEqual(pceRows[i+1],["PCE","2020-04",dataset.label,...dataset.data]);
  assert.deepEqual(dataset.backgroundColor,download.data.datasets.map(d=>d.backgroundColor[i]));
  assert.equal(panel.options.plugins.tooltip.callbacks.title([{dataIndex:4}]),"2017–2019 avg");
  const {suggestedMin,suggestedMax}=panel.options.scales.y;
  for (const {values} of pceHistory.groups) {
    assert.ok(suggestedMin<Math.min(...values) && suggestedMax>Math.max(...values));
  }
}
const pceCommand=parse("Core PCE trend bar chart by category September 2026");
assert.equal(pceCommand.kind,"components");
assert.equal(pceCommand.family,"pce");
const nominal=[100,15,20,65].map((level,i)=>({
  id:"pce_detail_nominal_"+[1,153,375,376][i],levels:inflation.dates.map(()=>level)
}));
const pceCategories=makeModel(pceCommand,{...inflation,series:[...inflation.series,...nominal]});
assert.deepEqual(pceCategories.groups.map(g=>g.label),[
  ["Supercore","(50.0% share)"],["Housing","(15.0% share)"],["Core goods","(20.0% share)"]
]);
assert.match(pceCategories.title,/Core PCE/);
assert.deepEqual(csvRows(pceCategories)[1],["Core PCE","2026-09","Supercore (50.0% share)",...pceCategories.groups[0].values]);
assert.match(pceCategories.source,/Bureau of Economic Analysis/);
for (const [i,id] of ["pce_nonhousing_services","housing","core_goods"].entries()) {
  const rates=inflation.series.find(s=>s.id===id).rates;
  assert.deepEqual(pceCategories.groups[i].values.slice(0,4),
    ["year","six","three","annualized"].map(k=>rates[k][inflation.dates.indexOf("2026-09")]));
}
// An ECI release can be the only quarterly point inside a monthly window.
{
  const dates=Array.from({length:48},(_,i)=>new Date(Date.UTC(2017,i,1)).toISOString().slice(0,7));
  const levels=dates.map((_,i)=>100+i);
  const series=["headline","awhaetp","ces0500000011","ecicom"].map(id=>({id,
    levels:id==="ecicom"?levels.map((v,i)=>i%3===2?v:null):levels}));
  const payrolls=Object.fromEntries(dates.map((d,i)=>[d,levels[i]]));
  const labor=q=>makeModel(parse("Show real labor income growth "+q),{dates,series},
    {payrolls,compensation:payrolls},d=>d==="2020-03");
  const one=labor("from March 2020 to March 2020");
  const quarter=labor("from January 2020 to March 2020");
  const history=labor("from January 2020 to November 2020");
  assert.match(history.subtitle,/Jan 2020–Nov 2020 · ECI through Sep 2020/);
  assert.ok(history.note.length<140);
  const eci=labor("ECI from January 2020 to November 2020");
  assert.deepEqual(csvRows(eci).at(-1).slice(0,2),["2020-11",""]);
  assert.match(eci.subtitle,/ECI through Sep 2020/);
  assert.deepEqual(quarter.lines[1].values.slice(0,2),[null,null]);
  assert.equal(one.date,"2020-03");
  for(const exporting of [false,true]){
    const config=configuration(one,exporting);
    assert.equal(config.options.scales.x.offset,true);
    assert.equal(config.options.interaction.mode,"index");
    assert.ok(config.data.datasets.every(d=>d.pointStyle==="circle" && d.pointRadius>0));
    const q=configuration(quarter,exporting).data.datasets;
    assert.deepEqual(q.map(d=>d.pointRadius>0),[false,true,false,false]);
    assert.equal(q[1].spanGaps,true);
    assert.equal(q[0].spanGaps,false);
    assert.equal(configuration(history,exporting).data.datasets[1].pointRadius,0);
  }
}
const categories=makeModel(parse("CPI components September 2026"),inflation,weights);
{
  const sf=runInNewContext(readFileSync(new URL("../../assets/sf-fed-format.js",import.meta.url),"utf8")+"\nSFFedFormat");
  const model=makeModel(parse("CPI trend bars by category June 2020"),inflation,weights);
  for (const exporting of [false,true]) {
    const config=sf.apply(configuration(model,exporting),{briefing:model,exporting});
    const labels=[], k=exporting?2.5:1;
    const ctx={save(){},restore(){},fillText:(label,x,y,width)=>labels.push({label,y,width})};
    // Use the minimum negative-side clearance before rounding the axis to ticks.
    const values=model.groups.flatMap(g=>g.values);
    const lo=Math.min(...values),hi=Math.max(...values);
    const gap=(hi-lo)*parseFloat(config.options.scales.y.grace)/200;
    const height=230*k;
    const getDatasetMeta=i=>({data:config.data.datasets[i].data.map(v=>({
      x:i*52*k,width:24*k,y:height*(hi+gap-v)/(hi-lo+2*gap)
    }))});
    config.plugins.find(p=>p.id==="sfBarLabels").afterDatasetsDraw({ctx,getDatasetMeta});
    assert.ok(labels.find(l=>l.label==="-5.2%").y<height-2*k);
    assert.equal(labels.filter(l=>l.label==="2016–19 avg" && l.width>=48*k).length,3);
  }
}
assert.doesNotMatch(categories.subtitle,/Partial benchmark/);
const sparseWeights={...weights};
delete sparseWeights["2015"];
const partial=makeModel(parse("CPI components September 2026"),inflation,sparseWeights);
assert.match(partial.subtitle,/Partial benchmark · Supercore 36 of 48 months/);
assert.deepEqual(partial.groups.slice(1),categories.groups.slice(1));
assert.deepEqual(csvRows(partial).map(row=>row.at(-1)),[
  "Benchmark coverage (monthly y/y rates)","36 of 48 months","48 of 48 months","48 of 48 months"]);
assert.deepEqual(csvRows(partial).slice(1).map(row=>row.slice(3,-1)),partial.groups.map(g=>g.values));
assert.equal(categories.groups.length,3);
assert.ok(categories.groups[2].values.every(Number.isFinite));
assert.equal(csvRows(categories).length,4);
console.log(checked+" briefing command variations and chart model checks passed.");
