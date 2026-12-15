(() => {
  const nav = document.querySelector(".dashboard-navigation");
  const links = nav?.querySelector(".dashboard-related");
  if (!links || nav.querySelector("#about-toggle")) return;

  const toggle = document.createElement("button");
  toggle.id = "about-toggle";
  toggle.type = "button";
  toggle.textContent = "About";
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-controls", "econ-about");
  links.append(toggle);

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
})();
