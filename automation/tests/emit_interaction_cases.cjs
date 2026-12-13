"use strict";
const fs=require('node:fs'),path=require('node:path');
const {conversation,catalog}=require('./interaction_cases.cjs');
const output=path.resolve(process.argv[2]||'.');fs.mkdirSync(output,{recursive:true});
const cases=[],covered=new Set();
for(let n=0;n<100000&&cases.length<640;n++){
 const c=conversation(n),key=c.family+'/'+(c.turns[0].expect.ids||[]).join(',')+'/'+c.turns[2].expect.id;
 if(covered.has(key))continue;covered.add(key);cases.push(c);
}
const regression=new Set([0,1,2,3,4,5,6,7,8,9,29,31,33,72,115,155,500,505,576,640,642]);
fs.writeFileSync(path.join(output,'browser-cases.json'),JSON.stringify(cases));
fs.writeFileSync(path.join(output,'regression-cases.json'),JSON.stringify(cases.filter(c=>regression.has(c.n))));
fs.writeFileSync(path.join(output,'aliases.json'),JSON.stringify(catalog.flatMap(([id,...names])=>names.map(name=>({id,name})))));
console.log('Emitted',cases.length,'browser conversations and',catalog.length*6,'variable names.');
