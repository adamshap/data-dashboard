const fs=require("node:fs"), vm=require("node:vm"), assert=require("node:assert/strict");
const path=require("node:path"),root=path.join(__dirname,"../..");
const source=fs.readFileSync(path.join(root,"app.js"),"utf8");
const slice=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const context={};
vm.runInNewContext(slice("function requestWording(","function chartConflict(")+
  slice("const participationAges =","async function runChartRequest("),context);
const groups={"25-54":"lns11300060"};
for(const s of JSON.parse(fs.readFileSync(path.join(root,"demographics-data.json"))).series) {
  if(s.demographic_measure==="participation" && s.demographic_dimension==="age"){
    const age=s.demographic_group.split(" ")[1];
    assert.equal(s.unit,"percent");
    assert.equal(s.seasonal_adjustment,s.code.startsWith("LNS")?"SA":"NSA");
    assert.ok(s.rates.reported.some(Number.isFinite));
    groups[age]=s.id;
  }
}
assert.equal(Object.keys(groups).length,26);
const cases=new Map();
function add(text,ages,year="",current=[]) {
  if (cases.has(text)) return;
  const plan=context.ageParticipationRequest(context.requestWording(text),current);
  assert.deepEqual(Array.from(plan?.broadTopics||[]),ages.map(a=>groups[a]),text);
  assert.equal(plan.period?.[0]||"",year ? year+"-01" : "",text);
  cases.set(text,{text,current,ids:ages.map(a=>groups[a]),year});
}
const aliases={"16-19":["teens","teenagers"],"65+":["senior citizens","seniors"],"25-54":["prime age","prime-age"]};
function names(a) {
  const range=a.includes("+") ? [a.replace("+"," and older"),a.replace("+"," and over"),a.replace("+"," or older"),a.replace("+"," plus")] :
    [a.replace("-"," to "),a.replace("-","–"),a+" year olds",a.replace("-"," through ")];
  return [...(aliases[a]||[]),a,"age "+a,"ages "+a,"people aged "+a,...range];
}
const measures=["lfp","lfpr","labor force participation","participation rate","labor force participation rate"];
const leads=["","show me ","plot ","chart ","graph ","show ","give me ","can you chart "];
const ages=Object.keys(groups);
for(const a of ["teenagers","65+","senior citizens"]) add("show me lfp of "+a,[a==="teenagers"?"16-19":"65+"]);
for(const [i,a] of ages.entries()){
  for(const n of names(a)) for(const prefix of ["of ","what about ","how about ","same for ","for "])
    add(prefix+n,[a],"",["civpart"]);
  for(const b of ages) if(a!==b) for(const m of measures.slice(0,3)) for(const join of [" vs "," versus "])
    add(m+" "+a+join+b,[a,b]);
}
// Interleave ages so the budget covers every cohort and both word orders.
for(let i=0;cases.size<30000 && i<3000;i++) for(const [j,a] of ages.entries()){
  const labels=names(a), n=labels[(i+j)%labels.length], m=measures[(i+2*j)%5];
  const lead=leads[Math.floor(i/7)%leads.length], year=i%3===1 ? String(2000+((i+j)%24)) : "";
  const phrase=[m+" of "+n,m+" "+n,n+" "+m,m+" for "+n,m+" among "+n][Math.floor(i/11)%5];
  const text=lead+phrase+(year?" since "+year:"");
  if(text.length<=65 && cases.size<30000) add(text,[a],year);
}
assert.equal(cases.size,30000);
for(const bad of ["lfp women 65+","teen unemployment","lfp 65-74","lfp 55+ men","lfp for retirees","epop 65+"])
  assert.equal(context.ageParticipationRequest(bad),undefined,bad);
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify([...cases.values()]));
console.log(cases.size,"distinct LFP requests passed across",ages.length,"age groups");
