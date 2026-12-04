/* Compact inflation/activity dials with responsive, accessible history charts. */
(() => {
  "use strict";
  for (const root of document.querySelectorAll("#inflation-3-barometer, #inflation-12-barometer, #activity-barometer, #consumption-barometer, #wage-barometer, #tightness-barometer, #employment-barometer")) {
  const horizon = root.id === "inflation-12-barometer" ? 12 : 3;
  const activity = root.id === "activity-barometer";
  const consumption = root.id === "consumption-barometer";
  const employment = root.id === "employment-barometer";
  const wage = root.id === "wage-barometer", tightness = root.id === "tightness-barometer", labor = wage || tightness || employment;
  const barometerName = consumption ? "Real Consumption Barometer" : employment ? "Employment Barometer" : wage ? "Wage Pressure Barometer" : tightness ? "Labor Market Tightness Barometer" : activity ? "Real Activity Barometer" : "Inflation Barometer";
  const displayValue = value => employment ? (value > 0 ? "+" : "") + Math.round(value).toLocaleString("en-US") + "k" : value.toFixed(2) + (tightness ? " V/U" : "%");
  const referenceText = value => consumption ? "10-year growth: " + displayValue(value) : employment ? "Estimated breakeven: " + (Math.round(value / 10) * 10).toLocaleString("en-US") + "k jobs/month" : tightness ? "Reference: V/U = 1" : (wage ? "Nominal wage target: " : "CBO potential growth: ") + displayValue(value);
  const ns = "http://www.w3.org/2000/svg";
  let request = 0, historyData = [], sourceVersion;
  const desktop = window.matchMedia("(min-width: 1024px)");
  const historyPanel = root.querySelector(".barometer-history");
  const historySummary = historyPanel.querySelector("summary");
  function syncHistoryLayout() {
    const fixedHistory = desktop.matches && (activity || consumption);
    historyPanel.open = fixedHistory;
    historySummary.tabIndex = fixedHistory ? -1 : 0;
    historySummary.setAttribute("aria-disabled",String(fixedHistory));
    if (historyData.length) renderHistory(historyData);
  }
  historySummary.addEventListener("click",event => { if (desktop.matches && (activity || consumption)) event.preventDefault(); });
  desktop.addEventListener("change",syncHistoryLayout);
  syncHistoryLayout();
  const node = (tag, attributes = {}, text) => {
    const el = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
    if (text !== undefined) el.textContent = text;
    return el;
  };
  function renderHistory(history) {
    const svg = root.querySelector(".barometer-history-chart");
    const tooltip = root.querySelector(".barometer-history-tooltip");
    const host = root.querySelector(".barometer-history");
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
    const area=`M${left},${y(.5).toFixed(2)} `+history.map((row,i)=>`L${x(time[i]).toFixed(2)},${y(row.position).toFixed(2)}`).join(" ")+` L${right},${y(.5).toFixed(2)} Z`;
    const marks = [node("title", {}, "Historical "+barometerName+" readings"),defs,
      node("path",{d:area,fill:"url(#"+root.id+"-history-temperature)","fill-opacity":.92,"pointer-events":"none",class:"barometer-history-area"}),
      node("line", {x1:left,y1:y(.5),x2:right,y2:y(.5),class:"barometer-target-line"}),
      node("polyline", {points:history.map((row,i) => `${x(time[i]).toFixed(2)},${y(row.position).toFixed(2)}`).join(" "),class:"barometer-history-line"})];
    const years = [new Date(first).getUTCFullYear(), Math.round((new Date(first).getUTCFullYear() + new Date(last).getUTCFullYear()) / 2), new Date(last).getUTCFullYear()];
    years.forEach((year,i) => marks.push(node("text", {x:i === 0 ? left : i === 2 ? right : x(Date.UTC(year,0,1)),y:height-6,"text-anchor":i===0?"start":i===2?"end":"middle",class:"barometer-year"},String(year))));
    const guide = node("line", {y1:top,y2:bottom,class:"barometer-hover-guide",visibility:"hidden"});
    svg.replaceChildren(...marks,guide);
    let active = history.length - 1;
    const formatDate = date => new Intl.DateTimeFormat("en-US",{month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(date + "-01T00:00:00Z"));
    function show(index) {
      active = Math.max(0,Math.min(history.length-1,index));
      const row = history[active], px = x(time[active]);
      tooltip.querySelector(".barometer-tooltip-date").textContent = formatDate(row.date) + (labor ? " Ã‚Â· for "+(wage ? row.target_period.replace("Q"," Q") : formatDate(row.target_period)) : activity ? " Ã‚Â· Q"+Math.ceil(Number(row.date.slice(5))/3) : "") + (active === history.length-1 ? " Ã‚Â· Current" : "");
      const value = Math.abs(row.value) < .005 ? 0 : row.value;
      tooltip.querySelector(".barometer-tooltip-value").textContent = displayValue(value);
      if (activity || labor || consumption) tooltip.querySelector(".barometer-tooltip-reference").textContent = referenceText(row.benchmark);
      tooltip.hidden = false;
      const box = svg.getBoundingClientRect(), bounds = host.getBoundingClientRect();
      tooltip.style.left = Math.max(0,Math.min(bounds.width-tooltip.offsetWidth,box.left-bounds.left+px/width*box.width-tooltip.offsetWidth/2)) + "px";
      tooltip.style.top = (box.top-bounds.top-tooltip.offsetHeight-5) + "px";
      guide.setAttribute("x1",px);guide.setAttribute("x2",px);guide.setAttribute("visibility","visible");
    }
    function hide() {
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
    svg.onpointermove = event => { if (event.pointerType === "mouse") inspect(event); };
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
  }
  async function load(expectedVersion) {
    if (expectedVersion) sourceVersion=expectedVersion;
    expectedVersion=expectedVersion || sourceVersion;
    const current = ++request;
    try {
      const response = await fetch((consumption ? "consumption-barometer.json?v=" : labor ? (employment ? "employment-barometer.json?v=" : wage ? "wage-barometer.json?v=" : "tightness-barometer.json?v=") : activity ? "activity-barometer.json?v=" : horizon === 12 ? "barometer-year.json?v=" : "barometer-quarter.json?v=") + (expectedVersion || Date.now()), {cache:"no-store"});
      if (!response.ok) throw Error("Barometer unavailable");
      const result = await response.json();
      if (current !== request) return;
      if (expectedVersion && result.version !== expectedVersion) throw Error("Barometer updating");
      if (employment ? result.target_rate !== "monthly_change" : wage || activity ? result.target_rate !== "quarterly_annualized" : result.forecast_horizon_months !== horizon) throw Error("Barometer horizon unavailable");
      const expectedModel = activity || labor || consumption ? "xgboost" : "ridge";
      if (result.model !== expectedModel) throw Error("Barometer model updating");
      if (!activity && !labor && result.target_rate !== (horizon === 12 ? "forward_twelve_month" : "forward_three_month_annualized")) throw Error("Forecast rate unavailable");
      if (labor && result.units !== (employment ? "thousands" : wage ? "percent" : "ratio")) throw Error("Labor units unavailable");
      if (employment && (result.estimator_method !== "xgboost-payroll-consensus-residual-v2" || result.kind !== "employment")) throw Error("Employment model updating");
      if (labor && !employment && (result.estimator_method !== "xgboost-labor-v1" || result.kind !== (wage ? "wage" : "tightness"))) throw Error("Labor model updating");
      if (activity && result.estimator_method !== "xgboost-direct-gdp-v3") throw Error("Activity model updating");
      if (!["percent","ratio","thousands","standard_deviations_from_2_percent_target"].includes(result.units)) throw Error("Barometer units unavailable");
      if (!Number.isFinite(result.position) || result.position < 0 || result.position > 1 || !/^\d{4}-\d{2}$/.test(activity || labor ? result.as_of_month : result.as_of) || !result.history?.length || result.history.some(row => !/^\d{4}-\d{2}$/.test(row.date) || !Number.isFinite(row.position) || !Number.isFinite(row.value) || row.position<0 || row.position>1)) throw Error("Invalid barometer data");
      if (consumption && (result.kind !== "consumption" || !Number.isFinite(result.benchmark) || result.history.some(row => !Number.isFinite(row.benchmark)))) throw Error("Consumption benchmark unavailable");
      const latestValue = result.history.at(-1).value;
      root.querySelector(".barometer-reading").textContent = displayValue(latestValue);
      const angle = Math.PI * (1 - result.position), needle = root.querySelector(".barometer-needle");
      needle.setAttribute("x2",(240 + 166 * Math.cos(angle)).toFixed(3));
      needle.setAttribute("y2",(207 - 166 * Math.sin(angle)).toFixed(3));
      if (activity || labor) {
        if (!Number.isFinite(result.benchmark) || result.history.some(row=>!Number.isFinite(row.benchmark))) throw Error("Potential-growth benchmark unavailable");
        root.querySelector(".barometer-reference").textContent=employment ? (Math.round(result.benchmark)).toLocaleString("en-US")+"k estimated breakeven" : tightness ? "V/U = 1" : result.benchmark.toFixed(1)+(wage ? "% nominal wage target" : "% potential growth");
        root.querySelector(".barometer-reading-label").textContent=employment ? "Payroll nowcast Ã‚Â· "+new Intl.DateTimeFormat("en-US",{month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(result.target_period+"-01T00:00:00Z")) : wage ? "ECI nowcast Ã‚Â· "+result.target_period.replace("Q"," Q")+" (annualized)" : tightness ? "V/U forecast Ã‚Â· "+new Intl.DateTimeFormat("en-US",{month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(result.target_period+"-01T00:00:00Z")) : "GDP nowcast Ã‚Â· "+result.target_quarter.replace("Q"," Q")+" (annualized)";
        root.querySelector(".barometer-dial").setAttribute("aria-label",labor ? barometerName+": "+displayValue(latestValue)+". "+referenceText(result.benchmark)+"." : "Current-quarter GDP growth nowcast "+latestValue.toFixed(2)+"%, relative to CBO potential growth of "+result.benchmark.toFixed(2)+"%.");
        root.querySelector(".barometer-period").textContent="As of "+new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}).format(new Date(result.as_of+"T00:00:00Z"));
        if (employment) root.querySelector(".barometer-benchmark-vintage").textContent=result.benchmark_source.current==="Murray and Vidangos" ? "Published estimates through "+result.benchmark_source.published_through.replace("Q"," Q")+"." : "CBO projection vintage: "+new Intl.DateTimeFormat("en-US",{month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(result.benchmark_source.vintage+"-01T00:00:00Z"))+".";
        if (activity) root.querySelector(".barometer-cbo-date").textContent="CBO source updated "+new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}).format(new Date(result.benchmark_source.updated+"T00:00:00Z"))+".";
      } else {
        const horizonLabel = horizon === 12 ? "Next 12 months" : "Next 3 months Ã‚Â· annualized";
        const inflationLabel = horizon === 12 ? "Headline PCE inflation" : "Annualized headline PCE inflation";
        root.querySelector(".barometer-reading-label").textContent=horizonLabel;
        if (consumption) {
          root.querySelector(".barometer-reference").textContent = result.benchmark.toFixed(1) + "% trend growth";
          root.querySelector(".barometer-dial").setAttribute("aria-label", "Annualized real consumption growth over the next three months: " + displayValue(latestValue));
        } else {
          root.querySelector(".barometer-history-tooltip span:last-child").textContent=horizonLabel;
          root.querySelector(".barometer-dial").setAttribute("aria-label","Current inflation pressure " + (result.position > .5 ? "above" : result.position < .5 ? "below" : "at") + " the 2% target. " + inflationLabel + " over the next "+horizon+" months " + latestValue.toFixed(2) + "%.");
        }
        const formatMonth = m => new Intl.DateTimeFormat("en-US",{month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(m + "-01T00:00:00Z"));
        root.querySelector(".barometer-period").textContent = formatMonth(result.as_of)+" Ã¢â‚¬â€œ "+formatMonth(result.target_end);
      }
      root.querySelector(".barometer-dial").removeAttribute("hidden");
      root.querySelector(".barometer-status").hidden = true;
      root.querySelector(".barometer-history").hidden = false;
      historyData = result.history;
      renderHistory(historyData);
    } catch (error) {
      if (current !== request) return;
      root.querySelector(".barometer-dial").setAttribute("hidden", "");
      root.querySelector(".barometer-history").hidden = true;
      root.querySelector(".barometer-status").textContent = "Barometer updating. Please check again shortly.";
      root.querySelector(".barometer-status").hidden = false;
    }
  }
  if (activity || labor || consumption) {
    document.addEventListener("visibilitychange",()=>{if(document.visibilityState === "visible") load(sourceVersion);});
    setInterval(()=>{if(document.visibilityState === "visible") load(sourceVersion);},300000);
  }
  window.addEventListener(labor ? "labor-data-updated" : (activity || consumption) ? "activity-data-updated" : "inflation-data-updated",event => load(event.detail.version));
  document.addEventListener("DOMContentLoaded",() => load(typeof version === "string" ? version : undefined),{once:true});
  }
})();
