import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const {default:parser} = await import(process.env.CHART_GENIE_PARSER
  ? pathToFileURL(process.env.CHART_GENIE_PARSER) : "../../assets/chart-command-parser.mjs");

const leads = ["", "show ", "plot ", "chart ", "graph "];
const additions = ["add ", "include ", "overlay "];
const dates = ["", " since 2010", " since 2015", " since 2019", " since 2020", " since 2022",
  " since 2023", " since 2024", " since 2025", " since 2020-03", " since 2021-01"];
const endings = ["", "?"];
const links = [" vs ", " v ", " against ", " alongside "];
const cases = new Map();
const series = id => "[" + id + "]";

function add(family, phrase, expected, verbs=leads, windows=dates) {
  for (const verb of verbs) for (const window of windows) for (const end of endings) {
    const text = verb+phrase+window+end;
    const result = {...expected, ...(window ? {period:[window.slice(7),null]} : {})};
    const previous = cases.get(text);
    if (previous) assert.deepEqual(previous.expected,result,text);
    else cases.set(text,{family,phrase,text,expected:result});
  }
}

const flowCodes = {
  EE:"lns17000000", UE:"lns17100000", NE:"lns17200000", EU:"lns17400000", UU:"lns17500000",
  NU:"lns17600000", EN:"lns17800000", UN:"lns17900000", NN:"lns18000000",
};
for (const [state,id] of Object.entries(flowCodes)) {
  const [origin,destination] = state;
  for (const name of [origin+"→"+destination, origin+"2"+destination, origin+"-"+destination,
    origin+" to "+destination, "CPS "+state, state+" flows"]) {
    add("CPS flow counts",name,{action:"range",series:series(id)});
  }
  const rate = series(id+"_rate");
  for (const name of [state+" rate", state+" trans prob", state+" hazard",
    "P("+destination+"|"+origin+")", "Pr("+destination+" | "+origin+")", state+" transition probability"]) {
    add("CPS transition rates",name,{action:"range",series:rate});
    add("CPS transition rates",name,{action:"select",series:rate},additions,[""]);
  }
}
for (const name of ["job-finding hazard","reemployment hazard","job finding prob","reemployment probability"])
  add("CPS transition rates",name,{action:"range",series:series(flowCodes.UE+"_rate")});

const groups = [
  ["prime age",["prime-age","25-54"],["UR","LFPR","EPOP"]],
  ["men",["men","male"],["UR","LFPR","EPOP"]],
  ["women",["women","female"],["UR","LFPR","EPOP"]],
  ["black",["Black","African American"],["UR"]],
  ["white",["White","white workers"],["UR"]],
  ["hispanic",["Hispanic","Latino"],["UR"]],
  ["bachelor's degree or higher",["BA+","college grads"],["UR"]],
  ["high school no college",["HS-only","high school only"],["UR"]],
];
for (const [group,labels,measures] of groups) for (const label of labels) for (const abbreviation of measures) {
  const measure = ({UR:"unemployment", LFPR:"participation", EPOP:"employment"})[abbreviation];
  const expected = {action:"demographics", groups:[group], measure, ratioOnly:abbreviation==="EPOP"};
  for (const phrase of [label+" "+abbreviation, abbreviation+" "+label, abbreviation+" for "+label])
    add("Demographics",phrase,expected);
}

const indicators = [
  ["unrate",["UR","U-3","U3"]], ["u6rate",["U-6","U6"]],
  ["civpart",["LFPR"]], ["emratio",["EPOP"]],
  ["payems_change",["NFP","CES payroll chg"]], ["ce16ov_change",["CPS emp chg","HH employment change"]],
  ["vacancy_unemployment",["V/U","JOLTS V/U"]],
  ["icsa",["initial UI claims","new UI claims"]], ["ccsa",["cont claims","continuing UI claims"]],
  ["jtsqur",["JOLTS quits rate","SA quits rate"]], ["jtshir",["JOLTS hires rate","SA hires rate"]],
  ["jtsqul",["JOLTS quits"]], ["jtshil",["JOLTS hires"]],
  ["uempmed",["median duration","median unemp duration"]], ["longterm_share",["LTU share","LTU pct"]],
  ["lns12032194",["PTER","involuntary PT"]],
];
const wages = [
  ["ces0500000003",["AHE","private AHE"]], ["real_ces0500000003",["real AHE","real private AHE"]],
  ["eciwag",["ECI wages","ECI wage index"]], ["ecicom",["ECI comp","ECI total comp"]],
  ["ulcnfb",["ULC","nonfarm ULC"]], ["wgt_data_overall_overall",["Atlanta WGT","WGT overall"]],
  ["wgt_data_overall_job_switcher",["WGT switchers","Atlanta WGT switchers"]],
  ["wgt_data_overall_job_stayer",["WGT stayers","Atlanta WGT stayers"]],
];
for (const [family,rows] of [["Labor indicators",indicators],["Wages and costs",wages]]) {
  for (const [id,names] of rows) for (const name of names) {
    add(family,name,{action:"range",series:series(id)});
    add(family,name,{action:"select",series:series(id)},additions,[""]);
  }
}

for (const [a,b] of [["UE","EU"],["NE","EN"],["UN","NU"],["UU","UE"],["EE","EU"],["NN","NE"]]) {
  for (const link of links) {
    add("Comparisons",a+" rate"+link+b+" count",{action:"compare",
      series:series(flowCodes[a]+"_rate"),other:series(flowCodes[b])},["","plot ","compare "]);
    add("Comparisons","P("+a[1]+"|"+a[0]+")"+link+"P("+b[1]+"|"+b[0]+")",{action:"compare",
      series:series(flowCodes[a]+"_rate"),other:series(flowCodes[b]+"_rate")},["","plot ","compare "]);
  }
}
for (const [[id,a],[other,b]] of [
  [[ "vacancy_unemployment","V/U"],["unrate","UR"]],
  [["jtsqur","JOLTS quits rate"],["jtshir","JOLTS hires rate"]],
  [["ces0500000003","AHE"],["real_ces0500000003","real AHE"]],
  [["payems_change","NFP"],["ce16ov_change","CPS emp chg"]],
  [["wgt_data_overall_job_switcher","WGT switchers"],["wgt_data_overall_job_stayer","WGT stayers"]],
]) for (const link of links) add("Comparisons",a+link+b,{action:"compare",series:series(id),other:series(other)},
  ["","plot ","compare "]);

const cohorts = Map.groupBy(cases.values(), item=>item.family);
const count = 10_000;
// Sample round-robin across topics, with a fixed seed and no repeated request text.
let seed = 861021;
for (const cohort of cohorts.values()) for (let i=cohort.length-1;i>0;i--) {
  seed = (Math.imul(seed,1664525)+1013904223)>>>0;
  const j = seed%(i+1);
  [cohort[i],cohort[j]] = [cohort[j],cohort[i]];
}
const sample = [];
for (let i=0;sample.length<count;i++) {
  const previous = sample.length;
  for (const cohort of cohorts.values()) if (cohort[i] && sample.length<count) sample.push(cohort[i]);
  assert.ok(sample.length>previous,"Insufficient unique requests");
}

const stats = {}, failures = new Map();
// The catalog can return a direct series ID for these equivalent CPS requests.
const participationIds = {"prime age":"lns11300060",men:"lns11300001",women:"lns11300002"};
for (const {family,phrase,text,expected} of sample) {
  const row = stats[family] ??= {correct:0, wrong:0, missing:0};
  const parts = parser.split(text);
  const actual = parts.length===1 ? parser.parse(parts[0]) : parts.map(part=>parser.parse(part));
  const directParticipation = expected.measure==="participation" && actual?.action==="range" &&
    actual.series===series(participationIds[expected.groups[0]]);
  const directPlot = expected.action==="range" && actual?.action==="guidedChart" && actual.operation==="plot";
  const outcome = directPlot ? {action:"range",series:series(actual.id),period:actual.period} :
    directParticipation ? {...actual,action:"demographics",groups:expected.groups,
    measure:"participation",ratioOnly:false} : actual;
  const matches = outcome && Object.entries(expected).every(([key,value])=>
    JSON.stringify(outcome[key])===JSON.stringify(value));
  if (matches) row.correct++;
  else {
    row[actual ? "wrong" : "missing"]++;
    const failure = failures.get(phrase) ?? {phrase,count:0,text,expected,actual};
    failure.count++;
    failures.set(phrase,failure);
  }
}
console.table(stats);
const report = {count,stats,failures:[...failures.values()]};
if (process.argv[2]) writeFileSync(process.argv[2],JSON.stringify(report,null,2)+"\n");
if (failures.size) {
  console.error(failures.size+" distinct failing phrasings");
  process.exitCode=1;
}
