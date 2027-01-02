"""Check first-paint dials and layout stability while navigating between dashboards."""
import argparse
from datetime import datetime
from zoneinfo import ZoneInfo
import json
import mimetypes
import re
from pathlib import Path
from urllib.parse import unquote, urlsplit
from playwright.sync_api import expect, sync_playwright
from check_chart_genie_requests import SITE, route_site, wait_for_release
from check_release_ui import check_print_links


def protect_visits(context):
    context.add_init_script("try { localStorage.setItem('skipgc','t'); } catch {}")
    context.route(re.compile(r"^https?://(?:[^/]+\.)?(?:gc\.zgo\.at|goatcounter\.com)(?:[:/]|$)", re.I),
                  lambda route: route.abort())

TRACE = """localStorage.setItem('skipgc','t');window.layoutShifts=[];
window.emptyHeatmapFrames=0;
window.pageFade=false;
window.addEventListener('pagereveal', event=>{ window.pageFade=!!event.viewTransition; });
requestAnimationFrame(function checkHeatmap() {
  const table=document.getElementById('heatmap-body');
  if (table && table.closest('table').getBoundingClientRect().top < innerHeight) {
    if (!table.querySelector('.heatmap-row')) window.emptyHeatmapFrames++;
    if (table.querySelector('.heatmap-row:not([inert])')) return;
  }
  if (performance.now()<3000) requestAnimationFrame(checkHeatmap);
});
new PerformanceObserver(list=>{for(const entry of list.getEntries())
  if(!entry.hadRecentInput)window.layoutShifts.push(entry.value);
}).observe({type:'layout-shift',buffered:true});"""
SNAPSHOT = """() => ({
  readings:[...document.querySelectorAll('.barometer-reading')].map(n=>n.innerText.trim()),
  period:document.querySelector('#heatmap-period').textContent,
  bounds:[...document.querySelectorAll('.barometer-grid,.heatmap-scroll')].map(n=>({top:n.getBoundingClientRect().top,height:n.getBoundingClientRect().height})),
  dials:[...document.querySelectorAll('.barometer-instrument')].map(n=>!n.hidden),
  emptyHeatmapFrames:window.emptyHeatmapFrames,
  pageFade:window.pageFade,
  navigation:[...document.querySelectorAll('.dashboard-brand, .dashboard-tabs a, .dashboard-related a, #about-toggle')]
    .filter(n=>n.getClientRects().length)
    .map(n=>{ const r=n.getBoundingClientRect(); return [r.x,r.y,r.width,r.height]; }),
  controls:['#heat-filters > summary',innerWidth<=640 ? '#heatmap-heading .method-toggle' : '.heatmap-method > summary']
    .map(selector=>{
      const control=document.querySelector(selector);
      if (!control) return null;
      const r=control.getBoundingClientRect();
      // On mobile the info button follows a heading whose length varies by dashboard.
      return [control.matches('.method-toggle') ? control.parentElement.getBoundingClientRect().right-r.right : r.x,r.y];
    }),
  cls:window.layoutShifts.reduce((a,b)=>a+b,0)
})"""


def first_rows(page):
    """Compare the actual visible labels, numbers, dates and colors across startup."""
    return page.locator("#heatmap-body .heatmap-row").evaluate_all("""rows =>
      rows.slice(0,12).map(row => [row.cells[0].textContent,
        ...[...row.querySelectorAll('.heatmap-cell')].filter(cell=>cell.getClientRects().length)
          .map(cell => [cell.textContent,cell.style.backgroundColor,cell.style.color])])""")


def check_delayed_paint(browser, root, width):
    """A slow script must never rewind an already visible dial or fade the table."""
    context = browser.new_context(viewport={'width': width, 'height': 850}, reduced_motion='no-preference')
    protect_visits(context)
    route_site(context, root)
    context.add_init_script("""
        window.dimming = false;
        document.addEventListener('animationstart', e => {
          if (e.target.matches('main > .heatmap-section')) window.dimming = true;
        });
        window.idleTasks = [];
        window.requestIdleCallback = fn => window.idleTasks.push(fn);
    """)
    page = context.new_page()
    page.goto(SITE + 'index.html', wait_until='domcontentloaded')
    page.wait_for_selector('.heatmap-row:not([inert])')
    if width < 640:
        # No idle callbacks yet. A rate change invalidates the previous batch.
        page.locator('#heat-filters summary').click()
        page.select_option('#heatmap-rate', 'monthly')
        page.locator('#heat-filters .filter-done').click()
        assert page.locator('#heatmap-body .heatmap-history-column').count() == 0
        # Even if the browser offers idle time mid-swipe, don't mutate the
        # scrolling table. Explicitly switching to history must still work.
        assert page.evaluate("""() => {
            const tasks=idleTasks.splice(0);
            window.dispatchEvent(new Event('scroll'));
            for (const task of tasks) task({timeRemaining:()=>10});
            return tasks.length>0 && !document.querySelector('#heatmap-body .heatmap-history-column');
        }""")
        page.locator('[data-heatmap-view="history"]').click()
        page.evaluate("() => idleTasks.splice(0).forEach(fn=>fn({timeRemaining:()=>10}))")
        assert page.evaluate("""() => [...document.querySelectorAll('.heatmap-row')].every(
            row => row.cells.length === document.querySelector('#heatmap-head tr').cells.length)""")
        page.locator('[data-heatmap-view="current"]').click()

    def endpoints():
        return page.locator('.barometer-grid .barometer-needle').evaluate_all(
            'nodes => nodes.map(n => [n.x2.baseVal.value, n.y2.baseVal.value])')

    origin = endpoints()
    assert len(origin) == 3
    held = []
    page.route(SITE+'assets/barometer.js*', lambda route: held.append(route))
    with page.expect_navigation(wait_until='commit'):
        page.locator('.dashboard-tabs a[href="labor.html"]').click(no_wait_after=True)
    page.wait_for_selector('#heatmap-body .heatmap-row[inert]')
    page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
    assert endpoints() == origin, (width, 'destination needles flashed before the sweep')
    assert len(held) == 1
    held.pop().fulfill(path=root/'assets/barometer.js', content_type='application/javascript')
    page.wait_for_selector('.heatmap-row:not([inert])')
    assert not page.evaluate('window.dimming'), (width, 'overview dimmed on arrival')
    context.close()
    print(width, 'delayed dashboard arrival passed.', flush=True)


def check_needle_motion(browser, root):
    """Use a paused browser clock to check real navigation without timing races."""
    context = browser.new_context(viewport={'width': 1080, 'height': 820}, reduced_motion='no-preference')
    protect_visits(context)
    route_site(context, root)
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.clock.install(time='2026-12-13T12:00:00Z')
    page.clock.pause_at('2026-12-13T12:01:00Z')

    def snapshot():
        expect(page.locator('.barometer-dial:visible')).to_have_count(3, timeout=20_000)
        return page.locator('.inflation-barometer').evaluate_all("""roots => roots.map(root => {
            const line = root.querySelector('.barometer-needle');
            return [line.x2.baseVal.value, line.y2.baseVal.value, root.querySelector('.barometer-reading').textContent];
        })""")

    def switch(name):
        with page.expect_navigation(wait_until='domcontentloaded'):
            page.locator(f'.dashboard-tabs a[href="{name}"]').click()
        return snapshot()

    def at_rest(actual, expected):
        # The packaged markup rounds SVG endpoints before the full data loads.
        for reading, target in zip(actual, expected, strict=True):
            assert all(abs(reading[i] - target[i]) < .005 for i in (0, 1)), (reading, target)
            assert reading[2] == target[2]

    page.goto(SITE + 'spending.html', wait_until='domcontentloaded')
    activity = snapshot()
    page.goto(SITE + 'labor.html', wait_until='domcontentloaded')
    labor = snapshot()
    page.goto(SITE + 'index.html', wait_until='domcontentloaded')
    inflation = snapshot()
    first = switch('labor.html')
    for old, initial, target in zip(inflation, first, labor, strict=True):
        assert all(abs(old[i] - initial[i]) < .005 for i in (0, 1)), (old, initial)
        assert initial[2] == target[2]
    page.clock.run_for(360)
    halfway = snapshot()
    assert halfway != first and halfway != labor
    page.clock.run_for(1500)
    at_rest(snapshot(), labor)
    page.emulate_media(reduced_motion='reduce')
    page.set_viewport_size({'width': 390, 'height': 844})
    at_rest(switch('spending.html'), activity)
    page.clock.run_for(1900)
    at_rest(snapshot(), activity)
    assert not errors, errors
    context.close()
    print('Dial switch: starting angles, immediate values, final positions and reduced motion passed.')


def check_latest_release_bar(page, title):
    release_red = 'rgb(177, 66, 68)'
    article = page.locator('article').filter(has=page.get_by_role('heading', name=title, exact=True))
    fills = article.locator('.plot rect[rx="1"]').evaluate_all(
        'bars => bars.map(bar => getComputedStyle(bar).fill)')
    # Emphasize the newest release through opacity, preserving the series color.
    assert len(fills) > 1 and len(set(fills)) == 1 and fills[-1] != release_red, (title, fills)
    opacity = article.locator('.plot rect[rx="1"]').evaluate_all(
        'bars=>bars.map(bar=>Number(getComputedStyle(bar).opacity))')
    assert opacity[-1] == 1 and all(0 < o < opacity[-1] for o in opacity[:-1]), (title, opacity)
    assert not page.locator('article:has(.key) rect, rect[data-series]').evaluate_all(
        "(bars, red) => bars.some(bar => getComputedStyle(bar).fill === red)", release_red)


def check_chart_share(page, card):
    """Share the tapped chart only, using the current release and range."""
    expect(page.locator('article .share-chart')).to_have_count(page.locator('article .plot').count())
    button = card.locator('.share-chart')
    expect(button).to_have_css('opacity', '1')
    title = card.locator('h3').text_content()
    page.evaluate('window.testFile = null')
    button.tap()
    expect(page.locator('#chart-preview img')).to_be_visible()
    expect(page.locator('#chart-preview img')).to_have_attribute('alt', re.compile('^' + re.escape(title)))
    expect(page.locator('.tip:visible')).to_have_count(0)
    name = page.locator('#save-chart').get_attribute('download')
    assert name.startswith(page.locator('#download').get_attribute('download')[:-4] + '-')
    assert name.endswith('.png')
    page.locator('#send-chart').tap()
    expect(page.locator('#chart-preview')).to_be_hidden()
    assert page.evaluate("""async () => [
      testFile.name, testFile.type, Array.from(new Uint8Array(await testFile.slice(0, 8).arrayBuffer()))
    ]""") == [name, 'image/png', [137, 80, 78, 71, 13, 10, 26, 10]]


def check_release_desktop(browser, root):
    """Keep icons quiet until hover or keyboard focus. Downloads need no native share support."""
    context = browser.new_context(viewport={'width': 1200, 'height': 840})
    protect_visits(context)
    route_site(context, root)
    context.add_init_script("Object.defineProperty(navigator, 'share', {value: undefined})")
    page = context.new_page()
    page.goto(SITE + 'release-day.html#pce')
    page.evaluate('document.fonts.ready')
    first, second = page.locator('.share-chart').nth(0), page.locator('.share-chart').nth(1)
    expect(first).to_have_css('opacity', '0')
    page.locator('article .plot').first.hover()
    expect(first).to_have_css('opacity', '1')
    expect(second).to_have_css('opacity', '0')
    first.focus()
    page.keyboard.press('Tab')
    expect(second).to_be_focused()
    expect(second).to_have_css('opacity', '1')
    page.keyboard.press('Enter')
    expect(page.locator('#chart-preview img')).to_be_visible()
    expect(page.locator('#send-chart')).to_be_hidden()
    with page.expect_download() as saved:
        page.locator('#save-chart').click()
    assert saved.value.suggested_filename.endswith('Core-PCE-Monthly-change.png')
    assert saved.value.path().read_bytes()[:8] == bytes.fromhex('89504e470d0a1a0a')
    page.keyboard.press('Escape')
    expect(second).to_be_focused()
    page.emulate_media(media='print')
    expect(page.locator('.share-chart')).to_have_count(0)
    page.emulate_media(media='screen')
    check_print_links(page)
    context.close()


def check_release_touch(browser, root):
    """A phone sends pointerleave immediately after a tap, even on an SVG bar."""
    context = browser.new_context(viewport={'width': 390, 'height': 810},
                                  is_mobile=True, has_touch=True)
    protect_visits(context)
    route_site(context, root)
    page = context.new_page()
    page.goto(SITE + 'release-day.html#pce')
    page.evaluate('document.fonts.ready')
    # Intercept the native share sheet for PNG and PDF checks.
    page.evaluate("""() => {
      Object.defineProperty(navigator, 'canShare', {value: data => data.files?.length === 1});
      Object.defineProperty(navigator, 'share', {value: async data => {window.testFile = data.files[0]}});
    }""")
    for tab, selector in [('PCE', 'article'), ('CPI', 'article:has(.key)'),
                          ('Jobs', 'article:has(rect[data-series])')]:
        page.get_by_role('button', name=tab, exact=True).tap()
        expect(page.locator('#charts')).to_have_attribute('data-report', tab.lower())
        check_latest_release_bar(page, 'Nonfarm payrolls' if tab == 'Jobs' else 'Headline ' + tab)
        if tab in ('PCE', 'CPI'):
            for label in ('Food prices', 'Energy prices'):
                price = page.locator('article').filter(has=page.get_by_role('heading', name=label, exact=True))
                expect(price.locator('.head small').first).to_have_text('Monthly change')
            breadth = page.locator('article').filter(
                has=page.get_by_role('heading', name=f'{tab} inflation breadth', exact=True))
            expect(breadth.locator('.key.bands span')).to_have_count(6)
        if tab == 'PCE':
            group = page.locator('section').filter(has=page.get_by_role('heading', name='Underlying inflation'))
            expect(group.get_by_role('heading', name='Market-based PCE', exact=True)).to_be_visible()
            expect(group.get_by_role('heading', name='Supply and Demand Driven Core PCE')).to_be_visible()
        if tab == 'Jobs':
            expect(page.get_by_role('heading', name='Change in the unemployment rate', exact=True)).to_be_visible()
            expect(page.get_by_role('heading', name='Average weekly hours', exact=True)).to_have_count(0)
            expect(page.get_by_role('heading', name='Aggregate weekly hours', exact=True)).to_have_count(0)
            duration = page.locator('article').filter(
                has=page.get_by_role('heading', name='Median weeks unemployed', exact=True))
            expect(duration.locator('.baseline em')).to_have_text(re.compile(r'^\d+\.\d wk$'))
        card = page.locator(selector).first
        plot, tip = card.locator('.plot'), card.locator('.tip')
        plot.evaluate("el => el.scrollIntoView({block: 'center'})")
        plot.tap(position={'x': 75, 'y': 60})
        expect(tip).to_be_visible()
        first = tip.inner_text().splitlines()[0]
        plot.tap(position={'x': 230, 'y': 60})
        expect(tip).to_be_visible()
        assert tip.inner_text().splitlines()[0] != first, (tab, 'month did not change')
        expect(page.locator('.tip:visible')).to_have_count(1)
        tip.tap()
        expect(page.locator('.tip:visible')).to_have_count(0)
        plot.tap()
        expect(tip).to_be_visible()
        card.locator('h3').tap()
        expect(tip).to_be_hidden()
        plot.tap()
        expect(tip).to_be_visible()
        page.evaluate('window.scrollBy(0, 40)')
        expect(tip).to_be_hidden()
        check_chart_share(page, card)
    page.get_by_role('button', name='3Y', exact=True).tap()
    page.locator('#average').select_option('1990')
    page.locator('.export').tap()
    link = page.get_by_role('link', name='Download PDF')
    expect(link).to_be_visible()
    path = urlsplit(link.get_attribute('href')).path
    jobs_period = json.loads(page.locator('#release-data').text_content())['jobs']['period']
    assert path == f'release-pdfs/jobs-{jobs_period}-3y-avg-1990-2019.pdf'
    page.get_by_role('button', name='Share PDF').tap()
    assert page.evaluate("""async () => [
      testFile.type, testFile.size, await testFile.slice(0, 5).text()
    ]""") == ['application/pdf', (root / path).stat().st_size, '%PDF-']
    page.get_by_role('button', name='GDP', exact=True).tap()
    expect(page.locator('#charts')).to_have_attribute('data-report', 'gdp')
    snapshots = json.loads(page.locator('#release-data').text_content())['gdp']
    period = snapshots[-1]['period']
    assert {s['period'] for s in snapshots} == {period}
    expect(page.locator('#estimate select')).to_have_count(0)
    expect(page.locator('#estimate .quarter')).to_have_text(f'{period[4:]} {period[:4]}')
    expect(page.locator('#estimate')).to_have_attribute('data-slug', snapshots[-1]['slug'])
    expect(page.locator('#estimate button:enabled')).to_have_count(len(snapshots))
    for i, packet in enumerate(snapshots):
        slug = packet['slug']
        page.locator('#estimate button').nth(packet['stage'] - 1).tap()
        expect(page.locator('#download')).to_have_attribute(
            'href', re.compile(rf'^release-pdfs/{slug}-3y-avg-1990-2019\.pdf\?'))
        expect(page.locator('.comparison')).to_have_count(2)
        expect(page.locator('#charts')).not_to_contain_text(re.compile(r'PCE|price|inflation', re.I))
        expect(page.get_by_role('heading', name='Growth and demand', exact=True)).to_be_visible()
        expect(page.get_by_role('heading', name='Consumer spending', exact=True)).to_be_visible()
        heading = page.locator('#charts h2').first.inner_text()
        assert ('Revisions' in heading) == (packet['stage'] > 1)
        sales = 'Real final sales to private domestic purchasers'
        expect(page.get_by_role('heading', name=sales, exact=True)).to_be_visible()
        for chart, row, code in [(0, 0, 'A191RL'), (0, 2, 'PB000003'), (1, 0, 'DPCERY')]:
            values = packet['series'][code]['q']
            prior = values[-2] if packet['stage'] == 1 else snapshots[i-1]['series'][code]['q'][-1]
            cells = page.locator('.comparison').nth(chart).locator('tbody tr').nth(row).locator('td')
            before, current, _, revision = cells.all_text_contents()
            readings = [float(s.replace('−', '-')) for s in [before, current, revision]]
            assert readings == [prior, values[-1], round(values[-1] - prior, 2)], (slug, readings)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert (root / 'release-pdfs' / f'{slug}-3y-avg-1990-2019.pdf').is_file()
        check_chart_share(page, page.locator('article:has(.plot)').first)
    history = page.locator('article').filter(has=page.get_by_role('heading', name='Real GDP', exact=True))
    check_latest_release_bar(page, 'Real GDP')
    history.locator('svg').tap()
    expect(history.locator('.tip')).to_have_text(re.compile(r'^Q[1-4] \d{4}\n'))
    page.get_by_role('button', name='PCE', exact=True).tap()
    expect(page.locator('#estimate')).to_be_hidden()
    expect(page.locator('#charts')).to_have_attribute('data-report', 'pce')
    context.close()


def check_first_chart(browser, root, width):
    """Delay one catalog and exercise the chart before and after it arrives."""
    context = browser.new_context(viewport={'width': width, 'height': 850})
    protect_visits(context)
    route_site(context, root)
    context.route('https://*.workers.dev/**', lambda route: route.abort())
    page = context.new_page()
    page.set_default_timeout(20_000)
    page.goto(SITE+'index.html', wait_until='domcontentloaded')
    labor = page.evaluate("""() => JSON.parse(document.querySelector(
        '#packaged-dashboard-manifests').textContent)['labor-'].browser_data""")
    pending = []
    page.route(SITE+labor, lambda route: pending.append(route))

    def release():
        assert len(pending) == 1
        pending.pop().fulfill(path=root/labor, content_type='application/json')
        page.evaluate('() => startup')

    # Hold the application script at the network boundary to exercise the first paint.
    script = []
    page.route(SITE+'app.js*', lambda route: script.append(route))
    with page.expect_navigation(wait_until='commit'):
        page.locator('a[href="chart-genie.html"]').click(no_wait_after=True)
    command = page.locator('#chart-command')
    command.wait_for()
    page.evaluate("document.fonts.ready")
    before = command.bounding_box()
    assert page.locator('.toolbar').is_hidden() and page.locator('.canvas-wrap').is_hidden()
    assert page.locator('.chart-commands button[type="submit"]').is_disabled()
    command.fill('show the unemployment rate')
    assert len(script) == 1
    script.pop().fulfill(path=root/'app.js', content_type='application/javascript')
    page.unroute(SITE+'app.js*')
    page.wait_for_load_state('domcontentloaded')
    page.wait_for_function("chart?.data?.datasets.length === 2")
    assert command.input_value() == 'show the unemployment rate'
    assert page.locator('.chart-commands button[type="submit"]').is_enabled()
    assert page.locator('.canvas-wrap').is_visible() and page.locator('.toolbar').is_visible()
    assert page.locator('.chart-pending').is_hidden()
    after = command.bounding_box()
    assert all(abs(before[k]-after[k]) < 1 for k in before), (before, after)
    assert page.evaluate("selected.join() === 'headline,core' && !appliedCatalogs.length")
    assert page.evaluate("chart.data.datasets.every(d => d.data.some(Number.isFinite))")
    # Reopening the default view should also draw without the labor catalog.
    release()
    page.reload(wait_until='domcontentloaded')
    page.wait_for_function("chart?.data?.datasets.length === 2")
    assert page.evaluate("savedView && selected.join() === 'headline,core' && !appliedCatalogs.length")
    command.fill('show the unemployment rate')
    command.press('Enter')
    page.wait_for_function("document.querySelector('#chart-command').readOnly")
    release()
    page.wait_for_function("selected.join() === 'unrate' && chart.data.datasets[0].seriesId === 'unrate'")
    page.wait_for_function("!document.querySelector('#chart-command').readOnly")

    assert page.evaluate("!parserUnavailable && !!parserWorker")
    # A saved chart must never be replaced by the default while its catalog loads.
    page.reload(wait_until='domcontentloaded')
    assert page.evaluate("selected.join() === 'unrate' && !chart")
    assert command.is_visible() and page.locator('.toolbar').is_hidden()
    release()
    assert page.locator('.toolbar').is_visible() and page.locator('.canvas-wrap').is_visible()
    assert page.evaluate("selected.join() === 'unrate' && chart.data.datasets[0].seriesId === 'unrate'")
    page.route('**/parser-worker.mjs*',lambda route:route.abort())
    page.unroute(SITE+labor)
    # A gateway error during startup must not silently drop the labor catalog.
    attempts = []
    def labor_gateway(route):
        attempts.append(urlsplit(route.request.url).query)
        if len(attempts) == 1:
            route.fulfill(status=502, body='Temporary outage')
        else:
            route.fulfill(path=root/labor, content_type='application/json')
    # The retry bypasses a cached error with a new query on the same catalog.
    page.route(re.compile('^' + re.escape(SITE + labor) + r'(?:\?retry=\d+)?$'), labor_gateway)
    page.reload(wait_until='domcontentloaded')
    page.evaluate('() => startup')
    assert len(attempts) == 2 and attempts[0] == '' and re.fullmatch(r'retry=\d+', attempts[1]), attempts
    assert page.evaluate("!missingChartCatalogs().length && selected.join() === 'unrate' && chart.data.datasets[0].seriesId === 'unrate'")
    command.fill('show core PCE')
    command.press('Enter')
    page.wait_for_function("parserUnavailable && selected.join()==='core' && chart.data.datasets[0].seriesId==='core'")
    context.close()
    print('Chart Genie passed at', width, 'px for first chart, early request and saved view.', flush=True)


def check_measure_motion(browser, root):
    """Measure changes reuse the dashboard sweep, including interrupted motion."""
    for width in (1280, 390):
        context = browser.new_context(viewport={'width': width, 'height': 850}, reduced_motion='no-preference')
        protect_visits(context)
        route_site(context, root)
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.clock.install(time='2026-12-13T12:00:00Z')
        page.clock.pause_at('2026-12-13T12:01:00Z')
        page.goto(SITE + 'index.html', wait_until='domcontentloaded')

        def snapshot():
            expect(page.locator('.barometer-dial:visible')).to_have_count(3)
            return page.locator('.barometer-grid .barometer-needle').evaluate_all(
                'lines => lines.map(n => [n.x2.baseVal.value, n.y2.baseVal.value])')

        page.evaluate("""() => {
            window.dialBlanks = 0;
            new MutationObserver(() => {
                if (document.querySelector('.barometer-instrument[hidden], .barometer-status:not([hidden])'))
                    window.dialBlanks++;
            }).observe(document.querySelector('.barometer-grid'),
                        {subtree:true, attributes:true, attributeFilter:['hidden']});
        }""")
        bundles = []
        page.on('request', lambda req: bundles.append(req.url) if 'barometer-measures.json' in req.url else None)

        def switch(measure):
            page.locator('#inflation-measure').select_option(measure)
            expect(page.locator('.barometer-grid')).not_to_have_attribute('aria-busy', 'true')
            assert page.evaluate('window.dialBlanks') == 0, (width, measure, 'dial disappeared')
            label = 'target' if measure == 'headline' else 'reference'
            expect(page.locator('#pce-nowcast-barometer .barometer-reference')).to_have_text(f'2% annual {label}')
            expect(page.locator('#inflation-3-barometer .barometer-reference')).to_have_text(f'2% {label}')
            return snapshot()

        def close(actual, expected):
            return all(abs(a-b) < .005 for row, target in zip(actual, expected, strict=True)
                       for a, b in zip(row, target, strict=True))

        previous = snapshot()
        targets = {}
        for measure in ('core', 'cpi', 'core_cpi', 'headline'):
            first = switch(measure)
            assert close(first, previous), (width, measure, 'jumped before animation')
            page.clock.run_for(320)
            halfway = snapshot()
            page.clock.run_for(1500)
            final = snapshot()
            assert not close(first, final), (width, measure, 'identical fixtures')
            assert not close(halfway, first) and not close(halfway, final), (width, measure, 'no intermediate motion')
            targets[measure] = previous = final
        switch('core')
        page.clock.run_for(220)
        interrupted = snapshot()
        assert close(switch('cpi'), interrupted), (width, 'interrupted sweep jumped')
        page.clock.run_for(1800)
        assert close(snapshot(), targets['cpi']), (width, 'wrong final measure')
        page.emulate_media(reduced_motion='reduce')
        assert close(switch('core_cpi'), targets['core_cpi']), (width, 'reduced motion animated')
        page.clock.run_for(1800)
        assert close(snapshot(), targets['core_cpi'])
        assert len(bundles) == 1, bundles
        assert not errors, errors
        context.close()
        print(width, 'inflation measure sweep, rapid switching and reduced motion passed.', flush=True)


def check_displayed_forecast(reading, value):
    match = re.match(r'^([−-]?\d+(?:\.(\d+))?)', reading.inner_text())
    assert match, reading.inner_text()
    precision = len(match[2] or '')
    assert abs(float(match[1].replace('−', '-')) - value) <= 0.5 * 10**-precision + 1e-9, (match[1], value)


def check_gdp_data_comparison(page, details):
    """Show the comparable data revision and hide readings from the earlier model."""
    key = 'activity-barometer'
    row = details[key]
    point = ['2026-12-16T19:13:00Z', row['updates'][-1][1]]
    earlier = [['2026-12-09T22:04:00Z', point[1] + .5],
               ['2026-12-16T17:39:00Z', point[1] + .3]]
    baseline = ['2026-12-09T12:00:00Z', point[1] - .105297]
    comparison = dict(row, updates=[point], drivers=[],
                      earlierSegments=[dict(updates=earlier, drivers=[])],
                      dataComparison=dict(baseline=baseline, date='2026-12-16', change=.105297,
                                          releases='Retail sales, inventories and industrial production'))
    fixture = {**details, key: comparison}
    tab = page.context.new_page()
    try:
        tab.route('**/assets/dial-details.json*', lambda route: route.fulfill(json=fixture))
        tab.goto(page.url, wait_until='domcontentloaded')
        card = tab.locator('#' + key)
        card.locator('.barometer-history > summary').click()
        plot = card.locator('.dial-updates')
        slider = plot.get_by_role('slider')
        expect(slider).to_have_attribute('aria-valuenow', '1', timeout=15_000)
        expect(slider).to_have_attribute('aria-valuemax', '1')
        expect(slider.locator('polyline')).to_have_count(1)
        expect(slider.locator('circle')).to_have_count(3)
        assert slider.locator('polyline').evaluate('(line) => line.points.length') == 2
        expect(slider.locator('[stroke-dasharray]')).to_have_count(0)
        assert slider.locator('polyline').evaluate('(line) => line.points[0].y > line.points[1].y')
        check_displayed_forecast(plot.locator('strong'), point[1])
        slider.press('Home')
        check_displayed_forecast(plot.locator('strong'), baseline[1])
        slider.press('End')
        check_displayed_forecast(plot.locator('strong'), point[1])
        expect(plot.locator('.dial-stat span')).to_have_text('Dec 16')
        expect(slider).to_have_attribute('aria-valuetext', re.compile(r'^Dec 16, [^:]+$'))
        card.locator('.dial-movement > summary').click()
        detail = card.locator('.dial-detail')
        expect(detail.locator('.dial-stat').first).to_have_text(re.compile(r'GDPNow update · Dec 9\s*–\s*16\s*\+0\.11 pp'))
        expect(detail.locator('p')).to_have_text('Dec 16 · Retail sales, inventories and industrial production')
        expect(detail).not_to_contain_text(re.compile(r'switch|baseline|\d{1,2}:\d{2}|\b(?:AM|PM|PT)\b', re.I))

        comparison.pop('dataComparison')
        tab.reload(wait_until='domcontentloaded')
        card.locator('.barometer-history > summary').click()
        expect(plot).to_have_text('Tracking since Dec 16')
        expect(slider).to_have_count(0)
        card.locator('.dial-movement > summary').click()
        expect(detail).to_contain_text('No revisions yet')
        print('GDPNow shows comparable data updates and omits earlier model readings.', flush=True)
    finally:
        tab.close()


def check_forward_release_comparison(page, details):
    """Recent releases can explain the first reading before any public revisions."""
    fixture = dict(details)
    keys = ('gdp-forecast-barometer', 'gdp-year-forecast-barometer')
    for key in keys:
        row = details[key]
        reading = round(row['value'], 6)
        baseline = ['2026-12-09T12:00:00Z', round(reading-.02, 6)]
        first = ['2026-12-17T01:29:17Z', reading]
        fixture[key] = dict(row, updates=[first], drivers=[], movements=[],
                            dataComparison=dict(baseline=baseline, date='2026-12-16',
                                                drivers=[['Industrial production report', .03],
                                                         ['Real retail sales', -.01]]))
    tab = page.context.new_page()
    try:
        tab.route('**/assets/dial-details.json*', lambda route: route.fulfill(json=fixture))
        tab.goto(page.url, wait_until='domcontentloaded')
        for key in keys:
            card = tab.locator('#' + key)
            card.locator('.barometer-history > summary').click()
            slider = card.locator('.dial-updates').get_by_role('slider')
            expect(slider).to_have_attribute('aria-valuemax', '1', timeout=15_000)
            expect(slider.locator('polyline[stroke-dasharray]')).to_have_count(1)
            expect(slider).to_have_attribute('aria-valuetext', re.compile(r'^Dec 16, '))
            slider.press('Home')
            expect(slider).to_have_attribute('aria-valuetext', re.compile(r'^Dec 9 · estimate, '))
            card.locator('.dial-movement > summary').click()
            detail = card.locator('.dial-detail')
            expect(detail).to_contain_text('Starting estimate')
            slider.press('End')
            expect(detail).to_contain_text('Recent releases')
            expect(detail).to_contain_text('Industrial production report · Dec 16')
            expect(detail).to_contain_text('Real retail sales · Dec 16')
    finally:
        tab.close()


def update_label(row, index):
    """Distinguish consecutive updates on the same Pacific calendar day."""
    archive = row.get('dataComparison')
    prior = (archive.get('points') or [archive['baseline']]) if archive else []
    points = [*prior, *row['updates']]
    zone = ZoneInfo('America/Los_Angeles')
    dates = [datetime.fromisoformat(stamp.replace('Z', '+00:00')).astimezone(zone)
             for stamp, _ in points]
    index = index if index >= 0 else len(dates) + index
    selected = dates[index]
    label = f'{selected:%b} {selected.day}'
    if any(0 <= j < len(dates) and dates[j].date() == selected.date()
           for j in (index - 1, index + 1)):
        label += f' {selected.hour % 12 or 12}:{selected:%M %p} PT'
    return label


def check_latest_update_label(plot, row):
    if len(row['updates']) == 1 and not row.get('dataComparison'):
        expect(plot).not_to_contain_text(re.compile(r'\d{1,2}:\d{2}|\b(?:AM|PM|PT)\b'))
        return
    label = update_label(row, -1)
    expect(plot.locator('.dial-stat span')).to_have_text(
        re.compile('^' + re.escape(label) + r'(?: · Published)?$'))
    expect(plot.locator('svg')).not_to_contain_text(re.compile(r'\d{1,2}:\d{2}|\b(?:AM|PM|PT)\b'))


def check_update_charts(page, label):
    """Exercise each disclosure against the actual release served to this tab."""
    cards = page.locator('section.inflation-barometer')
    # Phones use the reading as a tap target. On desktop, center the visible controls together.
    misplaced = cards.evaluate_all("""cards => cards.filter(card => {
        const reading = card.querySelector('.barometer-reading').getBoundingClientRect();
        const summary = card.querySelector('.barometer-history > summary');
        const link = summary.getBoundingClientRect();
        if (innerWidth<=640) {
            const chevron=getComputedStyle(summary,"::after");
            return summary.textContent.trim()!=="History" || link.height<44 || link.width<44 ||
                chevron.content==="none" || link.left>reading.left+1 || link.right<reading.right-1 ||
                link.top>reading.top || link.bottom<reading.bottom ||
                !summary.contains(document.elementFromPoint(reading.x+reading.width/2,reading.y+reading.height/2));
        }
        const text = document.createRange();
        text.selectNodeContents(summary);
        const compare = card.querySelector('.market-inline')?.getBoundingClientRect();
        if (compare?.width && (compare.left < link.right - 0.5 ||
            Math.abs(compare.top - link.top) > 2 || Math.abs(compare.bottom - link.bottom) > 2)) return true;
        const right = compare?.width ? compare.right : link.right;
        return summary.textContent.trim() !== 'History' || text.getBoundingClientRect().width < 20 ||
            link.top < reading.bottom - 2 || link.top > reading.bottom + 12 ||
            Math.abs((link.left + right - reading.left - reading.right) / 2) > 2;
    }).map(card => card.id)""")
    assert not misplaced, (label, 'Missing history control at its reading', misplaced)
    measures = ['headline', 'core', 'cpi', 'core_cpi'] if label == 'Inflation' else [None]
    with page.expect_response(lambda response: urlsplit(response.url).path.endswith('/assets/dial-details.json'),
                              timeout=20_000) as response:
        cards.evaluate_all("""cards => cards.forEach(card => {
            card.querySelector('.barometer-history').open = true;
            card.querySelector('.dial-movement').open = true;
        })""")
    details = response.value.json()
    for measure in measures:
        if measure:
            page.select_option('#inflation-measure', measure)
            expect(page.locator('.barometer-grid')).not_to_have_attribute('aria-busy', 'true', timeout=15_000)
        horizons = ('now', '3', '12')
        expect(cards).to_have_count(len(horizons))
        for i, horizon in enumerate(horizons):
            card = cards.nth(i)
            key = measure + '/' + horizon if measure else card.get_attribute('id')
            row = details[key]
            assert row['updates'][-1][1] == round(row['value'], 6), key
            plot = card.locator('.dial-updates')
            expect(plot).to_be_visible()
            archived = row.get('dataComparison')
            replay = (archived or {}).get('points', [])
            count = len(row['updates']) + (len(replay) or int(bool(archived)))
            if count > 1:
                slider = plot.locator('svg[role=slider]')
                expect(slider).to_have_attribute('aria-valuemax', str(count-1), timeout=15_000)
                expect(slider).to_have_attribute('aria-valuenow', str(count-1))
                segments = 2 if (replay or (archived and archived.get('drivers'))) and len(row['updates']) > 1 else 1
                expect(slider.locator('polyline')).to_have_count(segments)
                if replay:
                    # Inspect the dated release estimates as well as the final public reading.
                    expect(slider.locator('polyline[stroke-dasharray]')).to_have_count(1)
                    slider.press('Home')
                    for index, (stamp, value) in enumerate(replay):
                        expect(slider).to_have_attribute('aria-valuenow', str(index))
                        date = update_label(row, index)
                        expect(plot.locator('.dial-stat span')).to_have_text(date + ' · estimate')
                        check_displayed_forecast(plot.locator('strong'), value)
                        slider.press('ArrowRight')
                    slider.press('End')
                    expect(slider).to_have_attribute('aria-valuenow', str(count-1))
                detail = card.locator('.dial-detail')
                if len(row['updates']) > 1:
                    expect(detail).to_contain_text('Change')
                    check_displayed_forecast(detail.locator('.dial-comparison .dial-stat strong').last,
                                             row['updates'][-1][1])
                elif archived.get('drivers'):
                    expect(detail).to_contain_text('Release replay' if replay else 'Recent releases')
                    for name, amount, *released in archived['drivers']:
                        date = (released and released[0]) or archived.get('date')
                        if not date:
                            # Undated residuals can round to zero at the dial's display precision.
                            if abs(amount) >= (.05 if row['unit'] == 'k' else .005):
                                expect(detail).to_contain_text(name)
                            continue
                        _, month, day = map(int, date.split('-'))
                        label_date = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split()[month-1] + f' {day}'
                        expect(detail).to_contain_text(f'{name} · {label_date}')
                else:
                    expect(detail).to_contain_text('GDPNow update')
                check_displayed_forecast(plot.locator('strong'), row['updates'][-1][1])
                assert slider.evaluate("(el) => [...el.querySelectorAll('polyline')].every(line => line.getTotalLength()>0)"), key
            else:
                expect(plot).to_contain_text('Tracking since', timeout=15_000)
                expect(card.locator('.dial-detail')).to_contain_text('No revisions yet')
            expect(card.locator('.barometer-history')).not_to_contain_text(re.compile('recalculated', re.I))
            check_latest_update_label(plot, row)
            expect(card.locator('.dial-detail')).not_to_contain_text(re.compile(r'\d{1,2}:\d{2}|\b(?:AM|PM|PT)\b'))
    cards.evaluate_all("""cards => cards.forEach(card => {
        card.querySelector('.barometer-history').open = false;
    })""")
    if label == 'Inflation':
        page.select_option('#inflation-measure', 'headline')
    if label == 'Real activity':
        check_gdp_data_comparison(page, details)
        check_forward_release_comparison(page, details)
    print(label, len(measures) * cards.count(), 'forecast histories verified.', flush=True)


def check_forecast_periods(page, root):
    """Only compare published readings for the displayed window, including across New Year."""
    details=json.loads((root / 'assets/dial-details.json').read_bytes())
    months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
    for horizon, name in ((3, 'quarter'), (12, 'year')):
        history = json.loads((root / f'barometer-{name}.json').read_bytes())['history']
        card = page.locator(f'#inflation-{horizon}-barometer')
        dial = card.locator('.barometer-dial')
        comparison = card.locator('.dial-comparison')
        expect(comparison).to_be_hidden()
        dial.press('Enter')
        expect(comparison).to_be_visible()
        year, month = map(int, history[-1]['target_end'].split('-'))
        start_year, start_month = divmod(year * 12 + month - horizon, 12)
        start = months[start_month] + ('–' if start_year == year else f' {start_year} – ')
        window=f'{start}{months[month-1]} {year}'
        row=details[f'headline/{horizon}']
        if len(row['updates'])==1:
            expect(comparison).to_have_text(f'No revisions yet for {window}.')
            expect(card.locator('.dial-detail .dial-stat')).to_have_count(0)
        else:
            expect(comparison.locator('strong').first).to_have_text(window)
            expect(comparison.locator('.dial-stat')).to_have_count(3)
            expect(card.locator('.dial-detail')).to_contain_text('Change')
        expect(card.locator('.dial-movement')).not_to_contain_text(re.compile(r'targets|refit|WTI|Brent', re.I))
        dial.press('Space')
        expect(comparison).to_be_hidden()
        card.locator('.barometer-history > summary').click()
        updates = card.locator('.dial-updates')
        expect(updates).to_be_visible()
        expect(updates).to_contain_text(re.compile(r'(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}'))
        check_latest_update_label(updates, row)
        expect(card.locator('.barometer-history-chart')).to_be_hidden()
        card.get_by_role('button', name='Longer history').click()
        expect(card.locator('.barometer-history-chart')).to_be_visible()
        card.get_by_role('button', name='Forecast updates').click()
        expect(updates).to_be_visible()
        card.locator('.barometer-history > summary').click()


def check_heatmap_definition_focus(page):
    names = page.locator('#heatmap-body .measure-name')
    trigger, previous = names.nth(9), names.nth(8)
    detail = page.locator('#heatmap-body .definition-row')
    trigger.evaluate("el=>el.scrollIntoView({block:'end',behavior:'instant'})")
    trigger.press('Enter')
    expect(detail).to_be_in_viewport(ratio=1)
    expect(trigger).to_be_in_viewport(ratio=1)
    expect(trigger).to_be_focused()

    # Escape outside the definition must leave the newly focused measure alone.
    page.keyboard.press('Shift+Tab')
    expect(previous).to_be_focused()
    page.keyboard.press('Escape')
    expect(detail).to_have_count(0)
    expect(previous).to_be_focused()

    # When focus is inside the removed row, return it to the opener.
    previous.press('Enter')
    detail.locator('summary').press('Escape')
    expect(detail).to_have_count(0)
    expect(previous).to_be_focused()
    expect(previous).to_have_attribute('aria-expanded', 'false')


def check_heatmap_options(page, label):
    rows = page.locator('.heatmap-row')
    original = rows.count()
    assert page.evaluate("""() => {
        const history=[...document.querySelectorAll('#heatmap-head .heatmap-history-column')];
        if (!history.every((th,i)=>th.title && th.getAttribute('aria-label')===th.title &&
            th.textContent===(i===0 || i===history.length-1 || th.title.startsWith('Jan ')
                ? th.title : th.title.split(' ')[0]))) return false;
        const stamp=document.querySelector('.heatmap-current-month')?.textContent;
        if (!stamp || document.querySelector('#heatmap-head th:nth-child(3)').textContent!=='2016–19 avg.') return false;
        let shared=0;
        for (const row of document.querySelectorAll('.heatmap-row')) {
            const cell=row.querySelector('.heatmap-cell'), date=cell.querySelector('.heatmap-asof');
            const key=row.querySelector('[aria-controls^="definition-heatmap-"]').getAttribute('aria-controls').slice('definition-heatmap-'.length);
            const series=data.series.find(s=>s.id===key);
            if (!date && !cell.title.includes('no observation')) {
                if (!cell.getAttribute('aria-label').includes(stamp) ||
                    (series?.observation_schedule && series.observation_schedule!=="monthly") ||
                    (series?.frequency && series.frequency!=="Monthly")) return false;
                shared++;
            } else if (date && !cell.getAttribute('aria-label').includes(date.textContent)) return false;
        }
        return shared>1;
    }"""), (label, "Only matching monthly observations may share the Current column date")
    expect(page.locator('#heatmap-sort')).to_be_hidden()
    expect(page.locator('#heat-filters summary')).to_be_visible()
    expect(page.locator('#heatmap-body .measure-name').first).to_have_css('text-decoration-line', 'none')
    check_heatmap_definition_focus(page)
    partial=page.locator('.heatmap-cell[title*="Based on 63 of 64 categories"]:visible').first
    if partial.count():
        partial.click()
        expect(page.locator('#heatmap-body .mobile-reading')).to_contain_text("Based on 63 of 64 categories")
        page.keyboard.press('Escape')
    if page.viewport_size['width']>=1024:
        cell=rows.nth(min(35,original-1)).locator('.heatmap-cell').first
        cell.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
        cell.click()
        reading=page.locator('#heatmap-body .mobile-reading div')
        expect(reading).to_be_in_viewport(ratio=1)
        expect(cell).to_be_in_viewport(ratio=1)
        expect(reading).to_contain_text(cell.evaluate("el=>el.reading()[0]"))
        cell.press('ArrowUp')
        expect(page.locator('.heatmap-picked')).to_be_focused()
        expect(reading).to_have_count(1)
        page.keyboard.press('Escape')
        expect(reading).to_have_count(0)
    page.locator('#heat-filters summary').click()
    expect(page.locator('#heatmap-sort')).to_be_visible()
    assert page.locator(".heatmap-cell").evaluate_all(r"""cells => cells.length > 0 &&
        cells.every(cell => {
            const text=cell.firstChild.nodeValue;
            if (!cell.title || cell.title.length>140 || /[+-]0\.0 (SD|standard deviations)/.test(cell.title+" "+cell.dataset.description) ||
                cell.getAttribute("aria-label")!==cell.dataset.description) return false;
            if (text==="—") return true;
            const key=cell.closest("tr").querySelector('[aria-controls^="definition-heatmap-"]')
                .getAttribute("aria-controls").slice("definition-heatmap-".length);
            const row=data.series.find(s=>s.id===key);
            if (row?.measure_type==="momentum") return /^-?\d+\.\d{3}$/.test(text) && text!=="-0.000";
            const count=row?.measure_type==="labor_level" && ["thousands","persons"].includes(row.unit);
            return count ? /^-?\d+(?:\.[1-9])?$/.test(text) && text!=="-0" :
                /^-?\d+\.\d$/.test(text) && text!=="-0.0";
        })"""), (label, "heat map precision")
    def current(series):
        return page.locator(f'tr:has([aria-controls="definition-heatmap-{series}"]) .heatmap-cell').first

    def check_ismi():
        for key in ('ismi', 'ismi_core_pce', 'ismi_cpi', 'ismi_core_cpi'):
            assert current(key).evaluate("""(cell, key) => {
                const row=data.series.find(s=>s.id===key);
                const preview=row.heatmap_preview;
                const value=preview.points.find(([i])=>i===preview.latestIndex)?.[1];
                return row.measure_type==="momentum" && row.unit==="share" && Number.isFinite(value) &&
                    cell.firstChild.nodeValue===(Math.abs(value)<0.0005 ? "0.000" : value.toFixed(3));
            }""", key), (key, 'ISMI share changed with the heat map rate')

    def check_breadth(monthly):
        assert page.evaluate("""monthly => {
            const breadth=data.series.filter(s=>s.measure_type==="breadth");
            return breadth.length===12 && breadth.every(s=>{
                const preview=monthly ? s.heatmap_monthly : s.heatmap_preview;
                const label=document.querySelector('[aria-controls="definition-heatmap-'+s.id+'"]');
                const cells=label.closest('tr').querySelectorAll('.heatmap-cell');
                const latest=preview.points.find(([i])=>i===preview.latestIndex)?.[1];
                return label.textContent.includes('m/m ann.')===monthly &&
                    cells[0].firstChild.nodeValue===format(latest) &&
                    cells[1].textContent===format(preview.mean) &&
                    cells[0].title.includes(monthly ? 'annualized one-month' : '12-month');
            });
        }""",monthly), ('breadth switch', monthly)

    if label == 'Inflation':
        expect(page.locator('#heatmap-rate')).to_be_visible()
        check_breadth(False)
        check_ismi()
        for key in ('commodity_wti', 'commodity_brent'):
            expect(current(key)).to_have_attribute('title', re.compile('Daily spot price .*USD per barrel'))
            expect(current(key).locator('.heatmap-asof')).to_have_text(re.compile(r'[A-Z][a-z]{2} [0-9]{1,2}, [0-9]{4}'))
            history=current(key).locator('xpath=ancestor::tr').locator('.heatmap-history-column button')
            expect(history.last).to_have_attribute('title', re.compile('Monthly average .*USD per barrel'))
    choice = page.locator('#heatmap-importance')
    expect(choice).to_be_hidden()
    page.select_option('#heatmap-sort', 'importance')
    expect(choice).to_be_visible()
    expect(choice).to_have_value('average')
    for value in ('average', '0', '1', '2'):
        choice.select_option(value)
        expect(rows).to_have_count(original)
        expect(page.locator('#heatmap-rate-note')).to_contain_text('Most influential model inputs first')
        assert page.evaluate("""value => {
            const embedded = document.querySelector('#inflation-nowcast-measures');
            const selection = document.querySelector('#inflation-measure')?.value;
            const measure = embedded && JSON.parse(embedded.textContent)[selection];
            const models = embedded ? [measure.importance, measure.forecast_importance['3'], measure.forecast_importance['12']] :
                [...document.querySelectorAll('.inflation-barometer')].map(el=>el.indicatorWeights);
            const rowIds = [...document.querySelectorAll('.heatmap-row [aria-controls^="definition-heatmap-"]')]
                .map(button=>button.getAttribute('aria-controls').replace('definition-heatmap-', ''));
            const scores = (value==='average' ? models : [models[Number(value)]]).map(model=>rowIds.map(id=>{
                const row = data.series.find(s=>s.id===id);
                const counterpart = row?.price_basis && (id.startsWith('real_')
                    ? id.replace(/^real_/, 'nominal_') : id.replace(/^nominal_/, 'real_'));
                return model[id] ?? (counterpart ? model[counterpart] : undefined) ?? 0;
            }));
            const sums = scores.map(weights=>weights.reduce((total,weight)=>total+weight,0));
            const values = rowIds.map((_,i)=>scores.reduce((sum,weights,j)=>
                sum+(sums[j] ? weights[i]/sums[j] : 0),0));
            return values[0]>0 && values.every((v,i)=>!i || v<=values[i-1]+1e-12);
        }""",value), (label,value)
    if label == 'Labor market':
        # Keep the zero-match case stable as the live unemployment model changes.
        dial = page.locator('#unemployment-barometer')
        weights = dial.evaluate('el => el.indicatorWeights')
        try:
            dial.evaluate('el => { el.indicatorWeights = {unrate: 1}; }')
            choice.select_option('1')
            page.select_option('#labor-heatmap-family', 'Wages')
            expect(page.locator('#heat-selections')).to_contain_text('Unemployment rate · Wages · No weighted measures in this group')
            expect(page.locator('#heatmap-rate-note')).to_contain_text('None of the displayed measures has a positive model weight')
            expect(rows.first.locator('th')).to_have_attribute('title', 'No model weight')
            page.select_option('#labor-heatmap-family', 'Overview')
            expect(page.locator('#heatmap-rate-note')).to_contain_text('Most influential model inputs first')
            expect(rows.first.locator('th')).to_have_attribute('title', 'Model importance 100%')
        finally:
            dial.evaluate('(el, weights) => { el.indicatorWeights = weights; }', weights)
    page.select_option('#heatmap-sort', 'release')
    expect(choice).to_be_hidden()
    page.select_option('#heatmap-sort', 'importance')
    expect(choice).to_have_value('average')
    page.select_option('#heatmap-sort', 'release')
    dates = page.locator('.heatmap-group span').evaluate_all(
        'headings => headings.map(n=>Date.parse(n.textContent) || 0)')
    assert dates and dates[0] and dates == sorted(dates, reverse=True), (label, dates)
    if label == 'Inflation':
        for key in ('commodity_wti', 'commodity_brent'):
            assert current(key).evaluate("""(cell,id) => {
                const s=data.series.find(row=>row.id===id);
                let row=cell.closest('tr');
                while (row && !row.classList.contains('heatmap-group')) row=row.previousElementSibling;
                return row?.textContent===observationLabel({source_as_of:s.source_release_date}) &&
                    cell.firstChild.nodeValue===format(s.heatmap_preview.currentValue);
            }""",key)
    page.select_option('#heatmap-rate', 'monthly')
    if label == 'Inflation':
        check_breadth(True)
        check_ismi()
    example = {'Inflation':'headline', 'Real activity':'real_pce', 'Labor market':'ces0500000003'}[label]
    expect(current(example)).to_have_attribute('title', re.compile('Month-over-month change'))
    assert current(example).evaluate("""cell=>{
        const cells=cell.closest('tr').querySelectorAll('.heatmap-cell');
        return [...cells].every(c=>{
            const n=c.firstChild.nodeValue;
            return n==='—' || (/^-?[0-9]+[.][0-9]{2}$/.test(n) && n!=='-0.00' && c.title.includes(n));
        });
    }"""), (example, 'monthly precision in latest, average, history and tooltip')
    if label == 'Inflation':
        for key in ('commodity_wti', 'commodity_brent'):
            expect(current(key)).to_have_attribute('title', re.compile(r'Month-over-month change in average price through'))
            assert current(key).evaluate("""(cell,id) => {
                const value=data.series.find(row=>row.id===id).heatmap_monthly.currentValue;
                return cell.firstChild.nodeValue===(Number.isFinite(value) ? format(value,'monthly') : '—');
            }""",key)
    expect(rows).to_have_count(original)
    page.select_option('#heatmap-sort', 'category')
    page.select_option('#heatmap-rate', 'year')
    if label == 'Inflation':
        check_breadth(False)
    check_heatmap_history(page, label)


def check_heatmap_history(page, label):
    def choose(side, date):
        page.locator('#heat-' + side).click()
        page.select_option('#range-year', date[:4])
        page.locator(f'#range-months [data-month="{date}"]').click()

    # Delay the first history response while both endpoints are edited.
    hold_history = """() => {
        const original=window.fetch;
        const ready=new Promise(resolve=>window.releaseHistory=()=>{
            window.fetch=original;
            resolve();
        });
        window.historyRequests=0;
        window.fetch=async (...args)=>{
            if (!String(args[0]).includes('heatmap-history.json')) return original(...args);
            window.historyRequests++;
            const response=await original(...args);
            await ready;
            return response;
        };
    }"""
    page.evaluate(hold_history)
    try:
        with page.expect_request('**/*heatmap-history.json*'):
            choose('start', '2018-01')
        expect(page.locator('#heat-start')).to_contain_text('Jan 2018')
        choose('end', '2018-12')
        expect(page.locator('#heat-end')).to_contain_text('Dec 2018')
        assert page.evaluate('window.historyRequests') == 1, (label, 'expected one shared history download')
        pending = page.evaluate("history.state.heatmap")
        assert pending["range"] == {"start": "2018-01", "end": "2018-12"}
        assert pending["page"] == 0 and pending["view"] == "history"
        mobile = page.evaluate("matchMedia('(max-width:640px)').matches")
        if mobile:
            page.locator('#heat-filters .filter-done').click()
            page.locator('[data-heatmap-view="history"]').click()
            page.locator('[data-heatmap-view="current"]').click()
            assert page.evaluate("history.state.heatmap.view") == "current"
    finally:
        page.evaluate('window.releaseHistory()')
    expect(page.locator('#heat-pages span')).to_have_text('Jan 2018 – Dec 2018', timeout=20000)
    if mobile:
        expect(page.locator('[data-heatmap-view="current"]')).to_have_attribute("aria-pressed", "true")
        expect(page.locator('#heatmap-head .heatmap-history-column:visible')).to_have_count(0)
        page.locator('[data-heatmap-view="history"]').click()
        page.locator('#heat-filters summary').click()
    if label == 'Inflation':
        for rate in ('year', 'monthly'):
            page.select_option('#heatmap-rate', rate)
            for key in ('commodity_wti', 'commodity_brent'):
                assert page.evaluate("""([id,rate])=>{
                    const row=document.querySelector('[aria-controls="definition-heatmap-'+id+'"]').closest('tr');
                    const cells=row.querySelectorAll('.heatmap-history-column button');
                    const series=data.heatmap_oil.find(s=>s.id===id);
                    const monthly=rate==='monthly', preview=monthly ? series.heatmap_monthly : series.heatmap_preview;
                    const prices=heatHistory[id]?.heatmap, first=data.dates.indexOf('2018-01');
                    return prices && cells.length===12 &&
                        row.querySelector('.heatmap-cell').firstChild.nodeValue===format(preview.currentValue,rate) &&
                        [...cells].every((cell,i)=>{
                            const price=prices[first+i], previous=prices[first+i-1];
                            const value=monthly ? 100*(price-previous)/previous : price;
                            return Number.isFinite(price) && Number.isFinite(value) && cell.textContent===format(value,rate);
                        });
                }""", [key, rate]), (key, rate, '2018 monthly averages, changes and current quote')
        page.select_option('#heatmap-rate', 'year')

    # A 13-month range ends on a one-month page. Its values must clear the pinned names.
    choose('end', '2019-01')
    expect(page.locator('#heatmap-head .heatmap-history-column')).to_have_text('Jan 2019')
    if page.evaluate("matchMedia('(max-width:640px)').matches"):
        assert page.locator('.heatmap-scroll').evaluate("""s=>{
            const left=s.querySelector('thead th').getBoundingClientRect().right;
            const right=s.getBoundingClientRect().right;
            return [s.querySelector('thead th:last-child'),s.querySelector('.heatmap-row td:last-child button')]
                .every(el=>{const r=el.getBoundingClientRect();return r.width>0 && r.left>=left-1 && r.right<=right+1;});
        }"""), (label, 'single month hidden behind sticky names')
        page.locator('#heat-filters .filter-done').click()
        expect(page.locator('#heat-pages')).to_be_visible()
        page.locator('[data-heatmap-view="current"]').click()
        expect(page.locator('#heat-pages')).to_be_hidden()
        page.locator('[data-heatmap-view="history"]').click()
        expect(page.locator('#heat-pages')).to_be_visible()
        expect(page.locator('#heatmap-head .heatmap-history-column')).to_have_text('Jan 2019')
        page.locator('[data-heatmap-view="current"]').click()
        page.locator('#heat-filters summary').click()
    # Browser restoration of form values must not leave a different table underneath.
    page.select_option('#heatmap-rate', 'monthly')
    page.select_option('#heatmap-sort', 'distance')
    selection = page.locator('#heat-selections').text_content()
    page.locator('#heat-filters .filter-done').click()
    page.evaluate("sessionStorage.delayHeatmapOnce = '1'")
    page.add_init_script("""if (location.protocol.startsWith('http') && sessionStorage.delayHeatmapOnce) {
        sessionStorage.removeItem('delayHeatmapOnce');
        (""" + hold_history + """)();
    }""")
    page.goto('about:blank')
    page.go_back(wait_until='load')
    page.locator('#heatmap-table').scroll_into_view_if_needed()
    expect(page.locator('#heatmap-rate')).to_have_value('monthly')
    expect(page.locator('#heatmap-sort')).to_have_value('distance')
    expect(page.locator('#heat-selections')).to_have_text(selection)
    if page.evaluate("!!window.historyRequests"):
        # Editing a filter before restoration finishes must keep the selected page.
        if not page.locator('#heat-filters[open]').count():
            page.locator('#heat-filters summary').click()
        page.select_option('#heatmap-sort', 'category')
        assert page.evaluate("history.state.heatmap.page === 1 && history.state.heatmap.range?.start === '2018-01'")
        page.evaluate("window.releaseHistory()")
    else:
        # Back/forward cache may restore the whole page without a request.
        page.evaluate("window.releaseHistory?.()")
    expect(page.locator('#heatmap-head .heatmap-history-column')).to_have_text('Jan 2019', timeout=20000)
    expect(page.locator('#heat-prev')).to_be_enabled()
    expect(page.locator('#heat-next')).to_be_disabled()
    if not page.locator('#heat-filters[open]').count():
        page.locator('#heat-filters summary').click()
    page.select_option('#heatmap-sort', 'category')
    page.select_option('#heatmap-rate', 'year')
    page.locator('#heat-reset').click()
    page.locator('#heat-filters .filter-done').click()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site',type=Path)
    parser.add_argument('--release')
    parser.add_argument('--channel',default='chrome')
    parser.add_argument('--viewport',choices=['desktop','mobile','both'],default='both')
    parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    if args.release:wait_for_release(args.release)
    results=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel=args.channel)
        for view,width in [('desktop',1280),('mobile',390)]:
            if args.viewport not in ['both',view]:continue
            context=browser.new_context(viewport={'width':width,'height':900})
            context.add_init_script(TRACE)
            protect_visits(context)
            if args.site:
                root=args.site.resolve()
                def serve(route):
                    relative=unquote(urlsplit(route.request.url).path).removeprefix('/data-dashboard/') or 'index.html'
                    file=(root/relative).resolve()
                    if file.is_relative_to(root) and file.is_file():
                        route.fulfill(path=file,content_type=mimetypes.guess_type(file.name)[0] or 'application/octet-stream')
                    else:route.fulfill(status=404)
                context.route(SITE+'**',serve)
            static_context=browser.new_context(java_script_enabled=False,viewport={'width':width,'height':900})
            protect_visits(static_context)
            if args.site:static_context.route(SITE+'**',serve)
            static_page=static_context.new_page()
            static_readings={}
            previews={}
            title_positions={}
            for label,file in [('Inflation','index.html'),('Real activity','spending.html'),('Labor market','labor.html')]:
                static_page.goto(SITE+file,wait_until='load')
                static_page.evaluate('document.fonts.ready')
                previews[label]=first_rows(static_page)
                copy_positions = 'nodes => nodes.map(n=>n.getBoundingClientRect().top)'
                title_positions[label]=static_page.locator('.barometer-copy').evaluate_all(copy_positions)
                columns = 3 if width <= 640 else 15
                assert len(previews[label]) == 12 and all(len(row) == columns for row in previews[label]), (
                    label, view, 'missing first-screen heat map or incorrect responsive columns')
                static_readings[label]=static_page.locator('.barometer-reading').all_inner_texts()
                for i,reading in enumerate(static_readings[label]):
                    if label=='Inflation' and i==0:
                        assert re.fullmatch(r'-?\d+\.\d{2}%',reading), (label, reading)
                    elif reading.endswith(("%", " V/U")):
                        assert re.fullmatch(r"[−+-]?\d+\.\d(?:%| V/U)", reading), (label, reading)
                assert static_page.locator('.barometer-instrument:visible').count()==3, label+' must show all dials without JavaScript'
            static_context.close()
            page=context.new_page()
            page.goto(SITE+'index.html'+('?release='+args.release if args.release else ''),wait_until='domcontentloaded')
            baseline = None
            for label in ['Inflation','Real activity','Labor market','Inflation','Labor market','Real activity']:
                if label!='Inflation' or results and results[-1]['viewport']==view:
                    with page.expect_navigation(wait_until='domcontentloaded'):
                        page.get_by_role('link',name=label,exact=True).click()
                initial=page.evaluate(SNAPSHOT)
                page.wait_for_function("document.querySelector('#heatmap-body .heatmap-row:not([inert])') && [...document.querySelectorAll('.barometer-instrument')].every(n=>!n.hidden)",timeout=30000)
                page.evaluate('document.fonts.ready')
                page.wait_for_timeout(200)
                final=page.evaluate(SNAPSHOT)
                # CLS alone misses jumps between two individually stable documents.
                assert not final['pageFade'], (label, view, 'whole-page transition')
                if baseline is None:
                    baseline = final
                assert len(final['navigation']) == 8
                for a, b in zip(baseline['navigation'], final['navigation'], strict=True):
                    assert all(abs(x-y)<0.5 for x,y in zip(a,b)), (label, view, 'navigation', a, b)
                if label == 'Inflation':
                    heading = page.locator('.outlook-heading')
                    expect(heading.get_by_role('heading', name='Inflation outlook')).to_be_visible()
                    expect(heading.get_by_label('Forecast measure', exact=True)).to_be_visible()
                for a, b in zip(baseline['controls'], final['controls'], strict=True):
                    assert abs(a[0]-b[0])<.5 and abs(a[1]-b[1])<.5, (label, view, 'controls', a, b)
                for i in range(2):
                    a, b = baseline['bounds'][i]['top'], final['bounds'][i]['top']
                    assert abs(a-b)<0.5, (label, view, 'panel moved', i, a, b)
                titles=page.locator('.barometer-copy').evaluate_all(copy_positions)
                assert all(abs(a-b)<1 for a,b in zip(title_positions[label],titles,strict=True)), (
                    label, view, 'barometer title moved during loading', title_positions[label], titles)
                assert final['emptyHeatmapFrames'] == 0, (label, view, 'heat map went blank')
                assert first_rows(page) == previews[label], (label, view, 'first-screen rows changed during loading')
                # The compact layout used to cut off the date below the current value.
                final['datesFit']=page.locator('.heatmap-asof').evaluate_all("""dates =>
                    dates.length > 0 && dates.every(date => {
                        const button = date.parentElement;
                        const bounds = button.getBoundingClientRect();
                        const label = date.getBoundingClientRect();
                        return label.top >= bounds.top && label.bottom <= bounds.bottom &&
                               button.scrollHeight <= button.clientHeight;
                    })""")
                good=final['readings']==[s.strip() for s in static_readings[label]] and all(initial['dials']) and initial['readings']==final['readings'] and initial['period']==final['period'] and final['cls']<.01
                good=good and final['datesFit'] and all(abs(a['top']-b['top'])<1 for a,b in zip(initial['bounds'],final['bounds']))
                row={'viewport':view,'dashboard':label,'pass':good,'staticReadings':static_readings[label],'initial':initial,'final':final}
                first_visit = not any(r['viewport']==view and r['dashboard']==label for r in results)
                if first_visit:
                    check_update_charts(page,label)
                if args.site and first_visit:
                    if label=='Inflation':
                        check_forecast_periods(page,args.site)
                    check_heatmap_options(page,label)
                results.append(row)
                print(view,label,'passed' if good else 'FAILED','CLS',round(final['cls'],5),flush=True)
            context.close()
        if args.site:
            check_release_desktop(browser, args.site.resolve())
            check_release_touch(browser, args.site.resolve())
            check_needle_motion(browser, args.site.resolve())
            for width in (1280, 390):
                check_delayed_paint(browser, args.site.resolve(), width)
                check_first_chart(browser, args.site.resolve(), width)
            check_measure_motion(browser, args.site.resolve())
        browser.close()
    if args.output:args.output.write_text(json.dumps(results,indent=2),encoding='utf-8')
    return any(not row['pass'] for row in results)

if __name__=='__main__':raise SystemExit(main())
