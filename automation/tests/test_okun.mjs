import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {createRequire} from "node:module";
import {annualDraft,gdpHeaderUnits,gdpUnitError,importReviewChanged} from "../../assets/okun-entry.mjs";
import {fit,balanceFit,pastedCells,pastedRates,pastedForecast,forecastDraft,forecastEnd,convertGrowthDraft,switchGrowthDraft,baseQuarters,remaining,publishedQuarters,startingGap,chartPath,sepBaseline,convertGap,gdpGrowthAdjustment} from "../../assets/okun.mjs";

// Excel stores calendar dates as serials, even on computers west of UTC.
{
  const XLSX=createRequire(import.meta.url)("../../assets/sheetjs-0.20.3.js");
  const book=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet([[46388,2],[46478,3]]);
  sheet.A1.z=sheet.A2.z="yyyy-mm-dd";
  XLSX.utils.book_append_sheet(book,sheet,"Forecast");
  const buffer=XLSX.write(book,{type:"array",bookType:"xlsx"});
  const previous=process.env.TZ;
  try {
    for (const zone of ["America/Los_Angeles","UTC","Asia/Tokyo"]) {
      process.env.TZ=zone;
      let result;
      const worker={XLSX,Date,importScripts(){},postMessage(data){result=data;}};
      runInNewContext(readFileSync(new URL("../../assets/okun-workbook.js",import.meta.url),"utf8"),worker);
      await worker.onmessage({data:{file:{arrayBuffer:async()=>buffer}}});
      await worker.onmessage({data:{name:"Forecast"}});
      assert.equal(result.text,"2027-01-01\t2\n2027-04-01\t3",zone);
    }
  } finally {
    if (previous===undefined) delete process.env.TZ;
    else process.env.TZ=previous;
  }
}

// Added SEP rows have no individual drafts. Undo and older snapshots have no extension.
{
  const base=8106, drafts=new Map();
  const end=extra=>forecastEnd(base,base,12,drafts,extra);
  assert.equal(end(undefined),base+12);
  assert.equal(end(base+13),base+13);
  assert.equal(end(null),base+12);
  assert.equal(end(base+401),base+12);
  drafts.set(base+15,["3.47","4.1"]);
  assert.equal(end(base+13),base+15);
}

const draft=(growth,applied=[2.5,4.2])=>annualDraft([{value:growth},{value:"4.20"}],applied,Number);
assert.equal(draft("2.50").pending,false);
assert.equal(draft("2,50").pending,false);
const edited=draft("3");
assert.equal(edited.pending,true);
assert.equal(draft("3.00",edited.values).pending,false);
assert.equal(draft("2.5",edited.values).pending,true);
assert.equal(draft("2.5",null).pending,true,"Older drafts without an applied forecast require review");

const preview={frequency:"Quarterly",units:"annualized",horizon:12,pending:false,modified:false};
const pending={...preview,pending:edited.pending};
assert.ok(importReviewChanged(preview,pending),"Annual edits block a ready quarterly preview");
assert.ok(importReviewChanged(pending,preview),"Reviewing the edits restores the preview");
assert.ok(importReviewChanged(preview,{...preview,units:"quarterly"}));
assert.ok(importReviewChanged(preview,{...preview,horizon:4}));
assert.equal(importReviewChanged(preview,{...preview,modified:true}),false);
const annualPreview={...preview,frequency:"Annual"};
assert.ok(importReviewChanged(preview,annualPreview));
assert.ok(importReviewChanged(annualPreview,{...annualPreview,modified:true}));
assert.equal(importReviewChanged(annualPreview,{...annualPreview,pending:true}),false);

const requests=JSON.parse(readFileSync(new URL("./chart_genie_requests.json",import.meta.url),"utf8"));
const {okunImport}=requests.find(c=>c.checkCalculatorEdits==="importPreview");
const heading=okunImport.paste.split("\n")[0].split(",")[1];
const notice=gdpUnitError(heading,okunImport.frequency,okunImport.units);
assert.equal(notice==="",okunImport.applyEnabled,heading);
assert.ok(notice.includes(okunImport.notice),heading);
const unclearHeaders=["GDP growth (over the prior period)","Real GDP (change over the past six months at an annual rate)"];
for (const label of okunImport.additionalInvalidHeaders) {
  const expected=unclearHeaders.includes(label) ? /GDP units are unclear/ : /year-over-year growth|uses Q\/Q\./;
  assert.match(gdpUnitError(label,okunImport.frequency,okunImport.units),expected,label);
}

// Check both rejection and the matching selection, including the annual import path.
function checkGrowthPeriod(label, expected) {
  assert.equal(gdpHeaderUnits(label),expected,label);
  for (const units of ["annualized","quarterly"]) {
    for (const frequency of ["Annual","Quarterly"]) {
      const error=gdpUnitError(label,frequency,units);
      const selected=frequency==="Annual" ? "annual" : units;
      assert.equal(error==="",expected===null || expected===selected,label+" / "+selected);
      if (expected==="ambiguous") assert.match(error,/GDP units are unclear/,label);
    }
  }
}
for (const [period,units] of [["a quarter","quarterly"],["1 qtr.","quarterly"],["one quarter","quarterly"],
    ["3 months","quarterly"],["three months","quarterly"],["3mo","quarterly"],["a year","annual"],
    ["1 yr","annual"],["four quarters","annual"],["4 qtrs","annual"],["12 months","annual"],
    ["twelve months","annual"],["12m","annual"]]) {
  for (const when of ["ago","earlier","before","back"]) {
    const label="Real GDP (% change from "+period+" "+when+")";
    checkGrowthPeriod(label,units);
    checkGrowthPeriod(label+" at an annual rate",units==="annual" ? units : "annualized");
  }
}
for (const prior of ["prior","previous","preceding","last","prev."]) {
  for (const comparison of ["from","against","compared with the","vs. the","relative to the"]) {
    checkGrowthPeriod("GDP (% chg "+comparison+" "+prior+" qtr.)","quarterly");
    for (const same of ["same period in the","corresponding quarter of","corresponding qtr of the","same quarter"]) {
      checkGrowthPeriod("Real GDP (percent change "+comparison+" "+same+" "+prior+" year)","annual");
    }
  }
}
for (const window of ["3-month","three month","1-quarter","one qtr","3m"]) {
  checkGrowthPeriod("GDP ("+window+" change)","quarterly");
  checkGrowthPeriod("GDP ("+window+" change, SAAR)","annualized");
  checkGrowthPeriod("GDP ("+window+" change, non-annualised)","quarterly");
}
for (const [window,units] of [["1Q","quarterly"],["3 mos.","quarterly"],["4Q","annual"],["1Y","annual"],
    ["12-mo","annual"],["2q","ambiguous"],["6mo","ambiguous"],["3 years","ambiguous"]]) {
  checkGrowthPeriod("GDP change over the past "+window,units);
  checkGrowthPeriod("GDP change over the past "+window+" (SAAR)",units==="quarterly" ? "annualized" : units);
}
checkGrowthPeriod("GDP quarterly growth vs last year","annual");
checkGrowthPeriod("Real GDP, Q/Q, A.R.","annualized");
for (const comparison of ["Q/Q","quarterly change","change from previous quarter"]) {
  for (const qualifier of ["at an annual pace","on an annual basis","at annual rates","per year","p.a.","per annum"]) {
    checkGrowthPeriod("GDP "+comparison+" "+qualifier,"annualized");
    checkGrowthPeriod("GDP "+comparison+" not "+qualifier,"quarterly");
  }
  checkGrowthPeriod("GDP "+comparison+" annual equivalent","ambiguous");
}
for (const separator of [",","\t"]) {
  for (const [label,value,units] of [["GDP","1.2",null],["GDP growth","3.7",null],
      ["Real GDP (% change from a quarter ago)","1.2","quarterly"],
      ["Real GDP (percent change from corresponding quarter of previous year)","3.7","annual"]]) {
    const header=["Quarter",label,"Unemployment"].join(separator);
    const data=["2027Q1",value,"4"].join(separator);
    checkGrowthPeriod(header.split(separator)[1],units);
    assert.deepEqual([...pastedForecast(header+"\r\n"+data)],[[2027*4,[+value,4]]]);
  }
}
for (const label of [...unclearHeaders,"GDP vs previous period","GDP from a month ago",
    "GDP (MoM)","GDP (m/m annualized)","GDP (monthly growth)","GDP change over two quarters",
    "GDP (6-month annualized change)","GDP change from the past six months at an annual rate",
    "GDP (change from 2 years earlier)","GDP (8-quarter change)","GDP growth (compared to baseline)",
    "GDP (change from corresponding quarter)","GDP vs 2019Q4","GDP (Q/Q or YoY)",
    "GDP (Q/Q nonannualized / SAAR)","GDP (change since last release)","GDP (2-year CAGR)"])
  checkGrowthPeriod(label,"ambiguous");
for (const label of ["GDP growth","Real GDP growth (%)","Real GDP (% change)","RGDP","GDP growth forecast",
    "Real gross domestic product","GDP growth, baseline","GDP growth (seasonally adjusted)",""])
  checkGrowthPeriod(label,null);

for (const label of ["GDP growth (Q/Q)","Real GDP QoQ","GDP (quarter-over-quarter)","GDP Q/Q non-annualized",
    "GDP (Q-o-Q)","GDP quarterly rate","GDP quarter on quarter","GDP Q/Q not at annual rates",
    "GDP growth (Q/Q non‑annualized)","GDP (Q⁄Q non–annualised)","GDP QoQ un−annualized",
    "GDP QoQ non‑SAAR","GDP (not at an annualized rate)","GDP (Q‑o‑Q)","GDP (Q on Q)",
    "GDP (quarter‑to‑quarter)","GDP growth (quarter/quarter)","GDP growth vs. the previous quarter",
    "Real GDP (Percent Change from Preceding Quarter)","GDP quarterly percent change","GDP qtr over qtr",
    "Real GDP (Q.O.Q.)","Real GDP growth (% per quarter)","Real GDP growth (% change compared to previous quarter)",
    "GDP growth (percent per qtr)","GDP change compared with the prior quarter"]) {
  assert.equal(gdpHeaderUnits(label),"quarterly",label);
  assert.equal(gdpUnitError(label,"Quarterly","quarterly"),"",label);
  assert.match(gdpUnitError(label,"Quarterly","annualized"),/uses Q\/Q\./,label);
  assert.match(gdpUnitError(label,"Annual","quarterly"),/Q4 \/ Q4/,label);
}
for (const label of [...okunImport.annualizedHeaders,"GDP growth (Q/Q annualized)","Real GDP, SAAR","GDP qoq annualised",
    "Real GDP growth (Q/Q at an annual rate)","GDP growth (annual rate)","GDP (Q / Q at an annual rate)",
    "Real GDP growth (Q/Q at annual rates)","GDP Q-o-Q annualised",
    "Real GDP (Percent Change from Preceding Quarter at an Annual Rate)","4Q GDP growth (Q/Q SAAR)",
    "GDP (quarter‑over‑quarter annualised)","GDP (Q⁄Q at an annual‑rate)","GDP (Q/Q S.A.A.R.)",
    "Real GDP (change from the prior quarter at annual rates)","GDP 12-month forecast (Q/Q SAAR)",
    "GDP Q/Q annualized (next four quarters)","GDP Q/Q at an annual growth rate",
    "Real GDP (% change compared to the previous quarter at an annual rate)"]) {
  assert.equal(gdpHeaderUnits(label),"annualized",label);
  assert.equal(gdpUnitError(label,"Quarterly","annualized"),"",label);
  assert.match(gdpUnitError(label,"Quarterly","quarterly"),/Q\/Q annualized/,label);
  assert.match(gdpUnitError(label,"Annual","annualized"),/Q4 \/ Q4/,label);
}

for (const label of [heading,"GDP growth (YoY)","Real GDP (Y / Y)","GDP year-over-year","GDP (Q4/Q4)","GDP Q4 / Q4",
    "GDP Y-o-Y","GDP Q4 to Q4","GDP Q4-to-Q4","Real GDP growth (4Q/4Q)","GDP 4Q to 4Q","GDP year-on-year",
    "Real GDP (percent change from same quarter a year ago)","GDP growth from a year earlier",
    "GDP (% change from year-ago quarter)","GDP vs. same quarter last year","GDP (% change from prior year)",
    "GDP (change from same period of the previous year)","GDP growth from 4 quarters ago",
    "Real GDP (four-quarter percent change)","GDP growth over four quarters",
    "GDP growth (12-month change)","GDP growth (12‑month % change)","GDP (twelve–month growth)",
    "GDP (12mo change)","GDP % change from 12 months ago","GDP growth over the past twelve months",
    "GDP (4‑quarter percentage change)","GDP (change over the last 4 quarters)","GDP (one-year change)",
    "GDP (Y∕Y)","GDP (year – over – year)","GDP (Q4–Q4)","GDP (12-month change at an annual rate)",
    "GDP (12-month pct. chg.)","GDP 12-month rate","GDP (annual % change)","GDP Y.O.Y.",
    "GDP change versus the previous year"]) {
  assert.equal(gdpHeaderUnits(label),"annual",label);
  for (const units of ["annualized","quarterly"]) {
    assert.match(gdpUnitError(label,"Quarterly",units),/year-over-year/,label);
    assert.equal(gdpUnitError(label,"Annual",units),"",label);
  }
}
assert.match(gdpUnitError("GDP growth (Q/Q)","Annual","quarterly"),/Q4 \/ Q4/);
for (const label of ["GDP",undefined]) {
  assert.equal(gdpHeaderUnits(label),null);
  assert.equal(gdpUnitError(label,"Annual","quarterly"),"");
  assert.equal(gdpUnitError(label,"Quarterly","annualized"),"");
}
const {okunGrowthRoundTrip:trip}=requests.find(c=>c.checkCalculatorEdits==="gdpUnits");
const converted=switchGrowthDraft(trip.annualized,false);
assert.equal(converted.display,trip.quarterlyDisplay);
assert.equal(converted.exact,convertGrowthDraft(trip.annualized,false));
assert.equal(switchGrowthDraft(converted,true),trip.annualizedDisplay);
// Four significant digits would turn these valid annualized rates into -100%.
for (const original of ["-95","-99","-99.5"]) {
  const annual=switchGrowthDraft(original,true);
  assert.ok(+annual.display>-100);
  assert.equal(+annual.display,+annual.exact);
  assert.ok(Math.abs(+annual.display-100*((1+Number(original)/100)**4-1))<1e-12);
  assert.equal(switchGrowthDraft(annual,false),original);
}
for (const text of ["3.00","0.00000000012345","-0.000001","3.5512345678912345","1.2e-12"]) {
  for (const annualized of [true,false]) {
    let original=text;
    for (let i=0;i<20;i++) {
      const other=switchGrowthDraft(original,annualized);
      assert.equal(other.exact,convertGrowthDraft(text,annualized));
      assert.ok(+other.display!==0 && other.display.length<12,other.display);
      original=switchGrowthDraft(JSON.parse(JSON.stringify(other)),!annualized);
      assert.equal(original,text);
    }
  }
}
for (const bad of ["","1e-","-100"]) assert.equal(switchGrowthDraft(bad,false),bad);
for (const text of ["0.000001","-0.000001","0.00000000012345","3.5","3.55123456789"]) {
  const quarterly=convertGrowthDraft(text,false);
  assert.ok(Math.abs(+quarterly/(100*Math.expm1(Math.log1p(+text/100)/4))-1)<1e-14);
  assert.ok(Math.abs(+convertGrowthDraft(quarterly,true)/+text-1)<1e-14,text);
}
assert.deepEqual(pastedCells("2.5e-7\t4.1"),[[2.5e-7,4.1]]);
for (const bad of ["1e309","1e-","1e2e3","Infinity"]) assert.equal(pastedCells(bad),null);

const close=(got,expected)=>assert.ok(Math.abs(got-expected)<1e-9,got+" != "+expected);
for (const annualized of [false,true]) for (const beta of [.25,.5,.8]) {
  for (const growth of [-2,0,2.4]) for (const residual of [-.4,0,.4]) {
    const change=gdpGrowthAdjustment(growth,residual,beta,annualized);
    const implied=100*beta*Math.log((100+growth+change)/(100+growth))/(annualized?4:1);
    close(implied,residual);
  }
}
for (const beta of [.2,.5,.8]) for (const output of [-6,-.25,0,1.920634,4]) {
  const unemployment=convertGap(output,"output",beta);
  close(unemployment,-beta*100*Math.log(1+output/100));
  close(convertGap(unemployment,"unemployment",beta),output);
}
for (const bad of [0,-1,NaN,Infinity]) assert.equal(convertGap(2,"output",bad),null);
for (const bad of [null,NaN,-100,-200]) assert.equal(convertGap(bad,"output",.5),null);
assert.equal(convertGap(101,"unemployment",.5),null);
const catalog={series:[{id:"real_gdp",through:"2026-09"}]};
const range=baseQuarters(catalog,new Date(2026,11,14));
assert.equal(range.first,2024*4+3);
assert.equal(range.base,2026*4+2);
assert.equal(baseQuarters(catalog,new Date(2027,0,1)).first,2025*4);
assert.equal(baseQuarters({series:[]},new Date(2027,3,1)).first,2025*4+1);
// Interpolate from the most recently observed quarter, without applying
// an entire year's growth to only its unpublished quarters.
const vintage={years:[2026,2027,2028,2029],growth:[2.9,2.5,2.2,2.3],
  unemployment:[4.1,4.2,4.2,4.2],longG:2.2,longU:4.2};
const y0=24125479,previous=2025*4+3;
const history={dates:["2025-12","2026-03","2026-06","2026-09","2026-12"],
  series:[{id:"real_gdp",levels:[y0,24274383,24408011,24665201,24800000]}]};
for(let i=0;i<=4;i++) {
  const base=previous+i,actuals=new Map([[base,[2,4.4]]]);
  const forecast=sepBaseline(history,actuals,base,vintage);
  let level=history.series[0].levels[i];
  let last=i===4?level:y0;
  for(let q=base+1;q<=forecast.last;q++) {
    const annual=forecast.rate(q,0);
    level*=(1+annual/100)**.25;
    if (q%4===3) {
      const idx=Math.floor(q/4)-2026;
      close((level/last-1)*100,vintage.growth[idx]);
      close(forecast.rate(q,1),vintage.unemployment[idx]);
      last=level;
    }
  }
  close(forecast.rate(forecast.last+1,0),2.2);
  close(forecast.rate(forecast.last+1,1),4.2);
  assert.equal(forecast.rate(base,0),undefined);
  // A scenario must never mutate the SEP medians or accumulate edits.
  for (const [j,target] of [[0,2.6],[1,4.6]]) {
    const first=forecast.rate(base+1,j);
    for (const horizon of [2,6,12,24]) {
      const end=base+horizon,mid=base+horizon/2;
      close(forecast.rate(mid,j,end,target),(forecast.rate(mid,j)+target)/2);
      close(forecast.rate(end,j,end,target),target);
      close(forecast.rate(end+1,j,end,target),target);
      assert.equal(forecast.rate(base,j,end,target),undefined);
      close(forecast.rate(base+1,j),first);
    }
  }
  if (i===3) {
    close(forecast.rate(base+1,0),2.61873165293529);
    close(forecast.rate(base+2,1),4.125);
  }
  if (i===2) close(forecast.rate(base+1,1),4.25);
}
// A partial-year projection that rounds to -100% must leave no horizon to commit.
const base=previous+3;
const extreme=sepBaseline(history,new Map([[base,[2,4.4]]]),base,{...vintage,growth:[-99,2.5,2.2,2.3]});
const block=new Map(Array.from({length:extreme.last-base},(_,i)=>{
  const q=base+i+1;
  return [q,[Number(extreme.rate(q,0).toFixed(4)),extreme.rate(q,1)]];
}));
assert.deepEqual(forecastDraft(block,base,base),{error:"Check GDP growth and unemployment in Q4 2026."});
block.set(base+1,[2.5,4.1]);
const reviewed=forecastDraft(block,base,base);
assert.equal(reviewed.horizon,13);
assert.deepEqual(reviewed.imported.get(base+1),["2.5","4.1"]);
block.set(extreme.last,[2.3,101]);
assert.equal(forecastDraft(block,base,base).horizon,undefined);

const ahead=sepBaseline(history,new Map([[previous+4,[undefined,4.6]]]),previous+3,vintage);
assert.equal(ahead.rate(previous+4,1),undefined);
close(ahead.rate(previous+5,1),4.5);
assert.equal(ahead.rate(previous+4,1,previous+8,4.9),undefined);
close(ahead.rate(previous+6,1,previous+8,4.9),(ahead.rate(previous+6,1)+4.9)/2);
assert.equal(sepBaseline(history,new Map(),previous+3,vintage),null);
assert.equal(sepBaseline(history,new Map([[previous,[1,4]]]),previous,null),null);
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
const balanceParams={...fixed,gap:1.2,beta:.7,history:1,horizon:6,half:3,targetClosure:true};
const balancePath=[[2,4.4],[2.3,4.9],[2,4.3],[1.6,4.9],[3,4.4],[1.1,4.3],[2,4.2]];
const beforeBalance=fit(balancePath,balanceParams);
const afterBalance=balanceFit(balancePath,balanceParams,beforeBalance);
assert.deepEqual(afterBalance.rates[0],beforeBalance.rates[0]);
assert.deepEqual(afterBalance.rates.at(-1),[fixed.longU,fixed.longG]);
close(afterBalance.closing.output,0);
let potentialAdjustment=0;
for (let i=1;i<balancePath.length;i++) {
  const [u,g]=afterBalance.rates[i],[oldU,oldG]=beforeBalance.rates[i];
  potentialAdjustment+=25*balanceParams.beta*Math.log((100+g)/(100+oldG));
  const mismatch=balancePath[i][1]-beforeBalance.fitted[i];
  close(afterBalance.fitted[i],balancePath[i][1]);
  if (i<balancePath.length-2) {
    close(u-oldU,mismatch/2);
    close(potentialAdjustment,mismatch/2);
  }
}
const growthLock={...balanceParams,edits:[[1,1,2.4]]};
const lockedBaseline=fit(balancePath,growthLock);
const lockedBalance=balanceFit(balancePath,growthLock,lockedBaseline);
close(lockedBalance.rates[1][1],2.4);
close(lockedBalance.fitted[1],balancePath[1][1]);
const impossible={...fixed,beta:.5,history:0,horizon:3,half:2,edits:[[1,0,4.2],[1,1,2]],targetClosure:true};
const conflictingPath=[[2,5],[2,4.2],[2,4.2]];
assert.equal(balanceFit(conflictingPath,impossible,fit(conflictingPath,impossible)),null);
const terminalConflict=balancePath.map((row,i)=>i===6?[2,4.6]:row);
const conflictingEnd=balanceFit(terminalConflict,balanceParams,fit(terminalConflict,balanceParams));
close(conflictingEnd.closing.output,0);
close(conflictingEnd.closing.unemployment,.4);
close(conflictingEnd.worst,.4);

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
// No preset curve can explain both turning points below.
const pulse=constant.map(([g,u],i)=>[g,u+(i>=3 && i<=6?.6:0)]);
const bent=fit(pulse,fixed);
for (let k=0;k<2;k++) {
  const steps=bent.rates.slice(1).map((pair,i)=>pair[k]-bent.rates[i][k]);
  assert.ok(Math.max(...steps)>0 && Math.min(...steps)<0);
}
function assertAdjusted(data,out,params) {
  let ratio=params.kind==="unemployment"?Math.exp(-params.gap/(100*params.beta)):1+params.gap/100;
  const h=params.history||0;
  const e=h+(params.horizon||12);
  for (let i=0;i<e;i++) {
    const [g,u]=data[i], [star,trend]=out.rates[i];
    ratio*=(1+g/100)**(params.annualized===false?1:.25)/(1+trend/100)**.25;
    const implied=star-(params.beta??.5)*100*Math.log(ratio);
    close(implied,out.fitted[i]);
    if (i>=h && u!==null) assert.ok(Math.abs(implied-u)<.0001);
  }
  assert.ok(Math.abs(100*(ratio-1))<.0001);
  close(100*(ratio-1),out.closing.output);
  assert.deepEqual(out.rates[e-1],[params.longU,params.longG]);
}
for (const edits of [[[1,1,2.5]],[[1,0,4.3]],[[2,1,2.3],[6,0,4.35]],[[8,1,2.2]],[[11,1,2.5]]]) {
  const adjusted=fit(constant,{...fixed,edits});
  for (const [t,k,v] of edits) close(adjusted.rates[t-1][k],v);
  assertAdjusted(constant,adjusted,fixed);
  assert.notEqual(adjusted.rates[2][0],4.2);
  assert.notEqual(adjusted.rates[2][1],2);
}
assert.deepEqual(fit(constant,{...fixed,edits:[]}),flat);
const conflict=fit(constant,{...fixed,edits:[[1,1,2.5],[1,0,4.3]]});
assert.deepEqual(conflict.rates[0],[4.3,2.5]);
assert.ok(Math.abs(conflict.worst)>.16 && Math.abs(conflict.closing.output)<.0001);
const lockedGrowth=fit(constant,{...fixed,edits:Array.from({length:11},(_,i)=>[i+1,1,2.5])});
assert.ok(Math.abs(lockedGrowth.closing.output)>1);
const wrongEnd=fit([...constant.slice(0,-1),[2,4.6]],{...fixed,edits:[[1,1,2.5]]});
close(wrongEnd.closing.unemployment,.4);
assert.ok(Math.abs(wrongEnd.closing.output)<.0001);
const historyPath=[[1,4.4],[3,null],[1.5,4.5],...constant];
for (const annualized of [true,false]) {
  const data=historyPath.map(([g,u])=>[annualized?g:100*((1+g/100)**.25-1),u]);
  const opts={...fixed,gap:.3,kind:"unemployment",beta:.4,history:3,annualized,edits:[[2,1,2.5]]};
  const adjusted=fit(data,opts);
  assertAdjusted(data,adjusted,opts);
  close(adjusted.rates[4][1],2.5);
  close(adjusted.rates[2][0],adjusted.uStar);
}
for (const edit of [[0,0,4],[12,1,2],[3,0,101],[6,1,-100],[2,1,NaN]])
  assert.equal(fit(constant,{...fixed,edits:[edit]}),null);
// The user's closing date must constrain the fit even on an unedited path.
// Recompute GDP in levels without using any model log-gap calculations.
const start=2026*4+2;
const snapshot={dates:["2026-09","2026-10","2026-11","2026-12"],series:[{
  id:"real_gdp",level_unit:"Millions of chained (2017) dollars, SAAR",levels:[24665201,null,null,24800101]}]};
for (const horizon of [2,4,7,12,16]) for (const annualized of [false,true]) {
  const opts={...fixed,beta:.5,gap:1.2,kind:"output",history:0,annualized,
    half:Math.floor(horizon*2/3),horizon,targetClosure:true};
  const data=Array.from({length:horizon+2},(_,i)=>[annualized?2.1:.5,i===horizon-1?4.6:4.2]);
  const result=fit(data,opts);
  assert.ok(result && Math.abs(result.closing.output)<.0001);
  close(result.closing.unemployment,.4);
  const points=chartPath(snapshot,start,4.1,data,result,opts);
  assert.equal(points.length,data.length+1);
  assert.equal(points[0].actual,true,"the published base quarter is an actual");
  assert.ok(points.slice(1).every(point=>point.actual===false));
  close(points[0].yStar,24.665201/1.012);
  close(points[0].output,1.2);
  close(points[0].okunGap,100*opts.beta*Math.log1p(.012));
  close(points[horizon].negativeGap,-.4);
  close(points[horizon].output,result.closing.output);
  assert.equal(points[horizon].q,start+horizon);
  let y=24.665201,star=y/1.012;
  for (const [i,[g,u]] of data.entries()) {
    y*=annualized?(1+g/100)**.25:1+g/100;
    star*=(1+result.rates[i][1]/100)**.25;
    close(points[i+1].y,y);
    close(points[i+1].yStar,star);
    const point=points[i+1];
    close(point.negativeGap,result.rates[i][0]-u);
    close(point.negativeGap-point.okunGap,result.fitted[i]-u);
  }
}
const earlier={...fixed,gap:.3,kind:"unemployment",beta:.5,history:1,annualized:true,targetClosure:true};
const historic=[[2.2,null],...constant];
const plotted=chartPath(snapshot,start,4.1,historic,fit(historic,earlier),earlier);
assert.deepEqual(plotted.slice(0,3).map(point=>point.actual),[true,true,false],
  "published GDP stays actual even when unemployment is missing");
close(plotted[0].yStar,24.665201*Math.exp(.006));
close(plotted[1].y,24.800101);
assert.equal(plotted[0].uStar,null);
assert.equal(plotted[1].negativeGap,null);
assert.equal(plotted[1].u,null);
const source={dates:["2025-10","2025-11","2025-12","2026-01","2026-02","2026-03","2026-04","2026-05","2026-06"],
  series:[{id:"unrate",through:"2026-05",rates:{reported:[null,4.5,4.4,4.3,4.4,4.2,4.2,4,null]}},
    {id:"real_gdp",through:"2025-12",rates:{three:[null,null,2]}}]};
const actuals=publishedQuarters(source);
{
  // Exercise the mounted refresh decision with a fixed clock and simulated input.
  const code=readFileSync(new URL("../../assets/okun.mjs",import.meta.url),"utf8");
  const handlers={},notice={},base=2025*4+3;
  const root={querySelector:()=>null,contains:()=>false,addEventListener:(type,fn)=>handlers[type]=fn};
  const check=runInNewContext(code.slice(code.indexOf("  let touched=root."),code.indexOf("  return {canRefresh,"))+
    "\ncanRefresh",{root,document:{},snapshot:source,published:actuals,base,first:base-8,baseline:null,
    get:()=>notice,startingGap,publishedQuarters,baseQuarters:s=>baseQuarters(s,new Date(2026,6,1))});
  assert.equal(check(source),false);
  const revision=structuredClone(source);
  revision.series[1].rates.three[2]=2.1;
  assert.equal(check(revision),true);
  revision.series[0].rates.reported[4]=null;
  assert.equal(check(revision),false);
  assert.match(notice.textContent,/incomplete/);
  revision.series[0].rates.reported[4]=4.4;
  handlers.input();
  assert.equal(check(revision),false);
  assert.match(notice.textContent,/Reopen/);
}
{
  const release=structuredClone(source),gdp=release.series[1],now=new Date(2026,6,1);
  gdp.through="2026-03";
  gdp.rates.three[5]=null;
  assert.equal(baseQuarters(release,now).base,2025*4+3);
  gdp.rates.three[5]=0;
  assert.equal(baseQuarters(release,now).base,2026*4);
  gdp.levels=[null,null,100,null,null,null];
  assert.equal(baseQuarters(release,now).base,2025*4+3);
  gdp.levels[5]=100;
  assert.equal(baseQuarters(release,now).base,2026*4);
  gdp.rates.three[8]=4;
  assert.equal(baseQuarters(release,now).base,2026*4);
}
source.series.push({id:"output_gap",through:"2026-03",rates:{reported:[null,null,-1.52,null,null,0,null,null,3]}});
assert.equal(startingGap(source,2025*4+3),-1.52);
assert.equal(startingGap(source,2026*4),0);
assert.equal(startingGap(source,2026*4+1),null);
assert.equal(startingGap(source,2025*4+2),null);
assert.deepEqual(actuals.get(2025*4+3),[2,null]);
assert.equal(actuals.get(2026*4)[0],undefined);
close(actuals.get(2026*4)[1],4.3);
assert.equal(actuals.get(2026*4+1),undefined);
// A single u* correction must not also lock g*.
for (const rate of ["4,25%","4,25","4.25%\r\n","4,25\u00a0%","4,25\u202f%","4,25 %"])
  assert.deepEqual(pastedRates(rate),[[4.25]]);
assert.deepEqual(pastedRates("4\t2"),[[4,2]]);
assert.deepEqual(pastedRates("4.25,2.1"),[[4.25,2.1]]);
assert.equal(pastedRates("4.25%\n\n4.5%"),null);
const expected=[[2,4.2],[-1,4.3],[2.5,4.4]];
assert.deepEqual(pastedCells("Real GDP\tUR\r\n2%\t4.2%\r\n−1%\t4.3%\r\n2.5%\t4.4%\r\n"),expected);
assert.deepEqual(pastedCells("2\t-1\t2.5\n4.2\t4.3\t4.4"),expected);
assert.deepEqual(pastedCells("GDP\t2\t-1\nUR\t4.2\t4.3"),expected.slice(0,2));
assert.deepEqual(pastedCells("2,4.2\n-1,4.3\n2.5,4.4"),expected);
assert.deepEqual(pastedCells("1\n2\n3\n"),[[1],[2],[3]]);
assert.deepEqual([...pastedForecast("Quarter\tGDP\tUnemployment\r\n2027Q2\t2%\t4.3%\r\nQ1 2027\t−0.5\t")],
  [[2027*4+1,[2,4.3]],[2027*4,[-.5,null]]]);
assert.deepEqual([...pastedForecast("2027-03-31,2.1,4.2\n6/30/2027,2.2,4.4")],
  [[2027*4,[2.1,4.2]],[2027*4+1,[2.2,4.4]]]);
assert.equal(pastedForecast("2\t4.2\n3\t4.3"),undefined);
for (const invalid of ["Quarter\tGDP\tUR\n2027Q5\t2\t4", "2027Q1\t2\t4\nQ1 2027\t3\t5",
  "Quarter,GDP,UR\n2027-02-30,2,4", "2027Q1,2,foo"]) assert.equal(pastedForecast(invalid),null);
for (const malformed of ["2\t\n1\t4","2\t4\n\n2\t4","NA\t4","1\t4\n0\t#REF!","1,2,3\n2,4,5\n1,2,3"])
  assert.equal(pastedCells(malformed),null);


// Direct forecast-grid pastes must not lose dates or swap measures.
assert.deepEqual([...pastedForecast('2027Q1,"2.5","4.1"')],[[8108,[2.5,4.1]]]);
assert.deepEqual([...pastedForecast("Quarter;UR;GDP\n2027Q1;4,1;(1,5)")],[[8108,[-1.5,4.1]]]);
assert.deepEqual([...pastedForecast("2027Q1\t2.5")],[[8108,[2.5,null]]]);
assert.deepEqual(pastedRates('"(1.2%)","4.1"'),[[-1.2,4.1]]);
assert.equal(pastedRates("2028,2.1,4.2\n2027,1.8,4.5"),null);
assert.equal(pastedRates("1,234.56"),null);
assert.equal(pastedForecast("Quarter,GDP,GDP\n2027Q1,2,4"),null);
assert.equal(pastedForecast('2027Q1,"1"2,4'),null);
assert.equal(pastedForecast('2027Q1,"1,234",4'),null);
assert.equal(pastedRates("(-1)\t4"),null);

{
  const XLSX=createRequire(import.meta.url)("../../assets/sheetjs-0.20.3.js");
  const book=XLSX.utils.book_new();
  const sheet=XLSX.utils.aoa_to_sheet([[0.025,2.5],[],[2.5,-2.5],[0.025,2.5]]);
  sheet["!rows"]=[{hidden:true}];
  sheet.A1.z="0.0%";
  sheet.B1.z='0.0"%"';
  sheet.A3.z="0.0\\%";
  sheet.B3.z='0.0%;(0.0"%")';
  sheet.A4.z=sheet.B4.z='[<1]0.0%;0.0"%"';
  XLSX.utils.book_append_sheet(book,sheet,"Rates");
  const offset={};
  XLSX.utils.sheet_add_aoa(offset,[["2027Q1",null,2],["2027Q2",null,3]],{origin:"XB900"});
  offset["!ref"]="XB900:XD901";
  XLSX.utils.book_append_sheet(book,offset,"Offset");
  const buffer=XLSX.write(book,{type:"array",bookType:"xlsx"});
  let result;
  const worker={XLSX,Date,importScripts(){},postMessage(data){result=data;}};
  runInNewContext(readFileSync(new URL("../../assets/okun-workbook.js",import.meta.url),"utf8"),worker);
  await worker.onmessage({data:{file:{arrayBuffer:async()=>buffer}}});
  await worker.onmessage({data:{name:"Rates"}});
  assert.equal(result.hidden,true);
  assert.equal(result.text,"2.5%\t2.5%\n\n2.5%\t-2.5%\n2.5%\t2.5%");
  await worker.onmessage({data:{name:"Offset"}});
  assert.equal(result.skippedColumns,true);
  assert.equal(result.text,"2027Q1\t2\n2027Q2\t3");
}
assert.deepEqual(pastedRates('"GDP\ngrowth","Unemployment"\n"2.1","4.2"'),[[2.1,4.2]]);
assert.deepEqual([...pastedForecast('Quarter,"GDP\ngrowth",UR\n2027Q1,2.1,4.2')],[[8108,[2.1,4.2]]]);
assert.equal(pastedForecast("Quarter,GDP,Scenario ID\n2027Q1,2,7"),null);
assert.equal(pastedRates("GDP\tChange in unemployment rate\n2\t0.2"),null);
assert.deepEqual([...pastedForecast("\tGDP\tUnemployment\n2027Q1\t2.1\t4.3")],[[8108,[2.1,4.3]]]);
console.log("Okun forecast calibration, units, fit, validation and paste checks passed.");
