import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
const require=createRequire(import.meta.url);
const {conversation,catalog,aliases,key}=require('./interaction_cases.cjs');
const {default:parser}=await import(process.env.CHART_GENIE_PARSER?pathToFileURL(process.env.CHART_GENIE_PARSER):new URL('../../assets/chart-command-parser.mjs',import.meta.url));
const briefing=await import('../../assets/briefing-charts.mjs');
const app=fs.readFileSync(process.env.CHART_GENIE_APP_SOURCE || new URL('../../app.js',import.meta.url),'utf8');
const helper=vm.runInNewContext(fs.readFileSync(new URL('../../assets/chart-commands.js',import.meta.url),'utf8')+'\nChartCommands;');
const local=vm.runInNewContext(app.slice(app.indexOf('function preTrendRequest('),app.indexOf('async function showPreTrend('))+
  app.slice(app.indexOf('function commandBaseBounds('),app.indexOf('function editCumulativeBase('))+
  '\n({pretrend:preTrendRequest,cumulative:cumulativeBaseRequest});',{ChartCommands:helper});
const count=Number(process.argv[2]||2_500_000),output=process.argv[3];
if(!Number.isSafeInteger(count)||count<1)throw Error('Specify a conversation count');
const report={conversations:0,requests:count*4,correct:0,clarifications:0,misses:0,blocked:0,byFamily:{},failures:{}};
const cache=new Map(),seen=new Set(),digest=crypto.createHash('sha256'),began=Date.now();
const equivalent={pce_detail_price_1:'headline',cpi_detail_sa0:'cpi',pce_detail_price_374:'core',cpi_detail_sa0l1e:'core_cpi'};
const alternateNames={'2-year treasury':'treasury_2y','10-year treasury':'treasury_10y','30-year mortgage':'mortgage_rate_30y','job openings level':'jtsjol'};
const idOf=value=>equivalent[key(value)] || alternateNames[key(value)] || aliases.get(key(value).replace(/^detrended /,''));
const implicit=value=>!value || /^(?:this|it|this series|the series|current series|the current series|all series|both series)$/i.test(value);
function interpret(text){
 if(cache.has(text))return cache.get(text);
 const parts=parser.split(text),pretrend=local.pretrend(text),initialCumulative=local.cumulative(text,false),rebase=local.cumulative(text,true);
 const command=parser.parse(text),preset=briefing.parse(text),intent=helper.chartRequestIntent(command,text);
 const result={parts,pretrend,initialCumulative,rebase,command,preset,intent};cache.set(text,result);return result;
}
function check(row,state){
 const e=row.expect,r=interpret(row.text),c=r.command;
 if(e.kind==='pretrend')return r.parts.length===1 && r.pretrend && !r.pretrend.error &&
  JSON.stringify(r.pretrend.period)===JSON.stringify(e.period) && r.pretrend.method==='linear' &&
  (implicit(r.pretrend.series)||idOf(r.pretrend.series)===e.id) && (!e.derived||/^detrended /i.test(r.pretrend.series));
 if(e.kind==='rebase')return r.rebase?.action==='editCumulativeBase' && r.rebase.base===e.base;
 if(e.kind==='cumulative')return r.initialCumulative?.kind==='cumulativeGrowth' && r.initialCumulative.base===e.base ||
  c?.action==='anchoredPath' && c.kind==='cumulativeGrowth' && c.base===e.base && (implicit(c.series)||idOf(c.series)===e.id);
 if(e.kind==='preset')return r.preset?.kind==='headline' && r.preset.family==='pce';
 if(e.kind==='dated')return r.parts.length===1 && c?.period?.[0]===e.start && c.period[1]===null &&
   ((c.action==='guidedChart' && c.operation==='plot' && c.id===e.id) ||
    (c.action==='range' && idOf(c.series)===e.id));
 if(e.kind==='plot'){
  if(e.ids.length===1){
   // The generator groups explicit index names with their inflation aliases.
   // Require the published level and preserve any requested start date.
   const levelId=e.ids[0]==='headline' && /\bPCE price index\b/i.test(row.text) ? 'pce_detail_price_1' :
    e.ids[0]==='core_cpi' && /\bcore consumer price index\b/i.test(row.text) ? 'cpi_detail_sa0l1e' : null;
   if(levelId || (c?.action==='guidedChart' && c.operation==='plot')){
    if(c?.action!=='guidedChart' || c.operation!=='plot' || c.id!==(levelId || e.ids[0]))return false;
    if(levelId && c.rate!=='level')return false;
    return /since 2010/i.test(row.text) ? c.period?.[0]==='2010' && c.period[1]===null : !c.period;
   }
   if(c?.action==='industry' && c.sector==='nonfarm' && c.measure==='employment')return e.ids[0]==='payems';
   if(['pceBasket','cpiBasket'].includes(c?.action)&&c.exclude==='food and energy')return e.ids[0]===(c.action==='pceBasket'?'core':'core_cpi');
   return c?.action==='range' && idOf(c.series)===e.ids[0];
  }
  if(c?.action==='comparePriceBasis')return e.ids.includes('real_gdp')&&e.ids.includes('nominal_gdp');
  return c?.action==='compare' && !c.comparisonOperands?.some(op=>op.candidates) && JSON.stringify([idOf(c.series),idOf(c.other)].sort())===JSON.stringify([...e.ids].sort());
 }
 if(e.kind==='add'&&['pceBasket','cpiBasket'].includes(c?.action)&&c.exclude==='food and energy'&&c.addToChart)return e.id===(c.action==='pceBasket'?'core':'core_cpi');
 if(e.kind==='add')return ['select','addChartSeries','repeatChart'].includes(c?.action) && idOf(c.series)===e.id && r.intent==='add';
 if(e.kind==='detrend'&&c?.action==='removeTrend'&&c.trend==='linear')return true;
 if(e.kind==='detrend')return c?.action==='overlay' && c.kind==='detrend' && c.trend==='linear' && (implicit(c.series)||idOf(c.series)===e.id);
 if(e.kind==='style')return c?.action==='styleAll' && c.type===e.type;
 if(e.kind==='scatter'||e.kind==='scatterClarification')return c?.action==='scatterPlot' && !c.series && !c.other && !c.pairRequired;
 if(e.kind==='normalize')return c?.action==='anchoredPath' && c.kind==='normalizedIndex' && /^Jan(?:uary)? 2015$|^2015-01$/i.test(c.base) && implicit(c.series);
 if(e.kind==='window')return c?.action==='range' && !c.series && Number(c.years)===e.years;
 if(e.kind==='clarification')return ['clarifyChartEdit','clarifyChartType','clarifyChartSeries'].includes(c?.action);
 throw Error('Missing expectation '+e.kind);
}
export {conversation, check};
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
let n=0;
while(report.conversations<count){
 const item=conversation(n++),text=item.turns.map(t=>t.text).join('\n');
 const hash=crypto.createHash('sha256').update(text).digest().readBigUInt64LE();
 if(seen.has(hash))continue;seen.add(hash);report.conversations++;
 digest.update(JSON.stringify(item)+'\n');
 const stats=report.byFamily[item.family]||=( {correct:0,clarifications:0,misses:0,blocked:0});
 let failed=false;const state={};
 for(const [turn,row] of item.turns.entries()){
  if(failed){report.blocked++;stats.blocked++;continue;}
  if(check(row,state)){
   const clarification=['clarification','scatterClarification'].includes(row.expect.kind);
   report[clarification?'clarifications':'correct']++;stats[clarification?'clarifications':'correct']++;
   Object.assign(state,row.expect);
  }else{
   failed=true;report.misses++;stats.misses++;
   const actual=interpret(row.text),category=item.family+' / '+row.expect.kind+' / '+(actual.parts.length>1?'split':actual.command?.action||'unrecognized');
   const group=report.failures[category]||={count:0,examples:[]};group.count++;
   if(group.examples.length<8 && !group.examples.some(x=>x.text===row.text))group.examples.push({n:item.n,turn,text:row.text,expected:row.expect,actual,history:item.turns.map(t=>t.text)});
  }
 }
 if(report.conversations%100_000===0)console.log('Progress',report.conversations,'of',count,'conversations; misses',report.misses,'clarifications',report.clarifications);
}
report.distinctRequests=cache.size;report.duplicateConversationsSkipped=n-count;
report.cohortSha256=digest.digest('hex');report.seconds=(Date.now()-began)/1000;
if(output)fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({...report,failures:Object.fromEntries(Object.entries(report.failures).map(([name,r])=>[name,{count:r.count,examples:r.examples.slice(0,2).map(x=>x.text)}]))},null,2));
if(report.correct+report.clarifications+report.misses+report.blocked!==report.requests)throw Error('Turn accounting mismatch');
process.exitCode=report.misses?1:0;
}
