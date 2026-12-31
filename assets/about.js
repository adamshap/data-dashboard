(() => {
  const nav = document.querySelector(".dashboard-navigation");
  const toggle = nav?.querySelector("#about-toggle");
  if (!toggle || nav.querySelector("#econ-about")) return;

  const related = toggle.closest(".dashboard-related");
  const more = document.createElement("button");
  more.type = "button";
  more.id = "dashboard-more";
  more.setAttribute("aria-label", "More links");
  more.setAttribute("aria-expanded", "false");
  related.id = "dashboard-related";
  more.setAttribute("aria-controls", related.id);
  more.innerHTML = '<svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<circle cx="5" cy="12" r="1.75"/><circle cx="12" cy="12" r="1.75"/><circle cx="19" cy="12" r="1.75"/></svg>';
  related.before(more);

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

  function setMore(open) {
    more.setAttribute("aria-expanded", String(open));
  }
  function setOpen(open, restoreFocus = false) {
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (!open) panel.querySelector("details").open = false;
    if (open && more.offsetWidth) {
      setMore(false);
      panel.querySelector("button").focus({preventScroll: true});
    }
    if (restoreFocus) (more.offsetWidth ? more : toggle).focus({preventScroll: true});
  }
  more.addEventListener("click", () => {
    setOpen(false);
    setMore(more.getAttribute("aria-expanded") !== "true");
  });
  more.addEventListener("keydown", event => {
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    setOpen(false);
    setMore(true);
    related.querySelector("a").focus();
  });
  document.addEventListener("focusin", event => {
    if (event.target !== more && !related.contains(event.target)) setMore(false);
  });
  toggle.addEventListener("click", () => setOpen(panel.hidden));
  panel.querySelector("button").addEventListener("click", () => setOpen(false, true));
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if (!panel.hidden) {
      event.stopPropagation();
      setOpen(false, true);
    } else if (more.getAttribute("aria-expanded") === "true") {
      event.stopPropagation();
      setMore(false);
      more.focus({preventScroll: true});
    }
  }, true);
  document.addEventListener("click", event => {
    if (!more.contains(event.target) && !related.contains(event.target)) setMore(false);
    if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) setOpen(false);
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) { setMore(false); setOpen(false); }
  });
  window.addEventListener("resize", () => { if (!more.offsetWidth) setMore(false); });

  // Move only the highlight across same-tab dashboard visits. The links remain native.
  const tabs = nav.querySelector(".dashboard-tabs");
  const motion = matchMedia("(prefers-reduced-motion: no-preference)");
  const key = "econheatmap.dashboardTab";
  tabs.addEventListener("click", event => {
    const link = event.target.closest("a");
    const from = tabs.querySelector("[aria-current=page]");
    if (!from || !link || link === from || !motion.matches || event.defaultPrevented ||
        event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    try {
      sessionStorage.setItem(key, JSON.stringify({from: from.href, to: link.href, time: Date.now()}));
    } catch { /* Storage is optional. */ }
  });
  try {
    const previous = sessionStorage.getItem(key);
    if (!previous) return;
    sessionStorage.removeItem(key);
    const {from, to, time} = JSON.parse(previous);
    const source = [...tabs.querySelectorAll("a")].find(a => a.href === from);
    const target = tabs.querySelector("[aria-current=page]");
    if (!source || !target || source === target || location.href !== to || !motion.matches ||
        document.hidden || Date.now() - time > 10000) return;
    const start = source.getBoundingClientRect(), end = target.getBoundingClientRect();
    tabs.style.setProperty("--tab-shift", (start.left - end.left) + "px");
    tabs.style.setProperty("--tab-start-width", start.width + "px");
    tabs.classList.add("switching");
    const finish = () => tabs.classList.remove("switching");
    tabs.addEventListener("animationend", finish, {once: true});
    setTimeout(finish, 400);
  } catch { /* Direct loads and storage restrictions use the static selection. */ }
})();
