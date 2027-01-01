"use strict";
// Run with node automation/tests/test_market_data.js
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const read=file=>fs.readFileSync(path.join(__dirname,"../..",file),"utf8");
const app=read("app.js");
function extract(start,end) {
  const a=app.indexOf(start),b=app.indexOf(end,a);
  assert.ok(a>=0 && b>a,start);
  return app.slice(a,b);
}
const context=vm.createContext({ChartAnalystRequests:require("../../assets/chart-analyst-requests.js")});
const {request}=vm.runInContext(read("assets/stock-indexes.js")+"\nStockIndexes",context);
vm.runInContext(extract("function stockCloseDates(","function visibleDates(")+
  extract("function stockCloseGap(","async function showGap(")+
  extract("function plottedSubtraction(","async function subtractPlottedLines("),context);
const indexes=["NASDAQCOM","SP500"];
const stock=text=>request({indexes},text);
for (const [instant,expected] of [["2027-01-01T00:05:38Z","2026"],["2027-01-01T05:00:00Z","2027"]]) {
  const market=vm.runInNewContext(read("assets/stock-indexes.js")+"\nStockIndexes",{
    Date:class extends Date { constructor(){super(instant);} }
  });
  const ytd=market.request({indexes},"Nasdaq YTD");
  assert.deepEqual([...ytd.period],[expected,expected]);
  assert.equal(ytd.currentMarketYear,true);
  assert.equal(market.request({indexes},"Nasdaq last year").currentMarketYear,false);
}
const year=Number(new Date().toLocaleDateString("sv-SE",{timeZone:"America/New_York"}).slice(0,4));
for (const term of ["YTD","this year","year to date","last year","last calendar year"]) {
  const y=String(year-Number(term.startsWith("last")));
  assert.deepEqual([...stock("S&P 500 "+term).period],[y,y],term);
}
assert.deepEqual([...stock("Nasdaq in 2020-03").period],["2020-03","2020-03"]);
assert.deepEqual([...stock("Nasdaq from Q1 2021 through 2022Q3").period],["q1 2021","2022q3"]);
assert.deepEqual([...stock("S&P 500 since 2019").period],["2019",null]);
assert.equal(stock("S&P 500 versus Nasdaq").subtract,false);
for (const q of ["S&P 500 minus Nasdaq","subtract the Nasdaq Composite from the S&P 500","SP500 − NASDAQCOM"]) {
  assert.equal(stock(q).subtract,true,q);
  assert.deepEqual([...stock(q).indexes],["SP500","NASDAQCOM"],q);
}
assert.deepEqual([...stock("Nasdaq minus S&P 500").indexes],indexes);
const positions=q=>Array.from(context.plottedSubtraction(q).operands,o=>o.position);
assert.deepEqual(positions("subtract the first line from the second"),[1,0]);
assert.deepEqual(positions("first minus second"),[0,1]);
const rows=[
  {id:"NASDAQCOM",stock_closes:[["2020-03-02",5],["2020-03-03",9],["2020-04-01",8]]},
  {id:"SP500",stock_closes:[["2020-03-02",2],["2020-03-04",3],["2020-04-01",10]]}
];
const days=context.stockCloseDates(rows,"2020-03","2020-04");
assert.deepEqual(Array.from(days,p=>p.d),["2020-03-02","2020-03-03","2020-03-04","2020-04-01"]);
const difference=(ids,period)=>[...context.stockCloseGap({ids,period},days).values];
assert.deepEqual(difference(indexes),[3,null,null,-2]);
assert.deepEqual(difference([...indexes].reverse()),[-3,null,null,2]);
assert.deepEqual(difference(indexes,["2020-03","2020-03"]),[3,null,null,null]);
async function testFirstClose() {
  const series=indexes.map(id=>({id,through:"2026-12",stock_closes:[["2026-12-31",12]]}));
  const changes=[];
  const market=vm.runInNewContext(read("assets/stock-indexes.js")+"\nStockIndexes",{
    Date:class extends Date { constructor(){super("2027-01-01T05:00:00Z");} },
    data:{series},chartAnalysis:[],DashboardData:{ensure:async()=>{}},
    ChartCommands:{bounds:([a,b])=>[a+"-01",b+"-12"]},
    changeSelection:async ids=>{changes.push([...ids]);return true;},
    setCommandDateRange:range=>changes.push([...range]),draw:()=>changes.push("draw")
  });
  const cmd=market.request({indexes},"Nasdaq and S&P 500 YTD");
  const notice=await market.show(cmd);
  assert.equal(notice.error,"No stock index closes are available here for 2027 yet.");
  assert.equal(notice.keepChart,true);
  assert.deepEqual(changes,[]);
  for (const s of series) s.stock_closes.push(["2027-01-04",13]);
  assert.match((await market.show(cmd)).message,/2027-01-04/);
  assert.deepEqual(changes,[indexes,["2027-01","2027-12"],"draw"]);
}
testFirstClose().then(()=>console.log("Market date windows, first close, operand order and daily close differences passed."))
  .catch(error=>{console.error(error);process.exitCode=1;});
