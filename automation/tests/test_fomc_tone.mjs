import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fomcConfig,fomcModel,fomcRows} from "../../assets/fomc-tone.mjs";

const raw=JSON.parse(readFileSync(new URL("../../assets/fomc-tone.json",import.meta.url)));
const model=fomcModel({},raw);
assert.equal(model.title,"FOMC Minutes Tone");
assert.ok(model.rows.length>=272);
assert.equal(model.index,raw.length-1);
const csv=fomcRows(model);
assert.equal(csv.length,raw.length+1);
assert.deepEqual(csv[272].slice(0,5),["2026-12-30","2026-12-09",60,32,8]);
assert.equal(csv[1][0],"1993-03-26");
for(const [i,r] of raw.entries()) {
  const [,meeting,value,h,d]=csv[i+1];
  assert.equal(meeting,r.meeting);
  assert.ok(value>=-100 && value<=100);
  assert.ok(Math.abs(value-(200*h/(h+d)-100))<1e-6);
  assert.equal(r.release,model.rows[i].release);
}
for(const years of [5,10,20]) {
  const sub=fomcModel({years},raw);
  assert.ok(sub.rows.length<raw.length);
  assert.equal(sub.date,model.date);
  assert.equal(fomcConfig(sub,true).data.datasets[0].data.length,sub.rows.length);
  assert.equal(fomcModel({years,release:sub.rows[0].release},raw).index,0);
}
assert.throws(()=>fomcModel({},[]));
assert.throws(()=>fomcModel({},[raw[1],raw[0]]));
assert.throws(()=>fomcModel({},[{...raw[0],h:999}]));
assert.equal(model.document,"minutes");
assert.equal(csv[0].at(-1),"Minutes");
assert.throws(()=>fomcModel({},[{...raw[0],h:0,d:0,pairs:[]}]));

const statements={document:"statements"};
const releases=JSON.parse(readFileSync(new URL("../../assets/fomc-statements.json",import.meta.url)));
const history=fomcModel(statements,releases);
assert.equal(history.document,"statements");
assert.equal(history.title,"FOMC Statement Tone");
assert.equal(history.index,releases.length-1);
const rows=fomcRows(history);
assert.equal(rows[0].at(-1),"Statement");
assert.equal(rows.length,releases.length+1);
for(const [i,r] of releases.entries()) {
  const total=r.h+r.d;
  assert.deepEqual(rows[i+1],[r.release,r.meeting,total?Number((100*(r.h-r.d)/total).toFixed(6)):"",r.h,r.d,r.source]);
}
const dec=history.rows.find(r=>r.release==="2026-12-09");
assert.deepEqual([dec.h,dec.d,dec.value],[3,0,100]);
assert.equal(fomcModel({...statements,meeting:raw[0].meeting},releases).index,0);
const meeting=raw.at(-2).meeting;
for (const [command,h] of [[statements,releases],[{},raw]]) {
  const sub=fomcModel({...command,meeting,years:5},h);
  assert.equal(sub.rows[sub.index].meeting,meeting);
  assert.equal(sub.years,5);
  assert.ok(sub.rows.length<h.length);
}
// A statement can appear the following day. Zero matches leave a gap, while
// a positive count on each side in equal numbers gives a true zero.
const gap={...dec,meeting:"2020-03-02",release:"2020-03-03",h:0,d:0,pairs:[]};
const balanced={...dec,h:1,d:1,pairs:[["inflation","high",1],["inflation","low",-1]]};
const example=fomcModel({...statements,meeting:"2020-03-15"},[gap,balanced]);
assert.equal(example.index,0);
assert.deepEqual(example.rows.map(r=>r.value),[null,0]);
assert.deepEqual(fomcRows(example).slice(1).map(r=>r[2]),["",0]);
for (const exporting of [true,false]) {
  const dataset=fomcConfig(example,exporting).data.datasets[0];
  assert.equal(dataset.spanGaps,false);
  assert.deepEqual(dataset.data[0],{x:Date.parse(gap.release),y:null});
  assert.equal(dataset.data[1].y,0);
}
assert.throws(()=>fomcModel({},[dec]));
assert.throws(()=>fomcModel(statements,[{...gap,release:"2020-03-01"}]));
assert.throws(()=>fomcModel(statements,[{...gap,release:"2020-02-31"}]));
assert.throws(()=>fomcModel(statements,[{...gap,pairs:[["inflation","high",0]]}]));
assert.throws(()=>fomcModel(statements,[{...dec,d:999}]));
console.log("Verified FOMC minutes and statement scores, date ranges, gaps and exports.");
