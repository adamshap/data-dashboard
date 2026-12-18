import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
const require=createRequire(import.meta.url);
const {conversation,catalog,aliases,key}=require('./interaction_round2_cases.cjs');
const {default:parser}=await import(process.env.CHART_GENIE_PARSER?pathToFileURL(process.env.CHART_GENIE_PARSER):new URL('../../assets/chart-command-parser.mjs',import.meta.url));
const app=fs.readFileSync(new URL('../../app.js',import.meta.url),'utf8');
const helper=vm.runInNewContext(fs.readFileSync(new URL('../../assets/chart-commands.js',import.meta.url),'utf8')+'\nChartCommands;');
const local=vm.runInNewContext(app.slice(app.indexOf('function residualizationRequest('),app.indexOf('function deriveResidualizedValues('))+
 app.slice(app.indexOf('const gridlineObject='),app.indexOf('function setChartGridlines('))+'\n({residual:residualizationRequest,grid:chartGridlineRequest});');
const scatter=vm.runInNewContext(fs.readFileSync(new URL('../../assets/scatter-edits.js',import.meta.url),'utf8')+'\nScatterEdits;');
const count=Number(process.argv[2]||2500000),output=process.argv[3];
const report={conversations:0,requests:count*4,correct:0,clarifications:0,misses:0,blocked:0,byFamily:{},failures:{}};
const equivalent={pce_detail_price_1:'headline',pce_detail_price_374:'core',cpi_detail_sa0:'cpi',cpi_detail_sa0l1e:'core_cpi',pce_detail_real_1:'real_pce'};
const idOf=s=>equivalent[key(s)]||aliases.get(key(s));
const implicit=s=>!s||/^(?:this|it|this series|the series|the current series|all series|both|both lines)$/i.test(s);
const cache=new Map(),utterances=new Set(),seen=new Set(),digest=crypto.createHash('sha256'),began=Date.now();
function read(text,inScatter=false){
 const cacheKey=Number(inScatter)+'/'+text;
 utterances.add(text);
 if(cache.has(cacheKey))return cache.get(cacheKey);
 const scatterEdit=inScatter&&scatter.parse(text);
 const resolvedAxis=scatterEdit?.action==='scatterAxisEdit'&&idOf(scatterEdit.series?.replace(/[!.?]+$/,''));
 const command=(!resolvedAxis&&helper.chartLabelRequest(text))||local.grid(text)||local.residual(text)||scatterEdit||parser.parse(text);
 const result={command,parts:parser.split(text)};cache.set(cacheKey,result);return result;
}
function check(row,inScatter){
 const e=row.expect,{command:c}=read(row.text,inScatter);if(!c)return false;
 if(e.kind==='plot'&&c.action==='guidedChart'&&c.operation==='plot')return e.ids.length===1&&c.id===e.ids[0]&&!c.period;
 if(e.kind==='plot'&&['cpiBasket','pceBasket'].includes(c.action)&&c.exclude==='food and energy')return e.ids.length===1&&e.ids[0]===(c.action==='cpiBasket'?'core_cpi':'core');
 if(e.kind==='plot')return e.ids.length===1 ? c.action==='range'&&idOf(c.series)===e.ids[0]:c.action==='compare'&&!c.comparisonOperands?.some(x=>x.candidates)&&JSON.stringify([idOf(c.series),idOf(c.other)].sort())===JSON.stringify([...e.ids].sort());
 if(e.kind==='add'&&['cpiBasket','pceBasket'].includes(c.action)&&c.addToChart&&c.exclude==='food and energy')return e.id===(c.action==='cpiBasket'?'core_cpi':'core');
 if(e.kind==='add')return ['select','addChartSeries','repeatChart'].includes(c.action)&&idOf(c.series)===e.id;
 if(e.kind==='growth')return c.action==='periodGrowth'&&c.window===e.window&&c.frequency===e.frequency&&c.annualize===e.annualize;
 if(e.kind==='annualize')return c.action==='annualizeChartGrowth'&&c.annualize===e.annualize;
 if(e.kind==='overlay')return c.action==='overlay'&&c.kind===e.analysis&&c.window===e.window&&c.frequency===e.frequency&&implicit(c.series);
 if(e.kind==='relative')return c.action==='overlay'&&c.kind==='relative'&&JSON.stringify(c.period)===JSON.stringify(e.period);
 if(e.kind==='residualize')return c.action==='residualize'&&idOf(c.series)===e.id&&/unemployment/.test(c.controls)&&/fed funds/.test(c.controls);
 if(e.kind==='text')return c.action==='chartText'&&c.key===e.key&&c.text===e.text;
 if(e.kind==='bounds')return c.action==='yAxisBounds'&&c.min===e.min&&c.max===e.max&&c.axis==='left';
 if(e.kind==='boundsReset')return c.action==='yAxisBounds'&&c.reset;
 if(e.kind==='font')return c.action==='axisTickFont'&&c.key===e.key&&c.size===e.size;
 if(e.kind==='scatter')return c.action==='scatterPlot'&&!c.pairRequired;
 if(e.kind==='scatterX')return ['scatterXAxis','scatterAxisEdit'].includes(c.action)&&(!c.axis||c.axis==='x')&&idOf(c.series)===e.id;
 if(e.kind==='regression')return c.action==='scatterRegression'&&c.regression&&(c.regressionDegree||1)===e.degree;
 if(e.kind==='dotTone')return c.action==='scatterDotColor'&&c.direction===e.direction;
 if(e.kind==='target')return c.action===(e.edit?'changeReference':'referenceLine')&&c.level===e.level&&(e.edit?c.targetOnly:c.target);
 if(e.kind==='grid')return c.action==='chartGridlines'&&c.hidden===e.hidden;
 if(e.kind==='remove')return c.action==='deselect'&&idOf(c.series)===e.id;
 if(e.kind==='undo')return c.action==='undoChart';
 throw Error('Unknown expectation '+e.kind);
}
export {conversation, check};
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
let n=0;
while(report.conversations<count){
 const item=conversation(n++),text=item.turns.map(x=>x.text).join('\n');
 const hash=crypto.createHash('sha256').update(text).digest().readBigUInt64LE();
 if(seen.has(hash))continue;seen.add(hash);report.conversations++;digest.update(JSON.stringify(item)+'\n');
 const stats=report.byFamily[item.family]||={correct:0,clarifications:0,misses:0,blocked:0};let failed=false,inScatter=false;
 for(const [turn,row]of item.turns.entries()){
  if(failed){report.blocked++;stats.blocked++;continue;}
  if(check(row,inScatter)){report.correct++;stats.correct++;if(row.expect.kind==='scatter')inScatter=true;}
  else{
   failed=true;report.misses++;stats.misses++;
   const actual=read(row.text,inScatter),group=item.family+' / '+row.expect.kind+' / '+(actual.command?.action||'unrecognized');
   const detail=report.failures[group]||={count:0,examples:[]};detail.count++;
   if(detail.examples.length<6&&!detail.examples.some(x=>x.text===row.text))detail.examples.push({n:item.n,turn,text:row.text,expected:row.expect,actual,history:item.turns.map(x=>x.text)});
  }
 }
 if(report.conversations%100000===0)console.log('Progress',report.conversations,'misses',report.misses);
}
report.distinctRequests=utterances.size;report.duplicateConversationsSkipped=n-count;report.cohortSha256=digest.digest('hex');report.seconds=(Date.now()-began)/1000;
if(output)fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({...report,failures:Object.fromEntries(Object.entries(report.failures).map(([k,v])=>[k,{count:v.count,examples:v.examples.slice(0,2).map(x=>x.text)}]))},null,2));
if(report.correct+report.clarifications+report.misses+report.blocked!==report.requests)throw Error('Accounting mismatch');
process.exitCode=report.misses?1:0;
}
