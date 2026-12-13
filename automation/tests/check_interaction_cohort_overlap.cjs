const crypto=require('node:crypto'),fs=require('node:fs');
const first=require('./interaction_cases.cjs'),second=require('./interaction_round2_cases.cjs');
const count=Number(process.argv[2]||2500000),seen=new Set(),current=new Set();let overlap=0,n=0;
const hash=c=>crypto.createHash('sha256').update(c.turns.map(t=>t.text).join('\n')).digest().readBigUInt64LE();
for(let i=0;i<count;i++)seen.add(hash(first.conversation(i)));
while(current.size<count){const h=hash(second.conversation(n++));if(current.has(h))continue;current.add(h);if(seen.has(h))overlap++;}
const report={firstConversations:seen.size,secondConversations:current.size,overlappingConversations:overlap};
console.log(JSON.stringify(report));if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(report,null,2)+'\n');
process.exitCode=overlap?1:0;
