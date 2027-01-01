import {setup,forecastRows,gdpUnitError,unemploymentChange} from './okun-entry.mjs?v=10';
// A scenario lives only in the open calculator. Published rates come from
// the dashboard, and no scenario inputs leave the browser.
// Two monotone cubic segments join the starting, halfway and terminal values.
// A common tangent at halfway and a flat endpoint avoid jumps in the path.
export function remaining(t,half=8,horizon=12) {
  if (t<=0) return 1;
  if (t>=horizon) return 0;
  const first=t<=half;
  const length=first?half:horizon-half;
  const x=(first?t:t-half)/length;
  const left=first?1:.5;
  const slope0=first?-.5/half:-1/horizon;
  const slope1=first?-1/horizon:0;
  return left-.5*x*x*(3-2*x)+length*x*(1-x)*((1-x)*slope0-x*slope1);
}

// Solve the positive-definite normal equations in place by Cholesky.
function solve(matrix,rhs) {
  for (let i=0;i<rhs.length;i++) {
    const row=matrix[i];
    for (let j=0;j<=i;j++) {
      let x=row[j];
      const other=matrix[j];
      for (let k=0;k<j;k++) x-=row[k]*other[k];
      if (j===i) {
        if (!(x>0)) return null;
        row[j]=Math.sqrt(x);
      } else {
        row[j]=x/other[j];
        rhs[i]-=row[j]*rhs[j];
      }
    }
    rhs[i]/=row[i];
  }
  for (let i=rhs.length-1;i>=0;i--) {
    for (let j=i+1;j<rhs.length;j++) rhs[i]-=matrix[j][i]*rhs[j];
    rhs[i]/=matrix[i][i];
  }
  return rhs;
}

const initialLogGap=(gap,kind,beta)=>kind==="unemployment"?-gap/beta:100*Math.log1p(gap/100);

// Output is a percent deviation from potential, unemployment is u − u* in pp.
// Convert through the same log output gap that initializes the fit.
export function convertGap(value,from,beta) {
  if (!Number.isFinite(value) || !Number.isFinite(beta) || beta<=0 ||
      (from==="output"?value<=-100:Math.abs(value)>100)) return null;
  const logGap=initialLogGap(value,from,beta);
  const result=from==="output"?-beta*logGap:100*Math.expm1(logGap/100);
  return Number.isFinite(result)?result:null;
}

export function gdpGrowthAdjustment(growth,unemploymentResidual,beta,annualized) {
  // Convert the one-quarter log-level adjustment into growth-rate units.
  // Potential GDP moves the output gap with the opposite sign to real GDP.
  const logChange=(annualized?4:1)*unemploymentResidual/(100*beta);
  const change=(100+growth)*Math.expm1(logChange);
  return Number.isFinite(change) && growth+change>-100?change:null;
}

export function fit(path,{gap,kind="output",beta=.5,annualized=true,longU,longG,
                         half=8,horizon=12,history=0,edits=[],targetClosure=false}) {
  if (path.length<history+horizon || !Number.isFinite(gap) ||
      (kind==="unemployment"?Math.abs(gap)>100:gap<=-100) ||
      !Number.isFinite(beta) || beta<=0 || !Number.isFinite(longU) || longU<0 || longU>100 ||
      !Number.isFinite(longG) || longG<=-100 || !Number.isInteger(history) || history<0 ||
      !Number.isInteger(half) || half<=0 || !Number.isInteger(horizon) || half>=horizon) return null;
  // Normalize potential GDP in the base quarter to 1. An unemployment gap
  // sets the initial log output gap, without constraining the fitted u*.
  let level=initialLogGap(gap,kind,beta);
  const levels=[],weights=[];
  let n=0;
  const end=history+horizon;
  for (const [growth,u] of path) {
    if (!Number.isFinite(growth) || growth<=-100) return null;
    level+=(annualized?25:100)*Math.log1p(growth/100);
    levels.push(level);
    weights.push(remaining(levels.length-history,half,horizon));
    if (u===null) continue;
    if (!Number.isFinite(u) || u<0 || u>100) return null;
    n++;
  }
  if (n<2 || !path.slice(history).some(([,u])=>u!==null) ||
      !path.slice(0,end-1).some(([,u])=>u!==null)) return null;

  // Every quarter has its own pair of departures from the user's endpoints.
  // Taper them by remaining(t). Sharing one pair at the latest GDP date and
  // halfway enforces the exact midpoint while leaving other quarters free.
  const first=history?1:0, midpoint=history+half;
  const slot=t=>2*((t===midpoint?history:t>midpoint?t-1:t)-first);
  const size=2*(end-first-1);
  // Edits are [forecast quarter (1-based), column (0 = u*, 1 = g*), rate].
  // Fix only those coordinates. No rounded values from the displayed path
  // enter the next fit unless the user explicitly changes them.
  const fixed=new Map();
  for (const [t,k,value] of edits) {
    if (!Number.isInteger(t) || t<1 || t>=horizon || ![0,1].includes(k) ||
        !Number.isFinite(value) || (k===0?value<0 || value>100:value<=-100)) return null;
    const j=slot(history+t)+k;
    if (fixed.has(j)) return null;
    fixed.set(j,(value-(k===0?longU:longG))/weights[history+t-1]);
  }
  // Relative to a 0.10 pp unemployment error, a 0.025 pp change in the u*
  // departure or a 0.20 pp change in the annual g* departure costs as much.
  const penalties=[16,.25];
  function evaluate(x,mode,linearize=false) {
    const matrix=linearize?Array.from({length:size},()=>new Float64Array(size)):null;
    const rhs=linearize?new Float64Array(size):null;
    const derivative=linearize?new Float64Array(size):null;
    const rates=[],fitted=[];
    let potential=0,sse=0,penalty=0,closing,worst=0,worstIndex=-1,missing=0;
    const add=(error,weight)=>{
      if (!linearize) return;
      for (let a=0;a<size;a++) {
        if (!derivative[a]) continue;
        const d=weight*derivative[a];
        rhs[a]+=d*error;
        for (let b=0;b<=a;b++) matrix[a][b]+=d*derivative[b];
      }
    };
    for (let i=0;i<path.length;i++) {
      const t=i+1,w=weights[i],j=slot(t);
      const uStar=w?longU+w*x[j]:longU;
      const growth=w?longG+w*x[j+1]:longG;
      if (growth<=-100) return null;
      potential+=25*Math.log1p(growth/100);
      const outputLog=levels[i]-potential;
      const estimate=uStar-beta*outputLog;
      const u=path[i][1];
      rates.push([uStar,growth]);
      fitted.push(estimate);
      if (t===end) closing={output:100*Math.expm1(outputLog/100),unemployment:u===null?null:u-longU};
      // Each growth rate affects all subsequent quarters, even across a
      // missing survey. Only the current u* affects this quarter's fit.
      if (linearize && w) derivative[j+1]+=beta*25*w/(100+growth);
      // A zero log gap closes the output gap. With g* and u* fixed at
      // the horizon, a conflicting final unemployment input cannot be
      // repaired by trading it against a nonzero output gap.
      if (t===end && mode!=="baseline") {
        penalty+=1e8*outputLog*outputLog;
        add(beta*outputLog,1e8/(beta*beta));
      }
      const forecast=t>history && t<end;
      if (u===null) {
        if (forecast) missing++;
        continue;
      }
      const error=u-estimate;
      sse+=error*error;
      if (forecast && Math.abs(error)>Math.abs(worst)) {worst=error;worstIndex=i;}
      const extra=forecast && mode==="exact"?1e8:0;
      penalty+=extra*error*error;
      if (linearize && w) derivative[j]=w;
      add(error,1+extra);
      if (linearize && w) derivative[j]=0;
    }
    for (let t=first+1;t<end;t++) for (let k=0;k<2;k++) {
      // During a refit, penalize changes in actual percentage points
      // relative to the glide, so a late edit isn't magnified by 1/w.
      const a=slot(t)+k,b=slot(t-1)+k,p=penalties[k]*(mode!=="baseline"?weights[t-1]**2:1);
      if (a===b) continue;
      const diff=x[a]-x[b];
      penalty+=p*diff*diff;
      if (linearize) {
        matrix[a][a]+=p;
        matrix[b][b]+=p;
        matrix[Math.max(a,b)][Math.min(a,b)]-=p;
        rhs[a]-=p*diff;
        rhs[b]+=p*diff;
      }
    }
    if (linearize) for (const j of fixed.keys()) {
      // Constrain the *step* to zero at every user edit.
      for (let k=0;k<size;k++) matrix[Math.max(j,k)][Math.min(j,k)]=0;
      matrix[j][j]=1;
      rhs[j]=0;
    }
    const loss=sse+penalty;
    if (!Number.isFinite(loss) || !Number.isFinite(closing.output)) return null;
    return {loss,matrix,rhs,rates,fitted,rmse:Math.sqrt(sse/n),closing,worst,worstIndex,missing};
  }
  // Gauss–Newton keeps the exact annual compounding in the objective.
  // Backtrack if a trial step increases loss or leaves the growth domain.
  function optimize(mode) {
    let x=new Float64Array(size);
    for (const [j,value] of fixed) x[j]=value;
    for (let iteration=0;iteration<24;iteration++) {
      const here=evaluate(x,mode,true);
      if (!here) return null;
      const step=solve(here.matrix,here.rhs);
      if (!step || !step.every(Number.isFinite)) return null;
      if (step.every(d=>Math.abs(d)<1e-10)) break;
      let scale=1;
      while (scale>1e-8) {
        const trial=x.map((value,j)=>value+scale*step[j]);
        const next=evaluate(trial,mode);
        if (next && next.loss<here.loss) {x=trial;break;}
        scale/=2;
      }
      if (scale<=1e-8) break;
    }
    const {rates,fitted,rmse,closing,worst,worstIndex,missing}=evaluate(x,mode);
    const anchor=slot(history);
    const uStar=longU+x[anchor],potentialGrowth=longG+x[anchor+1];
    if (potentialGrowth<=-100 || !Number.isFinite(uStar)) return null;
    const trend=[[uStar,potentialGrowth],...rates.slice(history,end)];
    return {uStar,potentialGrowth,n,rates,trend,fitted,rmse,closing,worst,worstIndex,missing};
  }
  // For a requested closing date, retain the smooth baseline but target
  // zero output gap there. Never change a supplied unemployment forecast.
  if (!fixed.size) return optimize(targetClosure?"close":"baseline");
  // Check actual residuals. If the edits conflict, prioritize output
  // closure and report the remaining Okun errors instead of hiding them.
  const adjusted=optimize("exact");
  if (adjusted && Math.abs(adjusted.worst)<.0001 && Math.abs(adjusted.closing.output)<.0001)
    return adjusted;
  return optimize("close") || adjusted;
}

// Balance in unemployment percentage points. A change in the level of
// potential GDP closes as much of the residual as the change in u*.
export function balanceFit(path,{beta,history,horizon,edits=[]},baseline) {
  const closing=history+horizon-1;
  const locked=[new Set(),new Set()];
  for (const [t,k] of edits) locked[k].add(history+t-1);
  locked[1].add(closing);
  const closeShift=100*beta*Math.log1p(baseline.closing.output/100);
  if (!Number.isFinite(closeShift)) return null;
  const shifts=new Float64Array(horizon);
  const residual=i=>path[i][1]-baseline.fitted[i];
  // A locked g* joins the preceding and current quarters at the same
  // potential-level adjustment. Each run can be fitted independently.
  for (let first=history;first<=closing;) {
    let last=first;
    while (last<closing && locked[1].has(last+1)) last++;
    let min=-Infinity,max=Infinity,sum=0,count=0;
    const pin=value=>{min=Math.max(min,value);max=Math.min(max,value);};
    if (first===history && locked[1].has(first)) pin(0);
    if (last===closing) pin(closeShift);
    for (let i=first;i<=last && i<closing;i++) {
      if (path[i][1]===null) continue;
      const error=residual(i),uStar=baseline.rates[i][0];
      min=Math.max(min,uStar+error-100);
      max=Math.min(max,uStar+error);
      if (locked[0].has(i)) pin(error);
      sum+=error/2;
      count++;
    }
    if (min-max>1e-8) return null;
    const desired=count?sum/count:shifts[first-history-1]??0;
    shifts.fill(Math.min(max,Math.max(min,desired)),first-history,last-history+1);
    first=last+1;
  }
  const rates=baseline.rates.slice(),fitted=baseline.fitted.slice();
  let previous=0,worst=0,worstIndex=-1,missing=0;
  for (let i=history;i<path.length;i++) {
    const shift=shifts[Math.min(i-history,horizon-1)];
    const [uStar,gStar]=baseline.rates[i];
    const hasU=path[i][1]!==null;
    const uChange=i<closing && hasU && !locked[0].has(i)?residual(i)-shift:0;
    const gChange=gdpGrowthAdjustment(gStar,shift-previous,beta,true);
    if (gChange===null || !Number.isFinite(gStar+gChange)) return null;
    const u=uStar+uChange;
    rates[i]=[u,gStar+gChange];
    fitted[i]+=uChange+shift;
    if (!hasU) missing++;
    else {
      const error=path[i][1]-fitted[i];
      if (Math.abs(error)>Math.abs(worst)) {worst=error;worstIndex=i;}
    }
    previous=shift;
  }
  const sse=fitted.reduce((sum,u,i)=>sum+(path[i][1]===null?0:(u-path[i][1])**2),0);
  const output=100*Math.expm1((closeShift-shifts.at(-1))/(100*beta));
  return {...baseline,rates,fitted,trend:[baseline.trend[0],...rates.slice(history,closing+1)],
    rmse:Math.sqrt(sse/baseline.n),closing:{...baseline.closing,output},worst,worstIndex,missing};
}

// Undefined means a forecast can be entered. A missing historical quarter
// is different from a quarter for which monthly releases are still arriving.
export function publishedQuarters(snapshot) {
  const gdp=snapshot.series.find(s=>s.id==="real_gdp");
  const ur=snapshot.series.find(s=>s.id==="unrate");
  if (!gdp?.rates?.three || !ur?.rates?.reported) throw Error("Missing GDP or unemployment history");
  const published=new Map();
  snapshot.dates.forEach((date,i)=>{
    if (!/^\d{4}-(03|06|09|12)$/.test(date) || i<2) return;
    const q=Number(date.slice(0,4))*4+Number(date.slice(5))/3-1;
    const growth=date<=gdp.through && Number.isFinite(gdp.rates.three[i])?gdp.rates.three[i]:undefined;
    let unemployment;
    if (date<=ur.through) {
      const rates=ur.rates.reported.slice(i-2,i+1);
      unemployment=rates.length===3 && rates.every(Number.isFinite)?(rates[0]+rates[1]+rates[2])/3:null;
    }
    if (growth!==undefined || unemployment!==undefined) published.set(q,[growth,unemployment]);
  });
  return published;
}

function number(text,percent=true) {
  let value=text.trim().replace(/−/g,"-");
  if (percent) value=value.replace(/\s*%$/,"");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return NaN;
  const result=Number(value);
  return Number.isFinite(result)?result:NaN;
}

// String can use exponent notation for small rates. Keep all significant digits
// so changing units twice does not quantize a user's forecast to nine decimals.
export function convertGrowthDraft(text,annualized) {
  const growth=number(text);
  if (!Number.isFinite(growth) || growth<=-100) return text;
  return String(100*Math.expm1(Math.log1p(growth/100)*(annualized?4:.25)));
}

// A converted cell retains the original edit through redraws and undo. Only
// its display is shortened; switching back never inverts a rounded rate.
export function switchGrowthDraft(draft,annualized) {
  if (draft.original!==undefined) return draft.original;
  const exact=convertGrowthDraft(draft,annualized);
  if (exact===draft) return draft;
  const rounded=Number(Number(exact).toPrecision(4));
  // Never display an admissible growth rate as a complete loss of GDP.
  const display=rounded===-100 && Number(exact)>-100?exact:String(rounded);
  return {original:draft,exact,display};
}

// Accept two Excel columns, one series at a time, or two horizontal paths.
// Never silently skip a missing quarter or align two paths of unequal length.
function gridNumber(text) {
  const negative=/^\(.*\)$/.test(text);
  const value=negative?text.slice(1,-1).trim():text;
  if ((negative && /^[+−-]/.test(value)) || /^[+−-]?\d{1,3},\d{3}\s*%?$/.test(value)) return NaN;
  return number(value.replace(",","."))*(negative?-1:1);
}

export function pastedCells(text) {
  if (/^[+−-]?\d{1,3}(?:,\d{3})+\.\d+\s*%?$/.test(text.trim())) return null;
  let rows=forecastRows(text,true);
  if (!rows || rows.some(row=>row.length>=2 && /^(?:19|20|21)\d\d$/.test(row[0]))) return null;
  const header=(g,u)=>!unemploymentChange(u) && /\bgdp\b/i.test(g) && /\b(?:unemp\w*|ur|u-?3)\b/i.test(u);
  const across=rows.length===2 && header(rows[0][0],rows[1][0]);
  if (across) rows=rows.map(row=>row.slice(1));
  else if (rows[0].length===2 && header(...rows[0])) rows.shift();
  if (!rows.length || !rows[0].length || rows.some(row=>row.length!==rows[0].length)) return null;
  if (across || rows[0].length>2 && rows.length<=2) rows=rows[0].map((_,i)=>rows.map(r=>r[i]));
  if (rows[0].length>2 || rows.some(row=>row.some(x=>!Number.isFinite(gridNumber(x))))) return null;
  return rows.map(row=>row.map(gridNumber));
}

// In a single rate cell, treat a compact decimal comma as one rate.
// Use a tab for an unambiguous pair of integer rates.
export function pastedRates(text) {
  if (/^[+-−]?\d+,\d+[ \u00a0\u202f]*%?$/.test(text.trim()) && !text.includes("\t"))
    return pastedCells(text.trim().replace(",",".").replace(/\s+%$/,"%"));
  return pastedCells(text);
}

function readQuarter(text) {
  const yearFirst=text.match(/^(\d{4})[ -]?Q([1-4])$/i);
  if (yearFirst) return Number(yearFirst[1])*4+Number(yearFirst[2])-1;
  const quarterFirst=text.match(/^Q([1-4])[ -]?(\d{4})$/i);
  if (quarterFirst) return Number(quarterFirst[2])*4+Number(quarterFirst[1])-1;
  const iso=text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const excel=text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!iso && !excel) return null;
  const [year,month,day]=(iso?iso.slice(1):[excel[3],excel[1],excel[2]]).map(Number);
  const date=new Date(Date.UTC(year,month-1,day));
  if (date.getUTCFullYear()!==year || date.getUTCMonth()!==month-1 || date.getUTCDate()!==day) return null;
  return year*4+Math.floor((month-1)/3);
}

// Undefined means this is a legacy numeric paste. Null means the dated
// block is invalid and must not fall through to positional pasting.
export function pastedForecast(text) {
  const rows=forecastRows(text);
  if (!rows) return null;
  const header=/^(quarter|date|period|qtr)$/i.test(rows[0][0]) || rows[0][0]==="" && rows.length>1 && readQuarter(rows[1][0])!==null;
  if (!header && !rows.some(row=>row.length>=2 && readQuarter(row[0])!==null)) return undefined;
  if (header) {
    const fields=rows.shift().slice(1);
    const gdp=x=>/\b(?:gdp|rgdp|real growth)\b/i.test(x);
    const unemployment=x=>!unemploymentChange(x) && /\b(?:unemp\w*|ur|u-?3|unrate|jobless)\b/i.test(x);
    if (!fields.length || fields.length>2 || rows.some(row=>row.length>fields.length+1)) return null;
    if (unemployment(fields[0]) && fields.length===2 && gdp(fields[1])) {
      for (const row of rows) [row[1],row[2]]=[row[2]??"",row[1]??""];
    } else if (!gdp(fields[0]) || fields.length===2 && !unemployment(fields[1])) return null;
  }
  if (!rows.length) return null;
  const forecast=new Map();
  for (const row of rows) {
    const q=readQuarter(row[0]);
    if (row.length<2 || row.length>3 || q===null || forecast.has(q)) return null;
    const rates=[row[1],row[2]??""].map(value=>value===""?null:gridNumber(value));
    if (rates.some(value=>value!==null && !Number.isFinite(value))) return null;
    forecast.set(q,rates);
  }
  return forecast;
}

// Validate the whole block before committing either the forecast or its horizon.
export function forecastDraft(forecast,base,start) {
  if (!forecast) return {error:"Use unique quarters such as 2027Q1, with GDP growth and unemployment."};
  const upcoming=[...forecast.keys()].filter(q=>q>base);
  if (!upcoming.length) return {error:"Include at least one forecast quarter after "+quarter(base)+"."};
  const lastQuarter=upcoming.reduce((last,q)=>Math.max(last,q),base);
  if (lastQuarter-start>400) return {error:"Paste at most 400 quarters after the base quarter."};
  const imported=new Map();
  for (let q=base+1;q<=lastQuarter;q++) {
    const values=forecast.get(q);
    if (!values || values[0]===null) return {error:"Include GDP growth for "+quarter(q)+"."};
    const [growth,u]=values;
    if (!Number.isFinite(growth) || growth<=-100 || u!==null && (!Number.isFinite(u) || u<0 || u>100))
      return {error:"Check GDP growth and unemployment in "+quarter(q)+"."};
    imported.set(q,values.map(value=>value===null?"":String(value)));
  }
  return {imported,horizon:lastQuarter-base};
}

const monthOf=q=>Math.floor(q/4)+"-"+String((q%4+1)*3).padStart(2,"0");

// Match the dashboard's reported gap by calendar quarter. Never substitute
// a forecast, the prior observation or another quarter's current estimate.
export function startingGap(snapshot,q) {
  const row=snapshot.series.find(s=>s.id==="output_gap");
  const date=monthOf(q);
  const value=row?.rates?.reported?.[snapshot.dates.indexOf(date)];
  return Number.isFinite(value) && date<=row.through?value:null;
}

export function baseQuarters(snapshot,now=new Date()) {
  const current=now.getFullYear()*4+Math.floor(now.getMonth()/3);
  const first=current-8;
  const gdp=snapshot.series.find(r=>r.id==="real_gdp");
  let through=gdp?.through;
  if (snapshot.dates && gdp?.rates?.three) {
    through=snapshot.dates.findLast((date,i)=>date<=gdp.through && /-(03|06|09|12)$/.test(date) &&
      Number.isFinite(gdp.rates.three[i]) && (!gdp.levels || gdp.levels[i]>0));
    if (!through) throw Error("No published GDP quarter");
  }
  const observed=/^\d{4}-(?:03|06|09|12)$/.test(through)
    ? Number(through.slice(0,4))*4+Number(through.slice(5))/3-1 : current-1;
  const base=Math.min(observed,current);
  return {first:Math.min(first,base),last:base,base};
}

// GDP medians are Q4/Q4 changes. Build the target Q4 level from the
// preceding Q4, then distribute only the remaining log change. The
// unemployment medians are quarterly averages, interpolated in points.
export function sepBaseline(snapshot,published,base,sep) {
  if (!sep) return null;
  const real=snapshot.series.find(row=>row.id==="real_gdp");
  const level=q=>real?.levels?.[snapshot.dates.indexOf(monthOf(q))];
  const quarters=new Map();
  function record(q,j,value) {
    if (!quarters.has(q)) quarters.set(q,[]);
    quarters.get(q)[j]=value;
  }
  let gDate=base,y=level(base);
  let uDate=null,u=null;
  for (const [q,values] of published) {
    if (Number.isFinite(values[1])) {uDate=q;u=values[1];}
  }
  if (!(y>0) || uDate===null) return null;
  const observedThrough=[base,Math.max(base,uDate)];
  for (const [i,year] of sep.years.entries()) {
    const end=year*4+3;
    if (end>gDate) {
      const prior=end-4===gDate?y:level(end-4);
      if (!(prior>0) || end-gDate>4) return null;
      const target=prior*(1+sep.growth[i]/100);
      const growth=100*Math.expm1(4*Math.log(target/y)/(end-gDate));
      for (let q=gDate+1;q<=end;q++) record(q,0,growth);
      y=target;
      gDate=end;
    }
    if (end>uDate) {
      for (let q=uDate+1;q<=end;q++)
        record(q,1,u+(sep.unemployment[i]-u)*(q-uDate)/(end-uDate));
      uDate=end;
      u=sep.unemployment[i];
    }
  }
  const last=sep.years.at(-1)*4+3;
  if (last<=base) return null;
  return {last,rate(q,j,closing,target) {
    const value=q>last?(j===0?sep.longG:sep.longU):quarters.get(q)?.[j];
    if (!Number.isFinite(value) || !Number.isFinite(target) || !Number.isInteger(closing)) return value;
    // Blend the original SEP rate into an edited target. A cubic weight
    // keeps near-term revisions small and flattens at the closing quarter.
    const start=observedThrough[j];
    if (q<=start) return value;
    if (q>=closing) return target;
    const t=(q-start)/(closing-start);
    return value+(target-value)*t*t*(3-2*t);
  }};
}

// Use published BEA levels through the latest release and compound from
// there. The model's g* is annualized regardless of the user's GDP units.
export function chartPath(snapshot,from,baseU,path,fitResult,{history,gap,kind,beta,annualized}) {
  const real=snapshot.series.find(r=>r.id==="real_gdp");
  const first=snapshot.dates.indexOf(monthOf(from));
  const scale=/^millions/i.test(real?.level_unit)?1e6:/^billions/i.test(real?.level_unit)?1e3:null;
  if (first<0 || !scale || !(real.levels?.[first]>0)) return [];
  let y=real.levels[first]/scale;
  let yStar=y*Math.exp(-initialLogGap(gap,kind,beta)/100);
  const points=[];
  function add(u,uStar) {
    // The first point and all subsequent published quarters precede the forecast.
    points.push({q:from+points.length,actual:points.length<=history,y,yStar,u:u??null,uStar,
      output:100*(y/yStar-1),okunGap:100*beta*Math.log(y/yStar),
      negativeGap:Number.isFinite(u) && Number.isFinite(uStar)?uStar-u:null});
  }
  // A base quarter preceding the estimation sample has no fitted u*.
  add(baseU,history?null:fitResult.uStar);
  for (let i=0;i<path.length;i++) {
    const [growth,u]=path[i],[uStar,gStar]=fitResult.rates[i];
    y=i<history?real.levels[first+3*(i+1)]/scale:y*(1+growth/100)**(annualized ? .25 : 1);
    yStar*=(1+gStar/100)**.25;
    if (!(y>0 && yStar>0 && Number.isFinite(y) && Number.isFinite(yStar))) return [];
    add(u,uStar);
  }
  return points;
}

const quarter=q=>"Q"+(q%4+1)+" "+Math.floor(q/4);
const twoDecimals=x=>Number(x.toFixed(2)).toFixed(2);
const fmt=x=>twoDecimals(x)+"%";
const signed=x=>(Math.abs(x)<.005?"":x<0?"−":"+")+Math.abs(x).toFixed(2);
const adviceGapTolerance=.004;
const forecastDisplay=new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2,useGrouping:false});
const numeric='type="text" inputmode="decimal" autocomplete="off" spellcheck="false"';
const adjustmentLabel='<span class="ok-adjustment-label" aria-hidden="true" hidden></span>';
const adjustmentDetail='<span class="ok-adjustment-detail" aria-hidden="true" hidden></span>';

// Three aligned scales keep dollar levels and unemployment rates legible.
// Only the cursors and readouts move during inspection, never the fitted path.
function quarterCharts(root) {
  const host=root.querySelector("#ok-charts");
  const series=[
    ["y","Real GDP (Y)",v=>"$"+v.toFixed(3)+"T"],
    ["yStar","Potential GDP (Y*)",v=>"$"+v.toFixed(3)+"T"],
    ["u","Unemployment",fmt],
    ["uStar","Natural rate (u*)",fmt],
    ["okunGap","Okun-implied gap",v=>signed(v)+" pp"],
    ["negativeGap","u* − u",v=>signed(v)+" pp"]
  ];
  const plots=[["y","yStar"],["u","uStar"],["okunGap","negativeGap"]];
  const legend=keys=>keys.map(key=>{
    const label=series.find(s=>s[0]===key)[1];
    return '<span class="ok-key ok-'+key+'"><span data-legend="'+key+'">'+label+
      '</span><strong data-value="'+key+'"></strong></span>';
  }).join("");
  function band(keys) {
    return '<div class="ok-keys">'+legend(keys)+'</div><svg data-plot="'+keys[0]+
      '" aria-hidden="true" focusable="false"></svg>';
  }
  host.innerHTML=`
    <div class="ok-plot-head"><h4>Levels</h4>
      <div class="ok-nav">
        <button type="button" aria-label="Previous quarter">‹</button>
        <span tabindex="0" role="slider" aria-label="Quarter for both charts" id="ok-cursor"></span>
        <button type="button" aria-label="Next quarter">›</button>
      </div>
    </div>
    <figure id="ok-levels" aria-label="Real and potential GDP, unemployment and the natural rate">
      ${band(plots[0])}${band(plots[1])}
    </figure>
    <div class="ok-plot-head"><h4>Gaps (pp)</h4><span id="ok-gap-date"></span></div>
    <figure id="ok-gap-plot" aria-label="Okun-implied and observed or forecast unemployment gaps">${band(plots[2])}</figure>`;
  const cursor=host.querySelector("#ok-cursor"),gapDate=host.querySelector("#ok-gap-date");
  const [prev,next]=host.querySelectorAll("button");
  const nodes=Array.from(host.querySelectorAll("svg"));
  const labels=Array.from(host.querySelectorAll("[data-value]"));
  const impliedGapLabel=host.querySelector('[data-legend="okunGap"]');
  let points=[],closing,chosen,geometry=[],lastWidth=0;
  function inspect(q) {
    if (!points.length) return;
    chosen=Math.max(points[0].q,Math.min(q,points.at(-1).q));
    const i=chosen-points[0].q,p=points[i];
    const label=quarter(chosen);
    cursor.textContent=label;
    cursor.setAttribute("aria-valuenow",chosen);
    gapDate.textContent=(chosen===closing?"Target":p.actual?"Actual":"Forecast")+" · "+label;
    prev.disabled=!i;
    next.disabled=i===points.length-1;
    const descriptions=[];
    series.forEach(([key,name,format],k)=>{
      const value=Number.isFinite(p[key])?format(p[key]):"—";
      labels[k].textContent=value;
      descriptions.push((key==="okunGap"?impliedGapLabel.textContent:name)+" "+value);
    });
    cursor.setAttribute("aria-valuetext",gapDate.textContent+", "+descriptions.join(", "));
    geometry.forEach(({line,dots,x,y,keys})=>{
      line.setAttribute("transform","translate("+x(i)+" 0)");
      keys.forEach((key,k)=>{
        dots[k].style.display=Number.isFinite(p[key])?"":"none";
        if (Number.isFinite(p[key])) {
          dots[k].setAttribute("cx",x(i));
          dots[k].setAttribute("cy",y(p[key]));
        }
      });
    });
  }
  function draw() {
    const width=host.clientWidth;
    if (!points.length || width<120) return;
    lastWidth=width;
    const left=49,right=width-14,top=10,bottom=width<370?108:126;
    const n=points.length-1;
    const x=i=>left+(right-left)*i/n;
    const at=q=>x(q-points[0].q);
    const lastActual=points.findLastIndex(p=>p.actual);
    const stride=Math.max(1,Math.floor((right-left)/69));
    geometry=nodes.map((svg,j)=>{
      const keys=plots[j],isGap=j===2;
      const all=points.flatMap(p=>keys.map(k=>p[k])).filter(Number.isFinite);
      if (isGap) all.push(0);
      const min=Math.min(...all),max=Math.max(...all);
      // Round the grid step to readable increments even for flat paths.
      const raw=Math.max(.01,(max-min)/3);
      const unit=10**Math.floor(Math.log10(raw));
      const step=unit*[1,2,2.5,5,10].find(m=>m*unit>=raw);
      const lo=Math.floor(min/step+1e-8),hi=Math.ceil(max/step-1e-8);
      const low=lo===hi?lo-1:lo,high=lo===hi?hi+1:hi;
      const y=v=>bottom-(bottom-top)*(v/step-low)/(high-low);
      const height=bottom+(j===0?12:31);
      svg.setAttribute("viewBox","0 0 "+width+" "+height);
      let html="";
      if (lastActual>0) html+='<rect class="ok-actual" x="'+left+'" y="'+top+
        '" width="'+(x(lastActual)-left)+'" height="'+(bottom-top)+'"/>';
      for (let tick=0;tick<=high-low && tick<=6;tick++) {
        const k=low+tick,h=y(k*step),value=Number((k*step).toFixed(3));
        const label=j===0?"$"+value+"T":j===1?value+"%":String(value).replace("-","−");
        html+='<path class="'+(isGap && k===0?"ok-zero":"ok-gridline")+'" d="M'+left+' '+h+'H'+right+'"/>'+
          '<text text-anchor="end" x="'+(left-7)+'" y="'+(h+4)+'">'+label+'</text>';
      }
      if (j!==0) {
        const intervals=Math.min(n,stride);
        for (let k=0;k<=intervals;k++) {
          const i=Math.round(k*n/intervals),q=points[i].q;
          const label="Q"+(q%4+1)+" ’"+String(Math.floor(q/4)).slice(-2);
          html+='<text x="'+(k===intervals?width-1:x(i))+'" y="'+(bottom+22)+
            '" text-anchor="'+(k===intervals?"end":"middle")+'">'+label+'</text>';
        }
      }
      html+='<path class="ok-close-line" d="M'+at(closing)+' '+top+'V'+bottom+'"/>';
      for (const key of keys) {
        let d="",start=true;
        points.forEach((p,i)=>{
          if (!Number.isFinite(p[key])) {start=true;return;}
          d+=(start?"M":"L")+x(i).toFixed(2)+" "+y(p[key]).toFixed(2);
          start=false;
        });
        html+='<path class="ok-curve ok-'+key+'" data-series="'+key+'" d="'+d+'"/>';
      }
      svg.innerHTML=html+'<path class="ok-guide" d="M0 '+(top-3)+'V'+(bottom+3)+'"/>'+
        keys.map(key=>'<circle r="3.5" class="ok-'+key+'"/>').join("");
      return {keys,x,y,line:svg.querySelector(".ok-guide"),dots:svg.querySelectorAll("circle")};
    });
    inspect(chosen);
  }
  nodes.forEach(svg=>{
    function move(e) {
      if (!geometry.length) return;
      const {x}=geometry[0],n=points.length-1;
      const bounds=svg.getBoundingClientRect();
      const px=(e.clientX-bounds.left)*lastWidth/bounds.width;
      inspect(points[0].q+Math.round(n*(px-x(0))/(x(n)-x(0))));
    }
    svg.onpointerdown=move;
    svg.onpointermove=move;
  });
  prev.onclick=()=>inspect(chosen-1);
  next.onclick=()=>inspect(chosen+1);
  cursor.onkeydown=e=>{
    const quarterForKey={ArrowRight:chosen+1,ArrowLeft:chosen-1,ArrowUp:chosen+1,ArrowDown:chosen-1,
      Home:points[0].q,End:points.at(-1).q};
    if (Object.hasOwn(quarterForKey,e.key)) {
      e.preventDefault();
      inspect(quarterForKey[e.key]);
    }
  };
  // Each plot's height depends on its width. Finish the current layout pass
  // before updating the SVGs, including when the annual editor is dismissed.
  let resizeFrame;
  const observer=new ResizeObserver(()=>{
    if (host.clientWidth===lastWidth || !host.clientWidth || resizeFrame) return;
    resizeFrame=requestAnimationFrame(()=>{
      resizeFrame=undefined;
      if (host.clientWidth!==lastWidth) draw();
    });
  });
  observer.observe(host);
  return {
    inspect,
    update(data,target,beta) {
      if (target!==closing || !points.length) chosen=target;
      points=data;
      closing=target;
      host.hidden=!points.length;
      if (!points.length) {geometry=[];return;}
      impliedGapLabel.textContent=beta+" × log output gap";
      cursor.setAttribute("aria-valuemin",points[0].q);
      cursor.setAttribute("aria-valuemax",points.at(-1).q);
      draw();
    },
    destroy(){observer.disconnect();cancelAnimationFrame(resizeFrame);}
  };
}

// These styles are scoped to the calibrator. Keep one stylesheet across visits.
export function prepareLayout() {
  const existing=document.getElementById("okun-layout");
  if (existing) return existing.ready;
  const layout=document.createElement("link");
  layout.id="okun-layout";
  layout.rel="stylesheet";
  layout.href=new URL("./okun-entry.css?v=4",import.meta.url).href;
  layout.ready=new Promise((resolve,reject)=>{
    layout.onload=()=>resolve();
    layout.onerror=()=>{
      layout.remove();
      reject(new Error("Unable to load the Okun layout."));
    };
  });
  document.head.append(layout);
  return layout.ready;
}
// A manually extended path can outlast the gap-closing horizon even if
// every added cell still uses the unedited SEP projection.
export function forecastEnd(base,end,horizon,drafts,addedThrough) {
  const length=Number.isInteger(horizon) && horizon>=2 && horizon<=400?horizon:12;
  const extra=Number.isInteger(addedThrough) && addedThrough<=base+400?addedThrough:base;
  return Math.max(end,base+length,...drafts.keys(),extra);
}

// Drafts, undo history and annual inputs belong to a specific base quarter.
export function mount(container,snapshot,request,onClose,preferences) {
  let view=mountScenario(container,snapshot,onClose,preferences);
  return {
    ids:["real_gdp","unrate","output_gap"],
    snapshot:()=>view.snapshot(),
    close:()=>view.close(),
    refresh(next) {
      if (!view.canRefresh(next)) return;
      const saved=view.snapshot();
      view.close();
      view=mountScenario(container,next,onClose,{...preferences,saved});
      preferences?.onChange?.();
    }
  };
}

function mountScenario(container,snapshot,onClose,preferences) {
  prepareLayout();
  const root=document.createElement("section");
  root.id="okun-calibrator";
  root.setAttribute("aria-labelledby","ok-title");
  root.innerHTML=`
    <header>
      <h3 id="ok-title">Okun’s law calibrator</h3>
      <button type="button" id="ok-close">Back to chart</button>
    </header>
    <p id="ok-release" role="status" hidden></p>
    <div class="ok-workspace">
    <div class="ok-layout">
      <div class="ok-setup">
        <div class="ok-assumptions">
          <label>Base quarter<select id="ok-start"></select></label>
          <label>Closing quarter<select id="ok-horizon"></select></label>
          <div class="ok-anchor">
            <label id="ok-gap-choice">
              <select id="ok-kind" aria-label="Gap type" aria-describedby="ok-gap-period">
                <option value="output">Output gap (%)</option>
                <option value="unemployment">Unemployment gap (pp)</option>
              </select>
              <span id="ok-gap-period"></span>
            </label>
            <input ${numeric} id="ok-gap" aria-label="Output gap, percent" aria-describedby="ok-gap-period" required>
          </div>
          <button type="button" id="ok-reset-gap" hidden></button>
          <label>Long-run u* (%)<input ${numeric} id="ok-long-u" required></label>
          <label>Long-run g* (%)<input ${numeric} id="ok-long-g" required></label>
          <label class="ok-beta">Okun coefficient<input ${numeric} id="ok-coefficient" value="0.5" required></label>
        </div>
        <p id="ok-status" role="status"></p>
        <div id="ok-diagnostics" hidden>
          <div id="ok-check" role="status" hidden>
            <div id="ok-check-title"><strong id="ok-close-period"></strong><span id="ok-close-state"></span></div>
            <dl id="ok-gaps">
              <div><dt>Output gap</dt><dd id="ok-output-value"></dd></div>
              <div><dt>Unemployment gap</dt><dd id="ok-unemployment-value"></dd></div>
            </dl>
            <div id="ok-warning"></div>
          </div>
          <details id="ok-gdp-trend" hidden>
            <summary>GDP growth implied by unemployment</summary>
            <p id="ok-gdp-summary"></p>
            <p>Difference is Okun-implied growth minus your forecast, in percentage points. Each quarter holds prior GDP, u* and g* fixed.</p>
            <table aria-label="Real GDP growth and one-quarter adjustments"><thead><tr><th>Quarter</th><th>Your forecast</th><th>Okun-implied</th><th>Difference</th></tr></thead><tbody id="ok-gdp-rows"></tbody></table>
          </details>
          <details id="ok-trend" hidden>
            <summary>Unemployment implied by GDP growth</summary>
            <p id="ok-fit-summary"></p>
            <p>Difference is the Okun-implied rate minus your forecast, in percentage points. GDP growth, u* and g* are held fixed.</p>
            <table aria-label="Unemployment and the adjustment needed to match Okun’s law">
              <thead><tr><th>Quarter</th><th>Your forecast</th><th>Okun-implied</th><th title="Difference is the Okun-implied rate minus your forecast, in percentage points. GDP growth, u* and g* are held fixed.">Difference</th></tr></thead>
              <tbody id="ok-trend-rows"></tbody>
            </table>
            <p id="ok-results" aria-live="polite" aria-atomic="true">
              <span id="ok-asof"></span>
              <span>u* <span id="ok-ustar">—</span></span>
              <span>g* (annual) <span id="ok-growth">—</span></span>
            </p>
          </details>
        </div>
      </div>
      <div class="ok-path">
        <div class="ok-path-head"><h4 id="ok-path-title">Forecast path</h4>
          <select id="ok-unit" aria-label="Real GDP growth units">
            <option value="annualized">GDP · Q/Q annualized</option>
            <option value="quarterly">GDP · Q/Q</option>
          </select>
        </div>
        <div class="ok-path-actions">
          <button type="button" id="ok-fit" title="Split the adjustment between u* and the output gap implied by g*">Fit by adjusting u* and g*</button>
          <button type="button" id="ok-undo" title="Undo the last fit or rate edit" hidden>Undo</button>
          <button type="button" id="ok-restore" hidden>Clear rate edits</button>
          <button type="button" id="ok-load-sep" hidden>Reset to SEP</button>
          <span id="ok-hint"></span>
        </div>
        <details id="ok-terms">
          <summary>What do the columns mean?</summary>
          <p><strong>u*</strong> is the unemployment rate at potential GDP. <strong>g*</strong> is annualized growth in potential GDP.</p>
          <p>Compare the scaled output gap (coefficient × y-gap) with the unemployment gap (u* minus unemployment). Both are in percentage points.</p>
          <p>“Too high” and “Too low” show how each value compares with the model fit for that quarter.</p>
        </details>
        <p id="ok-scroll-hint" hidden>Scroll right to see gaps.</p>
        <div id="ok-table-scroll" role="region" aria-label="Forecast table" tabindex="0">
        <table aria-label="Quarterly GDP growth, unemployment, fitted rates, and gaps">
          <colgroup><col class="ok-quarter-col"><col class="ok-input-col" span="2"><col class="ok-rate-col" span="2"><col class="ok-gap-col" span="2"></colgroup>
          <thead><tr><th scope="col">Quarter</th><th scope="col" title="GDP growth relative to the rate implied by Okun’s law">Real GDP<br>growth</th>
            <th scope="col" title="Unemployment relative to the rate implied by Okun’s law">Unemp.<br>rate</th>
            <th scope="col" class="ok-rate-head" title="Fitted natural rate of unemployment">u*</th>
            <th scope="col" class="ok-rate-head" title="Fitted annualized potential GDP growth">g*<br>annual</th>
            <th scope="col" id="ok-y-gap-head" class="ok-gap-cell" title="Okun coefficient times the log output gap, in percentage points"
              aria-label="y-gap, scaled by the Okun coefficient, percentage points"><span id="ok-y-gap-factor">0.5 ×</span><br>y-gap</th>
            <th scope="col" class="ok-gap-cell" title="Natural unemployment rate minus unemployment, in percentage points"
              aria-label="u-gap, u* minus unemployment, percentage points">u-gap<br>pp</th></tr></thead>
          <tbody id="ok-rows"></tbody>
        </table>
        </div>
        <div class="ok-tools">
          <button type="button" id="ok-add">+ Add quarter</button>
          <button type="button" id="ok-copy">Copy table</button>
          <button type="button" id="ok-clear">Clear forecasts</button>
        </div>
        <p id="ok-copy-status" role="status" hidden></p>
        <p class="ok-paste-hint">Paste Quarter, GDP growth and Unemployment into a forecast cell.</p>
        <p id="ok-missing" hidden></p>
      </div>
      <details id="ok-help">
        <summary>How it works</summary>
        <p>Your starting gap and GDP forecast determine how much potential GDP must grow to close the gap. <strong>g*</strong> sets the pace each quarter.</p>
        <p><strong>u*</strong> is unemployment at potential GDP.</p>
        <p>We fit both paths to your unemployment forecast, allowing some error to keep u* smoother than g*. Both reach your long-run values in <span id="ok-end"></span>.</p>
        <span id="ok-source" hidden><a target="_blank" rel="noopener noreferrer"></a> · </span><a href="https://www.imf.org/external/pubs/ft/wp/2014/wp1424.pdf#page=6" target="_blank" rel="noopener noreferrer">Okun’s law</a>
      </details>
    </div>
    <section id="ok-charts" aria-label="Quarterly paths" hidden></section>
    </div>`;
  const charts=quarterCharts(root);
  const get=id=>root.querySelector("#ok-"+id);
  const start=get("start"),gap=get("gap"),kind=get("kind"),coefficient=get("coefficient"),rows=get("rows");
  const {first,last,base}=baseQuarters(snapshot);
  const published=publishedQuarters(snapshot);
  const sep=JSON.parse(document.getElementById("okun-sep")?.textContent||"null");
  const baseline=sepBaseline(snapshot,published,base,sep);
  let useSep=!!baseline,sepLabel="",changed=false;
  if (baseline) {
    const vintage=new Date(sep.date+"T00:00:00Z");
    sepLabel=vintage.toLocaleString("en-US",{month:"short",year:"numeric",timeZone:"UTC"})+" SEP";
    const link=get("source").querySelector("a");
    link.href="https://www.federalreserve.gov/monetarypolicy/fomcprojtabl"+sep.date.replaceAll("-","")+".htm";
    link.textContent=sepLabel;
    get("source").hidden=false;
    get("long-u").value=String(sep.longU);
    get("long-g").value=String(sep.longG);
  }
  get("asof").textContent=quarter(base);
  const drafts=new Map(),overrides=new Map();
  let addedThrough=null;
  const rateHistory=[];
  let typingRate=null,balanced=false;
  const editKey=(q,k)=>2*q+k;
  const periodOf=row=>Number(row.dataset.period);
  const annualized=()=>get("unit").value==="annualized";
  function setOverride(key,value,previous) {
    if (overrides.get(key)===value) return;
    if (!previous.has(key)) previous.set(key,overrides.get(key));
    if (value===undefined) overrides.delete(key);
    else overrides.set(key,value);
  }
  function saveRateEdit(previous,wasBalanced=balanced) {
    for (const [key,value] of previous) {
      if (overrides.get(key)===value) previous.delete(key);
    }
    if (previous.size || wasBalanced!==balanced) rateHistory.push({previous,wasBalanced});
  }
  function finishTypingRate() {
    if (!typingRate) return;
    saveRateEdit(typingRate);
    typingRate=null;
  }
  function resetRateEdits() {
    typingRate=null;
    balanced=false;
    rateHistory.length=0;
    overrides.clear();
  }
  function actual(q,column) {
    const value=published.get(q)?.[column];
    if (column===0 && Number.isFinite(value) && !annualized())
      return 100*Math.expm1(Math.log1p(value/100)/4);
    return value;
  }
  for (let q=first;q<=last;q++) start.add(new Option(quarter(q),String(q)));
  start.value=String(base);
  const horizonSelect=get("horizon");
  for (let t=2;t<=400;t++) horizonSelect.add(new Option(quarter(base+t),String(t)));
  horizonSelect.value="12";

  let defaultGap=null,gapEdit=null;
  function selectGap() {
    const q=Number(start.value);
    get("gap-period").textContent="Base quarter · "+quarter(q);
    defaultGap=startingGap(snapshot,q);
    gapEdit=null;
  }
  function displayGap(beta) {
    gap.setAttribute("aria-label",kind.value==="output"?"Output gap, percent":
      "Unemployment gap, percentage points");
    // Keep the published value or last edit in its original units. Switching
    // the selector changes only the display, never the input to the model.
    const from=gapEdit?.kind??"output";
    const value=gapEdit?number(gapEdit.text,from==="output"):defaultGap;
    const convert=kind.value!==from;
    const shown=convert?convertGap(value,from,beta):value;
    const text=!convert && gapEdit?gapEdit.text:
      Number.isFinite(shown)?twoDecimals(shown):"";
    if (gap.value!==text) gap.value=text;
    gap.title=convert && text?"Implied by the "+from+" gap and Okun coefficient":
      !gapEdit && defaultGap!==null && !convert?"BEA real GDP and CBO potential GDP · "+quarter(Number(start.value)):"";
    const reset=get("reset-gap");
    reset.hidden=defaultGap===null || !gapEdit;
    if (!reset.hidden) {
      const output=kind.value==="output";
      const restored=output?defaultGap:convertGap(defaultGap,"output",beta);
      reset.textContent="Restore BEA/CBO gap"+(restored===null?"":" ("+twoDecimals(restored)+(output?"%":" pp")+")");
    }
    return {gap:value,kind:from};
  }
  get("reset-gap").onclick=()=>{selectGap();update();};
  const fields=row=>row.querySelectorAll("input:not(.ok-rate)");
  // Only a change to the corresponding long-run input adjusts a column.
  // Always start from the original rates, never the rounded display values.
  const targets=[undefined,undefined];
  function clearForecastSource(input) {
    delete input.growthDraft;
    delete input.dataset.sep;
    input.removeAttribute("title");
  }
  function fillProjection(input,q,j) {
    const target=targets[j];
    const projected=baseline.rate(q,j,base+Number(horizonSelect.value),target);
    if (!Number.isFinite(projected)) return;
    const v=j===0 && !annualized()?100*Math.expm1(Math.log1p(projected/100)/4):projected;
    input.dataset.sep=String(v);
    input.value=forecastDisplay.format(v);
    input.title=target!==undefined?"Adjusted SEP · converges to long-run "+(j===0?"g*":"u*"):
      q>baseline.last?"SEP longer run":j===1 && q%4===3?"SEP Q4 median":"Interpolated from SEP medians";
  }
  function addRow() {
    const row=rows.insertRow();
    const q=Number(start.value)+row.sectionRowIndex+1;
    row.dataset.period=String(q);
    const forecasts=["ok-gdp","ok-unemployment"].map(name=>'<td class="ok-forecast-cell '+name+
      '"><div class="ok-forecast-input"><input '+numeric+'>'+adjustmentLabel+'</div>'+adjustmentDetail+'</td>').join("");
    row.innerHTML='<th scope="row"></th>'+forecasts+
      '<td class="ok-estimate">—</td><td class="ok-estimate">—</td>'+
      '<td class="ok-gap-cell ok-y-gap">—</td><td class="ok-gap-cell ok-u-gap">—</td>';
    row.cells[0].textContent=quarter(q);
    fields(row).forEach((input,j)=>{
      const value=actual(q,j);
      const name=quarter(q)+(j===0?" real GDP growth":" unemployment rate");
      input.readOnly=value!==undefined;
      if (input.readOnly) {
        input.tabIndex=-1;
        input.value=value===null?"—":value.toFixed(2);
        input.title=value===null?"Quarterly unemployment unavailable":j===0?"BEA real GDP growth":"BLS quarterly average";
      } else {
        const draft=drafts.get(q)?.[j];
        if (useSep && draft===undefined) fillProjection(input,q,j);
        else if (draft?.original!==undefined) {
          input.growthDraft=draft;
          input.value=draft.display;
          input.title=draft.exact+"%";
        } else input.value=draft??"";
      }
      input.setAttribute("aria-label",name+", percent"+(input.readOnly?", "+input.title:""));
    });
    if (q>base) for (let k=0;k<2;k++) {
      const cell=row.cells[3+k];
      cell.innerHTML='<div class="ok-rate-editor"><input class="ok-rate" '+numeric+
        ' placeholder="—" disabled><button type="button" class="ok-lock" hidden></button>'+
        adjustmentLabel+'</div>'+adjustmentDetail;
      const input=cell.querySelector("input"),lock=cell.querySelector("button");
      const name=quarter(q)+(k===0?" u*":" g*");
      input.setAttribute("aria-label",name+(k===1?", annualized":"")+", percent");
      input.title="Edit to hold this rate fixed.";
      lock.setAttribute("aria-label","Release "+name);
      lock.title="Release "+name;
      lock.onclick=()=>{
        if (document.activeElement.matches(".ok-rate")) document.activeElement.blur();
        finishTypingRate();
        const previous=new Map();
        setOverride(editKey(q,k),undefined,previous);
        saveRateEdit(previous);
        update();
        if (!input.disabled) input.focus({preventScroll:true});
        else get("undo").focus({preventScroll:true});
      };
    }
    return row;
  }
  function formatEdit(text) {
    const value=number(text);
    if (!Number.isFinite(value)) return text;
    return Number(value.toFixed(2))===value?fmt(value):value+"%";
  }
  let exportTable="";
  function markAdjustment(field,value,delta) {
    const cell=field.closest("td");
    const label=cell.querySelector(".ok-adjustment-label");
    const detail=cell.querySelector(".ok-adjustment-detail");
    const actionable=!field.readOnly && !field.disabled && Number.isFinite(delta) && Math.abs(delta)>=.005;
    label.hidden=detail.hidden=!actionable;
    if (!actionable) {
      delete cell.dataset.adjustment;
      field.removeAttribute("aria-description");
      return false;
    }
    cell.dataset.adjustment=delta>0?"raise":"lower";
    cell.dataset.implied=(value+delta).toFixed(2);
    cell.dataset.diff=Math.abs(delta).toFixed(2);
    label.textContent=delta>0?"Too low":"Too high";
    const explanation=label.textContent+" by "+Math.abs(delta).toFixed(2)+" pp. Implied value "+fmt(value+delta)+".";
    detail.textContent=explanation;
    field.setAttribute("aria-description",explanation);
    return true;
  }
  function showAdvice(values,result,history,beta) {
    const from=Number(start.value);
    const isAnnualized=annualized();
    const gdpTable=get('gdp-trend')
    gdpTable.hidden=!result
    const errors=[]
    get('gdp-rows').innerHTML=values.map(([g,u],i)=>{
      if(!result||i<history||!Number.isFinite(g))return ''
      const f=result.fitted[i]
      const change=Number.isFinite(u)&&Number.isFinite(f)?gdpGrowthAdjustment(g,f-u,beta,isAnnualized):null
      if(change!==null)errors.push(change)
      return '<tr><th scope="row">'+quarter(from+i+1)+'</th><td>'+fmt(g)+'</td><td>'+(change===null?'—':fmt(g+change))+'</td><td>'+(change===null?'—':Math.abs(change)<.005?'0.00':signed(change))+'</td></tr>'
    }).join('')
    get('gdp-summary').textContent=(isAnnualized?'Q/Q annualized':'Q/Q')+(errors.length?' · RMSE '+Math.sqrt(errors.reduce((a,d)=>a+d*d,0)/errors.length).toFixed(2)+' pp':' · No paired forecasts')
    get("trend-rows").innerHTML=Array.from(rows.rows,(row,i)=>{
      const q=from+i+1;
      const [growth,input]=values[i]??[];
      const fitted=result?result.fitted[i]:undefined;
      // Apply the tolerance to the mismatch in percentage points before
      // converting it into any rate adjustment, including annualized GDP.
      const residual=fitted-input;
      const delta=i>=history && Number.isFinite(input) &&
        fitted>=0 && fitted<=100 && Math.abs(residual)>adviceGapTolerance+1e-12?residual:null;
      const [gdp,unemployment]=fields(row);
      const growthDelta=delta!==null && Number.isFinite(growth)?
        gdpGrowthAdjustment(growth,delta,beta,isAnnualized):null;
      markAdjustment(gdp,growth,growthDelta);
      const actionable=markAdjustment(unemployment,input,delta);
      const naturalRate=row.cells[3].querySelector(".ok-rate");
      if (naturalRate) {
        const [uStar,gStar]=result?.rates?.[i]??[];
        // At fixed GDP and unemployment, either lower u* or lower g*
        // (and thus potential GDP) when fitted unemployment is too high.
        const impliedUStar=uStar-delta;
        markAdjustment(naturalRate,uStar,delta!==null && impliedUStar>=0 && impliedUStar<=100?-delta:null);
        const potentialGrowth=row.cells[4].querySelector(".ok-rate");
        const gStarDelta=delta!==null && Number.isFinite(gStar)?gdpGrowthAdjustment(gStar,-delta,beta,true):null;
        markAdjustment(potentialGrowth,gStar,gStarDelta);
      }
      if (!Number.isFinite(fitted)) return "";
      return "<tr><th scope='row'>"+quarter(q)+"</th><td>"+(input===null?"—":fmt(input))+
        "</td><td>"+fmt(fitted)+"</td><td>"+(actionable?signed(delta):"—")+"</td></tr>";
    }).join("");
  }
  function prepareExport(values,result,points) {
    get("copy").disabled=!result;
    get("copy").textContent="Copy table";
    get("copy-status").hidden=true;
    if (!result) {
      exportTable="";
      return;
    }
    const units=annualized()?"q/q annualized":"q/q";
    const headings=["Quarter","Real GDP growth ("+units+", %)","Unemployment rate (%)",
      "u* (%)","g* (annualized, %)","Fitted unemployment (%)",
      "y-gap (Okun coefficient × log output gap, pp)","u-gap (u* − u, pp)"];
    const from=Number(start.value);
    const cell=(value,column)=>Number.isFinite(value)?String(column===0?value:Number(value.toFixed(8))):"";
    const data=values.map((rates,i)=>[quarter(from+i+1),
      ...[...rates,...result.rates[i],result.fitted[i],points[i+1]?.okunGap,points[i+1]?.negativeGap].map(cell)]);
    exportTable=[headings,...data].map(row=>row.join("\t")).join("\r\n");
  }
  function update(pasteError="",applyBalance=false) {
    const path=Array.from(rows.rows,row=>Array.from(fields(row),(input,j)=>
      input.readOnly?actual(periodOf(row),j):input.dataset.sep!==undefined?Number(input.dataset.sep):
      input.growthDraft?.exact??input.value.trim()));
    while (path.length && path.at(-1).every(x=>x==="")) path.pop();
    const beta=number(coefficient.value,false);
    const factor=Number.isFinite(beta) && beta>0?String(beta):"";
    get("y-gap-factor").textContent=(factor && factor.length<=5?factor:"β")+" ×";
    get("y-gap-head").setAttribute("aria-label",(factor || "Okun coefficient")+" times the log output gap, percentage points");
    const anchor=displayGap(beta);
    const longU=number(get("long-u").value), longG=number(get("long-g").value);
    const horizon=Number(horizonSelect.value);
    const timing=Number.isInteger(horizon) && horizon>=2 && horizon<=400;
    // Retain the calibrated curve. The closing quarter is the only
    // timing choice and is always measured from the latest GDP quarter.
    const half=horizon>8?8:Math.round(2*horizon/3);
    get("end").textContent=timing?quarter(base+horizon):"the closing quarter";
    const history=base-Number(start.value),closing=base+horizon;
    const values=path.map(row=>row.map((v,j)=>j===1 && v===""?null:typeof v==="string"?number(v):v));
    const invalid=values.findIndex(([g,u])=>!Number.isFinite(g) || g<=-100 ||
      u!==null && (!Number.isFinite(u) || u<0 || u>100));
    const edits=[];
    let editError="";
    for (const [key,text] of overrides) {
      const q=Math.floor(key/2),k=key%2;
      if (q>=closing) continue;
      const value=number(text);
      if (!Number.isFinite(value) || (k===0?value<0 || value>100:value<=-100)) {
        editError=quarter(q)+(k===0?" · Enter u* from 0% to 100%.":" · Enter annual g* above −100%.");
        break;
      }
      edits.push([q-base,k,value]);
    }
    const params={...anchor,beta,annualized:annualized(),
      longU,longG,half,horizon,history,edits,targetClosure:true};
    const initial=timing && !editError && fit(values,params);
    const exact=(applyBalance || balanced) && initial && balanceFit(values,params,initial);
    if (applyBalance && exact) {
      const wasBalanced=balanced;
      balanced=true;
      saveRateEdit(new Map(),wasBalanced);
    }
    const result=exact || initial;
    const balanceBlocked=(applyBalance || balanced) && initial && !exact;
    get("fit").disabled=!initial || Boolean(exact);
    get("restore").hidden=!overrides.size;
    get("undo").hidden=!rateHistory.length && !typingRate?.size;
    const adjusted=targets.some(v=>v!==undefined);
    get("load-sep").hidden=!baseline || (useSep && !addedThrough && !balanced && !changed && !overrides.size && longG===sep.longG && longU===sep.longU);
    get("add").disabled=Number(start.value)+rows.rows.length>=base+400;
    get("hint").textContent=exact?"Balanced fit":useSep?(adjusted?"Adjusted SEP":changed?"Edited forecast":sepLabel+
      (Number(start.value)+path.length>baseline.last?" · incl. longer run":" · interpolated")):
      overrides.size?"Edited rates stay fixed.":
      result?"Edit u* or g* to refit the remaining quarters.":
      history?"Published rates are fixed. Enter forecasts (%) below.":
      "Enter forecasts in percent.";
    get("ustar").textContent=result?fmt(result.uStar):"—";
    get("growth").textContent=result?fmt(result.potentialGrowth):"—";
    const points=result?chartPath(snapshot,Number(start.value),actual(Number(start.value),1),values,result,params):[];
    // Keep the input columns still while a forecast is being corrected.
    const workspace=root.querySelector(".ok-workspace");
    if (points.length || path.length<=history) workspace.classList.toggle("ok-has-plots",!!points.length);
    charts.update(points,closing,beta);
    get("trend").hidden=!result;
    get("diagnostics").hidden=get("check").hidden=!result;
    if (result) {
      const {output,unemployment}=result.closing;
      const openOutput=Math.abs(output)>=.005;
      const openUR=unemployment!==null && Math.abs(unemployment)>=.005;
      const warnings=[];
      if ((edits.length || exact) && Math.abs(result.worst)>=.005 &&
          (!exact || result.worstIndex!==history+horizon-1)) {
        warnings.push("Largest Okun error is "+Math.abs(result.worst).toFixed(2)+" pp in "+
          quarter(Number(start.value)+result.worstIndex+1)+".");
      }
      if ((edits.length || exact) && result.missing) warnings.push("Blank unemployment forecasts can’t be checked.");
      if (edits.length<overrides.size) warnings.push("Edits from the closing quarter onward are inactive.");
      const warning=unemployment===null || openOutput || openUR || warnings.length>0;
      get("warning").textContent=warnings.join(" ");
      get("check").classList.toggle("ok-warning",warning);
      const label=unemployment===null?"Missing unemployment forecast":
        openOutput && openUR?"Both gaps remain open":openOutput?"Output gap remains open":
        openUR?"Unemployment gap remains open":"Both gaps close";
      get("close-period").textContent=quarter(closing);
      get("close-state").textContent=label;
      get("output-value").textContent=signed(output)+"%";
      get("unemployment-value").textContent=unemployment===null?"—":signed(unemployment)+" pp";
    }
    prepareExport(values,result,points);
    Array.from(rows.rows).forEach((row,i)=>{
      const rates=result && result.rates[i];
      const q=periodOf(row);
      const point=points[i+1];
      row.cells[5].textContent=Number.isFinite(point?.okunGap)?signed(point.okunGap):"—";
      row.cells[6].textContent=Number.isFinite(point?.negativeGap)?signed(point.negativeGap):"—";
      for (let k=0;k<2;k++) {
        const cell=row.cells[k+3],input=cell.querySelector("input");
        const display=rates?fmt(rates[k]):"—";
        if (!input) {cell.textContent=display;continue;}
        const short=timing && q<closing;
        const locked=overrides.has(editKey(q,k));
        const own=short?overrides.get(editKey(q,k)):undefined;
        input.disabled=!short || (!rates && own===undefined && document.activeElement!==input);
        input.classList.toggle("ok-fixed",own!==undefined);
        cell.querySelector(".ok-lock").hidden=!locked;
        input.dataset.display=own===undefined?(rates?display:""):formatEdit(own);
        if (document.activeElement!==input) input.value=input.dataset.display;
      }
    });
    showAdvice(values,result,history,beta);
    let message="";
    if (pasteError) message=pasteError;
    else if (!Number.isFinite(beta) || beta<=0) message="The Okun coefficient must be positive.";
    else if (!gap.value.trim()) message=(kind.value==="output"?"Enter the output gap for ":"Enter u − u* in pp for ")+quarter(Number(start.value))+".";
    else if (anchor.kind==="output" && (!Number.isFinite(anchor.gap) || anchor.gap<=-100)) message="Enter a starting gap above −100%.";
    else if (anchor.kind==="unemployment" && (!Number.isFinite(anchor.gap) || Math.abs(anchor.gap)>100)) message="Enter u − u* in percentage points.";
    else if (!get("long-u").value.trim() || !get("long-g").value.trim()) message="Enter long-run u* and g*.";
    else if (!Number.isFinite(longU) || longU<0 || longU>100) message="Enter a long-run u* from 0% to 100%.";
    else if (!Number.isFinite(longG) || longG<=-100) message="Enter annual long-run g* above −100%.";
    else if (!timing) message="Choose a closing quarter.";
    else if (invalid>=0) {
      const [g]=values[invalid], when=rows.rows[invalid].cells[0].textContent;
      message=path[invalid][0]===""?"Enter GDP growth for "+when+".":
        !Number.isFinite(g) || g<=-100?"GDP growth must exceed −100% in "+when+".":
        "Enter unemployment from 0% to 100% in "+when+".";
    } else if (path.length<history+horizon) message="Enter GDP growth through "+quarter(closing)+".";
    else if (!values.slice(history).some(([,u])=>Number.isFinite(u))) message="Enter an unemployment forecast.";
    else if (values.filter(([,u])=>u!==null).length<2) message="Include at least two quarters with both rates.";
    else if (editError) message=editError;
    else if (balanceBlocked) message="The locks or closing targets prevent an exact fit.";
    else if (!result) message=edits.length?"Unable to fit these edits. Check the rates or restore the baseline.":"Check the coefficient and forecast rates.";
    else if (!points.length) message="Real GDP levels are unavailable for this period.";
    else if (result.uStar<0 || result.uStar>100 || result.rates.some(([u])=>u<0 || u>100))
      message="These assumptions imply a u* outside 0–100%.";
    get("fit-summary").textContent=!result?"":result.n===2 && result.rmse<1e-6?"Two quarters give an exact fit.":
      "Through "+quarter(Number(start.value)+path.length)+" · RMSE "+result.rmse.toFixed(2)+" pp";
    get("status").textContent=message;
  }
  function saveDrafts() {
    for (const row of rows.rows) {
      const values=Array.from(fields(row),input=>
        input.readOnly || input.dataset.sep!==undefined?undefined:input.growthDraft??input.value);
      if (values.some(v=>v!==undefined && (useSep || v!==""))) drafts.set(periodOf(row),values);
      else drafts.delete(periodOf(row));
    }
  }
  function renderRows() {
    finishTypingRate();
    rows.replaceChildren();
    const from=Number(start.value);
    const end=Math.max(from,...published.keys());
    const horizon=number(get("horizon").value,false);
    const lastRow=forecastEnd(base,end,horizon,drafts,addedThrough);
    const missing=[];
    for (let q=from+1;q<=lastRow;q++) {
      if (actual(q,1)===null) missing.push(quarter(q));
      addRow();
    }
    get("path-title").textContent=end>from?"Actuals and forecast":"Forecast path";
    get("missing").hidden=!missing.length;
    get("missing").textContent=missing.join(", ")+" unemployment unavailable. Only GDP growth is used for that quarter.";
    update();
  }
  start.onchange=()=>{
    saveDrafts();
    selectGap();
    renderRows();
  };
  kind.onchange=()=>{
    update();
    gap.focus();
  };
  root.addEventListener("input",e=>{
    if(!e.target.closest(".ok-workspace,#advanced"))return;
    if (e.target===gap) gapEdit={kind:kind.value,text:gap.value};
    if (useSep && e.target.matches("#ok-long-u,#ok-long-g")) {
      const j=e.target===get("long-g")?0:1;
      const value=number(e.target.value);
      if (Number.isFinite(value) && (j===0?value>-100:value>=0 && value<=100)) {
        targets[j]=value===(j===0?sep.longG:sep.longU)?undefined:value;
        for (const row of rows.rows) {
          const input=fields(row)[j];
          if (input.dataset.sep!==undefined) fillProjection(input,periodOf(row),j);
        }
      }
    }
    if (e.target.matches("#ok-rows input:not(.ok-rate)")) {
      changed=true;
      clearForecastSource(e.target);
    }
    if (e.target.matches(".ok-rate")) {
      const input=e.target,q=periodOf(input.closest("tr"));
      const key=editKey(q,input.closest("td").cellIndex-3);
      if (!typingRate) typingRate=new Map();
      setOverride(key,input.value.trim()||undefined,typingRate);
      if (document.activeElement!==input) finishTypingRate();
    }
    if (e.target.matches("input")) update();
  });
  get("unit").onchange=()=>{
    saveDrafts();
    // Convert user-entered growth as well as the SEP cells so mixed
    // paths retain the same GDP levels when changing units.
    for (const values of drafts.values()) {
      if (values[0]) values[0]=switchGrowthDraft(values[0],annualized());
    }
    renderRows();
  };
  get("horizon").onchange=()=>{saveDrafts();renderRows();};
  get("load-sep").onclick=()=>{
    useSep=true;
    targets.fill(undefined);
    changed=false;
    addedThrough=null;
    drafts.clear();
    resetRateEdits();
    get("long-u").value=String(sep.longU);
    get("long-g").value=String(sep.longG);
    renderRows();
  };
  rows.addEventListener("focusin",e=>{
    if (e.target.matches("input")) charts.inspect(periodOf(e.target.closest("tr")));
    if (e.target.matches(".ok-rate")) {
      e.target.value=e.target.value.replace(/%$/,"");
      e.target.select();
    }
  });
  rows.addEventListener("focusout",e=>{
    if (!e.target.matches(".ok-rate")) return;
    finishTypingRate();
    get("undo").hidden=!rateHistory.length;
    e.target.value=e.target.dataset.display;
  });
  root.addEventListener("mousedown",e=>{
    // Blurring a rate can shift the scroll position on narrow screens.
    // Keep it focused until the button receives its click.
    if (e.button===0 && e.target.matches(".ok-lock,#ok-fit,#ok-undo") &&
        document.activeElement.matches(".ok-rate")) e.preventDefault();
  });
  get("fit").onclick=()=>{
    if (document.activeElement.matches(".ok-rate")) document.activeElement.blur();
    finishTypingRate();
    update("",true);
    if (!get("undo").hidden) get("undo").focus({preventScroll:true});
  };
  get("undo").onclick=()=>{
    if (document.activeElement.matches(".ok-rate")) document.activeElement.blur();
    finishTypingRate();
    const edit=rateHistory.pop();
    if (!edit) return;
    const {previous,wasBalanced}=edit;
    const undoneFit=balanced!==wasBalanced;
    balanced=wasBalanced;
    for (const [key,value] of previous) {
      if (value===undefined) overrides.delete(key);
      else overrides.set(key,value);
    }
    update();
    if (undoneFit && !get("fit").disabled) {
      get("fit").focus({preventScroll:true});
    } else if (!get("undo").hidden) {
      get("undo").focus({preventScroll:true});
    } else {
      const key=previous.keys().next().value;
      const row=rows.rows[Math.floor(key/2)-Number(start.value)-1];
      const input=row?.cells[3+key%2].querySelector(".ok-rate");
      if (input && !input.disabled) input.focus();
      else get("add").focus();
    }
  };
  get("restore").onclick=()=>{
    finishTypingRate();
    const previous=new Map(overrides);
    overrides.clear();
    saveRateEdit(previous);
    update();
  };
  // Keep the full precision paths, locks and assumptions together for undo and local restore.
  root.snapshot=()=>{
    saveDrafts()
    return {drafts:[...drafts],overrides:[...overrides],useSep,changed,balanced,gapEdit,addedThrough,targets:[...targets],options:['start','horizon','unit','long-u','long-g','kind','coefficient'].map(k=>[k,get(k).value])}
  }
  root.recover=s=>{
    finishTypingRate()
    for(const [k,v] of s.options)get(k).value=v
    selectGap();gapEdit=s.gapEdit;useSep=s.useSep;changed=s.changed;balanced=s.balanced
    s.targets.forEach((v,i)=>targets[i]=v??undefined)
    rateHistory.length=0;overrides.clear();drafts.clear()
    for(const [k,v] of s.overrides)overrides.set(k,v)
    for(const [k,v] of s.drafts)drafts.set(k,v.map(x=>x??undefined))
    const previousEnd=addedThrough;
    addedThrough=s.addedThrough??null;
    renderRows()
    if (addedThrough && addedThrough!==previousEnd) selectQuarter(addedThrough);
  }
  root.sepCell=(input,reset=false)=>{
    const q=periodOf(input.closest('tr')),j=input.closest('td').cellIndex-1
    let v=baseline.rate(q,j)
    if(!j&&!annualized())v=100*Math.expm1(Math.log1p(v/100)/4)
    if(reset){
      clearForecastSource(input)
      input.value=forecastDisplay.format(v)
      if(useSep&&targets[j]===undefined)fillProjection(input,q,j)
      changed=true;update()
    }
    return forecastDisplay.format(v)
  }

  root.yearEnd=()=>{saveDrafts();horizonSelect.value=String(baseline.last-base);renderRows()}
  root.inspectQ=q=>charts.inspect(q)
  root.mergeImport=items=>{
    saveDrafts();
    for(const [q,g,u] of items)drafts.set(q,[String(g),String(u)]);
    changed=true;renderRows();
  };
  root.applyAnnual=(data)=>{
    const plan=sepBaseline(snapshot,published,base,data);
    if(!plan)return 'Annual projections unavailable.';
    const forecast=new Map();
    for(let q=base+1;q<=plan.last;q++){
      const g=plan.rate(q,0),u=actual(q,1)??plan.rate(q,1);
      if(!Number.isFinite(g)||!Number.isFinite(u))return "No quarterly projection for "+quarter(q)+".";
      // Validate the same four-decimal annualized projection in either view.
      forecast.set(q,[g,u].map(v=>Number(v.toFixed(4))));
    }
    return importForecast(forecast,true);
  };
  function importForecast(forecast,annual=false) {
    const {error,imported,horizon}=forecastDraft(forecast,base,Number(start.value));
    if (error) return error;
    if (annual) horizonSelect.value=String(horizon);
    // Replace the forecast as one block after validating every quarter.
    // Published cells and any explicit constraints on u* and g* stay fixed.
    useSep=false;
    changed=true;
    addedThrough=null;
    drafts.clear();
    for (const [q,values] of imported) {
      // Use the normal unit switch so Q/Q retains the validated original.
      if (annual && !annualized()) values[0]=switchGrowthDraft(values[0],false);
      drafts.set(q,values);
    }
    renderRows();
    return "";
  }
  get("copy").onclick=async()=>{
    const copied=exportTable;
    if (!copied) return;
    try {
      await navigator.clipboard.writeText(copied);
      if (copied===exportTable) get("copy").textContent="Copied";
    } catch {
      const status=get("copy-status");
      status.textContent="Clipboard unavailable. Allow clipboard access and try again.";
      status.hidden=false;
    }
  };
  rows.addEventListener("paste",event=>{
    const input=event.target;
    if (!input.matches("input") || input.readOnly || input.disabled) return;
    const text=event.clipboardData?.getData("text/plain") || "";
    if (!/[\t\r\n,;]/.test(text)) return;
    event.preventDefault();
    if (!input.matches(".ok-rate")) {
      const headings=forecastRows(text)?.[0] || [];
      const growth=headings.find(x=>/\b(?:gdp|rgdp)\b/i.test(x));
      const unitError=growth && gdpUnitError(growth,"Quarterly",get("unit").value);
      if (unitError) { update(unitError); return; }
      const forecast=pastedForecast(text);
      if (forecast!==undefined) {
        const error=importForecast(forecast);
        if (error) update(error);
        return;
      }
    }
    const block=input.matches(".ok-rate")?pastedRates(text):pastedCells(text);
    const first=input.closest("tr").sectionRowIndex;
    const column=input.closest("td").cellIndex-1;
    if (input.matches(".ok-rate")) {
      const q=periodOf(input.closest("tr"));
      if (!block || column-2+block[0].length>2 || q+block.length>base+number(get("horizon").value,false)) {
        update("Paste only short-run rates before the closing quarter.");
        return;
      }
      finishTypingRate();
      const previous=new Map();
      block.forEach((values,i)=>values.forEach((value,j)=>
        setOverride(editKey(q+i,column-2+j),String(value),previous)));
      saveRateEdit(previous);
      input.value=String(block[0][0]);
      update();
      return;
    }
    if (!block || column+block[0].length>2 || first+block.length>400) {
      update("Paste one numeric column, or start both columns in Real GDP growth. Limit 400 quarters.");
      return;
    }
    if (block.some(row=>row.some((v,i)=>column+i===0?v<=-100:v<0 || v>100))) {
      update("GDP growth must exceed −100% and unemployment must be between 0 and 100%.");
      return;
    }
    // Pasting a new two-column forecast from the first cell replaces the
    // whole path. Otherwise a shorter forecast would inherit the old tail.
    if (input===rows.querySelector("input:not([readonly])") && block[0].length===2) {
      useSep=false;
      addedThrough=null;
      drafts.clear();
      resetRateEdits();
      renderRows();
    }
    block.forEach((values,i)=>{
      const inputs=fields(rows.rows[first+i] || addRow());
      values.forEach((value,j)=>{
        const field=inputs[column+j];
        if (!field.readOnly) {
          clearForecastSource(field);
          field.value=String(value);
          changed=true;
        }
      });
    });
    update();
  });
  function selectQuarter(q) {
    const picker=root.querySelector("#quarterPick");
    if (!picker || !Number.isInteger(q) || !rows.querySelector('tr[data-period="'+q+'"]')) return;
    // The pager refresh normally runs after the click. Select the new row
    // first so its input is visible and focusable in single-quarter mode.
    if (![...picker.options].some(option=>+option.value===q)) picker.add(new Option(quarter(q),q));
    picker.value=String(q);
    picker.dispatchEvent(new Event("change"));
  }
  get("add").onclick=()=>{
    const row=addRow();
    addedThrough=periodOf(row);
    update();
    selectQuarter(addedThrough);
    fields(row)[0].focus();
  };
  get("clear").onclick=()=>{
    useSep=false;
    addedThrough=null;
    resetRateEdits();
    drafts.clear();
    renderRows();
    rows.querySelector("input:not([readonly])").focus();
  };
  get("close").onclick=()=>onClose(true);
  root.addEventListener("keydown",event=>{
    if (event.key==="Escape" && !root.querySelector("dialog[open]")) {event.preventDefault();onClose(true);}
  });
  selectGap();
  renderRows();
  container.append(root);
  container.classList.add("show-okun");
  const dispose=baseline?setup(root,base,sep,{number,quarter,readQuarter},preferences):null;
  const picker=root.querySelector("#quarterPick");
  const saved=preferences?.saved;
  if (picker && saved?.vintage===root.entryView().vintage && !root.entryView().annual)
    selectQuarter(saved?.quarter);
  const tableScroll=get("table-scroll");
  const scrollObserver=new ResizeObserver(()=>{
    const scrolls=tableScroll.scrollWidth>tableScroll.clientWidth+1;
    get("scroll-hint").hidden=!scrolls;
    tableScroll.classList.toggle("ok-table-overflow",scrolls);
    tableScroll.tabIndex=scrolls?0:-1;
  });
  scrollObserver.observe(tableScroll);
  // Keep an active editor or restored draft on its original data until reopened.
  let touched=root.querySelector("#saved")?.textContent==="Draft restored";
  for (const event of ["input","change","click"]) root.addEventListener(event,()=>{touched=true;},true);
  function readings(data,actuals) {
    const gdp=data.series.find(s=>s.id==="real_gdp");
    return JSON.stringify([...actuals].filter(([q])=>q>=first-4).map(([q,values])=>
      [q,...values,gdp.levels?.[data.dates.indexOf(monthOf(q))],startingGap(data,q)]));
  }
  const current=readings(snapshot,published);
  function canRefresh(next) {
    const notice=get("release");
    try {
      const latest=baseQuarters(next).base, actuals=publishedQuarters(next);
      const lost=[...published].some(([q,values])=>q>=first && values.some((v,i)=>
        Number.isFinite(v) && !Number.isFinite(actuals.get(q)?.[i])));
      if (lost || latest<base || !Number.isFinite(actuals.get(latest)?.[0]) ||
          baseline && !sepBaseline(next,actuals,latest,sep)) throw Error("Incomplete release");
      notice.hidden=true;
      if (latest===base && readings(next,actuals)===current) return false;
      if (!touched && !root.contains(document.activeElement) && !root.querySelector("dialog[open]")) return true;
      notice.textContent="New published data are available. Reopen the calibrator to use them. This forecast still uses the previous data.";
    } catch {
      notice.textContent="The new release is incomplete. This forecast still uses the previous data.";
    }
    notice.hidden=false;
    return false;
  }
  return {canRefresh,snapshot:()=>({type:'okun',...root.entryView?.(),quarter:picker?Number(picker.value):undefined}),close() {
    dispose?.();
    scrollObserver.disconnect();
    charts.destroy();
    root.remove();
    container.classList.remove("show-okun");
  }};
}
