/* Same browser exclusion as the ISMI and supply/demand dashboards. */
(function () {
  "use strict";
  if (location.hostname !== "adamshap.github.io") return;
  function excluded() {
    try {return localStorage.getItem("skipgc") === "t";}
    catch (_) {return false;}
  }
  if (excluded()) return;
  const spending = location.pathname?.endsWith("/spending.html");
  const labor = location.pathname?.endsWith("/labor.html");
  window.goatcounter = { path: labor ? "/labor" : spending ? "/spending" : "/", title: labor ? "Labor market" : spending ? "Real activity" : "Inflation dashboard" };
  const tab = labor ? "labor" : spending ? "activity" : "inflation";
  const pending=[];
  function send(event) {
    if (excluded()) return;
    try {window.goatcounter.count(event);}
    catch (_) {}
  }
  window.DashboardAnalytics = {
    chartCommand(intent, outcome, seriesIds=[]) {
      if (excluded() || !/^[a-z0-9-]{1,60}$/.test(intent)
          || !["applied","needs-detail","failed","unmatched"].includes(outcome)) return;
      const series=seriesIds.filter(id=>/^[a-z0-9_]{1,48}$/.test(id)).slice(0,2);
      const suffix=series.length ? "-"+series.join("-") : "";
      const event={path:"chart-command-"+tab+"-"+outcome+"-"+intent+suffix,
        title:"Chart command · "+tab+" · "+outcome+" · "+intent.replaceAll("-"," ")+(series.length ? " · "+series.join(", ") : ""),
        referrer:"",event:true,no_session:true};
      if (typeof window.goatcounter.count==="function") send(event);
      else if (pending.length<12) pending.push(event);
    },
  };
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://gc.zgo.at/count.js";
  script.dataset.goatcounter = "https://inflation-dashboard.goatcounter.com/count";
  script.onload=()=>pending.splice(0).forEach(send);
  script.onerror=()=>{pending.length=0;};
  document.head.append(script);
})();
