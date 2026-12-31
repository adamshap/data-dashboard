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

// Several months can share a single dot. Do not repeat values or merge
// two different series that happen to have the same coordinates.
const dates=["1995-07","1995-08","2002-03","2002-08","2002-10"];
const repeated=dates.map(date=>({date,x:5.7,y:66.6}));
const participation={...plot,points:repeated,axis:{axis:"Labor Force Participation Rate · %",
  name:"Labor Force Participation Rate",shortName:"LFPR",unit:"%"}};
const shared={cadence:"monthly",x:{axis:"Unemployment · %",name:"Unemployment",unit:"%"},
  plots:[participation,{...participation,axis:{name:"Other",unit:"%"}}]};
const pairChart=configuration(shared,{width:288});
const tip=pairChart.options.plugins.tooltip;
const [firstSet,otherSet]=pairChart.data.datasets;
const items=repeated.map(raw=>({raw,dataset:firstSet})).filter(tip.filter);
assert.equal(items.length,1);
assert.deepEqual(tip.callbacks.title(items),["Jul 1995 · Aug 1995","Mar 2002 · Aug 2002","Oct 2002"]);
assert.deepEqual(tip.callbacks.title([{...items[0],dates:[...dates,"2003-02","2004-01"]}]),
  ["Jul 1995 – Jan 2004 · 7 dates"]);
assert.deepEqual(tip.callbacks.label(items[0]),["X  Unemployment  5.7%","Y  LFPR  66.6%"]);
assert.equal(firstSet.data.length,5);
assert.equal(repeated[0].dates,undefined);
const tied=[firstSet,otherSet].map(dataset=>({raw:dataset.data[0],dataset})).filter(tip.filter);
assert.equal(tied.length,2);
assert.equal(tip.callbacks.title(tied),"");
assert.deepEqual(tip.callbacks.label.call({dataPoints:tied},tied[1]),["Jul 1995","X  Unemployment  5.7%","Y  Other  66.6%"]);
assert.equal(tip.filter({dataset:{type:"line"}}),false);

const quarter={date:"2020-06",x:-7.621,y:19960,label:"2020-06"};
const gdp={cadence:"quarterly",x:{axis:"Real retail sales · % y/y",name:"Real retail sales",unit:"%",measure:"% y/y"},
  plots:[{...plot,points:[quarter],axis:{axis:"Nominal GDP · Billions of current dollars",
    name:"Nominal GDP",unit:"Billions of current dollars"}}]};
const quarterChart=configuration(gdp,{width:288});
const quarterlyTip=quarterChart.options.plugins.tooltip.callbacks;
const entry={dataset:quarterChart.data.datasets[0],raw:quarter};
assert.deepEqual(quarterlyTip.title([entry]),["Q2 2020"]);
assert.match(quarterlyTip.label(entry).join(" "),/Real retail sales  -7.621% y\/y.*Nominal GDP.*19,960 Billions of current dollars/);
assert.deepEqual(quarterlyTip.title([{...entry,raw:{date:"2020-06-15"}}]),["2020-06-15"]);
assert.deepEqual(quarterlyTip.title([{...entry,dataset:{cadence:"annual"}}]),["2020"]);
assert.deepEqual(quarterlyTip.title([{...entry,dataset:{}}]),["2020-06"]);

function drawnLabel(label,exporting,position) {
  const width=exporting?2200:220, height=exporting?900:270;
  const config=configuration({...gdp,plots:[{...gdp.plots[0],points:[{...quarter,label}]}]},{width,exporting});
  const drawn=[],noop=()=>{};
  const ctx={save:noop,restore:noop,beginPath:noop,moveTo:noop,lineTo:noop,stroke:noop,fillRect:noop,
    measureText:text=>({width:text.length*(exporting?18:6)}),
    fillText(text,x,y,maxWidth) {
      assert.equal(maxWidth,undefined,"no horizontal text compression");
      assert.ok(x>=0 && x+this.measureText(text).width<=width && y>=0 && y<=height);
      drawn.push(text);
    }};
  config.plugins[0].afterDatasetsDraw({...config,ctx,chartArea:{left:0,right:width,top:0,bottom:height,width,height},
    getDatasetMeta:()=>({data:[position || {x:width-8,y:height-10}]})});
  return drawn;
}
for (const exporting of [false,true]) {
  const note="COVID shock and the national unemployment peak during the first wave of the pandemic";
  assert.deepEqual(drawnLabel(quarter.date,exporting),["Q2 2020"]);
  assert.deepEqual(drawnLabel("Peak",exporting,{x:100,y:-1}),[]);
  assert.deepEqual(drawnLabel("Peak",exporting,{x:100,y:901}),[]);
  assert.deepEqual(drawnLabel("Peak",exporting,{x:-1,y:100}),[]);
  assert.deepEqual(drawnLabel("Peak",exporting,{x:100,y:0}),["Peak"]);
  assert.equal(drawnLabel(note,exporting).join(" "),note);
  assert.equal(drawnLabel("W".repeat(100),exporting).join(""),"W".repeat(100));
}
// April's unemployment spike squeezes the first two observations into one corner.
{
  const clustered=[{x:3.5,y:63.3,label:"January"},{x:3.6,y:63.4,label:"February"},{x:14.8,y:60.2}];
  const config=configuration({...model,plots:[{...plot,points:clustered}]},{width:390});
  const boxes=[],noop=()=>{};
  const ctx={save:noop,restore:noop,beginPath:noop,moveTo:noop,lineTo:noop,stroke:noop,fillText:noop,
    measureText:text=>({width:text.length*6}),fillRect:(x,y,w,h)=>boxes.push({x,y,w,h})};
  config.plugins[0].afterDatasetsDraw({...config,ctx,chartArea:{left:0,right:220,top:0,bottom:200,width:220,height:200},
    getDatasetMeta:()=>({data:[{x:0,y:6},{x:2,y:0},{x:220,y:200}]})});
  const [a,b]=boxes;
  assert.ok(a.y+a.h<=b.y || b.y+b.h<=a.y,"clustered labels overlap");
}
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
const flat=fit([2.285092,3.051771,3.266195].map(x=>({x,y:5.6})),2);
assert.equal(flat.r2,null);
assert.equal(flat.statistic,"");
assert.ok(flat.curve.every(point=>point.y===5.6));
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
assert.deepEqual(scatterEdits.parse("add an equivalence line"),{action:"scatterEquality",enabled:true});
assert.deepEqual(scatterEdits.parse("switch the line of equivalence to off"),{action:"scatterEquality",enabled:false});
assert.deepEqual(scatterEdits.parse("switch the equality line to off"),{action:"scatterEquality",enabled:false});
assert.equal(scatterEdits.parse("remove the regression line for y"),null);
assert.deepEqual(scatterEdits.parse("switch y to core CPI"),{action:"scatterAxisEdit",axis:"y",series:"core CPI"});
assert.equal(scatterEdits.parse("swap x and y"),null);
assert.equal(scatterEdits.parse("swap the x axis with the y axis"),null);
const equality=configuration({...model,equality:true}).data.datasets.find(s=>s.label==="Equality (y = x)");
assert.ok(equality.data.every(point=>point.x===point.y));
const april=labels.parse('label April 2020 as "Shock"');
assert.equal(april.label,"Shock");
assert.deepEqual(labels.matches([{points:[{x:1,y:2,date:"2020-04"}]}],april.point),[{index:0,x:1,y:2,date:"2020-04"}]);
