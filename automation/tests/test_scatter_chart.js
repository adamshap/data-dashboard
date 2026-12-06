"use strict";

const assert=require("node:assert/strict");
const {fit,configuration}=require("../../assets/scatter-chart.js");

const points=[{x:3,y:7},{x:1,y:3},{x:2,y:5},{x:4,y:9}];
const regression=fit(points);
assert.equal(regression.slope,2);
assert.equal(regression.intercept,1);
assert.equal(regression.r2,1);
assert.deepEqual(regression.endpoints,[{x:1,y:3},{x:4,y:9}]);
assert.equal(regression.equation,"ŷ = 1 + 2 × x");
assert.equal(fit(points.map(point=>({...point,x:0}))),null);
assert.equal(fit(points.slice(0,2)),null);
assert.equal(fit(points.map(point=>({...point,y:2}))).r2,null);
assert.equal(fit(points.map(point=>({...point,y:-point.y}))).equation,"ŷ = -1 − 2 × x");
const model={points,x:{axis:"Unemployment (%)"},y:{axis:"CPI inflation (% y/y)"}};
const mobile=configuration(model,{width:390});
assert.equal(mobile.data.datasets.length,1);
assert.equal(mobile.options.scales.x.type,"linear");
assert.equal(mobile.options.scales.y.type,"linear");
assert.deepEqual(mobile.data.datasets[0].data.map(point=>point.x),[1,2,3,4]);
assert.deepEqual(points.map(point=>point.x),[3,1,2,4]);
const png=configuration({...model,regression},{width:2200,exporting:true});
assert.equal(png.data.datasets.length,2);
assert.equal(png.options.plugins.tooltip.enabled,false);
assert.equal(png.options.responsive,false);
console.log("Scatter pairing configuration and regression calculations passed.");
