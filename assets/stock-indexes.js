"use strict";
const StockIndexes = (() => {
  function choose(command={}) {
    const choiceKey="stock-market-index";
    const id=commandChoiceOverrides?.get(choiceKey);
    if (id) return show({...command,indexes:[id]});
    return {error:"Choose a stock market index.",choiceKey,
      candidates:[{id:"SP500"},{id:"NASDAQCOM"},{id:"RUT"}],
      choiceLabels:["S&P 500","Nasdaq Composite","Russell 2000"]};
  }
  async function show(command,context=[]) {
    if (command.indexes.includes("NASDAQ100"))
      return {message:"Nasdaq-100 history is available from FRED.",links:[["Nasdaq-100 at FRED","https://fred.stlouisfed.org/series/NASDAQ100"]]};
    let message;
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
        message="No closes published for this month. Latest available: "+latest()+".";
      } else {
        setCommandDateRange([month,month]);
        message="Showing this month's published closes.";
      }
    } else {
      if (!command.add && !context.length) {
        const end=latest();
        setCommandDateRange([String(Number(end.slice(0,4))-10)+end.slice(4),end]);
      }
      message=rows.map(s=>s.name+" Â· "+(s.frequency==="Annual"?"year-end":"daily")+" closes through "+s.stock_closes.at(-1)[0]).join(". ");
    }
    draw();
    return {message};
  }
  return {choose,show};
})();
