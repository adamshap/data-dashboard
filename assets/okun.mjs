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

export function fit(path,{gap,kind="output",beta=.5,annualized=true,longU,longG,
                         half=8,horizon=12,history=0,edits=[]}) {
  if (path.length<history+horizon || !Number.isFinite(gap) ||
      (kind==="unemployment"?Math.abs(gap)>100:gap<=-100) ||
      !Number.isFinite(beta) || beta<=0 || !Number.isFinite(longU) || longU<0 || longU>100 ||
      !Number.isFinite(longG) || longG<=-100 || !Number.isInteger(history) || history<0 ||
      !Number.isInteger(half) || half<=0 || !Number.isInteger(horizon) || half>=horizon) return null;
  // Normalize potential GDP in the base quarter to 1. An unemployment gap
  // sets the initial log output gap, without constraining the fitted u*.
  let level=kind==="unemployment"?-gap/beta:100*Math.log1p(gap/100);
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
      const a=slot(t)+k,b=slot(t-1)+k,p=penalties[k]*(fixed.size?weights[t-1]**2:1);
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
  if (!fixed.size) return optimize("baseline");
  // Check actual residuals. If the edits conflict, prioritize output
  // closure and report the remaining Okun errors instead of hiding them.
  const adjusted=optimize("exact");
  if (adjusted && Math.abs(adjusted.worst)<.0001 && Math.abs(adjusted.closing.output)<.0001)
    return adjusted;
  return optimize("close") || adjusted;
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
      unemployment=rates.every(Number.isFinite)?(rates[0]+rates[1]+rates[2])/3:null;
    }
    if (growth!==undefined || unemployment!==undefined) published.set(q,[growth,unemployment]);
  });
  return published;
}

function number(text,percent=true) {
  let value=text.trim().replace(/−/g,"-");
  if (percent) value=value.replace(/\s*%$/,"");
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)?Number(value):NaN;
}

// Accept two Excel columns, one series at a time, or two horizontal paths.
// Never silently skip a missing quarter or align two paths of unequal length.
export function pastedCells(text) {
  const lines=text.replace(/\r\n?/g,"\n").replace(/\n+$/,"").split("\n");
  const sep=text.includes("\t")?"\t":text.includes(",")?",":/\s+/;
  let rows=lines.map(line=>line.split(sep).map(x=>x.trim()));
  const header=(g,u)=>/\bgdp\b/i.test(g) && /\b(?:unemp\w*|ur|u-?3)\b/i.test(u);
  const across=rows.length===2 && header(rows[0][0],rows[1][0]);
  if (across) rows=rows.map(row=>row.slice(1));
  else if (rows[0].length===2 && header(...rows[0])) rows.shift();
  if (!rows.length || !rows[0].length || rows.some(row=>row.length!==rows[0].length)) return null;
  if (across || rows[0].length>2 && rows.length<=2) rows=rows[0].map((_,i)=>rows.map(r=>r[i]));
  if (rows[0].length>2 || rows.some(row=>row.some(x=>!Number.isFinite(number(x))))) return null;
  return rows.map(row=>row.map(x=>number(x)));
}

// Match the dashboard's reported gap by calendar quarter. Never substitute
// a forecast, the prior observation or another quarter's current estimate.
export function startingGap(snapshot,q) {
  const row=snapshot.series.find(s=>s.id==="output_gap");
  const date=Math.floor(q/4)+"-"+String((q%4+1)*3).padStart(2,"0");
  const value=row?.rates?.reported?.[snapshot.dates.indexOf(date)];
  return Number.isFinite(value) && date<=row.through?value:null;
}

export function baseQuarters(snapshot,now=new Date()) {
  const current=now.getFullYear()*4+Math.floor(now.getMonth()/3);
  const first=current-8;
  const through=snapshot.series.find(r=>r.id==="real_gdp")?.through;
  const observed=/^\d{4}-(?:03|06|09|12)$/.test(through)
    ? Number(through.slice(0,4))*4+Number(through.slice(5))/3-1 : current-1;
  const base=Math.max(first,Math.min(observed,current));
  return {first,last:base,base};
}

const quarter=q=>"Q"+(q%4+1)+" "+Math.floor(q/4);
const fmt=x=>Number(x.toFixed(2)).toFixed(2)+"%";
const signed=x=>(Math.abs(x)<.005?"":x<0?"−":"+")+Math.abs(x).toFixed(2);
const numeric='type="text" inputmode="decimal" autocomplete="off" spellcheck="false"';

export function mount(container,snapshot,request,onClose) {
  const root=document.createElement("section");
  root.id="okun-calibrator";
  root.setAttribute("aria-labelledby","ok-title");
  root.innerHTML=`
    <header>
      <h3 id="ok-title">Okun’s law calibrator</h3>
      <button type="button" id="ok-close">Back to chart</button>
    </header>
    <div class="ok-layout">
      <div class="ok-setup">
        <div class="ok-assumptions">
          <label>Base quarter<select id="ok-start"></select></label>
          <label>Okun coefficient<input ${numeric} id="ok-coefficient" value="0.5" required></label>
          <div class="ok-anchor">
            <select id="ok-kind" aria-label="Base quarter gap type">
              <option value="output">Output gap (%)</option>
              <option value="unemployment">Unemployment gap (pp)</option>
            </select>
            <input ${numeric} id="ok-gap" aria-label="Base quarter output gap, percent" required>
          </div>
          <button type="button" id="ok-reset-gap" hidden></button>
          <label>Long-run u* (%)<input ${numeric} id="ok-long-u" required></label>
          <label>Long-run g* (%)<input ${numeric} id="ok-long-g" required></label>
        </div>
        <details id="ok-timing">
          <summary id="ok-timing-label">Convergence</summary>
          <label>Halfway (quarters)<input ${numeric} id="ok-half" value="8" required></label>
          <label>At long run (quarters)<input ${numeric} id="ok-horizon" value="12" required></label>
        </details>
        <div id="ok-results" aria-live="polite" aria-atomic="true">
          <span id="ok-asof"></span>
          <div><span>u*</span><strong id="ok-ustar">—</strong></div>
          <div><span>g* (annual)</span><strong id="ok-growth">—</strong></div>
        </div>
        <p id="ok-status" role="status"></p>
        <div id="ok-check" role="status" hidden>
          <strong id="ok-check-title"></strong>
          <div id="ok-gaps"></div>
          <div id="ok-warning"></div>
        </div>
        <details id="ok-trend" hidden>
          <summary>Unemployment fit</summary>
          <table aria-label="Reported or forecast unemployment and fitted unemployment">
            <thead><tr><th>Quarter</th><th>Input</th><th>Fitted</th></tr></thead>
            <tbody id="ok-trend-rows"></tbody>
          </table>
        </details>
      </div>
      <div class="ok-path">
        <div class="ok-path-head"><h4 id="ok-path-title">Forecast path</h4>
          <select id="ok-unit" aria-label="Real GDP growth units">
            <option value="annualized">GDP · Q/Q annualized</option>
            <option value="quarterly">GDP · Q/Q</option>
          </select>
        </div>
        <p><span id="ok-hint"></span> <button type="button" id="ok-restore" hidden>Restore baseline</button></p>
        <table aria-label="Quarterly GDP growth, unemployment, fitted u* and annualized g*">
          <thead><tr><th scope="col">Quarter</th><th scope="col">Real GDP<br>growth</th>
            <th scope="col">Unemp.<br>rate</th>
            <th scope="col" title="Fitted natural rate of unemployment">u*</th>
            <th scope="col" title="Fitted annualized potential GDP growth">g*<br>annual</th></tr></thead>
          <tbody id="ok-rows"></tbody>
        </table>
        <div class="ok-tools">
          <button type="button" id="ok-add">+ Add quarter</button>
          <button type="button" id="ok-clear">Clear forecasts</button>
        </div>
        <p id="ok-missing" hidden></p>
      </div>
      <details>
        <summary>How it works</summary>
        <p>Choose a base quarter and one starting gap. A positive output gap means GDP exceeds potential. A positive unemployment gap means unemployment exceeds u*.</p>
        <p>The default output gap uses actual BEA real GDP and the latest CBO estimate of potential GDP for the selected quarter. We use the unrounded gap unless you enter your own.</p>
        <p>We divide the unemployment gap by the negative Okun coefficient to get the starting log output gap. This leaves u* free to fit the path.</p>
        <p>We use BEA real GDP growth and average the three monthly BLS unemployment rates for each complete quarter. Enter the quarterly average for any quarter still in progress.</p>
        <p>Fitted unemployment equals u* minus the Okun coefficient times 100 × ln(GDP / potential GDP). We convert a starting output gap from percent to log points and compound real and potential GDP each quarter.</p>
        <p>We estimate u* and annualized potential GDP growth (g*) for each quarter. Your GDP and unemployment forecasts and both long-run rates stay fixed.</p>
        <p>Many paths can fit the same forecasts. We minimize squared unemployment errors and smooth the two paths, letting g* move more freely than u*. Published and forecast unemployment rates get equal weight.</p>
        <p id="ok-explain"></p>
        <p>We scale each rate’s distance from its long-run value by a smooth curve that falls from 1 to 0. Before scaling, a quarterly change of 0.025 pp in u* or 0.20 pp in g* carries the same cost as a 0.10 pp unemployment error. These are smoothing assumptions.</p>
        <p>Edit any blue rate before the closing quarter to hold it fixed. We refit the other estimates to match Okun’s law each forecast quarter and close the output gap. We smooth changes relative to the glide in percentage points. Clear an edit to release it or restore the baseline to remove all edits.</p>
        <p>Enter GDP growth through the closing quarter. The output gap compares forecast GDP with potential GDP. The closing unemployment gap is your forecast minus long-run u*. If the conditions conflict, we prioritize closing the output gap and flag discrepancies at two decimal places. Blank unemployment cells are excluded.</p>
        <p>Calculations stay in this tab.</p>
        <a href="https://www.imf.org/external/pubs/ft/wp/2014/wp1424.pdf#page=6" target="_blank" rel="noopener noreferrer">Gap equation · Ball, Jalles and Loungani (2014)</a>
      </details>
    </div>`;
  const get=id=>root.querySelector("#ok-"+id);
  const start=get("start"),gap=get("gap"),kind=get("kind"),coefficient=get("coefficient"),rows=get("rows");
  const {first,last,base}=baseQuarters(snapshot);
  const published=publishedQuarters(snapshot);
  get("asof").textContent=quarter(base)+" estimates";
  const drafts=new Map(),overrides=new Map();
  const editKey=(q,k)=>2*q+k;
  const periodOf=row=>Number(row.dataset.period);
  const annualized=()=>get("unit").value==="annualized";
  function actual(q,column) {
    const value=published.get(q)?.[column];
    if (column===0 && Number.isFinite(value) && !annualized())
      return 100*Math.expm1(Math.log1p(value/100)/4);
    return value;
  }
  for (let q=first;q<=last;q++) start.add(new Option(quarter(q),String(q)));
  start.value=String(base);
  let defaultGap=null,useDefault=false;
  function selectGap() {
    defaultGap=kind.value==="output"?startingGap(snapshot,Number(start.value)):null;
    useDefault=defaultGap!==null;
    gap.value=defaultGap===null?"":defaultGap.toFixed(2);
    gap.title=defaultGap===null?"":"BEA real GDP and CBO potential GDP · "+quarter(Number(start.value));
    get("reset-gap").textContent=defaultGap===null?"":"Restore BEA/CBO gap ("+fmt(defaultGap)+")";
  }
  get("reset-gap").onclick=()=>{selectGap();update();};
  const fields=row=>row.querySelectorAll("input:not(.ok-rate)");
  function addRow() {
    const row=rows.insertRow();
    const q=Number(start.value)+row.sectionRowIndex+1;
    row.dataset.period=String(q);
    row.innerHTML='<th scope="row"></th><td><input '+numeric+'></td><td><input '+numeric+'></td><td class="ok-estimate">—</td><td class="ok-estimate">—</td>';
    row.cells[0].textContent=quarter(q);
    fields(row).forEach((input,j)=>{
      const value=actual(q,j);
      const name=quarter(q)+(j===0?" real GDP growth":" unemployment rate");
      input.readOnly=value!==undefined;
      if (input.readOnly) {
        input.tabIndex=-1;
        input.value=value===null?"—":value.toFixed(2);
        input.title=value===null?"Quarterly unemployment unavailable":j===0?"BEA real GDP growth":"BLS quarterly average";
      } else input.value=drafts.get(q)?.[j]??"";
      input.setAttribute("aria-label",name+", percent"+(input.readOnly?", "+input.title:""));
    });
    if (q>base) for (let k=0;k<2;k++) {
      const cell=row.cells[3+k];
      cell.innerHTML='<input class="ok-rate" '+numeric+' placeholder="—" disabled>';
      const input=cell.firstChild;
      input.setAttribute("aria-label",quarter(q)+(k===0?" u*":" annual g*")+", percent");
      input.title="Edit to hold this rate fixed. Clear to release.";
    }
    return row;
  }
  function formatEdit(text) {
    const value=number(text);
    if (!Number.isFinite(value)) return text;
    return Number(value.toFixed(2))===value?fmt(value):value+"%";
  }
  function update(pasteError="") {
    const path=Array.from(rows.rows,row=>Array.from(fields(row),(input,j)=>
      input.readOnly?actual(periodOf(row),j):input.value.trim()));
    while (path.length && path.at(-1).every(x=>x==="")) path.pop();
    const output=kind.value==="output";
    get("reset-gap").hidden=defaultGap===null || useDefault;
    const initial=useDefault?defaultGap:number(gap.value,output), beta=number(coefficient.value,false);
    const longU=number(get("long-u").value), longG=number(get("long-g").value);
    const half=number(get("half").value,false),horizon=number(get("horizon").value,false);
    const timing=Number.isInteger(half) && Number.isInteger(horizon) && half>0 && half<horizon && horizon<=400;
    get("timing-label").textContent=timing?"Halfway in "+half+" quarters · Long run "+quarter(base+horizon):"Convergence timing";
    get("explain").textContent=timing?"Convergence starts in "+quarter(base)+
      ", the latest published GDP quarter. Each rate is halfway from its "+quarter(base)+" estimate to your long-run value in "+
      quarter(base+half)+". Both reach your values in "+quarter(base+horizon)+" and stay there.":"";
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
    const result=timing && !editError && fit(values,{gap:initial,kind:kind.value,beta,annualized:annualized(),
      longU,longG,half,horizon,history,edits});
    get("restore").hidden=!overrides.size;
    get("hint").textContent=overrides.size?"Edited rates stay fixed.":
      result?"Edit u* or g* to refit the remaining quarters.":
      history?"Published rates are fixed. Enter or paste forecasts (%) below.":
      "Enter rates in percent or paste two columns from Excel.";
    get("ustar").textContent=result?fmt(result.uStar):"—";
    get("growth").textContent=result?fmt(result.potentialGrowth):"—";
    get("trend").hidden=!result;
    get("check").hidden=!result;
    if (result) {
      const {output,unemployment}=result.closing;
      const openOutput=Math.abs(output)>=.005;
      const openUR=unemployment!==null && Math.abs(unemployment)>=.005;
      const warnings=[];
      if (edits.length && Math.abs(result.worst)>=.005) {
        warnings.push("Largest Okun error is "+Math.abs(result.worst).toFixed(2)+" pp in "+
          quarter(Number(start.value)+result.worstIndex+1)+".");
      }
      if (edits.length && result.missing) warnings.push("Blank unemployment forecasts can’t be checked.");
      const warning=unemployment===null || openOutput || openUR || warnings.length>0;
      get("warning").textContent=warnings.join(" ");
      get("check").classList.toggle("ok-warning",warning);
      const label=unemployment===null?"Missing unemployment forecast":
        openOutput && openUR?"Both gaps remain open":openOutput?"Output gap remains open":
        openUR?"Unemployment gap remains open":"Both gaps close";
      get("check-title").textContent=quarter(closing)+" · "+label;
      get("gaps").textContent="Output "+signed(output)+"% · Unemployment "+
        (unemployment===null?"—":signed(unemployment)+" pp");
    }
    get("trend-rows").innerHTML=result?result.fitted.map((u,i)=>
      "<tr><th scope='row'>"+quarter(Number(start.value)+i+1)+"</th><td>"+
      (values[i][1]===null?"—":fmt(values[i][1]))+"</td><td>"+fmt(u)+"</td></tr>").join(""):"";
    Array.from(rows.rows).forEach((row,i)=>{
      const rates=result && result.rates[i];
      const q=periodOf(row);
      for (let k=0;k<2;k++) {
        const cell=row.cells[k+3],input=cell.querySelector("input");
        const display=rates?fmt(rates[k]):"—";
        if (!input) {cell.textContent=display;continue;}
        const short=timing && q<closing;
        const own=short?overrides.get(editKey(q,k)):undefined;
        input.disabled=!short || (!rates && own===undefined && document.activeElement!==input);
        input.classList.toggle("ok-fixed",own!==undefined);
        input.dataset.display=own===undefined?(rates?display:""):formatEdit(own);
        if (document.activeElement!==input) input.value=input.dataset.display;
      }
    });
    let message="";
    if (pasteError) message=pasteError;
    else if (!gap.value.trim()) message=(output?"Enter the output gap for ":"Enter u − u* in pp for ")+quarter(Number(start.value))+".";
    else if (output && (!Number.isFinite(initial) || initial<=-100)) message="Enter a starting gap above −100%.";
    else if (!output && (!Number.isFinite(initial) || Math.abs(initial)>100)) message="Enter u − u* in percentage points.";
    else if (!Number.isFinite(beta) || beta<=0) message="The Okun coefficient must be positive.";
    else if (!get("long-u").value.trim() || !get("long-g").value.trim()) message="Enter long-run u* and g*.";
    else if (!Number.isFinite(longU) || longU<0 || longU>100) message="Enter a long-run u* from 0% to 100%.";
    else if (!Number.isFinite(longG) || longG<=-100) message="Enter annual long-run g* above −100%.";
    else if (!timing) message="Use whole quarters. Halfway must come before convergence (up to 400 quarters).";
    else if (invalid>=0) {
      const [g]=values[invalid], when=rows.rows[invalid].cells[0].textContent;
      message=path[invalid][0]===""?"Enter GDP growth for "+when+".":
        !Number.isFinite(g) || g<=-100?"GDP growth must exceed −100% in "+when+".":
        "Enter unemployment from 0% to 100% in "+when+".";
    } else if (path.length<history+horizon) message="Enter GDP growth through "+quarter(closing)+".";
    else if (!values.slice(history).some(([,u])=>Number.isFinite(u))) message="Enter an unemployment forecast.";
    else if (values.filter(([,u])=>u!==null).length<2) message="Include at least two quarters with both rates.";
    else if (editError) message=editError;
    else if (!result) message=edits.length?"Unable to fit these edits. Check the rates or restore the baseline.":"Check the coefficient and forecast rates.";
    else if (result.uStar<0 || result.uStar>100 || result.rates.some(([u])=>u<0 || u>100))
      message="These assumptions imply a u* outside 0–100%.";
    else if (result.n===2 && result.rmse<1e-6) message="Two quarters give an exact fit.";
    else message="Through "+quarter(Number(start.value)+path.length)+" · RMSE "+result.rmse.toFixed(2)+" pp";
    get("status").textContent=message;
  }
  function saveDrafts() {
    for (const row of rows.rows) {
      const values=Array.from(fields(row),input=>input.readOnly?"":input.value);
      if (values.some(Boolean)) drafts.set(periodOf(row),values);
      else drafts.delete(periodOf(row));
    }
  }
  function renderRows() {
    rows.replaceChildren();
    const from=Number(start.value);
    const end=Math.max(from,...published.keys());
    const horizon=number(get("horizon").value,false);
    const lastRow=Math.max(end,base+(Number.isInteger(horizon) && horizon>=2 && horizon<=400?horizon:12),...drafts.keys());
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
    selectGap();
    gap.setAttribute("aria-label",kind.value==="output"?"Base quarter output gap, percent":
      "Base quarter unemployment gap, percentage points");
    update();
    gap.focus();
  };
  root.addEventListener("input",e=>{
    if (e.target===gap) useDefault=false;
    if (e.target.matches(".ok-rate")) {
      const input=e.target,q=periodOf(input.closest("tr"));
      const key=editKey(q,input.closest("td").cellIndex-3);
      if (input.value.trim()) overrides.set(key,input.value.trim());
      else overrides.delete(key);
    }
    if (e.target.matches("input")) update();
  });
  get("unit").onchange=()=>{saveDrafts();renderRows();};
  get("horizon").onchange=()=>{
    const h=number(get("horizon").value,false);
    if (Number.isInteger(h) && h>=2 && h<=400) {
      for (const key of overrides.keys()) if (Math.floor(key/2)>=base+h) overrides.delete(key);
    }
    saveDrafts();renderRows();
  };
  rows.addEventListener("focusin",e=>{
    if (e.target.matches(".ok-rate")) {
      e.target.value=e.target.value.replace(/%$/,"");
      e.target.select();
    }
  });
  rows.addEventListener("focusout",e=>{
    if (e.target.matches(".ok-rate")) e.target.value=e.target.dataset.display;
  });
  get("restore").onclick=()=>{overrides.clear();update();};
  rows.addEventListener("paste",event=>{
    const input=event.target;
    if (!input.matches("input") || input.readOnly || input.disabled) return;
    const text=event.clipboardData?.getData("text/plain") || "";
    if (!/[\t\r\n,]/.test(text)) return;
    event.preventDefault();
    const block=pastedCells(text);
    const first=input.closest("tr").sectionRowIndex;
    const column=input.closest("td").cellIndex-1;
    if (input.matches(".ok-rate")) {
      const q=periodOf(input.closest("tr"));
      if (!block || column-2+block[0].length>2 || q+block.length>base+number(get("horizon").value,false)) {
        update("Paste only short-run rates before the closing quarter.");
        return;
      }
      block.forEach((values,i)=>values.forEach((value,j)=>
        overrides.set(editKey(q+i,column-2+j),String(value))));
      input.value=String(block[0][0]);
      update();
      return;
    }
    if (!block || column+block[0].length>2 || first+block.length>400) {
      update("Paste one numeric column, or start both columns in Real GDP growth. Limit 400 quarters.");
      return;
    }
    // Pasting a new two-column forecast from the first cell replaces the
    // whole path. Otherwise a shorter forecast would inherit the old tail.
    if (input===rows.querySelector("input:not([readonly])") && block[0].length===2) {
      drafts.clear();
      overrides.clear();
      renderRows();
    }
    block.forEach((values,i)=>{
      const inputs=fields(rows.rows[first+i] || addRow());
      values.forEach((value,j)=>{
        if (!inputs[column+j].readOnly) inputs[column+j].value=String(value);
      });
    });
    update();
  });
  get("add").onclick=()=>fields(addRow())[0].focus();
  get("clear").onclick=()=>{
    overrides.clear();
    drafts.clear();
    renderRows();
    rows.querySelector("input:not([readonly])").focus();
  };
  get("close").onclick=()=>onClose(true);
  root.addEventListener("keydown",event=>{
    if (event.key==="Escape") {event.preventDefault();onClose(true);}
  });
  selectGap();
  renderRows();
  container.append(root);
  container.classList.add("show-okun");
  return {close() {root.remove();container.classList.remove("show-okun");}};
}
