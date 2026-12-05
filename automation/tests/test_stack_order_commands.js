"use strict";

const assert=require("node:assert/strict");
const grammar=require("../../assets/chart-commands.js");
const openers=["","Could you ","Please ","Can you please ","Would you kindly ","Kindly "];
const groups=[
  ["consumption","investment","government","net exports"],
  ["housing","nonhousing services","core goods","food and energy"],
  ["durable goods","nondurable goods"],
  ["supply driven","demand driven","ambiguous"],
  ["health care","financial services","food services","transportation","other services"],
];
const tested=new Set();
function check(text,expected) {
  const key=text.toLowerCase();
  if (tested.has(key)) return;
  tested.add(key);
  assert.deepEqual(grammar.split(text),[text],text);
  assert.deepEqual(grammar.parse(text),{action:"reorderStack",...expected},text);
}
function* permutations(values) {
  if (!values.length) yield [];
  else for (const [index,value] of values.entries())
    for (const tail of permutations(values.filter((_,i)=>i!==index))) yield [value,...tail];
}
for (const opening of openers) {
  for (const verb of ["reverse","flip","invert","switch around"])
    for (const subject of ["the stack","stacked bars","the order of the components","the contributions","the stack order"])
      check(opening+verb+" "+subject,{operation:"reverse"});

  for (const [instruction,by] of [
    ["alphabetically","alphabetical"],["alphabetical order","alphabetical"],["a-z","alphabetical"],["z-a","reverseAlphabetical"],
    ["largest to smallest","descending"],["smallest to largest","ascending"],["largest first","descending"],
    ["smallest first","ascending"],["descending order","descending"],["by magnitude","magnitude"],
  ]) for (const verb of ["sort","order","rank","arrange","reorder"])
    for (const subject of ["the stack","stacked bars","the components","the contributions"])
      check(opening+verb+" "+subject+" "+instruction,{operation:"sort",by});

  for (const names of groups) {
    for (const series of names) {
      for (const [position,index] of [["first",0],["at the bottom",0],["to the top",-1],["last",-1],["second",1]])
        for (const verb of ["put","place","move","shift","bring","send","position"])
          for (const location of [""," of the stack"," on the stacked bar chart"])
            check(opening+verb+" "+series+" "+position+location,{operation:"position",series,position:index});

      for (const other of names.filter(name=>name!==series)) {
        for (const [relation,after] of [["above",true],["after",true],["on top of",true],["below",false],
          ["before",false],["under",false],["beneath",false],["ahead of",false]])
          for (const verb of ["put","place","move","shift","bring","set","stack","position"])
            check(opening+verb+" "+series+" "+relation+" "+other+" in the stack",{operation:"move",series,other,after});

        for (const verb of ["swap","switch","exchange","trade places for"])
          for (const relation of ["and","with","for"])
            check(opening+verb+" "+series+" "+relation+" "+other,{operation:"swap",names:series+" "+relation+" "+other});

        check(opening+"put "+series+" first and "+other+" last",
          {operation:"positions",moves:[{series,position:0},{series:other,position:-1}]});
      }
    }
    for (const order of permutations(names)) {
      for (const join of [", "," then "," > "," → "]) {
        const list=order.join(join);
        for (const prefix of ["reorder the stack: ","arrange the stacked bars in this order: ",
          "set the stack order to ","stack order: ","stack "])
          check(opening+prefix+list,{operation:"list",names:list,topFirst:false});
        check(opening+"reorder the stack from top to bottom: "+list,{operation:"list",names:list,topFirst:true});
        check(opening+"bottom to top: "+list,{operation:"list",names:list,topFirst:false});
      }
    }
  }
}
assert.deepEqual(grammar.stackOrderOperand("reorder the stack"),{prefix:"reorder the stack: ",names:""});
assert.deepEqual(grammar.stackOrderOperand("Could you rearrange the stack from top to bottom: Investment, "),
  {prefix:"Could you rearrange the stack from top to bottom: ",names:"Investment, "});
assert.deepEqual(grammar.stackOrderOperand("Stack order:   Housing, food and"),
  {prefix:"Stack order:   ",names:"Housing, food and"});
assert.equal(grammar.stackOrderOperand("reorder the stack: Housing then make both lines"),null);
assert.equal(grammar.parse("Use bars for both").action,"styleAll");
assert.equal(grammar.parse("Show stacked bar contributions to GDP").action,"contributions");
assert.equal(grammar.parse("Plot the Core PCE line on top of the chart").action,"addChartSeries");
for (const lead of openers) {
  for (const verb of ["reorder","rearrange","reorganise","reshuffle","re-stack","move around"])
    for (const subject of ["the bars","these layers","the pieces","the stacking order"])
      check(lead+verb+" "+subject,{operation:"askOrder"});
  for (const phrase of ["sort by contribution size","rank the stack by magnitude","rearrange the bars by absolute contribution"])
    check(lead+phrase,{operation:"sort",by:"magnitude"});
  for (const series of ["consumer spending","personal consumption expenditures","private investment","government spending","net exports"]) {
    for (const verb of ["order","reorder","arrange","rearrange","put","place","move","slot"])
      for (const [phrase,position] of [["on top",-1],["on the bottom",0],["second",1],["so it is second",1],
        ["in position 2",1],["in the 2nd spot",1],["at number two",1],["second from the top",-2],["3rd from the bottom",2]])
        check(lead+verb+" "+series+" "+phrase,{operation:"position",series,position});
    check(lead+series+" should be second",{operation:"position",series,position:1});
    check(lead+"Put the top spot for "+series,{operation:"position",series,position:-1});
  }
  check(lead+"organise these layers: goods, housing, services",{operation:"list",names:"goods, housing, services",topFirst:false});
  check(lead+"bump goods up one spot",{operation:"step",series:"goods",direction:1});
  check(lead+"make housing the bottom layer",{operation:"position",series:"housing",position:0});
  check(lead+"put goods immediately underneath housing",{operation:"move",series:"goods",other:"housing",after:false});
  check(lead+"switch places between housing and goods",{operation:"swap",names:"housing and goods"});
}
check("I want government on top",{operation:"position",series:"government",position:-1});
check("I'd like consumer spending to go second",{operation:"position",series:"consumer spending",position:1});
console.log(tested.size.toLocaleString("en-US")+" distinct stack-order requests passed");
