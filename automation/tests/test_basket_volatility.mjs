import assert from "node:assert/strict";
import {monthlyDeviation,volatilityRanking} from "../../assets/basket-volatility.mjs";

const dates=["1999-12","2000-01","2000-02","2000-03","2000-04","2000-06"];
// Two usable changes, +10% and -10%. Neither a missing value nor a
// missing month may be treated as a zero or as a one-month move.
const prices=[100,110,null,200,180,900];
assert.ok(Math.abs(monthlyDeviation(dates,prices)-Math.sqrt(200))<1e-10);
assert.equal(monthlyDeviation(dates,[100,110,null,null,180,900]),null);
assert.equal(monthlyDeviation(dates,[1,1,1,1,1,1]),0);

const pce=[2,4,3,371].flatMap(line=>["price","nominal"].map(kind=>({
  id:kind+line,detail_line:line,detail_ancestors:line===3 || line===4 ? [2] : [],
  detail_kind:kind,levels:prices
})));
const ensure=async (snapshot,ids)=>assert.ok(ids.every(id=>snapshot.series.some(s=>s.id===id)));
assert.deepEqual(await volatilityRanking({dates,series:pce},"pce",ensure),[[3,14.1421],[4,14.1421]]);

const cpi=(id,paths,values=prices)=>({id,measure_type:"cpi_detail",exclusion_category:id,
  exclusion_paths:paths,exclusion_weights:{1999:0.01},rates:{exclusion_nsa:values,reported:prices}});
const series=[cpi("parent",[["a"]]),cpi("child",[["a","b"]]),
  cpi("flat",[["c"]],[2,2,2,2,2,2]),cpi("overlap",[["a"],["c"]]),
  cpi("unknown",null),{...cpi("unweighted",[["d"]]),exclusion_weights:{}},
  {...cpi("published",[["e"]]),exclusion_official:true}];
assert.deepEqual(await volatilityRanking({dates,series},"cpi",ensure),[["child",14.1421],["flat",0]]);
console.log("Volatility ranks use monthly changes, separate leaves, sample SD and stable ties.");
