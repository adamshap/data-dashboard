const fs=require('node:fs'),path=require('node:path');
const {conversation,catalog}=require('./interaction_round2_cases.cjs');
const dir=path.resolve(process.argv[2]);fs.mkdirSync(dir,{recursive:true});
const rows=[],seen=new Set();
for(let n=0;rows.length<640&&n<100000;n++){
 const c=conversation(n),k=c.family+'/'+c.turns[0].expect.ids.join(',')+'/'+(c.turns[2].expect.id||'')+'/'+c.turns[1].expect.kind;
 if(seen.has(k))continue;seen.add(k);rows.push(c);
}
fs.writeFileSync(path.join(dir,'browser-cases.json'),JSON.stringify(rows));
const regressions=new Set([172,262,292,322,342,752,902,932,962,964]);
fs.writeFileSync(path.join(dir,'regression-cases.json'),JSON.stringify(rows.filter((c,i)=>i<20||regressions.has(c.n))));
fs.writeFileSync(path.join(dir,'aliases.json'),JSON.stringify(catalog.flatMap(([id,...names])=>names.map(name=>({id,name})))));
console.log(rows.length,'new conversations;',catalog.length*4,'names');
