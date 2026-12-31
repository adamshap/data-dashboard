import assert from "node:assert/strict";
import CpiBasket from "../../assets/cpi-basket.js";
import {monthlyDeviation,volatilityRanking,oilSensitivityRanking} from "../../assets/basket-volatility.mjs";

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

// Validate the frozen ranking independently of the published price vintage.
const universe={series:Array.from({length:367},(_,i)=>["price","nominal"].map(detail_kind=>({
  detail_kind,detail_line:i+2,detail_ancestors:[]
}))).flat()};
const scores=oilSensitivityRanking(universe);
assert.equal(scores.length,243);
assert.equal(new Set(scores.map(([line])=>line)).size,243);
assert.ok(scores.every(([,t],i)=>Number.isFinite(t) && (!i || Math.abs(t)<=Math.abs(scores[i-1][1]))));
assert.deepEqual([0,11,12,23,24,60].map(i=>scores[i][0]),[119,228,277,112,89,132]);
assert.throws(()=>oilSensitivityRanking({series:universe.series.filter(s=>s.detail_line!==119)}),/catalog/);
console.log("Oil sensitivity uses 243 ranked PCE categories and rejects incompatible catalogs.");

// Core goods account for 20% of CPI. Of the other 80%, food, energy and
// shelter account for 50 points. The remaining 30 points rise 1% in January
// and 3% over the quarter. February is missing, including in the residual.
const months=["2024-12","2025-01","2025-02","2025-03"];
const fixed=(id,w)=>({id:"cpi_detail_"+id,exclusion_weights:{2024:w},rates:{exclusion_nsa:[100,100,null,100]}});
const groups=[fixed("saf1",.15),fixed("sa0e",.05),fixed("sah1",.30),
  {id:"cpi_detail_sacl1e",rates:{exclusion_monthly:[null,.375,null,null],
    exclusion_three:[null,null,null,100*(1.01125**4-1)]}}];
const weights={2024:{core_goods:20}};
assert.deepEqual(CpiBasket.goodsExclusions("Core goods, food, and food"),["cpi_detail_sacl1e","cpi_detail_saf1"]);
assert.deepEqual(CpiBasket.goodsExclusions("energy & core goods and shelter"),["cpi_detail_sa0e","cpi_detail_sacl1e","cpi_detail_sah1"]);
assert.equal(CpiBasket.goodsExclusions("core goods and medical care"),null);
assert.equal(CpiBasket.goodsExclusions("food and energy"),null);
assert.equal(CpiBasket.withGoods(groups.map(row=>row.id)),true);
assert.equal(CpiBasket.withGoods(["cpi_detail_sacl1e","cpi_detail_seta02"]),false);
const monthly=CpiBasket.lessGoodsRates(months,groups,weights,"monthly");
assert.ok(Math.abs(monthly[1]-1)<1e-9);
assert.deepEqual(monthly.slice(2),[null,null]);
assert.deepEqual(CpiBasket.lessGoodsRates(months,[...groups,groups[0]],weights,"monthly"),monthly);
assert.ok(Math.abs(CpiBasket.lessGoodsRates(months,groups,weights,"three")[3]-100*(1.03**4-1))<1e-9);
assert.deepEqual(CpiBasket.lessGoodsRates(months,groups,{},"three"),months.map(()=>null));
console.log("CPI Supercore preserves weights, horizons and missing observations.");

{
  const dates=["2020-12","2021-01","2021-03","2021-04"];
  const total=[100,102,106,108];
  const food={id:"food",prices:[100,105,110,115],weights:{2020:.2}};
  const calc=(parts,h="monthly")=>CpiBasket.rates(dates,total,parts,h);
  assert.equal(calc([food])[2],null);
  assert.ok(Math.abs(calc([food],"three")[2] - 100*(1.05**4-1))<1e-9);
  assert.deepEqual(calc([food,food]),calc([food]));
  assert.equal(calc([food,{...food,prices:total}]),null);
  for (const weight of ["0.2",null,-.2,Infinity,1])
    assert.deepEqual(calc([{...food,weights:{2020:weight}}]),dates.map(()=>null));
  const catalog=new Map([["parent",{id:"parent",exclusion_paths:[["food"]],exclusion_category:true}],
    ["child",{id:"child",exclusion_paths:[["food","milk"]],exclusion_category:true}]]);
  for(const ids of [["parent","child"],["child","parent"]])
    assert.deepEqual(CpiBasket.plan(catalog,ids).categoryIds,["parent"]);
  assert.equal(CpiBasket.lessGoodsRates(months,[...groups,{...groups.at(-1),rates:{}}],weights,"monthly"),null);
  assert.deepEqual(CpiBasket.lessGoodsRates(months,groups,{2024:{core_goods:-10}},"monthly"),months.map(()=>null));
}
