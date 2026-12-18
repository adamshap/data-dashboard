// Additional opt-in corpus. Derive expected IDs from public data, never from parser results.
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
const read=name=>readFileSync(new URL("../../"+name,import.meta.url),"utf8");
const app=read("app.js");
export const rewrite=runInNewContext(app.slice(app.indexOf("function requestWording("),
  app.indexOf("function economicChoice("))+"\nrequestWording;");
const catalog=JSON.parse(read("assets/coverage/manifest.json"));
const states=catalog.series.filter(s=>s.id.startsWith("laus_")).map(s=>({
  id:s.id, name:s.name.replace(/ unemployment rate$/i,""), abbr:s.id.slice(-2).toUpperCase()
}));
if(states.length!==51) throw Error("Expected 50 states and DC");
const codes=catalog.series.filter(s=>{
  if(!/^[A-Z0-9_]+$/.test(s.code)||s.through<"2024-12"||s.id==="population_growth")return false;
  const {start}=JSON.parse(read("assets/coverage/"+s.id+".json")).rates.reported;
  return catalog.dates[start]<="2001-01";
});
if(codes.length<140) throw Error("Not enough long-history codes");
const periods=[];
for(let length=1;length<=10;length++)
  for(let start=2001;start+length<=2024;start++) periods.push([String(start),String(start+length)]);
function location(i) {
  const a=states[i%51],b=states[(i%51+1+Math.floor(i/51)%50)%51];
  const year=String(1980+Math.floor(i/2550)%10*4);
  const queries=[
    "compare "+a.name+" and "+b.name+" unemployment rates",
    "unemployment rates in "+a.name+" vs "+b.name,
    "show "+a.abbr+", "+b.abbr+" unemployment",
    a.name+" unemployment rate versus "+b.name+" unemployment rate",
    "plot unemployment for "+a.abbr+" and "+b.abbr,
    "jobless rates in "+a.name+" and "+b.name,
    "compare unemployment in "+a.name+" with "+b.name,
    "chart the unemployment rates of "+a.name+" and "+b.name
  ];
  const style=Math.floor(i/25500);
  return {family:"state comparisons",template:String(style),route:"standard",
    query:queries[style]+" since "+year,check:c=>c.action==="guidedChart" &&
      c.operation==="coverageComparison" && c.ids?.length===2 && c.ids[0]===a.id && c.ids[1]===b.id &&
      c.period?.[0]===year && c.period[1]===null};
}
function dated(i) {
  const style=i%10, n=Math.floor(i/10);
  const {code,id}=codes[n%codes.length];
  const [from,to]=periods[Math.floor(n/codes.length)];
  const q=[
    code+" from "+from+" to "+to,
    "show "+code+" from "+from+" through "+to,
    "plot "+code+" between "+from+" and "+to,
    "chart "+code+" for "+from+" to "+to,
    "graph "+code+" "+from+"-"+to,
    "please show "+code+" starting in "+from+" through "+to,
    "could you plot "+code+" from "+from+" until "+to,
    "show me "+code+" since "+from+" through "+to,
    code+" "+from+" through "+to+" please",
    "display "+code+" from "+from+" to "+to+"?"
  ][style];
  return {family:"dated catalog codes",template:String(style),route:"standard",query:q,
    check:c=>c.period?.[0]===from && c.period[1]===to && (
      c.action==="guidedChart" && c.operation==="plot" && c.id===id ||
      c.action==="range" && (c.series==="["+id+"]" || c.series?.toUpperCase()===code))};
}
// Snapshot the public inputs used for the oracle, independent of parser output.
export function catalogExpectation(i) {
  if (i<204000) return {ids:[states[i%51].id,states[(i%51+1+Math.floor(i/51)%50)%51].id],
    from:String(1980+Math.floor(i/2550)%10*4),to:null};
  const n=Math.floor((i-204000)/10),{code,id}=codes[n%codes.length];
  const [from,to]=periods[Math.floor(n/codes.length)];
  return {code,id,from,to};
}
export function variant(i,original) {
  if(i<204000)return location(i);
  if(i<400000)return dated(i-204000);
  const row=original(i-400000);
  if(row.route!=="chart labels") row.query="Please "+row.query.replace(/[?.]$/,"")+"?";
  return row;
}
export function uniqueIndices(count,original) {
  const seen=new Set(),indices=new Uint32Array(count);
  for(let i=0;i<count*20 && seen.size<count;i++) {
    const q=variant(i,original).query.toLowerCase().trim().replace(/\s+/g," ");
    if(seen.has(q))continue;
    indices[seen.size]=i;
    seen.add(q);
  }
  if(seen.size!==count || indices[399999]!==399999) throw Error("Distinct corpus size mismatch");
  return indices;
}
