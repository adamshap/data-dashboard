"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../../app.js"), "utf8");
const context = vm.createContext({});
vm.runInContext(source.slice(source.indexOf("function validRangeMonth("), source.indexOf("const rangePanel=")), context);
const min = "1960-01", max = "2026-11", initial = {start:"2016-10",end:"2026-10"};
assert.equal(context.validRangeMonth("2020-02",min,max),true);
for (const value of ["2020-00","2020-13","2020-2","1959-12","2026-12",""])
  assert.equal(context.validRangeMonth(value,min,max),false,value);
const earlier = context.selectRangeMonth(initial,"2010-03","start",min,max);
assert.equal(earlier.start,"2010-03"); assert.equal(earlier.end,"2026-10");
assert.equal(initial.start,"2016-10"); // Draft changes cannot change the applied range.
const later = context.selectRangeMonth(initial,"2026-11","start",min,max);
assert.equal(later.start,"2026-11"); assert.equal(later.end,"2026-11");
assert.equal(context.selectRangeMonth(initial,"2016-09","end",min,max),initial);
assert.equal(context.selectRangeMonth(initial,"2027-01","end",min,max),initial);
const same = context.selectRangeMonth(initial,"2016-10","end",min,max);
assert.equal(same.start,same.end); // Single-month charts remain supported.
const custom = context.selectRangeMonth(earlier,"2020-02","end",min,max);
assert.equal(custom.start,"2010-03"); assert.equal(custom.end,"2020-02");
console.log("Date-range drafts, bounds and single-month selection passed.");
