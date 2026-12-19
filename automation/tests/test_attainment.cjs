const fs=require("node:fs"), vm=require("node:vm"), assert=require("node:assert/strict");
const path=require("node:path"),root=path.join(__dirname,"../..");
const source=fs.readFileSync(path.join(root,"app.js"),"utf8");
const slice=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const context={};
vm.runInNewContext(slice("function requestWording(","function chartConflict(")+
  slice("function attainmentShareRequest(","function ageParticipationRequest("),context);
const education=JSON.parse(fs.readFileSync(path.join(root,"education-data.json")));
const catalog=new Map(education.series.map(s=>[s.id,s]));
const degrees={
  no_hs:["less than high school","no high school diploma","no HS degree","less than HS"],
  hs_only:["a high school diploma only","high school only","only a high school diploma","HS no college"],
  some_college:["some college but no degree","some college, no degree","some college without a degree"],
  associate_only:["an associate degree only","an associate’s degree only","only an associate degree"],
  bachelor_only:["a bachelor’s degree only","a BA only","only a bachelor's degree","bachelors only"],
  master_only:["a master's degree","a masters","a master’s degree only","a master degree"],
  professional:["a professional degree","a professional degree only","only a professional degree"],
  doctorate:["a PhD","a doctorate","a doctoral degree","a Ph.D."],
  hs_plus:["a high school diploma","at least a high school diploma","a high school degree or higher","HS or more"],
  associate_plus:["an associate degree","an associate's degree or higher","at least an associate degree","an associate degree or more"],
  bachelor_plus:["a college degree","a bachelor’s degree or higher","a BA","at least a bachelor's degree","a four-year college degree"],
  graduate_plus:["a graduate degree","an advanced degree","a postgraduate degree","a graduate degree or higher"]
};
for(const sex of ["men","women"]){
  const read=(key,date)=>catalog.get("attain_"+key+"_"+sex).rates.reported[education.dates.indexOf(date)];
  assert.equal(read("bachelor_plus","2025-12"),sex==="men"?37.7:40.9);
  assert.equal(read("doctorate","1991-12"),null);
  assert.ok(Number.isFinite(read("hs_plus","1940-12")));
  for(let year=1992;year<=2025;year++){
    const values=Object.keys(degrees).map(key=>read(key,year+"-12"));
    assert.ok(values.every(v=>Number.isFinite(v)&&v>=0&&v<=100));
    const sum=i=>values.slice(i,8).reduce((a,b)=>a+b,0);
    assert.ok(Math.abs(sum(0)-100)<.01 && Math.abs(sum(3)-values[9])<.01 && Math.abs(sum(5)-values[11])<.01);
  }
}
const cases=new Set();
function check(text,key,groups,start="",current=[]) {
  const q=context.requestWording(text);
  const plan=context.attainmentShareRequest(q,current);
  const ids=groups.map(g=>"attain_"+key+"_"+g);
  assert.deepEqual(Array.from(plan?.broadTopics||[]),ids,text);
  assert.equal(plan.period?.[0]||"",start && start+"-01",text);
  cases.add(q.toLowerCase());
}
for(const [key,names] of Object.entries(degrees)){
  for(const sex of ["men","women"]){
    const s=catalog.get("attain_"+key+"_"+sex);
    assert.equal(s.frequency,"Annual");
    assert.equal(s.unit,"percent");
    assert.ok(s.rates.reported.filter(Number.isFinite).length>=34);
  }
  for (const [people,...groups] of [
    ["women","women"],["men","men"],["females","women"],["males","men"],
    ["women aged 25 and older","women"],["men 25+","men"],["American women","women"],
    ["US men","men"],["women and men","women","men"],["men vs women","men","women"],
    ["women versus men","women","men"],["males and females","men","women"]
  ]) for(const name of names) for(const measure of ["share","percent","fraction","percentage","proportion"]) {
    const qualified=!["no_hs","some_college"].includes(key);
    for(const sentence of [
      measure+" of "+people+" with "+name,
      "what "+measure+" of "+people+" have "+name+"?",
      measure+" of "+people+" with "+name+" since 2000",
      measure+" of "+people+" who have "+name,
      measure+" of "+people+" with "+name+" from 1992",
      measure+" of "+people+" having "+name,
      measure+" of "+people+" who have "+name+" since 2010",
      measure+" of "+people+(qualified?" who hold ":" with ")+name+(qualified?"":" since 2005")
    ]) check(sentence,key,groups,sentence.match(/(?:since|from) (\d{4})$/)?.[1]);
  }
  for (const name of names) {
    for(const sex of ["women","men"]) {
      check("share of "+sex+" with "+name+" since 1992",key,[sex],"1992");
      check("show "+sex+" with "+name,key,[sex]);
    }
    check("share with "+name+" by gender",key,["men","women"]);
  }
  for(const label of ["what about women","same for men","split by sex"])
    check(label,key,label==="split by sex"?["men","women"]:[label.endsWith("women")?"women":"men"],"",["attain_"+key]);
}
check("female college attainment","bachelor_plus",["women"]);
for(const text of ["share of college graduates who are women","female share of college graduates",
  "unemployment among women with college degrees","women with a college degree in Toronto",
  "men aged 18 to 24 with a degree","women with a master's degree or higher",
  "number of women with a doctorate","women's wages by education","female college enrollment",
  "share of men in graduate school","share of women with a college degree who work"])
  assert.equal(context.attainmentShareRequest(text),undefined,text);
check("women with a college degree in Texas","bachelor_plus",["women_state_tx"],"2019");
assert.ok(cases.size>=20000,cases.size);
console.log(cases.size+" distinct attainment requests matched expected series and dates.");
const ageCases=new Set();
const bands=["18-24","25-29","30-34","35-39","40-44","45-49","50-54","55-59","60-64","65-69","70-74","75+",
  "25-34","35-44","45-54","55-64","65-74","65+","25-54","25-64","35-54","55+"];
for(const band of bands) for(const people of ["adults","women","men"]) {
  const suffix=(people==="adults"?"":people+"_")+"age_"+band.replace("-","_").replace("+","_plus");
  for(const [key,names] of Object.entries(degrees)){
    const series=catalog.get("attain_"+key+"_"+suffix);
    for(let year=1995;year<=2025;year++) {
      const value=series.levels[education.dates.indexOf(year+"-12")];
      assert.ok(Number.isFinite(value)&&value>=0&&value<=100,series.id+" "+year);
    }
    for(const name of names) for(const metric of ["share","fraction","percentage","proportion"])
      for(const verb of ["with","who have"]){
        const sentence=metric+" of "+people+" ages "+band+" "+verb+" "+name;
        check(sentence,key,[suffix]);
        ageCases.add(context.requestWording(sentence));
      }
  }
}
assert.ok(ageCases.size>=20000);
check("what about ages 35–44","doctorate",["women_age_35_44"],"",["attain_doctorate_women_age_25_34"]);
check("split by sex","hs_only",["men_age_65_plus","women_age_65_plus"],"",["attain_hs_only_age_65_plus"]);
for(const q of ["share of women 20-40 with a college degree","share of men 25-34 vs women 35-44 with a doctorate",
  "unemployment rate for women ages 25-34","share of women 18-24 with college degrees by age"])
  assert.equal(context.attainmentShareRequest(q),undefined,q);
console.log(ageCases.size+" distinct age requests matched across "+bands.length+" age bands.");
const origins={white:"White",nh_white:"non-Hispanic White",black:"Black",asian:"Asian",hispanic:"Hispanic"};
const raceCases=new Set();
for(const [race,label] of Object.entries(origins)) {
  const adult=catalog.get("attain_bachelor_plus_race_"+race);
  assert.equal(adult.levels[education.dates.indexOf("2025-12")],
    {white:39.1,nh_white:43.1,black:29.9,asian:63.3,hispanic:23.5}[race]);
  for(const band of ["25+",...bands]) for(const people of ["adults","women","men"]){
    const suffix=(people==="adults"?"":people+"_")+
      (band==="25+"?"":"age_"+band.replace("-","_").replace("+","_plus")+"_")+"race_"+race;
    for(const [key,names] of Object.entries(degrees)){
      const series=catalog.get("attain_"+key+"_"+suffix);
      for(let year=2003;year<=2025;year++){
        const value=series.levels[education.dates.indexOf(year+"-12")];
        assert.ok(Number.isFinite(value)&&value>=0&&value<=100,series.id+" "+year);
      }
      for(const name of names) for(const phrase of ["share of","what percent of"]){
        const sentence=phrase+" "+label+" "+people+" ages "+band+(phrase==="share of"?" with ":" have ")+name;
        check(sentence,key,[suffix]);
        raceCases.add(context.requestWording(sentence));
      }
    }
  }
}
assert.ok(raceCases.size>=20000);
for(const q of ["share of college graduates who are Black","Black share of college graduates",
  "share of non-Hispanic Black adults with a college degree","share of Black men vs White women with a degree",
  "unemployment rate for Hispanic women ages 25-34","share of Black women with a doctorate in Canada"])
  assert.equal(context.attainmentShareRequest(q),undefined,q);
console.log(raceCases.size+" distinct race and Hispanic origin requests matched.");

const states=JSON.parse(fs.readFileSync(path.join(root,"assets/state-education.json")));
assert.equal(Object.keys(states).length,51);
const stateCases=new Set();
for(const [state,years] of Object.entries(states)){
  assert.ok(years["2019"] && !years["2020"] && years["2025"]);
  const name=[...context.attainmentShareRequest.lookupState].find(([k,v])=>k.length>2 && v===state)[0];
  for(const [key,names] of Object.entries(degrees)) for(const label of names)
    for(const people of ["adults","men","women"]) for(const phrase of ["share of","fraction of","percentage of"]){
      const sentence=phrase+" "+people+" with "+label+" in "+name;
      check(sentence,key,[(people==="adults"?"":people+"_")+"state_"+state],"2019");
      stateCases.add(sentence);
    }
}
assert.ok(stateCases.size>=20000);
for(const q of ["share of Black women with a doctorate in Texas","share of women with a college degree by state",
  "share of Asian adults ages 25-34 with a high school diploma in Iowa"])
  assert.equal(context.attainmentShareRequest(q)?.action,"stateEducationQuestion",q);
console.log(stateCases.size+" state requests matched.");
