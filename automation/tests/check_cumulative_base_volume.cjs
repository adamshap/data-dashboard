"use strict";
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {resolve} = require("node:path");
const vm = require("node:vm");

const root = resolve(__dirname, "../..");
const context = vm.createContext({});
vm.runInContext(readFileSync(resolve(root, "assets/chart-commands.js"), "utf8"), context);
const app = readFileSync(resolve(root, "app.js"), "utf8");
vm.runInContext(app.slice(app.indexOf("function commandBaseBounds("), app.indexOf("async function showAnchoredPath(")), context);
const {cumulativeBaseRequest} = context;

const phrases = [
  "show since", "plot since", "show from", "show me from", "show it since", "show this from",
  "show the same since", "plot that from", "graph since", "display from", "use since",
  "do from", "try it from", "make that from", "calculate it from", "compute from",
  "recalculate from", "redo since", "rerun from", "shwo sicne", "plt frm", "show form",
  "since", "from", "starting in", "beginning in", "as of", "back to", "start in",
  "start from", "start it in", "begin from", "begin it in", "reanchor to", "rebase to",
  "rabase to", "anchor it at", "change the base to", "change the start date to",
  "change the cumulative growth start date to", "move the baseline to", "move the base year to",
  "shift the base month to", "reset the reference date to", "update the anchor point to",
  "switch the starting year to", "set the growth base period to", "make the base date",
  "use the reference point", "pick the base year", "adjust the calculation starting point to",
  "set our calcs base date to", "cumulative growth since", "cumulative change from",
  "show cumulative growth since", "plot cumulative growth from", "compute compounded growth since",
  "show the running total change from", "total growth since", "cum chg since",
  "plot cum. growth since", "calculate cummulative growth from", "give me cumulative increase since",
  "change it to cumulative growth since", "switch to cumulative change from",
  "show cumulative growth for both series since", "plot cumulative growth of these series from",
  "change the plot to cumulative growth since", "start the cumulative growth at",
];
const openings = ["", "now ", "actually, ", "please ", "pls ", "can you ", "could you ",
  "ok, ", "i want to ", "and ", "would u ", "i need you to "];
const endings = ["", " instead", " this time", " without zooming", ", keep the chart range",
  " for the same series", " without changing the window", " please?", "!"];
const months = "january february march april may june july august september october november december".split(" ");
const dates = [];
for (let year=1990; year<=2026; year++) {
  dates.push([String(year),String(year)]);
  for (let m=0; m<12; m++) {
    const iso = year+"-"+String(m+1).padStart(2,"0");
    dates.push([iso,iso], [months[m]+" "+year,months[m]+" "+year],
      [months[m].slice(0,3)+". "+year,months[m].slice(0,3)+" "+year]);
  }
  for (let q=1; q<=4; q++) dates.push([year+"q"+q,year+"q"+q], ["q"+q+" "+year,"q"+q+" "+year]);
}
dates.push(["'14","14"], ["’21","21"]);

const total = openings.length*endings.length*dates.length*phrases.length;
const seen = new Set(), samples = [];
let failures = 0;
for (let i=0; seen.size<500_000; i++) {
  let n = (i*499_979)%total;
  const phrase = phrases[n%phrases.length]; n = Math.floor(n/phrases.length);
  const [writtenDate, base] = dates[n%dates.length]; n = Math.floor(n/dates.length);
  const start = openings[n%openings.length], end = endings[Math.floor(n/openings.length)];
  const request = start+phrase+" "+writtenDate+end;
  if (seen.has(request)) continue;
  seen.add(request);
  const action = cumulativeBaseRequest(request,true);
  if (action?.action==="editCumulativeBase" && action.base===base) continue;
  if (++failures<=30) samples.push({request,expected:base,actual:action});
}

for (const text of ["zoom out to 2014", "show chart since 2014", "show core PCE since 2014", "show to 2014",
  "show from 2014 to 2020", "set y axis at 100", "base in 2014-19", "since October 2014 jobs",
  "show cumulative growth of GDP since 2014", "show cumulative growth since 2014 through 2020"]) {
  assert.equal(cumulativeBaseRequest(text,true),null,text);
}
assert.equal(cumulativeBaseRequest("show since 2014",false),null);
assert.equal(cumulativeBaseRequest("plot cumulative growth since 2016",false)?.action,"anchoredPath");
console.log(JSON.stringify({requests:seen.size,failures,samples},null,2));
assert.equal(failures,0);
