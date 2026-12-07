"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../../app.js"),"utf8");
const start=source.indexOf("const chartUndoHistory=[];");
const end=source.indexOf("async function restoreChartEdit(",start);
const series=["a","b","c","d"].map(id=>({id,name:id}));
const ctx={data:{series},selected:["a","b","c"],lastChartPlot:{kind:"series",ids:["a"]},chart:true,
  chartAnalysis:[],scatterView:null,commandChoiceOverrides:new Map(),structuredClone,legendSeriesName:s=>s.name};
ctx.chartViewSnapshot=()=>({selected:[...ctx.selected],analysis:[],lastChartPlot:ctx.lastChartPlot});
ctx.restoreChartEdit=async view=>{ctx.selected=[...view.selected];ctx.lastChartPlot=view.lastChartPlot;return {};};
ctx.repeatChart=async cmd=>{
  const id=cmd.series.slice(1,-1);
  ctx.selected=[...new Set(ctx.selected.map(s=>cmd.replace==="["+s+"]"?id:s))];
  ctx.lastChartPlot={kind:"series",ids:[id]};return {};
};
vm.runInNewContext(source.slice(start,end),ctx);
async function test(){
  const input="no, the othre one";assert(ctx.isTargetCorrection(input));
  const prompt=await ctx.correctLastSeriesEdit(input);
  assert.deepEqual(Array.from(prompt.candidates,s=>s.id),["b","c"]);
  ctx.commandChoiceOverrides.set(prompt.choiceKey,"b");await ctx.correctLastSeriesEdit(input);
  assert.deepEqual(Array.from(ctx.lastChartPlot.ids),["b"]);
  for(const replacement of ["d","a"]){
    const before=ctx.captureChartEdit();
    await ctx.repeatChart({replace:"[b]",series:"["+replacement+"]"});
    ctx.rememberChartEdit(before,{action:"catalogSwitch",source:"b",candidates:[replacement]});
    const other=await ctx.correctLastSeriesEdit(input);
    assert.deepEqual(Array.from(other.candidates,s=>s.id),["a","c"]);
    ctx.commandChoiceOverrides.set(other.choiceKey,"c");
    await ctx.correctLastSeriesEdit(input);
    assert.deepEqual(ctx.selected,[...new Set(["a","b",replacement])]);
    await ctx.undoChartEdit();assert.deepEqual(ctx.selected,["a","b","c"]);
    assert((await ctx.undoChartEdit()).error);ctx.commandChoiceOverrides.clear();
  }
}
test().catch(e=>{console.error(e);process.exitCode=1;});

