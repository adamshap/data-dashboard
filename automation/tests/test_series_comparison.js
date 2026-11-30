"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../../app.js"), "utf8"), ctx = vm.createContext({});
vm.runInContext(source.slice(source.indexOf("function valuesFor("), source.indexOf("function seriesAxis(")) +
  source.slice(source.indexOf("function comparisonStatistics("), source.indexOf("function renderComparison(")), ctx);
const dates = ["2026-01","2026-02","2026-03","2026-04"],
  series = values => ({rates:{year:values}}),
  compare = (a,b,start=dates[0],end=dates.at(-1),rate="year") => ctx.comparisonStatistics(a,b,rate,dates,start,end);
let r = compare(series([2,3,4,5]),series([1,2,3,4]));
assert.equal(r.n,4); assert.equal(r.gap,1); assert.equal(r.correlation,1);
r = compare(series([1,2,3,4]),series([4,3,2,1]));
assert.equal(r.gap,0); assert.equal(r.correlation,-1);
r = compare(series([1,2,3,null]),series([1,3,2,null]));
assert.ok(Math.abs(r.correlation-.5)<1e-12);
r = compare(series([1,null,3,4]),series([0,20,2,null]));
assert.equal(r.n,2); assert.equal(r.gap,1); assert.equal(r.correlation,null);
assert.equal(r.first,"2026-01"); assert.equal(r.last,"2026-03");
r = compare(series([1,2,3,4]),series([0,1,2,3]),"2026-02","2026-03");
assert.equal(r.n,2); assert.equal(r.gap,1); assert.equal(r.correlation,null);
r = compare(series([1,1,1,1]),series([1,2,3,4]));
assert.equal(r.correlation,null);
r = compare(series([null,null,null,null]),series([1,2,3,4]));
assert.equal(r.n,0); assert.equal(r.gap,null); assert.equal(r.correlation,null);
const ismi={measure_type:"momentum",unit:"share",rates:{reported:[.1,.2,.3,.4]}};
r = compare(series([1,2,3,4]),ismi);
assert.equal(r.compatible,false); assert.equal(r.gap,null); assert.ok(r.correlation>.999);
r = compare({...series([1,2,3,4]),unit:"pp"},series([1,2,3,4]));
assert.equal(r.gap,null);
const expectation = horizon => ({measure_type:"expectation",horizon,rates:{reported:[2,3,4,5]}});
r = compare(expectation("Next 12 months"),expectation("Next 10 years"),dates[0],dates.at(-1),"reported");
assert.equal(r.gap,null); assert.equal(r.correlation,1);
r = compare(expectation("Next 12 months"),expectation("Next 12 months"),dates[0],dates.at(-1),"reported");
assert.equal(r.gap,0);
r = compare({...series([99,99,99,99]),rates:{monthly:[.1,.2,.3,.4]}},
  {rates:{monthly:[.05,.1,.15,.2]}},dates[0],dates.at(-1),"monthly");
assert.ok(Math.abs(r.gap-.125)<1e-12);
console.log("Series comparison: matched dates, missing values, rate changes, correlations and unit/horizon compatibility passed.");
