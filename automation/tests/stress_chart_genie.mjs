import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { runInNewContext } from "node:vm";
import { pathToFileURL } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import parser from "../../assets/chart-command-parser.mjs";

const app = readFileSync(new URL("../../app.js", import.meta.url), "utf8");
const renderer = readFileSync(new URL("../../assets/chart-commands.js", import.meta.url), "utf8");
const chartLabels = runInNewContext(renderer + "\nChartCommands.chartLabelRequest;");
const residualization = runInNewContext(app.slice(app.indexOf("function residualizationRequest("),
  app.indexOf("function deriveResidualizedValues(")) + "\nresidualizationRequest;");

const indicators = [
  ["cpi", "CPI", "headline CPI"], ["core", "core PCE", "core PCE inflation"],
  ["headline", "headline PCE", "PCE inflation"], ["unrate", "unemployment", "unemployment rate"],
  ["real_gdp", "real GDP", "real gross domestic product"], ["nominal_gdp", "nominal GDP", "current dollar GDP"],
  ["commodity_wti", "WTI", "WTI oil prices"], ["housing_starts", "housing starts", "HOUST"],
  ["industrial_production", "industrial production", "INDPRO"], ["totalsl", "consumer credit", "total consumer credit"],
  ["jtsjol", "job openings", "open jobs"], ["effective_fed_funds", "fed funds rate", "federal funds rate"],
  ["treasury_10y", "10-year Treasury yield", "10 year Treasury yield"],
];
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const leads = ["show ", "plot ", "graph ", "chart ", "please show ", "shwo ", "can you show ", "could u plot ", ""];
const endings = ["", "?", ".", " please"];
const normalize = value => String(value || "").toLowerCase().replace(/[\[\]-]/g, " ").replace(/\s+/g, " ").trim();
const seriesMatches = (value, expected) => expected.some(alias => normalize(alias) === normalize(value));
const dateMatches = (actual, expected) => {
  const month = actual?.match(/^([a-z]+) (\d{4})$/i);
  if (month) {
    const index = months.findIndex(value => value.toLowerCase() === month[1].slice(0, 3).toLowerCase());
    return month[2] + "-" + String(index+1).padStart(2,"0") === expected;
  }
  return actual === expected || actual === expected + "-01";
};

function makeCase(family, choose) {
  const a = choose(indicators);
  const b = choose(indicators.filter(row=>row!==a));
  const y = choose(a.slice(1)), x = choose(b.slice(1));
  const year = 1998 + choose(27), month = choose(12);
  const iso = year + "-" + String(month+1).padStart(2,"0");
  const date = choose([String(year), iso, months[month]+" "+year]);
  const expectedDate = date===String(year) ? date : iso;
  const suffix = choose(endings);
  const timed = choose([false,true]) ? " since "+date : "";
  const lead = choose(leads);
  const result = (template,query,check,route="standard")=>({template,query:query+suffix,check,route});
  const chartRange = out=>!timed || dateMatches(out.period?.[0],expectedDate);
  const pair = out=>seriesMatches(out.series,a) && seriesMatches(out.other,b) ||
    seriesMatches(out.series,b) && seriesMatches(out.other,a);
  const compareJoin = choose(["versus","vs","against","alongside","verssu"]);
  const window = 2+choose(23), value = (5+choose(76))/10;
  switch (family) {
    case "plot":
      return result(lead.trim(),lead+y+timed,out=>out.action==="guidedChart"
        ? out.operation==="plot" && out.id===a[0] && !out.analysis && !out.rate &&
          (timed ? dateMatches(out.period?.[0],expectedDate) && out.period[1]===null : !out.period)
        : out.action==="range" && seriesMatches(out.series,a) && chartRange(out));
    case "comparison":
      return result(compareJoin,lead+y+" "+compareJoin+" "+x+timed,out=>chartRange(out) &&
        (out.action==="compare" && pair(out) || out.action==="comparePriceBasis" && out.series.toLowerCase()==="gdp" &&
          [a[0],b[0]].sort().join()==="nominal_gdp,real_gdp" && out.nominalFirst===(a[0]==="nominal_gdp")));
    case "add series": {
      const add = choose(["add ","include ","overlay ","pls add ","also add "]);
      const ending = choose([""," too"," to this chart"," on the same chart"]);
      return result(add.trim()+"/"+ending.trim(),add+y+ending,out=>
        (["select","addChartSeries"].includes(out.action) || ending===" too" && out.action==="repeatChart") &&
        seriesMatches(out.series,a));
    }
    case "date edit": {
      const phrase = choose(["last","show just the last","zoom to the last","keep the last","just the last","only show the last"]);
      return result(phrase,phrase+" "+window+" years",out=>out.action==="range" && !out.series && Number(out.years)===window);
    }
    case "normalization": {
      const phrase = choose(["normalize to 100 in","normalise to 100 at","rebase to 100 in","rebase at","index to 100 in"]);
      const query = phrase.replace(" "," "+y+" ")+ " "+date;
      return result(phrase,query,out=>out.action==="anchoredPath" && out.kind==="normalizedIndex" &&
        seriesMatches(out.series,a) && dateMatches(out.base,expectedDate));
    }
    case "cumulative growth": {
      const phrase = choose(["cumulative change in","cumulative growth of","cum growth in","cummulative growth of","compounded growth of"]);
      return result(phrase,phrase+" "+y+" since "+date,out=>out.action==="anchoredPath" && out.kind==="cumulativeGrowth" &&
        seriesMatches(out.series,a) && dateMatches(out.base,expectedDate));
    }
    case "moving average": {
      const phrase = choose(["add a","show the","take a","plot a"]);
      const centered = choose([false,true]);
      const mode = centered ? " centered" : "";
      return result(phrase+mode,phrase+" "+window+"-period"+mode+" moving average of "+y,out=>out.action==="overlay" &&
        out.kind===(centered?"centered":"rolling") && out.window===window && out.frequency==="period" && seriesMatches(out.series,a));
    }
    case "detrending": {
      const template = choose(["detrend %s using a linear trend","linear detrend %s","strip the linear trend from %s","detrend %s with HP filter"]);
      return result(template,template.replace("%s",y),out=>out.action==="overlay" && seriesMatches(out.series,a) &&
        (template.includes("HP") ? out.kind==="hpCycle" : out.kind==="detrend" && out.trend==="linear"));
    }
    case "scatter": {
      const fit = choose([false,true]);
      const format = choose(["scatter %s against %x","scatter plot %s vs %x","plot %s against %x as a scatter"]);
      return result(format,format.replace("%s",y).replace("%x",x)+(fit?" with a regression line":""),
        out=>out.action==="scatterPlot" && seriesMatches(out.series,a) && seriesMatches(out.other,b) && out.regression===fit);
    }
    case "labor flows": {
      const [code, left, right] = choose([[171,["U","unemployed","jobless"],["E","employed","employment"]],
        [174,["E","employed","employment"],["U","unemployed","jobless"]],
        [172,["N","NILF","not in LF"],["E","employed","employment"]]]);
      const units = choose([""," rate"," counts"]);
      const arrow = choose([" to "," -> "," into "," → "]);
      return result(arrow.trim()+units,lead+choose(left)+arrow+choose(right)+units,out=>out.action==="range" &&
        out.series==="[lns"+code+"00000"+(units===" rate"?"_rate":"")+"]");
    }
    case "inflation exclusions": {
      const [category,cpi,pce] = choose([["new cars","cpi_detail_seta01",6],["used cars","cpi_detail_seta02",13],
        ["washing machines","cpi_detail_sehk01",30]]);
      const basis = choose(["CPI","PCE"]), exclusion=choose([" less "," without "," excluding "," ex "," w/o "]);
      return result(basis+exclusion,lead+basis+exclusion+category,out=>out.action===(basis==="CPI"?"cpiBasket":"pceBasket") &&
        out.categoryId===(basis==="CPI"?cpi:pce));
    }
    case "reference target": {
      const template=choose(["add a % target","add the % target","change the target to %","replace the target with %"]);
      return result(template,template.replace("%",value+"%"),out=>out.level===value &&
        (template.startsWith("add") ? out.action==="referenceLine" && out.target : out.action==="changeReference" && out.targetOnly));
    }
    case "residualization": {
      const phrase=choose(["residualize","residualise","resid","rez","res","res."]);
      const join=choose([" on "," wrt "," w.r.t. "," w/r/t "," with respect to "," ~ "," controlling for "]);
      const c=choose(indicators.filter(row=>row!==a && row!==b));
      const controls=x+choose([" and ",", "," + "])+choose(c.slice(1));
      return result(phrase+join.trim(),phrase+" "+y+join+controls,out=>out.action==="residualize" && out.series===y && out.controls===controls,"residualization");
    }
    case "chart labels": {
      const [key,label]=choose([["title","chart title"],["x","x-axis label"],["y","left axis label"],["right","right axis label"]]);
      const phrase=choose(["label","change","set","rename"]);
      const caption=y+" and "+x+" ("+year+")";
      return result(phrase+" "+label,phrase+" the "+label+" to \""+caption+"\"",out=>out.action==="chartText" &&
        out.key===key && out.text===caption,"chart labels");
    }
    default: throw new Error("Unknown request family: "+family);
  }
}

const families = ["plot","comparison","add series","date edit","normalization","cumulative growth","moving average",
  "detrending","scatter","labor flows","inflation exclusions","reference target","residualization","chart labels"];

// Run the distinct corpus with: node automation/tests/stress_chart_genie.mjs 1000000 report.json --variants
const variants=process.argv.includes("--variants") || workerData?.[2]
  ? await import("./request_variants.mjs") : null;

function original(i) {
  // Seed by case index so a pilot and a full run agree across worker counts.
  let state = Math.imul(i+19,0x9e3779b1)>>>0;
  const choose = values=>{
    state ^= state<<13;state ^= state>>>17;state ^= state<<5;
    const index = Math.floor((state>>>0)/4294967296*(typeof values==="number" ? values : values.length));
    return typeof values==="number" ? index : values[index];
  };
  const family=families[i%families.length];
  return {family,...makeCase(family,choose)};
}

function run(start,end,indices) {
  const stats = {};
  for (let i=start;i<end;i++) {
    const index=indices ? indices[i-start] : i;
    const {family,template,query,check,route}=indices ? variants.variant(index,original) : original(index);
    const row=stats[family]??={passed:0,wrong:0,unrecognized:0,groups:{}};
    try {
      const text=indices ? variants.rewrite(query) : query;
      const parts = route==="standard" ? parser.split(text) : [text];
      const out = parts.length===1 ? (route==="residualization" ? residualization(text) :
        route==="chart labels" ? chartLabels(text) : parser.parse(parts[0])) : null;
      if (out && check(out)) {row.passed++;continue;}
      const status=out?"wrong":"unrecognized";
      row[status]++;
      const key=template+" → "+(out?.action || "no match");
      const group=row.groups[key]??={count:0,examples:[]};
      group.count++;
      if (group.examples.length<3) group.examples.push({index:i,query,out});
    } catch (error) {
      row.wrong++;
      const group=row.groups.exception??={count:0,examples:[]};
      group.count++;
      if (group.examples.length<3) group.examples.push({index:i,query,error:String(error)});
    }
  }
  return stats;
}

export {families, original, chartLabels, residualization};
if (isMainThread && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = Number(process.argv[2] || 5_000_000), output = process.argv[3], start = Date.now();
  if (!Number.isSafeInteger(count) || count<1) throw new Error("Specify a positive number of requests.");
  if (variants && count!==1000000) throw Error("--variants requires exactly 1000000 requests");
  const indices=variants ? variants.uniqueIndices(count,original) : undefined;
  const workers = Math.min(10,availableParallelism(),count);
  const parts = await Promise.all(Array.from({length:workers},(_,index)=>new Promise((resolve,reject)=>{
    const worker = new Worker(new URL(import.meta.url),{workerData:[
      Math.floor(index*count/workers),Math.floor((index+1)*count/workers),
      indices?.slice(Math.floor(index*count/workers),Math.floor((index+1)*count/workers))]});
    worker.on("message",resolve);
    worker.on("error",reject);
    worker.on("exit",code=>{if(code) reject(new Error("Request worker exited: "+code));});
  })));
  const report={count,seconds:(Date.now()-start)/1000,families:{}};
  for (const part of parts) for (const [family,row] of Object.entries(part)) {
    const total=report.families[family]??={passed:0,wrong:0,unrecognized:0,groups:{}};
    for (const field of ["passed","wrong","unrecognized"]) total[field]+=row[field];
    for (const [name,group] of Object.entries(row.groups)) {
      const combined=total.groups[name]??={count:0,examples:[]};
      combined.count+=group.count;
      for (const ex of group.examples)
        if (combined.examples.length<3 && !combined.examples.some(old=>old.query===ex.query)) combined.examples.push(ex);
    }
  }
  // These generated families expect a chart/edit, not a choice. An unexpected
  // clarification stays a wrong result, rather than being credited as correct.
  report.kind=indices ? "distinct_request_variants" : "generated_parser_checks";
  if (indices) report.distinctRequests=indices.length;
  report.correct=Object.values(report.families).reduce((sum,row)=>sum+row.passed,0);
  report.clarifications=0;
  report.misses=Object.values(report.families).reduce((sum,row)=>sum+row.wrong+row.unrecognized,0);
  if (report.correct+report.clarifications+report.misses!==count) throw Error("Request accounting mismatch");
  if (output) writeFileSync(output,JSON.stringify(report,null,2)+"\n");
  console.table(Object.fromEntries(Object.entries(report.families).map(([name,{passed,wrong,unrecognized}])=>
    [name,{passed,wrong,unrecognized}])));
  console.log(count.toLocaleString("en-US")+" requests in "+report.seconds.toFixed(1)+" seconds");
  const summary=["### Generated Chart Genie parser checks", "",
    `Correct **${report.correct}** · Appropriate clarifications **${report.clarifications}** · Misses **${report.misses}**`,
    "", "These generated cases expect a chart/edit; unexpected clarifications count as misses.",
    ...Object.entries(report.families).flatMap(([family,row])=>Object.entries(row.groups)
      .map(([reason,group])=>`- ${family} / ${reason}: ${group.count} — ${group.examples[0]?.query || "exception"}`))].join("\n")+"\n";
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary);
  if (Object.values(report.families).some(row=>row.wrong || row.unrecognized)) process.exitCode=1;
} else if (!isMainThread) {
  parentPort.postMessage(run(...workerData));
}
