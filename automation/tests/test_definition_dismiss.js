"use strict";
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../app.js'),'utf8');
let panels,buttons,focused;
function reset(){panels=[{remove(){panels=[];}}];buttons=[{expanded:'true',setAttribute(k,v){this.expanded=v;},focus(){focused=this;}}];focused=null;}
const ctx=vm.createContext({document:{querySelectorAll:selector=>selector==='.definition-row'?panels:buttons.filter(b=>b.expanded==='true')}});
vm.runInContext(source.slice(source.indexOf('function closeDefinitions('),source.indexOf('function definitionButton(')),ctx);
const click=inside=>({type:'click',target:{closest:()=>inside?{}:null}});
reset();ctx.dismissDefinitions(click(true));assert.equal(panels.length,1,'Clicks on Full name, Source or the trigger preserve the panel');
ctx.dismissDefinitions(click(false));assert.equal(panels.length,0,'Clicking outside dismisses the panel');assert.equal(buttons[0].expanded,'false');assert.equal(focused,null,'Outside clicks do not steal focus');
reset();ctx.dismissDefinitions({type:'keydown',key:'ArrowDown'});assert.equal(panels.length,1);
const escape=inside=>({type:'keydown',key:'Escape',target:{closest:selector=>inside && selector==='.definition-row' ? panels[0] : null}});
ctx.dismissDefinitions(escape(true));assert.equal(panels.length,0);assert.equal(focused,buttons[0],'Escape inside a definition restores focus to the series name');
reset();ctx.dismissDefinitions(escape(false));assert.equal(panels.length,0);assert.equal(focused,null,'Escape after tabbing away keeps focus on the new measure');
console.log('Definition panels dismiss outside or with Escape, preserve internal links, and keep accessible expanded state.');
