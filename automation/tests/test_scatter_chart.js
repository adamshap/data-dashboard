"use strict";

const assert=require("node:assert/strict");
const {fit,configuration,maxDegree}=require("../../assets/scatter-chart.js");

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
const plot={points,axis:{axis:"CPI inflation (% y/y)",unit:"% y/y"},color:"#216c83"};
const model={x:{axis:"Unemployment (%)"},plots:[plot]};
const mobile=configuration(model,{width:390});
assert.equal(mobile.data.datasets.length,1);
assert.equal(mobile.options.scales.x.type,"linear");
assert.equal(mobile.options.scales.y.type,"linear");
assert.deepEqual(mobile.data.datasets[0].data.map(point=>point.x),[1,2,3,4]);
assert.deepEqual(points.map(point=>point.x),[3,1,2,4]);
const png=configuration({...model,plots:[{...plot,regression}]},{width:2200,exporting:true});
assert.equal(png.data.datasets.length,2);
assert.equal(png.options.plugins.tooltip.enabled,false);
assert.equal(png.options.responsive,false);
const second={...plot,color:"#a94726",radius:7,regression};
const dual=configuration({...model,plots:[{...plot,regression},second]});
assert.equal(dual.data.datasets.length,4);
assert.equal(dual.data.datasets[1].pointRadius,7);
assert.notEqual(dual.data.datasets[0].backgroundColor,dual.data.datasets[1].backgroundColor);
assert.equal(dual.options.scales.yRight,undefined);
const mixed=configuration({...model,plots:[plot,{...second,axis:{unit:"index"}}]});
assert.equal(mixed.data.datasets[1].yAxisID,"yRight");
assert.equal(mixed.options.scales.yRight.position,"right");
const shifted=Array.from({length:25},(_,i)=>{
  const t=(i-12)/12;
  return {x:1e8+i,y:2-3*t+4*t**2-2*t**3};
});
const cubic=fit(shifted,3);
assert.equal(cubic.degree,3);
assert.equal(cubic.r2,1);
assert.equal(cubic.curve.length,121);
assert.ok(Math.abs(cubic.curve[60].y-2)<1e-12);
assert.ok(Math.abs(cubic.curve[120].y-1)<1e-12);
assert.match(cubic.equation,/t³.*t =/);
assert.equal(fit(shifted,maxDegree).r2,1);
assert.equal(fit(shifted,0),null);
assert.equal(fit(shifted,maxDegree+1),null);
assert.equal(fit(shifted.slice(0,3),3),null);
assert.equal(fit(shifted.map(point=>({...point,x:1})),2),null);
assert.equal(fit(shifted.map(point=>({...point,y:2})),2).r2,null);
const polyPng=configuration({...model,plots:[{...plot,points:shifted,regression:cubic}]},{width:2200,exporting:true});
assert.equal(polyPng.data.datasets[1].data,cubic.curve);
console.log("Scatter pairing configuration and regression calculations passed.");

const scatterEdits=require("../../assets/scatter-edits.js");
const labels=require("../../assets/scatter-labels.js");
const subjects=["dots","the dot color","the color of dots","points","markers","scatter dots","scatter points",
  "scatter markers","point color","marker color"];
const openers=["","please ","can you ","could you please ","pls "];
const endings=[""," please"," on this scatter plot"," on the chart"," on my plot"];
const dotColorCases=new Set();
for (const [verb,tone] of [["lighten","lighter"],["darken","darker"]]) {
  for (const subject of subjects) {
    const commands=[
      verb+" "+subject,
      "make "+subject+" "+tone,
      ...["a bit","much","slightly","a little"].map(amount=>"make "+subject+" "+amount+" "+tone),
      "set "+subject+" to a "+tone+" shade",
      "use a "+tone+" shade for "+subject,
      "use a slightly "+tone+" color for "+subject,
      "change "+subject+" to a "+tone+" color",
    ];
    for (const command of commands) for (const prefix of openers) for (const suffix of endings) {
      const phrase=prefix+command+suffix;
      assert.ok(!dotColorCases.has(phrase),phrase);
      dotColorCases.add(phrase);
      const match=scatterEdits.parse(phrase);
      assert.equal(match?.action,"scatterDotColor",phrase);
      assert.equal(match.direction,tone,phrase);
    }
  }
}
assert.equal(dotColorCases.size,5000);
assert.deepEqual(scatterEdits.parse("lighen dost"),{action:"scatterDotColor",direction:"lighter",shade:"lighter"});
assert.deepEqual(scatterEdits.parse("draken the scatter dots a little"),{action:"scatterDotColor",direction:"darker",shade:"a little darker"});
for (const text of ["lighten the gridlines","make the regression line darker","darken the chart title"])
  assert.equal(scatterEdits.parse(text),null,text);
const colored=configuration({...model,plots:[{...plot,dotColor:"#728c99",regression}]},{exporting:true});
assert.equal(colored.data.datasets[0].backgroundColor,"#728c99a3");
assert.equal(colored.data.datasets[0].pointHoverBackgroundColor,"#728c99");
assert.equal(colored.data.datasets[1].borderColor,"#9d4834");
console.log("Passed all 5,000 scatter dot color phrases and dot-only styling checks.");
assert.deepEqual(scatterEdits.parse("what’s on the x-axis?"),{action:"scatterAxisInfo",axis:"x"});
assert.deepEqual(scatterEdits.parse("change the vertical axis"),{action:"scatterAxisEdit",axis:"y"});
assert.deepEqual(scatterEdits.parse("replace unemployment with core PCE"),{action:"scatterAxisEdit",from:"unemployment",series:"core PCE"});
assert.deepEqual(scatterEdits.parse("add the 45° line"),{action:"scatterEquality",enabled:true});
assert.equal(scatterEdits.parse("swap x and y"),null);
const equality=configuration({...model,equality:true}).data.datasets.find(s=>s.label==="Equality (y = x)");
assert.ok(equality.data.every(point=>point.x===point.y));
const april=labels.parse('label April 2020 as "Shock"');
assert.equal(april.label,"Shock");
assert.deepEqual(labels.matches([{points:[{x:1,y:2,date:"2020-04"}]}],april.point),[{index:0,x:1,y:2,date:"2020-04"}]);
