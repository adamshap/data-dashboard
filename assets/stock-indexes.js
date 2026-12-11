"use strict";
const StockIndexes = (() => {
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
    if (!await changeSelection(ids,{newChart:!command.add})) return {error:"Could not load the requested stock index."};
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
      const period=command.period && ChartCommands.bounds([command.period[0] || data.dates[0],command.period[1] || latest()]);
      if (period) setCommandDateRange(period);
      else if (command.months) setCommandDateRange(recentCommandPeriod(command.months));
      else if (command.fullHistory) setRange("all");
      else if (command.years) setRange(command.years);
      else if (!command.add && !context.length) {
        const end=latest();
        setCommandDateRange([String(Number(end.slice(0,4))-10)+end.slice(4),end]);
      }
      message=rows.map(s=>s.name+" · "+(s.frequency==="Annual"?"year-end":"daily")+" closes through "+s.stock_closes.at(-1)[0]).join(". ");
    }
    draw();
    if (!command.add && context.length) {
      const noData=()=>ids.filter(id=>!chart.data.datasets.some(dataset=>dataset.seriesId===id && dataset.data.some(Number.isFinite)));
      if (noData().length && !command.period && !command.months && !command.month && !command.years && !command.fullHistory) {
        for (const item of chartSeries()) {
          const values=valuesFor(item,"series");
          if (values) showBasketPeriod({input:{dates:data.dates},values},null);
        }
        draw();
      }
      const missing=noData();
      if (missing.length) {
        const names=missing.map(id=>legendSeriesName(data.series.find(item=>item.id===id)));
        message+=" No observations in the displayed period for "+names.join(" and ")+".";
      }
    }
    return {message};
  }
  return {show};
})();
