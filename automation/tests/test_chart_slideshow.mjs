import assert from "node:assert/strict";
import {fixedScale,stackReading,transitionScale} from "../../assets/chart-slideshow.mjs";
import * as engine from "../../assets/briefing-charts.mjs";
import {slides} from "../../assets/slideshow-data.mjs";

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
  "band-cut":{value:"4"},"band-view":{value:"bands"},"inflation-bands":{shareRate:"monthly"}};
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
assert.deepEqual(bands.frames[1].values,[6,null,18]);
assert.deepEqual(bands.frames[0].series.map(s=>s.color),context.inflationBandColors);
controls["band-view"].value="above";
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
  {id:"component",rates:{reported:[null,null,.75]}}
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

// Scrubbing away from the latest reading must update the live description.
const frame=timing.frames[0];
const gap=stackReading(frame,0);
assert.equal(gap.note,"Breakdown unavailable");
assert.match(gap.description,/Sep 2025 · 2\.39% · Breakdown unavailable/);
assert.match(gap.description,/Months 1–3 —/);
assert.doesNotMatch(gap.description,/0\.75/);
assert.match(stackReading(frame,1).description,/Oct 2025 · —/);
const latest=stackReading(frame,frame.end);
assert.match(latest.description,/Nov 2025 · 3\.00% · Months 1–3 are most recent/);
assert.match(latest.description,/Months 1–3 0\.75/);
assert.doesNotMatch(latest.description,/unavailable/);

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
for(const [weight,cut,rate,focus] of [["equal","6","monthly","core_pce"],["weighted","3","reported","core_cpi"]]){
  const menu={"band-index":{value:focus,options:indexes},"band-view":{value:"above"},
    "band-cut-control":{hidden:true},"band-cut":{value:cut},"band-weight":{value:weight},
    "inflation-bands":{shareRate:rate}};
  const shareId=key=>"above_"+key+"_"+weight+"_"+cut;
  const ids=families.map(group=>group.map(shareId));
  const readings=new Map(ids.flat().map((id,i)=>[id,{
    monthly:[10+i,i%2?null:20+i,30+i],reported:[40+i,i%2?50+i:null,60+i]
  }]));
  const deck=await slides("breadth",{...context,$:id=>menu[id],
    range:{...context.range,followLatest:true},
    ensure:async requested=>assert.deepEqual([...requested].sort(),ids.flat().sort()),
    find:id=>({through:"2025-11",rates:readings.get(id)})
  });
  assert.equal(deck.kind,"lines");
  assert.deepEqual(frameIds(deck),ids);
  checkFocus(deck,shareId(focus));
  for(const slide of deck.frames){
    assert.equal(slide.note,weight==="equal"?"Equal weights":"Expenditure weights");
    assert(slide.unit.includes(cut+"%"));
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
