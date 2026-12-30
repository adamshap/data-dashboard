import assert from "node:assert/strict";
import {ids,inputs,calculate,measures,sliderBounds} from "../../assets/core-pce-path.mjs";

const historical=[-.52,-.06];
const extended=sliderBounds(historical,-.32,2.40);
assert.deepEqual(extended,[-.52,2.40]);
assert.deepEqual(sliderBounds(extended,-.32,2.39),extended);
assert.deepEqual(sliderBounds(historical,-.32,-1.89),[-1.89,-.06]);
assert.deepEqual(sliderBounds(historical,-.32,-.32),historical);
assert.deepEqual(sliderBounds([2.78,3.30],2.66,3),[2.66,3.30]);

const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-9,`${x} != ${y}`);
const dates=["1989-12","1990-01","1990-02","1995-04","2019-12","2020-01",
  ...Array.from({length:12},(_,i)=>new Date(Date.UTC(2025,10+i)).toISOString().slice(0,7))];
const end=dates.length-1,through=dates[end];
const spending={1:22562.164,73:1578.161,153:3517.169,371:924.76,374:20059.244,375:4915.141,376:15144.103};
const weights={2025:{core_goods:19.176,housing:35.625,services:60.744,cpiCore:79.919,food:13.698,energy:6.383}};
const annual={
  core:[2,1.8,1.79,2.21,2.2,2],headline:[2,1.7,2,1.8,2.3,2],
  cpi:[2,2.8,2.8,2.0,2.8,2],core_cpi:[2,2.8,2,2.8,2.8,2],
  core_goods:[9,-.3,-.7,-.1,-.1,9],housing:[9,2.9,3.1,3.3,3.1,9],food:[9,2,1.6,2,2,9],energy:[9,4,3,3.2,4,9],
  cpi_core_goods:[9,1,.23,-.28,1,9],cpi_shelter:[9,1,2.78,2.89,1,9],
  cpi_food:[9,1,2,1.92,1,9],cpi_energy:[9,1,2,3.26,1,9]
};
const snapshot={dates,series:ids.map(id=>{
  if (id.startsWith("pce_detail_nominal_"))return {id,through,levels:dates.map((_,j)=>j===end?spending[id.split("_").at(-1)]:null)};
  const year=dates.map((_,i)=>annual[id]?.[i]??3.4);
  const monthly=dates.map((_,t)=>t===end?.5:.2);
  return {id,through,rates:{year,monthly}};
})};
const supercore=shelter=>3.4+(3.4-shelter)*35.625/(60.744-35.625);
const unadjusted={core:[-.2,3,3.4],headline:[-.4,3.2,3.4,1.8,3.1],
  core_cpi:[.23,2.78,supercore(2.78)],cpi:[-.28,2.89,supercore(2.89),1.9,3.3]};
const ends=["2027-04","2027-10","2028-04","2028-10","2029-10","2030-10"];
let tested=0;
for (const key of Object.keys(measures)) {
  const data=inputs(snapshot,key,weights);
  assert.equal(data.period,"1990–2019");
  assert.equal(data.count,key.includes("cpi")?1:2);
  const net=r=>r.reduce((s,x,i)=>s+x*data.weights[i],0);
  const reference=calculate(data).benchmark;
  const shifts=reference.map((v,i)=>v-unadjusted[key][i]);
  near(shifts[0],shifts[1]);
  near(shifts[1],shifts[2]);
  assert.deepEqual(reference.slice(3),unadjusted[key].slice(3));
  near(net(reference),2);
  near(data.weights.reduce((a,b)=>a+b,0),1);
  if (key==="core") {
    near(data.weights[0],4915.141/20059.244);
    near(data.weights[1],3517.169/20059.244);
    near(reference[2],3.4+2-net(unadjusted.core));
    const amounts={375:25,153:20,376:75,374:100};
    const custom={...snapshot,series:snapshot.series.map(r=>{
      const value=amounts[r.id.split("_").at(-1)];
      return value?{...r,levels:r.levels.map(()=>value)}:r;
    })};
    const adjusted=inputs(custom,key,weights).benchmark;
    [-.62,2.58,2.98].forEach((v,i)=>near(adjusted[i],v));
    const edited=calculate(data,{targets:[-.6,3.37]});
    near(edited.goal[2],reference[2]);
    near(edited.line.at(-1),net([-.6,3.37,reference[2]]));
  }
  if (key==="core_cpi") near(data.weights[1],35.625/(19.176+60.744));
  const N=reference.length;
  if (key==="core") {
    assert.deepEqual(data.bounds,[[-.3,-.1],[2.9,3.1],[3.4,3.4]]);
    near(data.ranges[0][0],-.3+.2/3);
    near(data.ranges[0][1],-.1-.2/3);
    near(data.ranges[1][0],2.9+.2/3);
    near(data.ranges[1][1],3.1-.2/3);
    assert.notEqual(reference[2],data.ranges[2][0]);
  }
  if (key==="headline") {
    assert.deepEqual(data.bounds[4],[3,3.2]);
    near(data.ranges[4][0],3+.2/3);
    near(data.ranges[4][1],3.2-.2/3);
  }
  if (key==="core_cpi") near(data.ranges[2][0],3.4+(3.4-2.78)*35.625/(60.744-35.625));
  const defaults=calculate(data);
  assert.equal(defaults.mixLabel,"2.0% mix");
  assert.deepEqual(defaults.mix,reference);
  near(net(defaults.goal),2);
  near(defaults.line.at(-1),2);
  for (let i=0;i<N;i++) {
    for (const rate of [...data.ranges[i],...data.bounds[i],0]) {
      const targets=Array(N).fill(null);
      targets[i]=rate;
      const edited=calculate(data,{targets});
      near(edited.line.at(-1),2+data.weights[i]*(rate-reference[i]));
      edited.goal.forEach((v,j)=>near(v,i===j?rate:reference[j]));
      assert.deepEqual(edited.benchmark,reference);
      tested++;
    }
  }
  for (const [n,horizon] of [6,12,18,24,36,48].entries())
  for (const base of [true,false])
  for (let mask=0;mask<3**N;mask++) {
    const targets=Array.from({length:N},(_,i)=>{
      const choice=Math.floor(mask/3**i)%3;
      return choice===0?null:data.ranges[i][choice-1];
    });
    const m=calculate(data,{horizon,base,targets});
    const endpoint=net(targets.map((v,i)=>v??reference[i]));
    assert.equal(m.end,ends[n]);
    assert.equal(m.path.length,6+horizon);
    assert.deepEqual(m.path.slice(0,6),data.history);
    near(net(m.path.at(-1)),endpoint);
    near(m.line.at(-1),endpoint);
    near(m.line[m.now],data.published.at(-1));
    near(m.delta,endpoint-data.published.at(-1));
    near(m.changes.reduce((a,b)=>a+b,0)+m.adjustment,m.delta);
    const years=horizon/12;
    for (let i=0;i<N;i++) {
      const change=m.goal[i]-data.history.at(-1)[i];
      near(m.annualRateChanges[i],change/years);
      near(m.annualContributions[i],change*data.weights[i]/years);
    }
    near(m.annualAdjustment,m.adjustment/years);
    near(m.annualContributions.reduce((a,b)=>a+b,0)+m.annualAdjustment,m.delta/years);
    if (m.shares) near(m.shares.reduce((a,b)=>a+b,0),100);
    near(net(m.benchmark),2);
    near(net(m.goal),endpoint);
    const aboveTarget=Number(endpoint.toFixed(2))>2;
    assert.deepEqual(m.mix,aboveTarget?m.goal:reference);
    near(net(m.mix),aboveTarget?endpoint:2);
    assert.equal(m.mixLabel,Number(endpoint.toFixed(2))>2?endpoint.toFixed(2)+"% mix":"2.0% mix");
    assert.deepEqual(m.benchmark,reference);
    m.goal.forEach((v,i)=>near(v,targets[i]??reference[i]));
    if(!base || horizon>=24)near(net(m.path[m.now+horizon/2]),(net(m.current)+endpoint)/2);
    if(base) {
      const months=Math.min(horizon,12);
      const rate=m.current[0]+(m.goal[0]-m.current[0])*months/horizon;
      const carry=months===12?1:1.002**5*1.005;
      const pace=((1+rate/100)/carry)**(1/months);
      near(m.path[m.now+1][0],100*(1.002**10*1.005*pace-1));
      near(m.path[m.now+months][0],rate);
    }
    tested++;
  }
}
// An edit smaller than half a displayed hundredth changes the scenario only.
const core=inputs(snapshot,"core",weights);
const tiny=calculate(core,{targets:[core.benchmark[0]+.01],base:true,horizon:6});
assert.ok(tiny.line.at(-1)>2);
assert.equal(tiny.line.at(-1).toFixed(2),"2.00");
assert.equal(tiny.mixLabel,"2.0% mix");
assert.deepEqual(tiny.mix,core.benchmark);
assert.notDeepEqual(tiny.path.at(-1),tiny.mix);
// The weighted basket declines while the published index rises.
const example={...inputs(snapshot,"headline",weights),published:[3.844589],
  history:[[2.346638,3.298184,3.637933,1.917907,22.454766]]};
const rising=calculate(example,{targets:[2,4,3.6,2,21]});
assert.equal(rising.line.at(-1).toFixed(2),"3.92");
assert.equal(rising.adjustment.toFixed(2),"0.11");
assert.ok(rising.delta>0 && rising.shares.at(-1)>100);
near(rising.shares.reduce((a,b)=>a+b,0),100);
near(rising.shares[1],100*example.weights[1]*(4-3.298184)/rising.delta);
const flat=calculate({...example,published:[2.003]});
assert.equal(flat.shares,null,"Matching displayed endpoints have no shares of change");
assert.equal(flat.flat,true,"A sub-cent move stays flat at chart precision");
assert.equal(rising.flat,false);
for (const horizon of [6,12,18,24,36,48]) {
  const same={...example,published:[4,2.003],history:[example.history[0],example.history[0]]};
  assert.equal(calculate(same,{horizon}).flat,true,"Ignore earlier historical moves");
  const back=calculate(same,{horizon,base:true});
  assert.equal(back.line[back.now].toFixed(2),back.line.at(-1).toFixed(2));
  assert.ok(back.line.slice(back.now+1,-1).some(rate=>rate.toFixed(2)!=="2.00"));
  assert.equal(back.flat,false,"An intermediate swing is not a flat scenario");
  assert.equal(back.shares,null,"Returning to the starting rate still has no net shares");
}
assert.equal(inputs(snapshot,"cpi",{}),null);
const find=id=>snapshot.series.find(r=>r.id===id);
find("pce_nonhousing_services").rates.year[1]=null;
assert.equal(inputs(snapshot,"core",weights),null);
find("pce_nonhousing_services").rates.year[1]=3.4;
find("cpi_shelter").rates.year[end-1]=null;
find("cpi").rates.year[end-1]=null;
const gap=calculate(inputs(snapshot,"cpi",weights));
assert.equal(gap.path[gap.now-1],null);
assert.equal(gap.line[gap.now-1],null);
find("pce_detail_nominal_375").levels[end]=null;
assert.equal(inputs(snapshot),null);
console.log(tested,"inflation scenarios passed for four indexes and six horizons.");
