// Additive discovery only. The release and fixed stress suites never import this file.
import {everyday} from './everyday_requests.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import parser from '../../assets/chart-command-parser.mjs';
import {original, families, chartLabels, residualization} from './stress_chart_genie.mjs';
import {variant, rewrite, catalogExpectation} from './request_variants.mjs';
import * as first from './check_interactions.mjs';
import * as second from './check_interactions_round2.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
const shape = text => text.toLowerCase().replace(/\d+(?:\.\d+)?/g,'#').replace(/\s+/g,' ').trim();
const suites = [first,second];
const reviewed = JSON.parse(fs.readFileSync(new URL('./chart_genie_requests.json',import.meta.url)));
// Harvest only grammatical command openings, never copy a series or a date
// into the template. Newly reviewed requests automatically expand this pool.
const openings = [...new Set(reviewed.flatMap(({request})=>{
  const m = request.match(/^(?:(?:please|could you|would you|can you|could you please|can you please|would you mind|let me see|i would like to|i want to|give me a|could u|pls) )?(?:show me|show|display|graph of|chart of|graph|chart|plot|draw|pull up|bring up) (?=\S)/i);
  return m ? [m[0].toLowerCase()] : [];
}))].sort();
const read = file => JSON.parse(fs.readFileSync(file));
const write = (file,data) => fs.writeFileSync(file,JSON.stringify(data)+'\n');
function generator(seed) {
  let x = parseInt(hash(seed).slice(0,8),16) || 1;
  return n => {
    x ^= x<<13; x ^= x>>>17; x ^= x<<5;
    return Math.floor((x>>>0)/4294967296*n);
  };
}

// Compose command openings, verbs and endings independently. Keep the economic
// operands, order, rate, dates and quoted text from the original oracle.
export function mutate(text, pick, literal=false, allowVerb=true) {
  const verb = /^(?:(?:can you|could you|please) )?(?:show|plot|graph|chart|display)(?: me)? /i;
  if (allowVerb && !literal && verb.test(text) && !/["'=]/.test(text) && pick(3)!==0) {
    const lead = ['','please ','could you ','can you ','would you please '][pick(5)];
    const action = ['show','plot','graph','chart','display','show me'][pick(6)];
    const end = ['','?',' please','.'][pick(4)];
    const opening = openings.length && pick(2) ? openings[pick(openings.length)] : lead + action + ' ';
    const result = opening + text.replace(verb,'').replace(/[?.]$/,'') + end;
    if (result !== text) return {text:result, op:'rephrase'};
  }
  const options = [['spacing','  '+text.trim()+' ']];
  if (!literal && !/["'=]/.test(text)) {
    if (/^[a-z]+ /i.test(text)) options.push(['case',text.replace(/^[a-z]+/i,s=>s.toUpperCase())]);
    if (text.includes(' ')) options.push(['gap',text.replace(' ','   ')]);
    if (/\bversus\b/i.test(text)) options.push(['vs',text.replace(/\bversus\b/i,'vs')]);
    if (/\byear over year\b/i.test(text)) options.push(['yoy',text.replace(/\byear over year\b/i,'YoY')]);
    // Swaps only change the wording, not the rate, transformation or operands.
    const synonyms=[
      [/^add (?=.+)/i,'also add '],[/^remove /i,'drop '],
      [/\bvs\.? /i,'versus '],[/\bmonth over month\b/i,'MoM'],
      [/\bfrom (\d{4}) to (\d{4})\b/i,'between $1 and $2'],
      [/\bbetween (\d{4}) and (\d{4})\b/i,'from $1 to $2'],
      [/\bversus\b/i,'against'],[/^plot /i,'could you plot ']
    ];
    for (const [pattern,newText] of synonyms) {
      if (pattern.test(text)) options.push(['synonym',text.replace(pattern,newText)]);
    }
    if (/^show /i.test(text)) options.push(['transpose',text.replace(/^show /i,'shwo ')]);
  }
  const changed = options.filter(([,v])=>v!==text);
  const [op,result] = changed[pick(changed.length)] || ['spacing',' '+text];
  return {op,text:result};
}

function single(item) {
  if (item.expected) {
    // Catalog order changes as public providers add series. Preserve the
    // original IDs and dates rather than re-interpreting a saved row number.
    return raw => {
      const parts=parser.split(rewrite(raw.trim()));
      if (parts.length!==1) return 'split';
      const c=parser.parse(parts[0]), e=item.expected;
      const dates=c?.period?.[0]===e.from && c?.period?.[1]===e.to;
      const ok=e.ids ? c?.action==='guidedChart' && c.operation==='coverageComparison'
        && JSON.stringify(c.ids)===JSON.stringify(e.ids) :
        c?.action==='guidedChart' && c.operation==='plot' && c.id===e.id ||
        c?.action==='range' && (c.series==='['+e.id+']' || c.series?.toUpperCase()===e.code);
      return dates && ok ? null : c?.action || 'unrecognized';
    };
  }
  const spec = item.source==='general' ? original(item.index) : variant(item.index,original);
  if (spec.query!==item.base || spec.family!==item.family || spec.template!==item.template)
    return ()=>'blocked';
  return raw => {
    const text = spec.route==='standard' ? rewrite(raw.trim()) : raw.trim();
    const parts = spec.route==='standard' ? parser.split(text) : [text];
    if (parts.length!==1) return 'split';
    const result = spec.route==='chart labels' ? chartLabels(text) :
      spec.route==='residualization' ? residualization(text) : parser.parse(parts[0]);
    return result && spec.check(result) ? null : result?.action || 'unrecognized';
  };
}

function contextual(item) {
  const {check} = suites[item.suite];
  return text => {
    let state = item.suite===0 ? {} : false;
    for (const [i,row] of item.turns.entries()) {
      const current = {...row,text:rewrite((i===item.turn?text:row.text).trim())};
      if (!check(current,state)) return i===item.turn ? row.expect.kind : 'blocked';
      if (!item.suite) Object.assign(state,row.expect);
      else if (row.expect.kind==='scatter') state=true;
    }
    return null;
  };
}

function generate(slot,pick) {
  if (slot<16) {
    const index = slot<14 ? (400000+pick(3000000))*families.length+slot :
      slot===14 ? pick(204000) : 204000+pick(196000);
    const spec = slot<14 ? original(index) : variant(index,original);
    return {source:slot<14?'general':'catalog',slot,index,family:spec.family,
      template:spec.template,base:spec.query,...mutate(spec.query,pick,spec.route!=='standard',['plot','comparison','dated catalog codes'].includes(spec.family))};
  }
  const suite = slot<26 ? 0 : 1;
  const {turns,family} = suites[suite].conversation((300000+pick(4000000))*10+(slot-16)%10);
  const turn = pick(turns.length), base=turns[turn].text;
  return {source:'conversation',slot,suite,family,turn,turns:turns.slice(0,turn+1),
    template:turns[turn].expect.kind,base,...mutate(base,pick,/\b(title|label|caption|rename)\b/i.test(base),
      turn===0 && turns[turn].expect.kind==='plot')};
}

export function record(state,item,reason,day) {
  // Count distinct suspected defects, never the raw number of failed examples.
  const id = hash([item.source,item.family,item.template,item.op,shape(String(reason))]);
  if (state.bugs[id]) return false;
  if (item.source==='catalog') item.expected=catalogExpectation(item.index);
  state.bugs[id]={first:day,reason,item};
  return true;
}

function probe(item) {
  const evaluate = item.source==='conversation' ? contextual(item) : single(item);
  if (evaluate(item.base)!==null) return 'blocked';
  return evaluate(item.text);
}

function browser(items,site,dir) {
  if (!items.length) return [];
  const input=path.join(dir,'browser-input.json'), output=path.join(dir,'browser-output.json');
  const cases=items.flatMap(({row,text},i)=>[row.request,text].map((request,j)=>
    ({...row,request,group:'Discovery '+i+' '+j})));
  write(input,cases);
  fs.rmSync(output,{force:true});
  const run=spawnSync('python',[fileURLToPath(new URL('./check_chart_genie_requests.py',import.meta.url)),
    '--channel','chrome','--viewport','both','--site',site,'--cases',input,'--output',output],
    {stdio:'inherit',env:{...process.env,GITHUB_STEP_SUMMARY:''}});
  if (![0,1].includes(run.status) || !fs.existsSync(output)) throw Error('Incomplete browser run');
  const {counts,failures}=read(output);
  for (const device of ['desktop','mobile']) {
    if (Object.values(counts[device]).reduce((a,b)=>a+b,0)!==cases.length) throw Error('Partial browser run');
  }
  const failuresByCase=new Map(failures.map(f=>[f.category,f.problem]));
  return items.map((_,i)=>{
    if (failuresByCase.has('Discovery '+i+' 0')) return 'blocked';
    const error=failuresByCase.get('Discovery '+i+' 1');
    if (error && /browser error|timed? out|network|unavailable|loading/i.test(error)) return 'blocked';
    return error || null;
  });
}

export function run(dir,day,size,site) {
  const statePath=path.join(dir,'state.json');
  const state=fs.existsSync(statePath)?read(statePath):{bugs:{},recent:[],runs:[]};
  if (state.runs.some(row=>row.day===day)) return console.log('Already recorded',day);
  const pick=generator(day), recent=new Set(state.recent), fresh=new Set(), exact=new Set();
  const stats={day,revision:process.env.GITHUB_SHA||'local',tested:0,blocked:0,misses:0,
    newBugs:0,replayed:0,stillFailing:0,unverified:0,novel:0,byFamily:{}};
  const hot=[],humanHot=[],web=[],archived=[];
  stats.everyday={tested:0,misses:0,newBugs:0};
  stats.adaptive=0;
  for (const {item} of Object.values(state.bugs)) {
    if (item.source==='browser') {archived.push(item);continue;}
    const reason=probe(item);
    stats.replayed++;
    if (reason==='blocked') stats.unverified++;
    else if (reason) {stats.stillFailing++;(item.op==='everyday'?humanHot:hot).push(item.slot);}
  }
  function count(item,reason) {
    if (reason==='blocked') {stats.blocked++;return;}
    stats.tested++;
    const human=item.op==="everyday";
    if (human) stats.everyday.tested++;
    const row=stats.byFamily[item.family]??={tested:0,misses:0};
    row.tested++;
    if (reason) {
      row.misses++; stats.misses++;
      if (human) stats.everyday.misses++;
      if (record(state,item,reason,day)) {
        stats.newBugs++;
        if (human) stats.everyday.newBugs++;
      }
    }
  }
  function choose(factory) {
    let best=null, score=-1;
    for (let j=0;j<8;j++) {
      const item=factory();
      const id=hash([item.family,item.text,item.turns?.slice(0,-1),item.row?.setup]);
      if (exact.has(id)) continue;
      const signature=hash([item.family,item.op,shape(item.text)]);
      const rank=fresh.has(signature)?0:recent.has(signature)?1:2;
      if (rank>score) {best={id,item,signature};score=rank;}
      if (rank===2) break;
    }
    if (!best) return null;
    exact.add(best.id);fresh.add(best.signature);
    if (score===2) stats.novel++;
    return best.item;
  }
  // Guaranteed broad sweep, then reserve at most one quarter for active weak spots.
  for (let i=0;i<size;i++) {
    // Four everyday scenarios per stress probe. Cycle all 36 stress families.
    const targeted=i>=size*.75 && (humanHot.length>0 || hot.length>0);
    // When only one pool has misses, give it the entire adaptive budget.
    const human=targeted && (!humanHot.length || !hot.length) ? humanHot.length>0 : i%5!==0;
    const focus=human?humanHot:hot;
    if (targeted) stats.adaptive++;
    const slot=targeted ? focus[pick(focus.length)] : human ? 35+i%5 : (i/5)%36;
    for (let attempt=0;attempt<12;attempt++) {
      const item=human ? choose(()=>everyday(attempt ? 38+pick(2) : slot,pick)) ??
        choose(()=>everyday(38+pick(2),pick)) : choose(()=>generate(attempt ? pick(36) : slot,pick));
      if (!item) continue;
      const reason=probe(item);
      count(item,reason);
      if (reason!=='blocked') break;
    }
  }
  if (stats.tested!==size) throw Error('Incomplete discovery sample');
  if (site) {
    const groups=[...new Set(reviewed.map(r=>r.group))].sort();
    const weak=[];
    // Replay the browser library in bounded batches so it cannot starve fresh tests.
    const offset=state.cursor || 0;
    const batch=Array.from({length:Math.min(12,archived.length)},(_,i)=>archived[(offset+i)%archived.length]);
    state.cursor=archived.length ? (offset+batch.length)%archived.length : 0;
    stats.waiting=archived.length-batch.length;
    const results=browser(batch,site,dir);
    results.forEach((reason,i)=>{
      stats.replayed++;
      if (reason==='blocked') stats.unverified++;
      else if (reason) {stats.stillFailing++;weak.push(batch[i].family);}
    });
    for (let i=0;i<12;i++) {
      const family=i>=9 && weak.length ? weak[pick(weak.length)] :
        groups[(state.runs.length*9+i)%groups.length];
      const pool=reviewed.filter(r=>r.group===family);
      if (!pool.length) continue;
      const item=choose(()=>{
        const row=pool[pick(pool.length)];
        return {source:'browser',family,template:shape(row.request),row,base:row.request,
          ...mutate(row.request,pick,/\b(title|label|name|caption|annotate)\b/i.test(row.request),!row.setup && !!row.result?.series)};
      });
      if (item) web.push(item);
    }
    browser(web,site,dir).forEach((reason,i)=>count(web[i],reason));
  } else if (archived.length) throw Error('Browser required to replay archived requests');
  if (!stats.tested || stats.blocked>size/4) throw Error('Too many failed controls');
  stats.perMillion=+(stats.newBugs*1e6/stats.tested).toFixed(2);
  state.recent=[...recent,...fresh].slice(-30000);
  state.runs.push(stats);
  const human=stats.everyday;
  human.perMillion=human.tested ? +(human.newBugs*1e6/human.tested).toFixed(2) : null;
  write(statePath,state);
  const heading='# Chart Genie discovery\n\nNew unique failure signatures per million evaluated requests. Controls, blocked cases and replays are excluded. Each changed request counts once across viewports. Everyday tests use related economic series and conversational follow-ups. Other tests include stress mutations and browser checks. These are potential bugs, not confirmed root causes.\n\n';
  const table='Day (UTC) | Everyday tested | Everyday new per million | Other tested | Total tested | New | New per million | Misses | Blocked | Replayed | Still failing | Unverified | Pending browser replay\n---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:\n';
  const line=r=>[r.day,r.everyday?.tested??"-",r.everyday?.perMillion??"-",r.tested-(r.everyday?.tested||0),r.tested,r.newBugs,r.perMillion,r.misses,r.blocked,r.replayed,r.stillFailing,r.unverified,r.waiting||0].join(' | ')+'\n';
  const examples=Object.values(state.bugs).filter(b=>b.first===day).slice(0,20)
    .map(({item})=>'    '+JSON.stringify([item.family,item.base,item.text])).join('\n');
  fs.writeFileSync(path.join(dir,'README.md'),heading+table+state.runs.slice().reverse().map(line).join('')+
    '\n## Latest examples by family, original wording and changed wording\n\n'+(examples||'No new signatures today.')+'\n');
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,heading+table+line(stats));
  console.log(line(stats));
  return stats;
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  run(process.env.LEDGER,process.env.DISCOVERY_DAY||new Date().toISOString().slice(0,10),
      Number(process.env.DISCOVERY_SIZE||10000),process.env.DISCOVERY_SITE);
}
