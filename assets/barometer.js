/* Compact inflation/activity dials with responsive, accessible history charts. */
(() => {
  "use strict";
  const tenth = new Intl.NumberFormat("en-US", {
    minimumFractionDigits:1, maximumFractionDigits:1, useGrouping:false, signDisplay:"negative"
  }).format;
  const hundredth = new Intl.NumberFormat("en-US", {
    minimumFractionDigits:2, maximumFractionDigits:2, useGrouping:false, signDisplay:"negative"
  }).format;
  const selector = document.getElementById?.("inflation-measure");
  const initialManifests = JSON.parse(document.getElementById?.("packaged-dashboard-manifests")?.textContent || "{}");
  function publishImportance(root, scores) {
    root.indicatorWeights = scores;
    if (document.getElementById?.("heatmap-sort")?.value === "importance")
      document.dispatchEvent(new Event("barometer-importance"));
  }
  const selectedMeasure = () => selector?.value || "headline";
  const measureName = () => selector?.selectedOptions[0]?.textContent || "Headline PCE";
  const inflationReference = (monthly=false) =>
    "2% " + (monthly ? "annual " : "") + (selectedMeasure() === "headline" ? "target" : "reference");
  // Older cached histories have only the compounded annual rate.
  const monthlyRate = annual => 100*Math.expm1(Math.log1p(annual/100)/12);
  function monthlyHistory(rows) {
    const target = monthlyRate(2);
    // Let renderHistory fill interior gaps between actual readings.
    const history = rows.map(row=>({
      date:row.date,
      value:row.monthly ?? (Number.isFinite(row.value) ? monthlyRate(row.value) : null)
    })).filter(row=>Number.isFinite(row.value));
    // Center the reference line on the monthly equivalent of 2% and include every peak.
    const span = Math.max(.5,...history.map(row=>Math.abs(row.value-target)));
    return history.map(row=>({...row,position:.5+(row.value-target)/(2*span)}));
  }
  const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
  const formatMonth = (month, style = "short") => new Intl.DateTimeFormat("en-US", {
    month:style, year:"numeric", timeZone:"UTC"
  }).format(new Date(month + "-01T00:00:00Z"));
  function forecastPeriod(asOf,end,compact=false) {
    // The forecast starts the month after the last observed price index.
    const [year,month]=asOf.split("-").map(Number);
    const start=new Date(Date.UTC(year,month,1)).toISOString().slice(0,7);
    if (compact && start.slice(0,4)===end.slice(0,4))
      return formatMonth(start).split(" ")[0]+"–"+formatMonth(end);
    return formatMonth(start)+" – "+formatMonth(end);
  }
  // The two headline forecasts and the other measures share a data version.
  // Reuse requests within that release only. Failed loads can always be retried.
  const files = new Map();
  let detailsFile, detailsChecked=0;
  // A new nowcast asset can arrive independently of the forward forecast version.
  // All three inflation dials share the same event and one details request.
  let inflationRelease;
  function onInflationUpdate(notify) {
    window.addEventListener("inflation-data-updated",({detail})=>{
      if (inflationRelease!==detail) {
        inflationRelease=detail;
        detailsFile=null;
      }
      return notify(detail);
    });
  }
  function readDetails() {
    // Republishing may restore history without changing a single dial value.
    // Share the fetch across the dials, then revalidate on a later opening.
    if (!detailsFile || Date.now()-detailsChecked>60000) {
      detailsFile=null;
      detailsChecked=Date.now();
    }
    if (!detailsFile) {
      const request=window.DashboardData.download("assets/dial-details.json","no-store");
      detailsFile=request;
      request.catch(()=>{if (detailsFile===request) detailsFile=null;});
    }
    return detailsFile;
  }
  const publicationDay=new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",month:"short",day:"numeric"});
  const publicationTime=new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",hour:"numeric",minute:"2-digit"});
  const releaseDay=date=>new Date(date+"T12:00:00Z");
  function changeDigits(a,b,digits) {
    if (a===b) return digits;
    while (digits<6 && (Number((b-a).toFixed(digits))===0 || a.toFixed(digits)===b.toFixed(digits))) digits++;
    return digits;
  }
  // Use the same decimal rounding for the printed amounts and their sum.
  // Update endpoints are published to six places. Never balance a difference
  // by changing an individual contribution.
  const movementFormats=Array.from({length:7},(_,digits)=>new Intl.NumberFormat("en-US",{
    minimumFractionDigits:digits,maximumFractionDigits:digits,useGrouping:false
  }).format);
  function movementPrecision(delta,drivers,minimum,monthly) {
    const total=drivers.reduce((sum,[,effect])=>sum+effect,0);
    // Rounding both endpoints can introduce at most one unit in the last place.
    const unexplained=Math.abs(total-delta)>1e-6+1e-12;
    for (let digits=minimum;digits<=6;digits++) {
      const format=movementFormats[digits];
      const units=value=>Number(format(value).replace(".",""));
      let sum=0,hidden=0,hiddenCount=0;
      for (const [,effect] of drivers) {
        const rounded=units(effect);
        sum+=rounded;
        if (effect && !rounded) {
          hidden+=effect;
          hiddenCount++;
        }
      }
      const change=units(delta);
      // Several tiny effects can be material together. Prefer showing them
      // individually, then group only those below the six-place limit.
      if (digits<6 && (unexplained || !change || change!==sum || units(hidden) || (monthly && hiddenCount))) continue;
      const combined=units(hidden)/10**digits;
      return {digits,combined,difference:(change-sum-units(hidden))/10**digits,unexplained};
    }
  }
  function isRecalculated(row,stamp) {
    return Boolean(row.recalculatedThrough) && Date.parse(stamp)<=Date.parse(row.recalculatedThrough);
  }
  // Plot comparable data updates for the same forecast period.
  function renderUpdates(host,row,points,monthly,selectedStamp,onSelect) {
    const dates=points.map(([stamp])=>Date.parse(stamp));
    const values=points.map(([,value])=>value);
    const last=points.length-1;
    const recalculated=points.map(([stamp])=>isRecalculated(row,stamp));
    if (last<1) {
      const status=monthly && !recalculated[0] && !row.dataComparison ? " · Published" : "";
      host.textContent=last===0 ? "Tracking since "+publicationDay.format(dates[0])+status : "No earlier estimates yet.";
      return;
    }
    const lo=Math.min(...values),hi=Math.max(...values);
    const {levelDigits}=row;
    // When the rates round to the same label, show the revision in percentage points.
    const relative=lo!==hi && (monthly ? hundredth(lo)===hundredth(hi) :
      levelDigits!==undefined && lo.toFixed(levelDigits)===hi.toFixed(levelDigits));
    const middle=(lo+hi)/2;
    let digits=row.unit==="k"?1:row.unit==="V/U"||(hi!==lo && hi-lo<.01)?3:2;
    if (row.unit==="V/U" || relative)
      digits=Math.max(changeDigits(lo,middle,digits),changeDigits(middle,hi,digits));
    if (relative && hi-lo<.01) digits=Math.max(4,digits);
    // Reserve space for the minus sign even on six-place revisions.
    const left=relative ? 70+6*Math.max(0,digits-4) : 54;
    const suffix=row.unit==="pp"?"%":row.unit==="k"?"k":"";
    const fixed=(n,precision)=>Number(n.toFixed(precision)).toFixed(precision).replace("-","−");
    const axis=value=>relative ? fixed(value-values[0],digits)+" pp"
      : monthly ? hundredth(value).replace("-","−")+suffix : fixed(value,levelDigits ?? digits)+suffix;
    const duration=dates[last]-dates[0];
    const y=v=>hi===lo?56:96-80*(v-lo)/(hi-lo);
    // Closely timed releases can share a screen pixel. In that case use
    // update order for the whole axis, with labels at actual observations.
    const width=286-left;
    const crowded=duration===0 || dates.some((t,i)=>{
      // A reversal can land on an earlier dot even when the last move was large.
      for (let j=i-1;j>=0;j--) {
        const dx=width*(t-dates[j])/duration;
        if (dx>=10) break;
        if (Math.hypot(dx,y(values[i])-y(values[j]))<10) return true;
      }
      return false;
    });
    const x=i=>left+width*(crowded?i/last:(dates[i]-dates[0])/duration);
    const days=dates.map(t=>publicationDay.format(t));
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 300 124");
    svg.setAttribute("tabindex","0");
    svg.setAttribute("role","slider");
    svg.setAttribute("aria-label",relative?"Forecast changes since "+publicationDay.format(dates[0]):"Forecast by update date");
    svg.setAttribute("aria-description","Select a point to see what changed since the previous update. Use the arrow keys and Enter to open the explanation.");
    svg.setAttribute("aria-valuemin","0");
    svg.setAttribute("aria-valuemax",last);
    const draw=(tag,attrs,content)=>{
      const el=document.createElementNS(svg.namespaceURI,tag);
      for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
      if (content!==undefined) el.textContent=content;
      svg.append(el);
      return el;
    };
    const labels=new Set();
    for (const value of [hi,middle,lo]) {
      const label=axis(value);
      if (labels.has(label)) continue;
      labels.add(label);
      draw("line",{x1:left,x2:286,y1:y(value),y2:y(value),stroke:"#d7e1e7"});
      draw("text",{x:left-7,y:y(value)+4,"text-anchor":"end"},label);
    }
    const firstDay=days[0], lastDay=days[last];
    if (firstDay===lastDay) draw("text",{x:170,y:118,"text-anchor":"middle"},firstDay);
    else {
      draw("text",{x:left,y:118,"text-anchor":"start"},firstDay);
      draw("text",{x:286,y:118,"text-anchor":"end"},lastDay);
      if (points.length>2 && duration>4*86400000) {
        const mid=Math.round(last/2);
        const label=crowded?days[mid]:publicationDay.format(dates[0]+duration/2);
        if (label!==firstDay && label!==lastDay)
          draw("text",{x:crowded?x(mid):170,y:118,"text-anchor":"middle"},label);
      }
    }
    const replays=row.dataComparison?.points?.length || (row.dataComparison?.drivers?1:0);
    const plotLine=(start,end,estimate=false)=>draw("polyline",{
      points:values.slice(start,end).map((v,i)=>x(start+i)+","+y(v)).join(" "),
      fill:"none",stroke:"currentColor","stroke-width":2.2,"stroke-linejoin":"round","stroke-linecap":"round",
      ...(estimate?{"stroke-dasharray":"4 3"}:{})
    });
    if (replays) {
      plotLine(0,replays+1,true);
      if (last>replays) plotLine(replays,points.length);
    } else plotLine(0,points.length);
    for (const i of dates.keys()) draw("circle",{
      cx:x(i),cy:y(values[i]),r:2.8,"data-update-index":i,
      ...(recalculated[i]?{fill:"white",stroke:"currentColor","stroke-width":1.5}:{fill:"currentColor"})
    });
    const marker=draw("circle",{r:4.6,fill:"currentColor",stroke:"white","stroke-width":1.6});
    const caption=document.createElement("div");
    caption.className="dial-stat";
    const date=document.createElement("span"),value=document.createElement("strong");
    caption.append(date,value);
    host.replaceChildren(svg,caption);
    if (recalculated.includes(true) && recalculated.includes(false))
      host.append("Filled circles mark published forecasts.");
    let active=last;
    function show(i) {
      active=Math.max(0,Math.min(last,i));
      const t=dates[active];
      const status=active<replays?"estimate":recalculated[active] || row.dataComparison?"":"Published";
      const intraday=days[active]===days[active-1] || days[active]===days[active+1];
      date.textContent=days[active]+(intraday?" "+publicationTime.format(t)+" PT":"")+(status?" · "+status:"");
      marker.setAttribute("fill",recalculated[active]?"white":"currentColor");
      marker.setAttribute("stroke",recalculated[active]?"currentColor":"white");
      value.textContent=(monthly?hundredth:tenth)(values[active]).replace("-","−")+suffix+(monthly?" m/m":row.unit==="V/U"?" V/U":"");
      marker.setAttribute("cx",x(active));
      marker.setAttribute("cy",y(values[active]));
      svg.setAttribute("aria-valuenow",active);
      svg.setAttribute("aria-valuetext",date.textContent+", "+value.textContent);
    }
    let pinned=points.findIndex(([stamp])=>stamp===selectedStamp);
    function select(index,open) {
      show(index);
      pinned=active;
      onSelect(points[active][0],open);
    }
    function inspect(event) {
      const {x:px,y:py}=new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse());
      // Use the same horizontal positions for drawing and hit testing.
      let nearest=0,distance=Infinity,dot=-1,radius=12;
      values.forEach((v,i)=>{
        const dx=Math.abs(x(i)-px),d=Math.hypot(dx,y(v)-py);
        if (dx<distance) {nearest=i;distance=dx;}
        if (d<radius) {dot=i;radius=d;}
      });
      return dot<0?nearest:dot;
    }
    svg.onclick=e=>select(inspect(e),true);
    // A touch drag suppresses click. Preview the point without expanding the
    // card under the finger, then commit on release unless the page scrolled.
    let touch=null;
    svg.onpointerdown=e=>{
      if (e.pointerType==="touch" && e.isPrimary)
        touch={id:e.pointerId,x:e.clientX,y:e.clientY,dragging:false};
    };
    svg.onpointermove=e=>{
      if (touch && e.pointerId===touch.id) {
        const dx=Math.abs(e.clientX-touch.x);
        if (dx>6 && dx>Math.abs(e.clientY-touch.y)) touch.dragging=true;
        if (touch.dragging) show(inspect(e));
      } else if (pinned<0 && e.pointerType==="mouse") show(inspect(e));
    };
    svg.onpointerup=e=>{
      if (!touch || e.pointerId!==touch.id) return;
      const {dragging}=touch;
      touch=null;
      if (dragging) select(inspect(e),true);
    };
    svg.onpointercancel=svg.onpointerleave=svg.onblur=()=>{
      touch=null;
      show(pinned<0?last:pinned);
    };
    svg.onkeydown=e=>{
      if (e.key==="Escape") {
        e.preventDefault();
        pinned=-1;
        show(last);
        onSelect(null,false);
        return;
      }
      const index={ArrowLeft:active-1,ArrowDown:active-1,ArrowRight:active+1,ArrowUp:active+1,Home:0,End:last}[e.key];
      if (Number.isInteger(index)) {e.preventDefault();select(index,false);}
      if (e.key==="Enter" || e.key===" ") {e.preventDefault();select(active,true);}
    };
    show(pinned<0?last:pinned);
  }
  // Remember only monthly levels shown on this page, keyed by the exact
  // update. A later backfill can add other stamps with the same six decimals.
  const monthlyEndpoints=new Map();
  function monthlyLevels(points,{key,period,value}) {
    const rounded=Number(value.toFixed(6));
    // Fill gaps in a flat run without overwriting an earlier verified endpoint.
    let first=points.length;
    while (first && points[first-1][1]===rounded) first--;
    return points.map((point,i)=>{
      const [stamp,stored]=point;
      const id=JSON.stringify([key,period,stamp]);
      const seen=monthlyEndpoints.get(id);
      if (i<points.length-1 && seen?.rounded===stored) return [stamp,seen.value];
      if (i>=first) {
        monthlyEndpoints.delete(id);
        monthlyEndpoints.set(id,{rounded,value});
        if (monthlyEndpoints.size>256) monthlyEndpoints.delete(monthlyEndpoints.keys().next().value);
        return [stamp,value];
      }
      return point;
    });
  }
  // External comparisons are independent of the estimates and update histories.
  // Match both the dial and its exact reference period, even across a tab restore.
  const marketLabels = {
    "headline/now":"Headline PCE", "core/now":"Core PCE",
    "cpi/now":"Headline CPI", "core_cpi/now":"Core CPI",
    "employment-barometer":"Payrolls", "unemployment-barometer":"Unemployment",
    "activity-barometer":"Real GDP"
  };
  const marketSources = [
    ["cleveland","Cleveland Fed",/^https:\/\/www\.clevelandfed\.org\/indicators-and-data\/inflation-nowcasting$/],
    ["kalshi","Kalshi",/^https:\/\/kalshi\.com\/markets\/[a-z0-9_/-]+$/i],
    ["polymarket","Polymarket",/^https:\/\/polymarket\.com\/event\/[a-z0-9_-]+$/i]
  ];
  let comparisonFile, comparisonChecked=0;
  function comparisons() {
    if (!comparisonFile || Date.now()-comparisonChecked>300000) {
      comparisonChecked=Date.now();
      comparisonFile=window.DashboardData.download("assets/nowcast-markets.json","no-store")
        .catch(()=>null);
    }
    return comparisonFile;
  }
  function comparisonRows(snapshot,key,period) {
    const row=snapshot?.rows?.[key], stamp=snapshot?.asOf;
    if (snapshot?.schema!==1 || !row || row.period!==period ||
        !/^\d{4}-\d\d-\d\dT17:00:00-0[45]:00$/.test(stamp)) return [];
    const age=Date.now()-Date.parse(stamp);
    const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/New_York"}).format(Date.now());
    const result=[];
    for (const [name,label,link] of marketSources) {
      const item=row[name];
      const unit=key==="employment-barometer"?"k":"%";
      if (!item || !link.test(item.url) || typeof item.value!=="string" ||
          !/^[<≤≥>]?[−-]?\d{1,5}(?:\.\d{1,2})?(?:–[−-]?\d{1,5}(?:\.\d{1,2})?)?[%k]$/.test(item.value) ||
          !item.value.endsWith(unit)) continue;
      const fed=name==="cleveland", day=fed?item.date:stamp.slice(0,10);
      if (fed && (!key.endsWith("/now") || !/^\d{4}-\d\d-\d\d$/.test(day) ||
          !/^[-−]?\d{1,2}\.\d{2}%$/.test(item.value))) continue;
      // Today's Fed publication can arrive before today's market close.
      const lag=Date.parse(today)-Date.parse(day);
      if (fed ? !(lag>=0 && lag<=7*86400000) : !(age>=0 && age<27*3600000)) continue;
      result.push({label,day,url:item.url,value:item.value.replaceAll("-","−"),fed});
    }
    return result;
  }
  function marketComparison(root,history,make) {
    if (!history.before || !window.matchMedia ||
        !["pce-nowcast-barometer","activity-barometer","employment-barometer","unemployment-barometer"].includes(root.id))
      return ()=>{};
    const desktop=window.matchMedia("(min-width:641px)");
    const box=make("div","","market-comparison"),button=make("button","Compare","market-inline");
    const panel=make("section","","market-detail");
    const shortDate=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
    const month=new Intl.DateTimeFormat("en-US",{month:"short",year:"numeric",timeZone:"UTC"});
    panel.id=root.id+"-comparison";
    button.type="button";
    button.setAttribute("aria-controls",panel.id);
    button.setAttribute("aria-expanded","false");
    box.hidden=panel.hidden=true;
    box.append(button);
    history.before(box);
    let current, sequence=0, shown="";
    function close() {
      button.setAttribute("aria-expanded","false");
      if (desktop.matches) panel.hidden=true;
    }
    function position() {
      close();
      if (desktop.matches) box.append(panel);
      else {
        history.querySelector("summary").after(panel);
        panel.hidden=!shown;
      }
    }
    position();
    desktop.addEventListener("change",position);
    button.addEventListener("click",()=>{
      if (!panel.hidden) return close();
      panel.hidden=false;
      button.setAttribute("aria-expanded","true");
    });
    function outside(e) {
      if (!panel.hidden && desktop.matches && !box.contains(e.target)) close();
    }
    document.addEventListener("click",outside);
    document.addEventListener("focusin",outside);
    box.addEventListener("keydown",e=>{
      if (e.key==="Escape" && !panel.hidden) {
        close();
        button.focus();
        e.stopPropagation();
      }
    });
    function clear() {
      close();
      shown="";
      box.hidden=panel.hidden=true;
      panel.replaceChildren();
    }
    async function refresh() {
      const token=++sequence;
      if (!current || document.hidden) return;
      const {key,period}=current;
      try {
        const snapshot=await comparisons();
        if (sequence!==token) return;
        const rows=comparisonRows(snapshot,key,period);
        if (!rows.length) return clear();
        const identity=JSON.stringify([key,period,rows]);
        if (identity===shown) return;
        const when=key==="activity-barometer"?period.replace(/(\d+)Q(\d)/,"Q$2 $1"):month.format(new Date(period+"-01"));
        const heading=marketLabels[key]+" · "+when+(key.endsWith("/now")?" · m/m":"");
        button.setAttribute("aria-label","Compare "+heading+" nowcasts");
        panel.setAttribute("aria-label",heading+" estimates");
        panel.replaceChildren(make("strong",heading,"market-heading"));
        for (const {label,day,url,value} of rows) {
          const row=make("div","","market-row");
          const a=make("a",label), date=make("time",shortDate.format(new Date(day)));
          a.href=url;
          a.target="_blank";
          a.rel="noopener noreferrer";
          date.dateTime=day;
          row.append(a,date,make("strong",value));
          panel.append(row);
        }
        if (rows.some(r=>!r.fed)) panel.append(make("p","Market medians at 5 p.m. ET","market-caption"));
        shown=identity;
        box.hidden=false;
        panel.hidden=desktop.matches && button.getAttribute("aria-expanded")!=="true";
      } catch {
        if (sequence===token) clear();
      }
    }
    document.addEventListener("dashboard-history-check",refresh);
    document.addEventListener("visibilitychange",refresh);
    history.addEventListener("toggle",()=>{if (history.open) refresh();});
    window.setInterval(refresh, 600000);
    return (key,period,value)=>{
      if (current?.key!==key || current?.period!==period || !Number.isFinite(value)) clear();
      current=Object.hasOwn(marketLabels,key) && period && Number.isFinite(value)?{key,period}:null;
      refresh();
    };
  }
  function dialControls(root,inflation) {
    const history=root.querySelector(".barometer-history");
    const dial=root.querySelector(".barometer-dial");
    const make=(tag,text,cls)=>{
      const el=document.createElement(tag);
      if (text) el.textContent=text;
      if (cls) el.className=cls;
      return el;
    };
    const movement=make("details","","dial-movement");
    const body=make("div","","dial-detail");
    const views=make("div","","dial-views");
    const recent=make("button","Forecast updates"),long=make("button","Longer history");
    recent.type=long.type="button";
    views.append(recent,long);
    const updates=make("div","","dial-updates");
    body.setAttribute("aria-live","polite");
    movement.id=root.id+"-movement";
    movement.append(make("summary","What moved the needle?"),body);
    history.querySelector("summary").after(views,updates);
    const compareMarkets=marketComparison(root,history,make);
    history.append(movement);
    function chooseView(showRecent) {
      recent.setAttribute("aria-pressed",String(showRecent));
      long.setAttribute("aria-pressed",String(!showRecent));
      updates.hidden=!showRecent;
      history.classList.toggle("show-updates",showRecent);
    }
    recent.onclick=()=>{chooseView(true);populate();};
    long.onclick=()=>{chooseView(false);resetSelection();};
    chooseView(true);
    dial.setAttribute("role","button");
    dial.setAttribute("tabindex","0");
    dial.setAttribute("aria-controls",movement.id);
    dial.setAttribute("aria-expanded","false");
    dial.setAttribute("aria-description","What moved the needle? Activate for details.");
    function resetSelection() {
      if (selectedStamp===null) return;
      renderedHistory=null;
      updates.replaceChildren();
      selectUpdate(null,false);
    }
    function toggleMovement() {
      // History may have closed before its queued toggle event has run.
      // Move the disclosure outside first so that event cannot close it again.
      if (!history.open && history.contains(movement)) {
        resetSelection();
        history.after(movement);
        movement.open=true;
        return;
      }
      // The dial describes today's reading even if an earlier update is pinned.
      if (selectedStamp!==null && selectedStamp!==lastVerified?.updates.at(-1)?.[0]) {
        renderedHistory=null;
        selectUpdate(null,true);
        return;
      }
      movement.open=!movement.open;
    }
    dial.addEventListener("click",toggleMovement);
    dial.addEventListener("keydown",event=>{
      if (event.key==="Enter" || event.key===" ") {
        event.preventDefault();toggleMovement();
      }
    });
    const period=s=>s.includes("Q") ? s.replace("Q"," Q") : formatMonth(s);
    function line(parent,name,value) {
      const row=make("div","","dial-stat");
      row.append(make("span",name),make("strong",value));
      parent.append(row);
    }
    let current,renderedHistory,lastVerified,selectedStamp=null;
    function selectUpdate(stamp,open) {
      selectedStamp=stamp;
      if (open) movement.open=true;
      if (lastVerified) display(lastVerified,current);
    }
    let detailRequest=0;
    // A flat update can reach the details file after the dial release.
    document.addEventListener("dashboard-history-check",populate);
    async function populate() {
      const expected=current;
      if (!expected || (!movement.open && (!history.open || updates.hidden))) return;
      const generation=++detailRequest;
      const superseded=()=>expected!==current || generation!==detailRequest;
      if (!lastVerified) body.textContent="Loading…";
      if (!renderedHistory) updates.textContent="Loading…";
      try {
        const matches=r=>r && r.date===expected.date && r.period===expected.period &&
          Math.abs(r.value-expected.value)<=1e-6 && Math.abs(r.updates?.at(-1)?.[1]-r.value)<=1e-6;
        let row;
        try {
          const request=readDetails();
          row=(await request)[expected.key];
          if (superseded()) return;
          if (!matches(row)) {
            // The reading and the explanation may reach this tab at different times.
            if (detailsFile===request) detailsFile=null;
            row=(await readDetails())[expected.key];
            if (superseded()) return;
            if (!matches(row)) throw Error("Data changed");
          }
          lastVerified=row;
        } catch (error) {
          // A failed revalidation should not erase the last matching chart.
          if (superseded()) return;
          if (!lastVerified) throw error;
          row=lastVerified;
        }
        display(row,expected);
      } catch {
        if (!superseded()) {
          renderedHistory=null;
          body.textContent=updates.textContent="Details unavailable for this reading.";
        }
      }
    }
    function display(row,expected) {
      const monthly=expected.key.endsWith("/now");
      const archive=row.dataComparison;
      const points=archive?[...(archive.points || [archive.baseline]),...row.updates]:row.updates;
      // Keep the original pairs intact for interval matching and attribution.
      const levels=monthly ? monthlyLevels(points,expected) : points;
      if (history.open && !updates.hidden) {
        const chart=JSON.stringify([levels,row.recalculatedThrough,archive?.points?.length,Boolean(archive?.drivers)]);
        if (chart!==renderedHistory) {
          renderUpdates(updates,row,levels,monthly,selectedStamp,selectUpdate);
          renderedHistory=chart;
        }
      }
      body.replaceChildren();
      const forward=expected.key.endsWith("/3") || expected.key.endsWith("/12");
      const target=forward ? forecastPeriod(row.date,row.period,true) : period(row.period);
      const index=points.findIndex(([stamp])=>stamp===selectedStamp);
      const at=index<0?points.length-1:index;
      if (points.length<2) {
        body.append(make("p","No revisions yet for "+target+".","dial-comparison"));
        return;
      }
      const {unit,levelDigits}=row;
      if (at===0) {
        line(body,"Starting estimate",publicationDay.format(new Date(points[0][0])));
        body.append(make("p","There is no earlier estimate to compare."));
        return;
      }
      const pair=points.slice(at-1,at+1);
      const entry=row.movements?.[at-1];
      const matches=(saved,point)=>saved?.[0]===point[0] && saved[1]===point[1];
      const interval=matches(entry?.before,pair[0]) && matches(entry?.after,pair[1]) ? entry : null;
      const replay=archive && at<=points.length-row.updates.length;
      const releaseComparison=replay && archive.drivers;
      const latest=at===points.length-1;
      // Legacy details can describe a whole replay. Never apply that total to just its last step.
      const fallback=latest && !entry && !(replay && archive.points?.length>1);
      const drivers=interval?.drivers ?? (fallback ? releaseComparison || row.drivers : []);
      const delta=Number((pair[1][1]-pair[0][1]).toFixed(6));
      let minimum=unit==="k"?1:unit==="V/U" || (delta!==0 && Math.abs(delta)<.01)?3:2;
      if (levelDigits!==undefined && Math.abs(delta)<.01) minimum=4;
      minimum=changeDigits(pair[0][1],pair[1][1],minimum);
      if (unit==="pp" && drivers.some(([,v])=>Math.abs(v)>=.0005 && Math.abs(v)<.005))
        minimum=Math.max(3,minimum);
      const effects=drivers.map(([label,change,releaseDate])=>{
        const released=interval ? releaseDate : releaseComparison ? releaseDate || archive.date : row.driverReleaseDates?.[label] || row.driverReleaseDate;
        if ((unit==="V/U" || levelDigits!==undefined) && released) minimum=changeDigits(0,change,minimum);
        return [label+(released ? " · "+publicationDay.format(releaseDay(released)) : ""),change];
      });
      const {digits,combined,difference,unexplained}=delta && effects.length
        ? movementPrecision(delta,effects,monthly?2:minimum,monthly) : {digits:minimum};
      const amount=(n,signed=false,level=false,precision=monthly?2:digits)=>{
        const magnitude=Math.abs(n);
        const abs=level ? (monthly?hundredth:tenth)(magnitude) : movementFormats[precision](magnitude);
        if (monthly && !level && n && abs==="0.00") return (n<0?"↓":"↑")+" <0.01 pp";
        const sign=Number(abs)===0?"":n<0?"−":signed?"+":"";
        return sign+abs+(unit==="k"?"k":unit==="pp" && level?"%":" "+unit);
      };
      if (replay && !releaseComparison) {
        const date=releaseDay(archive.date);
        const span=publicationDay.formatRange(new Date(pair[0][0]),date);
        line(body,"GDPNow update · "+span,amount(delta,true));
        body.append(make("p",publicationDay.format(date)+" · "+archive.releases));
        return;
      }
      const comparison=make("div","","dial-comparison");
      const dates=pair.map(([stamp])=>publicationDay.format(new Date(stamp)));
      const sameDay=dates[0]===dates[1];
      const recalculated=isRecalculated(row,pair[1][0]);
      const mixed=!releaseComparison && !recalculated && isRecalculated(row,pair[0][0]);
      const comparisonLabel=releaseComparison ? (archive.points?"Release replay":"Recent releases") :
        mixed || recalculated ? "Forecast updates" : "Published";
      line(comparison,comparisonLabel+(sameDay?" · "+dates[1]:""),target);
      levels.slice(at-1,at+1).forEach(([,value],i)=>{
        const label=sameDay?(i===0?"Previous":latest?"Current":"Selected"):dates[i];
        line(comparison,label+(mixed && i===1?" · Published":""),amount(value,false,true));
      });
      body.append(comparison);
      // Six-place updates can hide a small move between verified monthly readings.
      // Use its direction for display only. Attribution still uses the published pair.
      const shownDelta=monthly && delta===0 ? levels[at][1]-levels[at-1][1] : delta;
      line(body,"Change",shownDelta===0?"No change":amount(shownDelta,true));
      if (delta===0) return;
      for (const [label,change] of effects) {
        if (monthly ? change!==0 : Number(movementFormats[digits](change))) line(body,label,amount(change,true));
      }
      if (!effects.length) body.append(make("p","Breakdown unavailable for this update."));
      // Monthly cards retain hundredths and direction arrows. Show the arithmetic
      // separately when those labels obscure a split between releases.
      if (combined) {
        const names=effects.filter(([,v])=>v && !Number(movementFormats[digits](v))).map(([name])=>name);
        body.append(make("p",names.join(", ")+" combined "+amount(combined,true,false,digits)+"."));
      }
      if (monthly && digits>2 && (effects.length>1 || difference)) {
        const terms=effects.map(([,v])=>v).filter(v=>Number(movementFormats[digits](v)));
        if (combined) terms.push(combined);
        const net=delta-difference;
        const amounts=terms.map(v=>amount(v,true,false,digits));
        if (amounts.length) body.append(make("p","At higher precision, "+amounts.join(" ")+" = "+amount(net,true,false,digits)+"."));
      }
      if (difference) {
        const label=unexplained ? "Unexplained difference" : "Rounding difference";
        body.append(make("p",label+" "+amount(difference,true,false,digits)+"."));
      }
    }
    history.addEventListener("toggle",()=>{
      if (history.open) {
        if (!history.contains(movement)) history.append(movement);
        populate();
      } else if (history.contains(movement)) {
        movement.open=false;
        resetSelection();
      }
    });
    movement.addEventListener("toggle",()=>{
      dial.setAttribute("aria-expanded",String(movement.open));
      if (movement.open) populate();
      else if (!history.contains(movement)) history.append(movement);
    });
    return (key,date,value,period,revision,hasHistory=true)=>{
      compareMarkets(key,period,value);
      // A current nowcast can have updates before its first historical month.
      long.disabled=!hasHistory;
      const switchToUpdates=!hasHistory && updates.hidden && Number.isFinite(value);
      if (switchToUpdates) chooseView(true);
      if (current?.key===key && current.date===date && current.value===value && current.period===period) {
        // A release can add a flat update without changing the dial value.
        if (current.revision!==revision || switchToUpdates) {
          if (!inflation) detailsFile=null;
          current={...current,revision};
          populate();
        }
        return;
      }
      // Closed disclosures can become visible before the browser dispatches toggle.
      // Discard the previous measure immediately, even while History is collapsed.
      selectedStamp=null;
      renderedHistory=null;
      lastVerified=null;
      updates.replaceChildren();
      body.replaceChildren();
      current=Number.isFinite(value)?{key,date,value,period,revision}:null;
      // An unavailable monthly reading can still have usable past estimates.
      if (recent.disabled && current) chooseView(true);
      recent.disabled=movement.hidden=!current;
      if (current) populate();
      else {
        movement.open=false;
        chooseView(false);
      }
    };
  }
  async function readBarometer(file, version, cache, revision) {
    const saved = files.get(file);
    if (cache && saved && (!version || saved.version === version)) return saved.work;
    const query = "?v=" + (version || Date.now()) + (revision ? "&revision="+revision : "");
    const work = window.DashboardData.download(file + query, "no-store", async response => {
      const result=await response.json();
      if ((version && result?.version !== version) || (revision && result?.revision !== revision)) {
        // Manifest and dial files can reach a viewer at different times.
        throw Object.assign(Error("Barometer updating"),{retry:true});
      }
      return result;
    });
    const entry = {version, work};
    if (cache) files.set(file, entry);
    try {
      const result = await work;
      entry.version = result.version;
      return result;
    } catch (error) {
      if (files.get(file) === entry) files.delete(file);
      throw error;
    }
  }
  const measureChanges = [];

  // Keep data and labels current while needles settle after a dashboard or measure switch.
  function drawNeedle(needle, position) {
    const angle = Math.PI * (1 - position);
    needle.setAttribute("x2", (240 + 166 * Math.cos(angle)).toFixed(3));
    needle.setAttribute("y2", (207 - 166 * Math.sin(angle)).toFixed(3));
  }

  // Shared motion for dashboard tabs and the inflation-measure selector.
  function settledPosition(from, to, t) {
    const step = to - from;
    const sweep = Math.exp(-6.02*t) * (Math.cos(7.95*t) + 6.02/7.95 * Math.sin(7.95*t));
    const u = Math.max(0, t - .515);
    const flutter = Math.sign(step) * Math.min(3.65/180, Math.abs(step)*.092) *
      (1 - Math.exp(-34*u))**2 * Math.exp(-4.1*u) * Math.sin(2*Math.PI*4.35*u);
    const release = Math.min(1, Math.max(0, (t - 1.03)/.31));
    const fade = 1 - release*release*(3 - 2*release);
    return Math.max(0, Math.min(1, to - fade*(step*sweep + flutter)));
  }

  function setupDashboardSwitch() {
    const timedOut = window.releaseDashboardNeedles?.() === false;
    const needles = Array.from(document.querySelectorAll(".barometer-grid .barometer-needle"));
    if (needles.length < 3) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const key = "dashboard:needle-switch";
    let entry;
    try {
      const stored = sessionStorage.getItem(key);
      if (stored) {
        sessionStorage.removeItem(key);
        entry = JSON.parse(stored);
      }
    } catch { return; }

    function displayedPosition(needle) {
      if (needle.closest(".barometer-instrument").hidden || needle.getAttribute("visibility") === "hidden") return null;
      return .5 + Math.atan2(needle.x2.baseVal.value - 240, 207 - needle.y2.baseVal.value) / Math.PI;
    }
    document.querySelector(".dashboard-tabs")?.addEventListener("click", event => {
      const link = event.target.closest('a[href="./"], a[href="spending.html"], a[href="labor.html"]');
      if (!link || link.hasAttribute("aria-current") || reduced.matches || event.defaultPrevented ||
          event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      // Read the displayed angles, including a possible mid-sweep interruption.
      const from = needles.map(displayedPosition);
      try {
        const points = needles.map((n, i) => from[i] == null ? null : [n.x2.baseVal.value, n.y2.baseVal.value]);
        sessionStorage.setItem(key, JSON.stringify({path:link.pathname, time:Date.now(), from, points}));
      } catch { /* Navigation also works without tab storage. */ }
    });

    if (timedOut || entry?.path !== location.pathname || !Number.isFinite(entry.time) || Date.now() - entry.time > 10000 ||
        !Array.isArray(entry.from) || entry.from.length < 3 ||
        reduced.matches || document.hidden) return;

    const moving = new Map();
    const lags = [0, .023, .011, .029], speeds = [1, 1.035, .982, 1.014];
    const controller = new AbortController();
    const {signal} = controller;
    let frame, deadline, start;
    function finish() {
      controller.abort();
      cancelAnimationFrame(frame);
      for (const [needle, {to}] of moving) drawNeedle(needle, to);
      moving.clear();
    }
    function tick(now) {
      // Avoid competing with the first heat map paint. A slow or offscreen
      // table must never hold the dials at their previous readings.
      if (start === undefined) {
        if (now < deadline && (moving.size < needles.length || !document.getElementById("heatmap-body")?.firstElementChild)) {
          frame = requestAnimationFrame(tick);
          return;
        }
        start = now;
      }
      const seconds = (now - start) / 1000;
      if (seconds >= 1.4) return finish();
      for (const [needle, {i, from, to}] of moving) {
        const t = Math.max(0, (seconds - lags[i]) * speeds[i]);
        drawNeedle(needle, settledPosition(from, to, t));
      }
      frame = requestAnimationFrame(tick);
    }
    reduced.addEventListener("change", finish, {signal});
    document.addEventListener("visibilitychange", finish, {signal});
    window.addEventListener("pagehide", finish, {signal});
    selector?.addEventListener("change", finish, {signal});
    function schedule(needle, to) {
      if (signal.aborted) return;
      // The first paint already has the readings. When the network
      // confirms them, refine the rounded coordinates without restarting.
      const current = moving.get(needle);
      if (current) {
        if (Math.abs(current.to - to) > .00002) return finish();
        current.to = to;
        return true;
      }
      if (start !== undefined) return;
      const i = needles.indexOf(needle), from = i < entry.from.length ? entry.from[i] : .5;
      if (!Number.isFinite(from) || from < 0 || from > 1) return;
      moving.set(needle, {i, from, to});
      drawNeedle(needle, from);
      if (frame === undefined) {
        deadline = performance.now() + 250;
        frame = requestAnimationFrame(tick);
      }
      return true;
    }
    for (const needle of needles) {
      const to = displayedPosition(needle);
      if (to !== null) schedule(needle, to);
    }
    return schedule;
  }
  const sweepNeedle = setupDashboardSwitch();
  function setupMeasureSwitch() {
    if (!selector) return;
    const needles = Array.from(document.querySelectorAll(".barometer-grid .barometer-needle"));
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const starts = new Map(), moving = new Map();
    let frame;
    function finish() {
      cancelAnimationFrame(frame);
      frame = undefined;
      for (const [needle, motion] of moving) drawNeedle(needle, motion.to);
      moving.clear();
      starts.clear();
    }
    function tick(now) {
      for (const [needle, motion] of moving) {
        const t = (now - motion.start) / 1000;
        if (t >= 1.4) {
          drawNeedle(needle, motion.to);
          moving.delete(needle);
          continue;
        }
        drawNeedle(needle, settledPosition(motion.from, motion.to, t));
      }
      frame = moving.size ? requestAnimationFrame(tick) : undefined;
    }
    // Capture the visible angles before the reading handlers replace the measure.
    // Repeated switches start from the current frame rather than the old target.
    selector.addEventListener("change", () => {
      cancelAnimationFrame(frame);
      frame = undefined;
      moving.clear();
      starts.clear();
      if (reduced.matches || document.hidden) return;
      for (const needle of needles) {
        if (needle.closest(".barometer-instrument").hidden) continue;
        starts.set(needle, .5 + Math.atan2(needle.x2.baseVal.value - 240, 207 - needle.y2.baseVal.value) / Math.PI);
      }
    });
    reduced.addEventListener("change", finish);
    document.addEventListener("visibilitychange", finish);
    window.addEventListener("pagehide", finish);
    return (needle, to) => {
      if (reduced.matches || document.hidden) return;
      const current = moving.get(needle);
      if (current) { current.to = to; return true; }
      const from = starts.get(needle);
      starts.delete(needle);
      if (!Number.isFinite(from)) return;
      moving.set(needle, {from, to, start:performance.now()});
      drawNeedle(needle, from);
      if (frame === undefined) frame = requestAnimationFrame(tick);
      return true;
    };
  }
  const sweepMeasure = setupMeasureSwitch();
  function setNeedle(root, position) {
    const needle = root.querySelector(".barometer-needle");
    if (!sweepMeasure?.(needle, position) && !sweepNeedle?.(needle, position)) drawNeedle(needle, position);
  }

  for (const root of document.querySelectorAll("#pce-nowcast-barometer, #inflation-3-barometer, #inflation-12-barometer, #activity-barometer, #gdp-forecast-barometer, #gdp-year-forecast-barometer, #wage-barometer, #tightness-barometer, #employment-barometer, #unemployment-barometer")) {
  const nowcast = root.id === "pce-nowcast-barometer";
  const horizon = root.id === "inflation-12-barometer" ? 12 : 3;
  const activity = root.id === "activity-barometer";
  const yearForecast = root.id === "gdp-year-forecast-barometer";
  const forecast = root.id === "gdp-forecast-barometer" || yearForecast;
  const forecastName = yearForecast ? "One-Year-Ahead GDP Forecast" : "Next-Quarter GDP Forecast";
  const gdp = activity || forecast;
  const employment = root.id === "employment-barometer", unemployment = root.id === "unemployment-barometer";
  const wage = root.id === "wage-barometer", tightness = root.id === "tightness-barometer", labor = wage || tightness || employment || unemployment;
  const barometerName = forecast ? forecastName : employment ? "Employment Nowcast" : unemployment ? "Unemployment Rate Nowcast" : wage ? "Wage Pressure Barometer" : tightness ? "Labor Market Tightness Barometer" : activity ? "GDP Nowcast" : "Inflation Barometer";
  const inflation = !gdp && !labor;
  const updateControls=document.createElement ? dialControls(root,inflation) : ()=>{};
  const displayValue = value => nowcast ? hundredth(value)+"%" :
    employment ? (value > 0 ? "+" : "") + Math.round(value).toLocaleString("en-US") + "k" : tenth(value) + (tightness ? " V/U" : "%");
  const referenceText = value => employment ? "Estimated breakeven: " + Math.round(value).toLocaleString("en-US") + "k jobs/month" : tightness ? "Reference: V/U = 1" : unemployment ? "SEP longer-run median: "+tenth(value)+"%" : (wage ? "Nominal wage target: " : "CBO potential growth: ") + displayValue(value);
  const ns = "http://www.w3.org/2000/svg";
  // A dial can finish before the heat map announces its version. Validate
  // even that first response against the release embedded in the page.
  const initial = window.dashboardOverviewManifest || initialManifests[labor ? "labor-" : gdp ? "spending-" : ""];
  let request = 0, historyData = [], sourceVersion = initial?.barometer_version || initial?.version;
  let sourceRevision = initial?.forecast_revisions?.[root.id];
  // A resize can redraw the previous readings while the next measure loads.
  let displayedMeasureName;
  const historyLabel=root.querySelector(".barometer-history-chart").getAttribute("aria-label");
  const desktop = window.matchMedia("(min-width: 1024px)");
  let active;
  desktop.addEventListener("change", () => {
    if (historyData.length) renderHistory(historyData,true);
  });
  const node = (tag, attributes = {}, text) => {
    const el = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
    if (text !== undefined) el.textContent = text;
    return el;
  };
  function renderHistory(readings,resizing=false) {
    // History dates are monthly even when the forecast targets a quarter.
    const history=[];
    for (const row of readings) {
      if (history.length) {
        const cursor=new Date(history.at(-1).date+"-01T00:00:00Z");
        while (cursor.setUTCMonth(cursor.getUTCMonth()+1)<Date.parse(row.date+"-01T00:00:00Z"))
          history.push({date:cursor.toISOString().slice(0,7),missing:true});
      }
      history.push(row);
    }
    const svg = root.querySelector(".barometer-history-chart");
    const tooltip = root.querySelector(".barometer-history-tooltip");
    const host = root.querySelector(".barometer-history");
    const note = host.querySelector(".note");
    const dateLabel = tooltip.querySelector(".barometer-tooltip-date");
    const valueLabel = tooltip.querySelector(".barometer-tooltip-value");
    const contextLabel = tooltip.querySelector("span:last-child");
    const summary = root.querySelector(".dial-movement > summary");
    // A layout-only redraw keeps the inspected month, including across gaps.
    const resume = resizing && !tooltip.hidden;
    svg.onblur?.();
    note.style.minHeight = "3em";
    tooltip.style.padding = "3px 8px";
    if (dateLabel.nextSibling===valueLabel) dateLabel.after(" ");
    if (valueLabel.nextSibling===contextLabel) valueLabel.after(" ");
    dateLabel.style.display = "inline";
    valueLabel.style.display = "inline-block";
    valueLabel.style.margin = "0 5px";
    const width = 600, height = desktop.matches ? 280 : 110, left = 12, right = 588, top = 12, bottom = height - 26;
    svg.setAttribute("viewBox",`0 0 ${width} ${height}`);
    tooltip.hidden = true;
    const time = history.map(row => Date.parse(row.date + "-01T00:00:00Z"));
    const first = time[0], last = time.at(-1);
    const x = value => left + (right - left) * (value - first) / (last - first || 1);
    const y = value => bottom - (bottom - top) * value;
    const gradient=node("linearGradient",{id:root.id+"-history-temperature",gradientUnits:"userSpaceOnUse",x1:0,y1:top,x2:0,y2:bottom});
    for (const [offset,color] of [[0,"#9d4540"],[.18,"#ca8d86"],[.32,"#e1c5c0"],[.5,"#e5e9e9"],[.65,"#c9dce3"],[.82,"#8fb6cc"],[1,"#2f6c8d"]])
      gradient.append(node("stop",{offset,"stop-color":color}));
    const defs=node("defs");defs.append(gradient);
    const runs=[];
    history.forEach((row,i)=>{
      if (row.missing) return;
      if (!i || history[i-1].missing) runs.push([]);
      runs.at(-1).push([x(time[i]).toFixed(2),y(row.position).toFixed(2)]);
    });
    const title = "Historical " + (inflation
      ? displayedMeasureName + " " + (nowcast ? "monthly nowcast" : horizon + "-month forecast")
      : barometerName) + " readings";
    const label=inflation || !historyLabel
      ? title + ". Use the left and right arrow keys to inspect months. Home and End select the first and last readings."
      : historyLabel;
    svg.setAttribute("aria-label",label+(runs.length>1 ? " Gaps indicate months without an estimate." : ""));
    const marks = [node("title", {}, title),defs];
    const lines=[];
    for (const points of runs) {
      if (points.length===1) {
        lines.push(node("circle",{cx:points[0][0],cy:points[0][1],r:3,fill:"#567e94"}));
        continue;
      }
      const area=`M${points[0][0]},${y(.5)} L${points.join(" L")} L${points.at(-1)[0]},${y(.5)} Z`;
      marks.push(node("path",{d:area,fill:"url(#"+root.id+"-history-temperature)","fill-opacity":.92,"pointer-events":"none",class:"barometer-history-area"}));
      lines.push(node("polyline",{points:points.join(" "),class:"barometer-history-line"}));
    }
    marks.push(node("line",{x1:left,y1:y(.5),x2:right,y2:y(.5),class:"barometer-target-line"}),...lines);
    const firstYear = new Date(first).getUTCFullYear(), lastYear = new Date(last).getUTCFullYear();
    const middleYear = Math.round((firstYear+lastYear)/2);
    const yearMark = (year,px,anchor) => marks.push(node("text", {x:px,y:height-6,"text-anchor":anchor,class:"barometer-year"},String(year)));
    yearMark(firstYear,left,"start");
    if (middleYear>firstYear && middleYear<lastYear) {
      const px=x(Date.UTC(middleYear,0,1));
      if (px>left+90 && px<right-90) yearMark(middleYear,px,"middle");
    }
    if (lastYear!==firstYear) yearMark(lastYear,right,"end");
    const guide = node("line", {y1:top,y2:bottom,class:"barometer-hover-guide",visibility:"hidden"});
    svg.replaceChildren(...marks,guide);
    if (!resizing) active = history.length - 1;
    const dateFormat = new Intl.DateTimeFormat("en-US",{month:"short",year:"numeric",timeZone:"UTC"});
    const formatDate = date => dateFormat.format(new Date(date + "-01T00:00:00Z"));
    function show(index) {
      active = Math.max(0,Math.min(history.length-1,index));
      const row = history[active], px = x(time[active]);
      let date=formatDate(row.date);
      if (!row.missing) {
        if ((labor || forecast) && row.target_period!==row.date)
          date+=" · for "+(wage || forecast ? row.target_period.replace("Q"," Q") : formatDate(row.target_period));
        else if (activity) date+=" · Q"+Math.ceil(Number(row.date.slice(5))/3);
        if (active===history.length-1 && !nowcast) date+=" · Current";
      }
      dateLabel.textContent = date;
      const value = Math.abs(row.value) < .005 ? 0 : row.value;
      valueLabel.textContent = row.missing ? "No estimate" : displayValue(value);
      if (gdp || labor) tooltip.querySelector(".barometer-tooltip-reference").textContent = row.missing ? "" : referenceText(row.benchmark);
      tooltip.hidden = false;
      placeTooltip();
      window.addEventListener("scroll",placeTooltip,{passive:true});
      window.addEventListener("resize",placeTooltip);
      guide.setAttribute("x1",px);guide.setAttribute("x2",px);guide.setAttribute("visibility","visible");
    }
    function placeTooltip() {
      const box = svg.getBoundingClientRect(), bounds = (tooltip.offsetParent || host).getBoundingClientRect();
      const center=box.left+x(time[active])/width*box.width;
      contextLabel.style.display = "";
      tooltip.style.lineHeight = "";
      valueLabel.style.fontSize = "";
      tooltip.style.width = Math.min(260,box.width) + "px";
      let top=box.top-tooltip.offsetHeight-4;
      const controls=host.querySelector(".dial-views").getBoundingClientRect().bottom;
      let flip=false;
      if (top<Math.max(4,controls)) {
        // Stay inside this card. Adjacent cards can have expanded explanations
        // or update charts at the same height as the reading.
        contextLabel.style.display = "inline";
        tooltip.style.width = bounds.width + "px";
        const below=Math.max(box.bottom,summary.getBoundingClientRect().bottom)+4;
        flip=below+tooltip.offsetHeight<=window.innerHeight;
        if (flip) top=below;
        else {
          // At the bottom of a narrow landscape screen, fit three lines
          // between the view buttons and the plot without moving either.
          tooltip.style.lineHeight = "1.1";
          valueLabel.style.fontSize = "14px";
          top=box.top-tooltip.offsetHeight-4;
        }
      }
      const left=Math.max(0,Math.min(bounds.width-tooltip.offsetWidth,center-bounds.left-tooltip.offsetWidth/2));
      tooltip.style.left = left + "px";
      tooltip.style.top = (top-bounds.top) + "px";
      summary.style.marginBottom = flip ? (tooltip.offsetHeight+8) + "px" : "";
      note.style.visibility = flip ? "" : "hidden";
    }
    function hide() {
      window.removeEventListener?.("scroll",placeTooltip);
      window.removeEventListener?.("resize",placeTooltip);
      summary.style.marginBottom = "";
      note.style.visibility = "";
      tooltip.hidden = true;
      guide.setAttribute("visibility","hidden");
    }
    function inspect(event) {
      const rect = svg.getBoundingClientRect(), coordinate = (event.clientX-rect.left)/rect.width*width;
      const target = first + Math.max(0,Math.min(1,(coordinate-left)/(right-left)))*(last-first);
      let nearest = 0;
      for (let i=1;i<time.length;i++) if (Math.abs(time[i]-target)<Math.abs(time[nearest]-target)) nearest=i;
      show(nearest);
    }
    svg.style.touchAction = "pan-y pinch-zoom";
    svg.onpointermove = event => {
      if (event.pointerType === "mouse" || (event.isPrimary && event.buttons === 1)) inspect(event);
    };
    svg.onpointerdown = event => { inspect(event);svg.focus({preventScroll:true}); };
    svg.onpointerleave = event => { if (event.pointerType === "mouse") hide(); };
    svg.onpointercancel = hide;
    svg.onfocus = () => show(active);
    svg.onblur = hide;
    svg.onkeydown = event => {
      if (!["ArrowLeft","ArrowRight","Home","End","Escape"].includes(event.key)) return;
      event.preventDefault();
      if (event.key === "Escape") return hide();
      show(event.key === "Home" ? 0 : event.key === "End" ? history.length-1 : active + (event.key === "ArrowRight" ? 1 : -1));
    };
    host.ontoggle = () => { if (!host.open) hide(); };
    if (resume) show(active);
  }
  if (nowcast) {
    let nowcasts = {};
    function acceptNowcasts(incoming) {
      // Reject malformed dates before replacing a dial or its keyboard history.
      const next={...incoming};
      let accepted=true;
      for (const [key,estimate] of Object.entries(next)) {
        if (!window.DashboardData.validNowcast(estimate)) {
          next[key]=nowcasts[key];
          if (key===selectedMeasure()) accepted=false;
        }
      }
      nowcasts=next;
      return accepted;
    }
    acceptNowcasts(JSON.parse(document.getElementById("inflation-nowcast-measures").textContent));
    function updateNowcast() {
      const estimate = nowcasts[selectedMeasure()];
      publishImportance(root, estimate?.importance);
      const instrument = root.querySelector(".barometer-instrument");
      const status = root.querySelector(".barometer-status");
      const period = root.querySelector(".barometer-period");
      const available = Number.isFinite(estimate?.monthly);
      instrument.hidden = !available;
      status.hidden = available;
      status.textContent = available ? "" : "No current estimate available.";
      period.textContent = available ? formatMonth(estimate.period, "long") : "";
      root.querySelector("h3").textContent = "Monthly nowcast";
      displayedMeasureName = measureName();
      const reference = inflationReference(true);
      root.querySelector(".barometer-reference").textContent = reference;
      const caption=document.getElementById?.("dial-reference");
      if (caption) caption.textContent=reference;
      const monthlyReading=available ? displayValue(estimate.monthly) : "";
      instrument.title=available ? monthlyReading+" m/m" : "";
      root.querySelector(".barometer-history .note").textContent=available ?
        period.textContent+" · "+instrument.title : "Monthly nowcasts · m/m";
      if (available) {
        root.querySelector(".barometer-reading").textContent=monthlyReading;
        setNeedle(root, estimate.position);
        instrument.setAttribute("data-reading-ready","");
        root.querySelector(".barometer-dial").setAttribute("aria-label",
          displayedMeasureName + " monthly nowcast, " + period.textContent + ", " + monthlyReading +
          " month over month, relative to the " + reference + ".");
      } else {
        instrument.removeAttribute("data-reading-ready");
        root.querySelector(".barometer-reading").textContent="";
        root.querySelector(".barometer-dial").removeAttribute("aria-label");
      }
      root.querySelector(".barometer-history-tooltip span:last-child").textContent =
        displayedMeasureName + " · m/m";
      historyData = monthlyHistory(estimate?.history || []);
      updateControls(selectedMeasure()+"/now",estimate?.period,estimate?.monthly,estimate?.period,inflationRelease,historyData.length>0);
      root.querySelector(".barometer-history").hidden = !available && !historyData.length;
      if (historyData.length) renderHistory(historyData);
      else root.querySelector(".barometer-history-chart").onblur?.();
    }
    onInflationUpdate(detail=>{
      if (!detail.nowcasts || acceptNowcasts(detail.nowcasts)) updateNowcast();
    });
    measureChanges.push(() => updateNowcast);
    updateNowcast();
    continue;
  }
  // Remember the requested revision for same-version notifications and retries.
  // A new data version supersedes the embedded revision.
  let shown = null, inflight = null, retryTimer;
  async function load(expectedVersion, revision) {
    expectedVersion ||= sourceVersion;
    if (expectedVersion !== sourceVersion || (revision && revision !== sourceRevision)) {
      sourceVersion = expectedVersion;
      sourceRevision = revision;
      ++request;
      inflight = null;
    }
    const expectedRevision = sourceRevision;
    if (expectedVersion || expectedRevision) {
      if (inflight) await inflight;
      if (expectedVersion !== sourceVersion || expectedRevision !== sourceRevision) return;
      if (shown && shown.version === expectedVersion && shown.measure === selectedMeasure() &&
          (inflation ? shown.revision === inflationRelease : !expectedRevision || shown.revision === expectedRevision)) return;
    }
    const work = prepareReading(expectedVersion, expectedRevision).then(update => update());
    inflight = work;
    try { await work; } finally { if (inflight === work) inflight = null; }
  }
  async function prepareReading(expectedVersion, revision) {
    const current = ++request, measure = selectedMeasure();
    const bundle = inflation && measure !== "headline";
    const file = bundle ? "barometer-measures.json" :
      forecast ? (yearForecast ? "gdp-year-forecast.json" : "gdp-forecast.json") :
      labor ? root.id + ".json" :
      activity ? "activity-barometer.json" : horizon === 12 ? "barometer-year.json" : "barometer-quarter.json";
    const payload = await readBarometer(file, expectedVersion, inflation, revision).catch(() => null);
    const result = bundle ? payload?.measures?.[measure]?.[horizon] : payload;
    return () => displayReading(current, measure, expectedVersion, result, file);
  }
  function displayReading(current, measure, expectedVersion, result, file) {
    if (current !== request || (inflation && measure !== selectedMeasure())) return;
    try {
      if (!result || (inflation && measure !== "headline" && result.measure !== measure)) throw Error("Barometer unavailable");
      if (expectedVersion && result.version !== expectedVersion) throw Error("Barometer updating");
      if (employment ? result.target_rate !== "monthly_change" : unemployment ? result.target_rate !== "level" : yearForecast ? result.target_rate !== "four_quarter_growth" : wage || gdp ? result.target_rate !== "quarterly_annualized" : result.forecast_horizon_months !== horizon) throw Error("Barometer horizon unavailable");
      const forwardActivity=forecast && result.forecast_mode==="survey_trend_claims_activity";
      const forwardBlend=forwardActivity || (forecast && result.forecast_mode==="survey_trend_claims");
      const panelEmployment=employment && result.estimator_method==="payroll-consensus-tree-and-labor-panel-v3";
      const panelTightness=tightness && result.estimator_method==="xgboost-tightness-panel-v2";
      const expectedModel = forwardBlend || panelEmployment || panelTightness ? "blend" : labor && !wage && !unemployment ? "xgboost" : "ridge";
      if (result.model !== expectedModel) throw Error("Barometer model updating");
      if (!gdp && !labor && result.target_rate !== (horizon === 12 ? "forward_twelve_month" : "forward_three_month_annualized")) throw Error("Forecast rate unavailable");
      if (gdp && result.units !== "percent") throw Error("GDP units unavailable");
      if (labor && result.units !== (employment ? "thousands" : tightness ? "ratio" : "percent")) throw Error("Labor units unavailable");
      if (employment && ((!panelEmployment && result.estimator_method !== "xgboost-payroll-consensus-residual-v2") || result.kind !== "employment")) throw Error("Employment model updating");
      if (unemployment && (result.estimator_method !== "ridge-unemployment-consensus-v1" || result.kind !== "unemployment")) throw Error("Unemployment rate model updating");
      if (wage && (result.estimator_method !== "ridge-wage-blend-v1" || result.kind !== "wage")) throw Error("Wage model updating");
      if (tightness && ((!panelTightness && result.estimator_method !== "xgboost-labor-v1") || result.kind !== "tightness")) throw Error("Tightness model updating");
      if (activity && result.estimator_method !== "ridge-gdp-consensus-surprise-v1") throw Error("Activity model updating");
      if (gdp && (![result.value,result.consensus,result.predicted_surprise].every(Number.isFinite) ||
        Math.abs(result.value - result.consensus - result.predicted_surprise)>1e-8)) throw Error("GDP model updating");
      if (!["percent","ratio","thousands","standard_deviations_from_2_percent_target"].includes(result.units)) throw Error("Barometer units unavailable");
      if (!Number.isFinite(result.position) || result.position < 0 || result.position > 1 ||
          !monthPattern.test(inflation ? result.as_of : result.as_of_month) ||
          (inflation && !monthPattern.test(result.target_end)) ||
          !result.history?.length || result.history.some(row => !monthPattern.test(row.date) ||
            !Number.isFinite(row.position) || !Number.isFinite(row.value) || row.position<0 || row.position>1)) throw Error("Invalid barometer data");
      const forwardMethod=forwardActivity
        ? (yearForecast ? "survey-trend-claims-activity-one-year-v2" : "survey-trend-claims-activity-next-quarter-v2")
        : forwardBlend
          ? (yearForecast ? "survey-trend-claims-one-year-v1" : "survey-trend-claims-next-quarter-v1")
          : (yearForecast ? "ridge-one-year-gdp-consensus-surprise-v1" : "ridge-next-quarter-gdp-consensus-surprise-v1");
      if (forecast && (result.kind !== (yearForecast ? "one_year_gdp" : "next_quarter_gdp") ||
        result.estimator_method !== forwardMethod ||
        !/^\d{4}Q[1-4]$/.test(result.target_quarter) || result.history.some(row=>!/^\d{4}Q[1-4]$/.test(row.target_period))))
        throw Error(forecastName + " unavailable");
      // Validate the entire revision before touching a previously verified dial.
      if (gdp || labor) {
        const target = gdp ? result.target_quarter : result.target_period;
        const validPeriod = gdp || wage ? /^\d{4}Q[1-4]$/ : monthPattern;
        if (!Number.isFinite(result.benchmark) || !Number.isFinite(Date.parse(result.as_of+"T00:00:00Z")) ||
            !validPeriod.test(target) || result.history.some(row=>!Number.isFinite(row.benchmark) ||
              (labor && !validPeriod.test(row.target_period)))) throw Error("Incomplete forecast release");
      }
      const latestValue = result.history.at(-1).value;
      root.querySelector(".barometer-reading").textContent = displayValue(latestValue);
      setNeedle(root, result.position);
      if (gdp || labor) {
        root.querySelector(".barometer-reference").textContent=employment ? (Math.round(result.benchmark)).toLocaleString("en-US")+"k estimated breakeven" : tightness ? "V/U = 1" : tenth(result.benchmark)+(unemployment ? "% SEP median" : wage ? "% nominal wage target" : "% potential growth");
        const period = gdp ? result.target_quarter : result.target_period;
        const label = employment || unemployment || tightness
          ? new Intl.DateTimeFormat("en-US",{month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(period+"-01T00:00:00Z"))
          : period.replace("Q"," Q")+(yearForecast ? " · 4-quarter growth" : " · annualized");
        root.querySelector(".barometer-dial").setAttribute("aria-label",labor ? barometerName+" for "+label+": "+displayValue(latestValue)+". "+referenceText(result.benchmark)+"." : barometerName+" for "+label+": "+tenth(latestValue)+"%, relative to CBO potential growth of "+tenth(result.benchmark)+"%.");
        const headingPeriod = root.querySelector(".barometer-period");
        headingPeriod.textContent = label;
        headingPeriod.title = "As of "+new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}).format(new Date(result.as_of+"T00:00:00Z"));
      } else {
        const horizonLabel = horizon === 12 ? "Next 12 months" : "Next 3 months · annualized";
        displayedMeasureName = measureName();
        const reference = inflationReference();
        root.querySelector(".barometer-reference").textContent = reference;
        root.querySelector(".barometer-history .note").textContent = "Hover or tap for values · line: " + reference + ".";
        root.querySelector(".barometer-history-tooltip span:last-child").textContent = horizonLabel;
        const period = forecastPeriod(result.as_of,result.target_end);
        root.querySelector(".barometer-period").textContent = period;
        root.querySelector(".barometer-dial").setAttribute("aria-label",
          displayedMeasureName + " " + horizon + "-month inflation forecast for " + period + ": " +
          tenth(latestValue) + (horizon===3 ? "% annualized" : "%") + ", relative to the " + reference + ".");
      }
      root.querySelector(".barometer-instrument").removeAttribute("hidden");
      if (gdp) {
        const reference = result.consensus_extended ? "Survey-based projection" : "Survey consensus";
        const detail = reference+" "+displayValue(result.consensus)+
          (result.input_vintage ? ". Atlanta Fed GDPNow update "+result.input_vintage : "");
        root.querySelector(".barometer-reading").setAttribute("title",detail);
        const dial = root.querySelector(".barometer-dial");
        dial.setAttribute("aria-label",dial.getAttribute("aria-label")+" "+detail+".");
      }
      if (unemployment) {
        const reading=root.querySelector(".barometer-reading");
        if (Number.isFinite(result.consensus)) {
          const consensus="Survey consensus "+displayValue(result.consensus);
          reading.setAttribute("title",consensus);
          const dial=root.querySelector(".barometer-dial");
          dial.setAttribute("aria-label",dial.getAttribute("aria-label")+" "+consensus+".");
        } else reading.removeAttribute("title");
      }
      root.querySelector(".barometer-status").hidden = true;
      root.querySelector(".barometer-history").hidden = false;
      historyData = result.history;
      const latest = historyData.at(-1);
      const revision = inflation ? inflationRelease : result.revision;
      updateControls(inflation?measure+"/"+horizon:root.id,latest.date,latestValue,
                     latest.target_period ?? latest.target_end ?? (inflation ? result.target_end : latest.date),revision);
      renderHistory(historyData);
      publishImportance(root, result.importance);
      root.querySelector(".barometer-instrument").setAttribute("data-reading-ready","");
      shown = result.version ? {version:result.version, measure, revision} : null;
    } catch (error) {
      if (current !== request) return;
      // Recover even when a poll sees an unchanged manifest. A later user
      // selection or newer request supersedes this delayed attempt.
      clearTimeout(retryTimer);
      retryTimer=setTimeout(()=>{
        if (current===request && measure===selectedMeasure()) void load(sourceVersion);
      },15000);
      if (shown && shown.measure===measure && shown.version===expectedVersion) return;
      publishImportance(root, null);
      updateControls(null);
      if (inflation) files.delete(file);
      shown = null;
      // A failed switch must not leave the previous measure's dates on screen.
      const period=root.querySelector(".barometer-period");
      period.textContent="";
      period.removeAttribute("title");
      const instrument=root.querySelector(".barometer-instrument");
      instrument.removeAttribute("data-reading-ready");
      instrument.setAttribute("hidden", "");
      historyData=[];
      root.querySelector(".barometer-history").hidden = true;
      root.querySelector(".barometer-status").textContent = "Barometer updating. Please check again shortly.";
      root.querySelector(".barometer-status").hidden = false;
    }
  }
  if (inflation && selector) measureChanges.push(() => {
    shown = null;
    inflight = null;
    return prepareReading(sourceVersion);
  });
  if (gdp || labor) {
    // GDPNow and payroll surveys can change without a heat map version bump.
    // Share the page's normal release check. Only fetch changed dials.
    window.addEventListener("forecast-revisions",event=>{
      const revision=event.detail[root.id];
      if (revision) return load(sourceVersion,revision);
    });
  }
  if (inflation) onInflationUpdate(detail=>load(detail.barometerVersion || detail.version));
  else window.addEventListener(labor ? "labor-data-updated" : "activity-data-updated",
    ({detail})=>load(detail.barometerVersion || detail.version,detail.forecastRevisions?.[root.id]));
  document.addEventListener("DOMContentLoaded",() => load(sourceVersion),{once:true});
  }
  if (selector) {
    let change = 0, requestedMeasure = selectedMeasure();
    async function changeMeasure() {
      requestedMeasure = selectedMeasure();
      const id = ++change;
      const grid = document.querySelector(".barometer-grid");
      grid.setAttribute("aria-busy", "true");
      // Preserve the needle positions and open disclosures for the next paint.
      grid.inert = true;
      const updates = await Promise.all(measureChanges.map(prepare => prepare()));
      if (id !== change) return;
      for (const update of updates) update();
      grid.inert = false;
      grid.removeAttribute("aria-busy");
    }
    selector.addEventListener("change", changeMeasure);
    // Back can restore a form value silently, even after pageshow on a fresh page.
    window.addEventListener("pageshow", () => {
      setTimeout(() => {
        if (selectedMeasure() !== requestedMeasure) void changeMeasure();
      }, 0);
    });
    selector.disabled = false;
  }
})();
