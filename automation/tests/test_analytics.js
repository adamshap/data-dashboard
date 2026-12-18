"use strict";
const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../../assets/analytics.js"),"utf8");
function run(host,excluded,webdriver=false){
 const scripts=[],window={};
 vm.runInNewContext(source,{location:{hostname:host},navigator:{webdriver},localStorage:{getItem:()=>excluded?"t":null},window,document:{createElement:()=>({dataset:{}}),head:{append:s=>scripts.push(s)}}});
 return {scripts,window};
}
assert.equal(run("localhost",false).scripts.length,0);
assert.equal(run("adamshap.github.io",true).scripts.length,0);
for (const host of ["econheatmap.org","www.econheatmap.org"]) {
 assert.equal(run(host,false).scripts.length,1);
 assert.equal(run(host,true).scripts.length,0);
}
for (const host of ["adamshap.github.io","econheatmap.org","www.econheatmap.org"]) {
 const automated=run(host,false,true);
 assert.equal(automated.scripts.length,0);
 assert.equal(automated.window.goatcounter,undefined);
}
const regular=run("adamshap.github.io",false);
assert.equal(regular.scripts.length,1);
assert.equal(regular.scripts[0].dataset.goatcounter,"https://inflation-dashboard.goatcounter.com/count");
assert.equal(regular.window.goatcounter.path,"/");
console.log("Analytics excludes automated browsers, opted-out visits and local previews.");
