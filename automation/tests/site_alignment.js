// Record CSS pixels so data revisions and antialiasing do not invalidate the test.
async () => {
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const errors = [];
  const anchors = {};
  const rect = el => el.getBoundingClientRect();
  const visible = selector => [...document.querySelectorAll(selector)].filter(el =>
    el.checkVisibility({visibilityProperty: true}) && rect(el).width);
  const identify = el => el.id || el.className || el.innerText?.slice(0, 40) || el.tagName;
  const near = (a,b) => Math.abs(a-b) < 1;
  const root = document.documentElement;
  const nav = document.querySelector('.dashboard-navigation');
  const spill = root.scrollWidth - root.clientWidth;
  if (spill > 1) errors.push('page overflows by ' + spill + 'px');

  function group(selector, name) {
    const items = visible(selector);
    for (const [i,el] of items.entries()) {
      const r = rect(el);
      if (r.left < -1 || r.right > innerWidth+1) errors.push(name+' outside viewport: '+identify(el));
      for (const other of items.slice(i+1)) {
        const s = rect(other);
        if (Math.min(r.right,s.right)-Math.max(r.left,s.left)>1 &&
            Math.min(r.bottom,s.bottom)-Math.max(r.top,s.top)>1)
          errors.push(name+' overlap: '+identify(el)+' / '+identify(other));
      }
    }
    return items;
  }
  for (const el of visible('button, summary, h1, h2, h3, .dashboard-navigation a, .barometer-reading, .stat-value')) {
    if (el.closest('.sr-only, .heatmap-scroll, dialog, .series-panel') || !el.clientWidth) continue;
    if (el.scrollWidth > el.clientWidth+1) errors.push('clipped text: '+identify(el));
  }
  if (!nav) return {errors, anchors};
  const bounds = rect(nav);
  const desktopMenu = matchMedia('(min-width:851px) and (hover:hover) and (pointer:fine)').matches;
  const links = group('.dashboard-brand, .dashboard-tabs a, #dashboard-more, .dashboard-related a, #about-toggle','navigation');
  const more = visible('#dashboard-more');
  const openMenu = more[0]?.getAttribute('aria-expanded') === 'true';
  const secondary = visible('.dashboard-related a, #about-toggle');
  if (more.length !== Number(desktopMenu) || visible('.dashboard-tabs a').length !== 4 ||
      secondary.length !== (desktopMenu && !openMenu ? 0 : 3) ||
      links.length !== 5 + more.length + secondary.length) errors.push('missing navigation items');
  const tabs = visible('.dashboard-tabs a');
  if (tabs.some(tab => !near(rect(tab).top,rect(tabs[0]).top))) errors.push('wrapped dashboard tabs');
  if (desktopMenu && tabs.some(tab => getComputedStyle(tab).fontSize !== '20px'))
    errors.push('desktop navigation size');
  const active = nav.querySelector('.dashboard-tabs a[aria-current=page]');
  if (active && getComputedStyle(active).color !== 'rgb(0, 99, 193)') errors.push('missing blue selection');
  if (innerWidth <= 640 && secondary.length && tabs.some(tab => rect(tab).height < 44 || rect(tab).top < rect(secondary[0]).bottom))
    errors.push('compact tabs must keep a separate row and 44px touch targets');
  anchors.navigation = links.filter(el => !desktopMenu || !el.closest(".dashboard-related")).flatMap(el => {
    const r = rect(el);
    if (r.x < bounds.x-1 || r.right > bounds.right+1) errors.push('link outside header: '+identify(el));
    return [r.x,r.y,r.width,r.height];
  });
  // On phones compare the first row below navigation across dashboards.
  // Ask Genie has a second row for Time series and Help before the input.
  const panel = visible(innerWidth<=640 ? '.barometer-grid, .chart-commands form' : '.barometer-grid, .chart-commands')[0];
  if (panel) {
    const r = rect(panel);
    const heading = innerWidth<=640 && visible('.inflation-barometer-header, .chart-commands .command-heading')[0];
    anchors.primaryPanel = [r.x, heading ? rect(heading).top : r.y, r.width];
    if (panel.matches('form')) anchors.askForm = [r.x, r.y, r.width];
  }
  if (innerWidth<=640 && document.body.dataset.dashboard==='genie') {
    const tabs = group('#genie-ask, #menu-interactive > summary, #menu-calculators > summary', 'Genie tabs').map(rect);
    const [title,help] = group('#genie-ask-title, .command-guide > summary', 'Ask Genie heading').map(rect);
    if (tabs.length!==3 || tabs.some((tab,i)=>!near(tab.top,tabs[0].top) || (i && tab.left<tabs[i-1].right)))
      errors.push('Ask Genie, Interactive charts and Calculators must share one row in order');
    if (!panel || !title || !help || title.right>help.left+1 || !near(title.top+title.height/2,help.top+help.height/2) ||
        tabs.some(tab=>tab.bottom>Math.min(title.top,help.top)+1) || Math.max(title.bottom,help.bottom)>rect(panel).top+1)
      errors.push('Time series and Help must share a row between the tabs and the command field');
  }
  for (const el of visible('footer, .barometer-grid, .chart-commands, .heatmap-scroll, .header-layout, .stats-container, .chart-container, .chart-section, .canvas-wrap')) {
    const r = rect(el);
    if (!near(r.left,bounds.left) || !near(r.right,bounds.right))
      errors.push(identify(el)+' edges '+[r.left,r.right]+' vs header '+[bounds.left,bounds.right]);
  }
  for (const el of visible('#econ-about, .command-guide-panel, .controls-section, .chart-wrapper, .chart-actions, .heatmap-toolbar label')) {
    const r = rect(el);
    if (r.left < bounds.left-1 || r.right > bounds.right+1) errors.push('outside content: '+identify(el));
  }
  if (document.body.classList.contains('dashboard-companion')) {
    const title = rect(document.querySelector('.header-layout'));
    anchors.companionTitle = [title.x, title.y, title.width];
  }
  group('.presets button, .chart-display-options label, .series-label-toggle', 'chart controls');
  group('.heatmap-toolbar label, .heatmap-toolbar .note', 'heat map controls');
  if (document.body.hasAttribute('data-overview')) {
    const labor = document.body.dataset.dashboard==='labor';
    group('.barometer-dial', 'barometer dials');
    group('.release-head h2, .release-head select, .release-links a', 'release links');
    const chartTopic = labor ? 'labor' : document.querySelector('#inflation-barometer') ? 'inflation' : null;
    if (chartTopic && !visible('.release-links a[href="chart-genie.html?topic='+chartTopic+'"]').length)
      errors.push('missing interactive chart link for '+chartTopic);
    if (labor) {
      const employment = document.querySelector('#employment-barometer');
      const unemployment = document.querySelector('#unemployment-barometer');
      if (!unemployment || employment?.nextElementSibling !== unemployment) {
        errors.push('unemployment dial does not follow employment');
      } else {
        const a = rect(employment), b = rect(unemployment);
        if (innerWidth>=641 ? !near(a.top,b.top)||b.left<=a.left : !near(a.left,b.left)||b.top<=a.top)
          errors.push('unemployment dial is misaligned with employment');
      }
    }
    if (document.querySelector('#inflation-barometer')) {
      const menu = document.querySelector('.outlook-heading > #inflation-measure');
      const title = document.querySelector('#inflation-pressure-heading');
      const links = document.querySelector('.release-links');
      if (!menu || !title || !links || rect(menu).left <= rect(title).right ||
          rect(menu).bottom > rect(panel).top ||
          (innerWidth <= 640 ? rect(menu).height < 44 || rect(menu).bottom > rect(links).top
                             : rect(menu).right >= rect(links).left)) {
        errors.push('inflation measure menu missing, too small or overlapping');
      }
    }
    const open = document.querySelector('#heat-filters').open;
    const filters = open ? ['.heatmap-toolbar','#heatmap-sort','#heatmap-rate'] : [];
    for (const key of ['.barometer-grid','.barometer-dial','.barometer-reading','#heatmap-heading','#heat-filters summary',...filters,'.heatmap-key','.heatmap-scroll']) {
      const elements = visible(key);
      const count = ['.barometer-dial','.barometer-reading'].includes(key) ? 3 : 1;
      if (elements.length !== count) errors.push(key+' expected '+count+', found '+elements.length);
      anchors[key] = elements.flatMap(el => {
        const r = rect(el);
        if (key==='.barometer-reading') return [r.x+r.width/2,r.y];
        if (el.tagName==='SELECT' || key==='#heatmap-heading') return [r.x,r.y];
        return [r.x,r.y,r.width];
      });
    }
    const ctx = document.createElement('canvas').getContext('2d');
    for (const el of visible('select.dashboard-select')) {
      const css = getComputedStyle(el);
      ctx.font = css.fontWeight+' '+css.fontSize+' '+css.fontFamily;
      const text = el.selectedOptions[0]?.label || '';
      // Allow room for the native arrow in Chrome.
      const arrow = css.appearance==='none' ? 0 : 16;
      const space = el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - arrow;
      if (ctx.measureText(text).width > space+1) errors.push('clipped menu: '+text);
    }
  }
  return {errors, anchors};
}
