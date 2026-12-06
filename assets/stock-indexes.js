"use strict";
const StockIndexes = (() => {
  const panel=document.getElementById("stock-indexes");
  const frame=panel.querySelector("iframe"), source=document.getElementById("stock-index-source");
  const names={NASDAQCOM:"Nasdaq Composite",NASDAQ100:"Nasdaq-100",SP500:"S&P 500"};
  const macroCodes={core:"PCEPILFE",headline:"PCEPI",cpi:"CPIAUCSL",core_cpi:"CPILFESL",unrate:"UNRATE"};
  const transformations={reported:"lin",level:"lin",year:"pc1",monthly:"pch"};
  let current=[];
  function show(command,context=[]) {
    const indexes=[...new Set([...(command.add && panel.open ? current : []),...command.indexes])].filter(id=>names[id]);
    if (!indexes.length) return {error:"Choose a stock index."};
    const ids=[...indexes], units=ids.map(()=>"lin"), sides=ids.map(()=>"left");
    const labels=indexes.map(id=>names[id]), unavailable=[];
    for (const item of context) {
      const code=macroCodes[item.id] || (/FRED/i.test(item.source) && /^[A-Z][A-Z0-9]+$/.test(item.code) ? item.code : null);
      const unit=transformations[item.rate];
      if (code && unit && !ids.includes(code)) {
        ids.push(code); units.push(unit); sides.push("right"); labels.push(item.name);
      } else if (!code || !unit) unavailable.push(item.name);
    }
    const params=new URLSearchParams({id:ids.join(","),transformation:units.join(","),scale:sides.join(","),
      height:"320",width:String(Math.max(280,Math.min(900,panel.parentElement.clientWidth-20))),show_legend:"yes"});
    if (command.month) {
      const now=new Date(),month=new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",timeZone:"America/New_York"}).formatToParts(now);
      const start=month.find(p=>p.type==="year").value+"-"+month.find(p=>p.type==="month").value+"-01";
      params.set("cosd",ids.map(()=>start).join(","));
    } else if (context.length && document.getElementById("start").value) {
      params.set("cosd",ids.map(()=>document.getElementById("start").value+"-01").join(","));
    }
    current=indexes;
    panel.open=true;
    frame.title=labels.join(" and ")+" — FRED";
    frame.src="https://fred.stlouisfed.org/graph/graph-landing.php?"+params;
    source.href="https://fred.stlouisfed.org/graph/?"+params;
    frame.hidden=false; source.hidden=false;
    for (const button of panel.querySelectorAll("[data-index]"))
      button.setAttribute("aria-pressed",String(indexes.includes(button.dataset.index)));
    const message=labels.join(" and ")+". Stock indexes are daily closing levels in index points."+
      (unavailable.length ? " Shown separately on the main chart: "+unavailable.join(", ")+"." : "");
    document.getElementById("stock-index-caption").textContent=message;
    panel.scrollIntoView({block:"nearest"});
    return {message};
  }
  for (const button of panel.querySelectorAll("[data-index]"))
    button.addEventListener("click",()=>show({indexes:[button.dataset.index]}));
  return {show};
})();
