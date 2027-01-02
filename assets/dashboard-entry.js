// Inlined in the head. The static dashboard can paint before deferred scripts
// arrive. Start the highlight there and keep the needles at their last visible
// angles until barometer.js takes over, even if the HTML arrives in chunks.
(() => {
  let visit, sweep;
  try {
    visit = JSON.parse(sessionStorage.getItem("econheatmap.dashboardTab"));
    sweep = JSON.parse(sessionStorage.getItem("dashboard:needle-switch"));
  } catch { return; }
  if (!visit || visit.to !== location.href || Date.now() - visit.time > 10000 ||
      document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const holding = new Map();
  let tabStarted = false;
  function prepare() {
    if (!tabStarted) {
      const tabs = document.querySelector(".dashboard-tabs");
      const target = tabs?.querySelector("[aria-current=page]");
      const source = tabs && [...tabs.querySelectorAll("a")].find(a => a.href === visit.from);
      if (target && source && source !== target) {
        tabStarted = true;
        const start = source.getBoundingClientRect(), end = target.getBoundingClientRect();
        tabs.style.setProperty("--tab-shift", (start.left - end.left) + "px");
        tabs.style.setProperty("--tab-start-width", start.width + "px");
        tabs.classList.add("switching");
        const finish = () => tabs.classList.remove("switching");
        tabs.addEventListener("animationend", finish, {once: true});
        setTimeout(finish, 400);
      }
    }
    if (sweep?.path === location.pathname && Array.isArray(sweep.points) && Date.now() - sweep.time < 10000) {
      document.querySelectorAll(".barometer-grid .barometer-needle").forEach((needle, i) => {
        const point = sweep.points[i];
        if (holding.has(needle) || !Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) return;
        holding.set(needle, [needle.getAttribute("x2"), needle.getAttribute("y2")]);
        needle.setAttribute("x2", point[0]);
        needle.setAttribute("y2", point[1]);
      });
    }
    if (document.readyState === "loading") requestAnimationFrame(prepare);
  }
  function release() {
    clearTimeout(expiry);
    document.removeEventListener("DOMContentLoaded", release);
    sweep = null;
    for (const [needle, [x, y]] of holding) {
      needle.setAttribute("x2", x);
      needle.setAttribute("y2", y);
    }
    holding.clear();
    delete window.releaseDashboardNeedles;
  }
  requestAnimationFrame(prepare);
  window.releaseDashboardNeedles = release;
  document.addEventListener("DOMContentLoaded", release, {once: true});
  const expiry = setTimeout(() => {
    // If the script stalls, show the actual readings and skip a late replay.
    release();
    window.releaseDashboardNeedles = () => false;
  }, 2000);
})();
