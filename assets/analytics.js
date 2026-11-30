/* Same browser exclusion as the ISMI and supply/demand dashboards. */
(function () {
  "use strict";
  if (location.hostname !== "adamshap.github.io") return;
  try {
    if (localStorage.getItem("skipgc") === "t") return;
  } catch (_) {
    // GoatCounter can operate without browser storage.
  }
  const spending = location.pathname?.endsWith("/spending.html");
  window.goatcounter = { path: spending ? "/spending" : "/", title: spending ? "Real spending" : "Inflation dashboard" };
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://gc.zgo.at/count.js";
  script.dataset.goatcounter = "https://inflation-dashboard.goatcounter.com/count";
  document.head.append(script);
})();
