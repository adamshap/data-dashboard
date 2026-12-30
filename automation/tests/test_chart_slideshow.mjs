import assert from "node:assert/strict";
import {compactPlot,fixedScale,stackReading,transitionScale} from "../../assets/chart-slideshow.mjs";
import * as engine from "../../assets/briefing-charts.mjs";
import {slides} from "../../assets/slideshow-data.mjs";

// A lower legend pushes playback controls out of a 480 × 270 dialog.
assert.equal(compactPlot(427,270,true),false);
assert.equal(compactPlot(427,270,false),true);
assert.equal(compactPlot(427,800,true),true);
assert.equal(compactPlot(310,500,true),true);

// Positive and negative stacks must both fit, even when the net is small.
assert.deepEqual(fixedScale({kind:"stack",frames:[
  {series:[{values:[5,null]},{values:[-2,null]}],values:[3,null]},
  {series:[{values:[10]},{values:[4.26]},{values:[-2.97]}],values:[11.29]}
]}),{min:-4,max:16,tick:2});
const waterfall=fixedScale({kind:"waterfall",frames:[{bars:[{low:0,high:-1},{low:-1,high:5}]}]});
assert(waterfall.min<=-1 && waterfall.max>=5);
const horizon=fixedScale({kind:"horizons",frames:[{groups:[{values:[1,1,2,-12.4,5]}]}]});
assert(horizon.min<=-12.4 && horizon.max>=5);
const curve=fixedScale({kind:"curve",frames:[{series:[{values:[2.5,3,2.7]}]}]});
assert(curve.min>0 && curve.min<=2.5 && curve.max>=3);

// Only line charts may crop zero. Fitting a single slide must keep both
// ends of floating bars, opposing stack segments and independent totals.
const fitted=(kind,frame)=>fixedScale({kind,frames:[frame]},true);
const participation={series:[{values:[61,62,null,63]}]};
assert.equal(fixedScale({kind:"lines",frames:[participation]}).min,0);
assert.equal(fitted("lines",participation).min,61);
assert.equal(fitted("horizons",{groups:[{values:[2,3,4]}]}).min,0);
assert.equal(fitted("horizons",{groups:[{values:[-2,-3,-4]}]}).max,0);
assert.equal(fitted("waterfall",{bars:[{low:2,high:3},{low:3,high:2.5}]}).min,0);
const diverging=fitted("stack",{series:[{values:[1,1]},{values:[2,-2]}],values:[3,4]});
assert(diverging.min<=-2 && diverging.max>=4);
assert.deepEqual(fitted("curve",{series:[{values:[2.5,3,2.7]}]}),curve);

// The scale and plotted values use the same easing, even when moving
// between job flows of very different sizes or disjoint rate ranges.
for(const [a,b] of [[{min:80000,max:160000,tick:10000},{min:1000,max:6000,tick:500}],
                    [{min:-2,max:8,tick:1},{min:-.4,max:.6,tick:.1}]]){
  assert.equal(transitionScale(a,b,0),a);
  assert.equal(transitionScale(a,b,1),b);
  assert.equal(transitionScale(a,a,.5),a);
  for(let i=1;i<100;i++){
    const t=i/100,axis=transitionScale(a,b,t);
    assert(axis.tick>0 && axis.max>axis.min);
    assert(Math.abs(axis.max-(a.max*(1-t)+b.max*t))<1e-8);
    assert(Math.abs(axis.min-(a.min*(1-t)+b.min*t))<1e-8);
  }
}

const options=[{value:"pce",text:"PCE"},{value:"cpi",text:"CPI"}];
const controls={"band-index":{value:"cpi",options},"band-weight":{value:"equal"},
  "band-cut":{value:"1,2,3,4,5,6"},"band-view":{value:"bands"},"inflation-bands":{shareRate:"monthly"}};
const context={$:id=>controls[id],snapshot:{dates:["2025-09","2025-10","2025-11"]},
  range:{start:"2025-09",end:"2025-10",followLatest:true},isQuarterGrowthRate:()=>false,
  ensure:async ids=>assert.deepEqual(ids,options.flatMap(({value})=>
    context.inflationBandColors.map((_,i)=>"bands_"+value+"_weighted_"+i))),
  find:id=>({through:"2025-11",rates:{reported:[1,id.includes("_cpi_")?null:2,3],monthly:[7,null,9]}}),
  inflationBandColors:["a","b","c","d","e","f"]};
const bands=await slides("breadth",context);
assert.equal(bands.active,"cpi");
assert.equal(bands.frames[1].note,"Expenditure weights");
assert.equal(controls["band-weight"].value,"equal");
assert.equal(controls["band-cut"].value,"1,2,3,4,5,6");
assert.deepEqual(bands.frames[1].values,[6,null,18]);
assert.deepEqual(bands.frames[0].series.map(s=>s.color),context.inflationBandColors);
controls["band-view"].value="above";
controls["band-cut"].value="4";
context.range.followLatest=false;
const shares=await slides("breadth",{...context,
  ensure:async ids=>assert.deepEqual(ids,["above_pce_equal_4","above_cpi_equal_4"])});
assert.equal(shares.frames[0].note,"Equal weights");
assert.equal(shares.kind,"lines");
assert.deepEqual(shares.frames[0].values,[7,null]);
assert.match(shares.frames[0].unit,/4%/);

// An annual change only needs the endpoints. Missing quarter boundaries
// must not suppress that reading or invent its quarterly contributions.
const timingSeries=[
  {id:"cpi",through:"2025-11",rates:{year:[2.39,null,9]}},
  {id:"first",group:"first",contribution_scope:"goods",rates:{year:[1,1,1]}},
  {id:"second",group:"second",contribution_scope:"goods",rates:{year:[2,null,2]}},
  {id:"overlap",group:"other",contribution_scope:"goods",rates:{year:[10,10,10]}},
  {id:"total",rates:{reported:[null,null,3]}},
  {id:"component",seasonal_adjustment:"NSA",rates:{reported:[null,null,.75]}}
];
const timing=await slides("timing",{
  ...context, range:{start:"2025-09",end:"2025-10",followLatest:true},snapshot:{...context.snapshot,series:timingSeries},
  find:id=>timingSeries.find(s=>s.id===id),
  ensure:async ids=>assert.deepEqual(ids.sort(),["component","cpi","first","second","total"]),
  $:id=>({"contribution-index":{value:"CPI"},"contribution-basket":{selectedIndex:0},
    "timing-key":{textContent:"Months 1–3 are most recent"}})[id],
  definitions:{headline:{family:"CPI",label:"Headline CPI",total:"cpi"},
    goods:{family:"CPI",label:"Goods CPI",groups:["first","second"]}},
  scopes:{PCE:[],CPI:["headline","goods"]},contributionGroup:s=>s.group,
  timingSeriesIds:()=>["total","component"],timingColors:["red"]
});
assert.deepEqual(timing.frames[0].values,[2.39,null,3]);
assert.deepEqual(timing.frames[1].values,[3,null,3]);
assert.deepEqual(timing.frames[0].series[0].values,[null,null,.75]);
assert.equal(timing.frames[0].unit,"12-month rate (%) · Not seasonally adjusted");

{
  const deck=await slides("labor",{...context,selected:["race2"],ensure:async()=>{},
    $:()=>({dataset:{measure:"population",compare:"race",within:"all"}}),
    laborComparisonLines:(m,k,within)=>{
      assert.equal(m,"population");
      assert.equal(within,"all");
      return [[k+"1","First"],[k+"2","Second"]];
    },compactGroupLabel:s=>s,lineColor:()=>"red"});
  assert.equal(deck.format,"count");
  assert.equal(deck.active,"race");
  assert.deepEqual(deck.frames.map(f=>f.key),["sex","age","race","ethnicity"]);
  assert.deepEqual(deck.frames.find(f=>f.key==="race").series.map(s=>s.id),["race2"]);
  for(const frame of deck.frames) {
    assert.equal(frame.unit,"People (thousands)");
    assert.equal(frame.note,"Not seasonally adjusted");
  }
}
for (const [compare,caption] of [["education","Education (ages 25+)"],["sex","Sex"]]) {
  const measures=["lfp","employment","unemployment"];
  const labor=await slides("labor",{...context,selected:["lfp1","lfp2"],ensure:async()=>{},
    $:id=>({"labor-outcomes":{dataset:{measure:"lfp",compare,within:compare==="education"?"all":"some_college"}},
      "labor-compare":{selectedOptions:[{text:caption}]},"labor-within":{selectedOptions:[{text:"Some college"}]},
      "labor-measure":{options:[...measures,"population"].map(value=>({value,text:value}))}})[id],
    laborComparisonLines:m=>[[m+"1","First"],[m+"2","Second"]],compactGroupLabel:s=>s,
    laborEducationGroup:()=>true,lineColor:()=>"red"});
  assert.deepEqual(labor.frames.map(f=>f.key),measures);
  for(const f of labor.frames)assert.equal((f.unit+" "+f.note).match(/ages 25\+/gi)?.length,1);
}

// Scrubbing away from the latest reading must update the live description.
const frame=timing.frames[0];
const gap=stackReading(frame,0);
assert.equal(gap.note,"Breakdown unavailable");
assert.match(gap.description,/Not seasonally adjusted/);
assert.match(gap.description,/Sep 2025 · 2\.39% · Breakdown unavailable/);
assert.match(gap.description,/Months 1–3 —/);
assert.doesNotMatch(gap.description,/0\.75/);
assert.match(stackReading(frame,1).description,/Oct 2025 · —/);
const latest=stackReading(frame,frame.end);
assert.match(latest.description,/Nov 2025 · 3\.00% · Months 1–3 are most recent/);
assert.match(latest.description,/Months 1–3 0\.75/);
assert.doesNotMatch(latest.description,/unavailable/);

// Both Supercore estimates miss the BEA index, in opposite directions at
// these two dates. Keep the supplied bars and isolate the difference.
const supercoreRows=[
  {id:"pce_nonhousing_services",rates:{year:[2.006443,null,3.5,3.844571],three:[4,null,null,6]}},
  {id:"transport",contribution_scope:"supercore",rates:{year:[-.157437,.2,null,.57279],three:[-1]}},
  {id:"rest",contribution_scope:"supercore",rates:{year:[1.950743,1,2,3.286897],three:[4]}},
  {id:"timing_supercore_total",rates:{reported:[2.006443,null,3.5,3.844571]}},
  {id:"recent",rates:{reported:[.9,null,1,1.1]}},
  {id:"earlier",rates:{reported:[1.106443,null,2.5,2.744571]}}
];
const supercore=async(kind,rate="year")=>{
  const deck=await slides(kind,{
    snapshot:{dates:["2020-09","2020-10","2020-11","2026-11"],series:supercoreRows},
    range:{start:"2020-09",end:"2026-11"},isQuarterGrowthRate:r=>r.startsWith("quarter"),
    ensure:async ids=>assert(ids.includes(kind==="timing"?"timing_supercore_total":"pce_nonhousing_services")),
    find:id=>supercoreRows.find(s=>s.id===id),
    $:id=>({"contribution-index":{value:"PCE"},"contribution-basket":{selectedIndex:0},
      "contribution-rate":{value:rate},"timing-key":{textContent:"Months 1–3 are most recent"}})[id],
    scopes:{PCE:["supercore"],CPI:[]},definitions:{supercore:{label:"Supercore PCE",groups:["transport","rest"]}},
    inflationStackOrder:()=>null,contributionGroup:s=>s.id,contributionDirectLabel:s=>s.id,
    defaultColor:(_,i)=>["red","blue"][i],timingColors:["red","blue"],
    timingSeriesIds:()=>["timing_supercore_total","recent","earlier"]
  });
  return deck.frames[0];
};
for(const kind of ["contributions","timing"]){
  const slide=await supercore(kind);
  assert.deepEqual(slide.values,[2.006443,null,3.5,3.844571]);
  assert.equal(slide.unit,"BEA 12-month rate (%)");
  if(kind==="timing"){
    assert.deepEqual(slide.series.map(s=>s.id),["recent","earlier"]);
    for(const i of [0,2,3])assert(Math.abs(slide.series.reduce((sum,s)=>sum+s.values[i],0)-slide.values[i])<1e-8);
    assert.doesNotMatch(stackReading(slide,0).description,/Residual|Estimated contributions/);
    continue;
  }
  assert.equal(slide.series.at(-1).label,"Residual");
  for(const part of slide.series.slice(0,-1))
    assert.deepEqual(part.values,supercoreRows.find(s=>s.id===part.id).rates.year);
  for(const i of [0,3])assert.equal(slide.series.reduce((sum,s)=>sum+s.values[i],0),slide.values[i]);
  assert.deepEqual(slide.series.at(-1).values.slice(1,3),[null,null]);
  assert.match(stackReading(slide,0).description,/Sep 2020 · 2\.01%.*Estimated contributions.*Residual 0\.21/);
  assert.match(stackReading(slide,1).description,/Oct 2020 · —/);
  assert.match(stackReading(slide,2).description,/3\.50% · Breakdown unavailable/);
  assert.match(stackReading(slide,3).description,/Nov 2026 · 3\.84%/);
}
const quarter=await supercore("contributions","quarter");
assert(Math.abs(quarter.values[0]-100*(1.04**.25-1))<1e-12);
assert.equal(quarter.series.reduce((sum,s)=>sum+s.values[0],0),quarter.values[0]);
assert.deepEqual((await supercore("contributions","quarterAnnualized")).values,[4]);

// Use the real horizon models so a partial benchmark is disclosed only on
// the slides with incomplete observations, including the active slide.
const dates=Array.from({length:12},(_,i)=>"2025-"+String(i+1).padStart(2,"0"));
const rates=dates.map(()=>2);
const snapshot={dates,series:["core_cpi","core"].map(id=>({id,rates:{
  year:rates.map((v,i)=>id==="core_cpi" && i===9?null:v),six:rates,three:rates,annualized:rates
}}))};
const command={kind:"headline",family:"cpi",only:"core",years:["2025","2025"]};
const trend=await slides("trend",{
  snapshot,view:{command,engine,model:engine.makeModel(command,snapshot)},
  $:()=>({value:"cpi-core",options:[{value:"cpi-core",text:"Core CPI"},{value:"pce-core",text:"Core PCE"}]}),
  ensure:async ids=>assert.deepEqual(ids,["core_cpi","core"]),cpiWeights:()=>({}),palette:["red"]
});
assert.equal(trend.frames[0].note,"Dec 2025");
assert.equal(trend.frames[0].benchmark,"Partial benchmark · Core CPI 11 of 12 months");
assert.equal(trend.frames[1].benchmark,undefined);

const row=(date,v)=>[date,...Array(10).fill(v)];
const path=await slides("path",{presetFile:async()=>({daily:[
  row("2026-02-12",3),row("2026-02-27",4),row("2026-03-18",3.5)
]})});
assert.deepEqual(path.frames.map(f=>f.key),["2026-02-27","2026-03-18"]);
assert.equal(path.active,"2026-03-18");
assert.equal(path.frames[0].values[9],4);

// Grouping must preserve the selected series even when it isn't the first line.
function checkFocus({frames,active},id) {
  const selected=frames.find(f=>f.series.some(s=>s.id===id));
  assert(selected?.key,"Missing frame for "+id);
  assert.equal(active,selected.key);
  assert.equal(new Set(frames.map(f=>f.key)).size,frames.length);
  return selected;
}
const frameIds=deck=>deck.frames.map(f=>f.series.map(s=>s.id));
const flowGroups=[["EE","NN"],["EU","EN"],["UE","UU","UN"],["NE","NU"]];
const flowSeries=Object.fromEntries(["EE","EU","EN","UE","UU","UN","NE","NU","NN"].map(code=>[code,"source_"+code]));
const flowId=(code,measure)=>measure+"_"+flowSeries[code];
for(const measure of ["rate","count"]){
  const ids=flowGroups.map(group=>group.map(code=>flowId(code,measure)));
  const focus=measure==="rate"?"UN":"NU";
  // Reserve the first default color for a later series, including mixed-case hex.
  const color=measure==="rate"?"#2D5C86":"#123456";
  const panel={dataset:{measure},codes:[focus,"EE"]};
  const flows=await slides("flows",{...context,flowId,
    $:id=>id==="job-flows"?panel:undefined,
    ensure:async requested=>assert.deepEqual([...requested].sort(),ids.flat().sort()),
    lineColor:id=>id===flowId(focus,measure)?color:undefined
  });
  assert.equal(flows.kind,"lines");
  assert.equal(flows.format,measure==="rate"?"percent":"count");
  assert.deepEqual(frameIds(flows),ids);
  const active=checkFocus(flows,flowId(focus,measure));
  for(const {series,unit} of flows.frames){
    assert.match(unit,measure==="rate"?/%/:/thousands/i);
    assert(series.every(s=>s.color));
    assert.equal(new Set(series.map(s=>s.color.toLowerCase())).size,series.length);
  }
  assert.equal(active.series.find(s=>s.id===flowId(focus,measure)).color,color);
}

// A missing observation in one index must leave its partner on the same calendar.
const families=[["cpi","core_cpi"],["pce","core_pce"]];
const indexes=families.flat().map((value,i)=>({value,text:["CPI","Core CPI","PCE","Core PCE"][i]}));
for(const [weight,cut,rate,focus] of [
  ["equal","6","monthly","core_pce"],["weighted","3","reported","core_cpi"],
  ["weighted","1,2,3,4,5,6","reported","pce"],["equal","1,2,3,4,5,6","reported","core_cpi"],
  ["equal","1,5","monthly","pce"],["weighted","2,4,6","monthly","core_pce"]
]){
  const menu={"band-index":{value:focus,options:indexes},"band-view":{value:"above"},
    "band-cut-control":{hidden:true},"band-cut":{value:cut},"band-weight":{value:weight},
    "inflation-bands":{shareRate:rate}};
  const cuts=cut.split(",");
  const shareId=(key,threshold)=>"above_"+key+"_"+weight+"_"+threshold;
  const ids=families.flatMap(group=>cuts.map(threshold=>group.map(key=>shareId(key,threshold))));
  const readings=new Map(ids.flat().map((id,i)=>[id,{
    monthly:[10+i,i%2?null:20+i,30+i],reported:[40+i,i%2?50+i:null,60+i]
  }]));
  const deck=await slides("breadth",{...context,$:id=>menu[id],
    range:{...context.range,followLatest:true},
    ensure:async requested=>assert.deepEqual([...requested].sort(),ids.flat().sort()),
    find:id=>({through:"2025-11",rates:readings.get(id)})
  });
  assert.equal(deck.kind,"lines");
  assert.equal(deck.compare,true);
  assert.deepEqual(frameIds(deck),ids);
  checkFocus(deck,shareId(focus,cuts[0]));
  assert.equal(new Set(deck.frames.map(f=>f.name)).size,ids.length);
  for(const [i,slide] of deck.frames.entries()){
    assert.deepEqual(slide.series.map(s=>s.label),["Headline","Core"]);
    assert.equal(slide.note,weight==="equal"?"Equal weights":"Expenditure weights");
    if(cuts.length===1)assert(slide.unit.includes(cut+"%"));
    else assert(slide.name.includes("above "+cuts[i%cuts.length]+"%"));
    assert(slide.unit.includes(rate==="monthly"?"1m ann.":"12m"));
    assert.deepEqual(slide.dates,["2025-09","2025-10","2025-11"]);
    for(const part of slide.series)assert.deepEqual(part.values,readings.get(part.id)[rate]);
  }
}

// Fourteen months cross a year boundary. The path ends at the latest quote,
// while the WTI window ends at the selected historical observation.
const month=i=>new Date(Date.UTC(2024,11+i,1)).toISOString().slice(0,7);
const months=Array.from({length:14},(_,i)=>month(i));
const paths=months.map((m,i)=>[m+"-26",...Array.from({length:10},(_,j)=>j===4?null:i+j/10)]);
const oilRows=months.map((m,i)=>({
  asOf:m+"-06",workbook:true,
  points:Array.from({length:8},(_,j)=>[month(i+j+1),60+i+j/10]).slice(i%2)
}));
function checkCurves(deck,expected,focus,labels,count){
  assert.equal(deck.kind,"curve");
  assert.equal(deck.frames.length,count);
  assert.deepEqual(frameIds(deck).flat(),expected.map(s=>s.id));
  checkFocus(deck,focus);
  assert.deepEqual(deck.frames.flatMap(f=>f.series.map(s=>s.values)),expected.map(s=>s.values));
  for(const slide of deck.frames){
    assert(slide.series.length>=(expected.length===2?1:2) && slide.series.length<=3);
    assert.deepEqual(slide.labels,labels);
  }
}
for(const [size,count] of [[2,2],[4,2],[7,3],[12,4],[14,4]]){
  const quotes=paths.slice(0,size);
  const daily=quotes.flatMap(r=>[row(r[0].slice(0,7)+"-03",99),r]);
  const ratesDeck=await slides("path",{presetFile:async()=>({daily})});
  const expectedRates=quotes.slice(-12).map(([id,...values])=>({id,values}));
  checkCurves(ratesDeck,expectedRates,quotes.at(-1)[0],
    ["0–1y","1–2y","2–3y","3–4y","4–5y","5–6y","6–7y","7–8y","8–9y","9–10y"],count);
  assert(ratesDeck.frames.every(f=>f.step===true));

  const rows=oilRows.slice(0,size);
  const focus=rows[size===14?12:Math.floor(size/2)].asOf;
  const oil=await slides("oil",{view:{model:{date:focus}},
    presetFile:async()=>({...rows.at(-1),history:rows.slice(0,-1).reverse()})});
  // Odd-indexed rows start with the second delivery. Keep the missing 1M slot.
  const expectedOil=(size===14?rows.slice(1,13):rows).map(({asOf,points})=>({
    id:asOf,values:[...Array(8-points.length).fill(null),...points.map(p=>p[1])]
  }));
  checkCurves(oil,expectedOil,focus,["1M","2M","3M","4M","5M","6M","7M","8M"],count);
}
console.log("Slideshow scales, live readings, benchmarks, grouped flows, breadth and monthly curves passed.");
