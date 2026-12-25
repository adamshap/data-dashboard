import assert from 'node:assert/strict';
import {initial,calculate,inputs,neutral,lines,restore,seed,atlantaCheck,clevelandCheck} from '../../assets/taylor.mjs';
let n=0;
function close(actual,expected){
  assert.ok(Math.abs(actual-expected)<1e-9,actual+' ≠ '+expected); n++;
}
const s=initial(),d=inputs(s);
close(seed(s),3.9347826086956523);
close(d.u[0],4.125);close(d.core[0],3.15);close(d.x[0],.15);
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
close(neutral(s,'dsge',7),2.6518346);
close(calculate({...s,measure:'headline'},'t99')[3],4);
const weak={...s,edit:{core:{0:0},u:{0:6}}};
close(calculate(weak,'t93')[0],-1.4);
close(calculate(weak,'elb')[0],.125);
close(calculate(weak,'elb')[1],calculate(s,'t93')[1]-1.525);
close(calculate(weak,'elb')[2],calculate(s,'t93')[2]);
close(calculate(weak,'fd')[4],fd[4]-1.575);
close(calculate({...s,outlook:'cbo',gap:'cbo'},'t99')[0],1.4+1.5*100*(131.94642468199999/128.590038313-1)-1+.8989253510891969);
for(const outlook of ['cbo','sep'])for(const gap of ['cbo','okun'])for(const measure of ['headline','core']){
 for(const k of ['t99','t93','smooth','fd','ow','cgg','forward','short','smooth93','elb','custom']){
  const path=calculate({...s,outlook,gap,measure},k);
  assert.equal(path.length,8);assert.ok(path.every(Number.isFinite));
 }
}
assert.deepEqual(restore({state:weak}),weak);
const custom={...weak,otherEdit:{core:{1:4.01},x:{7:-.2}}};
assert.deepEqual(restore({state:custom}),custom);
assert.deepEqual(restore({state:{otherEdit:{x:{1:'<a>'},core:{8:9}}}}).otherEdit,{});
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
const testFloor={...s,star:'custom',real:0,target:0,gap:'cbo',edit:{x:zeros,core:raw.map(v=>v/1.5)}};
calculate(testFloor,'t93').forEach((v,i)=>close(v,raw[i]));
calculate(testFloor,'elb').forEach((v,i)=>assert.ok(Math.abs(v-adjusted[i])<=.00500001));

// Independent non-default settings exercise the partial adjustment and the sign of slack.
const alternate={...s,rho:.63,alpha:.8,beta:.3,inertia:.74,seed:'user',rate:3.5,edit:{u:{0:5,1:3.7}}};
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
