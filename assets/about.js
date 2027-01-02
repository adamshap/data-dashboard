(() => {
  const nav = document.querySelector(".dashboard-navigation");
  const toggle = nav?.querySelector("#about-toggle");
  if (!toggle || nav.querySelector("#econ-about")) return;

  const panel = document.createElement("section");
  panel.id = "econ-about";
  panel.hidden = true;
  panel.setAttribute("aria-labelledby", "about-title");
  panel.innerHTML = `
    <h2 id="about-title"><span aria-hidden="true"></span>About EconHeatmap</h2>
    <button type="button" aria-label="Close About">
      <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 3L13 13M13 3L3 13"/></svg>
    </button>
    <p>I built EconHeatmap to make U.S. economic data easier to access, visualize and understand.</p>
    <p>The site brings together indicators of inflation, economic activity and labor markets, along with forecasts and a tool for creating custom charts.</p>
    <p>Everything on the site is freely available to the public.</p>
    <p><a href="https://adam-hale-shapiro.com/">Adam Hale Shapiro</a></p>
    <details>
      <summary>Data, forecasts and privacy</summary>
      <p>The dashboards use publicly available data. Forecasts come from econometric models developed with AI assistance and can be wrong.</p>
      <p>Chart Genie uses rules to interpret searches. Requests and their outcomes may be saved privately to improve results. Please leave out personal information.</p>
    </details>
    <p class="about-note">EconHeatmap is independent and is not affiliated with the Federal Reserve Bank of San Francisco or the Federal Reserve System.</p>`;
  nav.append(panel);

  function setOpen(open, restoreFocus = false) {
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (!open) panel.querySelector("details").open = false;
    if (restoreFocus) toggle.focus({preventScroll: true});
  }
  toggle.addEventListener("click", () => setOpen(panel.hidden));
  panel.querySelector("button").addEventListener("click", () => setOpen(false, true));
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !panel.hidden) {
      event.stopPropagation();
      setOpen(false, true);
    }
  }, true);
  document.addEventListener("click", event => {
    if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) setOpen(false);
  });
  window.addEventListener("pageshow", event => { if (event.persisted) setOpen(false); });

  // Leave navigation native. Carry only the on-screen positions of dated tiles
  // to the next page. Chart.js supplies the actual destination coordinates.
  const tabs = nav.querySelector(".dashboard-tabs");
  const motion = matchMedia("(prefers-reduced-motion: no-preference)");
  const key = "econheatmap.dashboardTab";
  function visibleTiles(row) {
    const tiles = new Map();
    const edge = row.querySelector("th").getBoundingClientRect().right;
    for (const cell of row.querySelectorAll(".heatmap-cell")) {
      if (!cell.chartMonth) continue;
      const rect = cell.getBoundingClientRect();
      const x = rect.left + rect.width/2, y = rect.top + rect.height/2;
      if (x <= edge || x >= innerWidth || y <= 0 || y >= innerHeight) continue;
      tiles.set(cell.chartMonth, {month: cell.chartMonth, x, y, color: cell.style.backgroundColor});
    }
    return Array.from(tiles.values()).slice(-12);
  }
  function connectTiles(chart, tiles, target) {
    if (!motion.matches || document.hidden || !chart.canvas || !chart.canvas.isConnected ||
        !chart.canvas.animate || chart.data.datasets.length !== 1) return;
    const dataset = chart.data.datasets[0], params = new URL(target).searchParams;
    if (dataset.seriesId !== params.get("series") || dataset.economicRate !== params.get("rate")) return;
    const rect = chart.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height || !chart.width || !chart.height) return;
    const points = chart.getDatasetMeta(0).data;
    for (const tile of tiles) {
      const index = chart.data.labels.indexOf(tile.month);
      const point = points[index];
      if (!point || point.skip || !Number.isFinite(dataset.data[index])) continue;
      const x = rect.left + point.x * rect.width / chart.width;
      const y = rect.top + point.y * rect.height / chart.height;
      if (!(x > 0 && x < innerWidth && y > 0 && y < innerHeight)) continue;
      const dot = document.createElement("span");
      dot.className = "heat-chart-point";
      dot.setAttribute("aria-hidden", "true");
      dot.style.left = (x - 4) + "px";
      dot.style.top = (y - 4) + "px";
      document.body.append(dot);
      const flight = dot.animate([
        {transform: "translate("+(tile.x-x)+"px,"+(tile.y-y)+"px) scale(1.75)", opacity:.68, backgroundColor:tile.color, borderRadius:"22%"},
        {transform: "translate(0,0) scale(.86)", opacity:.9, backgroundColor:dataset.borderColor, offset:.86},
        {transform: "scale(.65)", opacity:0}
      ], {duration:255, easing:"cubic-bezier(.26,.48,.22,1)"});
      flight.onfinish = flight.oncancel = () => dot.remove();
    }
  }
  document.addEventListener("click", event => {
    const link = event.target.closest(".dashboard-tabs a, .heat-chart-link, .definition-meta a");
    if (!link || link.target || link.origin !== location.origin) return;
    const from = tabs.querySelector("[aria-current=page]");
    if (!from || link === from || !motion.matches || event.defaultPrevented ||
        event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    try {
      const row = link.closest(".heatmap-row") || link.closest(".definition-row")?.previousElementSibling;
      const tiles = row && visibleTiles(row);
      sessionStorage.setItem(key, JSON.stringify({from: from.href, to: link.href, time: Date.now(), tiles}));
    } catch { /* Storage is optional. */ }
  });
  try {
    const previous = sessionStorage.getItem(key);
    if (!previous) return;
    sessionStorage.removeItem(key);
    const {from, to, time, tiles} = JSON.parse(previous);
    const source = [...tabs.querySelectorAll("a")].find(a => a.href === from);
    const target = tabs.querySelector("[aria-current=page]");
    if (!source || !target || source === target || location.href !== to || !motion.matches ||
        document.hidden || Date.now() - time > 10000) return;
    if (Array.isArray(tiles) && tiles.length && target.pathname === location.pathname) {
      window.animateHeatmapChart = chart => {
        delete window.animateHeatmapChart;
        requestAnimationFrame(() => {
          if (Date.now()-time < 10000) connectTiles(chart, tiles, to);
        });
      };
    }
    const start = source.getBoundingClientRect(), end = target.getBoundingClientRect();
    tabs.style.setProperty("--tab-shift", (start.left - end.left) + "px");
    tabs.style.setProperty("--tab-start-width", start.width + "px");
    tabs.classList.add("switching");
    const finish = () => tabs.classList.remove("switching");
    tabs.addEventListener("animationend", finish, {once: true});
    setTimeout(finish, 400);
  } catch { /* Direct loads and storage restrictions use the static selection. */ }
})();
