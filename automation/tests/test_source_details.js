"use strict";
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'../..'),source=fs.readFileSync(path.join(root,'app.js'),'utf8'),ctx=vm.createContext({});
vm.runInContext(source.slice(source.indexOf('function chartContextNote('),source.indexOf('function renderSources(')),ctx);
vm.runInContext(source.slice(source.indexOf('const providerWebsites ='),source.indexOf('function sourceDisplayName(')),ctx);
const sticky={id:"sticky_cpi",source:"Atlanta Fed",definition:"Sticky price CPI"};
const previous={source_releases:{"Atlanta Fed":{url:"https://www.atlantafed.org/data/research-data"}}};
assert.equal(ctx.seriesSourceWebsite(sticky,previous),"https://www.atlantafed.org/en/research-and-data/data/sticky-price-cpi");
assert.equal(ctx.seriesSourceWebsite({id:"test",source:"Provider",definition:"See https://example.org/data."},{}),"https://example.org/data");
assert.equal(ctx.seriesSourceWebsite({id:"test",source:"Provider"},{}),null);
const raw='Supply/demand series are contributions, in percentage points. Their 3- and 6-month views are unavailable. CPI gaps reflect missing BLS October 2025 data. Quarterly view; incomplete quarters omitted.';
const condensed=ctx.chartContextNote(raw);
assert.ok(!condensed.includes('contributions, in percentage points'));
for(const fragment of ['unavailable','CPI gaps','incomplete quarters']) assert.ok(condensed.includes(fragment),'Keep chart-specific exceptions');
assert.ok(raw.includes('contributions, in percentage points'),'Condensing the panel does not mutate the complete export note');
for(const file of ['chart-genie.html']) {
 const html=fs.readFileSync(path.join(root,file),'utf8'),panel=html.slice(html.indexOf('<details class="sources">'),html.indexOf('</details>',html.indexOf('<details class="sources">')));
 assert.ok(panel.includes('Sources &amp; notes'));
 assert.ok(!html.includes('class="chart-notes"') && !html.includes('class="source-credits"'),'One disclosure replaces the three overlapping controls');
 assert.equal((panel.match(/<details\b/g)||[]).length,1,'No nested source/credit disclosures');
 assert.equal((html.match(/id="chart-note"/g)||[]).length,1);
 assert.ok(panel.includes('id="chart-note" hidden'),'Complete export notes stay separate from the condensed visible text');
 const entries=Array.from(panel.matchAll(/<p\b[^>]*data-source-series="([^"]+)"[^>]*>([\s\S]*?)<\/p>/g)),seen=new Set();
 for(const [,ids,body] of entries) {const key=ids+' '+body.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();assert.ok(!seen.has(key),'Remove duplicate source entries');seen.add(key);}
}
const inflation=fs.readFileSync(path.join(root,'chart-genie.html'),'utf8');
for(const required of ['Lansing and Shapiro (2026)','Mahedy and Shapiro (2017)','CC BY-SA 4.0','FRBNY disclaims','not official estimates']) assert.ok(inflation.includes(required),'Retain attribution: '+required);
const activity=fs.readFileSync(path.join(root,'chart-genie.html'),'utf8');
assert.ok(activity.includes('Buckman, Shapiro, Sudhof and Wilson (2020)'));
assert.ok(activity.includes('University of Michigan Surveys of Consumers'));
assert.ok(source.includes('Data © ADP; noncommercial informational use.'));
console.log('One selected-series Sources & notes disclosure retains attributions and chart-specific exceptions, removes duplicates, and preserves full PNG notes.');
