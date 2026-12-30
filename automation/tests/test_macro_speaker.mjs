// Run with node automation/tests/test_macro_speaker.mjs [topic-router-file].
import fs from 'node:fs';
import vm from 'node:vm';
const file = process.argv[2] || 'assets/chart-topic-requests.js';
const match = vm.runInNewContext(fs.readFileSync(file,'utf8') + '\nChartTopicRequests.match');
for (const query of ["Is US employment falling?", "Are nonfarm payrolls rising?", "Is U.S. payroll employment declining since 2019?"]) {
  const hit=match(query);
  if (hit?.ids.join()!=="payems" || hit.rate!=="level" ||
      query.includes("2019") && hit.period?.since!=="2019") throw Error(query);
}
for (const query of ["Are payroll gains falling?", "Is employment growth falling?", "Is unemployment rising?"]) {
  if (match(query)?.ids.includes("payems")) throw Error(query);
}
const subjects = [
  [
    "payems_change",
    "payroll gains|jobs being added|net jobs added|monthly payroll gains|how many jobs employers added"
  ],
  [
    "unrate",
    "the jobless rate|current unemployment rate|headline jobless rate|share of the labor force out of work|latest jobless rate"
  ],
  [
    "icsa",
    "jobless claims|new unemployment filings|initial claims for jobless benefits|new claims for unemployment insurance|workers applying for benefits"
  ],
  [
    "jtsldl",
    "layoffs|job layoffs|employer layoffs|workers getting laid off|people getting laid off"
  ],
  [
    "cpi",
    "cost of living|consumer prices|what everyday goods cost|prices consumers face|prices people pay"
  ],
  [
    "core_cpi",
    "core consumer prices|underlying cpi|consumer prices excluding food and energy|cpi without food and energy|inflation without groceries and energy"
  ],
  [
    "mortgage_rate_30y",
    "mortgage rates|home loan rates|borrowing to buy a house|rates on a 30 year home loan|the going rate on a fixed mortgage"
  ],
  [
    "redfin_existing_home_sales",
    "home resales|used house sales|sales of existing homes|existing homes changing hands|how many previously owned homes sold"
  ],
  [
    "consumer_sentiment",
    "consumer mood|how shoppers feel|how households feel about the economy|the mood of consumers|michigan sentiment"
  ],
  [
    "real_pce",
    "consumer spending|household spending|how much families are spending|inflation adjusted household spending|real spending by households"
  ],
  [
    "real_gdp",
    "overall economic growth|how fast the economy grows|how fast the economy is expanding|growth in real output|growth in the economy"
  ],
  [
    "commodity_wti",
    "oil prices|crude prices|how much crude costs|us crude oil prices|the price of american crude"
  ],
  [
    "bopgstb",
    "trade deficit|the us trade gap|exports minus imports|the goods and services trade gap|our trade balance"
  ],
  [
    "federal_deficit",
    "federal deficit|the budget shortfall|washington's budget gap|the federal budget hole|the shortfall in the federal budget"
  ],
  [
    "nominal_retail",
    "retail sales|store sales|sales at stores and restaurants|what stores ring up|dollars spent at retailers"
  ],
  [
    "credit_card_delinquency",
    "late credit card payments|credit cards past due|missed credit card payments|credit card balances falling behind|how often card borrowers fall behind"
  ],
  [
    "dtwexbgs",
    "dollar strength|the dollar against trading partners|trade weighted dollar|the dollar versus our trading partners|the broad value of the dollar"
  ],
  [
    "effective_fed_funds",
    "the fed's policy rate|where the fed has set rates|what rate the fed sets|the overnight fed funds rate|the effective policy rate"
  ],
  [
    "?nfci,excess_bond_premium,ofr_financial_stress",
    "financial conditions|how tight money is in markets|pressure in financial markets|how tight financial conditions are|the state of financial conditions"
  ],
  [
    "?real_business,real_residential",
    "private investment|investment by the private sector|the private investment picture|private sector investment|private investment trends"
  ]
];
const frames = ['{}','show me {}','any numbers on {}','what about {}','how is {} looking','what does {} look like','what happened to {}','any read on {}','what can we say about {}','give me a sense of {}'];
const windows = ['', ' since 2015',' since 2019',' since 2020',' since 2022',' last 5 years',' past 3 years',' over the last year',' past decade',' last 6 months'];
const contexts = ['', ' for my talk',' for my slides',' for the keynote',' for a macro briefing',' for the audience',' for my opening slide',' for the Q&A',' for my presentation',' for the closing slide'];
const counts = {correct:0,clarification:0,miss:0};
const queries = new Set();
const misses = [];
for (const [expected, aliases] of subjects) {
  const clarify = expected.startsWith('?');
  const ids = expected.replace(/^\?/,'').split(',');
  for (const alias of aliases.split('|')) for (const frame of frames) for (const [i,window] of windows.entries()) for (const context of contexts) {
    const query = frame.replace('{}',alias) + window + context + '?';
    if (queries.has(query)) throw Error('Duplicate: ' + query);
    queries.add(query);
    const hit = match(query);
    const period = [undefined,{since:'2015'},{since:'2019'},{since:'2020'},{since:'2022'},{months:60},{months:36},{months:12},{months:120},{months:6}][i];
    const ok = hit && hit.ids.join() === ids.join() && Boolean(hit.question) === clarify && JSON.stringify(hit.period) === JSON.stringify(period);
    counts[ok ? clarify ? 'clarification' : 'correct' : 'miss']++;
    if (!ok && misses.length < 8) misses.push(query);
  }
}
if (queries.size !== 100000) throw Error('Unexpected corpus size');
console.log(JSON.stringify({counts,misses},null,2));
process.exitCode = Number(counts.miss > 0);

