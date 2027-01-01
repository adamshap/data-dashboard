import assert from 'node:assert/strict';
import {initial,calculate,inputs,neutral,lines,restore,seed,configure,timeline,buildWindow,treasuryCurve,treasuryTrack,bindPlotPointer,assumptionsLayout} from '../../assets/taylor.mjs';
import {readFileSync} from 'node:fs';
// The compact dialog must retain its launcher even above 850px in landscape.
assert.deepEqual(assumptionsLayout(true,false,false),{wide:true,open:false});
assert.deepEqual(assumptionsLayout(true,false,true),{wide:true,open:true});
assert.deepEqual(assumptionsLayout(false,false,false),{wide:false,open:true});
assert.deepEqual(assumptionsLayout(false,true,false),{wide:true,open:false});
{
 const plot={};
 let visible=false;
 bindPlotPointer(plot,()=>{visible=true},()=>{visible=false});
 plot.onpointerdown({pointerType:'touch'});
 plot.onpointerleave({pointerType:'touch'});
 assert.equal(visible,true,'the touch readout survives finger lift');
 plot.onpointercancel({pointerType:'touch'});
 assert.equal(visible,false);
 for(const pointerType of ['mouse','pen']){
  plot.onpointermove({pointerType});
  assert.equal(visible,true);
  plot.onpointerleave({pointerType});
  assert.equal(visible,false);
 }
 plot.onpointerdown({pointerType:'touch'});
 plot.onblur();
 assert.equal(visible,false);
}
const published=JSON.parse(readFileSync(new URL('../../assets/taylor-data.json',import.meta.url)));
// The December regression stays fixed while the production vintage rolls.
const fixture={"dsge":{"date":"2026-10-01","quarters":{"2026-Q4":3.0823816737865237,"2027-Q1":3.0640070534475226,"2027-Q2":3.013149737680689,"2027-Q3":2.954251529644204,"2027-Q4":2.889300709387553,"2028-Q1":2.83196724418464,"2028-Q2":2.768332900041908,"2028-Q3":2.7116604326216716,"2028-Q4":2.6518346049841814,"2029-Q1":2.5971004095153436,"2029-Q2":2.5522239369362665,"2029-Q3":2.503132556632953,"2029-Q4":2.4588438930321557,"2030-Q1":2.4235595281670674}},"effr":{"date":"2026-12-23","observations":{"2026-12-23":4.14}},"hlw":{"date":"2026-07-01","value":1.09393197686152},"lm":{"date":"2026-04-01","value":1.84979484122078},"lw":{"date":"2026-07-01","value":1.53691630198655},"midpoint":{"date":"2026-12-10","changes":{"2026-09-17":3.875,"2026-12-10":4.125}},"prices":{"date":"2026-11-01","months":{}},"priorYears":{},"sep":{"date":"2026-12-09","longRate":3.4,"longU":4.2,"target":2,"years":{"2026":{"core":3.3,"dot":4.1,"headline":3.7,"u":4.1},"2027":{"core":2.7,"dot":4.6,"headline":2.4,"u":4.2},"2028":{"core":2.3,"dot":4.1,"headline":2.2,"u":4.2},"2029":{"core":2,"dot":3.6,"headline":2,"u":4.2}}},"unemployment":{"date":"2026-11-01","months":{"2026-01":4.3,"2026-02":4.4,"2026-03":4.3,"2026-04":4.3,"2026-05":4.3,"2026-06":4.2,"2026-07":4.1,"2026-08":4.1,"2026-09":4.2,"2026-10":4.1,"2026-11":4}},"zaman":{"date":"2026-11-20","value":1.45566145249959}};
// A missing observed policy rate cannot enter the daily mean as zero.
for (const [key,field] of [['effr','observations'],['midpoint','changes']]) {
 const partial=structuredClone(fixture);
 partial[key][field][partial[key].date]=null;
 assert.throws(()=>buildWindow(partial,'2027-01-01'),/Missing rate history/);
 partial[key][field][partial[key].date]=0;
 assert.equal(buildWindow(partial,'2027-01-01')[key==='effr'?'effr':'avg'],0);
}
// A null forecast should carry forward just like an omitted quarter.
{
 const gap=structuredClone(fixture);
 gap.dsge.quarters['2027-Q2']=null;
 gap.meetings={decisions:['2027-06-16'],completeThrough:2027};
 const previous=gap.dsge.quarters['2027-Q1'];
 assert.equal(buildWindow(gap,'2027-03-01').estimates.dsge[1][0],previous);
 const window=configure(gap,'2027-05-01');
 assert.equal(window.frame.dsge,previous);
 for(const rho of [0,.01,.99]){
  const state={...initial(),star:'dsge',rho,selected:['t99','smooth']};
  const [target,path]=lines(state);
  let last=seed(state);
  for(const [i,value] of [target.current,...target.values].entries()){
   last+=(1-rho)*(value-last);
   assert.ok(Math.abs([path.current,...path.values][i]-last)<1e-10);
  }
 }
}
configure(fixture,'2026-12-25');
let n=0;
function close(actual,expected){
  assert.ok(Math.abs(actual-expected)<1e-9,actual+' ≠ '+expected); n++;
}
const s=initial(),d=inputs(s);
close(seed(s),4.125);
close(seed({...s,seed:'avg'}),3.9347826086956523);
close(d.u[0],4.125);close(d.core[0],3.15);close(s.uStar-d.u[0],.075);
const t=calculate(s,'t99'),sm=calculate(s,'smooth'),fd=calculate(s,'fd');
[5.275,5,4.725,4.45,4.3,4.15,4,3.85].forEach((v,i)=>close(t[i],v));
assert.deepEqual(s.selected,['t99','t93','smooth']);
const withFirstDifference=restore({state:{selected:[...s.selected,'fd']}});
assert.deepEqual(withFirstDifference.selected,['t99','t93','smooth','fd']);
assert.deepEqual(lines(withFirstDifference)[3].values,fd);
const t93=calculate(s,'t93');
[5.2,4.95,4.7,4.45,4.3,4.15,4,3.85].forEach((v,i)=>close(t93[i],v));
for (let i=0;i<8;i++) close(t[i]-t93[i],s.uStar-d.u[i]);
close(sm[0],4.2975);
close(calculate({...s,seed:'avg'},'smooth')[0],4.1358152173913);
close(fd[0],4.908333333333333); close(fd.at(-1),6.908333333333333);
close(calculate({...s,seed:'avg'},'fd')[0],4.71811594202899);
for(let i=0;i<8;i++) {
 close(sm[i],.85*(i===0?seed(s):sm[i-1])+.15*t[i]);
 close(calculate({...s,rho:0},'smooth')[i],t[i]);
 close(calculate({...s,star:'lm',uStar:7.3},'fd')[i],fd[i]);
 close(calculate({...s,star:'hlw'},'ow')[i],calculate(s,'ow')[i]);
 close(calculate({...s,star:'custom',real:2.4},'t99')[i],t[i]+1);
 close(calculate({...s,star:'custom',real:2.4},'smooth')[i]-sm[i],1-.85**(i+1));
 close(calculate({...s,star:'custom',real:2.4},'smooth93')[i]-calculate(s,'smooth93')[i],1-.85**(i+1));
 close(calculate({...s,inertia:0},'custom')[i],t[i]);
 close(calculate(s,'short')[i],1.4+1.5*d.core[i]-1);
 close(calculate(s,'elb')[i],calculate(s,'t93')[i]);
}
close(calculate(s,'cgg')[0],.91*seed(s)+.09*(1.4+2+1.58*.4+.14*.1));
close(calculate(s,'ow')[0],seed(s)+1.74*.4-1.19*(4.1-12.4/3));
close(calculate(s,'forward')[0],1.4+2.4+.2+.075);
close(calculate(s,'forward')[7],1.4+2.05+.025);
close(calculate(s,'t99','lw')[7],3.98691630198655);
close(calculate(s,'t99','hlw')[7],3.54393197686152);
close(calculate(s,'t99','lm')[7],4.29979484122078);
close(neutral(s,'dsge',7),2.6518346049841814);
close(calculate({...s,measure:'headline'},'t99')[3],4);
const weak={...s,edit:{core:{0:0},u:{0:6}}};
close(calculate(weak,'t93')[0],-1.4);
close(calculate(weak,'elb')[0],.125);
close(calculate(weak,'elb')[1],calculate(s,'t93')[1]-1.525);
close(calculate(weak,'elb')[2],calculate(s,'t93')[2]);
close(calculate(weak,'fd')[4],fd[4]-1.575);
// The Board's unemployment coefficients are 2 and 1. First difference ignores u*.
const high={...s,uStar:s.uStar+1};
for(let i=0;i<8;i++){
 close(calculate(high,'t99')[i]-t[i],2);
 close(calculate(high,'t93')[i]-t93[i],1);
 close(calculate(high,'smooth')[i]-sm[i],2*(1-.85**(i+1)));
 close(calculate(high,'fd')[i],fd[i]);
 close(calculate({...s,target:9},'t99')[i],t[i]);
}
assert.ok(!('target' in restore({state:{target:3}})));
assert.ok(!('x' in d));
for(const uStar of [3.5,4.2,5,6])for(const measure of ['headline','core']){
 for(const k of ['t99','t93','smooth','fd','ow','cgg','forward','short','smooth93','elb','custom']){
  const path=calculate({...s,uStar,measure},k);
  assert.equal(path.length,8);assert.ok(path.every(Number.isFinite));
 }
}
assert.deepEqual(restore({state:weak}),weak);
const custom={...weak,customU:true,uStar:4.75,beta:1.8};
assert.deepEqual(restore({state:custom}),custom);
const legacy=restore({state:{outlook:'cbo',edit:{core:{0:8}},otherEdit:{core:{1:4.01},x:{7:-.2}},beta:.7,target:3}});
assert.deepEqual(legacy.edit,{core:{1:4.01}});
close(legacy.beta,1.4);
assert.deepEqual(restore({state:{edit:{x:{1:'<a>'},core:{8:9}}}}).edit,{});
assert.deepEqual(restore({state:{rho:5,mode:'<img>',rule:'fd',star:'<p>',edit:{u:{3:800}}}}),s);
console.log('Verified',n,'calculation checks, eight quarters in 88 rule configurations, and saved-state validation.');

// The Atlanta chart uses the observed EFFR in each prior quarter. These are
// eight one-step checks, distinct from the recursive eight-quarter scenario.
const atlantaInputs={"RstarFOMCMedian":[1,1,1,1,1.083333,1.083333,1.1875,1.375],"U3gapFOMC":[-0.06666667,-0.1333333,-0.3666667,-0.6,-0.3666667,-0.2333333,0.03333333,0.2048121],"CorePCEInflation":[2.731998,2.762941,2.837052,2.766107,3.001169,3.095569,3.078563,3.369112],"LWRstar1side":[1.3562,1.5158,1.5894,1.4179,1.6212,1.5875,1.5369,1.5369],"CBOGDPgap":[0.6450391,1.06481,1.463814,0.9579622,1.013044,1.038287,1.548991,1.207813],"FedFundsRateLag1":[4.65,4.33,4.33,4.293334,3.896667,3.64,3.633333,3.67],"altSettings1U3gapFOMC":[-0.06666667,-0.1333333,-0.3666667,-0.6,-0.3666667,-0.2333333,0.03333334,0.2048121]};
const publishedATL=[
 [4.064663665,4.07774485,4.07224465,3.8491605,4.40175315,4.61001985,4.822011165,5.53107405],
 [4.03133033,4.0110782,3.8889113,3.5491605,4.2184198,4.4933532,4.83867784,5.6334801],
 [4.77671655,5.1926165,5.576885,5.0460416,5.6294755,5.749997,5.92924,6.1944745],
 [4.5571995495,4.28216173,4.263836695,4.181707975,3.94492992,3.76800298,3.814134726,3.964522015]
];

// December 23, 2026 Atlanta Fed release. Alternatives 1, 2, 3 and smoothed 2.
function atlantaCheck(){
 const a=atlantaInputs;
 return ['t93','t99','t93','smooth'].map((rule,j)=>{
   const values=publishedATL[j].map((_,i)=>{
     const gap=(j===2?a.CBOGDPgap:j===0?a.U3gapFOMC:a.altSettings1U3gapFOMC)[i];
     const state={...initial(),seed:'user',rate:a.FedFundsRateLag1[i],star:'custom',
       real:(j===2?a.LWRstar1side:a.RstarFOMCMedian)[i],rho:.85,edit:{core:{0:a.CorePCEInflation[i]}}};
     return calculate(state,rule,state.star,undefined,[gap/2,...Array(7).fill(0)])[0];
   });
   return {values,source:publishedATL[j]};
 });
}

// November 20, 2026 Cleveland Fed workbook. Q4 starting rates and eight projections.
const clevelandInputs={"macro":{"headline":[2.5583430797710305,2.441632370475788,2.349398511181411,2.2926858913974835,2.2460539234196775,2.2054682396053016,2.1707637623584963,2.1403003252781216,2.113986881758567,2.0924867382775325,2.0734817976509667],"qoq":[2.372765216161743,2.312668467741563,2.2627154537390393,2.2226560815302276,2.186218931034678,2.150316662415319,2.1238905184830514,2.10079495901645,2.0809585232495653,2.0643126585238036,2.047868603186598],"core":[2.6098452445757703,2.471604728555876,2.3779388639588728,2.3199786528418365,2.2698679762933383,2.2266260775212654,2.1893380286966524,2.1563543156890796,2.1290786343661328,2.1051545327898324,2.0852427284125286],"x":[0.8989930786935689,0.8100590464726676,0.7394612612102378,0.6708195507480854,0.6088992974238817,0.531679749572864,0.44376295134059995,0.36582096847948925,0.30083740267890696,0.23651180217309284,0.17475456691934882],"u":[4.6,4.5,4.5,4.5,4.5,4.5,4.5,4.4,4.4,4.4,4.4]},"lags":[4.6,4.6],"target":2,"real":1.25,"alt":1.45566145249959,"rho":0.8,"path":[[4.804093734171525,4.537011159003329,4.317478078950016,4.143828397377235,4.024438612470268,3.9235305338414572,3.8240422341943843,3.7280271192080443,3.643360972156927],[5.453261307327874,5.063760945557225,4.767466139306482,4.556369557148547,4.40078753001084,4.263701261863889,4.121618865854762,3.9777699943855787,3.850352442013109],[4.024470443283754,4.232328543738448,4.339356062852055,4.3827587617113535,4.386364515371251,4.361831864669778,4.313789264906775,4.246585410802536,4.167338817044651],[4.065602733783672,4.306366666638301,4.439718851671855,4.504181283267111,4.5246348231157745,4.513580401365315,4.476320384763123,4.417742597187532,4.345396856652565],[4.273062025477274,4.13852537644301,4.02411040836585,3.9279329900130713,3.841555418911787,3.7649001366291235,3.6868201974242827,3.6106115830865986,3.5431331807161945],[4.275226136728379,4.78449958776,5.212633414510239,5.689148151423463,5.986277097927247,6.230399663911179,6.428736838171085,6.589663762773991,6.717522090686673],[3.6940527083479173,3.7087561646950107,3.7141434592854004,3.7124845690827386,3.7050134210059644,3.692136407355504,3.67555277560869,3.6561954131788883,3.634940679272631]]};

function clevelandCheck(){
 const c=clevelandInputs;
 return ['t93','t99','smooth','smooth','forward','ow','cgg'].map((rule,j)=>{
  const state={...initial(),star:'custom',real:j===3?c.alt:c.real,measure:j===0?'headline':'core',seed:'user',
    rate:c.path[j][0],rho:c.rho,edit:c.macro};
  return {values:calculate(state,rule,state.star,[0,0,...c.lags],c.macro.x.map(value=>value/2)),source:c.path[j].slice(1)};
 });
}

for(const [comparison,count] of [[atlantaCheck(),4],[clevelandCheck(),7]]){
  assert.equal(comparison.length,count);
  for(const row of comparison){
    assert.equal(row.values.length,8);
    row.values.forEach((v,i)=>close(v,row.source[i]));
  }
}
console.log('Fed reference paths passed');

// Isolate the ELB recursion by supplying the rounded unconstrained row through the inflation input.
// July 2026 Monetary Policy Report, Figure A, 2020 Q2 through 2022 Q1.
// https://www.federalreserve.gov/monetarypolicy/2026-07-mpr-part2-accessible.htm
const raw=[-8.02,-3.46,-1.32,-.18,2.64,4.13,6.36,7.66];
const adjusted=[.12,.12,.12,.12,.12,.12,.12,6.93];
const zeros=raw.map(()=>0);
const testFloor={...s,star:'custom',real:0,uStar:0,edit:{u:zeros,core:raw.map(v=>(v+1)/1.5)}};
calculate(testFloor,'t93').forEach((v,i)=>close(v,raw[i]));
calculate(testFloor,'elb').forEach((v,i)=>assert.ok(Math.abs(v-adjusted[i])<=.00500001));

// Independent non-default settings exercise the partial adjustment and the sign of slack.
const alternate={...s,rho:.63,alpha:.8,beta:.6,inertia:.74,seed:'user',rate:3.5,edit:{u:{0:5,1:3.7}}};
let prior93=alternate.rate,priorCustom=alternate.rate;
const scenario=inputs(alternate),rule93=calculate(alternate,'smooth93'),user=calculate(alternate,'custom');
for(let i=0;i<8;i++){
 const p=scenario.core[i],slack=alternate.uStar-scenario.u[i];
 const level=alternate.real+1.5*p-1;
 close(calculate(alternate,'short')[i],level+2*Math.min(slack,0));
 prior93+=.37*(level+slack-prior93);
 priorCustom+=.26*(alternate.real+1.8*p-1.6+.6*slack-priorCustom);
 close(rule93[i],prior93);
 close(user[i],priorCustom);
}
console.log('Historical floor, shortfalls, custom and smoothed 1993 checks passed');

const old=configure(fixture,'2026-12-31'),draft=initial();
draft.edit={u:{0:5,1:6,7:7},core:{2:1.75}};
assert.equal(restore({state:{...draft,star:'atl'}}).star,'sep');
assert.deepEqual(restore({state:{...draft,stars:['atl','lw']}}).stars,['lw']);
assert.equal('atl' in old.estimates,false);
const jan=configure(fixture,'2027-01-01');
assert.equal(old.range,'2027 Q1 – 2028 Q4');
assert.equal(jan.range,'2027 Q2 – 2029 Q1');
assert.deepEqual(jan.sepDots,[null,null,4.6,null,null,null,4.1,null]);
assert.deepEqual(restore({state:draft}).edit,{u:{0:6,6:7},core:{1:1.75}});

const march=structuredClone(fixture);
march.priorYears={'2026':march.sep.years['2026']};
delete march.sep.years['2026'];
march.sep.date='2027-03-17';
march.sep.longRate=3.1;march.sep.longU=4.3;
Object.assign(march.sep.years['2027'],{core:2.5,u:4.4,dot:4.2});
const fresh=configure(march,'2027-03-18');
close(fresh.baselines.sep.core[0],2.9);
close(fresh.baselines.sep.u[0],4.25);
close(fresh.star,1.1);close(fresh.sepDots[2],4.2);
close(restore({state:draft}).uStar,4.3);
close(restore({state:{...draft,uStar:4.9}}).uStar,4.9);
for(let year=2027;year<=2031;year++)for(let part=0;part<4;part++){
 const start=year+'-'+['01','04','07','10'][part]+'-01';
 const calendar=configure(march,start);
 assert.equal(calendar.quarters[0],year*4+part+1);
 assert.equal(calendar.quarters[7],year*4+part+8);
 for(const k of ['t99','t93','smooth','fd','ow','cgg','forward','short','smooth93','elb','custom']){
   for(const uStar of [4.2,5]){
    const rates=calculate({...initial(),uStar},k,'dsge');
    assert.equal(rates.length,8);assert.ok(rates.every(Number.isFinite));
   }
 }
 assert.equal(calendar.yearsOnChart.reduce((n,r)=>n+r.end-r.start+1,0),8);
}
const manual=restore({state:{...draft,uStar:4.3,customU:true}});
configure(fixture,'2027-04-01');
close(restore({state:manual}).uStar,4.3);

const scheduled=structuredClone(fixture);
scheduled.meetings={completeThrough:2027,decisions:['2027-01-27','2027-03-17','2027-04-28','2027-06-09','2027-07-28','2027-09-15','2027-11-17','2028-01-26'],strategy:['2027-10-27']};
configure(scheduled,'2026-12-25');
const meetingState=initial(),arr=lines(meetingState);
const agenda=timeline(meetingState,arr);
assert.equal(agenda.ticks[1].date,'2027-01-27');
assert.equal(agenda.ticks[8].date,'2028-01-26');
assert.equal(agenda.ticks[9].title,'2028 Q1');
assert.equal(agenda.ticks.at(-1).title,'2028 Q4');
assert.equal(agenda.ticks.some(t=>t.date==='2027-10-27'),false);
assert.equal(agenda.ticks[7].dot,4.6);
const quarterView=timeline({...meetingState,frequency:'quarter'},arr);
// The Treasury series is a calendar step function, independent of the decision cadence.
assert.equal(meetingState.treasury,true);
assert.equal(restore({state:{treasury:false}}).treasury,false);
const market=treasuryCurve({asOf:'2026-12-23',points:[
 {x:0,y:4.44},{x:.25,y:4.78},{x:.5,y:4.79},{x:1,y:4.62},{x:2,y:4.53}
]});
assert.equal(market.rateOn('2026-12-22'),null);
assert.equal(market.rateOn('2027-03-22'),4.44);
assert.equal(market.rateOn('2027-03-23'),4.78);
assert.equal(market.rateOn('2027-06-23'),4.79);
assert.equal(market.rateOn('2027-12-23'),4.62);
assert.equal(market.rateOn('2028-12-23'),4.62);
assert.equal(market.rateOn('2028-12-24'),null);
const monthEnd=treasuryCurve({asOf:'2027-08-31',points:[{x:0,y:1},{x:.25,y:2},{x:.5,y:3},{x:1,y:4}]});
assert.deepEqual(monthEnd.steps.map(p=>p.date),['2027-08-31','2027-11-30','2028-02-29','2028-08-31']);
for(const view of [agenda,quarterView]){
 const overlay=treasuryTrack(market,view.ticks);
 assert.deepEqual(overlay.points.map(p=>p.rate),[4.44,4.44,4.78,4.78,4.79,4.79,4.62,4.62]);
 assert.equal(overlay.values.at(-1),null);
 assert.ok(overlay.points.at(-1).i<view.ticks.length-1);
}
close(treasuryTrack(market,agenda.ticks).points[1].i,2+6/42);
close(treasuryTrack(market,quarterView.ticks).points[1].i,88/96);
assert.deepEqual(treasuryTrack(market,quarterView.ticks).values,[4.44,4.78,4.79,4.79,4.62,4.62,4.62,4.62,null]);
assert.throws(()=>treasuryCurve({asOf:'2026-12-23',points:[]}),/Incomplete/);
for(const [j,track] of agenda.tracks.entries()){
 close(track.values[0],4.125);
 close(track.values[1],(4.125+arr[j].values[0])/2);
 close(track.values[2],arr[j].values[0]);
 assert.deepEqual(quarterView.tracks[j].values,[4.125,...arr[j].values]);
 for(const [idx,tick] of agenda.ticks.entries())if(idx&&tick.part===tick.count)close(track.values[idx],arr[j].values[tick.index]);
}
close(agenda.tracks[2].values[1],4.21125);
assert.equal(agenda.tracks.length,3);
const optional={...meetingState,selected:[...meetingState.selected,'fd']};
close(timeline(optional,lines(optional)).tracks[3].values[1],4.516666666666667);
assert.equal(restore({state:{seed:'avg'}}).seed,'mid');
assert.equal(restore({state:{frequency:'meeting',seed:'avg'}}).seed,'avg');
for(const [day,next] of [['2027-01-01','2027-01-27'],['2027-01-28','2027-03-17'],['2027-03-18','2027-04-28'],['2027-09-16','2027-11-17'],['2027-11-18','2028-01-26']]){
 const win=configure(scheduled,day),state=initial(),path=timeline(state,lines(state));
 assert.equal(path.ticks[1].date,next);
 assert.equal(path.ticks.at(-1).quarter,win.dates[7]);
 for(const k of ['t99','t93','smooth','fd','ow','cgg','forward','short','smooth93','elb','custom']){
   const chart=timeline(state,lines({...state,selected:[k],star:'dsge'}));
   assert.ok(chart.tracks[0].values.every(Number.isFinite));
 }
}
configure(scheduled,'2027-01-01');
const rolled=timeline(initial(),lines(initial()));
for(const [idx,l] of rolled.tracks.entries())close(l.values[2],arr[idx].values[0]);
const savedQuarter=restore({state:{...meetingState,edit:{core:{0:3.35},u:{0:4.1}}}});
close(inputs(savedQuarter).core[-1],3.35);
close(lines(savedQuarter)[0].current,5.625);
configure(scheduled,'2027-03-18');
assert.deepEqual(restore({state:savedQuarter}).edit,{});
console.log('Meeting timing, current midpoint, quarterly anchors and calendar transitions passed.');

const current=configure(published);
assert.equal(current.sepDots.filter(Number.isFinite).length,2);
assert.ok(lines(initial()).flatMap(l=>l.values).every(Number.isFinite));
console.log('Two-year rollovers, new SEP, calendar edits, lead quarters and current release validated.');
