import assert from "node:assert/strict";
import {fixedScale} from "../../assets/chart-slideshow.mjs";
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

const options=[{value:"pce",text:"PCE"},{value:"cpi",text:"CPI"}];
const controls={"band-index":{value:"cpi",options},"band-weight":{value:"equal"},
  "band-cut":{value:"4"},"band-view":{value:"bands"},"inflation-bands":{shareRate:"monthly"}};
const context={$:id=>controls[id],snapshot:{dates:["2025-09","2025-10","2025-11"]},
  range:{start:"2025-09",end:"2025-10",followLatest:true},isQuarterGrowthRate:()=>false,
  ensure:async ids=>assert(ids.every(id=>id.includes("_equal_"))),
  find:id=>({through:"2025-11",rates:{reported:[1,id.includes("_cpi_")?null:2,3],monthly:[7,null,9]}}),
  inflationBandColors:["a","b","c","d","e","f"]};
const bands=await slides("breadth",context);
assert.equal(bands.active,"cpi");
assert.deepEqual(bands.frames[1].values,[6,null,18]);
assert.deepEqual(bands.frames[0].series.map(s=>s.color),context.inflationBandColors);
controls["band-view"].value="above";
context.range.followLatest=false;
const shares=await slides("breadth",context);
assert.equal(shares.kind,"lines");
assert.deepEqual(shares.frames[0].values,[7,null]);
assert.match(shares.frames[0].unit,/4%/);

const row=(date,v)=>[date,...Array(10).fill(v)];
const path=await slides("path",{presetFile:async()=>({daily:[
  row("2026-02-12",3),row("2026-02-27",4),row("2026-03-18",3.5)
]})});
assert.deepEqual(path.frames.map(f=>f.key),["2026-02-27","2026-03-18"]);
assert.equal(path.active,"2026-03-18");
assert.equal(path.frames[0].values[9],4);
console.log("Slideshow scales, release gaps, view settings and monthly path snapshots passed.");
