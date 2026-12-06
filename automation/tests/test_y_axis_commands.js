
"use strict";
const assert=require("node:assert/strict");
const {axisSuggestions,inlineSuffix,parse,predictivePhrases,yAxisLimitSuggestions}=require("../../assets/chart-commands.js");

const openers=["","Please ","Kindly ","Could you ","Can you please ","Would you ","I want you to ","I'd like you to "];
const names=[
  ["y-axis","default"],["y axis","default"],["yaxis","default"],["vertical axis","default"],["vertical scale","default"],["y-scale","default"],
  ["left axis","left"],["left y-axis","left"],["left-hand axis","left"],["primary y-axis","left"],
  ["right axis","right"],["right y-axis","right"],["right-hand axis","right"],["secondary y-axis","right"],
];
const requests=[
  ["min",(a,n)=>"start the "+a+" at "+n],["min",(a,n)=>"begin "+a+" from "+n],
  ["min",(a,n)=>"make the "+a+" start at "+n],["min",(a,n)=>"set "+a+" minimum to "+n],
  ["min",(a,n)=>"change the lower limit of the "+a+" to "+n],["min",(a,n)=>"clip the "+a+" below "+n],
  ["min",(a,n)=>"move the bottom of the "+a+" to "+n],["min",(a,n)=>"put the starting value for the "+a+" at "+n],
  ["max",(a,n)=>"end the "+a+" at "+n],["max",(a,n)=>"stop "+a+" at "+n],
  ["max",(a,n)=>"cap the "+a+" at "+n],["max",(a,n)=>"make the "+a+" end at "+n],
  ["max",(a,n)=>"set the "+a+" max to "+n],["max",(a,n)=>"set the upper bound on the "+a+" to "+n],
  ["max",(a,n)=>"truncate the "+a+" above "+n],["max",(a,n)=>"put the top of the "+a+" at "+n],
  ["range",(a,n,m)=>"set the "+a+" from "+n+" to "+m],
  ["range",(a,n,m)=>"make the "+a+" go from "+n+" through "+m],
  ["range",(a,n,m)=>"show the "+a+" between "+n+" and "+m],
  ["range",(a,n,m)=>"adjust the "+a+" range from "+n+" to "+m],
  ["range",(a,n,m)=>"let the "+a+" run from "+n+" to "+m],
];
const values=[
  [-1000,"-1,000"],[-30,"-30"],[-10,"minus ten"],[-5,"-5"],[-2.5,"\u22122.5"],[-1,"negative one"],
  [-.5,"-.5"],[0,"zero"],[0,"0%"],[.5,".5"],[1,"positive one"],[2.5,"2.5 percent"],[5,"5"],
  [7,"7 pct"],[10,"10"],[20,"20"],[1250,"1,250"],[10000,"10,000"],
];
const cases=[];
for (const [kind,phrasing] of requests) for (const [name,axis] of names) for (const opener of openers) {
  for (const [value,word] of values) {
    const max=value+12000;
    const request=opener+phrasing(name,word,max);
    cases.push([request,kind==="range" ? {action:"yAxisBounds",axis,min:value,max} :
      {action:"yAxisBounds",axis,[kind]:value}]);
  }
}
const positions=new Set();
for (let i=0;i<10000;i++) {
  const [text,wanted]=cases[Math.floor(i*cases.length/10000)];
  assert.ok(!positions.has(text),text);
  positions.add(text);
  assert.deepEqual(parse(text),wanted,text);
}
for (const text of ["reset y-axis","autoscale the vertical scale","set the y-axis back to auto"])
  assert.deepEqual(parse(text),{action:"yAxisBounds",axis:"default",reset:true});
assert.deepEqual(parse("I want the y-axis to start at 0"),{action:"yAxisBounds",axis:"default",min:0});
assert.deepEqual(parse("put wage growth on the right axis"),{action:"axis",axis:"right",series:"wage growth"});
assert.deepEqual(parse("start y-axis at 0 and end at 7"),{action:"yAxisBounds",axis:"default",min:0,max:7});
assert.deepEqual(parse("set the right axis min to -2 and max to 6"),{action:"yAxisBounds",axis:"right",min:-2,max:6});
assert.notEqual(parse("start the historical average line at 2000")?.action,"yAxisBounds");
console.log(positions.size.toLocaleString()+" distinct y-axis requests passed.");

for (const [prefix,suffix] of [
  ["start y-axis"," at "],["end y-axis"," at "],["start right axis"," at "],
  ["end the right y-axis"," at "],["Could you start the left axis ","at "],
  ["end the secondary axis a","t "],["End Right Axis AT"," "],
]) {
  assert.equal(inlineSuffix(prefix,yAxisLimitSuggestions(prefix)),suffix,prefix);
  assert.equal(inlineSuffix(prefix,predictivePhrases(prefix)),suffix,prefix);
  assert.equal(parse(prefix+suffix+"-2.5")?.action,"yAxisBounds",prefix);
}
for (const complete of ["start y-axis at ","start y-axis at -2.5","end right axis at 4"])
  assert.deepEqual(yAxisLimitSuggestions(complete),[]);
assert.equal(yAxisLimitSuggestions("start the historical average line"),null);
assert.deepEqual(axisSuggestions("put wage growth on the r"),["put wage growth on the right axis"]);
