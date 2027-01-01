"""Click and submit actual completions; verify the resulting benchmark lines."""
import argparse
from pathlib import Path
import re
from playwright.sync_api import expect, sync_playwright
from check_chart_genie_requests import (SITE, expand_chart_topic, expect_hidden_command_box, open_chart,
                                      open_genie_menu, return_to_series,
                                      reveal_command_box, route_site, wait_for_release)


def main():
    p=argparse.ArgumentParser();p.add_argument('--site',type=Path);p.add_argument('--release')
    p.add_argument('--channel',default='chrome');p.add_argument('--viewport',default='desktop')
    args=p.parse_args()
    if args.release:wait_for_release(args.release)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel=args.channel)
        context=browser.new_context(viewport={'width':390 if args.viewport=='mobile' else 1280,'height':900})
        context.add_init_script("localStorage.setItem('skipgc','t')")
        context.route(re.compile(r'^https?://(?:[^/]+\.)?(?:gc\.zgo\.at|goatcounter\.com)\.?(?:[:/]|$)',re.I),lambda r:r.abort())
        if args.site:route_site(context,args.site.resolve())
        page=context.new_page()
        open_chart(page, SITE+'chart-genie.html', live=bool(args.release))
        page.evaluate("reportChartSubmission=(text,status,reason)=>{window.__uiSubmission={text,status,reason};}")
        commands=page.locator('.chart-commands')
        field=page.locator('#chart-command')
        def submit(text=None):
            if text is not None:field.fill(text)
            page.evaluate('window.__uiSubmission=null')
            page.locator('#chart-command').press('Enter')
            page.wait_for_function('window.__uiSubmission!==null',timeout=30000)
            result=page.evaluate('window.__uiSubmission')
            assert result['status']=='worked',result
        # A transient exception during idle indexing leaves a closed generator.
        # The first actual request must rebuild it, including the quantity index.
        page.evaluate("""() => {
          commandCatalogSource=quantityCommandCodes=undefined;
          commandBuild={source:data.series,steps:(function*(){throw Error("Interrupted catalog warmup");})()};
          commandCatalog(()=>true);
        }""")
        submit("plot not in LF to Unemployed")
        assert page.evaluate("selected.join()==='lns17600000' && quantityCommandCodes instanceof Set")
        # Job changes belong ahead of individual pay cohorts in the short list.
        choices=page.locator('.chart-commands > .command-examples button')
        for lead in ('', 'show ', 'add '):
            if lead=='add ':submit('show unemployment rate')
            field.fill(lead+'adp')
            first=lead+'ADP Weekly Employment Change (NER Pulse)'
            page.wait_for_function("""label=>document.querySelector('.chart-commands > .command-examples button')?.textContent===label""",arg=first)
            assert any('ADP Pay Insights: All workers' in value for value in choices.all_text_contents())
            if not lead:
                field.press('Tab')
            else:
                choices.first.click()
            assert field.input_value().strip().lower()==first.lower()
            submit()
            assert page.evaluate("""adding=>selected.join()===(adding?'unrate,ner_pulse':'ner_pulse') &&
                chart.data.datasets.some(d=>d.seriesId==='ner_pulse' && d.data.some(Number.isFinite))""",lead=='add ')
        menu=open_genie_menu(page,page.locator('#menu-interactive'))
        expand_chart_topic(page,page.locator('[data-preset="expectations"]'))
        menu.get_by_role('button',name='Inflation expectations',exact=True).click()
        page.wait_for_function("briefingView?.model.kind==='expectations' && !$('chart-command').readOnly")
        page.locator('[data-expect-view="forecast"]').click()
        page.wait_for_function("briefingView?.model.kind==='spfOutlook' && !document.querySelector('#chart-command').readOnly")
        assert page.evaluate("briefingView?.model.kind==='spfOutlook' && selected.join()==='cpi,headline' && chart.data.datasets.length===4")
        exit_forecast=page.locator('#briefing-exit')
        if args.viewport=='mobile':
            expect(commands).to_have_attribute('data-mobile-section','charts')
            title=page.locator('#mobile-chart-title')
            expect(title).to_be_visible()
            expect(title).to_have_text('Actuals + SPF')
            expect(title.locator('button, [role=button]')).to_have_count(0)
            expect(exit_forecast).to_be_hidden()
            expect(page.locator('.command-guide')).to_be_hidden()
            expect_hidden_command_box(page)
        return_to_series(page,exit_forecast)
        expect(page.locator('.command-guide > summary')).to_be_visible()
        expect(field).to_be_visible()
        page.wait_for_function("!briefingView && selected.join()==='unrate,ner_pulse'")
        for lead in ['show','plot','display']:
            submit('show CPI')
            field.fill(lead)
            choice=page.get_by_role('button',name=lead+' historical averages',exact=True)
            choice.wait_for(timeout=15000);choice.click()
            assert field.input_value()==lead+' historical averages'
            submit()
            assert page.evaluate("chartAnalysis.some(a=>a.selectedAverage)&&chart.data.datasets.some(d=>d.isAnalysis&&d.data.some(Number.isFinite))"),lead
        # Fresh selections and additions use stable finance IDs, including a typo.
        for request in ['show bond premium','show excess bond premium','show excess bond premum']:
            submit(request)
            assert page.evaluate("selected.includes('excess_bond_premium')&&chart.data.datasets.some(d=>d.seriesId==='excess_bond_premium'&&d.data.some(Number.isFinite))"),request
        submit('show CPI vs unemployment');submit('show as scatter')
        field.fill('show')
        page.wait_for_timeout(600)
        assert page.get_by_role('button',name='show historical averages',exact=True).count()==0
        submit('show CPI')
        field.fill('make');page.wait_for_timeout(300)
        assert page.get_by_role('button',name='Make the COVID shading dark blue',exact=True).count()==0
        submit('Shade from March 2020 to June 2020 and label it COVID')
        field.fill('make');page.wait_for_timeout(300)
        page.get_by_role('button',name='Make the COVID shading dark blue',exact=True).click();submit()
        submit('show CPI vs unemployment');submit('add core PCE');submit('add fed funds');submit('add WTI')
        field.fill('add Mich');page.wait_for_timeout(300)
        assert page.locator('.chart-commands > .command-examples button').filter(has_text=re.compile('Michigan')).count()==0
        submit('show CPI');submit('put job openings')
        assert page.evaluate("selected.includes('cpi')&&selected.includes('jtsjol')")
        submit('make core PCE contributions')
        assert page.evaluate("selected.includes('core')&&selected.includes('pce_contrib_core_housing')")
        # Editing in Ask Genie must retain the contributions chart.
        contributions=page.evaluate("selected")
        if args.viewport=='mobile':
            expect(commands).to_have_attribute('data-mobile-section','charts')
            expect_hidden_command_box(page)
        reveal_command_box(page)
        assert page.evaluate("selected")==contributions
        field.fill('LFP of Women \u00b7 High');page.wait_for_timeout(300)
        page.get_by_role('button',name='LFP of Women \u00b7 High school, no college',exact=True).click();submit()
        assert page.evaluate("selected.includes('cps_participation_women_high_school')")
        submit('show CPI');field.fill('normalize series to Jan');page.wait_for_timeout(300)
        choice=page.locator('.chart-commands > .command-examples button').filter(has_text=re.compile('January YEAR$')).first
        choice.click()
        assert field.evaluate('(element)=>element.value.slice(element.selectionStart,element.selectionEnd)')=='YEAR'
        page.keyboard.type('2019');submit()
        assert page.evaluate("chartAnalysis.some(a=>a.kind==='normalizedIndex')")
        print('Executable completions, averages, finance, chart capacity, shading, contributions, demographics and date templates passed.')
        browser.close()


if __name__=='__main__':main()
