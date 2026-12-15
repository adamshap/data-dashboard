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

export function fit(path,{gap,kind="output",beta=.5,annualized=true,longU,longG,
                         half=8,horizon=12,history=0}) {
  if (path.length<history+horizon || !Number.isFinite(gap) ||
      (kind==="unemployment"?Math.abs(gap)>100:gap<=-100) ||
      !Number.isFinite(beta) || beta<=0 || !Number.isFinite(longU) || longU<0 || longU>100 ||
      !Number.isFinite(longG) || longG<=-100 || !Number.isInteger(history) || history<0 ||
      !Number.isInteger(half) || half<=0 || !Number.isInteger(horizon) || half>=horizon) return null;
  // Normalize potential GDP in the base quarter to 1. An unemployment gap
  // sets the initial log output gap, without constraining the fitted u*.
  let level=kind==="unemployment"?-gap/beta:100*Math.log1p(gap/100);
  const levels=[],weights=[];
  let n=0,ww=0;
  for (const [growth,u] of path) {
    if (!Number.isFinite(growth) || growth<=-100) return null;
    level+=(annualized?25:100)*Math.log1p(growth/100);
    levels.push(level);
    const w=remaining(levels.length-history,half,horizon);
    weights.push(w);
    // A missing historical survey keeps its place in GDP and calendar time.
    if (u===null) continue;
    if (!Number.isFinite(u) || u<0 || u>100) return null;
    n++;
    ww+=w*w;
  }
  if (n<2 || !ww || !path.slice(history).some(([,u])=>Number.isFinite(u))) return null;
  // Profile out starting u* analytically at each trial annual g*. Interpolating
  // in annual percentage rates makes the displayed halfway rates exact.
  const errors=new Float64Array(path.length);
  function evaluate(g0,collect=false) {
    let potential=0,wy=0,closing;
    for (let i=0;i<path.length;i++) {
      const w=weights[i],g=w*g0+(1-w)*longG;
      potential+=25*Math.log1p(g/100);
      if (collect && i+1===history+horizon) {
        // Check the user's path at the requested date. A fitted unemployment
        // rate would hide discrepancies between the two supplied forecasts.
        closing={output:100*Math.expm1((levels[i]-potential)/100),
                 unemployment:path[i][1]===null?null:path[i][1]-longU};
      }
      errors[i]=path[i][1]-longU+beta*(levels[i]-potential);
      if (path[i][1]!==null) wy+=w*errors[i];
    }
    const offset=wy/ww;
    let loss=0;
    const fitted=collect?[]:null;
    for (let i=0;i<path.length;i++) {
      const error=errors[i]-weights[i]*offset;
      if (path[i][1]!==null) loss+=error*error;
      if (collect) fitted.push(path[i][1]-error);
    }
    if (!collect) return loss;
    return {uStar:longU+offset,potentialGrowth:g0,n,fitted,rmse:Math.sqrt(loss/n),closing};
  }
  // Bracket the minimum in annual growth rates above -100%, then use a
  // scalar golden-section search. The number of quarters is normally small.
  let low=-100,high=100;
  while (high<1e12 && evaluate(high)<evaluate(high/2)) high*=2;
  const ratio=(Math.sqrt(5)-1)/2;
  let a=high-ratio*(high-low), b=low+ratio*(high-low);
  let fa=evaluate(a),fb=evaluate(b);
  for (let i=0;i<96 && high-low>1e-11;i++) {
    if (fa<=fb) {
      high=b; b=a; fb=fa;
      a=high-ratio*(high-low); fa=evaluate(a);
    } else {
      low=a; a=b; fa=fb;
      b=low+ratio*(high-low); fb=evaluate(b);
    }
  }
  const result=evaluate((low+high)/2,true);
  if (![result.uStar,result.potentialGrowth,result.rmse,result.closing.output].every(Number.isFinite) ||
      result.potentialGrowth<=-100+1e-9 || result.potentialGrowth>=1e12) return null;
  result.trend=Array.from({length:horizon+1},(_,t)=>{
    const w=remaining(t,half,horizon);
    return [w*result.uStar+(1-w)*longU,w*result.potentialGrowth+(1-w)*longG];
  });
  return result;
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
          <div><span>Fitted u*</span><strong id="ok-ustar">—</strong></div>
          <div><span>Fitted g* (annual)</span><strong id="ok-growth">—</strong></div>
        </div>
        <p id="ok-status" role="status"></p>
        <div id="ok-check" role="status" hidden>
          <strong id="ok-check-title"></strong>
          <div id="ok-gaps"></div>
        </div>
        <details id="ok-trend" hidden>
          <summary>Quarterly u* and g*</summary>
          <table aria-label="Convergence of u* and annual potential growth">
            <thead><tr><th>Quarter</th><th>u*</th><th>g*</th></tr></thead>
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
        <p id="ok-hint"></p>
        <table aria-label="Quarterly forecast and fitted unemployment">
          <thead><tr><th scope="col">Quarter</th><th scope="col">Real GDP<br>growth</th>
            <th scope="col">Unemp.<br>rate</th><th scope="col">Fitted<br>unemp.</th></tr></thead>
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
        <p>We fit u* and annual potential growth (g*) by minimizing squared unemployment errors. Published quarters after the base date and your forecasts get equal weight.</p>
        <p id="ok-explain"></p>
        <p>Enter GDP growth through the closing quarter. We check both gaps to two decimal places without forcing them to zero. The output gap is forecast GDP relative to fitted potential GDP. The unemployment gap is your forecast minus long-run u*. An empty unemployment cell is excluded from the fit.</p>
        <p>Calculations stay in this tab.</p>
        <a href="https://www.imf.org/external/pubs/ft/wp/2014/wp1424.pdf#page=6" target="_blank" rel="noopener noreferrer">Gap equation · Ball, Jalles and Loungani (2014)</a>
      </details>
    </div>`;
  const get=id=>root.querySelector("#ok-"+id);
  const start=get("start"),gap=get("gap"),kind=get("kind"),coefficient=get("coefficient"),rows=get("rows");
  const {first,last,base}=baseQuarters(snapshot);
  const published=publishedQuarters(snapshot);
  const drafts=new Map();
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
  const fields=row=>row.querySelectorAll("input");
  function addRow() {
    const row=rows.insertRow();
    const q=Number(start.value)+row.sectionRowIndex+1;
    row.dataset.period=String(q);
    row.innerHTML='<th scope="row"></th><td><input '+numeric+'></td><td><input '+numeric+'></td><td>—</td>';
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
    return row;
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
    get("explain").textContent=timing?"The fitted rates stay constant through "+quarter(base)+
      ", the latest published GDP quarter. They follow a smooth cubic path to the midpoint in "+quarter(base+half)+
      " and reach your long-run rates in "+quarter(base+horizon)+". After that they stay at those rates.":"";
    const history=base-Number(start.value),closing=base+horizon;
    const values=path.map(row=>row.map((v,j)=>j===1 && v===""?null:typeof v==="string"?number(v):v));
    const invalid=values.findIndex(([g,u])=>!Number.isFinite(g) || g<=-100 ||
      u!==null && (!Number.isFinite(u) || u<0 || u>100));
    const result=timing && fit(values,{gap:initial,kind:kind.value,beta,annualized:annualized(),
      longU,longG,half,horizon,history});
    get("ustar").textContent=result?fmt(result.uStar):"—";
    get("growth").textContent=result?fmt(result.potentialGrowth):"—";
    get("trend").hidden=!result;
    get("check").hidden=!result;
    if (result) {
      const {output,unemployment}=result.closing;
      const openOutput=Math.abs(output)>=.005;
      const openUR=unemployment!==null && Math.abs(unemployment)>=.005;
      const warning=unemployment===null || openOutput || openUR;
      get("check").classList.toggle("ok-warning",warning);
      const label=unemployment===null?"Missing unemployment forecast":
        openOutput && openUR?"Both gaps remain open":openOutput?"Output gap remains open":
        openUR?"Unemployment gap remains open":"Both gaps close";
      get("check-title").textContent=quarter(closing)+" · "+label;
      get("gaps").textContent="Output "+signed(output)+"% · Unemployment "+
        (unemployment===null?"—":signed(unemployment)+" pp");
    }
    get("trend-rows").innerHTML=result?result.trend.map(([u,g],i)=>
      "<tr><th scope='row'>"+quarter(base+i)+"</th><td>"+fmt(u)+"</td><td>"+fmt(g)+"</td></tr>").join(""):"";
    Array.from(rows.rows).forEach((row,i)=>{
      row.cells[3].textContent=result && i<path.length?fmt(result.fitted[i]):"—";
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
    else if (!result) message="Check the coefficient and forecast rates.";
    else if (result.uStar<0 || result.uStar>100) message="These assumptions imply a u* outside 0–100%.";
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
    get("hint").textContent=end>from?"Published rates are fixed. Enter or paste forecasts (%) below.":
      "Enter rates in percent or paste two columns from Excel.";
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
    if (e.target.matches("input")) update();
  });
  get("unit").onchange=()=>{saveDrafts();renderRows();};
  get("horizon").onchange=()=>{saveDrafts();renderRows();};
  rows.addEventListener("paste",event=>{
    const input=event.target;
    if (!input.matches("input") || input.readOnly) return;
    const text=event.clipboardData?.getData("text/plain") || "";
    if (!/[\t\r\n,]/.test(text)) return;
    event.preventDefault();
    const block=pastedCells(text);
    const first=input.closest("tr").sectionRowIndex;
    const column=input.closest("td").cellIndex-1;
    if (!block || column+block[0].length>2 || first+block.length>400) {
      update("Paste one numeric column, or start both columns in Real GDP growth. Limit 400 quarters.");
      return;
    }
    // Pasting a new two-column forecast from the first cell replaces the
    // whole path. Otherwise a shorter forecast would inherit the old tail.
    if (input===rows.querySelector("input:not([readonly])") && block[0].length===2) {
      drafts.clear();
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
