import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {mutate,record,run} from './discover_requests.mjs';

test('mutations preserve the date, operands and quoted labels',()=>{
  const queries=new Set();
  for(let i=0;i<200;i++) {
    let n=i;
    const pick=max=>(n=(n*1664525+1013904223)>>>0)%max;
    const text=mutate('plot CPI versus PCE since 2012',pick).text;
    assert.match(text,/CPI\s+(?:vs|versus|against)\s+PCE\s+since\s+2012/);
    queries.add(text);
    assert.equal(mutate('set title to "CPI  3.5%"',pick,true).text.trim(),'set title to "CPI  3.5%"');
  }
  assert.ok(queries.size>10);
});

test('group equivalents without counting repeated failures as new',()=>{
  const state={bugs:{}};
  const item={source:'general',family:'plot',template:'show',op:'rephrase'};
  assert.ok(record(state,item,'miss 2004','a'));
  assert.equal(record(state,item,'miss 2011','b'),false);
  assert.ok(record(state,{...item,family:'scatter'},'miss 2011','b'));
  assert.equal(Object.keys(state.bugs).length,2);
});

test('reproduce a day, retain discoveries and allocate extra cases to failures',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'discovery-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const a=path.join(root,'a'),b=path.join(root,'b');
  for(const dir of [a,b]) fs.mkdirSync(dir);
  const day=run(a,'2026-12-18',360);
  assert.deepEqual(day,run(b,'2026-12-18',360));
  const read=dir=>JSON.parse(fs.readFileSync(path.join(dir,'state.json')));
  assert.deepEqual(read(a),read(b));
  assert.equal(run(a,'2026-12-18',360),undefined);
  assert.equal(day.tested,360);
  assert.equal(day.everyday.tested,288);
  assert.equal(day.everyday.perMillion,+(day.everyday.newBugs*1e6/288).toFixed(2));
  assert.equal(day.perMillion,+(day.newBugs*1e6/day.tested).toFixed(2));
  assert.ok(Object.keys(day.byFamily).length>=34);
  const old=read(a);
  const next=run(a,'2026-12-19',360);
  assert.equal(next.replayed,day.newBugs);
  assert.equal(next.adaptive,next.stillFailing?90:0);
  const current=read(a);
  assert.deepEqual(current.runs[0],day);
  assert.ok(current.recent.some(r=>!old.recent.includes(r)));
  for (const id of Object.keys(old.bugs)) assert.deepEqual(old.bugs[id],current.bugs[id]);
});
