"use strict";
const StockIndexes = (() => {
  const panel=document.getElementById("stock-indexes");
  const caption=document.getElementById("stock-index-caption");
  const buttons=[...panel.querySelectorAll("[data-index]")];
  let choice={};
  function choose(command={}) {
    choice=command;
    panel.open=true;
    caption.textContent="Choose a stock market index.";
    buttons.forEach(button=>button.setAttribute("aria-pressed","false"));
    buttons[0].focus({preventScroll:true});
    panel.scrollIntoView({block:"nearest"});
    return {message:caption.textContent};
  }
  async function show(command,context=[]) {
    if (command.indexes.includes("NASDAQ100")) {
      const link=document.createElement("a");
      link.href="https://fred.stlouisfed.org/series/NASDAQ100";link.textContent="View Nasdaq-100 at FRED";
      panel.open=true;caption.replaceChildren(link);
      return {message:"Nasdaq-100 history is available at the source link."};
    }
    const indexes=command.indexes;
    const ids=[...new Set([...(command.add ? selected : context.map(s=>s.id)),...indexes])];
    if (ids.length>7) return {error:"Remove a series before adding another stock index."};
    if (indexes.some(id=>!data.series.some(s=>s.id===id))) await load();
    if (indexes.some(id=>!data.series.some(s=>s.id===id))) return {error:"Stock index data are temporarily unavailable."};
    if (!command.add) chartAnalysis.splice(0);
    if (!await changeSelection(ids)) return {error:"Could not load the requested stock index."};
    const rows=indexes.map(id=>data.series.find(s=>s.id===id));
    if (command.month) {
      const month=new Date().toLocaleDateString("sv-SE",{timeZone:"America/New_York"}).slice(0,7);
      if (rows.every(s=>s.through<month)) {
        caption.textContent="No closes published for this month. Latest available: "+latest()+".";
      } else {
        setCommandDateRange([month,month]);
        caption.textContent="Showing this month's published closes.";
      }
    } else {
      if (!command.add && !context.length) {
        const end=latest();
        setCommandDateRange([String(Number(end.slice(0,4))-10)+end.slice(4),end]);
      }
      caption.textContent=rows.map(s=>s.name+" · "+(s.frequency==="Annual"?"year-end":"daily")+" closes through "+s.stock_closes.at(-1)[0]).join(". ");
    }
    buttons.forEach(button=>button.setAttribute("aria-pressed",String(ids.includes(button.dataset.index))));
    draw();
    return {message:caption.textContent};
  }
  for (const button of buttons) button.addEventListener("click",async ()=>{
    const result=await show({...choice,indexes:[button.dataset.index]});
    if (result.error) caption.textContent=result.error;
  });
  return {choose,show};
})();
