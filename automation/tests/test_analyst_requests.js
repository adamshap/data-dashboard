// Run with node automation/tests/test_analyst_requests.js
// Checks the second reading of analyst wording against a small stand-in catalog.
const assert = require("node:assert/strict");
const Analyst = require("../../assets/chart-analyst-requests.js");

const catalog = [
  ["unrate", "Unemployment Rate"], ["unemploy", "Unemployment Level"], ["cpi", "Headline CPI"],
  ["core_cpi", "Core CPI"], ["core", "Core PCE"], ["cpi_shelter", "Shelter CPI"],
  ["treasury_10y", "10-year Treasury yield"], ["treasury_2y", "2-year Treasury yield"],
  ["treasury_10y_2y", "10-year minus 2-year Treasury yield"], ["effective_fed_funds", "Effective federal funds rate"],
  ["real_exports", "Real Exports of Goods and Services"], ["news_sentiment", "Daily News Sentiment Index"],
  ["lns17100000_rate", "Job finding rate (unemployed to employed)"],
  ["lns17400000_rate", "CPS transition rate: Employed to unemployed"],
  ["jtsjol", "Job Openings: Total Nonfarm"], ["jtsjor", "Job Openings Rate: Total Nonfarm"],
  ["busloans", "Commercial and industrial loans · All commercial banks"], ["commodity_silver", "Silver"],
  ["shiller_cape", "Shiller CAPE ratio"], ["federal_deficit_gdp", "Federal deficit / GDP"],
  ["zillow_zori", "Zillow Observed Rent Index (ZORI)"], ["epu", "News-based EPU"],
  ["lns14000002", "Unemployment Rate - Women"], ["real_gdp", "Real Gross Domestic Product"],
];
const index = Analyst.createIndex(catalog.map(([id, name]) => ({ id, names: [name], rank: 1 })));
const read = text => Analyst.restate(text, (name, relax) => index.find(name, relax), index.correct);

const cases = [
  // Question frames and trailing chatter.
  ["what's the latest on the unemployment rate", "show [unrate]"],
  ["where is core CPI now", "show [core_cpi]"],
  ["what has the 10-year yield done lately", "show [treasury_10y]"],
  ["quick look at cyclically adjusted P/E", "show [shiller_cape]"],
  ["jobless rate chart", "show [unrate]"],
  ["I need a chart of unemployment rate for women please", "show [lns14000002]"],
  // Shorthand, word order and published names.
  ["shelter CPI", "show [cpi_shelter]"], ["CPI shelter", "show [cpi_shelter]"],
  ["2s10s", "show [treasury_10y_2y]"], ["FFR", "show [effective_fed_funds]"],
  ["Zillow observed rent index", "show [zillow_zori]"],
  // A level and a rate stay apart; so do the two directions of a transition.
  ["unemployment level", "show [unemploy]"], ["JOLTS job openings rate", "show [jtsjor]"],
  ["U to E rate", "show [lns17100000_rate]"], ["E to U rate", "show [lns17400000_rate]"],
  // Date windows.
  ["10-year yield over the last 3 years", "show [treasury_10y] for the past 3 years"],
  ["core PCE, last 5 yrs", "show [core] for the past 5 years"],
  ["CPI 2010-2014", "show [cpi] from 2010 to 2014"],
  ["real GDP going back to 2006", "show [real_gdp] since 2006"],
  ["plot the unemployment rate starting Mar 2019", "show [unrate] since Mar 2019"],
  // Growth rates.
  ["silver y/y", "show [commodity_silver] yoy"],
  ["CPI, percent change from a year ago", "show [cpi] yoy"],
  ["year-over-year change in real exports", "show [real_exports] yoy"],
  ["monthly change in core CPI", "show [core_cpi] monthly"],
  ["show core PCE at a six-month annualized rate", "show [core] 6-month annualized"],
  // Comparisons and follow-ups.
  ["show jobless rate and FFR", "show [unrate] vs [effective_fed_funds]"],
  ["how does core CPI compare with core PCE since 2019", "show [core_cpi] vs [core] since 2019"],
  ["commercial and industrial loans", "show [busloans]"],
  ["throw in the 2-year yield", "add [treasury_2y]"], ["now add CPI too", "add [cpi]"],
  ["switch to core PCE", "show [core]"], ["take the 10-year note yield off", "remove [treasury_10y]"],
  // Slips of the keyboard.
  ["bring up real expotrs", "show [real_exports]"], ["news sentmient index", "show [news_sentiment]"],
  ["federal deficit as a precent of GDP, last 15 yrs", "show [federal_deficit_gdp] for the past 15 years"],
  // Source and frequency qualifiers are not part of a name.
  ["show Monthly News-based EPU from the data catalog", "show [epu]"],
  ["Bureau of Labor Statistics: Unemployment Rate", "show [unrate]"],
  ["Unemployment Rate as reported in BLS", "show [unrate]"],
];
for (const [text, expected] of cases) assert.equal(read(text)[0], expected, text);

// Nothing is invented for a subject the catalog does not hold, or for an explicit ID.
assert.deepEqual(read("show lunar mining output"), []);
assert.deepEqual(read("[unrate]"), []);
// Ordinary words are not respelled into catalog words.
assert.equal(index.correct("bring up the latest"), "bring up the latest");
assert.equal(index.correct("trucking"), "trucking");
assert.equal(index.find("shelter inflation"), undefined);
assert.equal(index.find("OER inflation"), undefined);

assert.deepEqual(Analyst.window("the S&P 2012-2014"), { period: ["2012", "2014"] });
assert.deepEqual(Analyst.window("show Nasdaq since Sep 2015"), { period: ["Sep 2015", null] });
for (const start of ["2020.5", "202"]) {
  assert.deepEqual(Analyst.window("show Nasdaq from " + start + " through 2021"),
    { error: "Which start date should I use?", clarification: true, keepChart: true });
}
assert.deepEqual(Analyst.window("show Nasdaq through 2021"), { period: [null, "2021"] });
assert.deepEqual(Analyst.window("Russell 2000 last 20 years"), { months: 240 });
assert.equal(Analyst.window("show the S&P 500"), null);
// A request with one unrecognized name: what is missing, and the request once it is chosen.
const lookup = (name, relax) => index.find(name, relax);
const gap = text => { const found = Analyst.gap(text, lookup); return found && [found.name, found.make("ID")]; };
assert.deepEqual(gap("show widget production since 2015"), ["widget production", "show [ID] since 2015"]);
assert.deepEqual(gap("show widget production through 1999"), ["widget production", "show [ID] through 1999"]);
assert.deepEqual(gap("compare unemployment rate with widget production"), ["widget production", "show [unrate] vs [ID]"]);
assert.deepEqual(gap("add widget production"), ["widget production", "add [ID]"]);
assert.deepEqual(gap("3-month annualized widget prices"), ["widget prices", "show [ID] 3-month annualized"]);
assert.equal(gap("show unemployment rate"), null);
// The closest series share the telling words; a name with nothing in common offers nothing.
assert.deepEqual(index.closest("treasury yields on notes").sort(), ["treasury_10y", "treasury_10y_2y", "treasury_2y"]);
assert.ok(index.closest("jobs openings total").includes("jtsjol"));
assert.deepEqual(index.closest("lunar mining output"), []);
// A near match from a neighboring concept is a different series.
assert.equal(Analyst.conflict("PPI shelter", ["Shelter CPI"]), "ppi");
assert.equal(Analyst.conflict("mean weeks unemployed", ["Median duration of unemployment"]), "mean");
assert.equal(Analyst.conflict("5-year yield", ["10-year Treasury yield"]), "5year");
assert.equal(Analyst.conflict("women's unemployment rate", ["Unemployment Rate - Women"]), null);
assert.equal(Analyst.conflict("CPI rent", ["Rent of primary residence"]), null);
assert.equal(Analyst.conflict("real vs nominal GDP", ["Nominal GDP"]), null);
// Every curated name points one way: no phrase is listed under two series.
const owners = new Map();
for (const [id, list] of Object.entries(Analyst.aliases)) for (const name of list.split(" | ")) {
  const [key] = Analyst.keys(name);
  assert.ok(!owners.has(key) || owners.get(key) === id, `"${name}" is listed under ${owners.get(key)} and ${id}`);
  owners.set(key, id);
}
console.log("analyst request checks passed:", cases.length + 8 + 18);
