
// All rates are percentage points.
const TARGET=2;
const qid=iso=>4*Number(iso.slice(0,4))+Math.floor((Number(iso.slice(5,7))-1)/3);
const qkey=n=>`${Math.floor(n/4)}-Q${1+n%4}`;
const label=n=>qkey(n).replace('-',' ');
const isoDay=d=>new Date(d).toISOString().slice(0,10);
const startDay=q=>Date.UTC(Math.floor(q/4),3*(q%4),1);
const nyDate=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const stamp=(s,detail=false)=>new Date(s+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:detail?'numeric':undefined,year:'numeric',timeZone:'UTC'});
function quarterlyAverage(series,q,idx){
 const m=isoDay(startDay(q)),first=Number(m.slice(5,7));
 const values=[0,1,2].map(i=>series[m.slice(0,5)+String(first+i).padStart(2,'0')]).map(item=>idx===undefined?item:item?.[idx]);
 return values.every(Number.isFinite)?values.reduce((a,b)=>a+b)/3:null;
}
function dailyMean(values,q){
 const rows=Object.entries(values).sort(([a],[b])=>a.localeCompare(b));
 if(!rows.length||rows.some(([,value])=>!Number.isFinite(value)))throw Error('Missing rate history');
 let sum=0,n=0,j=0;
 for(let day=startDay(q);day<startDay(q+1);day+=86400000){
  const stamp=isoDay(day);
  while(j+1<rows.length&&rows[j+1][0]<=stamp)j++;
  sum+=rows[j][1];n++;
 }
 return sum/n;
}
function point(rows,key){
 const keys=Object.keys(rows).filter(k=>rows[k]!=null).sort();
 return rows[key]??rows[keys.findLast(k=>k<=key)??keys[0]];
}
const liveKeys=['sep','lw','hlw','lm','zaman','taylor','dsge','custom'];

// Keep the rules at their published quarterly frequency. A partial current
// quarter gets its own prescription if it has a decision still to come.
function decisionsForDay(calendar,today){
 const hour=Number(new Intl.DateTimeFormat('en-US',{hourCycle:'h23',hour:'numeric',timeZone:'America/New_York'}).format(new Date()));
 return (calendar?.decisions??[]).filter(day=>day>today||(day===today&&hour<14));
}
function meetingData(v,today,q,annualPath,lagU){
 const decisions=decisionsForDay(v.meetings,today).filter(day=>qid(day)<=q+8);
 const current=decisions.some(day=>qid(day)===q);
 const frame={u:lagU[3],core:annualPath(q,'core'),headline:annualPath(q,'headline'),
   qoq:annualPath(4*Math.floor(q/4)+3,'headline'),dsge:point(v.dsge.quarters,qkey(q)),
   yearAgo:quarterlyAverage(v.unemployment.months,q-4)??annualPath(q-4,'u')};
 return {today,decisions,current,frame};
}
function timeline(s,paths){
 const meeting=s.frequency==='meeting';
 const ticks=[{kind:'today',date:live.today,title:'Today',short:'Today',quarter:label(live.q),dot:null}];
 const tracks=paths.map(l=>({...l,values:[live.mid]}));
 for(let i=live.current?-1:0;i<8;i++){
   const q=live.q+1+i,quarter=label(q),year=Math.floor(q/4);
   const events=meeting?live.decisions.filter(day=>qid(day)===q):[];
   // A lone January in a footnote does not establish the rest of Q1.
   if(!events.length||year>live.asof.meetings?.completeThrough)events.push(null);
   const from=tracks.map(l=>l.values.at(-1));
   events.forEach((day,j)=>{
     const final=j===events.length-1;
     const title=day?stamp(day,true):quarter;
     const dot=final&&q%4===3?(live.asof.sep.years[year]?.dot??null):null;
     ticks.push({kind:day?'meeting':'quarter',date:day,title,short:day?title.split(',')[0]:quarter.slice(5),
       quarter,year,dot,index:i,part:j+1,count:events.length});
     tracks.forEach((l,k)=>{
       const to=i<0?paths[k].current:paths[k].values[i];
       l.values.push(final?to:from[k]+(to-from[k])*(j+1)/events.length);
     });
   });
 }
 return {ticks,tracks,meeting,firstQuarter:ticks.findIndex(t=>t.kind==='quarter')};
}

export {timeline};
function buildWindow(v,today=nyDate()){
 const q=qid(today),quarters=Array.from({length:12},(_,i)=>q+i+1);
 const dates=quarters.map(label),range=dates[0]+' – '+dates[7],release=v.sep;
 const years=Object.keys(release.years).map(Number).sort((a,b)=>a-b);
 if(years.length<3||!Number.isInteger(q))throw Error('Missing release dates');
 const anchor=Math.min(years.at(-1),Math.max(years[0]-1,Math.floor(q/4)-1)),annual={...v.priorYears,...release.years},prior=4*anchor+3;
 const base={...(annual[anchor]||annual[years[0]])},prices=v.prices.months;
 const emp=quarterlyAverage(v.unemployment.months,prior);
 if(emp!==null)base.u=emp;
 for(const [index,key] of ['headline','core'].entries()){
  const end=quarterlyAverage(prices,prior,index),start=quarterlyAverage(prices,prior-4,index);
  if(end!==null&&start>0)base[key]=100*(end/start-1);
 }
 annual[anchor]=base;
 const last=years.at(-1),yr=y=>annual[Math.min(last,Math.max(anchor,y))];
 const annualPath=(n,key)=>{
   const y=Math.floor(n/4),fraction=(1+n%4)/4;
   const a=yr(y-1)[key],b=yr(y)[key];
   return +(a+(b-a)*fraction).toFixed(8);
 };
 const sep={};
 for(const k of ['core','headline','u'])sep[k]=quarters.map(n=>annualPath(n,k));
 sep.qoq=quarters.map(n=>yr(Math.floor(n/4)).headline);
 const sepDots=quarters.slice(0,8).map(n=>n%4===3?release.years[Math.floor(n/4)]?.dot??null:null);

 const lagDates=Array.from({length:4},(_,i)=>q+i-3),estimated=[];
 const lagU=lagDates.map(n=>{
   const observed=quarterlyAverage(v.unemployment.months,n);
   if(observed!==null)return observed;
   estimated.push(label(n));return annualPath(n,'u');
 });
 const avg=dailyMean(v.midpoint.changes,q),mid=point(v.midpoint.changes,today),effr=dailyMean(v.effr.observations,q);
 const star=+(release.longRate-release.target).toFixed(6);
 const dsge=quarters.slice(0,8).map(n=>point(v.dsge.quarters,qkey(n)));
 const qstamp=k=>label(qid(v[k].date));
 const estimates={
  sep:['SEP-implied',star,stamp(release.date),`${release.longRate}% longer-run funds rate less the ${release.target}% PCE goal.`],
  lw:['Laubach–Williams',v.lw.value,qstamp('lw'),'New York Fed estimate for the US.'],
  hlw:['Holston–Laubach–Williams',v.hlw.value,qstamp('hlw'),'New York Fed estimate for the US.'],
  lm:['Lubik–Matthes',v.lm.value,qstamp('lm'),'Richmond Fed median estimate.'],
  zaman:['Cleveland · Zaman',v.zaman.value,stamp(v.zaman.date),'Smoothed mean from the Cleveland Fed policy rules workbook.'],
  taylor:['Taylor benchmark',2,'1993','Fixed real rate in Taylor’s original rule.'],
  dsge:['NY Fed DSGE',dsge,qstamp('dsge')+' onward','Short-run real natural rate forecast. This varies by quarter.'],
  custom:['Custom r*',null,'User input','Constant real rate over the two years.']
 };
 for(const key of ['sep','prices','unemployment','midpoint','effr','lw','hlw','lm','zaman','dsge']){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(v[key].date))throw Error('Invalid source vintage');
 }
 const numbers=[...Object.values(sep).flat(),avg,mid,effr,release.target,release.longU,release.longRate,
  ...lagU,...Object.values(estimates).filter(([name,n])=>n!==null).flatMap(a=>a[1]),...sepDots.filter(x=>x!=null)];
 if(!numbers.every(n=>Number.isFinite(n)&&Math.abs(n)<500))throw Error('Invalid Taylor scenario');
 const carried=[];
 if(quarters[10]>last*4+3)carried.push('SEP after '+last+' Q4');
 const dsgeEnd=Object.keys(v.dsge.quarters).sort().at(-1);
 if(dsgeEnd<qkey(quarters[7]))carried.push('New York Fed DSGE after '+dsgeEnd.replace('-',' '));
 const fallback=carried.length?`The final published values are held constant for ${carried.join(' and ')}.`:'';
 const yearsOnChart=[];
 quarters.slice(0,8).forEach((n,i)=>{
  const year=Math.floor(n/4);
  if(yearsOnChart.at(-1)?.year===year)yearsOnChart.at(-1).end=i;
  else yearsOnChart.push({year,start:i,end:i});
 });
 return {...meetingData(v,today,q,annualPath,lagU),q,range,dates,quarters,sepDots,lagU,estimates,avg,mid,effr,estimated,yearsOnChart,lagDates,fallback,
   baselines:{sep},longU:release.longU,star,
   sepName:stamp(release.date),sepDate:stamp(release.date,true),asof:v};
}
let live,dates,lagU,sepDots,baselines,estimates;
function configure(v,today=nyDate()){
 const next=buildWindow(v,today);
 live=next;({dates,lagU,sepDots,baselines,estimates}=next);
 return next;
}
async function getRelease(){
 const embedded=document.getElementById('taylor-data');
 if(embedded)return JSON.parse(embedded.textContent);
 const response=await fetch(new URL('./taylor-data.json',import.meta.url),{cache:'no-store',signal:AbortSignal.timeout(16000)});
 if(!response.ok)throw Error('Taylor data unavailable');
 return response.json();
}

export {configure,buildWindow};
const rules={
  t99:['Taylor (1999)','B + 2(u* − u)','Balanced approach. The weight on the unemployment gap is twice that in Taylor (1993).'],
  t93:['Taylor (1993)','B + (u* − u)','Half the unemployment-gap response of Taylor (1999). This version uses the selected PCE measure and r*. Taylor’s original used the GDP deflator and a 2% real rate.'],
  smooth:['Smoothed 1999','ρ i₋₁ + (1 − ρ) (B + 2(u* − u))','The Board’s inertial rule smooths Taylor (1999) with ρ = 0.85. The Cleveland Fed uses a smoothing weight of 0.80.'],
  fd:['First difference','i₋₁ + 0.5 (π − π*) − (u − u₋₄)','Fed Monetary Policy Report specification. The rate changes with inflation and the four-quarter change in unemployment, independently of r* and u*.'],
  short:['Shortfalls only','B + 2 min(u* − u, 0)','Balanced approach with no increase for employment above its longer-run level.'],
  elb:['ELB-adjusted Taylor','max(0.125, B + (u* − u) − Z)','Reifschneider–Williams adjustment with a weight of 1 on past shortfalls and the Fed’s 0.125% floor. Start with Z = 0. Add the adjusted rate less the raw Taylor (1993) rate each quarter, keeping Z nonnegative.'],
  smooth93:['Smoothed 1993','ρ i₋₁ + (1 − ρ) (B + (u* − u))','Calculator variant applying the same partial adjustment to Taylor (1993).'],
  forward:['Forward-looking','r* + P₊₃ + 0.5 (P₊₃ − π*) + (u* − u)','Cleveland Fed implementation of Bernanke’s forward-looking rule. P₊₃ is four-quarter headline PCE inflation three quarters ahead.'],
  ow:['Orphanides–Williams','i₋₁ + 1.74 (P₊₃ − π*) − 1.19 (u₋₁ − u₋₂)','Cleveland Fed forward first difference. Uses future headline inflation and the previous quarter’s change in unemployment. Independent of r* and u*.'],
  cgg:['Low unemployment weight','0.91 i₋₁ + 0.09 [r* + π* + 1.58 (q₊₁ − π*) + 0.28 (u* − u₊₁)]','Cleveland Fed adaptation of Clarida–Galí–Gertler (2000), Table V. q₊₁ is next quarter’s annualized headline PCE inflation.'],
  custom:['Custom rule','ρ i₋₁ + (1 − ρ) [r* + π + α (π − π*) + β (u* − u)]','Set the inflation-gap weight α, unemployment-gap weight β and smoothing ρ in the assumptions.']
};
const colors={t99:'#135ab5',smooth:'#008273',fd:'#c35019',t93:'#984495',short:'#976400',elb:'#b62b68',smooth93:'#53647a',forward:'#007a9f',ow:'#8b4026',cgg:'#526d20',custom:'#4c55a2',
 sep:'#135ab5',lw:'#007d70',hlw:'#8753ae',lm:'#c35019',taylor:'#946000',dsge:'#b62b68',zaman:'#9a4974'};
const initial=()=>({mode:'rules',measure:'core',star:'sep',real:live.star,uStar:live.longU,baseU:live.longU,originQuarter:live.q,rho:.85,
 frequency:'meeting',seed:'mid',rate:live.mid,alpha:.5,beta:2,inertia:.5,rule:'t99',selected:['t99','t93','smooth'],stars:['sep','lw','hlw','lm'],dots:true,treasury:true,edit:{},unemploymentWeights:true,customU:false});
const per=(x,d=2)=>x.toFixed(d)+'%';
function neutral(s,k,i){const v=estimates[k][1];return v===null?s.real:Array.isArray(v)?(i<0?live.frame.dsge:v[i]):v}
function inputs(s){
 const b=baselines.sep;
 const row=key=>{
   const series=b[key].map((v,i)=>s.edit[key]?.[i]??v);
   if(live.current)series[-1]=s.edit[key]?.[-1]??live.frame[key];
   return series;
 };
 const u=row('u');
 return {core:row('core'),headline:row('headline'),u,qoq:row('qoq')};
}
const seed=s=>s.seed==='avg'?live.avg:s.seed==='mid'?live.mid:s.seed==='effr'?live.effr:s.rate;
function calculate(s,key,star=s.star,history=lagU,referenceSlack=null,detail=false){
 const d=inputs(s),U=history.concat(d.u),series=[];
 // Only archived Fed replications supply their own slack, converted to unemployment units.
 const slack=referenceSlack??d.u.map(u=>s.uStar-u);
 const partial=live.current&&!referenceSlack;
 if(partial){
   U[-1]=live.frame.yearAgo;U[3]=d.u[-1];slack[-1]=s.uStar-d.u[-1];
 }
 let last=seed(s),Z=0,current=null,debt=0;
 for(let i=partial?-1:0;i<8;i++){
   const r=neutral(s,star,i),p=d[s.measure][i],g=p-TARGET,h=slack[i],B=r+p+.5*g,T=B+h,F=d.headline[i+3];
   const blend=(v,rho)=>rho*last+(1-rho)*v;
   switch(key){
     case 't99': last=B+2*h;break;
     case 't93': last=T;break;
     case 'smooth': last=blend(B+2*h,s.rho);break;
     case 'smooth93': last=blend(T,s.rho);break;
     case 'short': last=B+2*Math.min(0,h);break;
     case 'fd': last+=.5*g-(d.u[i]-U[i]);break;
     case 'elb': last=Math.max(.125,T-Z); Z=Math.max(0,Z+last-T);break;
     case 'forward':last=r+F+.5*(F-TARGET)+h;break;
     case 'ow':last+=1.74*(F-TARGET)-1.19*(U[i+3]-U[i+2]);break;
     case 'cgg':last=blend(r+TARGET+1.58*(d.qoq[i+1]-TARGET)+.28*slack[i+1],.91);break;
     case 'custom':last=blend(r+p+s.alpha*g+s.beta*h,s.inertia);break;
     default: throw new Error('Unknown rule');
   }
   if(i<0){current=last;debt=Z}else series.push(last);
 }
 return detail?{values:series,current,debt}:series;
}
function lines(s){
 const mode=s.mode==='rules';
 return (mode?s.selected:s.stars).map(k=>({k,name:(mode?rules:estimates)[k][0],color:colors[k],
   ...calculate(s,mode?k:s.rule,mode?s.star:k,lagU,null,true)}));
}
const bounds={real:[-10,15],uStar:[0,30],rho:[0,.99],rate:[-10,50],alpha:[-2,5],beta:[-4,10],inertia:[0,.99],
   core:[-30,50],headline:[-30,50],qoq:[-80,100],u:[0,40]};
const valid=(k,v)=>Number.isFinite(v)&&v>=bounds[k][0]&&v<=bounds[k][1];
const rKeys=Object.keys(rules),starKeys=liveKeys,realRules=rKeys.filter(k=>!['fd','ow'].includes(k));
function restore(saved){
 const s=initial(),o=saved?.state;
 if(!o)return s;
 for(const k in s)if(bounds[k]&&valid(k,o[k]))s[k]=o[k];
 for(const [k,choices] of Object.entries({mode:['rules','stars'],frequency:['meeting','quarter'],star:starKeys,rule:realRules,measure:['core','headline'],seed:['avg','mid','effr','user'],dots:[true,false],treasury:[true,false]}))
  if(choices.includes(o[k]))s[k]=o[k];
 for(const [k,choices] of [['selected',rKeys],['stars',starKeys]]){
  const a=Array.isArray(o[k])?[...new Set(o[k].filter(x=>choices.includes(x)))]:[];
  if(a.length)s[k]=a;
 }
 // Charts saved before meeting mode used the quarterly mean by default.
 if(!o.frequency&&s.seed==='avg')s.seed='mid';
 // Older saved charts began in 2027 Q1. Only move edits whose calendar quarter is still visible.
 const offset=live.q-(Number.isInteger(o.originQuarter)?o.originQuarter:qid('2026-12'));
 s.customU=valid('uStar',o.uStar)&&(o.customU===true||o.uStar!==(o.baseU??4.2));
 if(!s.customU)s.uStar=live.longU;
 // Preserve a prior custom response when migrating from twice the unemployment gap.
 if(!o.unemploymentWeights&&valid('beta',2*o.beta))s.beta=2*o.beta;
 const edits=o.outlook==='cbo'?o.otherEdit:o.edit;
 for(const k of ['core','headline','u','qoq'])for(let i=-1;i<8;i++){
   const j=i-offset;
   if(j>=(live.current?-1:0)&&j<8&&valid(k,edits?.[k]?.[i]))(s.edit[k]??={})[j]=edits[k][i];
 }
 return s;
}
export {initial,calculate,lines,inputs,restore,neutral,seed};

const keyNames={treasury:'Treasury',hlw:'HLW',lw:'LW',lm:'Lubik–Matthes',sep:'SEP-implied',smooth:'Smoothed ’99',fd:'First difference',t99:'Taylor (1999)',t93:'Taylor (1993)',elb:'ELB adjusted',forward:'Forward',short:'Shortfalls',ow:'O–W',cgg:'Low weight',taylor:'Taylor 2%',dsge:'NY Fed DSGE',zaman:'Zaman',custom:'Custom',smooth93:'Smoothed ’93'};
const f2=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const p2=x=>f2.format(x)+'%';
const dash=k=>({t93:'6 8',short:'3 4',elb:'1 4',smooth93:'8 3',cgg:'3 3',custom:'8 4',taylor:'5 3',ow:'10 3'})[k]||'none';
const quarterDate=i=>isoDay(startDay(live.q+i+2)-86400000);
const tickDate=t=>t.date??quarterDate(t.index);

// Treasury forwards are averages over specific periods. Keep each boundary on
// its calendar date even when the chart spaces policy decisions evenly.
export function treasuryCurve({asOf,points,color}){
 const start=Date.parse(asOf);
 if(!Number.isFinite(start)||isoDay(start)!==asOf)throw Error('Invalid Treasury date');
 const month=m=>{
   const date=new Date(start),day=date.getUTCDate();
   date.setUTCMonth(date.getUTCMonth()+m+1,0);
   date.setUTCDate(Math.min(day,date.getUTCDate()));
   return isoDay(date);
 };
 const forward=points.filter(p=>p.x<2);
 const months=forward.length===2?[0,12]:[0,3,6,12];
 if(forward.length!==months.length||forward.some(({x,y},i)=>12*x!==months[i]||!Number.isFinite(y)))
   throw Error('Incomplete Treasury path');
 const steps=forward.map(({x,y},i)=>({
   date:month(12*x),rate:y,period:`Months ${months[i]+1}–${months[i+1]??24}`
 }));
 const end=month(24);
 const stepOn=date=>date>end?null:steps.findLast(p=>p.date<=date);
 const rateOn=date=>stepOn(date)?.rate??null;
 return {asOf,steps,end,stepOn,rateOn,k:'treasury',name:'Treasury-implied',color};
}
export function treasuryTrack(curve,ticks){
 const days=ticks.map(t=>Date.parse(tickDate(t)));
 const position=date=>{
   const day=Date.parse(date);
   const i=days.findIndex(d=>d>=day);
   if(i<0)return days.length-1;
   return i===0?0:i-1+(day-days[i-1])/(days[i]-days[i-1]);
 };
 const end=Math.min(Date.parse(curve.end),days.at(-1));
 const values=ticks.map(t=>curve.rateOn(tickDate(t)));
 const points=[{i:0,rate:values[0]}];
 for(const {date,rate} of curve.steps){
   if(Date.parse(date)<=days[0]||Date.parse(date)>=end)continue;
   const i=position(date);
   points.push({i,rate:points.at(-1).rate},{i,rate});
 }
 points.push({i:position(curve.end),rate:points.at(-1).rate});
 return {...curve,values,points};
}
function plot(s,quarterly,w,{height=0,mini=false,focus='',treasury}={}){
 const {ticks,tracks,meeting,firstQuarter}=timeline(s,quarterly);
 const series=treasury?[...tracks,treasuryTrack(treasury,ticks)]:tracks;
 const compareStars=s.mode==='stars';
 const mobile=w<555,W=Math.max(w,235),L=mobile?32:44,R=W-(mobile?60:179),T=mini?13:compareStars?38:24;
 const H=height||Math.max(mobile?274:362,series.length*24+79),D=H-(mini?41:54);
 const spacing=Math.min(mini?17:22,(D-T)/Math.max(1,series.length-1)),labelEnds=spacing>=13;
 const data=series.flatMap(l=>l.points?l.points.map(p=>p.rate):l.values).concat(s.dots?ticks.map(t=>t.dot).filter(Number.isFinite):[]);
 let lo=Math.min(...data),hi=Math.max(...data);
 const step=[.1,.2,.25,.5,1,2,2.5,5,10,20,25,50,100,200,500].find(v=>(hi-lo)/v<=6.5)||1000;
 lo=Math.floor((lo-.12*step)/step)*step;hi=Math.ceil((hi+.12*step)/step)*step;
 if(hi-lo<step*3){lo-=step;hi+=step}
 const X=i=>L+(R-L)*i/(ticks.length-1),Y=v=>T+(D-T)*(hi-v)/(hi-lo);
 const text=(x,y,str,style='',anchor='middle')=>`<text x="${x}" y="${y}" text-anchor="${anchor}" ${style}>${str}</text>`;
 const line=(a,b,c,d,style='stroke="#dce6ed"')=>`<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" ${style}/>`;
 let out=`<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Current midpoint ${per(live.mid,3)} and implied federal funds rates by ${meeting?'decision date and quarter':'quarter'}.${treasury?' Treasury-implied path as of '+stamp(treasury.asOf,true)+'.':''}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Arial, sans-serif" font-size="${mobile||mini?12:15}" fill="#53697a" style="font-variant-numeric:tabular-nums"><rect x="0" y="0" width="100%" height="100%" fill="white"/>`;
 if(compareStars&&!mini)out+=text(0,15,'Federal funds rate (%) · '+(W<320&&rules[s.rule][0].length>17?keyNames[s.rule]:rules[s.rule][0]),`font-size="${mobile?11:13}" font-weight="600" fill="#415369"`,'start');
 for(let v=lo;v<hi+.01*step;v+=step){
  out+=line(L,Y(v),R,Y(v))+text(L-8,Y(v)+4,Math.abs(v)<1e-8?'0':String(+v.toFixed(2)),'','end');
 }

 const slot=(R-L)/(ticks.length-1);
 const stepLabels=Math.max(1,Math.ceil((meeting?51:30)/slot));
 const fallback=meeting&&firstQuarter>1;
 if(fallback){
   const left=X(firstQuarter-.5);
   out+=`<rect x="${left}" y="${T-6}" width="${R-left}" height="${D-T+7}" fill="#627e9f" opacity=".055"/>`;
 }
 const labelSize=mobile||mini?11:13;
 const groups=[];
 ticks.forEach((t,j)=>{
   if(j){
     if(groups.at(-1)?.year===t.year)groups.at(-1).end=j;
     else groups.push({year:t.year,start:j,end:j});
   }
   const nearToday=j>0&&j*slot<38;
   const last=j===ticks.length-1;
   if(j&&nearToday)return;
   if(!j||last||((ticks.length-1-j)%stepLabels===0&&j*slot>35)){
     out+=text(X(j),D+19,t.short,`font-size="${labelSize}" font-weight="${j?500:650}" fill="${j?'#516174':'#182b45'}"`);
   }
 });
 for(const {year,start,end} of groups){
   if(start>1)out+=line(X(start-.5),T-5,X(start-.5),D+4,'stroke="#c5d1df" stroke-dasharray="3 4"');
   if(slot*(end-start+1)>=31||!mobile)out+=text(X((start+end)/2),D+(mini?35:41),year,`font-size="${labelSize}" font-weight="650" fill="#223e56"`);
 }
 if(!mini&&!height)out+=`<g class="tr-selected" transform="translate(${X(1)},0)"><rect x="${-Math.min(14,slot*.34)}" y="${T-6}" width="${Math.min(28,slot*.68)}" height="${D-T+10}" rx="6" fill="#1778e8" opacity=".075"/></g>`;
 const ends=series.map(l=>{
   const last=l.points?.at(-1),rate=last?.rate??l.values.at(-1);
   return {...l,rate,x:last?X(last.i):R,y:Y(rate)};
 }).sort((a,b)=>a.y-b.y);
 let previous=0;
 for(const e of ends){e.label=Math.max(previous+spacing,e.y);previous=e.label}
 let ceiling=D+5;
 for(const e of [...ends].reverse()){e.label=Math.min(ceiling,e.label);ceiling=e.label-spacing;}
 // Draw the dashed path over the solid one when both rules prescribe the same rate.
 for(const {k,color,values,points} of [...series].sort((a,b)=>2*(Number(a.k===focus)-Number(b.k===focus))+Number(a.k==='t93')-Number(b.k==='t93'))){
  if(points){
    const d=points.map(({i,rate},j)=>(j?'L':'M')+X(i)+' '+Y(rate)).join(' ');
    out+=`<path data-treasury="${treasury.asOf}" d="${d}" fill="none" stroke="${color}" stroke-linejoin="round" stroke-width="${mobile?2.3:2.8}" opacity="${focus ? .35:1}"/>`;
    continue;
  }
  const pts=values.map((v,i)=>{
    const hold=meeting&&i>0&&ticks[i].kind==='meeting'?X(i)+','+Y(values[i-1])+' ':'';
    return hold+X(i)+','+Y(v);
  }).join(' ');
  out+=`<g data-line="${k}" opacity="${focus&&focus!==k ? .21:1}"><polyline points="${pts}" stroke="${color}" fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="${focus===k?4:mobile?2.5:3}" stroke-dasharray="${dash(k)}"/>`;
  out+=values.map((v,i)=>!i?'':`<circle data-point="${i}" data-rate="${v}" cx="${X(i)}" cy="${Y(v)}" r="${mobile?2.7:3.4}" fill="${color}" stroke="#fff" stroke-width="1"/>`).join('')+'</g>';
 }

 out+=`<g data-today="${live.mid}"><circle cx="${X(0)}" cy="${Y(live.mid)}" r="8" fill="#172e4c" opacity=".12"/><circle cx="${X(0)}" cy="${Y(live.mid)}" r="5.5" fill="#162a46" stroke="white" stroke-width="2"/></g>`;
 if(!mini){
   const near=series.flatMap(l=>l.values.slice(l.points?0:1,1+Math.ceil(48/slot))).filter(Number.isFinite).map(Y);
   const y=Y(live.mid);
   const under=near.every(v=>v>=0&&v<=y+6)&&y+21<D+4;
   const above=near.every(v=>v>=y-6)&&y-13>=T-12;
   if(under||above)out+=text(L,y+(under?19:-12),per(live.mid,3),'font-size="12" font-weight="650" fill="#172e4c" stroke="#fff" stroke-width="3" paint-order="stroke"','start');
 }
 if(s.dots)ticks.forEach(({dot:v},i)=>{if(v!=null)out+=`<path d="M${X(i)} ${Y(v)-6.5} l6.5,6.5 -6.5,6.5 -6.5,-6.5 z" fill="#1e3043" stroke="white" stroke-width="1.3"/>`});
 if(labelEnds)for(const e of ends){
   out+='<g opacity="'+(focus&&focus!==e.k ? .45:1)+'">';
   const st=`fill="${e.color}" font-weight="650"`;
   out+=line(e.x+4,e.y,R+13,e.label,`stroke="${e.color}" opacity=".65"`);
   if(!mobile)out+=text(R+17,e.label+4,keyNames[e.k],st+' font-size="14"','start');
   out+=text(W-1,e.label+4,p2(e.rate),st,'end')+'</g>';
 }
 out+=`<g class="tr-hair" visibility="hidden"><line x1="0" x2="0" y1="${T-4}" y2="${D}" stroke="#607688" stroke-width="1" stroke-dasharray="3 3"/></g></svg>`;
 return {out,L,R,W,H,X,Y,ticks,tracks:series,meeting,firstQuarter};
}
const icon=(name)=>`<svg width="16" height="16" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="${({reset:'M3 11a9 9 0 1 1 2 7M3 4v7h7',down:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',back:'M20 12H4m6-6-6 6 6 6',edit:'m15 5 4 4M3 21l5-1L21 7l-4-4L4 16z',add:'M5 12h14M12 5v14',info:'M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18M12 11v5M12 7.8v.2',settings:'M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',hide:'M3 5h18v14H3zM15 5v14M8 9l3 3-3 3'})[name]}"/></svg>`;
const link=(href,name)=>`<a target="_blank" rel="noopener noreferrer" href="${href}">${name} ↗</a>`;
const citations=()=>`<div class="tr-notes"><h4>Equations</h4>
<p>Each row gives the nominal funds rate in percent. B = r* + π + 0.5 (π − π*). π is four-quarter inflation, π* is fixed at 2%, u is quarterly unemployment, and u* is longer-run unemployment. When unemployment is below u*, the Taylor rules prescribe a higher rate. Subscripts count quarters relative to the quarter being calculated. For example, u₋₄ is unemployment one year earlier. The rate i₋₁ is the previous quarter’s rate.</p>
${Object.values(rules).map(([name,formula,note])=>`<div class="tr-eqn"><strong>${name}</strong><div><b>${formula}</b><p>${note}</p></div></div>`).join('')}
<h4>From quarters to policy decisions</h4>
<p>We run each rule once per quarter and treat the result as the quarter-end rate. The meeting view divides the change from the previous rate into equal steps across the remaining decision dates in that quarter. For example, if two meetings remain, the first reaches the halfway point and the second reaches the full rate. These are illustrative estimates, without rounding to 25 basis points. The Fed does not publish these paths.</p>
<p>Dates come from the ${link('https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm','FOMC calendar')}. We exclude meetings devoted to strategy. Dates may change. After the last announced date, the chart uses quarter ends. For an incomplete calendar, the final step goes to quarter end. Points are evenly spaced by decision or quarter.</p>
<h4>Treasury-implied path</h4>
<p>The blue steps show the latest Treasury-implied short-rate averages from Chart Genie for months 1–3, 4–6, 7–12 and 13–24. We convert 13- and 26-week Treasury bill yields to continuously compounded rates and subtract the San Francisco Fed’s estimated term premiums. For the one- and two-year averages, we use the New York Fed’s ACM estimates with the term premium removed. Each step starts on its own calendar date, even between Fed decisions. The first step is a three-month average. The black dot marks today’s target midpoint. The line ends two years after the Treasury observation, and a dash marks dates beyond that window. Your edits affect the policy rules only.</p>
<h4>How the paths work</h4>
<p>The next eight full quarters begin after ${label(live.q)}, the current quarter in New York. ${live.current?'There are also decisions left in the current quarter. We calculate that quarter’s rate first, then use it as the prior rate for the next full quarter.':''} These paths use your assumptions. Each recursive rule uses its own prior rate, with no rounding or feedback into inflation or unemployment.</p>
<p>The chart starts at the current federal funds target midpoint of ${per(live.mid,3)}, effective ${stamp(live.asof.midpoint.date,true)}. Rules that use a prior rate start there by default. More settings lets you use a different prior rate without moving today’s marker. The alternative effective funds rate averages the New York Fed’s daily readings through ${stamp(live.asof.effr.date,true)}. The most recent reading carries through weekends and the rest of the quarter.</p>
<p>The default Taylor rules use the Federal Reserve Board’s unemployment-gap equations. The original rules used GDP-based slack, GDP deflator inflation and a fixed 2% real rate. The default u* comes from the latest SEP. Edit it in Assumptions to hold your own rate fixed. The forward-looking variants use twice the unemployment gap in place of the original output gap. The Board’s historical July 2026 chart uses the New York Fed’s Survey of Market Expectations.</p>
<p>First difference starts with these unemployment assumptions before any edits. ${lagU.map((v,i)=>label(live.lagDates[i])+' at '+per(v,3)).join(', ')}. Complete quarters use monthly BLS unemployment through ${stamp(live.asof.unemployment.date)}.${live.estimated.length?' Missing quarters use the SEP path for '+live.estimated.join(', ')+'.':''} The equation follows the July 2026 report.</p>
<p>The ${live.sepDate} Summary of Economic Projections (SEP) provides fourth-quarter medians. We interpolate between them, using the prior December SEP or observed fourth-quarter data as the starting point. The diamonds show published year-end funds rate medians only.</p>
<p>Forward-looking rules use headline PCE up to ${dates[10]}. The low unemployment weight rule uses next-quarter annualized inflation. For the SEP we assume equal quarterly growth within each year for this input. This approximation can differ from the interpolated four-quarter series. Editing a blue cell changes only that input and quarter. ${live.fallback}</p>
<h4>Neutral real rate</h4>
<p>Estimates stay fixed except the NY Fed’s DSGE forecast. The SEP proxy uses the Table 1 median longer-run federal funds rate (${live.asof.sep.longRate}%) less longer-run inflation (${live.asof.sep.target}%). The LW and HLW observations are one-sided estimates.</p>
${Object.entries(estimates).filter(([k])=>k!=='custom').map(([k,[name,v,date,desc]])=>`<div class="tr-eqn"><strong>${name}</strong><div>${date} · ${Array.isArray(v)?per(v[0])+' to '+per(v[7]):per(v)}. ${desc}</div></div>`).join('')}
<h4>Literature and data</h4>
<p>${[
 ['https://web.stanford.edu/~johntayl/Papers/Discretion.PDF','Taylor (1993), Eq. 1'],
 ['https://web.stanford.edu/~johntayl/Onlinepaperscombinedbyyear/1999/An_Historical_Analysis_of_Monetary_Policy_Rules.pdf#page=19','Taylor (1999), Rule 2'],
 ['https://www.federalreserve.gov/pubs/feds/1999/199944/199944pap.pdf#page=35','Reifschneider and Williams, Eq. 4'],
 ['https://www.federalreserve.gov/newsevents/speech/bernanke20100103a.htm','Bernanke (2010)'],
 ['https://www.federalreserve.gov/monetarypolicy/files/20260710_mprfullreport.pdf#page=51','Fed, July 2026, Box 4'],
 ['https://www.federalreserve.gov/monetarypolicy/files/20250620_mprfullreport.pdf#page=54','Fed, June 2025, shortfalls'],
 ['https://www.federalreserve.gov/monetarypolicy/policy-rules-and-how-policymakers-use-them.htm','Fed, inertial rule'],
 ['https://www.clevelandfed.org/publications/economic-commentary/2016/ec-201607-federal-funds-rates-from-simple-policy-rules','Cleveland Fed, Table 1'],
 ['https://www.clevelandfed.org/our-research/indicators-and-data/simple-monetary-policy-rules','Cleveland Fed projections'],
 ['https://www.frbsf.org/economic-research/files/wp10-12bk.pdf#page=32','Orphanides and Williams, Eq. 16'],
 ['https://doi.org/10.1162/003355300554692','Clarida, Galí and Gertler, Table V'],
 ['https://www.atlantafed.org/research-and-data/data/taylor-rule','Atlanta Fed Taylor Rule Utility'],
 ['https://www.federalreserve.gov/monetarypolicy/fomcprojtabl'+live.asof.sep.date.replaceAll('-','')+'.htm',live.sepDate+' SEP'],

 ['https://www.federalreserve.gov/monetarypolicy/openmarket.htm','Federal funds target range'],
 ['https://www.newyorkfed.org/markets/reference-rates/effr','New York Fed effective funds rate'],
 ['https://fred.stlouisfed.org/series/PCEPILFE','Core PCE'],['https://fred.stlouisfed.org/series/PCEPI','Headline PCE'],
 ['https://fred.stlouisfed.org/series/UNRATE','BLS unemployment via FRED'],
 ['https://www.newyorkfed.org/research/policy/rstar','New York Fed LW and HLW'],
 ['https://www.richmondfed.org/research/national_economy/natural_rate_interest','Richmond Fed Lubik–Matthes'],
 ['https://www.newyorkfed.org/research/policy/dsge','NY Fed DSGE'],
 ['https://www.newyorkfed.org/medialibrary/research/interactives/data/dsge/Percent_NaturalRate.csv','DSGE data']
 ].map(a=>link(...a)).join(' &nbsp; · &nbsp; ')}</p></div>`;

function worked(s,paths,i){
 const d=inputs(s),U=lagU.concat(d.u),num=v=>v<0?'('+Number(v.toFixed(5))+')':String(+v.toFixed(5));
 if(live.current){U[3]=d.u[-1];U[-1]=live.frame.yearAgo}
 const p=num(d[s.measure][i]),t=num(TARGET),g=`(${num(s.uStar)} − ${num(d.u[i])})`,ahead=num(d.headline[i+3]);
 return paths.map(l=>{
  const k=s.mode==='rules'?l.k:s.rule,r=num(neutral(s,s.mode==='rules'?s.star:l.k,i)),lag=num(i<0?seed(s):i===0?(l.current??seed(s)):l.values[i-1]);
  const raw=`${r} + ${p} + 0.5 × (${p} − ${t})`;
  const smooth=(str,w=s.rho)=>`${num(w)} × ${lag} + ${num(1-w)} × [${str}]`;
  let expr;
  switch(k){
   case 't99':expr=raw+' + 2 × '+g;break;
   case 't93':expr=raw+' + '+g;break;
   case 'smooth':expr=smooth(raw+' + 2 × '+g);break;
   case 'smooth93':expr=smooth(raw+' + '+g);break;
   case 'fd':expr=`${lag} + 0.5 × (${p} − ${t}) − (${num(d.u[i])} − ${num(U[i])})`;break;
   case 'short':expr=raw+' + 2 × min('+g+', 0)';break;
   case 'elb':{
    const rawPath=calculate(s,'t93',s.mode==='rules'?s.star:l.k,lagU,null,true),free=rawPath.values;
    const debt=i<0?0:l.values.slice(0,i).reduce((v,a,j)=>Math.max(0,v+a-free[j]),l.debt);
    expr=`max(0.125, ${num(i<0?rawPath.current:free[i])} − ${num(debt)})`;break;
   }
   case 'forward':expr=`${r} + ${ahead} + 0.5 × (${ahead} − ${t}) + ${g}`;break;
   case 'ow':expr=`${lag} + 1.74 × (${ahead} − ${t}) − 1.19 × (${num(U[i+3])} − ${num(U[i+2])})`;break;
   case 'cgg':expr=smooth(`${r} + ${t} + 1.58 × (${num(d.qoq[i+1])} − ${t}) + 0.28 × (${num(s.uStar)} − ${num(d.u[i+1])})`,.91);break;
   case 'custom':expr=smooth(`${r} + ${p} + ${num(s.alpha)} × (${p} − ${t}) + ${num(s.beta)} × ${g}`,s.inertia);break;
  }
  return `<div class="tr-eqn"><strong style="color:${l.color}">${l.name}</strong><div>${expr} ≈ <b>${per(i<0?l.current:l.values[i],4)}</b></div></div>`;
 }).join('');
}

const percent=v=>Math.round(v*100)+'%';
function ruleGuide(s,k){
 const b='r* + π + 0.5(π − π*)',twice='2(u* − u)',half='(u* − u)';
 const smooth=(formula,rho)=>`${+rho.toFixed(4)} iₜ₋₁ + ${+(1-rho).toFixed(4)} [${formula}]`;
 const partial=(year)=>`Each quarter the rate moves ${percent(1-s.rho)} of the way from the previous rate toward Taylor (${year}). The initial rate is ${per(seed(s),3)}.`;
 const spec={
  t99:[`${b} + ${twice}`,'When unemployment falls one percentage point below u*, the prescribed rate rises two points. Taylor (1993) responds half as much.'],
  t93:[`${b} + ${half}`,'When unemployment falls one percentage point below u*, the prescribed rate rises one point. The original rule used the GDP deflator and a 2% neutral rate. This version uses your PCE and r* selections.'],
  smooth:[smooth(`${b} + ${twice}`,s.rho),partial(1999)],
  smooth93:[smooth(`${b} + ${half}`,s.rho),partial(1993)],
  fd:['iₜ₋₁ + 0.5(π − π*) − (u − uₜ₋₄)','This rule adds to the previous rate when inflation exceeds target. A year-over-year rise in unemployment offsets that increase. The rule uses no r*.'],
  short:[`${b} + min(${twice}, 0)`,'Unemployment above u* lowers the rate. Unemployment below u* leaves it unchanged.'],
  elb:[`max(0.125, ${b} + ${half} − Z)`,'The floor is 0.125%. Z tracks past cuts prevented by the floor. The rule makes up those cuts by keeping rates lower later.'],
  forward:[`r* + Pₜ₊₃ + 0.5(Pₜ₊₃ − π*) + ${half}`,'This variant of Taylor (1993) uses projected four-quarter headline PCE inflation three quarters ahead (Pₜ₊₃).'],
  ow:['iₜ₋₁ + 1.74(Pₜ₊₃ − π*) − 1.19(uₜ₋₁ − uₜ₋₂)','The rate responds to projected four-quarter headline PCE inflation three quarters ahead (Pₜ₊₃) and the prior quarterly change in unemployment. The rule uses no r*.'],
  cgg:[smooth('r* + π* + 1.58(qₜ₊₁ − π*) + 0.28(u* − uₜ₊₁)',.91),'This rule moves 9% toward a target based on next quarter’s annualized headline PCE inflation (qₜ₊₁) and unemployment (uₜ₊₁).'],
  custom:[smooth(`r* + π + (${s.alpha})(π − π*) + (${s.beta})(u* − u)`,s.inertia),'Your weights determine how strongly the rate responds to inflation and the unemployment gap. Each quarter closes '+percent(1-s.inertia)+' of the distance to the target.']
 };
 const [expr,why]=spec[k];
 const keys=[];
 if(expr.includes('r*'))keys.push('r* is the neutral real rate');
 if(expr.includes('π '))keys.push('π is four-quarter '+(s.measure==='core'?'core':'headline')+' PCE inflation');
 keys.push('π* is the '+per(TARGET)+' target');
 if(expr.includes('u*'))keys.push('u* is longer-run unemployment ('+per(s.uStar)+'), u is quarterly unemployment');
 else if(expr.includes('u'))keys.push('u is unemployment');

 if(expr.includes('iₜ₋₁'))keys.push('iₜ₋₁ is last quarter’s rate');
 return `<div class="tr-math">iₜ = ${expr}</div><p>${why}</p><small>${keys.join(' · ')}</small>`;
}
function saveBlob(blob,ext){
 const url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download='chart-genie-taylor-'+qkey(live.q+1)+'-'+qkey(live.q+8)+'.'+ext;
 document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),45000);
}
function chartSVG(s,paths,caption,treasury){
 const legend=treasury?[...paths,treasury]:paths;
 const cols=s.mode==='rules'?Math.min(4,legend.length):Math.min(3,legend.length===4?2:legend.length);
 const rows=Math.ceil(legend.length/cols),y0=107+rows*27;
 const chart=plot(s,paths,1130,{height:425,treasury}),H=y0+chart.H+78;
 const text=(x,y,value,size=15,weight=500,color='#465566')=>`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}">${value}</text>`;
 let body=text(40,50,s.mode==='stars'?'Federal funds rate paths by r* assumption':'Implied federal funds rate',30,700,'#192330')+text(1042,47,'Chart Genie',20,650,'#0066cf');
 body+=text(41,81,'Today '+per(live.mid,3)+'   ·   Through '+dates[7]+'   ·   '+caption,16);
 legend.forEach((l,j)=>{
   const x=42+j%cols*(1120/cols),y=117+Math.floor(j/cols)*27;
   const label=l===treasury?'Treasury · '+stamp(l.asOf,true):(s.mode==='stars'&&l.k==='hlw'&&cols===3?'HLW':l.name)+(s.mode==='stars'?' · '+(l.k==='dsge'?'Forecast r*':'Fixed r* '+per(neutral(s,l.k,0)))+'':'');
   body+=`<path stroke="${l.color}" stroke-width="3.3" stroke-linecap="round" stroke-dasharray="${dash(l.k)}" d="M${x} ${y-5}h26"/>`+text(x+38,y,label,15,600,l.color);
 });
 body+=chart.out.replace('<svg ','<svg x="35" y="'+y0+'" ');
 body+=`<path stroke="#e4e8ee" d="M40 ${H-53}H1160"/>`;
 body+=text(40,H-24,(chart.meeting?'Quarterly moves split evenly across decisions. Q labels mark quarter ends. ':'Quarterly rule estimates. ')+(s.dots?'Diamonds show year-end medians.':''),14);
 body+=text(930,H-24,'EconHeatmap   /   Chart Genie',14,600);
 return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="${H}" viewBox="0 0 1200 ${H}" font-family="Arial, sans-serif"><title>Chart Genie · Implied federal funds rate</title><rect width="100%" height="100%" fill="white"/>${body}</svg>`;
}
async function downloadPNG(s,paths,caption,treasury){
 const svg=new Blob([chartSVG(s,paths,caption,treasury)],{type:'image/svg+xml;charset=utf-8'});
 const url=URL.createObjectURL(svg);
 try{
  const img=new Image();img.src=url;await img.decode();
  const canvas=document.createElement('canvas');canvas.width=img.naturalWidth*2;canvas.height=img.naturalHeight*2;
  canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
  const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!png)throw Error('PNG encoding failed');
  saveBlob(png,'png');
 }finally{URL.revokeObjectURL(url)}
}

// The offline document embeds the same stylesheet. The dashboard loads it on demand.
export async function prepareLayout(){
 const data=await Promise.all([getRelease().catch(error=>{if(live)return live.asof;throw error}),loadStyle()]);
 configure(data[0]);
}
function loadStyle(){
 const existing=document.getElementById('taylor-layout');
 if(existing)return existing.ready;
 const sheet=document.createElement('link');
 sheet.id='taylor-layout';
 sheet.rel='stylesheet';
 const url=new URL('./taylor.css',import.meta.url);
 url.search=new URL(import.meta.url).search;
 sheet.href=url.href;
 sheet.ready=new Promise((resolve,reject)=>{
  sheet.onload=()=>resolve();
  sheet.onerror=()=>{sheet.remove();reject(new Error('Unable to load the Taylor calculator layout.'))};
 });
 document.head.append(sheet);
 return sheet.ready;
}

export function bindPlotPointer(plotBox,pointer,hideTip){
 plotBox.onpointermove=pointer;
 plotBox.onpointerdown=pointer;
 // Lifting a finger fires pointerleave even for a tap in the middle of the plot.
 plotBox.onpointerleave=e=>{if(e.pointerType!=='touch')hideTip()};
 plotBox.onpointercancel=hideTip;
 plotBox.onblur=hideTip;
}

export function assumptionsLayout(compact,collapsed,settingsOpen){
 // A short landscape phone can be wider than the desktop sidebar breakpoint.
 // Keep its launcher visible while assumptions live in the dialog.
 return {wide:compact||collapsed,open:compact?settingsOpen:!collapsed};
}

export function mount(container,snapshot,request,onClose,{saved,onChange,loadTreasury}={}){
 let treasury=null,treasuryRequest=0;
 const stepIcon='<svg aria-hidden="true" width="17" height="12" viewBox="0 0 17 12"><path d="M1 9H5V3H11V6H16" fill="none" stroke="#174f7c" stroke-width="2" stroke-linejoin="round"/></svg>';
 let s=restore(saved),paths=[],geometry,selectedDate=1,hover=-1,advanced=false,drawer=false,collapsed=false,focused='';
 const root=document.createElement('section');root.id='taylor';root.setAttribute('aria-label','Taylor rule calculator');
 const $=sel=>root.querySelector(sel);
 const rulesView=()=>s.mode==='rules';
 const active=()=>rulesView()?s.selected:[s.rule];
 const stars=()=>rulesView()?[s.star]:s.stars;
 const summary=(k,short=false)=>{const [name,v]=estimates[k];return (short&&k==='hlw'?'HLW':name)+'  ·  '+(Array.isArray(v)?'path':per(v??s.real))};
 const outlookName=()=>live.sepName+' SEP';
 const selectedKey=()=>rulesView()?'selected':'stars';
 const edited=()=>Object.values(s.edit).some(obj=>Object.keys(obj).length);
 const field=(key,title,options)=>`<label class="tr-field"><span>${title}</span><select id="tr-${key}" data-key="${key}">${Object.entries(options).map(([v,t])=>`<option value="${v}" ${v===s[key]?'selected':''}>${t}</option>`).join('')}</select></label>`;
 const number=(k,label,step=.1,suffix='%')=>`<label class="tr-field"><span>${label}</span><span class="tr-num"><input data-key="${k}" id="tr-${k}" type="number" step="${step}" min="${bounds[k][0]}" max="${bounds[k][1]}" value="${s[k]}">${suffix}</span></label>`;

 root.innerHTML=`<div class="tr-head"><div class="tr-title"><h2>Taylor rule calculator</h2><p id="tr-range"></p></div>
 <div class="tr-actions">${request?.portable?'':`<button type="button" data-do="back" aria-label="Back to chart" title="Back to chart">${icon('back')}<span>Back to chart</span></button>`}
 <button type="button" data-do="reset" aria-label="Reset" title="Reset all assumptions and edits">${icon('reset')}<span>Reset</span></button></div>
 <div class="tr-buttons"><button type="button" data-do="assumptions">${icon('settings')}Assumptions</button>
 <button type="button" data-do="edit" aria-haspopup="dialog">${icon('edit')}Edit economic outlook</button></div></div>
 <div id="tr-update" role="status" hidden></div>
 <div class="tr-grid">
 <div class="tr-main">
 <div class="tr-phone-controls" hidden>
  <label>Compare<select id="tr-compare"><option value="rules">Policy rules</option><option value="stars">r* estimates</option></select></label>
  <label>Frequency<select id="tr-frequency"><option value="meeting">By meeting</option><option value="quarter">Quarterly</option></select></label>
 </div>
 <div class="tr-chart-top"><h3 id="tr-chart-title">Implied federal funds rate</h3>
 <div class="tr-seg" role="group" aria-label="Comparison"><button type="button" data-do="rules">By policy rule</button><button type="button" data-do="stars">By r* estimate</button></div></div>
 <p id="tr-scenario"></p>
 <div class="tr-timing">
  <div class="tr-calendar">
    <div class="tr-now"><span>Today · midpoint</span><strong id="tr-now"></strong></div>
    <span class="tr-arrow" aria-hidden="true">→</span>
    <label class="tr-picker"><span id="tr-when">Next decision</span><select id="tr-date" aria-label="Inspect a date"></select></label>
    <div class="tr-arrows"><button data-do="prevDate" type="button" aria-label="Previous date">‹</button><button data-do="nextDate" type="button" aria-label="Next date">›</button></div>
  </div>
  <div class="tr-seg tr-period" role="group" aria-label="Time scale">
    <button type="button" data-do="meeting">By meeting</button><button type="button" data-do="quarter">Quarterly</button>
  </div>
 </div>
 <div id="tr-toolbar"><div id="tr-chips"></div><div class="tr-choose"><button data-do="choose" type="button" aria-haspopup="true" aria-expanded="false" aria-controls="tr-pop"></button><div id="tr-pop" hidden></div></div></div>
 <div id="tr-plot" tabindex="0" role="group" aria-label="Implied policy rates. Use left and right arrow keys for values."><div id="tr-figure"></div><div hidden id="tr-tip" aria-live="polite"></div></div>
 <p id="tr-calendar-note"></p>
 <div id="tr-explain" hidden aria-live="polite"></div>
 <div class="tr-guide">
 <div id="tr-market">
  <label id="tr-market-label"><input type="checkbox" id="tr-treasury" aria-label="Treasury-implied path" aria-describedby="tr-asof">${stepIcon}Treasury-implied path</label>
  <div id="tr-market-help">
   <button type="button" id="tr-market-info" data-do="market-info" aria-label="How is the Treasury-implied path calculated?" aria-expanded="false" aria-controls="tr-market-note"><span aria-hidden="true">?</span></button>
   <section id="tr-market-note" hidden aria-labelledby="tr-market-title">
    <button type="button" data-do="market-close" aria-label="Close Treasury explanation">×</button>
    <h4 id="tr-market-title">How we calculate the path</h4>
    <p>Each step is an average short-term rate. Steps change 3, 6 and 12 months after the quote date, even between FOMC meetings.</p>
    <table aria-label="Treasury-implied short rates"><thead><tr><th scope="col" id="tr-market-period">Starts</th><th scope="col">Calculation</th><th scope="col" id="tr-market-rate">Rate</th></tr></thead><tbody id="tr-market-steps"></tbody></table>
    <p>The 6m rate averages two equal periods. Double it and subtract the 3m rate to get the average for months 4–6.</p>
    <p>We adjust 3- and 6-month Treasury bill yields using San Francisco Fed term premiums. The New York Fed’s ACM model supplies the 1- and 2-year averages.</p>
    <a href="chart-genie.html?chart=implied-path" target="_blank" rel="noopener">Open interactive Treasury chart <span aria-hidden="true">↗</span></a>
   </section>
  </div>
  <span id="tr-asof" role="status"></span>
 </div>
 <label><input type="checkbox" data-key="dots"><span class="tr-dia"></span>FOMC year-end median</label>
 <div class="tr-export" role="group" aria-label="Download chart or data">${icon('down')}<button type="button" data-do="png" title="Download a high-resolution PNG" aria-label="Download PNG">PNG</button><button type="button" data-do="csv" title="Download inputs and rates" aria-label="Download CSV">CSV</button></div></div>
 <p id="tr-export-error" role="alert" hidden></p>
 </div>
 <aside class="tr-side" id="tr-side"><div id="tr-controls"></div><div id="tr-alert" role="alert" hidden></div></aside>
 </div>
 <dialog id="tr-dialog" aria-labelledby="tr-dialog-title">
 <div id="tr-dialog-header"><h3 id="tr-dialog-title">Edit economic outlook</h3><button type="button" data-do="finish" autofocus>Done</button></div>
 <div class="tr-live-wrap"><div id="tr-live" role="group" aria-label="Implied federal funds rate paths"></div><div id="tr-live-names"></div></div>
 <div id="tr-panel-body"><section class="tr-sheet"><div class="tr-sheethead"><div><h3>Quarterly values</h3><p id="tr-quarter-hint"></p></div><button type="button" data-do="clear">Restore inputs</button></div>
 <div id="tr-current-inputs"></div>
 <div class="tr-years tr-seg" role="group" aria-label="Four-quarter window"><button data-do="early" type="button" aria-pressed="true"></button><button data-do="later" type="button" aria-pressed="false"></button></div>
 <div class="tr-scroll"><table id="tr-values"><thead><tr><th scope="col">Percent</th>${dates.slice(0,8).map(q=>`<th scope="col"><span>${q.slice(0,5)}</span>${q.slice(5)}</th>`).join('')}</tr></thead><tbody id="tr-inputs"></tbody><tbody id="tr-results"></tbody></table></div></section></div></dialog>
 <details class="tr-method"><summary>Formulas and sources</summary>
 <div class="tr-bench"><div><h4>Check the calculation</h4><p>Each line shows the inputs used for that quarter. The chart uses unrounded values.</p></div>
 <label class="tr-field"><span>Quarter</span><select id="tr-calc-q">${dates.slice(0,8).map((q,i)=>`<option value="${i}">${q}</option>`).join('')}</select></label></div>
 <div id="tr-worked"></div><div id="tr-citations">${citations()}</div></details>`;
 container.classList.add('show-taylor');container.append(root);
 const plotBox=$('#tr-plot'),tip=$('#tr-tip');

 const sheet=$('#tr-dialog'),panel=$('.tr-side'),controlsBox=$('#tr-controls'),alertBox=$('#tr-alert');
 const compact=matchMedia('(max-width: 850px), (max-width: 960px) and (max-height: 500px) and (pointer: coarse)');
 const phone=matchMedia('(max-width: 640px), (max-width: 960px) and (max-height: 500px) and (pointer: coarse)');
 // Keep one set of editing actions, below the plot on phones and in the desktop header.
 function placeActions(){
   if(request?.portable)return;
   const small=phone.matches;
   $('.tr-phone-controls').hidden=!small;
   if(small){
     $('.tr-chart-top').append($('.tr-choose'));
     $('.tr-guide').before($('.tr-buttons'));
     $('.tr-method summary').after($('#tr-range'),$('#tr-scenario'));
     placeCalendarNote();
   }else{
     $('#tr-toolbar').append($('.tr-choose'));
     $('.tr-head').append($('.tr-buttons'));
     $('.tr-title').append($('#tr-range'));
     $('.tr-chart-top').after($('#tr-scenario'));
     $('#tr-plot').after($('#tr-calendar-note'));
   }
 }
 function placeCalendarNote(){
   if(!phone.matches||request?.portable)return;
   // A calendar fallback affects the displayed frequency and must stay visible.
   const note=$('#tr-calendar-note');
   const after=geometry?.firstQuarter===1?$('#tr-plot'):$('#tr-scenario');
   if(after.nextElementSibling!==note)after.after(note);
 }
 if(phone.matches)placeActions();
 phone.addEventListener('change',placeActions);
 function resizeSheet(){
   if(!sheet.open)return;
   const vv=window.visualViewport;
   sheet.style.setProperty('--screen',(vv?.height||window.innerHeight)+'px');
   sheet.style.setProperty('--offset',(vv?.offsetTop||0)+'px');
   previewChart();
 }
 // A viewport resize (including the mobile keyboard) can redraw an in-progress edit.
 let draftPaths=null;
 function previewChart(shown=draftPaths??paths){
   if(!sheet.open)return;
   const box=$('#tr-live'),w=Math.floor(box.getBoundingClientRect().width);
   if(!w)return;
   const h=Math.round(Math.min(w<555?226:247,Math.max(126,(window.visualViewport?.height||window.innerHeight)*.29)));
   box.innerHTML=plot(s,shown,w,{height:h,mini:true,focus:focused,treasury}).out;
   const legend=treasury?[...shown,treasury]:shown;
   $('#tr-live-names').innerHTML=legend.map(l=>`<span style="color:${l.color}"><i></i>${l.name}</span>`).join('');
 }
 function sideBar(){
   const {wide,open}=assumptionsLayout(compact.matches,collapsed,sheet.open&&sheet.dataset.view==='settings');
   root.classList.toggle('tr-wide',wide);
   $('#tr-scenario').hidden=!collapsed&&!compact.matches&&!edited();
   const b=$('[data-do=assumptions]');
   b.setAttribute('aria-expanded',String(open));
   b.setAttribute('aria-controls',compact.matches?'tr-dialog':'tr-side');
   b.title=compact.matches?'Open assumptions':(open?'Hide assumptions':'Show assumptions');
 }
 function openSheet(which){
   showDrawer(false);hideTip();
   const settings=which==='settings';
   sheet.dataset.view=which;
   $('#tr-dialog-title').textContent=settings?'Assumptions':'Edit economic outlook';
   $('.tr-sheet').hidden=settings;
   if(settings)$('#tr-panel-body').append(controlsBox);
   rejectedField=null;alertBox.hidden=true;
   $('#tr-dialog-header').after(alertBox);
   sheet.showModal();sideBar();resizeSheet();
   $('#tr-panel-body').scrollTop=0;
   $('[data-do=finish]').focus({preventScroll:true});
 }
 let rejectedField=null;
 function endSheet(action){
   if(!sheet.open)return;
   if(sheet.contains(document.activeElement))document.activeElement.blur();
   // A change can fire before the Done click or during the blur above.
   const rejected=rejectedField;
   rejectedField=null;
   if(action==='finish'&&sheet.contains(rejected)){
     rejected.focus();
     return;
   }
   sheet.close();
   panel.append(controlsBox,alertBox);
   alertBox.hidden=true;sideBar();
 }
 sheet.addEventListener('cancel',e=>{e.preventDefault();endSheet()});
 sheet.addEventListener('click',e=>{if(e.target===sheet){
  const r=sheet.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)endSheet();
 }});
 compact.addEventListener('change',sideBar);
 window.visualViewport?.addEventListener('resize',resizeSheet);
 window.visualViewport?.addEventListener('scroll',resizeSheet);
 function describe(k){
   if(rulesView())return ruleGuide(s,k);
   const [name,v,date,details]=estimates[k];
   return `<p>${date} · ${Array.isArray(v)?'Forecast r* from '+per(v[0])+' to '+per(v[7]):'Fixed r* of '+per(v??s.real)}. ${details}</p><b class="tr-caption">${rules[s.rule][0]}</b>`+ruleGuide(s,s.rule);
 }
 function explain(){
   const selected=paths.find(l=>l.k===focused),box=$('#tr-explain');
   box.hidden=!selected;
   if(!selected){focused='';box.innerHTML='';return}
   box.style.setProperty('--accent',selected.color);
   box.innerHTML=`<header><strong>${selected.name}</strong><span>${dates[7]} · Fed funds ${p2(selected.values[7])}</span><button type="button" data-do="unfocus" aria-label="Close explanation">×</button></header>${describe(focused)}`;
 }
 function chooseFocus(key){
   focused=focused===key?'':key;
   root.querySelectorAll('[data-focus]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.focus===focused)));
   explain();draw();
   if(focused)$('#tr-explain').scrollIntoView({block:'nearest',behavior:motion()});
 }
 function motion(){return matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'}
 function labelSmoothing(){
   if(!$('#tr-rho'))return;
   $('#tr-weight').textContent=percent(s.rho);
   $('#tr-rho').setAttribute('aria-valuetext',percent(s.rho)+' smoothing');
   $('#tr-rho').style.setProperty('--pct',s.rho/.99*100+'%');
   $('#tr-speed').textContent=`The rate moves ${percent(1-s.rho)} toward the Taylor rate each quarter.`;
 }
 function scenario(){
  const keys=active(),items=[outlookName()+(edited()?' · Edited':'')];
  if(!rulesView())items.push(rules[s.rule][0]);
  else if(keys.some(k=>realRules.includes(k)))items.push(s.star==='sep'?'r*\u00a0'+per(estimates.sep[1])+'\u00a0(SEP)':'r* '+summary(s.star,true).replace(/ *· */g,' '));
  if(keys.some(k=>realRules.includes(k)))items.push('u*\u00a0'+per(s.uStar));
  if(keys.some(k=>!['cgg','ow','forward'].includes(k)))items.push(s.measure==='core'?'Core PCE':'Headline PCE');
  if(keys.some(k=>['smooth','smooth93'].includes(k)))items.push(percent(s.rho)+'\u00a0smoothing');
  return items.join('  ·  ');
 }

 function controls(){
  if(rejectedField?.dataset.key==='real'&&!stars().includes('custom')){rejectedField=null;alertBox.hidden=true}
  advanced=$('#tr-advanced')?.open??false;
  const r=rulesView(),f=active(),sm=f.some(k=>k==='smooth'||k==='smooth93'),hasRate=stars().includes('custom');
  const needsSeed=f.some(k=>['smooth','smooth93','fd','ow','cgg','custom'].includes(k));
  const anyReal=f.some(k=>realRules.includes(k)),pceOnly=f.every(k=>['cgg','ow','forward'].includes(k));
  const fixed=!r||!anyReal?null:estimates[s.star];
  $('#tr-controls').innerHTML=`<div class="tr-controls-top"><h3>Assumptions</h3><span id="tr-status"></span><button type="button" data-do="collapse" aria-label="Hide assumptions" title="Hide assumptions">${icon("hide")}</button></div>
  ${r?anyReal?field('star','Neutral real rate (r*)',Object.fromEntries(starKeys.map(k=>[k,k==='custom'?'Custom rate':summary(k,true)]))):'<p>These rate changes are independent of r* and u*.</p>':field('rule','Policy rule',Object.fromEntries(realRules.map(k=>[k,rules[k][0]])))}
  ${fixed&&s.star!=='custom'?`<div class="tr-small">${s.star==='sep'?fixed[3]:fixed[2]+' · '+(s.star==='dsge'?'Short-run forecast':s.star==='hlw'?fixed[0]:'Held constant')}</div>`:''}
  ${hasRate&&anyReal?number('real','Custom real rate',.05):''}
  ${anyReal?`<div class="tr-natural">${number('uStar','Long-run unemployment (u*)',.05)}<button type="button" data-do="use-sep-u" id="tr-use-u" aria-label="Use the latest SEP unemployment rate"></button></div>`:''}
  ${!pceOnly?field('measure','Inflation measure',{core:'Core PCE',headline:'Headline PCE'}):'<p>Uses headline PCE inflation.</p>'}
  ${sm?`<label class="tr-rho"><span>Smoothing <output id="tr-weight" for="tr-rho"></output></span><input data-key="rho" id="tr-rho" aria-label="Smoothing" aria-describedby="tr-speed" type="range" value="${s.rho}" min="0" max=".99" step=".01"><small id="tr-speed"></small></label>`:''}
  ${f.includes('custom')?`<div class="tr-pair">${number('alpha','Inflation α',.05,'')}${number('beta','u* − u weight β',.05,'')}</div>${number('inertia','Custom smoothing ρ',.01,'')}`:''}
  <details id="tr-advanced" ${needsSeed?'':'hidden'} ${advanced?'open':''}><summary>More settings</summary>

  ${needsSeed?field('seed','Prior rate for recursive rules',{mid:'Current midpoint · '+per(live.mid,3),avg:label(live.q)+' mean · '+per(live.avg,3),effr:'EFFR mean · '+per(live.effr,3),user:'Custom starting rate'}):''}
  ${needsSeed&&s.seed==='user'?number('rate','Starting rate',.125):''}
  </details>`;

  labelSmoothing();sideBar();
  $('[data-key="dots"]').checked=s.dots;
  $('#tr-treasury').checked=s.treasury;
  $('#tr-chart-title').textContent=r?'Implied federal funds rate':'Federal funds rate paths';
  for(const k of ['rules','stars'])$('[data-do="'+k+'"]').setAttribute('aria-pressed',String(s.mode===k));
 }

 function marketChip(){
   $('#tr-chips .tr-market-key')?.remove();
   if(treasury)$('#tr-chips').insertAdjacentHTML('beforeend',`<span class="tr-key tr-market-key" style="--line:${treasury.color}"><span>${stepIcon}Treasury${rulesView()?'':'<span class="tr-input-note">Market average</span>'}<b data-pick="treasury"></b></span><button type="button" data-do="hide-treasury" aria-label="Hide Treasury-implied path">×</button></span>`);
 }
 function chips(){
  const r=rulesView(),list=s[selectedKey()],all=r?rules:estimates;
  $('#tr-toolbar').classList.toggle('tr-by-star',!r);
  const legend=k=>r?`${all[k][0]}${icon('info')}<b data-pick="${k}"></b>`:
    `<span class="tr-source">${k==='hlw'?'HLW':all[k][0]}${icon('info')}</span>
     <span class="tr-input-note" data-neutral="${k}"></span>
     <span class="tr-policy-output">Fed funds <b data-pick="${k}"></b></span>`;
  $('#tr-chips').innerHTML=list.map(k=>`<span class="tr-key" style="--line:${colors[k]}"><button type="button" data-focus="${k}" aria-pressed="${focused===k}" aria-controls="tr-explain" title="Explain ${all[k][0]}"><i></i>${legend(k)}</button>
   ${list.length>1?`<button type="button" data-toggle="${k}" title="Remove ${all[k][0]}" aria-label="Remove ${all[k][0]}">×</button>`:''}</span>`).join('');
  marketChip();
  const button=$('[data-do="choose"]');button.innerHTML=icon('add')+(r?'Rules':'r* inputs');
  $('#tr-pop').innerHTML=`<div class="tr-pophead">${r?'Policy rules':'Neutral real rate (r*)'}<button data-do="done" type="button">Done</button></div>`+
    Object.keys(all).map(k=>`<div class="tr-option"><label><input type="checkbox" data-toggle="${k}" ${list.includes(k)?'checked':''} ${list.includes(k)&&list.length===1?'disabled':''}><span>${r?all[k][0]:summary(k)}</span></label><button type="button" data-help="${k}" aria-label="About ${all[k][0]}" aria-expanded="false" aria-controls="tr-help-${k}">${icon('info')}</button></div><div id="tr-help-${k}" class="tr-help" hidden></div>`).join('')+
    (r?'':'<p>Both first-difference rules omit r*.</p>');
  showDrawer(drawer);
 }
 function showDrawer(v){
  drawer=v;
  const pop=$('#tr-pop');pop.hidden=!v;
  const button=$('[data-do="choose"]');
  button.setAttribute('aria-expanded',String(v));
  if(v){
   const box=pop.offsetParent.getBoundingClientRect(),anchor=button.getBoundingClientRect();
   pop.style.left=(window.innerWidth<=600?12:Math.max(0,Math.min(anchor.left-box.left,box.width-pop.offsetWidth)))+'px';
   pop.style.right='auto';
   pop.style.top=(anchor.bottom-box.top+6)+'px';
  }
 }
 const labels={core:'Core PCE · 4Q',headline:'Headline PCE · 4Q',u:'Unemployment',qoq:'PCE · Q/Q ann.'};
 function used(){
  const f=active(),keys=new Set();
  if(f.some(k=>!['forward','ow','cgg'].includes(k)))keys.add(s.measure);
  if(f.some(k=>['forward','ow'].includes(k)))keys.add('headline');
  if(f.includes('cgg'))keys.add('qoq');
  keys.add('u');

  return [...keys];
 }
 function grid(){
  const d=inputs(s);
  $('#tr-current-inputs').innerHTML=live.current?`<strong>${label(live.q)} · Current quarter</strong>`+
    used().map(k=>`<label>${labels[k]}<input data-path="${k}" data-idx="-1" type="number" step="any" min="${bounds[k][0]}" max="${bounds[k][1]}" aria-label="${label(live.q)+' '+labels[k]}" value="${s.edit[k]?.[-1]??+d[k][-1].toFixed(3)}" class="${s.edit[k]?.[-1]!=null?'tr-changed':''}"></label>`).join(''):'';
  $('#tr-inputs').innerHTML=used().map(k=>`<tr><th scope="row">${labels[k]}</th>${d[k].slice(0,8).map((v,i)=>`<td><input type="number" min="${bounds[k][0]}" max="${bounds[k][1]}" step="any" aria-label="${dates[i]+' '+labels[k]}" value="${s.edit[k]?.[i]??v.toFixed(3).replace(/(\.\d\d)0$/,'$1')}" data-idx="${i}" data-path="${k}" class="${s.edit[k]?.[i]!=null?'tr-changed':''}"></td>`).join('')}</tr>`).join('');
 }

 function pick(index,notify=true){
   if(!geometry)return;
   const {ticks,tracks,X}=geometry;
   selectedDate=Math.min(ticks.length-1,Math.max(1,index));
   const t=ticks[selectedDate];
   $('#tr-date').value=String(selectedDate);
   $('#tr-when').textContent=t.kind==='meeting'?(selectedDate===1?'Next decision':'Decision date'):'Quarter end';
   $('[data-do=prevDate]').disabled=selectedDate===1;
   $('[data-do=nextDate]').disabled=selectedDate===ticks.length-1;
   for(const l of tracks){
     const badge=$(`[data-pick="${l.k}"]`);
     if(badge)badge.textContent=l.values[selectedDate]==null?'—':p2(l.values[selectedDate]);
     const input=$('[data-neutral="'+l.k+'"]');
     if(input)input.textContent=(l.k==='dsge'?'Forecast r* ':'Fixed r* ')+per(neutral(s,l.k,t.index));
   }
   const spot=$('#tr-figure .tr-selected');
   spot?.setAttribute('transform',`translate(${X(selectedDate)},0)`);
   if(notify)onChange?.();
 }
 function scaleControls(){
   const {ticks,meeting,firstQuarter}=geometry;
   const list=ticks.slice(1).map((t,i)=>`<option value="${i+1}"${t.date?' data-decision="'+t.date+'"':''}>${t.title}</option>`).join('');
   if($('#tr-date').innerHTML!==list)$('#tr-date').innerHTML=list;
   $('#tr-now').textContent=per(live.mid,3);
   $('#tr-compare').value=s.mode;
   $('#tr-frequency').value=s.frequency;
   for(const k of ['meeting','quarter'])$(`[data-do="${k}"]`).setAttribute('aria-pressed',String(k===s.frequency));
   const tip=$('#tr-calendar-note');
   tip.hidden=!meeting;
   placeCalendarNote();
   tip.textContent=firstQuarter===1?'No future decision dates published. Showing quarterly estimates.':
    'Estimates split each quarter’s rate change evenly across decisions.'+(firstQuarter>1?' Shading marks quarter ends after '+ticks[firstQuarter-1].title+'.':'');
   pick(selectedDate,false);
 }
 $('#tr-date').onchange=()=>pick(Number($('#tr-date').value));

 function draw(){
  const w=Math.floor(plotBox.getBoundingClientRect().width); if(!w)return;
  geometry=plot(s,paths,w,{focus:focused,treasury});$('#tr-figure').innerHTML=geometry.out; scaleControls();hideTip();previewChart();
 }
 function renderValues(shown){
  $('#tr-results').innerHTML=shown.map(l=>`<tr><th scope="row" style="color:${l.color}">${rulesView()?l.name:`${l.k==='hlw'?'HLW':l.name}<small>Fed funds</small>`}</th>${l.values.map(v=>`<td>${f2.format(v)}</td>`).join('')}</tr>`).join('')+
    (s.dots?`<tr><th scope="row">FOMC year-end</th>${sepDots.map(v=>`<td>${v===null?'—':f2.format(v)}</td>`).join('')}</tr>`:'')+
    (treasury?`<tr><th scope="row" style="color:${treasury.color}">Treasury-implied</th>${dates.slice(0,8).map((_,i)=>{
      const rate=treasury.rateOn(quarterDate(i));
      return `<td>${rate==null?'—':f2.format(rate)}</td>`;
    }).join('')}</tr>`:'');
 }
 function update(){
  $('#tr-range').innerHTML='Today – '+dates[7]+' <span>·</span> SEP '+live.sepDate;
  const useU=$('#tr-use-u');
  if(useU){useU.disabled=!s.customU;useU.textContent=useU.disabled?'SEP default':'Use SEP '+per(live.longU)}
  paths=lines(s);renderValues(draftPaths??paths);
  $('#tr-worked').innerHTML=worked(s,paths,Number($('#tr-calc-q').value));
  $('#tr-status').textContent=edited()?'Edited inputs':'';
  $('[data-do="clear"]').hidden=!edited();
  $('#tr-quarter-hint').textContent=live.sepDate+' SEP medians, interpolated between fourth quarters. Edit the blue cells to try your own outlook.';
  $('#tr-scenario').textContent=scenario();
  $('#tr-scenario').hidden=!collapsed&&!compact.matches&&!edited();
  explain();
  draw();
 }
 function rebuild(){controls();chips();grid();update()}
 function hideTip(){hover=-1;tip.hidden=true;$('#tr-figure .tr-hair')?.setAttribute('visibility','hidden')}

 function inspect(i){
  if(!geometry)return;
  const {tracks,ticks}=geometry,t=ticks[i];
  if(!t)return;
  hover=i;
  const x=geometry.X(i);
  const hair=$('.tr-hair');hair.setAttribute('visibility','visible');hair.setAttribute('transform','translate('+x+' 0)');
  tip.innerHTML=i===0?`<b>Today · ${stamp(live.today,true)}</b><div>Target midpoint <b>${per(live.mid,3)}</b></div>`:
    `<b>${t.title} · ${!rulesView()?'Fed funds':t.kind==='meeting'?'FOMC estimate':'Quarter end'}</b>`+
    tracks.filter(l=>!l.points).map(l=>`<div><span style="color:${l.color}">${l.name}</span><b>${p2(l.values[i])}</b></div>`).join('')+
    (s.dots&&t.dot!=null?`<div><span>FOMC median</span><b>${p2(t.dot)}</b></div>`:'');
  if(treasury){
   const step=treasury.stepOn(tickDate(t));
   tip.innerHTML+=`<div><span style="color:${treasury.color}">Treasury · ${step?.period??'Beyond 2 years'}</span><b>${step?p2(step.rate):'—'}</b></div>`;
  }
  tip.hidden=false;tip.style.left=Math.max(0,Math.min(geometry.W-tip.offsetWidth,x<geometry.W/2?x+12:x-tip.offsetWidth-12))+'px';
 }
 function pointer(e){
  if(!geometry)return;
  const x=e.clientX-plotBox.getBoundingClientRect().left,end=geometry.ticks.length-1;
  const i=Math.max(0,Math.min(end,Math.round(end*(x-geometry.L)/(geometry.R-geometry.L))));
  if(i>0&&(e.type==='pointerdown'||(e.pointerType==='touch'&&i!==selectedDate)))pick(i);
  if(i!==hover)inspect(i);
 }
 bindPlotPointer(plotBox,pointer,hideTip);
 plotBox.onkeydown=e=>{
  if(geometry&&['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
   e.preventDefault();
   const end=geometry.ticks.length-1;
   const i=e.key==='Home'?0:e.key==='End'?end:Math.min(end,Math.max(0,(hover<0?selectedDate:hover)+(e.key==='ArrowLeft'?-1:1)));
   if(i>0)pick(i);
   inspect(i);
  }
 };

 function csv(){
  const d=inputs(s),real=stars(),f=active(),lags=lagU.concat(d.u);
  if(live.current)lags[3]=d.u[-1];
  const basis=[...(f.some(k=>!['ow','forward','cgg'].includes(k))?[s.measure+' 4Q']:[]),...(f.some(k=>['ow','forward'].includes(k))?['headline 4Q t+3']:[]),...(f.includes('cgg')?['headline QoQ annualized t+1']:[])].join(' / ');

  const {tracks,ticks}=timeline(s,paths);
  const names=tracks.map(l=>rulesView()?l.name:'Fed funds (%) · '+rules[s.rule][0]+' · '+l.name);
  const rows=[['Date','Period','Quarter','Outlook','Inflation measures','Core PCE 4Q','Headline PCE 4Q','Headline PCE QoQ annualized','Unemployment','Unemployment lag 4','u*','Inflation target','Smoothing','Initial rate','Custom alpha','Custom unemployment beta','Custom inertia','Unemployment t-1','Unemployment t-2','Headline PCE 4Q t+3','Annualized headline PCE QoQ t+1','Unemployment t+1',
   ...real.map(k=>(rulesView()?'r* ':'r* input (%) · ')+estimates[k][0]),...names,...(treasury?['Treasury-implied (%) as of '+treasury.asOf]:[]),'SEP funds median']];
  ticks.forEach((tick,j)=>{
    const i=tick.index;
    const values=tracks.map(l=>l.values[j]);
    if(treasury)values.push(treasury.rateOn(tickDate(tick)));
    if(!j){
      rows.push([live.today,'Current midpoint',label(live.q),...Array(rows[0].length-4-values.length).fill(null),...values,null]);
      return;
    }
    const input=k=>d[k][i];
    rows.push([tickDate(tick),tick.kind==='meeting'?'Meeting estimate':'Quarter end',tick.quarter,
     outlookName()+(edited()?' edited':''),basis,input('core'),input('headline'),input('qoq'),input('u'),i<0?live.frame.yearAgo:lags[i],
     s.uStar,TARGET,s.rho,seed(s),s.alpha,s.beta,s.inertia,lags[i+3],lags[i+2],d.headline[i+3],d.qoq[i+1],d.u[i+1],...real.map(k=>neutral(s,k,i)),...values,tick.dot]);
  });
  saveBlob(new Blob(['\ufeff'+rows.map(r=>r.map(x=>typeof x==='number'?+x.toFixed(8):x).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),'csv');
 }
 function toggle(k,keyboardRemove=false){
  const a=s[selectedKey()],index=a.indexOf(k);
  if(index>=0){if(a.length===1)return;a.splice(index,1)}else a.push(k);
  if(k===focused)focused='';
  const y=$('#tr-pop').scrollTop;rebuild();$('#tr-pop').scrollTop=y;
  if(drawer)$('#tr-pop input[data-toggle="'+k+'"]').focus({preventScroll:true});
  else if(keyboardRemove&&index>=0){
   // Rebuilding removed the focused button. Prefer the next label, then the previous one.
   const neighbor=a[index]??a[index-1];
   $('[data-focus="'+neighbor+'"]').focus();
  }
  onChange?.();
 }
 const marketInfo=$('#tr-market-info'),marketNote=$('#tr-market-note');
 function toggleMarketNote(open){
   marketInfo.setAttribute('aria-expanded',String(open));
   marketNote.hidden=!open;
   if(open)marketNote.scrollIntoView({block:'nearest'});
 }
 function changeView(action){
   if(action==='meeting'||action==='quarter'){
     s.frequency=action;selectedDate=1;update();
   }else{
     s.mode=action;focused='';drawer=false;$('#tr-alert').hidden=true;rebuild();
   }
   onChange?.();
 }
 $('#tr-compare').onchange=$('#tr-frequency').onchange=e=>changeView(e.target.value);
 root.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.focus)return chooseFocus(b.dataset.focus);
  if(b.dataset.help){
    const k=b.dataset.help,help=$('#tr-help-'+k);
    help.hidden=!help.hidden;b.setAttribute('aria-expanded',String(!help.hidden));
    if(!help.hidden){help.innerHTML=describe(k);help.scrollIntoView({block:'nearest'})}
    return;
  }
  if(b.dataset.toggle)return toggle(b.dataset.toggle,e.detail===0);
  const a=b.dataset.do;
  if(a==='market-info')return toggleMarketNote(marketNote.hidden);
  if(a==='market-close'){toggleMarketNote(false);marketInfo.focus({preventScroll:true});return}
  if(a==='choose'||a==='done'){showDrawer(a==='choose'&&!drawer);if(!drawer)$('[data-do="choose"]').focus();return}
  if(a==='prevDate'||a==='nextDate'){pick(selectedDate+(a==='nextDate'?1:-1));return}
  if(['meeting','quarter','rules','stars'].includes(a))return changeView(a);
  if(a==='hide-treasury'){
    $('#tr-treasury').click();
    if(e.detail===0)$('#tr-treasury').focus({preventScroll:true});
    return;
  }
  if(a==='csv')return csv();
  if(a==='png'){
    const err=$('#tr-export-error');err.hidden=true;
    downloadPNG(s,paths,scenario(),treasury).catch(()=>{err.textContent='Could not save the chart. Try again.';err.hidden=false});return;
  }
  if(a==='edit')return openSheet('edit');
  if(a==='finish')return endSheet(a);
  if(a==='unfocus'){
    const key=focused;chooseFocus('');$('[data-focus="'+key+'"]')?.focus({preventScroll:true});return;
  }
  if(a==='collapse'||a==='assumptions'){
    if(compact.matches)return openSheet('settings');
    collapsed=!collapsed;sideBar();update();
    if(a==='collapse')$('[data-do=assumptions]').focus({preventScroll:true});return;
  }
  if(a==='back')return onClose(true);
  if(a==='early'||a==='later'||a==='reset'){
   root.classList.toggle('tr-later',a==='later');
   for(const b of root.querySelectorAll('.tr-years button'))b.setAttribute('aria-pressed',String(b.dataset.do===(a==='later'?'later':'early')));
   if(a!=='reset')return;
   focused='';collapsed=false;selectedDate=1;s=initial();$('#tr-update').hidden=true;$('#tr-advanced').open=false;drawer=false;$('#tr-alert').hidden=true;
  }
  if(a==='reset')refreshTreasury();
  if(a==='use-sep-u'){s.uStar=live.longU;s.customU=false;rejectedField=null;alertBox.hidden=true}
  if(a==='clear'){
   s.edit={};
   rejectedField=null;
   alertBox.hidden=true;
  }
  rebuild();onChange?.();
 });
 root.addEventListener('change',e=>{
  const el=e.target,k=el.dataset.key;
  if(el.dataset.toggle)return toggle(el.dataset.toggle);
  if(el.type==='number'){
   const key=el.dataset.path||k, v=el.valueAsNumber;
   draftPaths=null;
   if(!valid(key,v)){el.value=k?s[k]:(s.edit[key]?.[el.dataset.idx]??el.defaultValue);
    rejectedField=el;
    alertBox.textContent='Use a value between '+bounds[key][0]+' and '+bounds[key][1]+'. The previous value was restored.';alertBox.hidden=false;return}
   rejectedField=null;alertBox.hidden=true;
   if(k){s[k]=v;if(k==='uStar')s.customU=true;if(k==='real')chips()}else{
    (s.edit[key]??={})[el.dataset.idx]=v;el.classList.add('tr-changed');
   }
   update();onChange?.();return
  }
  if(!k||el.type==='range')return;

  s[k]=el.type==='checkbox'?el.checked:el.value;
  rebuild();if(k!=='dots')$('#tr-'+k)?.focus({preventScroll:true});onChange?.();
 });
 root.addEventListener('input',e=>{
  const el=e.target;
  // Preview valid input immediately. Commit to the saved scenario only on change.
  if(el.type==='number'&&sheet.open){
    const k=el.dataset.key,key=el.dataset.path||k,v=el.valueAsNumber;
    draftPaths=null;
    if(valid(key,v)){
      const draft=structuredClone(s);
      if(k)draft[k]=v;
      else (draft.edit[key]??={})[el.dataset.idx]=v;
      draftPaths=lines(draft);
    }
    previewChart();renderValues(draftPaths??paths);return;
  }
  if(e.target.dataset.key!=='rho')return;
  s.rho=e.target.valueAsNumber;labelSmoothing();update();onChange?.()
 });
 root.addEventListener('focusout',e=>{if(e.target.type==='number')draftPaths=null});
 root.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.type==='number'){e.preventDefault();e.target.blur()}
 });
 root.addEventListener('focusin',e=>{if(e.target.type==='number')e.target.select()});
 const dismissMarketNote=e=>{
   if(!marketNote.hidden&&!$('#tr-market-help').contains(e.target))toggleMarketNote(false);
 };
 document.addEventListener('focusin',dismissMarketNote);
 const outside=e=>{dismissMarketNote(e);if(drawer&&!$('.tr-choose').contains(e.target))showDrawer(false);if(!plotBox.contains(e.target))hideTip()};
 const escape=e=>{if(e.key!=='Escape'||sheet.open)return;
   if(!marketNote.hidden){toggleMarketNote(false);marketInfo.focus({preventScroll:true});return}
   if(drawer){showDrawer(false);$('[data-do="choose"]').focus()}else if(hover>=0)hideTip();else if(focused)chooseFocus('');else if(!request?.portable&&root.contains(e.target))onClose(true)};
 document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
 const formula=$('.tr-method'),quarterField=$('#tr-calc-q');
 quarterField.onchange=()=>{$('#tr-worked').innerHTML=worked(s,paths,Number(quarterField.value));onChange?.()};
 formula.ontoggle=()=>onChange?.();

 // Indices can shift when a meeting passes or a new quarter starts.
 function calendarSelection(){
   const t=geometry?.ticks[selectedDate];
   return {inspection:t && tickDate(t),formulaQuarter:live.q+1+Number(quarterField.value)};
 }
 function alignDates(selection){
   const heads=$('#tr-values thead tr').cells,sel=$('#tr-calc-q');
   sel.querySelector('option[value="-1"]')?.remove();
   dates.slice(0,8).forEach((date,i)=>{
     heads[i+1].innerHTML=`<span>${date.slice(0,5)}</span>${date.slice(5)}`;
     sel.options[i].textContent=date;
   });
   if(live.current){
     sel.prepend(new Option(label(live.q)+' · current','-1'));
     sel.value='-1';
   }
   const ticks=timeline(s,[]).ticks;
   selectedDate=Math.max(1,ticks.findIndex((t,i)=>i>0 && tickDate(t)===selection?.inspection));
   const option=Array.from(sel.options).find(o=>live.q+1+Number(o.value)===selection?.formulaQuarter);
   sel.value=(option || sel.options[0]).value;
   for(const [k,i] of [['early',0],['later',4]]){
     const a=dates[i],b=dates[i+3];
     $('[data-do='+k+']').textContent=a.slice(5)==='Q1'?a.slice(0,4):a.slice(5)+' '+a.slice(2,4)+' – '+b.slice(5)+' '+b.slice(2,4);
   }
   $('#tr-citations').innerHTML=citations();
 }
 // Recheck on return to the tab, after a dashboard refresh and at the quarter boundary.
 // A pending release waits for the user to finish editing so keyboard input is safe.
 let closed=false,checking=false,checkedAt=Date.now(),pending=null;
 const marketToggle=$('#tr-treasury'),marketDate=$('#tr-asof');
 $('#tr-market').hidden=!loadTreasury;
 function showTreasury(curve,message){
   treasury=curve;
   marketToggle.checked=s.treasury;
   marketDate.textContent=message;
   const annual=curve?.steps.length===2;
   const formulas=annual?['1y','2 × 2y − 1y']:['3m','2 × 6m − 3m','2 × 1y − 6m','2 × 2y − 1y'];
   const periods=['1–3','4–6','7–12','13–24'];
   $('#tr-market-period').textContent=curve?'Starts':'Months';
   $('#tr-market-rate').hidden=!curve;
   $('#tr-market-steps').innerHTML=formulas.map((formula,i)=>{
     const step=curve?.steps[i];
     return `<tr><th scope="row">${step?stamp(step.date,true):periods[i]}</th><td>${formula}</td>${step?`<td>${p2(step.rate)}</td>`:''}</tr>`;
   }).join('');
   for(const b of root.querySelectorAll('.tr-export button'))b.disabled=Boolean(loadTreasury&&s.treasury&&!curve);
   marketChip();update();
 }
 async function refreshTreasury(){
   const id=++treasuryRequest;
   if(!loadTreasury||!s.treasury){showTreasury(null,'');return}
   if(treasury&&treasury.end<live.today)treasury=null;
   if(!treasury)showTreasury(null,'Loading…');
   try{
     const curve=treasuryCurve(await loadTreasury());
     if(closed||id!==treasuryRequest)return;
     if(curve.rateOn(live.today)==null||treasury&&curve.asOf<treasury.asOf)throw Error('No current Treasury path');
     if(curve.asOf!==treasury?.asOf||JSON.stringify(curve.steps)!==JSON.stringify(treasury.steps))
       showTreasury(curve,stamp(curve.asOf,true));
     else marketDate.textContent=stamp(curve.asOf,true);
   }catch{
     if(closed||id!==treasuryRequest)return;
     if(!treasury)s.treasury=false;
     showTreasury(treasury,treasury?stamp(treasury.asOf,true)+' · Refresh unavailable':'Unavailable · Select to retry');
   }
 }
 marketToggle.onchange=()=>{
   s.treasury=marketToggle.checked;
   refreshTreasury();onChange?.();
 };
 function adopt(){
   if(closed||!pending||drawer||sheet.open||root.contains(document.activeElement)&&document.activeElement.matches('input,select'))return;
   const prev=live,v=pending;pending=null;
   const next=buildWindow(v);
   if(next.today===prev.today&&next.decisions[0]===prev.decisions[0]&&JSON.stringify(v)===JSON.stringify(prev.asof)){
    if($('#tr-update').textContent.startsWith('Refresh unavailable'))$('#tr-update').hidden=true;
    return;
   }
   const selection=calendarSelection();
   configure(v);
   s=restore({state:s});alignDates(selection);rebuild();onChange?.();
   const status=$('#tr-update');
   if(prev.q===live.q&&prev.decisions[0]===live.decisions[0]&&JSON.stringify(prev.asof)===JSON.stringify(v))return;
   status.textContent=(prev.q!==live.q?'Window advanced to '+live.range+'. ': '')+
     (prev.asof.sep.date!==v.sep.date?'New SEP · '+live.sepDate+'. ':'')+
     'Updated with published data.'+(edited()?' Your quarterly edits were retained.':'');
   status.hidden=false;
 }
 async function synchronize(force=false){
   if(closed||checking||document.hidden)return;
   const roll=live.today!==nyDate()||live.decisions[0]===live.today&&!decisionsForDay(live.asof.meetings,live.today).includes(live.today);
   if(roll){pending=pending||live.asof;adopt()}
   if(!force&&!roll&&Date.now()-checkedAt<15*60*1000){adopt();return}
   checking=true;checkedAt=Date.now();
   if(s.treasury)refreshTreasury();
   try{
     const v=await getRelease();
     if(closed)return;
     buildWindow(v);
     if(v.sep.date>=live.asof.sep.date){pending=v;adopt()}
   }catch{
     if(!closed){
       $('#tr-update').textContent='Refresh unavailable. Using the last verified data.';
       $('#tr-update').hidden=false;
     }
   }finally{checking=false}
 }
 const visible=()=>synchronize(Date.now()-checkedAt>60000);
 const resume=()=>setTimeout(adopt,0);
 const timer=setInterval(()=>synchronize(),60000);
 document.addEventListener('visibilitychange',visible);
 root.addEventListener('focusout',resume);
 sheet.addEventListener('close',resume);

 formula.open=saved?.formulaOpen===true;
 alignDates(saved);rebuild();if(loadTreasury&&s.treasury)refreshTreasury();
 // The generated SVG can resize the observed plot itself during rotation.
 let resizeFrame;
 const observer=new ResizeObserver(()=>{
   cancelAnimationFrame(resizeFrame);
   resizeFrame=requestAnimationFrame(draw);
 });
 observer.observe(plotBox);observer.observe(sheet);
 return {ids:[],refresh:()=>synchronize(true),snapshot:()=>({type:'taylor',state:structuredClone(s),...calendarSelection(),formulaOpen:formula.open}),close(){
   closed=true;clearInterval(timer);document.removeEventListener('visibilitychange',visible);
   observer.disconnect();cancelAnimationFrame(resizeFrame);compact.removeEventListener('change',sideBar);
   phone.removeEventListener('change',placeActions);
   window.visualViewport?.removeEventListener('resize',resizeSheet);window.visualViewport?.removeEventListener('scroll',resizeSheet);
   if(sheet.open)sheet.close();
   if(!request?.portable && new URLSearchParams(location.search).get('calculator')==='taylor'){
    const url=new URL(location.href);url.searchParams.delete('calculator');
    history.replaceState(history.state,'',url);
   }
   document.removeEventListener('focusin',dismissMarketNote);
   document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);root.remove();container.classList.remove('show-taylor')
 }};
}
