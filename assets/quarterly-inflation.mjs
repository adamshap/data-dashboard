// Standalone Chart Genie view. No model inputs, saved charts or feedback are modified.
export const measures={headline:"Headline PCE",core:"Core PCE",cpi:"Headline CPI",core_cpi:"Core CPI"};
const names=["January","February","March","April","May","June","July","August","September","October","November","December"];

export function parse(text) {
  const s=text.toLowerCase().trim().replace(/−/g,"-").replace(/[?!.,]+$/,"")
    .replace(/\s+/g," ").replace(/ *\/ */g,"/")
    .replace(/\bq-o-q\b/g,"qoq").replace(/\by-o-y\b/g,"yoy");
  if (/^(?:rename|title|label|annotate|mark|add|remove|compare|plot|graph|chart)\b/.test(s)) return null;
  const cpi=/\b(?:cpi|consumer price index)\b/.test(s);
  const pce=/\b(?:pce|personal consumption expenditures)\b/.test(s);
  if (cpi && pce) return null;
  const inflation=pce || cpi || /\binflation\b/.test(s);
  const quarter=/\b(?:quarter(?:ly)?|qoq|q\/q|qtr)\b/.test(s);
  const calc=/\b(?:calculator|calc)\b/.test(s);
  const convert=/\b(?:monthly|month.to.month|month.over.month|mom|m\/m)\b.*\b(?:to|into|as|→)\s+(?:a )?(?:quarter(?:ly)?|qoq|q\/q|qtr)\b/.test(s);
  const hit=s.match(/([+-]?)\s*(\d+(?:\.\d+)?|\.\d+)\s*(?:%|percent\b)/);
  const target=hit && /\b(?:get|gets|hit|reach|give|target|need|needed|require|imply|achieve|take|takes|deliver|solve)\b/.test(s);
  const shortcut=/^(?:(?:open|show) )?(?:quarterly|qoq|q\/q|inf|pi) calc(?:ulator)?$/.test(s);
  if (!(shortcut || calc && inflation && (quarter || !/\b(?:annual|yearly|monthly|basket)\b/.test(s))
      || inflation && (convert || quarter && target))) return null;
  if (/\b(?:year.(?:over|on).year|y\/y|yoy|q4(?:\/|[- ](?:over|to)[- ])q4|gdp|ppi|deflator|median|trimmed|shelter|ex(?:cluding)?)\b/.test(s)) return null;
  const core=/\bcore\b/.test(s);
  const measure=cpi ? (core?"core_cpi":"cpi") : (core?"core":"headline");
  const annualized=!/\b(?:(?:un|non[- ]?|not )annuali[sz]ed|not (?:at )?(?:an )?annual rates?)\b/.test(s) &&
    (/\b(?:annuali[sz]ed|annual rates?|ann|ar|saar)\b/.test(s) || !/\b(?:q\/q|qoq|quarter.(?:over|on).quarter|quarterly rates?)\b/.test(s));
  return {measure,target:hit?Number(hit[1]+hit[2]):null,annualized};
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
  const dateAt=i=>new Date(Date.UTC(year,month-1+i-end,1)).toISOString().slice(0,7);
  const levels=[];
  for (let i=first;i<=end;i++) {
    if (snapshot.dates[i]!==dateAt(i)) return null;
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
  return {label:"Q"+(q+1)+" "+(year+(month===12?1:0)),months:names.slice(3*q,3*q+3),
    dates:[start,start+1,start+2].map(dateAt),levels,count};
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
  const annualRate=100*(ratio**4-1);
  if (!Number.isFinite(annualRate) || ratio<=0) return null;
  return {rates,quarterly:100*(ratio-1),annualized:annualRate};
}

const hundredth=new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2,
  signDisplay:"negative",useGrouping:false}).format;
const format=(value,dp=2)=>dp===2 ? hundredth(value) : Number(value.toFixed(dp)).toFixed(dp);
function inputValue(value) {
  if (!Number.isFinite(value)) return "";
  return value===Number(value.toFixed(2))?value.toFixed(2):String(value);
}
const options=Object.entries(measures).map(([key,label])=>`<option value="${key}">${label}</option>`).join("");
const referenceMonth=new Intl.DateTimeFormat("en-US",{month:"short",year:"numeric",timeZone:"UTC"});
const referenceDate=estimate=>new Date(estimate?.period+"-01T00:00:00Z");

export function monthlyReferenceRate(value,editable) {
  const rate=format(value);
  const canApply=Boolean(editable) && Number(rate)>-100;
  return {rate,canApply};
}

export function impliedMonthlyRates(nowcast,forecast) {
  if (![nowcast?.value,forecast?.value].every(value=>Number.isFinite(value) && value>-100)) return null;
  const second=referenceDate(nowcast),third=referenceDate(forecast);
  const forecastEnd=new Date(second);
  forecastEnd.setUTCMonth(forecastEnd.getUTCMonth()+2);
  if (forecastEnd.getTime()!==third.getTime()) return null;
  second.setUTCMonth(second.getUTCMonth()+1);
  // Remove month one from the three-month change, then split the rest equally in log changes.
  const threeMonthLog=Math.log1p(forecast.value/100)/4;
  const rate=100*Math.expm1((threeMonthLog-Math.log1p(nowcast.value/100))/2);
  return {second,third,rate};
}

// Use unrounded levels for the diagram and for both directions of the calculator.
export function diagram(period,result) {
  const {levels,count}=period;
  const prior=(levels[0]+levels[1]+levels[2])/3;
  const points=[levels[2]];
  result.rates.forEach((rate,i)=>{
    points.push(i<count ? levels[3+i] : points[i]*(1+rate/100));
  });
  const average=(points[1]+points[2]+points[3])/3;
  // Hold subsequent monthly rates fixed while removing the first month's change.
  const flatAnnualized=100*((average*points[0]/points[1]/prior)**4-1);
  return {count,prior,points,average,flatAnnualized};
}

function drawLevels(svg,values,scale) {
  const {prior,points,average}=values;
  const w=svg.clientWidth,h=svg.clientHeight;
  if (!w || !h) return;
  const small=w<570,left=small?34:44,dx=(w-left)/4;
  const low=Math.min(prior,...points),high=Math.max(prior,...points);
  if (!scale || low<scale.min+.04 || high>scale.max-.04 || scale.step>high-low+1) {
    const raw=Math.max(.25,(high-low+.15)/4);
    const power=10**Math.floor(Math.log10(raw));
    const step=power*[1,2,2.5,5,10].find(n=>n*power>=raw);
    scale={min:Math.floor((low-.08)/step)*step,max:Math.ceil((high+.36)/step)*step,step};
  }
  const {min,max,step}=scale,bottom=h-4;
  const y=z=>bottom-5-(bottom-32)*(z-min)/(max-min);
  const line=(x1,x2,top,color,width=1,dashed=false)=>
    `<line x1="${x1}" x2="${x2}" y1="${top}" y2="${top}" stroke="${color}" stroke-width="${width}" ${dashed?'stroke-dasharray="7 4"':''}/>`;
  const text=(x,top,label,color,size,anchor="middle")=>
    `<text x="${x}" y="${top}" fill="${color}" font-size="${size}" text-anchor="${anchor}" paint-order="stroke" stroke="white" stroke-width="3" stroke-linejoin="round">${label}</text>`;
  let html="";
  for (let i=0;i<=Math.round((max-min)/step);i++) {
    const value=min+step*i;
    html+=line(left,w,y(value),"#e3ebf0")+text(left-5,y(value)+4,+value.toFixed(2),"#617b8c",small?10:13,"end");
  }
  points.forEach((value,i)=>{
    const x=left+i*dx+2,top=y(value);
    const color=i===0?"#627f92":i<=values.count?"#225d89":"#509ac4";
    html+=`<rect x="${x}" y="${top}" width="${dx-4}" height="${bottom-top}" fill="${color}" opacity="${i<=values.count ? .17 : .11}"/>`;
    html+=line(x,x+dx-4,top,color,3);
  });
  html+=line(left,left+dx-2,y(prior),"#ce303d",2.5,true)+line(left+dx,w,y(average),"#ce303d",2.5,true);
  points.forEach((value,i)=>{
    let top=y(value)-9;
    const mean=y(i?average:prior);
    if (Math.abs(mean-top+4)<11) top=y(value)+18<bottom ? y(value)+18 : mean-10;
    html+=text(left+(i+.5)*dx,top,format(value,3),i<=values.count?"#1b4563":"#226a98",small?12:16);
  });
  svg.innerHTML=html;
  return scale;
}

export function mount(container,snapshot,request,onClose,{saved,onChange}={}) {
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
        <button type="button" id="qi-reset">Reset</button>
      </div>
      <p id="qi-error" role="status" hidden></p>
      <div id="qi-content">
        <div class="qi-summary">
          <div id="qi-period"></div>
          <div id="qi-target-row" hidden>
            <label class="qi-field"><input type="number" step="0.0001" id="qi-target" aria-label="Quarterly target, percent"><span>%</span></label>
            <select id="qi-unit" aria-label="Target units">
              <option value="annualized">Q/Q annualized</option><option value="quarterly">Q/Q</option>
            </select>
          </div>
          <div id="qi-results" aria-live="polite"></div>
        </div>
        <dl id="qi-references" hidden>
          <div id="qi-nowcast" hidden><dt>Monthly nowcast</dt><dd></dd></div>
          <div id="qi-forecast" hidden><dt>3-month forecast</dt><dd></dd></div>
          <div id="qi-implied" hidden><dt>Implied rates (m/m)</dt><dd></dd></div>
        </dl>
        <p id="qi-applied" role="status"></p>
        <div class="qi-key"><span id="qi-index"></span><span>Quarterly averages</span></div>
        <div class="qi-grid qi-averages">
          <div><span id="qi-previous"></span><strong id="qi-prior"></strong></div>
          <div><span id="qi-estimate"></span><strong id="qi-average"></strong></div>
        </div>
        <svg id="qi-levels" role="img"></svg>
        <div class="qi-grid" id="qi-rows"></div>
        <label id="qi-solve-row" hidden>Solve for
          <select id="qi-solve"><option value="equal">Same rate each month</option><option value="final">Final month only</option></select>
        </label>
        <p id="qi-note"></p>
      </div>
      <p id="qi-validation" role="status" hidden></p>
      <details><summary>Calculation &amp; source</summary>
        <p id="qi-methodology"></p>
        <p>Implied rates are equal in months two and three so that, combined with the nowcast, they match the three-month barometer forecast.</p>
        <p>Monthly assumptions compound from the last published index. Q/Q compares the average price index in each quarter. The annualized rate compounds that change over four quarters. Assumptions are illustrative.</p>
      </details>
    </div>`;
  const get=id=>root.querySelector("#qi-"+id);
  const measure=get("measure"),method=get("method"),target=get("target"),unit=get("unit"),solve=get("solve");
  const references=JSON.parse(document.getElementById("inflation-references")?.textContent || "{}");
  measure.value=Object.hasOwn(measures,saved?.measure)?saved.measure:request.measure;
  method.value=saved?.method==="target" || (!saved && request.target!==null)?"target":"months";
  unit.value=(saved ? saved.unit!=="quarterly" : request.annualized)?"annualized":"quarterly";
  target.value=saved ? (Number.isFinite(saved.target)?String(saved.target):"") :
    (request.target===null?"":String(request.target));
  solve.value=saved?.solve==="final"?"final":"equal";
  const scenarios=new Map(Object.entries(saved?.scenarios || {}).filter(([key,rates])=>
    /^(?:headline|core|cpi|core_cpi)Q[1-4] \d{4}$/.test(key) && Array.isArray(rates) &&
    rates.length===3 && rates.every(rate=>rate===null || Number.isFinite(rate))));
  let period,assumptions,lastResult,scale;
  function update() {
    if (!period) return;
    const reverse=method.value==="target",annualized=unit.value==="annualized";
    const lastOnly=solve.value==="final";
    const result=calculate(period,assumptions,{target:reverse?target.valueAsNumber:null,annualized,lastOnly});
    lastResult=result;
    const metric=(key,label)=>`<div><strong>${result?format(result[key])+"%":"—"}</strong><span>${label}</span></div>`;
    get("results").innerHTML=(reverse && !annualized?"":metric("quarterly","Q/Q"))+
      (reverse && annualized?"":metric("annualized","Q/Q annualized"));
    get("rows").querySelectorAll("output").forEach(out=>{
      out.value=result?format(result.rates[Number(out.dataset.index)])+"%":"—";
    });
    get("validation").hidden=Boolean(result);
    get("validation").textContent=result?"":"Enter a valid rate above −100% for each field and check that the target is attainable.";
    const values=result && diagram(period,result);
    get("prior").textContent=values?format(values.prior,3):"—";
    get("average").textContent=values?format(values.average,3):"—";
    get("note").hidden=!values;
    if (!values) {
      get("levels").replaceChildren();
      get("levels").removeAttribute("aria-label");
      return;
    }
    const {months,count,label}=period;
    const first=months[0],priorMonth=names[(names.indexOf(first)+11)%12];
    get("levels").setAttribute("aria-label",[priorMonth,...months].map((m,i)=>m+" "+format(values.points[i],3)).join(", "));
    scale=drawLevels(get("levels"),values,scale);
    const diff=result.annualized-calculate(period,[.2,.2,.2]).annualized;
    const affected=count===0 ? months.join(", ").replace(", "+months[2],", and "+months[2]) : months.slice(count).join(" and ");
    get("note").textContent=reverse ? "Required monthly rates are calculated from your quarterly target." :
      Math.abs(diff)>=.005 ? `Annualized inflation is ${format(Math.abs(diff))} percentage points ${diff>0?"higher":"lower"} than with a 0.20% m/m forecast for each unpublished month.` :
      `Change the ${months[count]} m/m forecast to update ${affected}. Each month counts equally in ${label.slice(0,2)}.`;
  }
  function monthlyReference(month,value,units) {
    const field=get("rows").querySelector(`input[data-month="${month.toISOString().slice(0,7)}"]`);
    const {rate,canApply}=monthlyReferenceRate(value,field);
    const label=`${referenceMonth.format(month)} · ${rate}${units}`;
    const entry=document.createElement(canApply?"button":"span");
    entry.textContent=label;
    if (canApply) {
      entry.type="button";
      entry.setAttribute("aria-label","Use "+label);
      entry.onclick=()=>{
        field.value=rate;
        field.dispatchEvent(new Event("input",{bubbles:true}));
        get("applied").textContent="Applied "+rate+"% to "+referenceMonth.format(month)+".";
      };
    }
    return entry;
  }
  function renderReferences(id) {
    const reference=references[id];
    const nowcast=get("nowcast"),forecast=get("forecast"),impliedRow=get("implied");
    const nowcastMonth=referenceDate(reference?.nowcast),forecastMonth=referenceDate(reference?.forecast);
    nowcast.hidden=!Number.isFinite(nowcastMonth.getTime()) || !Number.isFinite(reference?.nowcast?.value);
    forecast.hidden=!Number.isFinite(forecastMonth.getTime()) || !Number.isFinite(reference?.forecast?.value);
    nowcast.querySelector("dd").replaceChildren(...(nowcast.hidden?[]:[
      monthlyReference(nowcastMonth,reference.nowcast.value,"% m/m")
    ]));
    forecast.querySelector("dd").textContent=forecast.hidden?"":
      `Through ${referenceMonth.format(forecastMonth)} · ${format(reference.forecast.value,1)}% annualized`;
    const implied=impliedMonthlyRates(reference?.nowcast,reference?.forecast);
    impliedRow.hidden=!implied;
    impliedRow.querySelector("dd").replaceChildren(...(implied?[
      monthlyReference(implied.second,implied.rate,"%"),
      monthlyReference(implied.third,implied.rate,"%")
    ]:[]));
    get("references").hidden=nowcast.hidden && forecast.hidden;
  }
  function render() {
    const id=measure.value;
    get("applied").textContent="";
    scale=null;
    lastResult=null;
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
    const first=names.indexOf(period.months[0]);
    const priorMonth=names[(first+11)%12],priorRate=100*(period.levels[2]/period.levels[1]-1);
    get("index").textContent=id.includes("cpi")?"CPI · "+names[(first+9)%12]+" = 100":"PCE price index";
    get("previous").textContent="Q"+(first/3||4)+" average";
    get("estimate").textContent=period.label.slice(0,2)+" estimate";
    get("period").innerHTML=period.label+"<span>"+(reverse?"Inflation target":"Implied inflation")+"</span>";
    get("target-row").hidden=!reverse;
    get("solve-row").hidden=!reverse || period.count===2;
    solve.options[1].textContent=period.months[2]+" only";
    const cell=(month,status,value)=>`<div class="qi-row"><strong>${month.slice(0,3)}</strong><span>${status}</span>${value}</div>`;
    get("rows").innerHTML=cell(priorMonth,"Published","<span>"+format(priorRate)+"%</span>")+period.months.map((name,i)=>{
      const actual=i<period.count;
      const required=!actual && reverse && (solve.value==="equal" || i===2);
      const label=actual?"Published":required?"Required":"Your forecast (m/m)";
      const value=actual?`<span>${format(100*(period.levels[i+3]/period.levels[i+2]-1),2)}%</span>`:
        required?`<output data-index="${i}" aria-label="Required ${name} change"></output>`:
        `<label class="qi-field"><input type="number" step="0.0001" data-index="${i}" data-month="${period.dates[i]}" aria-label="${name} monthly change, percent" value="${inputValue(assumptions[i])}"><span>%</span></label>`;
      return cell(name,label,value);
    }).join("");
    renderReferences(id);
    update();
  }
  get("rows").addEventListener("input",event=>{
    get("applied").textContent="";
    assumptions[Number(event.target.dataset.index)]=event.target.valueAsNumber;
    update();
  });
  target.addEventListener("input",update);
  method.addEventListener("change",()=>{
    if (method.value==="target") {
      target.value=lastResult?format(lastResult[unit.value],4):"";
    } else if (lastResult && period) {
      for (let i=period.count;i<3;i++) assumptions[i]=Number(lastResult.rates[i].toFixed(4));
    }
    render();
  });
  unit.addEventListener("change",()=>{
    if (lastResult) target.value=format(lastResult[unit.value],4);
    update();
  });
  for (const field of [measure,solve]) field.addEventListener("change",render);
  function save() {onChange?.();}
  root.addEventListener("input",save);
  root.addEventListener("change",save);
  get("reset").onclick=()=>{
    if (!period) return;
    scenarios.delete(measure.value+period.label);
    target.value="";
    method.value="months";
    solve.value="equal";
    unit.value="annualized";
    render();
    save();
  };
  get("close").onclick=()=>onClose(true);
  root.addEventListener("keydown",event=>{
    if (event.key==="Escape") {event.preventDefault();onClose(true);}
  });
  render();
  container.append(root);
  const observer=new ResizeObserver(()=>{
    if (lastResult) scale=drawLevels(get("levels"),diagram(period,lastResult),scale);
  });
  observer.observe(get("levels"));
  container.classList.add("show-quarterly-inflation");
  return {
    snapshot() {return {measure:measure.value,method:method.value,unit:unit.value,
      target:target.valueAsNumber,solve:solve.value,scenarios:Object.fromEntries([...scenarios].slice(-16))};},
    refresh(next) {snapshot=next;render();},
    close() {observer.disconnect();root.remove();container.classList.remove("show-quarterly-inflation");}
  };
}
