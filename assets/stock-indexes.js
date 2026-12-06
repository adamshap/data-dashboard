"use strict";
const StockIndexes = (() => {
  const panel=document.getElementById("stock-indexes");
  const frame=panel.querySelector("iframe"), source=document.getElementById("stock-index-source");
  const names={NASDAQCOM:"Nasdaq Composite",NASDAQ100:"Nasdaq-100",SP500:"S&P 500",RUT:"Russell 2000"};
  const macroCodes={core:"PCEPILFE",headline:"PCEPI",cpi:"CPIAUCSL",core_cpi:"CPILFESL",unrate:"UNRATE"};
  const transformations={reported:"lin",level:"lin",year:"pc1",monthly:"pch"};
  let current=[];
  const histories={
    SP500:{url:"https://historyofmarket.com/api/sp500/price.json",key:"close"},
    NASDAQCOM:{url:"https://historyofmarket.com/api/nasdaq/composite.json",key:"value"},
    RUT:{url:"assets/russell-2000-year-end.json"}
  };
  const plot=panel.querySelector(".index-history-plot"), caption=document.getElementById("stock-index-caption");
  const credit=document.getElementById("stock-index-credit");
  const dateLabel=stamp=>new Date(stamp).toISOString().slice(0,10);
  const number=new Intl.NumberFormat("en-US",{maximumFractionDigits:2,minimumFractionDigits:2});
  let activeRequest=0, historyChart;
  function reset() {
    activeRequest++;
    historyChart?.destroy(); historyChart=null;
    plot.hidden=true; credit.hidden=true; credit.replaceChildren();
    frame.hidden=true; frame.removeAttribute("src"); source.hidden=true;
    for (const button of panel.querySelectorAll("[data-index]")) button.setAttribute("aria-pressed","false");
  }
  function choose() {
    reset(); current=[]; panel.open=true;
    caption.textContent="Choose a stock market index.";
    panel.querySelector("[data-index]").focus({preventScroll:true});
    panel.scrollIntoView({block:"nearest"});
    return {message:caption.textContent};
  }
  function link(label,href) {
    const a=document.createElement("a");a.textContent=label;a.href=href;return a;
  }
  async function history(id) {
    reset();
    const request=activeRequest, annual=id==="RUT";
    current=[id]; panel.open=true;
    panel.querySelector('[data-index="'+id+'"]').setAttribute("aria-pressed","true");
    caption.textContent="Loading "+names[id]+"…";
    panel.scrollIntoView({block:"nearest"});
    try {
      const feed=histories[id], response=await fetch(feed.url);
      if(!response.ok) throw new Error();
      const body=await response.json();
      if(request!==activeRequest) return;
      const points=body.series.map(row=>annual ? {x:Date.UTC(row[0],11,31),y:row[1]}
        : {x:Date.parse(row.date),y:row[feed.key]});
      if(points.length<2 || points.some((v,i)=>!Number.isFinite(v.x) || !(v.y>0) || (i && v.x<=points[i-1].x))) throw new Error();
      const first=points[0], last=points.at(-1);
      const period=v=>annual ? dateLabel(v.x).slice(0,4) : dateLabel(v.x);
      caption.textContent=names[id]+" · "+(annual ? "Year-end closes" : "Daily closes")+" · "+period(first)+" to "+period(last)+
        " · Latest in this chart: "+number.format(last.y)+" index points.";
      if (annual) {
        credit.append("Year-end levels adapted from ",link(body.credit,body.source)," · ",link("CC BY-SA 4.0",body.license),
          ". ",link("Current Russell 2000 index","https://www.cboe.com/us/indices/dashboard/rut/"));
      } else {
        credit.append("Source: ",link(body._attribution,body._canonical)," · ",link("Data licence",body._terms));
        if(id==="SP500") credit.append(". Observations before the 1957 launch use predecessor history.");
      }
      credit.hidden=false; plot.hidden=false;
      const canvas=plot.querySelector("canvas"); canvas.setAttribute("aria-label",caption.textContent);
      historyChart=new Chart(canvas,{type:"line",data:{datasets:[{label:names[id],data:points,
        borderColor:"#205977",borderWidth:1.6,pointRadius:annual?2:0,pointHitRadius:8}]},
        options:{responsive:true,maintainAspectRatio:false,animation:false,parsing:false,normalized:true,
          interaction:{mode:"nearest",axis:"x",intersect:false},
          scales:{x:{type:"linear",min:first.x,max:last.x,ticks:{maxTicksLimit:7,callback:v=>new Date(v).getUTCFullYear()}},
            y:{title:{display:true,text:"Index points"}}},
          plugins:{legend:{display:false},decimation:{enabled:true,algorithm:"min-max"},
            tooltip:{callbacks:{title:items=>annual?String(new Date(items[0].parsed.x).getUTCFullYear()):dateLabel(items[0].parsed.x),
              label:item=>names[id]+": "+number.format(item.parsed.y)}}}}});
    } catch {
      if(request!==activeRequest) return;
      caption.textContent="Could not load "+names[id]+". Select it to retry.";
    }
  }
  function show(command,context=[]) {
    const indexes=[...new Set([...(command.add && panel.open ? current : []),...command.indexes])].filter(id=>names[id]);
    if (!indexes.length) return {error:"Choose a stock index."};
    if (indexes.length===1 && histories[indexes[0]] && (!context.length && !command.month || indexes[0]==="RUT")) {
      history(indexes[0]);
      return {message:"Showing "+names[indexes[0]]+" index history."};
    }
    if (indexes.includes("RUT")) return {error:"Russell 2000 is available separately as a year-end series."};
    reset();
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
  return {show,choose};
})();
