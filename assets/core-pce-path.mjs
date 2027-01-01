// Use one calibration rule, applied to the selected index's own year-over-year history.
export const measures={core:"Core PCE",headline:"Headline PCE",core_cpi:"Core CPI",cpi:"Headline CPI"};
const pce=["core_goods","housing","pce_nonhousing_services","food","energy"];
const cpi=["cpi_core_goods","cpi_shelter","cpi_services_ex_energy","cpi_food","cpi_energy"];
const nominal=line=>"pce_detail_nominal_"+line;
export const ids=[...Object.keys(measures),...pce,...cpi,...[1,73,153,371,374,375,376].map(nominal)];
const horizons=[6,12,18,24,36,48];
const sum=a=>a.reduce((s,x)=>s+x,0);
const weighted=(rates,w)=>rates.map((x,i)=>x*w[i]);
const mean=(rates,w)=>sum(weighted(rates,w));
const month=(date,n=0)=>{
  const [year,m]=date.split("-").map(Number);
  return new Date(Date.UTC(year,m-1+n,1)).toISOString().slice(0,7);
};
const dateFormat=new Intl.DateTimeFormat("en-US",{month:"short",year:"numeric",timeZone:"UTC"});
const stamp=(date,short=false)=>{
  const text=dateFormat.format(new Date(date+"-01T00:00Z"));
  return short?text.replace(" 20"," ’"):text;
};
const number=(x,d=2)=>Math.abs(x)<.5*10**-d?(0).toFixed(d):x.toFixed(d).replace("-","−");
const pct=(x,d=2)=>number(x,d)+"%";


export function inputs(snapshot,key="core",cpiWeights={}) {
  if (!Object.hasOwn(measures,key)) return null;
  const isCpi=key.endsWith("cpi"),headline=key==="headline" || key==="cpi";
  const series=new Map(snapshot.series.filter(s=>ids.includes(s.id)).map(s=>[s.id,s]));
  const index=series.get(key),date=index?.through;
  if (!date || !/^\d{4}-\d{2}$/.test(date)) return null;
  const rows=(isCpi?cpi:pce).slice(0,headline?5:3).map(id=>series.get(id));
  if (rows.some(r=>!r || r.through<date)) return null;
  const names=["Core goods",isCpi?"Shelter":"Housing","Supercore",...(headline?["Food","Energy"]:[])];
  const pos=new Map(snapshot.dates.map((d,i)=>[d,i]));
  const last=pos.get(date);
  const weightYear=Number(date.slice(0,4))-1;
  let total,amounts;
  if (isCpi) {
    const w=cpiWeights?.[weightYear];
    if (!w) return null;
    total=headline?100:w.cpiCore;
    amounts=[w.core_goods,w.housing,w.services-w.housing,...(headline?[w.food,w.energy]:[])];
  } else {
    const dollars=line=>series.get(nominal(line))?.levels?.[last];
    total=dollars(headline?1:374);
    amounts=[dollars(375),dollars(153),dollars(376)-dollars(153),...(headline?[dollars(73),dollars(371)]:[])];
  }
  if (![total,...amounts].every(x=>Number.isFinite(x)&&x>0) || Math.abs(total-sum(amounts))>.01) return null;
  const weights=amounts.map(x=>x/sum(amounts));
  const ratesAt=(i,rate)=>{
    const values=rows.map(s=>s.rates?.[rate]?.[i]);
    if (!values.every(Number.isFinite)) return null;
    // BLS services less energy includes shelter. Remove its weighted contribution.
    if (isCpi) values[2]+=(values[2]-values[1])*weights[1]/weights[2];
    return values;
  };
  // Select months using the published index, not a reconstruction with today's weights.
  const startYear=1990,endYear=2019;
  const period=startYear+"–"+endYear;
  const selected=snapshot.dates.flatMap((d,i)=>{
    const v=index.rates.year[i];
    return d>=startYear+"-01" && d<=endYear+"-12" && v>=1.8 && v<=2.2?[i]:[];
  });
  if (!selected.length) return null;
  const observations=selected.map(i=>ratesAt(i,"year"));
  if (observations.some(v=>!v)) return null;
  const samples=rows.map((_,j)=>observations.map(v=>v[j]));
  // Interpolate the middle third within months selected by the aggregate.
  const ranges=samples.map(a=>{
    const sorted=a.slice().sort((x,y)=>x-y);
    return [1/3,2/3].map(p=>{
      const rank=(sorted.length-1)*p,i=Math.floor(rank);
      return sorted[i]+(rank-i)*(sorted[Math.ceil(rank)]-sorted[i]);
    });
  });
  const bounds=samples.map(a=>[Math.min(...a),Math.max(...a)]);
  // Shift the three core rates equally. Headline food and energy retain their rounded averages.
  const averages=samples.map((a,i)=>{
    const avg=sum(a)/a.length;
    return i<3?avg:Math.round(10*avg)/10;
  });
  const shift=(2-mean(averages,weights))/sum(weights.slice(0,3));
  const benchmark=averages.map((rate,i)=>i<3?rate+shift:rate);
  const recent=Array.from({length:6},(_,i)=>pos.get(month(date,i-5)));
  const history=recent.map(i=>ratesAt(i,"year"));
  const published=recent.map(i=>index.rates.year[i]);
  if (!history.at(-1) || !Number.isFinite(published.at(-1))) return null;
  const changes=Array.from({length:12},(_,i)=>ratesAt(pos.get(month(date,i-11)),"monthly"));
  const monthly=changes.every(r=>r && r.every(x=>x> -100))?rows.map((_,j)=>changes.map(r=>r[j])):null;
  return {key,names,date,weights,history,published,monthly,benchmark,ranges,bounds,period,count:selected.length,
    weightDate:isCpi?"Dec "+weightYear:stamp(date),isCpi,headline};
}

export function calculate(data,{horizon=12,targets=[],base=false}={}) {
  const {weights:w,history,monthly,benchmark,published}=data;
  const current=history.at(-1);
  // Each category starts at its own benchmark until the user edits that rate.
  const goal=benchmark.map((rate,i)=>Number.isFinite(targets[i])?targets[i]:rate);
  const linear=(i,j)=>current[i]+(goal[i]-current[i])*j/horizon;
  const duration=Math.min(horizon,12);
  const carry=(i,j)=>monthly[i].slice(j).reduce((acc,m)=>acc*(1+m/100),1);
  const pace=base && monthly?goal.map((_,i)=>((1+linear(i,duration)/100)/carry(i,duration))**(1/duration)):null;
  const path=history.slice(),line=published.slice();
  const gap=published.at(-1)-mean(current,w);
  for (let j=1;j<=horizon;j++) {
    const r=j===horizon?goal.slice():goal.map((_,i)=>pace && j<duration?100*(carry(i,j)*pace[i]**j-1):linear(i,j));
    path.push(r);
    // Anchor the line to the published index. The approximation gap closes by the target.
    line.push(mean(r,w)+gap*(1-j/horizon));
  }
  // Retain the 2% reference when the scenario ends at or below it.
  const endpoint=line.at(-1);
  // The category bars omit the initial index gap. Its disappearance contributes -gap.
  const delta=endpoint-published.at(-1);
  const rateChanges=goal.map((rate,i)=>rate-current[i]);
  const changes=weighted(rateChanges,w);
  // Average percentage-point changes across the entire scenario, even when
  // base effects make the first year's path uneven. Round only for display.
  const perYear=change=>change*12/horizon;
  const annualRateChanges=rateChanges.map(perYear);
  const annualContributions=changes.map(perYear);
  const sameEndpoint=pct(endpoint)===pct(published.at(-1));
  const shares=sameEndpoint?null:[...changes,-gap].map(x=>100*x/delta);
  // Equal endpoints can conceal a first-year swing from base effects.
  const flat=sameEndpoint && line.slice(history.length,-1).every(rate=>pct(rate)===pct(endpoint));
  // Use the same precision as the displayed endpoint and target gap.
  const aboveTarget=Number(endpoint.toFixed(2))>2;
  const mix=aboveTarget?goal:benchmark;
  const mixLabel=(aboveTarget?pct(endpoint):"2.0%")+" mix";
  return {...data,current,goal,path,line,mix,mixLabel,now:history.length-1,
    delta,changes,adjustment:-gap,shares,flat,annualRateChanges,annualContributions,annualAdjustment:perYear(-gap),
    end:month(data.date,horizon),horizon};
}

// Extend the slider for typed rates without moving its endpoints during a drag.
export function sliderBounds([low,high],benchmark,value) {
  return [Math.min(low,benchmark,value),Math.max(high,benchmark,value)];
}

const square=i=>'<span class="cp-dot cp-'+i+'" aria-hidden="true"></span>';
const row=(name,values)=>'<tr><th scope="row">'+name+'</th>'+values.map(x=>'<td>'+x+'</td>').join("")+'</tr>';
function plot(svg,model) {
  const {path,mix,mixLabel,now,weights:w,date,horizon,line:totals,names,key}=model;
  const W=Math.round(svg.clientWidth);
  if (!W) return;
  const small=W<510,H=small?254:322,L=29,R=small?74:98,T=35,B=H-34;
  const gap=(W-L-R)/path.length,sw=gap*.82,split=L+(now+1)*gap,final=W-R;
  const x=j=>L+(j+.5)*gap,xb=W-R*.45;
  const values=path.concat([mix]).map(r=>r?weighted(r,w):null);
  const positive=v=>v?sum(v.map(x=>Math.max(0,x))):0;
  const hi=Math.max(4,Math.ceil(Math.max(...values.map(positive),...totals.filter(Number.isFinite))+.1));
  const lo=Math.min(-.13,...values.filter(Boolean).map(v=>sum(v.map(x=>Math.min(0,x)))));
  const y=n=>T+(B-T)*(hi-n)/(hi-lo);
  const text=(px,py,t,anchor="middle",bold=false,id="")=>`<text ${id?`id="${id}" `:""}x="${px}" y="${py}" text-anchor="${anchor}" ${bold?'class="cp-bold"':""}>${t}</text>`;
  const line=(a,b,c,d,cls="")=>`<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" class="${cls}"/>`;
  svg.setAttribute("viewBox","0 0 "+W+" "+H);
  svg.setAttribute("height",H);
  svg.setAttribute("aria-label",measures[key]+" inflation from "+pct(totals[now])+" in "+stamp(date)+" to "+pct(totals.at(-1))+" in "+stamp(model.end)+". Bars show contributions in percentage points.");
  let html=text((L+split)/2,17,split-L<50?"Past":"History")+
    text((split+final)/2,17,"Scenario","middle",true)+text(xb,17,mixLabel,"middle",true,"cp-mix-label");
  html+=`<rect x="${split}" y="25" width="${horizon*gap}" height="${B-16}" class="cp-shade"/>`;
  for(let t=Math.ceil(lo);t<=hi;t++)html+=text(L-7,y(t)+4,t,"end")+line(L,y(t),W-2,y(t),t===0?"cp-zero":"");
  const tight=x(now)-L<53;
  html+=line(split,tight?y(totals[now])-4:25,split,B+8,"cp-divider")+line(final+gap*.25,25,final+gap*.25,B+8);
  values.forEach((v,j)=>{
    const ref=j===path.length,pos=ref?xb:x(j),width=ref?Math.min(Math.max(2*sw,20),R*.45):sw;
    if (!v) {
      html+=text(pos,y(0)-8,"–");
      return;
    }
    const description=(ref?mixLabel:stamp(month(date,j-now)))+" · "+pct(ref?sum(v):totals[j])+" | "+names.map((label,i)=>label+" "+number(v[i])+" pp").join(" · ");
    let above=0,below=0;
    html+='<g data-index="'+j+'" aria-label="'+description+'">';
    for(const i of (model.headline?[0,1,3,4,2]:[0,1,2])){
      const amount=v[i];
      const start=amount>=0?above:below;
      if (amount>=0) above+=amount; else below+=amount;
      html+=`<rect class="cp-${i}" x="${pos-width/2}" y="${y(Math.max(start,start+amount))}" width="${width}" height="${Math.abs(y(0)-y(amount))}"/>`;
    }
    html+='</g>';
  });
  html+=line(L,y(2),W-2,y(2),"cp-goal");
  // Missing 12-month observations stay blank, including October 2026 for CPI.
  let run=[];
  for (let i=0;i<=totals.length;i++) {
    if (Number.isFinite(totals[i])) run.push(x(i)+","+y(totals[i]));
    else if (run.length) {
      html+='<polyline points="'+run.join(" ")+'"/>';
      run=[];
    }
  }
  const last=path.length-1;
  for (const j of [now,last]) {
    const val=totals[j],px=x(j),center=j===now && tight;
    const count=Math.ceil((center?26:52)/gap);
    const top=Math.max(val,...values.slice(Math.max(0,j-count),Math.min(path.length,j+1+(center?count:0))).map(positive));
    html+=`<circle cx="${px}" cy="${y(val)}" r="3"/>`+text(px,y(top)-10,pct(val),center?"middle":"end",true,j===last?"cp-target":"");
  }
  const interval=horizon<=6?3:horizon<=18?6:12;
  const step=interval*gap>=(small?54:78)?interval:horizon/2;
  for(let j=now;j<=last;j+=step)html+=text(x(j),H-11,stamp(month(date,j-now),small));
  if (!small && x(now)-x(0)>72)html+=text(x(0),H-11,stamp(month(date,-now),true));
  svg.innerHTML=html;
  return {
    at(px){return px>=final?path.length:Math.max(0,Math.floor((px-L)/gap));},
    center(j){return j===path.length?xb:x(j);}
  };
}
const choice=key=>`<label><span id="cp-${key}-name"></span><span class="calc-phone" aria-hidden="true">${key==="measure"?"Measure":"Time to target"}</span><select id="cp-${key}"></select></label>`;
export function mount(container,snapshot,request,onClose,{saved,onChange}={}) {
  const root=document.createElement("section");
  root.id="core-pce-path";
  root.setAttribute("aria-labelledby","cp-title");
  root.innerHTML=`
    <header><h3 id="cp-title">Inflation path to 2% calculator</h3><button type="button" id="cp-close">Back to chart</button></header>
    <p id="cp-intro-text">Assess how each category could help inflation reach the 2% target.</p>
    <p id="cp-error" role="status" hidden>The selected index is missing rates or weights for this release.</p>
    <div class="cp-controls cp-intro">${choice("measure")}${choice("horizon")}</div>
    <div id="cp-main">
      <div id="cp-summary" aria-live="polite" aria-atomic="true"><strong id="cp-result"></strong></div>
      <div class="cp-key" id="cp-key"></div>
      <div id="cp-plot">
        <svg id="cp-chart" role="img"></svg>
        <button type="button" id="cp-inspect" aria-controls="cp-tip" aria-expanded="false"
          aria-label="Inspect bars. Use the arrow keys to change months and Escape to dismiss."></button>
        <div id="cp-tip" hidden>
          <div class="cp-tip-heading"><strong id="cp-when"></strong><strong id="cp-total"></strong></div>
          <table aria-label="Inflation by category">
            <thead><tr><th>Category</th><th>Weight</th><th>Rate</th><th>Contrib. (pp)</th></tr></thead>
            <tbody id="cp-rows"></tbody>
          </table>
        </div>
      </div>
      <div class="cp-caption" id="cp-caption"></div>
      <div class="cp-actions">
        <details id="cp-settings">
          <summary>Set inflation targets by category</summary>
          <p id="cp-range-note" class="cp-caption"></p>
          <div id="cp-editor-result">
            <span id="cp-end-date"></span><strong id="cp-end-rate"></strong><span id="cp-end-gap"></span>
          </div>
          <div id="cp-sliders"></div>
          <div class="cp-settings-footer">
            <div class="cp-base-option">
              <label class="cp-option"><input type="checkbox" id="cp-base"> Show first-year base effects</label>
              <button type="button" id="cp-base-help" aria-label="What are base effects?" aria-describedby="cp-base-tip"
                aria-controls="cp-base-tip" aria-expanded="false"><span aria-hidden="true">?</span></button>
            </div>
            <div id="cp-base-tip" role="tooltip" hidden>Includes how last year’s price changes affect 12-month inflation</div>
            <button type="button" id="cp-reset">Reset to 2%</button>
          </div>
        </details>
        <details id="cp-break">
          <summary id="cp-break-title"></summary>
          <table id="cp-breakdown" aria-labelledby="cp-break-title">
            <thead><tr>
              <th scope="col">Category</th>
              <th scope="col">Current Rate</th>
              <th scope="col" id="cp-final-rate"></th>
              <th scope="col" title="Average change in the inflation rate, in percentage points per year">Δ Rate (pp/yr)</th>
              <th scope="col">Δ Contribution (pp)</th>
              <th scope="col" title="Average change in the contribution, in percentage points per year">Δ Contribution (pp/yr)</th>
              <th scope="col" id="cp-share-title"></th>
            </tr></thead>
            <tbody id="cp-changes"></tbody>
            <tfoot id="cp-reconciliation"></tfoot>
          </table>
          <table id="cp-contributions" aria-label="Changes in contributions to inflation">
            <thead><tr>
              <th scope="col">Category</th>
              <th scope="col">Δ Contrib. (pp)</th>
              <th scope="col">Δ Contrib. (pp/yr)</th>
              <th scope="col" id="cp-mobile-share"></th>
            </tr></thead>
            <tbody id="cp-mobile-changes"></tbody>
            <tfoot id="cp-mobile-reconciliation"></tfoot>
          </table>
          <div id="cp-adjustment-note" class="cp-caption">The adjustment closes the gap between published inflation and the weighted category rates.</div>
        </details>
      </div>
      <div id="cp-source" class="cp-caption"></div>
    </div>`;
  const get=key=>root.querySelector("#cp-"+key);
  const options=(key,items,selected)=>{
    const field=get(key);
    field.replaceChildren(...items.map(([id,label])=>new Option(label,id)));
    if (items.some(([id])=>String(id)===String(selected))) field.value=selected;
  };
  let data,model,layout,active=-1;
  let targets=[];
  const settings=()=>({measure:get("measure").value,horizon:get("horizon").value,
    base:get("base").checked,targets:targets.slice()});
  get("measure-name").textContent="Inflation measure";
  get("horizon-name").textContent="Hypothetical time to reach target";
  const plotBox=get("plot"),inspect=get("inspect"),tip=get("tip");
  function dismiss(){
    if (active<0) return;
    get("chart").querySelector(".cp-active")?.classList.remove("cp-active");
    inspect.setAttribute("aria-expanded","false");
    inspect.removeAttribute("aria-describedby");
    tip.hidden=true;
    active=-1;
  }
  function showBar(j){
    if (!model || !layout || j===active) return;
    dismiss();
    const {path,mix,mixLabel,weights:w,names,date,now,line,key}=model;
    const ref=j===path.length;
    const rates=ref?mix:path[j];
    if (!rates) return;
    active=j;
    get("chart").querySelector('[data-index="'+j+'"]').classList.add("cp-active");
    const when=ref?mixLabel:stamp(month(date,j-now));
    get("when").textContent=when;
    get("total").textContent=measures[key]+" "+pct(ref?mean(rates,w):line[j]);
    get("rows").innerHTML=names.map((n,i)=>row(square(i)+n,[pct(w[i]*100,1),pct(rates[i]),number(rates[i]*w[i])])).join("");
    tip.hidden=false;
    inspect.setAttribute("aria-expanded","true");
    inspect.setAttribute("aria-describedby","cp-tip");
    const width=plotBox.clientWidth,x=layout.center(j),tw=tip.offsetWidth;
    const room=width-tw;
    const offset=x>width/2?x-tw-16:x+16;
    const beside=offset>=0 && offset<=room;
    tip.style.left=Math.max(0,Math.min(room,offset))+"px";
    const above=plotBox.getBoundingClientRect().top>tip.offsetHeight+6;
    tip.style.top=(beside?24:above?-tip.offsetHeight-4:plotBox.clientHeight+4)+"px";
  }
  function point(e){
    if (layout) showBar(layout.at(e.clientX-inspect.getBoundingClientRect().left));
  }
  inspect.onpointermove=e=>{if (e.pointerType!=="touch") point(e);};
  inspect.onpointerleave=e=>{if (e.pointerType!=="touch") dismiss();};
  inspect.onclick=e=>{
    if (!layout) return;
    if (e.detail===0) showBar(active>=0?active:model.now);
    else if (e.pointerType==="touch" && active===layout.at(e.clientX-inspect.getBoundingClientRect().left)) dismiss();
    else point(e);
  };
  inspect.onfocus=()=>{if (inspect.matches(":focus-visible") && model) showBar(model.now);};
  inspect.onblur=dismiss;
  const help=get("base-help"),baseTip=get("base-tip");
  let pinned=false;
  function showHelp(open,pin=false) {
    pinned=open && pin;
    baseTip.hidden=!open;
    help.setAttribute("aria-expanded",String(open));
  }
  help.onpointerenter=e=>{if (e.pointerType==="mouse" && !pinned) showHelp(true);};
  help.onpointerleave=e=>{if (!pinned && !baseTip.contains(e.relatedTarget)) showHelp(false);};
  baseTip.onpointerleave=()=>{if (!pinned) showHelp(false);};
  help.onfocus=()=>{if (help.matches(":focus-visible")) showHelp(true);};
  help.onclick=()=>showHelp(!pinned,true);
  help.onblur=()=>showHelp(false);
  help.onkeydown=e=>{
    if (e.key==="Escape" && !baseTip.hidden) {e.stopPropagation();showHelp(false);}
  };
  const outside=e=>{
    if (e.target!==inspect) dismiss();
    if (!baseTip.hidden && !help.contains(e.target) && !baseTip.contains(e.target)) showHelp(false);
  };
  document.addEventListener("pointerdown",outside,true);
  inspect.onkeydown=e=>{
    if (!model) return;
    if (e.key==="Escape" && active>=0) {e.stopPropagation();dismiss();return;}
    const limit=model.path.length;
    const step=e.key==="ArrowLeft"?-1:e.key==="ArrowRight"?1:0;
    if (!step && e.key!=="Home" && e.key!=="End") return;
    e.preventDefault();
    let j=step?(active<0?model.now:active)+step:e.key==="Home"?0:limit;
    while (j>=0 && j<limit && !model.path[j]) j+=step||1;
    if (j>=0 && j<=limit) showBar(j);
  };
  function resize() {
    dismiss();
    layout=model && plot(get("chart"),model);
  }
  const list=new Intl.ListFormat("en-US");
  const cents=x=>Number(x.toFixed(2));
  function editorResult(rate) {
    const gap=cents(rate)-2;
    get("end-date").textContent=stamp(model.end);
    get("end-rate").textContent=pct(rate);
    get("end-gap").textContent=gap===0?"At 2% target":
      number(Math.abs(gap))+" pp "+(gap>0?"above":"below")+" 2%";
  }
  let scales;
  function sliders() {
    scales=data.ranges.map(range=>range.map(cents));
    get("sliders").innerHTML=data.names.map((name,i)=>{
      const [low,high]=scales[i];
      return `<div class="cp-slider">
        <div class="cp-label"><label for="cp-range-${i}">${square(i)}${name}</label>
          <label class="cp-value"><input id="cp-value-${i}" type="number" aria-label="${name} inflation in percent" aria-describedby="cp-outside-${i}" step="0.01" data-rate="${i}">%</label>
        </div>
        <div class="cp-limits" id="cp-limits-${i}"><span>${pct(low)}</span><span>${pct(high)}</span></div>
        <input type="range" id="cp-range-${i}" min="${low}" max="${high}" step="0.01" data-rate="${i}"
          aria-describedby="cp-range-note cp-limits-${i}">
        <div class="cp-outside" id="cp-outside-${i}" role="status" hidden></div>
      </div>`;
    }).join("");
  }
  function render(rates=targets,editing=null) {
    if (!data) return;
    const horizon=+get("horizon").value;
    model=calculate(data,{horizon,targets:rates,base:get("base").checked});
    const {current,benchmark,goal,date,names,key,headline,isCpi,count}=model;
    const name=measures[key],order=headline?[2,4,3,1,0]:[2,1,0];
    get("key").innerHTML='<span>━ '+name+' (%)</span>'+order.map(i=>"<span>"+square(i)+names[i]+"</span>").join("");
    names.forEach((_,i)=>{
      const slider=get("range-"+i),entry=get("value-"+i);
      const value=cents(goal[i]),defaultRate=cents(benchmark[i]);
      const [lo,hi]=data.ranges[i].map(cents);
      // A partial number can extend the preview, but only committed edits widen the scale.
      const scale=sliderBounds(scales[i],defaultRate,value);
      if (entry!==editing) scales[i]=scale;
      [slider.min,slider.max]=scale;
      const limits=get("limits-"+i);
      limits.firstElementChild.textContent=pct(scale[0]);
      limits.lastElementChild.textContent=pct(scale[1]);
      slider.disabled=slider.min===slider.max;
      slider.value=value;
      slider.setAttribute("aria-valuetext",pct(value));
      const [min,max]=data.bounds[i];
      entry.min=Math.min(cents(min),cents(current[i]),cents(benchmark[i]));
      entry.max=Math.max(cents(max),cents(current[i]),cents(benchmark[i]));
      if (entry!==editing && (entry.valueAsNumber!==value || document.activeElement!==entry)) entry.value=value.toFixed(2);
      const outside=get("outside-"+i);
      outside.hidden=scale[0]===lo && scale[1]===hi;
      const status=value<lo?"Below range":value>hi?"Above range":"Historical range";
      outside.textContent=outside.hidden?"":status+" ("+pct(lo)+" to "+pct(hi)+")";
    });
    const {delta,changes,adjustment,shares,annualRateChanges,annualContributions,annualAdjustment}=model;
    const from=pct(model.line[model.now]),to=pct(model.line.at(-1));
    const unchanged=!shares;
    const move=model.flat?"stays at "+to+" through ":unchanged?"returns to "+to+" by ":
      (delta<0?"falls":"rises")+" from "+from+" to "+to+" by ";
    get("result").textContent=name+" inflation "+move+stamp(model.end)+".";
    editorResult(model.line.at(-1));
    const missing=model.history.flatMap((r,i)=>r?[]:[stamp(month(date,i-model.now))]);
    get("caption").hidden=!missing.length;
    get("caption").textContent=missing.length?"No annual reading for "+list.format(missing)+".":"";
    const label=name[0].toLowerCase()+name.slice(1);
    get("range-note").textContent=`Range for each category covers the middle third of rates in the ${count} months when ${label} inflation was 1.8%–2.2% (${model.period}).`;
    const endpoint=to==="2.00%"?"2%":to;
    get("break-title").textContent=model.flat?"What keeps inflation at "+endpoint+"?":
      unchanged?"What brings inflation back to "+endpoint+"?":
      "What brings inflation "+(delta<0?"down":"up")+" to "+endpoint+"?";
    get("final-rate").textContent=stamp(model.end)+" Rate";
    get("mobile-share").textContent=get("share-title").textContent=unchanged?"Share":delta<0?"Share of decline":"Share of increase";
    const share=i=>shares?pct(shares[i],1):"—";
    const contributions=changes.map((change,i)=>[number(change),number(annualContributions[i]),share(i)]);
    get("changes").innerHTML=names.map((n,i)=>
      row(square(i)+n,[pct(current[i]),pct(goal[i]),number(annualRateChanges[i]),...contributions[i]])
    ).join("");
    get("mobile-changes").innerHTML=names.map((n,i)=>row(square(i)+n,contributions[i])).join("");
    const gap=[number(adjustment),number(annualAdjustment),share(names.length)];
    const hideGap=gap[0]==="0.00" && gap[1]==="0.00" && (unchanged || gap[2]==="0.0%");
    get("adjustment-note").hidden=hideGap;
    for (const key of ["reconciliation","mobile-reconciliation"]) {
      const footer=get(key);
      footer.innerHTML=row("Index gap adjustment",gap);
      footer.querySelector("th").colSpan=key==="reconciliation"?4:1;
      footer.hidden=hideGap;
    }
    get("source").innerHTML=isCpi?
      '<a href="https://www.bls.gov/cpi/data.htm" target="_blank" rel="noopener">BLS prices</a> · <a href="https://www.bls.gov/cpi/tables/relative-importance/" target="_blank" rel="noopener">CPI weights</a>':
      '<a href="https://www.bea.gov/itable/national-gdp-and-personal-income" target="_blank" rel="noopener">BEA prices</a> · <a href="https://apps.bea.gov/iTable/?categories=underlying&amp;isuri=1&amp;nipa_table_list=2017&amp;reqid=19&amp;step=3" target="_blank" rel="noopener">PCE spending</a>';
    resize();
  }
  function refresh(next,prefs=settings()) {
    snapshot=next;
    options("measure",Object.entries(measures),prefs.measure || request.measure || "core");
    const key=get("measure").value;
    data=request.preparedInputs?.()?.inputs[key] || inputs(snapshot,key,request.cpiWeights);
    get("error").hidden=Boolean(data);
    get("main").hidden=!data;
    get("horizon").disabled=!data;
    if (!data) {model=null;dismiss();return;}
    options("horizon",horizons.map(h=>[h,h+" months · "+stamp(month(data.date,h))]),prefs.horizon||12);
    get("base").disabled=!data.monthly;
    get("base").checked=Boolean(data.monthly && prefs.base===true);
    sliders();
    targets=data.names.map((_,i)=>{
      const v=Array.isArray(prefs.targets)?prefs.targets[i]:null;
      if (!Number.isFinite(v) || cents(v)===cents(data.benchmark[i])) return null;
      const [lo,hi]=data.bounds[i],current=data.history.at(-1)[i];
      return v>=Math.min(cents(lo),cents(current))-.005 && v<=Math.max(cents(hi),cents(current))+.005?v:null;
    });
    render();
  }
  get("close").onclick=()=>onClose(true);
  root.onkeydown=e=>{if(e.key==="Escape"){e.preventDefault();onClose(true);}};
  const changeRate=(field,preview=false)=>{
    const i=Number(field.dataset.rate),value=field.valueAsNumber;
    const valid=field.validity.valid && Number.isFinite(value);
    // Preview the entire scenario while typing. Invalid drafts retain the last committed rates.
    const rates=preview?targets.slice():targets;
    if (valid) rates[i]=value===cents(model.benchmark[i])?null:value;
    render(rates,preview?field:null);
    return valid;
  };
  get("sliders").oninput=e=>changeRate(e.target,e.target.type==="number");
  get("sliders").onfocusout=e=>{
    const field=e.target;
    if (field.type==="number") field.value=model.goal[+field.dataset.rate].toFixed(2);
  };
  get("reset").onclick=()=>{
    targets=[];
    sliders();
    get("base").checked=false;
    render();
    onChange?.();
  };
  root.onchange=e=>{
    if (e.target===get("measure")) {
      const {measure,horizon,base}=settings();
      refresh(snapshot,{measure,horizon,base});
    } else if (e.target.dataset.rate!==undefined) {
      if (!changeRate(e.target)) {
        const field=e.target,i=+field.dataset.rate;
        const warning=get("outside-"+i);
        field.value=model.goal[i].toFixed(2);
        warning.textContent=`Not applied. Enter ${field.min}% to ${field.max}% with up to two decimals.`;
        warning.hidden=false;
        return;
      }
    } else render();
    onChange?.();
  };
  refresh(snapshot,saved||{});
  for (const id of ["settings","break"]) {
    get(id).open=saved?.panels?.[id]===true;
    get(id).ontoggle=()=>onChange?.();
  }
  container.append(root);
  container.classList.add("show-core-pce-path");
  resize();
  // Rotation can change the plot height. Redraw outside the resize callback.
  let frame;
  const observer=new ResizeObserver(()=>{
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(resize);
  });
  observer.observe(get("main"));
  return {ids,preparedInputs:request.preparedInputs,
    refresh(next,{cpiWeights}={}) {
      request={...request,cpiWeights};
      refresh(next);
    },
    snapshot:()=>({type:"corePcePath",...settings(),
      panels:{settings:get("settings").open,break:get("break").open}}),
    close(){document.removeEventListener("pointerdown",outside,true);observer.disconnect();cancelAnimationFrame(frame);root.remove();container.classList.remove("show-core-pce-path");}};
}
