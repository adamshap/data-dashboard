import assert from 'node:assert/strict';
import {initial,calculate,inputs,neutral,lines,restore,seed,configure,buildWindow,atlantaCheck,clevelandCheck} from '../../assets/taylor.mjs';
import {readFileSync} from 'node:fs';
const published=JSON.parse(readFileSync(new URL('../../assets/taylor-data.json',import.meta.url)));
// The December regression stays fixed while the production vintage rolls.
const fixture={"dsge":{"date":"2026-10-01","quarters":{"2026-Q4":3.0823816737865237,"2027-Q1":3.0640070534475226,"2027-Q2":3.013149737680689,"2027-Q3":2.954251529644204,"2027-Q4":2.889300709387553,"2028-Q1":2.83196724418464,"2028-Q2":2.768332900041908,"2028-Q3":2.7116604326216716,"2028-Q4":2.6518346049841814,"2029-Q1":2.5971004095153436,"2029-Q2":2.5522239369362665,"2029-Q3":2.503132556632953,"2029-Q4":2.4588438930321557,"2030-Q1":2.4235595281670674}},"effr":{"date":"2026-12-23","observations":{"2026-12-23":4.14}},"hlw":{"date":"2026-07-01","value":1.09393197686152},"lm":{"date":"2026-04-01","value":1.84979484122078},"lw":{"date":"2026-07-01","value":1.53691630198655},"midpoint":{"date":"2026-12-10","changes":{"2026-09-17":3.875,"2026-12-10":4.125}},"prices":{"date":"2026-11-01","months":{}},"priorYears":{},"sep":{"date":"2026-12-09","longRate":3.4,"longU":4.2,"target":2,"years":{"2026":{"core":3.3,"dot":4.1,"headline":3.7,"u":4.1},"2027":{"core":2.7,"dot":4.6,"headline":2.4,"u":4.2},"2028":{"core":2.3,"dot":4.1,"headline":2.2,"u":4.2},"2029":{"core":2,"dot":3.6,"headline":2,"u":4.2}}},"unemployment":{"date":"2026-11-01","months":{"2026-01":4.3,"2026-02":4.4,"2026-03":4.3,"2026-04":4.3,"2026-05":4.3,"2026-06":4.2,"2026-07":4.1,"2026-08":4.1,"2026-09":4.2,"2026-10":4.1,"2026-11":4}},"zaman":{"date":"2026-11-20","value":1.45566145249959}};
configure(fixture,'2026-12-25');
let n=0;
function close(actual,expected){
  assert.ok(Math.abs(actual-expected)<1e-9,actual+' ≠ '+expected); n++;
}
const s=initial(),d=inputs(s);
close(seed(s),3.9347826086956523);
close(d.u[0],4.125);close(d.core[0],3.15);close(s.uStar-d.u[0],.075);
const t=calculate(s,'t99'),sm=calculate(s,'smooth'),fd=calculate(s,'fd');
[5.275,5,4.725,4.45,4.3,4.15,4,3.85].forEach((v,i)=>close(t[i],v));
assert.deepEqual(s.selected,['t99','t93','smooth','fd']);
const t93=calculate(s,'t93');
[5.2,4.95,4.7,4.45,4.3,4.15,4,3.85].forEach((v,i)=>close(t93[i],v));
for (let i=0;i<8;i++) close(t[i]-t93[i],s.uStar-d.u[i]);
close(sm[0],4.1358152173913);
close(fd[0],4.71811594202899); close(fd.at(-1),6.71811594202899);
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
const current=configure(published);
assert.equal(current.sepDots.filter(Number.isFinite).length,2);
assert.ok(lines(initial()).flatMap(l=>l.values).every(Number.isFinite));
console.log('Two-year rollovers, new SEP, calendar edits, lead quarters and current release validated.');
