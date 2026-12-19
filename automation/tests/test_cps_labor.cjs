const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path"),assert=require("node:assert/strict");
const root=path.resolve(__dirname,"../..");
const app=fs.readFileSync(path.join(root,"app.js"),"utf8");
const slice=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
const context={};
vm.runInNewContext(slice("function requestWording(","function chartConflict(")+
  slice("const participationAges =","async function runChartRequest("),context);
const catalog=["labor","demographics"].flatMap(f=>JSON.parse(fs.readFileSync(path.join(root,f+"-data.json"))).series);
const measures={
  population:["population","civilian population","civilian noninstitutional population","pop"],
  labor_force:["labor force","civilian labor force","labor force size","labor force level","clf"],
  employment:["employment","employment level","employed","employment count"],
  employment_ratio:["epop","employment rate","employment-population ratio","employment to population ratio"],
  unemployment_count:["unemployment level","unemployed","unemployment count","number of unemployed"],
  unemployment:["unemployment rate","jobless rate","ur","unemployment"],
  outside_labor_force:["nilf","not in the labor force","outside the labor force","not in labor force"]
};
const races={white:["white"],black:["black","African American"],hispanic:["Hispanic","Latino"],asian:["Asian"],
  "american indian or alaska native":["AIAN","American Indian or Alaska Native"],
  "native hawaiian or other pacific islander":["NHPI","Native Hawaiian or Other Pacific Islander"],
  "two or more races":["multiracial","two or more races"]};
const national={
  lns13023705:["job leavers","number of job leavers","job leaver count","unemployed job leavers"],
  lns13023569:["new entrants","new entrants to the labor force","new entrant count","unemployed new entrants"],
  lns12026619:["multiple jobholder count","number of multiple jobholders","workers with multiple jobs","people holding two or more jobs"],
  lns15000000:["not in the labor force","nilf","people outside the labor force","number of people not in the labor force"]
};
const sets=[];
const priorAgeSeries={lns12300060:["employment_ratio","prime age"],lns14000060:["unemployment","prime age"],
  lns14000012:["unemployment","ages 16-19"]};
for(const item of catalog){
  const ageInfo=priorAgeSeries[item.id];
  const s=ageInfo?{...item,demographic_dimension:"age",demographic_measure:ageInfo[0],demographic_group:ageInfo[1]}:item;
  let phrases=[];
  const k=s.demographic_measure;
  if(s.demographic_dimension==="age" && measures[k]){
    const a=s.demographic_group==="prime age"?"25-54":s.demographic_group.split(" ")[1];
    const ages=[a,"age "+a,"ages "+a,a.includes("+")?a.replace("+"," and older"):a.replace("-"," to ")];
    if(a==="16-19")ages.unshift("teenagers","teens");
    if(a==="65+")ages.unshift("senior citizens","seniors");
    if(a==="25-54")ages.unshift("prime age");
    for(const age of ages) for(const m of measures[k]) phrases.push(m+" "+age,age+" "+m,m+" for "+age,m+" among "+age);
  }else if(s.demographic_dimension==="race and ethnicity" && k==="participation"){
    for(const race of races[s.demographic_group]) for(const m of ["lfp","lfpr","participation rate","labor force participation"])
      phrases.push(race+" "+m,m+" for "+race+" adults",m+" among "+race+" people",m+" of "+race+" workers");
  }else if(national[s.id])phrases=national[s.id];
  if(!phrases.length)continue;
  assert.equal(s.unit,["participation","employment_ratio","unemployment"].includes(k)?"percent":"thousands",s.id);
  assert.ok(s.rates.reported.some(Number.isFinite));
  sets.push({s,phrases});
}
const leads=["","show ","plot ","graph ","chart ","show me ","give me ","can you chart "];
const results=new Map(),covered=new Set(),misses=[];
function check(request,ids,current=[],year=""){
  const key=request.toLowerCase().replace(/\s+/g," ").trim();
  if(results.has(key)||key.length>68||results.size>=30000)return;
  const text=context.requestWording(request);
  const plan=context.ageParticipationRequest(text,current)||context.cpsLaborRequest(text,current,catalog);
  const actual=Array.from(plan?.broadTopics||[]);
  if(actual.join()!==ids.join() || (plan?.period?.[0]||"")!==(year?year+"-01":""))misses.push({request,ids,actual,current});
  results.set(key,{request,ids,current,year});ids.forEach(id=>covered.add(id));
}
for (const [phrase,id] of [
  ["how many seniors are unemployed?","lnu03000097"],
  ["how many 65+ are in the labor force?","lnu01000097"],
  ["how many teenagers are employed?","lns12000012"],
  ["how many seniors are not in the labor force?","lnu05000097"],
  ["how many people have multiple jobs?","lns12026619"],
  ["number of multiple jobholders","lns12026619"],
  ["how many job leavers","lns13023705"],
  ["show me new entrants","lns13023569"],
  ["show me lfp of Black workers","lns11300006"]
]) check(phrase,[id]);
for(const {s} of sets) {
  if(s.demographic_dimension!=="age" || s.demographic_measure!=="labor_force")continue;
  const age=s.demographic_group==="prime age"?"prime age":s.demographic_group.split(" ")[1];
  for(const lead of ["what about ","how about ","same for ","for "])check(lead+age,[s.id],["lnu01000097"]);
}
for(const {s,phrases} of sets){
  for(const other of sets.filter(o=>o.s.demographic_measure===s.demographic_measure && o.s.id!==s.id && o.s.demographic_dimension===s.demographic_dimension)){
    check(phrases[0]+" vs "+other.phrases[0],[s.id,other.s.id]);
  }
}
for(let i=0;i<600 && results.size<30000;i++){
  for(const [j,{s,phrases}] of sets.entries()){
    const phrase=phrases[(i*7+j)%phrases.length];
    const lead=leads[Math.floor(i/9+j)%leads.length];
    const year=i%4===2 ? String(2005+(i+j)%19) : "";
    check(lead+phrase+(year?" since "+year:""),[s.id],[],year);
  }
}
console.log(results.size,"distinct requests,",covered.size,"series,",misses.length,"misses");
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify({cases:[...results.values()],misses}));
assert.equal(results.size,30000);
assert.equal(covered.size,sets.length);
// Minimum audited coverage for each CPS measure, including existing age series.
for (const [key,min] of Object.entries({population:26,labor_force:26,employment:26,employment_ratio:25,
    unemployment_count:26,unemployment:26,outside_labor_force:25})) {
  assert.ok(sets.filter(({s})=>s.demographic_dimension==="age" && s.demographic_measure===key).length>=min,key);
}
assert.equal(sets.filter(({s})=>s.demographic_dimension==="race and ethnicity").length,7);
for(const id of Object.keys(national))assert.ok(covered.has(id),id);
for(const bad of ["multiple jobholders","job leavers rate","population women 65+","unemployment Texas 65+","lfp of men by race"])
  assert.equal(context.cpsLaborRequest(bad,[],catalog),undefined,bad);
assert.equal(misses.length,0,JSON.stringify(misses.slice(0,3)));

// Every labor preset configuration must select complete, comparable monthly rates.
vm.runInNewContext(slice("const laborComparisons=","async function laborOutcomesPreset("),context);
const allRates=new Map(["demographics","education","labor"].flatMap(file=>
  JSON.parse(fs.readFileSync(path.join(root,file+"-data.json"))).series.map(s=>[s.id,s])));
for (const measure of ["lfp","employment","unemployment"]) {
  for (const compare of ["sex","age","race","education"]) {
    const filters=compare==="sex"?["all","16-24","25-34","35-44","45-54","55+","25-54",
      "white","black","asian","hispanic","less_hs","high_school","some_college","college"]:["all","men","women"];
    for (const within of filters) {
      const lines=context.laborComparisonLines(measure,compare,within);
      const rates=lines.map(([id])=>allRates.get(id));
      assert.equal(new Set(rates).size,lines.length);
      for (const rate of rates) {
        assert.ok(rate,measure+" "+compare+" "+within);
        assert.match(rate.name,measure==="lfp"?/participation/i:measure==="employment"?/employment.population ratio/i:/unemployment rate/i);
        assert.ok(rate.levels.some(Number.isFinite),rate.id);
      }
      assert.equal(new Set(rates.map(rate=>rate.seasonal_adjustment)).size,1);
    }
  }
}

const stateRates=JSON.parse(fs.readFileSync(path.join(root,"assets/coverage/manifest.json"))).series;
const states=Object.keys(context.usStateNames());
assert.equal(states.length,51);
for (const measure of ["lfp","employment","unemployment"]) {
  const rows=context.laborStateLines(measure,states);
  assert.equal(new Set(rows.map(([id])=>id)).size,51);
  for (const [id,name] of rows) {
    if (measure==="unemployment") {
      assert.equal(stateRates.find(item=>item.id===id)?.name,name+" unemployment rate");
    } else {
      const series=allRates.get(id);
      assert.equal(series?.name,(measure==="lfp"?"Labor force participation rate":"Employment-population ratio")+" · "+name,id);
      assert.equal(series.seasonal_adjustment,"SA");
      assert.ok(series.levels.filter(Number.isFinite).length>=600);
    }
  }
}
