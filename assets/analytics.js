/* Same browser exclusion as the ISMI and supply/demand dashboards. */
(function () {
  "use strict";
  if (!["adamshap.github.io", "econheatmap.org", "www.econheatmap.org"].includes(location.hostname)) return;
  // A fresh automation context may have no saved opt-out, or storage may be blocked.
  if (globalThis.navigator?.webdriver) return;
  try {
    if (localStorage.getItem("skipgc") === "t") return;
  } catch (_) {
    // GoatCounter can operate without browser storage.
  }
  const spending = location.pathname?.endsWith("/spending.html");
  const labor = location.pathname?.endsWith("/labor.html");
  window.goatcounter = { path: labor ? "/labor" : spending ? "/spending" : "/", title: labor ? "Labor market" : spending ? "Real activity" : "Inflation dashboard" };
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://gc.zgo.at/count.js";
  script.dataset.goatcounter = "https://inflation-dashboard.goatcounter.com/count";
  document.head.append(script);
})();
