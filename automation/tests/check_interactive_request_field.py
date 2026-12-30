"""Offline Chart Genie request-field stress check. No public site submissions."""
from collections import Counter
import argparse
import hashlib
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from playwright.sync_api import sync_playwright
from interactive_request_cases import LEADS,blocks
import check_chart_genie_requests as g

# Dispatch the same input event as a paste. Read the actual linked button,
# not a call to a replacement or an independent approximation of the router.
CHECK="""({rows,leads})=>{
 const field=document.getElementById('chart-command');
 const choices=document.querySelector('.chart-commands > .command-examples');
 if(!field || field.readOnly || field.disabled || !choices) throw Error('Request field unavailable');
 const out=[];
 for (const [key,subject,tails] of rows) {
   let hits=0; const errors={};
   for(const lead of leads)for(const tail of tails) {
     const prompt=lead+subject+tail;
     field.value=prompt;
     field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertFromPaste',data:prompt}));
     const link=choices.querySelector('button[data-recommendation]');
     const got=link?.dataset.recommendation || '(none)';
     if(got===key && !link.disabled && link.onclick && !link.hidden && link.textContent) hits++;
     else {
       if(!errors[got]) errors[got]={count:0,prompt};
       errors[got].count++;
     }
   }
   out.push([key,subject,hits,errors]);
 }
 return out;
}"""

def run(shard,site,count,rows,viewport):
    errors=[]
    with sync_playwright() as pw:
        b=pw.chromium.launch(channel='chrome')
        c=b.new_context(viewport=viewport,service_workers='block')
        c.add_init_script("try {localStorage.setItem('skipgc','t')} catch {}")
        c.route('**/*',lambda r:r.abort())
        g.route_site(c,site)
        p=c.new_page()
        p.on('pageerror',lambda e:errors.append(str(e)[:180]))
        p.goto(g.SITE+'chart-genie.html',wait_until='domcontentloaded')
        p.evaluate('async()=>{await initialReleaseCheck}')
        g.reveal_command_box(p)
        p.locator('#chart-command').fill('inflation expectations')
        p.wait_for_timeout(300)
        work=rows[shard::count]
        records=[]
        for j in range(0,len(work),4):
            records.extend(p.evaluate(CHECK,dict(rows=work[j:j+4],leads=LEADS)))
            if (j+4)%200==0:
                print('Shard',shard,'through',len(records)*400,flush=True)
        b.close()
        assert not errors,errors[:3]
        return records

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--site',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--workers',type=int,choices=range(1,5),default=4)
    args=parser.parse_args()
    path=args.site.resolve()
    if not (path / "chart-genie.html").is_file():
        parser.error("Use a packaged local site containing chart-genie.html")
    rows=list(blocks())
    assert len(rows)==5800
    distinct={(lead+subject+tail).casefold().strip() for key,subject,tails in rows for lead in LEADS for tail in tails}
    assert len(distinct)==2320000, len(distinct)
    del distinct
    begin=time.time()
    def execute(shard):
        viewport={'width':390,'height':844} if shard%2 else {'width':1350,'height':900}
        return run(shard,path,args.workers,rows,viewport)
    with ThreadPoolExecutor(args.workers) as pool:
        results=[r for batch in pool.map(execute,range(args.workers)) for r in batch]
    counts=Counter()
    successes=Counter()
    misses=[]
    for key,subject,hits,errors in results:
        assert hits+sum(item['count'] for item in errors.values())==400
        counts[key]+=400
        successes[key]+=hits
        if errors: misses.append(dict(key=key,subject=subject,errors=errors))
    total=sum(counts.values())
    interactive = {key for key, _, _ in rows[:5000]}
    assert len(interactive)==12 and len(counts)==17
    assert sum(counts[k] for k in interactive)==2000000
    assert total==2320000
    result=dict(tested=total,passed=sum(successes.values()),by_chart={k:dict(tested=counts[k],passed=successes[k]) for k in counts},
        seconds=round(time.time()-begin,2),app_sha256=hashlib.sha256((path/'app.js').read_bytes()).hexdigest(),misses=misses)
    args.output.write_text(json.dumps(result,indent=2),encoding='utf8')
    print(total,'checked',result['passed'],'matched',len(misses),'subjects with misses in',result['seconds'],'s',flush=True)
    return int(bool(misses))
if __name__=='__main__':sys.exit(main())
