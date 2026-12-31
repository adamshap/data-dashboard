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
const press=JSON.parse(readFileSync(new URL("../../assets/fomc-press.json",import.meta.url)));
const pressRequest={toneSource:"press"};
const talks=fomcModel(pressRequest,press);
assert.ok(talks.press && talks.rows.length>=97);
assert.equal(talks.title,"Press Conference Tone");
const transcriptRows=fomcRows(talks);
assert.deepEqual(transcriptRows[1].slice(0,5),["2011-04-27","Bernanke",-30,21,39]);
assert.deepEqual(transcriptRows[97].slice(0,5),["2026-12-09","Warsh",0,11,11]);
for (const [i,r] of press.entries()) {
  const [date,chair,value,h,d,url]=transcriptRows[i+1];
  assert.deepEqual([date,chair,h,d,url],[r.meeting,r.chair,r.h,r.d,r.source]);
  assert.equal(talks.rows[i].release,r.meeting);
  assert.ok(Math.abs(value-100*(h-d)/(h+d))<1e-6);
}
assert.equal(fomcConfig(talks,true).data.datasets[0].data[0].x,Date.parse("2011-04-27"));
assert.equal(fomcModel({...pressRequest,years:5},press).date,talks.date);
assert.throws(()=>fomcModel(pressRequest,raw));
assert.throws(()=>fomcModel({},press));
assert.throws(()=>fomcModel(pressRequest,[{...press[0],source:press[1].source}]));
assert.equal(model.showChairChanges,true);
assert.deepEqual(model.chairChanges.map(c=>c.name),["Bernanke","Yellen","Powell","Warsh"]);
assert.deepEqual(talks.chairChanges.map(c=>c.start),["2014-02-03","2018-02-05","2026-05-22"]);
assert.deepEqual(fomcModel({...pressRequest,years:5},press.slice(0,97)).chairChanges,[{name:"Warsh",start:"2026-05-22"}]);
for (const [request,history] of [[{},raw],[pressRequest,press]]) {
  const visible=fomcModel(request,history);
  const hidden=fomcModel({...request,showChairChanges:false},history);
  assert.deepEqual(fomcRows(visible),fomcRows(hidden));
  for (const exporting of [false,true]) {
    const config=fomcConfig(visible,exporting);
    const plain=fomcConfig(hidden,exporting);
    assert.deepEqual(config.data.datasets[0].data,plain.data.datasets[0].data);
    assert.equal(plain.plugins.length,0);
    assert.ok(config.options.layout.padding.top>plain.options.layout.padding.top);
    const stamps=[];
    const ctx={save(){},restore(){},measureText(){return {width:48}},fillText(){},
      setLineDash(){},beginPath(){},moveTo(){},lineTo(){},stroke(){}};
    config.plugins[0].beforeDatasetsDraw({ctx,width:300,chartArea:{top:50,bottom:200},
      scales:{x:{getPixelForValue(ms){stamps.push(ms);return stamps.length*60;}}}});
    assert.deepEqual(stamps,visible.chairChanges.map(c=>Date.parse(c.start)));
  }
}
console.log("Verified FOMC scores, Chair dates, controls and exports.");
