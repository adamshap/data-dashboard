import assert from 'node:assert/strict';
import fs from 'node:fs';
import parser from '../../assets/chart-command-parser.mjs';
const {series}=JSON.parse(fs.readFileSync(new URL('../../financial-data.json',import.meta.url),'utf8'));
let correct=0,clarifications=0;
for(const row of series){
  const result=parser.parse('show '+row.name);
  if(result?.series==='['+row.id+']'||(row.id.startsWith('trade_balance_ex_gold')&&result?.action==='compare'&&result.series==='[bopgstb]'&&result.other==='['+row.id+']'))correct++;
  else if(result?.candidates?.includes(row.id))clarifications++;
  else assert.fail('Published finance series missing from canonical parser: '+row.id+' '+JSON.stringify(result));
}
for(const lead of ['show','plot','display','graph','chart']){
  const result=parser.complete(lead,{total:1,canAverage:true});
  const choice=result.choices.find(c=>c.endsWith('historical averages'));
  assert.equal(parser.parse(choice).action,'selectedAverages',choice);
  assert.ok(result.suffix.startsWith(' '),lead);
}
console.log({financeSeries:series.length,correct,clarifications,misses:0});
