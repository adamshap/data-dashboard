"""Smoke test the mounted dashboards and their own release data, including mobile."""
import argparse
import re
import mimetypes
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site', type=Path)
    parser.add_argument('--channel', default='chrome')
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel)
        for width in (1280, 390):
            context = browser.new_context(viewport={'width': width, 'height': 850})
            context.add_init_script("try { localStorage.setItem('skipgc','t') } catch {}")
            context.route(re.compile(r"^https?://(?:[^/]+\.)?(?:gc\.zgo\.at|goatcounter\.com)\.?(?:[:/]|$)", re.I),
                          lambda route: route.abort())
            if args.site:
                def serve(route):
                    name = urlsplit(route.request.url).path.lstrip('/')
                    path = args.site / name
                    if path.is_dir():
                        path /= 'index.html'
                    route.fulfill(path=path, content_type=mimetypes.guess_type(path)[0]) if path.exists() else route.fulfill(status=404)
                context.route('https://econheatmap.org/**', serve)
            page = context.new_page()
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            for slug, canvas in (('ismi', 'timeSeriesChart'), ('supply-demand', 'mainChart')):
                page.goto('https://econheatmap.org/' + slug + '/', wait_until='domcontentloaded')
                brand = page.get_by_role('link', name='EconHeatmap home', exact=True)
                assert brand.get_attribute('href') == 'https://econheatmap.org/'
                assert brand.is_visible()
                ready = """id => {const c=Chart.getChart(document.getElementById(id));
                    return c?.data.datasets.some(d=>d.data.some(p=>typeof p==='number'?Number.isFinite(p):Number.isFinite(p?.y)));} """
                page.wait_for_function(ready, arg=canvas, timeout=60000)
                if width == 390:
                    page.locator('#mobileToggle').click()
                if slug == 'ismi':
                    for label in ('Headline CPI', 'Core CPI', 'CPI Goods', 'CPI Services', 'Headline PCE'):
                        page.locator('#inflation-series-select').select_option(label=label)
                        page.wait_for_function(ready, arg=canvas)
                else:
                    options = page.locator('#modelSpec option').evaluate_all('nodes=>nodes.map(n=>n.value)')
                    for value in options:
                        page.locator('#modelSpec').select_option(value)
                        page.wait_for_function(ready, arg=canvas)
                assert page.locator('nav a[href="https://econheatmap.org/ismi/"]').count()
                assert page.locator('nav a[href="https://econheatmap.org/supply-demand/"]').count()
                if slug == 'ismi':
                    page.goto('https://econheatmap.org/ismi/?series=core_cpi', wait_until='domcontentloaded')
                    page.wait_for_function(ready, arg=canvas, timeout=60000)
                    assert page.locator('#inflation-series-select').input_value() == '_cpic'
                    assert 'Core CPI' in page.locator('#chartTitle').text_content()
                else:
                    page.goto('https://econheatmap.org/supply-demand/?series=core&frequency=monthly',
                              wait_until='domcontentloaded')
                    page.wait_for_function(ready, arg=canvas, timeout=60000)
                    assert page.locator('#chartHeading').text_content() == 'Core PCE · Month-over-month'
                    assert page.evaluate("""()=>{
                        const c=Chart.getChart('mainChart'),ds=c.data.datasets;
                        const index=ds[0].data.findLastIndex((_,i)=>ds.every(d=>Number.isFinite(d.data[i].y)));
                        const sum=ds.reduce((total,d)=>total+d.data[index].y,0);
                        c.tooltip.setActiveElements(ds.map((_,datasetIndex)=>({datasetIndex,index})),{x:1,y:1});
                        c.update("none");
                        return c.tooltip.footer[0] === 'Total contribution: '+sum.toFixed(2).replace('-0.00','0.00')+' pp';
                    }""")
                print(width, slug, 'charts and navigation passed', flush=True)
            assert not errors, errors
            context.close()
        browser.close()


if __name__ == '__main__':
    main()
