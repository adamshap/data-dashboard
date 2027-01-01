import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {fomcConfig,fomcModel,fomcRows,nextSpeaker} from "../../assets/fomc-tone.mjs";

// Match fomc_ai.vintage for the flat Fed document fields and pair arrays.
function vintage(doc) {
  const canonical=JSON.stringify(doc,Object.keys(doc).sort()).replace(/[\u007f-\uffff]/g,
    c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0"));
  return createHash("sha256").update(canonical).digest("hex");
}
assert.equal(vintage({pairs:[["rate","higher",1]],meeting:"2031-01-01"}),"26bf4a550550a6cd84f897ec9de582417317b2380f0968e5a7740e03648c3344");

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
assert.equal(ballots.length,272);
assert.equal(ballots.at(-1).release,"2026-12-30");
assert.equal(ballots[4].votes.reduce((s,v)=>s+v,0),5);
assert.equal(ballots.at(-1).votes.reduce((s,v)=>s+v,0),12);
for (const [i,r] of ballots.entries()) {
  const {meeting,release,source}=raw[i];
  assert.deepEqual([r.meeting,r.release,r.source],[meeting,release,source]);
  assert.equal(r.votes.length,6);
  assert.ok(r.votes.every(v=>Number.isInteger(v) && Math.abs(v)<=2));
}
assert.throws(()=>fomcModel({toneMethod:"readers"},ballots));
assert.equal(fomcModel({toneMethod:"readers"},raw).method,"apel");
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
  const metadata=({meeting,release,source,chair,preliminary})=>[meeting,release,source,chair,preliminary];
  assert.deepEqual(rows.map(metadata),docs.map(metadata),source+" AI coverage or vintage mismatch");
  const request={toneSource:source,toneMethod:"auto"};
  const ai=fomcModel(request,rows);
  assert.ok(ai.ai && ai.method==="auto");
  assert.equal(ai.documentType,source);
  assert.ok(ai.rows.length>=expected);
  const csv=fomcRows(ai);
  assert.equal(csv.length,rows.length+1);
  for (const [i,r] of rows.entries()) {
    const ref=docs.find(d=>d.meeting===r.meeting);
    assert.equal(ref.source,r.source);
    if ("vintage" in r) assert.equal(r.vintage,vintage(ref),source+" changed dictionary record "+r.meeting);
    if (r.focus) {
      assert.ok(r.excerpts[r.focus.index] && !r.excerpts[r.focus.index].includes("?"));
      if (r.focus.topic.startsWith("no")) assert.equal(r.parts[1],0);
      else assert.ok(r.value*r.parts[1]>0);
    }
    assert.deepEqual(csv[i+1],[ref.release || ref.meeting,ref.chair || ref.meeting,r.value,...r.parts,r.source]);
    assert.ok(Math.abs(r.value-Math.max(-2,Math.min(2,r.parts.reduce((a,b)=>a+b,0))))<1e-6);
  }
  assert.equal(fomcConfig(ai,true).options.scales.y.max,2);
  assert.equal(fomcModel({...request,years:5},rows).date,ai.date);
  assert.throws(()=>fomcModel(request,docs));
  assert.throws(()=>fomcModel(request,[{...rows[0],parts:[]}]));
  assert.throws(()=>fomcModel(request,[{...rows[0],value:3}]));
  assert.throws(()=>fomcModel(request,[{...rows[0],excerpts:[]}]));
  assert.throws(()=>fomcModel(request,[{...rows[0],focus:{index:7,topic:"rates"}}]));
}
assert.equal(model.showChairChanges,true);
assert.deepEqual(model.chairChanges.map(c=>c.name),["Bernanke","Yellen","Powell","Warsh"]);
assert.deepEqual(talks.chairChanges.map(c=>c.start),["2014-02-03","2018-02-05","2026-05-22"]);
assert.deepEqual(fomcModel({...pressRequest,years:5},press.slice(0,97)).chairChanges,[{name:"Warsh",start:"2026-05-22"}]);
for (const [request,history] of [[{},raw],[pressRequest,press],[statementRequest,statements],[{toneMethod:"auto"},JSON.parse(readFileSync(new URL("../../assets/fomc-ai-minutes.json",import.meta.url)))]]) {
  const visible=fomcModel(request,history);
  assert.equal(visible.ai,request.toneMethod==="auto");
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
const speechDocs=JSON.parse(readFileSync(new URL("../../assets/fomc-speeches.json",import.meta.url)));
const speechAI=JSON.parse(readFileSync(new URL("../../assets/fomc-ai-speeches.json",import.meta.url)));
const speechRequest={toneSource:"speech"};
const allSpeeches=fomcModel({...speechRequest,years:0},speechDocs);
assert.equal(allSpeeches.rows.length,speechDocs.length);
assert.equal(new Set(speechDocs.map(r=>r.bank)).size,13);
assert.deepEqual(speechAI.map(key=>key.source),speechDocs.map(key=>key.source));
for (const toneMethod of ["apel","auto"]) {
  const history=toneMethod==="apel"?speechDocs:speechAI;
  const recent=fomcModel({...speechRequest,toneMethod},history);
  assert.equal(recent.rows.length,30);
  assert.equal(recent.rows.at(-1).speaker,history.at(-1).speaker);
  const config=fomcConfig(recent), data=config.data.datasets[0].data;
  assert.equal(data.length,30);
  const csv=fomcRows(recent);
  recent.rows.forEach((r,i)=>{
    assert.equal(csv[i+1].at(-1),r.source);
    assert.equal(csv[i+1][1],r.speaker);
    assert.equal(csv[i+1][4],r.value??"");
    assert.ok(config.options.plugins.tooltip.callbacks.title([{dataIndex:i}]).join(" ").includes(r.speaker));
    if (i) assert.ok(data[i].x>data[i-1].x);
  });
  for (const bank of new Set(history.map(r=>r.bank))) {
    const m=fomcModel({...speechRequest,toneMethod,speechFilter:bank},history);
    assert.deepEqual(m.rows.map(r=>r.source),history.filter(r=>r.bank===bank).slice(-30).map(r=>r.source));
    assert.ok(m.title.includes(bank));
  }
  const presidents=fomcModel({...speechRequest,toneMethod,speechFilter:"presidents",years:0},history);
  assert.equal(new Set(presidents.rows.map(r=>r.bank)).size,12);
  assert.ok(!presidents.rows.some(r=>r.bank==="Board of Governors"));
  const daly=fomcModel({...speechRequest,toneMethod,speechFilter:"Mary Daly",years:0},history);
  assert.ok(daly.rows.every(r=>r.speaker==="Mary Daly"));
  assert.ok(daly.rows.some(r=>r.meeting==="2026-11-12" && r.transcript));
  assert.equal(daly.rows.filter(r=>r.meeting==="2026-04-08").length,1);
  assert.throws(()=>fomcModel({...speechRequest,toneMethod,speechFilter:"Invalid"},history));
  const twins=history.filter(r=>r.meeting==="2026-11-19");
  assert.ok(twins.length>=2);
  for (const row of twins) {
    const m=fomcModel({...speechRequest,toneMethod,years:0,release:row.source},history);
    assert.equal(m.rows[m.index].source,row.source);
  }
  assert.throws(()=>fomcModel({...speechRequest,toneMethod},[history[0],history[0]]));
  assert.throws(()=>fomcModel({...speechRequest,toneMethod},[{...history[0],bank:"Unknown"}]));
}
// Release dates differ from meeting dates. Neither coerce missing scores to
// zero nor collapse a press conference and a statement on the same day.
{
  const files={minutes:raw,statement:statements,press};
  const cmd={toneCompare:["minutes","statement","press"],years:5};
  const m=fomcModel(cmd,files), csv=fomcRows(m);
  assert.equal(m.series.length,3);
  assert.equal(new Set(m.rows.map(r=>r.comparisonKey)).size,m.rows.length);
  assert.ok(m.rows.some((r,i)=>m.rows[i-1]?.release===r.release));
  assert.ok(m.series[0].rows.every(r=>r.meeting<r.release));
  for (const exporting of [false,true]) {
    const c=fomcConfig(m,exporting);
    assert.equal(c.type,"line");
    assert.equal(c.options.plugins.legend.display,exporting);
    assert.equal(new Set(c.data.datasets.map(d=>d.borderColor)).size,3);
    for (const [i,ds] of c.data.datasets.entries()) {
      assert.equal(ds.label,m.series[i].label);
      for (const [j,p] of ds.data.entries()) {
        const r=m.series[i].rows[j];
        assert.equal(p.x,Date.parse(r.release));
        assert.equal(p.y,r.value);
        assert.equal(m.rows[p.rowIndex],r);
        assert.equal(csv[p.rowIndex+1][2],p.y??"");
        assert.equal(csv[p.rowIndex+1].at(-1),r.source);
      }
    }
  }
  const key=m.series[1].rows[0].comparisonKey;
  const restored=fomcModel({...cmd,release:key},files);
  assert.equal(restored.rows[restored.index].comparisonKey,key);
  assert.throws(()=>fomcModel({...cmd,toneCompare:["press","press"]},files),/different/);
  assert.throws(()=>fomcModel({...cmd,toneCompare:["minutes","other"]},files),/different/);
  for (const [method,speech] of [["apel",speechDocs],["auto",speechAI]]) {
    const speakers=["Mary Daly","Beth Hammack"];
    const pair=fomcModel({toneCompare:speakers.map(n=>"speech:"+n),years:-1,toneMethod:method},{speech});
    assert.deepEqual(pair.series.map(s=>s.label),speakers);
    assert.ok(pair.series.every(s=>s.rows.length<=30 && s.rows.every(r=>r.speaker===s.label)));
    assert.equal(fomcConfig(pair).data.datasets[0].data[0].x,Date.parse(pair.series[0].rows[0].meeting));
    assert.equal(pair.method,method);
  }
}
const event={bank:"Chicago",day:"2027-01-13",start:"2027-01-13T16:00:00Z",speaker:"Austan Goolsbee",
  source:"https://www.chicagofed.org/publications/speeches/2027/jan-13-wba-midwest-economic",title:"Forum"};
assert.equal(nextSpeaker([event],Date.parse(event.start)-1),event);
assert.equal(nextSpeaker([event],Date.parse(event.start)),undefined);
assert.equal(nextSpeaker([{...event,source:"https://www.chicagofed.org.example.org/"}],0),undefined);
assert.equal(nextSpeaker([{...event,start:null}],Date.parse(event.start)),undefined);
console.log("Verified FOMC dictionary, AI scores, quotes, Chair dates, bars, lines and exports.");
