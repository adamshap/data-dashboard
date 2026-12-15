// Standalone Chart Genie view. No model inputs, saved charts or feedback are modified.
export const measures={headline:"Headline PCE",core:"Core PCE",cpi:"Headline CPI",core_cpi:"Core CPI"};
const names=["January","February","March","April","May","June","July","August","September","October","November","December"];

export function parse(text) {
  const s=text.toLowerCase().trim().replace(/[?!.,]+$/,"").replace(/\s+/g," ");
  if (/^(?:rename|title|label|annotate|mark|add|remove|compare|plot|graph|chart)\b/.test(s)) return null;
  const cpi=/\b(?:cpi|consumer price index)\b/.test(s);
  const pce=/\b(?:pce|personal consumption expenditures)\b/.test(s);
  if (cpi && pce) return null;
  const inflation=pce || cpi || /\binflation\b/.test(s);
  const quarter=/\b(?:quarter(?:ly)?|qoq|q\/q|qtr)\b/.test(s);
  const calc=/\b(?:calculator|calc)\b/.test(s);
  const convert=/\b(?:monthly|month.to.month|month.over.month|mom|m\/m)\b.*\b(?:to|into|as|→)\s+(?:a )?(?:quarter(?:ly)?|qoq|q\/q|qtr)\b/.test(s);
  const hit=s.match(/([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(?:%|percent\b)/);
  const target=hit && /\b(?:get|gets|hit|reach|give|target|need|needed|require|imply|achieve|take|takes|deliver|solve)\b/.test(s);
  const shortcut=/^(?:(?:open|show) )?(?:quarterly|qoq|q\/q|inf|pi) calc(?:ulator)?$/.test(s);
  if (!(shortcut || calc && inflation && (quarter || !/\b(?:annual|yearly|monthly|basket)\b/.test(s))
      || inflation && (convert || quarter && target))) return null;
  if (/\b(?:year.over.year|y\/y|yoy|gdp|ppi|deflator|median|trimmed|shelter|ex(?:cluding)?)\b/.test(s)) return null;
  const core=/\bcore\b/.test(s);
  const measure=cpi ? (core?"core_cpi":"cpi") : (core?"core":"headline");
  const annualized=!/\b(?:unannualized|non[- ]annualized|not annualized|quarterly rate)\b/.test(s) &&
    (!/\b(?:q\/q|qoq|quarter.over.quarter)\b/.test(s) || /\b(?:annualized|annualised|ann|ar|saar)\b/.test(s));
  return {measure,target:hit?Number(hit[1]):null,annualized};
}

// Anchor the calculation at the first unpublished month. All months preceding
// it in the same quarter, and the whole previous quarter, must be observed.
export function quarter(snapshot,id) {
  const series=snapshot.series.find(row=>row.id===id);
  const end=snapshot.dates.indexOf(series?.through);
  if (end<0) return null;
  const [year,month]=series.through.split("-").map(Number);
  const count=month%3, start=end+1-count, first=start-3;
  if (first<0) return null;
  const q=Math.floor(month/3)%4;
  const levels=[];
  for (let i=first;i<=end;i++) {
    const date=new Date(Date.UTC(year,month-1+i-end,1)).toISOString().slice(0,7);
    if (snapshot.dates[i]!==date) return null;
    let level=series.levels?.[i];
    if (!series.levels?.length) {
      // The CPI catalog supplies SA monthly rates, but its 12-month
      // changes are NSA. Rebuild a relative index from SA rates only.
      const rate=series.rates.monthly?.[i];
      if (i!==first && !Number.isFinite(rate)) return null;
      level=i===first?100:levels.at(-1)*(1+rate/100);
    }
    if (!Number.isFinite(level) || level<=0) return null;
    levels.push(level);
  }
  return {label:"Q"+(q+1)+" "+(year+(month===12?1:0)),months:names.slice(3*q,3*q+3),levels,count};
}

// In target mode either solve a common rate from the last published
// index, or hold earlier assumptions fixed and solve the final month.
export function calculate(period,assumptions,{target=null,annualized=true,lastOnly=false}={}) {
  const {levels,count}=period;
  const prior=levels[0]+levels[1]+levels[2];
  let total=levels.slice(3).reduce((sum,x)=>sum+x,0), base=levels.at(-1);
  const rates=levels.slice(3).map((v,i)=>100*(v/levels[i+2]-1));
  const fixed=target===null?3:lastOnly?2:count;
  for (let i=count;i<fixed;i++) {
    const r=assumptions[i];
    if (!Number.isFinite(r) || r<=-100) return null;
    rates.push(r);
    base*=1+r/100;
    total+=base;
  }
  if (target!==null) {
    if (!Number.isFinite(target) || target<=-100) return null;
    const required=prior*(1+target/100)**(annualized ? 0.25 : 1);
    const gap=(required-total)/base;
    if (!Number.isFinite(gap) || gap<=0) return null;
    // With n months left, solve x + ... + x^n = gap, x = 1 + r/100.
    let lo=0,hi=Math.max(1,gap);
    for (let j=0;j<64;j++) {
      const mid=(lo+hi)/2;
      let sum=0;
      for (let i=fixed;i<3;i++) sum=mid*(1+sum);
      if (sum<gap) lo=mid;
      else hi=mid;
    }
    while (rates.length<3) rates.push(100*(hi-1));
    total=required;
  }
  const ratio=total/prior;
  if (!Number.isFinite(ratio**4) || ratio<=0) return null;
  return {rates,quarterly:100*(ratio-1),annualized:100*(ratio**4-1)};
}

const format=(value,dp=2)=>Number(value.toFixed(dp)).toFixed(dp);
function inputValue(value) {
  if (!Number.isFinite(value)) return "";
  return value===Number(value.toFixed(2))?value.toFixed(2):String(value);
}
const options=Object.entries(measures).map(([key,label])=>`<option value="${key}">${label}</option>`).join("");

export function mount(container,snapshot,request,onClose) {
  const root=document.createElement("section");
  root.id="quarterly-inflation";
  root.setAttribute("aria-labelledby","qi-title");
  root.innerHTML=`
    <header>
      <h3 id="qi-title">Quarterly inflation calculator</h3>
      <button type="button" id="qi-close">Back to chart</button>
    </header>
    <div class="qi-main">
      <div class="qi-controls">
        <select id="qi-measure" aria-label="Inflation measure">${options}</select>
        <select id="qi-method" aria-label="Calculate">
          <option value="months">Set monthly rates</option>
          <option value="target">Set quarterly target</option>
        </select>
      </div>
      <p id="qi-error" role="status" hidden></p>
      <div id="qi-content">
        <div class="qi-summary">
          <div id="qi-period"></div>
          <div id="qi-target-row" hidden>
            <label class="qi-field"><input type="number" step="0.01" id="qi-target" aria-label="Quarterly target, percent"><span>%</span></label>
            <select id="qi-unit" aria-label="Target units">
              <option value="annualized">Q/Q annualized</option><option value="quarterly">Q/Q</option>
            </select>
          </div>
          <div id="qi-results" aria-live="polite"></div>
        </div>
        <div class="qi-months">
          <div class="qi-captions"><span>Month</span><span>Monthly change</span></div>
          <div id="qi-rows"></div>
          <label id="qi-solve-row" hidden>Solve for
            <select id="qi-solve"><option value="equal">Same rate each month</option><option value="final">Final month only</option></select>
          </label>
        </div>
      </div>
      <p id="qi-validation" role="status" hidden></p>
      <details><summary>Calculation &amp; source</summary>
        <p id="qi-methodology"></p>
        <p>Monthly assumptions compound from the last published index. Q/Q compares the average price index in each quarter. The annualized rate compounds that change over four quarters. Assumptions are illustrative.</p>
      </details>
    </div>`;
  const get=id=>root.querySelector("#qi-"+id);
  const measure=get("measure"),method=get("method"),target=get("target"),unit=get("unit"),solve=get("solve");
  measure.value=request.measure;
  method.value=request.target===null?"months":"target";
  unit.value=request.annualized?"annualized":"quarterly";
  target.value=request.target===null?"":String(request.target);
  const scenarios=new Map();
  let period,assumptions,lastResult;
  function update() {
    if (!period) return;
    const reverse=method.value==="target",annualized=unit.value==="annualized";
    const lastOnly=solve.value==="final";
    const result=calculate(period,assumptions,{target:reverse?target.valueAsNumber:null,annualized,lastOnly});
    lastResult=result;
    const metric=(key,label)=>`<div><strong>${result?format(result[key])+"%":"—"}</strong><span>${label}</span></div>`;
    get("results").innerHTML=(reverse && annualized?"":metric("annualized","Q/Q annualized"))+
      (reverse && !annualized?"":metric("quarterly","Q/Q"));
    get("rows").querySelectorAll("output").forEach(out=>{
      out.value=result?format(result.rates[Number(out.dataset.index)],3)+"%":"—";
    });
    get("validation").hidden=Boolean(result);
    get("validation").textContent=result?"":"Enter a valid rate above −100% for each field and check that the target is attainable.";
  }
  function render() {
    const id=measure.value;
    period=quarter(snapshot,id);
    get("error").hidden=Boolean(period);
    get("content").hidden=!period;
    get("validation").hidden=true;
    get("error").textContent=period?"":"The published months needed for this quarter are incomplete. Choose another measure.";
    get("methodology").textContent=id.includes("cpi")?
      "BLS · Seasonally adjusted CPI. The index is reconstructed from monthly changes.":
      "BEA · Seasonally adjusted PCE price index. Published monthly changes are displayed rounded.";
    if (!period) return;
    const key=id+period.label;
    if (!scenarios.has(key)) scenarios.set(key,[.2,.2,.2]);
    assumptions=scenarios.get(key);
    const reverse=method.value==="target";
    get("period").textContent=period.label;
    get("target-row").hidden=!reverse;
    get("solve-row").hidden=!reverse || period.count===2;
    solve.options[1].textContent=period.months[2]+" only";
    get("rows").innerHTML=period.months.map((name,i)=>{
      const actual=i<period.count;
      const required=!actual && reverse && (solve.value==="equal" || i===2);
      const label=actual?"Published":required?"Required":"Assumed";
      const value=actual?`<span>${format(100*(period.levels[i+3]/period.levels[i+2]-1),3)}%</span>`:
        required?`<output data-index="${i}" aria-label="Required ${name} change"></output>`:
        `<label class="qi-field"><input type="number" step="0.01" data-index="${i}" aria-label="${name} monthly change, percent" value="${inputValue(assumptions[i])}"><span>%</span></label>`;
      return `<div class="qi-row"><span>${name}</span><span>${label}</span>${value}</div>`;
    }).join("");
    update();
  }
  get("rows").addEventListener("input",event=>{
    assumptions[Number(event.target.dataset.index)]=event.target.valueAsNumber;
    update();
  });
  target.addEventListener("input",update);
  method.addEventListener("change",()=>{
    if (lastResult && period) {
      if (method.value==="target") target.value=format(lastResult[unit.value],4);
      else for (let i=period.count;i<3;i++) assumptions[i]=Number(lastResult.rates[i].toFixed(4));
    }
    render();
  });
  unit.addEventListener("change",()=>{
    if (lastResult) target.value=format(lastResult[unit.value],4);
    update();
  });
  for (const field of [measure,solve]) field.addEventListener("change",render);
  get("close").onclick=()=>onClose(true);
  root.addEventListener("keydown",event=>{
    if (event.key==="Escape") {event.preventDefault();onClose(true);}
  });
  render();
  container.append(root);
  container.classList.add("show-quarterly-inflation");
  return {
    refresh(next) {snapshot=next;render();},
    close() {root.remove();container.classList.remove("show-quarterly-inflation");}
  };
}
