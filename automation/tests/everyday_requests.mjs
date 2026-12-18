// Select an economic question before selecting its wording. No visitor logs.
import {catalog} from './interaction_cases.cjs';
import {readFileSync} from 'node:fs';

const names=new Map(catalog.map(([id,label])=>[id,label]));
for (const [id,label] of Object.entries({
  treasury_10y:'10-year Treasury yield',treasury_2y:'2-year Treasury yield',
  mortgage_rate_30y:'30-year mortgage rate',commodity_wti:'WTI oil prices',
  unrate:'the unemployment rate',effective_fed_funds:'the fed funds rate',
  payems:'nonfarm payrolls'
})) names.set(id,label);

// Pairs share an economic interpretation. Repetition across pairs gives common
// inflation, employment and interest rate questions greater weight.
export const pairs=[
  ['cpi','core_cpi'],['headline','core'],['cpi','headline'],['core_cpi','core'],
  ['unrate','civpart'],['unrate','jtsjol'],['jtsjol','jtsqur'],['icsa','ccsa'],
  ['unrate','core_cpi'],['unrate','core'],['payems','industrial_production'],
  ['treasury_2y','treasury_10y'],['treasury_10y','mortgage_rate_30y'],
  ['effective_fed_funds','treasury_2y'],['effective_fed_funds','core'],
  ['housing_permits','housing_starts'],['mortgage_rate_30y','housing_starts'],
  ['industrial_production','capacity_utilization'],['real_gdp','real_pce'],
  ['real_retail','real_pce'],['commodity_wti','cpi'],['consumer_sentiment','unrate']
];
const reviewed=JSON.parse(readFileSync(new URL('./chart_genie_requests.json',import.meta.url)));
const windows=[...new Set(reviewed.flatMap(row=>{
  const match=row.request.match(/^(?:just show |keep |keep just )?(?:the )?last (\d+) years$/i);
  return match && row.setup && row.result?.months===12*Number(match[1])
    ? [row.request.replace(match[1],'{years}')] : [];
}))];
const starters=['show','plot','graph','can you show me','could you plot','show me','chart'];
const years=[2000,2007,2008,2010,2015,2019,2020,2021,2022,2023,2024];
const row=(text,expect)=>({text,expect});

export function everyday(slot,pick) {
  const choose=arr=>arr[pick(arr.length)];
  let [a,b]=choose(pairs);
  if (pick(2)) [a,b]=[b,a];
  const x=names.get(a),y=names.get(b);
  if (!x || !y) throw Error('Unknown scenario series');
  const turns=[];
  const start=choose(years);
  const opening=()=>row(choose(starters)+' '+x+' since '+start,{kind:'dated',id:a,start:String(start)});
  const comparison=()=>row('compare '+x+' and '+y,{kind:'plot',ids:[a,b]});
  let base,text;
  if (slot===36) {
    turns.push(opening());
    base='show '+x+' since '+start;
    text=choose(['plot '+x+' since '+start,'can you show me '+x+' since '+start+'?',
      'can I see a chart of '+x+' since '+start+'?','show me '+x+' going back to '+start,
      'could you graph '+x+' since '+start+'?',x+' since '+start,'graph '+x+' since '+start]);
  } else if (slot===37) {
    turns.push(comparison());
    base=turns[0].text;
    text=choose([x+' vs '+y,'show '+x+' and '+y+' on the same chart',
      'compare '+x+' with '+y,'can you plot '+x+' alongside '+y+'?',
      'how does '+x+' compare with '+y+'?','graph '+x+' versus '+y]);
  } else if (slot===38) {
    turns.push(opening());
    base='add '+y;
    text=choose(['now add '+y,'add '+y+' too','put '+y+' on the same chart',
      'can you add '+y+'?','overlay '+y,'include '+y+' as well']);
    turns.push(row(base,{kind:'add',id:b}));
  } else {
    turns.push(pick(2)?comparison():row(choose(starters)+' '+x,{kind:'plot',ids:[a]}));
    const n=choose([2,3,5,10,15,20]);
    base='last '+n+' years';
    text=choose([...windows,'can you limit it to the last {years} years?',
      'just the past {years} years','zoom in on the last {years} years']
      .filter(t=>t!=='last {years} years')).replace('{years}',n);
    turns.push(row(base,{kind:'window',years:n}));
  }
  const turn=turns.length-1;
  turns[turn].text=base;
  return {source:'conversation',suite:0,slot,turns,turn,base,text,
    family:['history','compare','overlay','time window'][slot-36],
    op:'everyday',template:text.replace(x,'{first}').replace(y,'{second}').replace(/\d+/g,'#')};
}
