import assert from "node:assert/strict";
import {readFileSync, writeFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {pathToFileURL} from "node:url";

const {default:parser}=await import(process.env.CHART_GENIE_PARSER
  ? pathToFileURL(process.env.CHART_GENIE_PARSER) : new URL("../../assets/chart-command-parser.mjs",import.meta.url));
const root=new URL("../../",import.meta.url);
const app=readFileSync(new URL("app.js",root),"utf8");
const slice=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end));
const followup=runInNewContext(
  slice("function followupLabel(","function catalogFollowupKey(")+
  slice("function normalizeCatalogEdit(","function catalogDestinationKey(")+
  slice("function demographicConversationEdit(","async function plottedDemographicConversation(")+
  "\ndemographicConversationEdit;");
const education=JSON.parse(readFileSync(new URL("education-data.json",root),"utf8"));
const byGroup=new Map();
for (const row of education.series) {
  const group=row.demographic_group || row.education_group;
  const kind=row.demographic_measure || row.education_measure;
  if (!group || !kind || !row.levels.some(Number.isFinite)) continue;
  byGroup.set(group+"\n"+kind,row.id);
}

const cohorts=[
  ["bachelor's degree or higher","college","college-educated","a college degree","with a bachelor's degree or higher"],
  ["bachelor's degree only","bachelors only","bachelor's degree only","a bachelor's degree only"],
  ["advanced degree","grad degree","advanced degree","an advanced degree","a graduate degree"],
  ["some college or associate degree","some college","some college or an associate degree"],
  ["associate degree","associate degree","an associate degree","an associates degree"],
  ["high school no college","high school only","high school diploma","a high school diploma","with high school no college"],
  ["less than high school","no high school diploma","less than high school","without a high school diploma"],
];
const cohortWords=(sex,aliases)=>aliases.flatMap(alias=>alias.startsWith("with ") || alias.startsWith("without ") ?
  [sex+" "+alias] : /^(?:a|an) /.test(alias) ? [sex+" with "+alias] : [alias+" "+sex]);
const openings=[
  ["employment","% who work","% who have jobs","% who are employed","working %","employed %","% with jobs","% at work","% wrking","% with a job"],
  ["employment_ratio","share of % working","percent of % who have jobs","fraction of % who work","what share of % work","what percentage of % have a job","what percent of % are working"],
  ["unemployment_count","% who are unemployed","jobless %","% looking for a job","% actively searching for work","% jobless","% who are looking for jobs"],
  ["participation","% in the labor force","% who are in the labour force","% in labor force"],
];
const starters=[];
for (const [educationGroup,...aliases] of cohorts) for (const sex of ["women","men"]) {
  const group=sex+" with "+educationGroup;
  for (const phrase of cohortWords(sex,aliases)) for (const [kind,...forms] of openings) for (const form of forms) {
    const heads=["","show ","show me ","gimme ","plot ","can i see ","shwo ","pls "];
    if (!form.includes("what ")) heads.push("could u plot ");
    if (kind==="employment" && !/^(?:working|employed)/.test(form) || kind==="unemployment_count" && !form.startsWith("jobless"))
      heads.push("how many ");
    for (const head of heads) for (const tail of ["","?"," please"]) {
      if (form.startsWith("what ") && head) continue;
      starters.push({text:head+form.replace("%",phrase)+tail,group,kind});
    }
  }
}
starters.push({text:"show me college women who work",group:"women with bachelor's degree or higher",kind:"employment"});
const choices=[
  ["count","count","number instead","as a count","give me the headcount","show me the number","how many"],
  ["share","share instead","as a percentage","what about the share","employment rate instead","show me the fraction","as percent"],
  ["employed","working","just those employed","what about ones with jobs","with jobs","show me people working"],
  ["unemployed","unemployed","what about those looking for work","just those jobless","how about people looking for a job","looking for jobs"],
  ["participation","in the labor force","what about those in the labour force","show me people in the labor force"],
  ["other","what about %","how about %","same for %","switch to %","for % instead"],
  ["add","add %","include % too","put in %","add in %","% too","throw in %"],
  ["education","for high school instead","how about high school","same for high school","switch to high school only"],
  ["date","just 2 yrs","3y only","last 4y","zoom to 5y","only the last 3 years","what about last year"],
];
const endingChoices=[...choices,["clarify","just those out of work","not working","what about those not working","without jobs","what about those out of work"]];
const variants=rows=>rows.flatMap(([op,...phrases])=>phrases.flatMap(phrase=>["","now ","pls ","could you "].flatMap(lead=>
  ["","?"," please"].map(tail=>({op,text:lead+phrase+tail})))));
const firstPlans=variants(choices), lastPlans=variants(endingChoices);
const queryCache=new Map(), editCache=new Map();
function parsed(text) {
  if (!queryCache.has(text)) queryCache.set(text,parser.parse(text));
  return queryCache.get(text);
}
function contextual(text,state) {
  const key=JSON.stringify([text,state]);
  if (!editCache.has(key)) editCache.set(key,followup(text,state,parser.demographicKey) || parsed(text));
  return editCache.get(key);
}
const count=Number(process.argv[2] || 1_000_000), output=process.argv[3];
assert(Number.isSafeInteger(count) && count>0 && count<=starters.length*firstPlans.length*lastPlans.length);
const kindFor=command=>command.measure==="employment" && command.ratioOnly ? "employment_ratio" :
  command.measure==="unemployment" && command.countOnly ? "unemployment_count" : command.measure;
let seed=92187;
function pick(rows) {
  seed ^= seed<<13;seed ^= seed>>>17;seed ^= seed<<5;
  return rows[(seed>>>0)%rows.length];
}
function planNext(plan,state) {
  const other=state[0].group.startsWith("women") ? "men" : "women";
  const text=plan.text.replace("%",other);
  const groups=state.map(item=>item.group);
  const oldKind=state[0].kind;
  const kind={
    employed:"employment",unemployed:"unemployment_count",participation:"participation",
    count:oldKind.startsWith("unemployment") ? "unemployment_count" : "employment",share:"employment_ratio",
  }[plan.op] || oldKind;
  if (plan.op==="other" || plan.op==="add") groups.splice(0,groups.length,other+groups[0].slice(groups[0].indexOf(" ")));
  if (plan.op==="education") for (let i=0;i<groups.length;i++) groups[i]=groups[i].split(" ")[0]+" with high school no college";
  return {text,kind,groups};
}
function assertGroups(command,groups,kind,add) {
  return command?.action==="demographics" && Boolean(command.addToChart)===add && kindFor(command)===kind &&
    command.groups?.join("\n")===groups.join("\n") && groups.every(group=>byGroup.has(group+"\n"+kind)) &&
    (kind!=="employment" || command.countOnly);
}
const report={conversations:count,turns:count*3,correct:0,clarifications:0,misses:0,blocked:0,complete:0,failures:{}};
const seen=new Set(), distinct=new Set();
function miss(key,history,command) {
  report.misses++;
  const entry=report.failures[key] ??= {count:0,examples:{}};
  entry.count++;
  entry.examples[history.at(-1)] ??= {history,command};
}
function suitable(plan,state) {
  return plan.op==="share" ? ["employment","employment_ratio"].includes(state[0].kind)
    : plan.op==="count" ? state[0].kind!=="participation" : true;
}
while (seen.size<count) {
  const starter=pick(starters), firstPlan=pick(firstPlans), lastPlan=pick(lastPlans);
  let state=[{group:starter.group,kind:starter.kind}];
  if (!suitable(firstPlan,state)) continue;
  const a=planNext(firstPlan,state);
  const expectedFirst=["date","clarify"].includes(firstPlan.op) ? state : [...new Set(
    firstPlan.op==="add" ? [state[0].group,...a.groups] : a.groups)].map(group=>({group,kind:a.kind}));
  if (!suitable(lastPlan,expectedFirst)) continue;
  const b=planNext(lastPlan,expectedFirst);
  const history=[starter.text,a.text,b.text];
  const conversation=history.join("\n");
  if (seen.has(conversation)) continue;
  seen.add(conversation);
  history.forEach(text=>distinct.add(text));
  const open=parsed(starter.text);
  if (!assertGroups(open,[starter.group],starter.kind,false)) {
    miss("opening",history.slice(0,1),open);report.blocked+=2;continue;
  }
  report.correct++;
  let complete=true;
  for (const [index,[step,plan]] of [[a,firstPlan],[b,lastPlan]].entries()) {
    const command=contextual(step.text,state);
    const expectedYears=Number(step.text.match(/\d+/)?.[0]);
    const valid=plan.op==="date" ?
      (expectedYears ? command?.action==="range" && !command.series && Number(command.years || command.months/12)===expectedYears :
        command?.action==="followUpPeriod" && command.relative==="year") :
      plan.op==="clarify" ? command?.action==="clarifyDemographicMeasure" && command.reason==="workStatus" :
      assertGroups(command,step.groups,step.kind,plan.op==="add");
    if (!valid) {miss(plan.op,history.slice(0,index+2),command); complete=false;}
    else if (plan.op==="clarify") report.clarifications++;
    else report.correct++;
    if (index===0 && !valid) {report.blocked++;break;}
    if (index===0) state=expectedFirst;
  }
  if (complete) report.complete++;
}
assert.equal(report.correct+report.clarifications+report.misses+report.blocked,report.turns);
report.distinctUtterances=distinct.size;
if (output) writeFileSync(output,JSON.stringify(report,null,2)+"\n");
const {failures,...totals}=report;
console.log(JSON.stringify({...totals,failures:Object.fromEntries(Object.entries(failures).map(([key,value])=>
  [key,{count:value.count,distinct:Object.keys(value.examples).length,samples:Object.keys(value.examples).slice(0,10)}]))},null,2));
if (report.misses) process.exitCode=1;
