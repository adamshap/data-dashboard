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
console.log("Verified FOMC minutes scores, date ranges and exports.");
