"use strict";
const StockIndexes = (() => {
  function request(command,input) {
    const q=input.toLowerCase().replace(/\s+/g," ");
    // The index list is in catalog order. Both a plotted spread and a named
    // subtraction depend on which index the user mentioned first.
    if (command.indexes.length===2 && command.indexes.includes("SP500") && command.indexes.includes("NASDAQCOM")) {
      const names=[...q.matchAll(/\b(?:s *&? *p *500|nasdaq(?: composite|com)?)\b/g)];
      const indexes=names.map(m=>m[0][0]==="s" ? "SP500" : "NASDAQCOM");
      if (indexes.length===2 && indexes[0]!==indexes[1]) {
        const between=q.slice(names[0].index+names[0][0].length,names[1].index).trim();
        const reverse=/\bsubtract (?:the )?$/.test(q.slice(0,names[0].index)) && /^from(?: the)?$/.test(between);
        const subtract=!command.add && !command.macro?.length && (reverse || /^(?:minus|[-−])(?: the)?$/.test(between));
        command={...command,indexes:reverse ? indexes.reverse() : indexes,subtract};
      }
    }
    if (command.period || command.months || command.years || command.month || command.fullHistory) return command;
    if (/\b(?:ytd|year[ -]to[ -]date|this year|last (?:calendar )?year)\b/.test(q)) {
      const previousYear=/\blast (?:calendar )?year\b/.test(q);
      const year=Number(new Date().toLocaleDateString("sv-SE",{timeZone:"America/New_York"}).slice(0,4))-
        Number(previousYear);
      return {...command,period:[String(year),String(year)],currentMarketYear:!previousYear};
    }
    const quarters=q.match(/\b(?:between|from) (q[1-4] \d{4}|\d{4}[ -]?q[1-4]) (?:to|and|through) (q[1-4] \d{4}|\d{4}[ -]?q[1-4])\b/);
    if (quarters) return {...command,period:quarters.slice(1)};
    const span=typeof ChartAnalystRequests!=="undefined" && ChartAnalystRequests.window(input);
    if (span) return {...command,...span};
    const dates=[...q.matchAll(/\b(?:in|during|for) (?:(?:the )?(?:calendar )?year )?(q[1-4] \d{4}|\d{4}(?:[ -]?q[1-4]|-\d\d)?|[a-z]{3,9}\.? \d{4})\b/g)];
    if (dates.length>1) return {error:"Which single period should I use for the stock indexes?",clarification:true,keepChart:true};
    const stamp=dates[0]?.[1].replace(".","");
    return stamp ? {...command,period:[stamp,stamp]} : command;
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
    const rows=indexes.map(id=>data.series.find(s=>s.id===id));
    const end=rows.map(row=>row.through).sort().at(-1);
    const period=command.period && ChartCommands.bounds([command.period[0] || data.dates[0],command.period[1] || end]);
    if (command.period && !period) return {error:"Which date range should I use for the stock indexes?",clarification:true,keepChart:true};
    if (period) {
      try {await DashboardData.ensure(data,indexes);}
      catch {return {error:"Could not load the requested stock index.",keepChart:true};}
      if (!rows.some(row=>row.stock_closes?.some(([day])=>day.slice(0,7)>=period[0] && day.slice(0,7)<=period[1])))
        return {error:command.currentMarketYear && rows.every(row=>row.stock_closes?.at(-1)?.[0]?.slice(0,4)<period[0].slice(0,4))
          ? "No stock index closes are available here for "+period[0].slice(0,4)+" yet."
          : "No stock index observations are available in that period.",keepChart:true};
    }
    if (command.subtract) return showGap({action:"namedGap",series:"["+indexes[0]+"]",other:"["+indexes[1]+"]",
      period,months:command.months || (command.years && command.years*12)});
    if (!command.add) chartAnalysis.splice(0);
    if (!await changeSelection(ids,{newChart:!command.add})) return {error:"Could not load the requested stock index."};
    if (command.month) {
      const month=new Date().toLocaleDateString("sv-SE",{timeZone:"America/New_York"}).slice(0,7);
      if (rows.every(s=>s.through<month)) {
        message="No closes published for this month. Latest available: "+latest()+".";
      } else {
        setCommandDateRange([month,month]);
        message="Showing this month's published closes.";
      }
    } else {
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
  return {request,show};
})();
