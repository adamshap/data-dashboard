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
const ballots=JSON.parse(readFileSync(new URL("../../assets/fomc-readers.json",import.meta.url)));
const readerRequest={toneMethod:"readers"};
const panel=fomcModel(readerRequest,ballots);
assert.ok(panel.ai && !panel.press);
assert.equal(panel.rows.length,272);
assert.equal(panel.date,"2026-12-30");
assert.equal(panel.rows[4].release,"1993-09-24");
assert.equal(panel.rows[4].value,5/6);
assert.equal(panel.rows.at(-1).value,2);
const panelCsv=fomcRows(panel);
assert.equal(panelCsv.length,ballots.length+1);
for (const [i,r] of ballots.entries()) {
  const {meeting,release,source}=raw[i];
  const score=r.votes.reduce((s,v)=>s+v,0)/6;
  assert.equal(panel.rows[i].value,score);
  assert.deepEqual(panelCsv[i+1],[release,meeting,score,...r.votes,source]);
}
assert.equal(fomcModel({...readerRequest,...pressRequest},press).ai,false);
assert.throws(()=>fomcModel(readerRequest,raw));
assert.throws(()=>fomcModel({},ballots));
for(const votes of [[],[1,1,1,1,1],[0,0,0,0,0,3],[1,0,0,0,0,0.5]]) {
  assert.throws(()=>fomcModel(readerRequest,[{...ballots[0],votes}]),/six AI ratings/);
}
const recent=fomcModel({...readerRequest,years:5},ballots);
assert.ok(recent.rows.length<ballots.length && recent.date===panel.date);
assert.deepEqual(fomcConfig(panel).options.plugins.tooltip.callbacks.label({dataIndex:4}),["Hawkish +0.83","Average of 6 AI readers"]);
const statements=JSON.parse(readFileSync(new URL("../../assets/fomc-statements.json",import.meta.url)));
const statementRequest={toneSource:"statement"};
const releases=fomcModel(statementRequest,statements);
assert.equal(releases.statement,true);
assert.ok(releases.rows.length>=176);
assert.equal(releases.title,"FOMC Statement Tone");
assert.equal(releases.rows[0].release,"2006-01-31");
assert.equal(releases.rows.find(r=>r.meeting==="2020-03-03").value,null);
assert.equal(fomcRows(releases).find(r=>r[0]==="2020-03-03")[1],"");
assert.throws(()=>fomcModel(statementRequest,press));
assert.throws(()=>fomcModel(statementRequest,[{...statements[0],source:statements[1].source}]));
for (const [source,docs,expected] of [["minutes",raw,272],["press",press,97],["statement",statements,176]]) {
  const rows=JSON.parse(readFileSync(new URL("../../assets/fomc-ai-"+source+".json",import.meta.url)));
  const request={toneSource:source,toneMethod:"auto"};
  const ai=fomcModel(request,rows);
  assert.ok(ai.automated && !ai.archive && ai.ai);
  assert.equal(ai.documentType,source);
  assert.ok(ai.rows.length>=expected);
  const csv=fomcRows(ai);
  assert.equal(csv.length,rows.length+1);
  for (const [i,r] of rows.entries()) {
    const ref=docs.find(d=>d.meeting===r.meeting);
    assert.equal(ref.source,r.source);
    assert.deepEqual(csv[i+1],[ref.release || ref.meeting,ref.chair || ref.meeting,r.value,...r.parts,r.source]);
    assert.ok(Math.abs(r.value-Math.max(-2,Math.min(2,r.parts.reduce((a,b)=>a+b,0))))<1e-6);
  }
  assert.equal(fomcConfig(ai,true).options.scales.y.max,2);
  assert.equal(fomcModel({...request,years:5},rows).date,ai.date);
  assert.throws(()=>fomcModel(request,docs));
  assert.throws(()=>fomcModel(request,[{...rows[0],parts:[]}]));
  assert.throws(()=>fomcModel(request,[{...rows[0],value:3}]));
  assert.throws(()=>fomcModel(request,[{...rows[0],excerpts:[]}]));
}
assert.equal(model.showChairChanges,true);
assert.deepEqual(model.chairChanges.map(c=>c.name),["Bernanke","Yellen","Powell","Warsh"]);
assert.deepEqual(talks.chairChanges.map(c=>c.start),["2014-02-03","2018-02-05","2026-05-22"]);
assert.deepEqual(fomcModel({...pressRequest,years:5},press.slice(0,97)).chairChanges,[{name:"Warsh",start:"2026-05-22"}]);
for (const [request,history] of [[{},raw],[pressRequest,press],[readerRequest,ballots]]) {
  const visible=fomcModel(request,history);
  assert.equal(visible.ai,request===readerRequest);
  const hidden=fomcModel({...request,showChairChanges:false},history);
  assert.deepEqual(fomcRows(visible),fomcRows(hidden));
  for (const exporting of [false,true]) {
    const config=fomcConfig(visible,exporting);
    const plain=fomcConfig(hidden,exporting);
    assert.deepEqual(config.data.datasets[0].data,plain.data.datasets[0].data);
    assert.equal(config.type,"bar");
    assert.deepEqual(plain.plugins.map(p=>p.id),["fomcBars"]);
    assert.equal(config.options.scales.y.min,visible.ai?-2:-100);
    assert.equal(config.options.scales.y.max,visible.ai?2:100);
    const line=fomcConfig(fomcModel({...request,toneStyle:"line"},history),exporting);
    assert.equal(line.type,"line");
    assert.deepEqual(line.plugins.map(p=>p.id),["fomcChairs"]);
    assert.deepEqual(line.data.datasets[0].data,config.data.datasets[0].data);
    assert.ok(config.options.layout.padding.top>plain.options.layout.padding.top);
    const stamps=[];
    const ctx={save(){},restore(){},measureText(){return {width:48}},fillText(){},
      setLineDash(){},beginPath(){},moveTo(){},lineTo(){},stroke(){}};
    config.plugins[0].beforeDatasetsDraw({ctx,width:300,chartArea:{top:50,bottom:200},
      scales:{x:{getPixelForValue(ms){stamps.push(ms);return stamps.length*60;}}}});
    assert.deepEqual(stamps,visible.chairChanges.map(c=>Date.parse(c.start)));
  }
}
console.log("Verified FOMC dictionary and six-reader scores, Chair dates, bars, lines and exports.");
