import assert from "node:assert/strict";
import {fit,pastedCells,baseQuarters,remaining,publishedQuarters,startingGap} from "../../assets/okun.mjs";

const close=(got,expected)=>assert.ok(Math.abs(got-expected)<1e-9,got+" != "+expected);
const catalog={series:[{id:"real_gdp",through:"2026-09"}]};
const range=baseQuarters(catalog,new Date(2026,11,14));
assert.equal(range.first,2024*4+3);
assert.equal(range.base,2026*4+2);
assert.equal(baseQuarters(catalog,new Date(2027,0,1)).first,2025*4);
assert.equal(baseQuarters({series:[]},new Date(2027,3,1)).first,2025*4+1);
const settings={longU:4.2,longG:1.7,gap:0};
for (const [half,horizon] of [[8,12],[1,2],[4,12],[11,12],[3,20]]) {
  const w=t=>remaining(t,half,horizon);
  close(w(-1),1);
  close(w(0),1);
  close(w(half),.5);
  close(w(horizon),0);
  close(w(horizon+1),0);
  for (let t=.1;t<=horizon;t+=.1) assert.ok(w(t)<=w(t-.1)+1e-10);
  for (const beta of [.2,.5,.9]) for (const gap of [-3,0,1.7]) {
    const history=6;
    const params={...settings,half,horizon,beta,gap,history};
    const u=4.35,g=2.4;
    // Real and potential GDP in levels. A missing survey must not affect
    // compounding or move the first convergence quarter back in time.
    let real=100+gap,potential=100;
    const path=Array.from({length:history+horizon+4},(_,i)=>{
      const t=i+1-history, growth=2+Math.sin(t)*3;
      real*=(1+growth/100)**.25;
      const trend=w(t)*g+(1-w(t))*settings.longG;
      potential*=(1+trend/100)**.25;
      const ur=w(t)*u+(1-w(t))*settings.longU-beta*100*Math.log(real/potential);
      return [growth,i===2?null:ur];
    });
    for (const annualized of [true,false]) for (const kind of ["output","unemployment"]) {
      const data=annualized?path:path.map(([growth,u])=>[100*((1+growth/100)**.25-1),u]);
      const anchor=kind==="output"?gap:-beta*100*Math.log(1+gap/100);
      const out=fit(data,{...params,gap:anchor,kind,annualized});
      close(out.uStar,u);
      close(out.potentialGrowth,g);
      close(out.rmse,0);
      assert.equal(out.n,path.length-1);
      out.fitted.forEach((x,i)=>{if (path[i][1]!==null) close(x,path[i][1]);});
      close(out.trend[half][0],(u+settings.longU)/2);
      close(out.trend[half][1],(g+settings.longG)/2);
      assert.deepEqual(out.trend[horizon],[settings.longU,settings.longG]);
    }
  }
}
const constant=Array.from({length:12},()=>[2,4.2]);
const fixed={...settings,longG:2};
const flat=fit(constant,fixed);
close(flat.uStar,4.2);
close(flat.potentialGrowth,2);
close(flat.closing.output,0);
close(flat.closing.unemployment,0);
assert.equal(fit(constant.slice(0,-1),fixed),null);
assert.equal(fit([...constant,[null,4.2]],fixed),null);
const shock=constant.map(r=>r.slice());
shock[11]=[5,4.6];
const terminal=fit(shock,fixed);
close(terminal.closing.unemployment,.4);
assert.ok(Math.abs(terminal.closing.output)>.005);
let output=1;
for (let i=0;i<12;i++) output*=((100+shock[i][0])/(100+terminal.trend[i+1][1]))**.25;
close(terminal.closing.output,(output-1)*100);
assert.deepEqual(shock[11],[5,4.6]);
assert.notEqual(terminal.fitted.at(-1),shock.at(-1)[1]);
const beyond=fit([...shock,[1,3.1]],fixed);
close(beyond.closing.unemployment,.4);
shock[11][1]=null;
const missing=fit(shock,fixed);
assert.equal(missing.closing.unemployment,null);
assert.equal(missing.n,11);
const moving=fit(constant,{...fixed,gap:.3,kind:"unemployment"});
assert.ok(Math.abs(moving.uStar-3.9)>.0001);
for (const bad of [[null,4],[0,NaN],[-100,2],[0,-1]])
  assert.equal(fit([bad,...constant.slice(1)],settings),null);
for (const bad of [{gap:null},{gap:-100},{beta:0},{beta:Infinity},{half:12},{longU:null},{longG:NaN}])
  assert.equal(fit(constant,{...settings,...bad}),null);
const source={dates:["2025-10","2025-11","2025-12","2026-01","2026-02","2026-03","2026-04","2026-05","2026-06"],
  series:[{id:"unrate",through:"2026-05",rates:{reported:[null,4.5,4.4,4.3,4.4,4.2,4.2,4,null]}},
    {id:"real_gdp",through:"2025-12",rates:{three:[null,null,2]}}]};
const actuals=publishedQuarters(source);
source.series.push({id:"output_gap",through:"2026-03",rates:{reported:[null,null,-1.52,null,null,0,null,null,3]}});
assert.equal(startingGap(source,2025*4+3),-1.52);
assert.equal(startingGap(source,2026*4),0);
assert.equal(startingGap(source,2026*4+1),null);
assert.equal(startingGap(source,2025*4+2),null);
assert.deepEqual(actuals.get(2025*4+3),[2,null]);
assert.equal(actuals.get(2026*4)[0],undefined);
close(actuals.get(2026*4)[1],4.3);
assert.equal(actuals.get(2026*4+1),undefined);
const expected=[[2,4.2],[-1,4.3],[2.5,4.4]];
assert.deepEqual(pastedCells("Real GDP\tUR\r\n2%\t4.2%\r\n−1%\t4.3%\r\n2.5%\t4.4%\r\n"),expected);
assert.deepEqual(pastedCells("2\t-1\t2.5\n4.2\t4.3\t4.4"),expected);
assert.deepEqual(pastedCells("GDP\t2\t-1\nUR\t4.2\t4.3"),expected.slice(0,2));
assert.deepEqual(pastedCells("2,4.2\n-1,4.3\n2.5,4.4"),expected);
assert.deepEqual(pastedCells("1\n2\n3\n"),[[1],[2],[3]]);
for (const malformed of ["2\t\n1\t4","2\t4\n\n2\t4","NA\t4","1\t4\n0\t#REF!","1,2,3\n2,4,5\n1,2,3"])
  assert.equal(pastedCells(malformed),null);
console.log("Okun forecast calibration, units, fit, validation and paste checks passed.");
