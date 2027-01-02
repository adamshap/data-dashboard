"""Replay reviewed Chart Genie requests against a packaged or deployed site."""
import argparse
import base64
import csv
from io import BytesIO
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import json
import re
import mimetypes
import os
from pathlib import Path
import time
from zipfile import ZipFile
from zoneinfo import ZoneInfo
from urllib.parse import unquote, urlsplit
from urllib.request import urlopen

from playwright.sync_api import Error, TimeoutError as BrowserTimeout, expect, sync_playwright
from chart_genie_test_plan import load_cases, partition_cases


SITE = "https://adamshap.github.io/data-dashboard/"
ENGINE = "https://chart-genie-engine.chart-genie-engine.workers.dev"
CASES = Path(__file__).with_name("chart_genie_requests.json")

# A first typed command after a menu preset can still be loading the series catalogs.
PRESET_COMMAND_TIMEOUT_MS = 30_000

SNAPSHOT = """async text => {
    const requestInstant = new Date().toISOString();
    // A menu click already ran the request. Inspect that result without running it twice.
    const reply = text===null ? {message:document.querySelector(".command-result").textContent} : await runChartCommand(text);
    const calculator = document.querySelector("#quarterly-inflation");
    const path = document.querySelector("#core-pce-path");
    const okun = document.querySelector("#okun-calibrator");

    async function checkTaylor() {
        const res=await fetch("assets/taylor-data.json",{cache:"no-store"});
        if (!res.ok) throw Error("Taylor input release missing");
        const v=await res.json(),sep=v.sep;
        const day=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/New_York"}).format(new Date());
        const now=4*Number(day.slice(0,4))+Math.floor((Number(day.slice(5,7))-1)/3);
        const label=n=>Math.floor(n/4)+" Q"+(n%4+1);
        const range=Array.from({length:8},(_,i)=>now+1+i);
        const headers=[...document.querySelectorAll("#tr-values thead th")].slice(1);
        const start=q=>Date.UTC(Math.floor(q/4),q%4*3,1);
        const iso=d=>new Date(d).toISOString().slice(0,10);
        const changes=Object.keys(v.midpoint.changes).sort();
        const mid=v.midpoint.changes[changes.filter(x=>x<=day).at(-1)];
        const hour=Number(new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",hourCycle:"h23",hour:"numeric"}).format(new Date()));
        const decisions=v.meetings.decisions.filter(d=>(d>day||(d===day&&hour<14))&&d<iso(start(now+9)));
        const partial=decisions.some(d=>d<iso(start(now+1)));
        const mean=(q,key,index)=>{
            const vals=[0,1,2].map(i=>v[key].months[iso(start(q)+i*32*86400000).slice(0,7)]);
            if(vals.some(row=>row==null))return null;
            return vals.reduce((total,row)=>total+(index==null?row:row[index]),0)/3;
        };
        const annual={...v.priorYears,...sep.years},base=Math.floor(now/4)-1;
        const q4=4*base+3,core=mean(q4,"prices",1),prev=mean(q4-4,"prices",1);
        annual[base]={...annual[base],u:mean(q4,"unemployment")??annual[base]?.u,core:core&&prev?(core/prev-1)*100:annual[base]?.core};
        function interpolate(q,k){
            const y=Math.floor(q/4),n=q%4+1;
            if (n===4) return annual[y][k];
            return +((n*annual[y][k]+(4-n)*annual[y-1][k])/4).toFixed(8);
        }
        const rows=[...document.querySelectorAll("#tr-results tr")];
        const ruleIds=[...document.querySelectorAll("#tr-chips [data-focus]")].map(b=>b.dataset.focus);
        const past=Array.from({length:4},(_,i)=>mean(now-3+i,"unemployment")??interpolate(now-3+i,"u"));
        let smooth=mid,fd=mid;
        if(partial){
            const p=interpolate(now,"core"),u=past.at(-1);
            smooth+=.15*(sep.longRate-sep.target+p+.5*(p-2)+2*(sep.longU-u)-smooth);
            fd+=.5*(p-2)-(u-(mean(now-4,"unemployment")??interpolate(now-4,"u")));
        }
        const matched=range.every((q,i)=>{
            const p=interpolate(q,"core"),u=interpolate(q,"u");
            const gap=sep.longU-u,neutral=+(sep.longRate-sep.target).toFixed(6);
            const t93=neutral+p+0.5*(p-2)+gap;
            const t99=t93+gap;
            smooth+=.15*(t99-smooth);
            fd+=.5*(p-2)-(u-past[i]);
            past.push(u);
            const projections=ruleIds.map(key=>({t99,t93,smooth,fd})[key]);
            const dot=q%4===3?sep.years[Math.floor(q/4)]?.dot:null;
            const dots=rows[ruleIds.length]?.cells[i+1]?.textContent;
            return headers[i].textContent===label(q)&&projections.every((rate,j)=>Math.abs(Number(rows[j].cells[i+1].textContent)-rate)<=.005000001)
                && (dot==null?dots==="—":Number(dots)===dot);
        });
        return {type:"taylor",quarters:headers.length,ruleIds,ruleLines:document.querySelectorAll("#tr-figure polyline").length,
                dashboardColors:getComputedStyle(document.body).backgroundColor==="rgb(255, 255, 255)" &&
                    getComputedStyle(document.querySelector(".dashboard-tabs")).backgroundColor==="rgb(241, 244, 248)" &&
                    getComputedStyle(document.querySelector("#taylor")).backgroundColor===
                        ($("genie-ask").getClientRects().length?"rgb(255, 255, 255)":"rgb(239, 244, 248)"),
                currentMidpoint:document.querySelector("#tr-now")?.textContent===mid.toFixed(3)+"%" &&
                    Number(document.querySelector("#tr-figure [data-today]")?.dataset.today)===mid,
                decisionCalendar:document.querySelector('#taylor [data-do="meeting"]')?.getAttribute("aria-pressed")==="true" &&
                    [...document.querySelectorAll("#tr-date option[data-decision]")].map(el=>el.dataset.decision).join("|")===decisions.join("|"),
                unemploymentInput:document.querySelector("#tr-uStar")?.valueAsNumber===sep.longU &&
                    !document.querySelector("#tr-gap,#tr-outlook,#tr-inputs [data-path=x]"),
                fixedTarget:!document.querySelector("#tr-target"),
                formulasOnly:!document.querySelector("#taylor #tr-atl,#taylor .tr-insight,#taylor #tr-why,#taylor #tr-note") &&
                    [...document.querySelectorAll("#taylor details.tr-method > summary")].map(el=>el.textContent.trim()).join("|")==="Formulas and sources",
                singleSepRate:document.querySelector("#tr-star")?.value==="sep" && !document.querySelector("#tr-star option[value=atl]"),
                matchesRelease:matched&&document.querySelector("#tr-range").textContent.includes("Today – "+label(now+8))};
    }
    function matchesBaseGap() {
        const q=Number(okun.querySelector("#ok-start").value);
        const date=Math.floor(q/4)+"-"+String((q%4+1)*3).padStart(2,"0");
        const gap=data.series.find(s=>s.id==="output_gap")?.rates.reported?.[data.dates.indexOf(date)];
        return Number.isFinite(gap) && okun.querySelector("#ok-gap").value===gap.toFixed(2);
    }
    const expectations=briefingView?.model.kind==="expectations" ? briefingView.model : null;
    const oil=briefingView?.model.kind==="oilCurve" && !briefingView.model.oilHistory ? briefingView.model : null;
    const latestOil=oil && (()=>{
        const months=new Map();
        for (const day of oil.available) {
            const month=day.slice(0,7);
            if (!months.has(month)) months.set(month,day);
            if (months.size===3) break;
        }
        const dates=[...months.values()], menus=document.querySelectorAll("#oil-months select");
        return dates.length===3 && oil.curves.length===3 && menus.length===3 &&
            chart.data.datasets.length===3 && $("oil-labels")?.checked &&
            dates.every((day,i)=>oil.curves[i].asOf===day && menus[i].value===day);
    })();
    // Display-only Brent intentionally has no numeric dataset. Verify the
    // actual plotted pixels in each fifth of the chart, excluding the axes.
    const brentPainted=briefingView?.model.displayOnly && (()=>{
        const {ctx,chartArea:a,currentDevicePixelRatio:r}=chart;
        const w=Math.floor(a.width*r),h=Math.floor(a.height*r);
        if (!w || !h || !chart.isPluginEnabled(briefingView.model.oilHistory?"brentHistory":"brentDisplay")) return false;
        const ink=ctx.getImageData(Math.ceil(a.left*r),Math.ceil(a.top*r),w,h).data;
        const counts=[0,0,0,0,0];
        for (let i=0;i<ink.length;i+=4)
            if (ink[i+3]>35 && ink[i+2]>ink[i]+65) counts[Math.floor((i/4%w)*5/w)]++;
        return counts.every(n=>n>5);
    })();
    const rendered = chart.data.datasets.filter(line =>
        brentPainted ||
        line.data.some(value => Number.isFinite(value) || Number.isFinite(value?.y) ||
            (briefingView?.model.kind==="waterfall" && Array.isArray(value) &&
             value.length===2 && value.every(Number.isFinite))));
    return {
        requestInstant, message: reply.message || "", error: reply.error || "",
        calculator: document.querySelector("#taylor")?.getClientRects().length ? await checkTaylor() :
          okun?.getClientRects().length && okun.querySelectorAll("#ok-kind option").length===2 ? {
            type: "okun", coefficient: okun.querySelector("#ok-coefficient").value,
            gap: matchesBaseGap() ? "BEA/CBO" : "unexpected gap"
        } : path?.getClientRects().length && path.querySelector("svg polyline") ? {
            type: "corePcePath", measure: path.querySelector("#cp-measure").value,
            months: Number(path.querySelector("#cp-horizon").value),
            target: path.querySelector("#cp-target").textContent
        } : calculator?.getClientRects().length ? {
            measure: calculator.querySelector("#qi-measure").value,
            mode: calculator.querySelector("#qi-method").value,
            ...(calculator.querySelector("#qi-method").value === "target" ?
                {target: calculator.querySelector("#qi-target").valueAsNumber} : {})
        } : null,
        choices: reply.choiceLabels || (reply.candidates || []).map(item => item.name),
        clarifies: Boolean(reply.clarification || reply.choiceKey || reply.completion || reply.stylePrompt),
        expectations: expectations?.view==="bars" && (() => {
            const ids=["mich_1","ny_1","cleveland_1","spf_cpi_1","spf_pce_1","market_1",
                "ny_5","cleveland_5","spf_cpi_5","spf_pce_5","market_5",
                "mich_5_10","cleveland_10","spf_cpi_10","spf_pce_10","market_10"];
            const sourceIndex=[0,1,2,3,4,5, 1,2,3,4,5, 0,2,3,4,5];
            const bars=expectations.groups.flatMap(g=>g.bars), set=chart.data.datasets[0];
            const month=$("expectations-month"), i=data.dates.indexOf(month.value);
            const survey=data.spf_inflation, q=month.value.slice(0,4)+" Q"+Math.ceil(+month.value.slice(5)/3);
            return i>=0 && month.offsetWidth>0 && month.value===expectations.date &&
                (month.value<"2007-02" ? set.data[4]===null : Number.isFinite(set.data[4])) &&
                (q!==survey.survey || set.data[4]===survey.pce[1].estimate) &&
                chart.config.type==="bar" && expectations.groups.map(g=>g.label).join()==="1 year,5 years,10 years" &&
                expectations.groups.map(g=>g.bars.length).join()==="6,5,5" &&
                bars[6].label==="NY Fed*" && bars[11].label==="Michigan*" &&
                $("expectations-note").offsetWidth>0 &&
                $("expectations-note").textContent.includes("Michigan asks about the next 5–10 years. NY Fed asks about the fifth year alone.") &&
                ids.every((id,j)=>{
                    const value=data.series.find(s=>s.id==="exp_"+id).rates.reported[i];
                    return set.data[j]===value && bars[j].index===sourceIndex[j] && set.backgroundColor[j]===
                        ["#234663","#7399b7","#9e8c76","#648e88","#648e88","#4e5a66"][sourceIndex[j]];
                });
        })(),
        trendFamily: briefingView?.command.kind==="headline" && briefingView.model.kind==="bars" &&
            chart.config.type==="bar" && briefingView.model.groups.every(g=>g.values.length===5 &&
            g.values.every(Number.isFinite) && g.label.endsWith(briefingView.command.family.toUpperCase()))
            ? briefingView.command.family : null,
        trendDate: briefingView?.model.date,
        trendBenchmark: briefingView?.model.labels?.at(-1),
        borrowedLinks: [...document.querySelectorAll("#borrowed-sources a")].map(a=>a.href),
        outlookSource: briefingView?.model.sourceKey,
        outlookTerms: briefingView?.model.terms,
        outlookThrough: briefingView?.model.terms?.at(-1),
        briefingKind: briefingView?.model.kind,
        curveMode: treasuryCurveQuery?.mode,
        laborChoice: !$("labor-outcomes").hidden && [$("labor-measure").value,$("labor-compare").value],
        spfOutlook: (() => {
            if (briefingView?.model.kind!=="spfOutlook" || briefingView.model.dates.length!==120 ||
                !chart.isPluginEnabled('spfIntervals')) return false;
            const lines=briefingView.model.lines;
            if (rendered.length!==2*lines.length || !lines.every((line,i)=>{
                const history=rendered[i], bars=rendered[lines.length+i];
                return history.type==="line" && history.label===line.label && history.data.length===120 &&
                    bars.type==="bar" && bars.label===line.label+" SPF" &&
                    bars.data.filter(Number.isFinite).length===3;
            })) return false;
            return lines.length===1 ? lines[0].label : lines.map(l=>l.label).join()==="CPI,PCE";
        })(),
        selected, rendered: rendered.map(line => line.seriesId || line.componentOf),
        // Check the renderer, not just the selected menu options. Run only in replay.
        renderProblem: (() => {
            if (reply.error || reply.completion || reply.choiceKey || calculatorView) return null;
            const active=treasuryCurveChart || recessionChart || chart;
            if (!active?.data?.datasets?.length) return "missing chart";
            for (const line of active.data.datasets) {
                if (!Array.isArray(line.data)) return "missing dataset";
                if (line.data.some(v=>typeof v==="number" ? !Number.isFinite(v) :
                    typeof v?.y==="number" && !Number.isFinite(v.y))) return "nonfinite chart value";
                if (!line.seriesId || line.isAnalysis || !line.rawValues) continue;
                if (line.data.length!==line.rawValues.length) return "misaligned raw series";
                if (line.yAxisID && !active.scales[line.yAxisID]) return "missing series axis";
            }
            return null;
        })(),
        plottedRates: Object.fromEntries(rendered.filter(d=>d.seriesId && !d.isAnalysis && d.economicRate)
            .map(d=>[d.seriesId,d.economicRate])),
        axes: rendered.map(line => line.yAxisID),
        stackOrder: rendered.filter(line=>line.stack==="contributions").map(line=>line.seriesId),
        stackMeans: rendered.filter(line => line.stack === "contributions").map(line => {
            const observed = line.data.filter(Number.isFinite);
            return observed.reduce((total, value) => total + value, 0) / observed.length;
        }),
        yRange: [chart.scales.y?.min, chart.scales.y?.max],
        analyses: chartAnalysis.map(({kind, ids, level, growth, window, frequency, annualize, base, exclusionRate, volatility}) =>
            ({kind, ids, level, growth, window, frequency, annualize, base, exclusionRate, volatilityPercent:volatility?.percent})),
        scatterYBounds: chartYBounds["scatter:y"],
        rates: chartRates, scatterX: scatterView?.x?.id,
        scatterGrowthX: displayedScatter?.plots?.[0]?.points.length ?
            chartAnalysis.find(a=>a.kind==="periodGrowth" && a.label===scatterView?.x?.analysis)?.ids[0] : null,
        styles: rendered.map(line => line.type),
        historyDepth: [chartUndoHistory.length, chartRedoHistory.length],
        gridHidden: Boolean(chartText.hideGridlines),
        regressionDegree: displayedScatter?.plots[0].regression
            ? displayedScatter.plots[0].regression.degree || 1 : null,
        start: $("start").value, end: $("end").value,
        axisLabels: Object.fromEntries(Object.entries(chartText).filter(([key]) => key !== "title")),
        leftAxisLabel: chart.options.scales.y?.title?.text,
        leftAxisTitleSize: chart.scales.y?.options.title?.font?.size,
        leftTickSize: chart.scales.y?.options.ticks?.font?.size,
        title: chartTitle(),
        shownTitle: chart.options.plugins.title?.display ? chart.options.plugins.title.text : "",
        csvDisabled: $("csv").disabled,
        seriesFont: seriesLabelInteractions.get(chart)?.boxes[0]?.size,
        legendFont: $("legend").querySelector(".series-name") ?
            parseFloat(getComputedStyle($("legend").querySelector(".series-name")).fontSize) : null,
        directLabels: Boolean(chart.options.plugins.directSeriesLabels?.enabled && $("legend").hidden),
        projectionVintages: selected.map(id=>data.series.find(item=>item.id===id)?.projection_vintage).filter(Boolean),
        firstPoint: chart.data.labels[chart.data.datasets[0]?.data.findIndex(v=>Number.isFinite(v))],
        pathTitle: document.getElementById("treasury-curve-title")?.textContent,
        impliedPath: await (async()=>{
            if (treasuryCurveQuery?.mode!=="impliedPath" || !treasuryCurveChart?.canvas.getClientRects().length) return null;
            if (chart.canvas.getClientRects().length || document.querySelector(".chart-section .toolbar").getClientRects().length)
                return "previous chart still visible";
            if (!$("chart-export").getClientRects().length) return "missing export menu";
            const source=await DashboardData.download("assets/implied-path.json","no-store");
            const lines=treasuryCurveChart.data.datasets.filter(d=>d.stepped);
            const bills=new Map(source.bills.map(r=>[r[0],r]));
            const latest=source.daily.findLast(r=>bills.has(r[0]));
            if (treasuryCurveQuery.history==="daily") {
                const {labels,datasets}=treasuryCurveChart.data;
                const cutoff=pathCutoff({months:12},latest[0]);
                const dates=source.daily.filter(r=>r[0]>=cutoff && bills.has(r[0]));
                return labels.length===dates.length && datasets.length===3 && labels.every((day,i)=>{
                    const [,a,b]=bills.get(day) || [];
                    const c=dates[i][1];
                    return dates[i][0]===day && [a,2*b-a,2*c-b].every((v,j)=>Math.abs(datasets[j].data[i]-v)<1e-9);
                }) ? "daily" : null;
            }
            if (treasuryCurveQuery.history) return !document.querySelector("#path-dates input") && treasuryCurveChart.data.labels[0].startsWith("1961") &&
                treasuryCurveChart.data.datasets.length===2 &&
                treasuryCurveChart.data.datasets.every((line,i)=>line.data.length===source.monthly.length &&
                    line.data.every((value,j)=>value===source.monthly[j][i+1])) ? "history" : null;
            if (lines.length<2 || lines[0].label!==latest[0] || !lines.every(line=>{
                const row=source.daily.find(r=>r[0]===line.label);
                if (!row || line.stepped!=="before") return false;
                const quote=bills.get(line.label);
                if (!quote) return line.data.length===11 && line.data.every((p,i)=>p.x===i && p.y===row[Math.min(10,i+1)]);
                const [first,second,third,...rest]=line.data;
                return first.x===0 && second.x===.25 && third.x===.5 && first.y===quote[1] &&
                    Math.abs((first.y+second.y)/2-quote[2])<1e-10 &&
                    Math.abs((first.y+second.y+2*third.y)/4-row[1])<1e-10 &&
                    rest.length===10 && rest.every((p,i)=>p.x===i+1 && p.y===row[Math.min(10,i+2)]);
            }) || treasuryCurveChart.data.datasets[lines.length].data[0].x!==0 ||
                treasuryCurveChart.data.datasets[lines.length].data[0].y!==source.effr[1] ||
                treasuryCurveChart.options.plugins.legend.display===$("path-labels").checked ||
                treasuryCurveChart.scales.x.ticks.length!==11) return null;
            if (lines.length>2) {
                const labels=lines.slice(1).map(line=>line.label);
                const dates=[...document.querySelectorAll("#path-dates input")].map(i=>i.value);
                if (dates.join()!==labels.join() || new Set(labels).size!==labels.length ||
                    pathCSVRows(treasuryCurveChart,false).length!==labels.concat(latest[0]).reduce((n,d)=>n+(bills.has(d)?12:10),2)+(treasuryCurveQuery.sep?
                    treasuryCurveChart.data.datasets[lines.length+1].data.length:0)) return null;
                const periods=treasuryCurveQuery.comparisons.map(d=>d.months);
                if (!periods.every(Boolean)) return labels.join();
                if (!periods.every((months,i)=>{
                    const d=new Date(latest[0]), n=d.getUTCDate();
                    d.setUTCMonth(d.getUTCMonth()-months,1);
                    const m=d.getUTCMonth();
                    d.setUTCDate(n);
                    if (d.getUTCMonth()!==m) d.setUTCDate(0);
                    return source.daily.findLast(r=>Date.parse(r[0])<=+d)?.[0]===labels[i];
                })) return null;
                return "months:"+periods.join()+(treasuryCurveQuery.sep?"+sep":"");
            }
            if (treasuryCurveQuery.days) {
                const cutoff=Date.parse(latest[0])-86400000*treasuryCurveQuery.days;
                return source.daily.findLast(row=>Date.parse(row[0])<=cutoff)?.[0]===lines[1].label ?
                    "days:"+treasuryCurveQuery.days : null;
            }
            const days=(Date.parse(latest[0])-Date.parse(lines[1].label))/86400000;
            if (treasuryCurveQuery.sep) return treasuryCurveChart.data.datasets[3]?.data.length ? "sep" : null;
            return days>=28 && days<=36?"month":days>=365 && days<=371?"year":
                days>=89 && days<=97?"quarter":lines[1].label.slice(0,7);
        })(),
        treasuryCurve: treasuryCurveChart?.canvas?.getClientRects().length &&
            treasuryCurveQuery?.mode === "nominal" &&
            treasuryCurveChart.data.datasets.length === (treasuryCurveQuery.dates[0]==="latest" ? 3 : 1) &&
            treasuryCurveChart.data.datasets.every(d=>d.data.filter(p => Number.isFinite(p.y)).length >= 10)
                ? (treasuryCurveQuery.dates[0] === "latest" ? "latest" : treasuryCurveChart.data.datasets[0].label)
                : null,
        oilHistory: briefingView?.model.oilHistory && rendered.length===3 &&
            chart.canvas.getClientRects().length && (briefingView.model.displayOnly ?
            brentPainted && $("csv").disabled && !briefingView.engine.csvRows(briefingView.model).length &&
            chart.data.datasets.every(row=>!row.data.length) : !$("csv").disabled &&
            briefingView.engine.csvRows(briefingView.model).length>2) ? briefingView.model.oilHistory : null,
        brentCurve: oil?.displayOnly ? latestOil && brentPainted && chart.config.type==="line" &&
            chart.canvas.getClientRects().length>0 && chart.data.labels.length>=17 &&
            chart.data.datasets.every(row=>!row.data.length) && $("csv").disabled &&
            $("oil-benchmark").value==="brent" && briefingView.engine.csvRows(briefingView.model).length===0 &&
            !$("briefing-subtitle").querySelector("a") &&
            $("briefing-subtitle").textContent.includes("Intercontinental Exchange (ICE)") : null,
        oilCurve: oil?.benchmark==="WTI" ? latestOil && chart.config.type==="line" &&
            chart.canvas.getClientRects().length>0 && !$("csv").disabled &&
            chart.data.labels.length===Math.max(...oil.curves.map(c=>c.offset-1+c.points.length)) &&
            oil.curves.every((c,i)=>{
                const line=chart.data.datasets[i], pad=c.offset-1;
                return c.points.length>=6 && line.label.includes(c.through) &&
                    line.data.length===pad+c.points.length && line.data.slice(0,pad).every(p=>p===null) &&
                    c.points.every(([,p],j)=>Number.isFinite(p) && line.data[pad+j]===p);
            }) && !!document.querySelector('#briefing-subtitle a[href$="/steo/outlook.php"]') : null,
        histogram: briefingView?.model.kind==="unemploymentHistogram" ? {
            month:briefingView.model.date, edition:briefingView.model.edition, probabilities:rendered[0]?.data
        } : null,
    };
}"""


def check_result(result, expected):
    if result.get("renderProblem"):
        return result["renderProblem"]
    statements = {
        "series": (sorted(result["selected"]) == sorted(expected.get("series", []))
                   and set(result["rendered"]) == set(expected.get("series", []))),
        "spfOutlook": result.get("spfOutlook") == expected.get("spfOutlook"),
        "expectations": result.get("expectations") == expected.get("expectations"),
        "trendFamily": result.get("trendFamily") == expected.get("trendFamily"),
        "trendDate": result.get("trendDate") == expected.get("trendDate"),
        "trendBenchmark": result.get("trendBenchmark") == expected.get("trendBenchmark"),
        "borrowedLinks": result.get("borrowedLinks") == expected.get("borrowedLinks"),
        "outlookSource": result.get("outlookSource") == expected.get("outlookSource"),
        "outlookTerms": result.get("outlookTerms") == expected.get("outlookTerms"),
        "outlookThrough": result.get("outlookThrough") == expected.get("outlookThrough"),
        "briefingKind": result.get("briefingKind") == expected.get("briefingKind"),
        "curveMode": result.get("curveMode") == expected.get("curveMode"),
        "laborChoice": result.get("laborChoice") == expected.get("laborChoice"),
        "projectedSources": [s.split()[0] for s in result.get("projectionVintages") or []] == expected.get("projectedSources"),
        "selected": sorted(result["selected"]) == sorted(expected.get("selected", [])),
        "rendered": set(result["rendered"]) == set(expected.get("rendered", [])),
        "message": all(part in result["message"] for part in expected.get("message", [])),
        "transformed": sorted(item["ids"] for item in result["analyses"]
                              if item["kind"] == expected.get("transformed", {}).get("kind"))
                       == sorted([key] for key in expected.get("transformed", {}).get("ids", [])),
        "analysis": any(all(item.get(key) == value for key, value in expected.get("analysis", {}).items())
                        for item in result["analyses"]),
        "rates": all(result["rates"].get(key) == value and
                     result.get("plottedRates", {}).get(key, value) == expected.get("plottedRates", {}).get(key, value)
                     for key, value in expected.get("rates", {}).items()),
        "plottedRates": all(result.get("plottedRates", {}).get(key) == value
                            for key, value in expected.get("plottedRates", {}).items()),
        "styles": result["styles"] == expected.get("styles"),
        "historyDepth": result.get("historyDepth") == expected.get("historyDepth"),
        "gridHidden": result["gridHidden"] == expected.get("gridHidden"),
        "scatterGrowthX": result.get("scatterGrowthX") == expected.get("scatterGrowthX"),
        "scatterYBounds": result.get("scatterYBounds") == expected.get("scatterYBounds"),
        "scatterX": result.get("scatterX") == expected.get("scatterX"),
        "regressionDegree": result["regressionDegree"] == expected.get("regressionDegree"),
        "start": result["start"] == expected.get("start"),
        "end": result["end"] == expected.get("end"),
        "axisCount": len(set(result["axes"])) == expected.get("axisCount"),
        "seriesAxes": all(dict(zip(result["rendered"], result["axes"])).get(series) == axis
                          for series, axis in expected.get("seriesAxes", {}).items()),
        "axisLabels": result["axisLabels"] == expected.get("axisLabels"),
        "leftAxisLabel": result.get("leftAxisLabel") == expected.get("leftAxisLabel"),
        "leftAxisTitleSize": result.get("leftAxisTitleSize") == expected.get("leftAxisTitleSize"),
        "leftTickSize": result.get("leftTickSize") == expected.get("leftTickSize"),
        "title": result["title"] == expected.get("title"),
        "shownTitle": result["shownTitle"] == expected.get("shownTitle"),
        "csvDisabled": result["csvDisabled"] == expected.get("csvDisabled"),
        "seriesFont": result.get("seriesFont") == expected.get("seriesFont"),
        "legendFont": result.get("legendFont") == expected.get("legendFont"),
        "directLabels": result["directLabels"] == expected.get("directLabels"),
        "projectionVintages": (result["projectionVintages"] == expected.get("projectionVintages")
                               and len(result["rendered"]) == len(result["projectionVintages"])),
        "firstPoint": result.get("firstPoint") == expected.get("firstPoint"),
        "pathTitle": "pathTitle" not in expected or result.get("pathTitle") == expected["pathTitle"],
        "oilHistory": result.get("oilHistory") == expected.get("oilHistory"),
        "brentCurve": result.get("brentCurve") == expected.get("brentCurve"),
        "oilCurve": result.get("oilCurve") == expected.get("oilCurve"),
        "impliedPath": result.get("impliedPath") == expected.get("impliedPath"),
        "treasuryCurve": result.get("treasuryCurve") == expected.get("treasuryCurve"),
        "histogram": (bool(result["histogram"]) and result["histogram"]["edition"] == "final"
                      and bool(result["histogram"].get("probabilities"))
                      if expected.get("histogram") == "final" else result["histogram"] == expected.get("histogram")),
        "calculator": result.get("calculator") == expected.get("calculator"),
    }
    if "stackOrder" in expected:
        statements["stackOrder"] = (len(result["stackOrder"])==len(expected["stackOrder"]) and
            all(ident.endswith("_"+group) for ident,group in zip(result["stackOrder"],expected["stackOrder"])))
    if "stackByAverage" in expected:
        means = result["stackMeans"]
        statements["stackByAverage"] = len(means) == expected["stackByAverage"] and means == sorted(means, reverse=True)
    if "yRange" in expected:
        statements["yRange"] = result["yRange"] == expected["yRange"]
    if "yearToDate" in expected:
        # Market sessions use New York dates even when the UTC runner is already in January.
        instant = datetime.fromisoformat(result["requestInstant"]).astimezone(ZoneInfo("America/New_York"))
        statements["yearToDate"] = result["start"] == f"{instant.year}-01"
    if "months" in expected:
        start, end = (item.split("-")[:2] for item in (result["start"], result["end"]))
        duration = 12 * (int(end[0]) - int(start[0])) + int(end[1]) - int(start[1])
        statements["months"] = duration in (expected["months"], expected["months"] - 1)
    if not result["rendered"]:
        return "empty chart"
    return next((f"wrong {key}" for key in expected if not statements[key]), None)


def open_chart(page, url, *, live=False):
    """Back off on transient live startup failures before submitting any request."""
    # Parallel shards can hit the same interrupted edge response twice in a row.
    # Keep the release parameter, but fetch fresh HTML on recovery navigations.
    # A shared outage can outlast three startups across all parallel shards.
    # Stagger the last recovery attempt, keeping command failures non-retryable.
    delays = (0, 2, 6, 20 + os.getpid() % 11) if live else (0,)
    for attempt, delay in enumerate(delays):
        target = url
        if delay:
            time.sleep(delay)
            target += ("&" if "?" in url else "?") + f"startupRetry={time.time_ns()}"
        try:
            response = page.goto(target, wait_until="domcontentloaded")
            if response and response.status in (408, 429, 500, 502, 503, 504):
                raise Error(f"Transient page status {response.status}")
            # An async wait_for_function predicate returns a truthy Promise,
            # even when that Promise resolves to false. Await startup explicitly
            # and check the actual data before running any commands.
            page.wait_for_function("typeof initialReleaseCheck !== 'undefined'", timeout=20_000)
            missing = page.evaluate("""async () => {
                await initialReleaseCheck;
                const pending = dashboardSources.filter(s => s.prefix !== dataPrefix &&
                    !appliedCatalogs.some(c => c.prefix === s.prefix && c.snapshot?.series?.length))
                    .map(s => s.origin);
                if (!data?.series?.length || !chart?.data?.datasets?.length) pending.unshift("primary chart");
                return pending;
            }""")
            if missing:
                raise Error("Incomplete chart startup: " + ", ".join(missing))
            return
        except Error as error:
            transient = isinstance(error, BrowserTimeout) or any(code in str(error) for code in (
                'Transient page status', 'Incomplete chart startup', 'net::ERR_CONNECTION_RESET', 'net::ERR_NETWORK_CHANGED',
                'net::ERR_TIMED_OUT', 'net::ERR_CONNECTION_TIMED_OUT', 'net::ERR_CONNECTION_CLOSED'))
            primary_outage = "Incomplete chart startup: primary chart" in str(error)
            limit = len(delays) if primary_outage else min(3, len(delays))
            if attempt + 1 >= limit or not transient:
                raise
            print(f"Retrying live Chart Genie startup before submitting: {str(error).splitlines()[0]}", flush=True)


def check_view_resume(page, case):
    kind=case["checkViewResume"]
    calculator=page.locator("#quarterly-inflation")
    if kind=="monthly":
        forecasts=calculator.locator("#qi-rows")
        expect(forecasts.get_by_text(case["forecastLabel"], exact=True)).to_be_visible()
        field=forecasts.locator("input").last
        field.fill("0.37")
        expect(calculator.locator("#qi-months output").last).to_have_text("0.37%")
    elif kind=="target":
        calculator.locator("#qi-target").fill("1.23")
    capture="""() => {
        const active=treasuryCurveChart || recessionChart || chart;
        const calculator=document.querySelector("#quarterly-inflation");
        return {
            canvas:active?.canvas?.id,
            series:[...selected],
            type:active?.config.type,
            labels:active?.data.datasets.map(line=>line.label),
            title:chartTitle(),
            start:$("start").value,end:$("end").value,
            gridlines:!chartText.hideGridlines,
            scatter:scatterView?.x?.id,
            briefing:briefingView?.command,
            inflation:calculator && ["measure","method","unit","target","solve","results"].map(id=>{
                const el=document.querySelector("#qi-"+id);
                return el.value ?? el.textContent;
            }),
            monthly:calculator && Array.from(calculator.querySelectorAll("#qi-rows input"),input=>input.value)
        };
    }"""
    before=page.evaluate(capture)
    saved=page.evaluate("""async () => {
        // Mobile can discard the page without ever sending pagehide.
        window.removeEventListener("pagehide",rememberViewPreferences);
        sessionStorage.removeItem(viewStorageKey);
        Object.defineProperty(document,"visibilityState",{configurable:true,value:"hidden"});
        document.dispatchEvent(new Event("visibilitychange"));
        const saved=Boolean(sessionStorage.getItem(viewStorageKey));
        delete document.visibilityState;
        // Return to the app and use the refresh path even on the same release.
        version="";
        document.dispatchEvent(new Event("visibilitychange"));
        return saved;
    }""")
    if not saved:
        return "view was not saved when backgrounded"
    page.wait_for_function("Boolean(version)")
    after=page.evaluate(capture)
    if after!=before:
        return f"view changed on return to the tab: {before!r} → {after!r}"
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector("body:not([data-chart-loading])", timeout=20_000)
    after=page.evaluate(capture)
    if after!=before:
        differences={key:(before.get(key), after.get(key)) for key in before.keys() | after.keys()
                     if before.get(key)!=after.get(key)}
        return f"view changed after tab reload: {differences!r}"
    if kind in ("monthly","target"):
        return_to_series(page, calculator.locator("#qi-close"))
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])", timeout=20_000)
        if calculator.count() or page.evaluate("selected")!=before["series"]:
            return "Returning to time series did not clear the calculator and keep its chart"
    return None


def check_slide_playback(page, spec):
    launch = page.locator(".slideshow-launch:visible")
    dialog = page.locator("#chart-slideshow[open]")
    size = page.viewport_size
    before = page.evaluate("chartHistoryState()")
    if spec == "cancelPending":
        # Hold just the first load so retry can finish before the cancelled one.
        page.evaluate("""() => {
            const ensure = DashboardData.ensure;
            DashboardData.ensure = async (...args) => {
                DashboardData.ensure = ensure;
                await new Promise(resolve => window.releaseSlides = resolve);
                return ensure(...args);
            };
        }""")
    try:
        launch.click()
        if spec == "cancelPending":
            dialog.locator("#ic-cancel").click(timeout=5000)
            page.locator("#slideshow-host").wait_for(state="detached")
            if launch.get_attribute("aria-busy"):
                return "Cancelled slideshow still blocks reopening"
            launch.click()
        play = dialog.locator("#ic-play")
        play.wait_for(timeout=10000)
        picker = dialog.locator("#ic-picker")
        start = picker.input_value()
        if spec == "waterfallUnits":
            play.click()
            for title in ("Headline PCE", "Core PCE", "Headline CPI", "Core CPI"):
                if title != "Headline PCE":
                    dialog.locator("#ic-next").click()
                expect(dialog.locator("#ic-title")).to_have_text(title)
                expect(dialog.locator("#ic-labels")).to_contain_text("12-month inflation (%)")
                expect(dialog.locator("#ic-labels")).to_contain_text("Contributions to change (pp)")
                expect(dialog.locator("#ic-fit")).to_be_checked()
        elif spec == "autoPause":
            dialog.locator("#ic-speed").select_option("2")
            expect(picker).to_have_value(str((int(start)+1)%15), timeout=10000)
            play.click()
            if play.inner_text().strip() != "Resume" or dialog.locator("#ic-title").inner_text() != picker.locator("option:checked").text_content():
                return "Pause did not settle on the auto-advanced slide"
            page.set_viewport_size({"width": 390 if size["width"] > 640 else 1280, "height": 850})
        elif spec == "resizeKeyboard":
            play.press("ArrowRight")
            if int(picker.input_value()) != (int(start)+1)%3 or play.inner_text().strip() != "Resume":
                return "Keyboard stepping failed to advance and pause"
            hit = dialog.locator("#ic-hit")
            hit.press("Home")
            hit.press("ArrowRight")
            if hit.get_attribute("aria-valuenow") != "2":
                return "Keyboard reading failed to advance"
            page.set_viewport_size({"width": 390 if size["width"] > 640 else 1280, "height": 850})
        elif spec == "cancelPending":
            page.evaluate("window.releaseSlides()")
        else:
            return f"Unknown playback scenario {spec}"
        if spec in ("autoPause", "resizeKeyboard"):
            page.wait_for_function("() => !!document.querySelector('.chart-tools .slideshow-launch') === (innerWidth<=640)", timeout=3000)
            if spec == "resizeKeyboard" and hit.get_attribute("aria-valuenow") != "2":
                return "Resizing lost the inspected reading"
        page.keyboard.press("Escape")
        page.locator("#slideshow-host").wait_for(state="detached")
        if not launch.evaluate("el=>el===document.activeElement"):
            return "Escape lost keyboard focus on the slideshow launcher"
        if before != page.evaluate("chartHistoryState()"):
            return "Slideshow changed chart state on return"
        if spec == "resizeKeyboard":
            page.keyboard.press("Enter")
            play.wait_for(timeout=4000)
            if picker.input_value()!=start or play.inner_text().strip()!="Pause":
                return "Reopened slideshow did not start on the chart's active measure"
            dialog.locator("#ic-exit").click()
    finally:
        page.evaluate("window.releaseSlides?.(); delete window.releaseSlides")
        if dialog.count():
            page.keyboard.press("Escape")
        page.set_viewport_size(size)


def check_slideshow(page, count, compact=False, default_speed=None):
    launch = page.locator(".slideshow-launch:visible")
    if launch.count() != int(count > 0):
        return "Wrong number of slideshow buttons"
    if not count:
        return
    if compact and not launch.evaluate("""button=>{
        const style=getComputedStyle(button), box=button.getBoundingClientRect();
        const icon=document.querySelector('#slideshow-launch').content.querySelector('svg');
        return button.querySelector('svg')?.isEqualNode(icon) && button.innerText.trim()==='Slideshow' &&
            style.backgroundColor==='rgba(0, 0, 0, 0)' && style.borderTopWidth==='0px' &&
            box.height>=40 && box.width<=150 && box.left>=0 && box.right<=innerWidth;
    }"""):
        return "Expected the compact, unboxed Slideshow icon and label"
    state = "()=>JSON.stringify(chartHistoryState())"
    before = page.evaluate(state)
    launch.click()
    dialog = page.locator("#chart-slideshow[open]")
    dialog.locator("#ic-count").filter(has_text=f"of {count}").wait_for(timeout=15000)
    picker = dialog.locator("#ic-picker")
    if default_speed and (dialog.locator("#ic-speed").input_value()!=default_speed or
                          dialog.locator("#ic-pace").inner_text()!=default_speed+"×"):
        return "Wrong initial slideshow speed"
    if picker.locator("option").count()!=count:
        return "Missing slideshow measures"
    if dialog.evaluate("(el)=>el.scrollWidth>el.clientWidth+1 || el.getBoundingClientRect().right>innerWidth+1"):
        return "Slideshow exceeds viewport"
    grid = dialog.locator("#ic-grid").inner_html()
    if not grid or not dialog.locator("#ic-columns path[d], #ic-line path[d]").count():
        return "Missing plotted series"
    fit = dialog.get_by_role("checkbox", name="Fit slide", exact=True)
    if not fit.is_visible() or not fit.is_checked():
        return "Every slideshow should open with Fit slide checked"
    dialog.locator("#ic-play").click()
    fit.uncheck()
    shared = dialog.locator("#ic-grid").inner_html()
    fit.check()
    if dialog.locator("#ic-play").inner_text().strip()!="Resume":
        return "Changing the scale restarted a paused slideshow"
    dialog.locator("#ic-play").click()
    if not fit.is_checked() or dialog.locator("#ic-grid").inner_html()!=grid:
        return "Resuming playback lost the fitted scale"
    dialog.locator("#ic-play").click()
    if dialog.locator("#ic-play").inner_text().strip()!="Resume":
        return "Pause control failed"
    fit.uncheck()
    current = int(picker.input_value())
    dialog.locator("#ic-next").click()
    if int(picker.input_value())!=(current+1)%count:
        return "Slideshow did not advance"
    dialog.locator("#ic-speed").select_option("2")
    picker.select_option(str(count-1))
    page.wait_for_function("""() => {
      const d=document.querySelector('#slideshow-host')?.shadowRoot;
      return d?.querySelector('#ic-title')?.textContent===d?.querySelector('#ic-picker')?.selectedOptions[0].text;
    }""", timeout=5000)
    if fit.is_checked() or dialog.locator("#ic-grid").inner_html()!=shared:
        return "Shared scale moved with Fit slide turned off"
    dialog.locator("#ic-exit").click()
    dialog.wait_for(state="detached")
    if before!=page.evaluate(state):
        return "Slideshow changed the original chart"


def check_phone_tap(page, x, y, plot="chart"):
    session = page.context.new_cdp_session(page)
    try:
        session.send("Input.dispatchTouchEvent", {"type":"touchStart", "touchPoints":[{"x":x,"y":y}]})
        session.send("Input.dispatchTouchEvent", {"type":"touchEnd", "touchPoints":[]})
    finally:
        session.detach()
    # Chart.js handles clicks on the next animation frame. Also cover browsers
    # that follow the touch with a compatibility mouse click.
    page.mouse.click(x,y)
    page.evaluate("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))")
    if page.locator("dialog[open],#series-editor:visible").count():
        return "Tapping a phone chart opened an editor"
    if not page.evaluate("p=>!!(p==='path'?treasuryCurveChart:chart).tooltip?.opacity",plot):
        return "Tapping a phone chart did not show the reading"


def check_bar_width(page, *, read_only=False):
    bars = """() => chart.getSortedVisibleDatasetMetas().filter(m=>m.type==='bar').map(m=>{
        const b=m.data.filter((p,i)=>{
            const v=chart.data.datasets[m.index].data[i];
            return !p.skip && (Number.isFinite(v) || (Array.isArray(v) && v.length===2 && v.every(Number.isFinite)));
        })
            .sort((a,b)=>Math.abs(b.y-b.base)-Math.abs(a.y-a.base))[0];
        return {x:b.x,y:(b.y+b.base)/2,width:b.width};
    })"""
    canvas = page.locator("#chart")
    canvas.scroll_into_view_if_needed()
    original = page.evaluate(bars)
    point = original[0]
    box = canvas.bounding_box()
    x, y = box["x"] + point["x"], box["y"] + point["y"]
    if read_only or page.viewport_size["width"] <= 640:
        if problem:=check_phone_tap(page,x,y):
            return problem
        if page.evaluate(bars)!=original or page.locator("#chart-style-hint").is_visible():
            return "Phone tap changed the bars or offered a plot editor"
        return
    else:
        page.mouse.click(x, y)
    menu = page.locator(".chart-style-menu[open]")
    slider = menu.get_by_role("slider", name="Bar width")
    slider.fill("35", timeout=4000)
    page.wait_for_function("() => !chart.animating")
    changed = page.evaluate(bars)
    menu.get_by_text("Reset width", exact=True).click(timeout=3000)
    restored = page.evaluate(bars)
    menu.get_by_role("button", name="Close chart style").click(timeout=3000)
    if any(b["width"] >= a["width"] or abs(c["width"]-a["width"])>.1
           for a,b,c in zip(original,changed,restored,strict=True)):
        return "Bar width did not shrink and reset"


def pick_waterfall_month(page, key, date):
    page.locator("#waterfall-"+key).click()
    page.locator("#waterfall-picker select").select_option(date[:4])
    page.locator(f'#waterfall-months button[value="{date}"]').click(timeout=5000)
    page.wait_for_function("!document.querySelector('#waterfall-measure').disabled")


def check_horizon_change_display(page, checks):
    if start := checks.get("from"):
        pick_waterfall_month(page, "from", start)
    for request, expected in checks.get("endpoints", []):
        reply = page.evaluate(SNAPSHOT, request)
        if reply["error"] or not page.evaluate("""expected => {
            const {command,model}=briefingView;
            const end=expected==="latest"?model.dates.at(-1):expected;
            return model.from==="2022-06" && command.to===end && model.to===end &&
                document.querySelector("#waterfall-to").value===end &&
                chart.data.labels.at(-1)===model.dateLabels[end];
        }""", expected):
            return f"Waterfall end month did not follow {request}"
    if request := checks.get("unsupported"):
        reply = page.evaluate(SNAPSHOT, request)
        if "benchmark" not in reply["error"].lower() or not page.locator("#waterfall-to").is_visible():
            return "An unsupported benchmark should explain the limitation and keep the waterfall"
    if note := checks.get("partial"):
        if note not in page.locator("#briefing-subtitle").inner_text():
            return "Partial benchmark coverage is missing"
    if checks.get("negativeLabel") and not page.evaluate("""() => {
        const panels=document.querySelectorAll(".briefing-panel canvas");
        if (panels.length) return panels[2]?.getAttribute("aria-label").includes("3m ann. -5.2%");
        const tick=chart.scales.x.getLabelItems()[2];
        const {ctx}=chart, draw=ctx.fillText;
        let bottom;
        ctx.fillText=function(label,x,y,...rest) {
            if (label==="-5.2%") bottom=y+this.measureText(label).actualBoundingBoxDescent;
            return draw.call(this,label,x,y,...rest);
        };
        try { chart.draw(); } finally { ctx.fillText=draw; }
        return bottom < tick.options.translation[1]+tick.textOffset-tick.font.lineHeight/2;
    }"""):
        return "Core goods reading missing or overlapping its category label"


def check_catalog_readout(page, spec):
    card=page.evaluate("""async spec=>{
        const ds=chart.data.datasets;
        const index=ds[0].data.findLastIndex((_,i)=>ds.every(d=>Number.isFinite(d.data[i])));
        if (index<0) return null;
        const pos=chart.getDatasetMeta(0).data[index].getCenterPoint();
        chart.tooltip.setActiveElements(ds.map((_,datasetIndex)=>({datasetIndex,index})),pos);
        const tip=$("chart-tooltip"), rows=[...tip.querySelectorAll(".chart-tooltip-row")];
        const labels=rows.map(r=>r.children[1].textContent);
        const values=rows.map(r=>r.lastElementChild.textContent);
        const fits=!tip.hidden && tip.scrollWidth<=tip.clientWidth &&
            rows.every(r=>r.clientHeight<=Math.ceil(2*parseFloat(getComputedStyle(r).lineHeight)));
        chart.tooltip.setActiveElements([],pos);
        const result={labels,values,fits,notes:$("chart-note").textContent,
            legend:ds.map(d=>pngDataset(d).label),count:ds.length};
        if(spec.bigKey || spec.axisOnce){
            const saved={...chartText}, observer={id:"measureExport",afterDraw(c){
                if(c.canvas!==chart.canvas) result.plotHeight=c.chartArea.height;
            }};
            Chart.register(observer);
            try{
                if(spec.bigKey) Object.assign(chartText,{seriesLabels:"legend",seriesLabelSize:28});
                const blob=await createChartPNG(), image=await createImageBitmap(blob);
                result.size=[image.width,image.height];
                image.close();
            } finally {
                Chart.unregister(observer);
                for(const key of Object.keys(chartText)) delete chartText[key];
                Object.assign(chartText,saved);
            }
        }
        return result;
    }""",spec)
    if not card or not card["fits"] or len(card["labels"])!=card["count"]:
        return "miss", "All hover rows should fit", card
    labels=card["labels"]
    limit=24 if page.viewport_size["width"]<=640 else 46
    if (any(not v or len(v)>limit for v in labels) or
            spec.get("distinct") and len(set(labels))!=len(labels) or
            spec.get("contains") and not all(spec["contains"] in v for v in labels)):
        return "miss", "Keep hover labels concise and distinguishable", card
    if any("%" in v or not v.startswith(spec.get("prefix","")) or not v.endswith(spec.get("suffix",""))
           for v in card["values"]):
        return "miss", "These readings are levels, shares or spreads", card
    if spec.get("omit") and spec["omit"] in card["notes"]:
        return "miss", "Unrelated note in chart and image", card
    if spec.get("axisOnce") and any(v.count("right axis")!=1 for v in card["legend"]):
        return "miss", "The PNG legend should name the axis once", card
    if (spec.get("bigKey") or spec.get("axisOnce")) and (card.get("size")!=[2400,1400] or card.get("plotHeight",0)<540):
        return "miss", "PNG needs enough space for both the key and the plot", card


def check_mobile_hover(page, spec, decimals=None):
    card=page.evaluate("""digits=>{
        const ds=chart.data.datasets, tip=$("chart-tooltip");
        const index=ds[0].data.findLastIndex((_,i)=>ds.every(d=>Number.isFinite(d.data[i])));
        if (index<0) return null;
        const pos=chart.getDatasetMeta(0).data[index].getCenterPoint();
        chart.tooltip.setActiveElements(ds.map((_,datasetIndex)=>({datasetIndex,index})),pos);
        const rows=[...tip.querySelectorAll(".chart-tooltip-row")], box=tip.getBoundingClientRect();
        const result={title:tip.firstElementChild.textContent,labels:rows.map(r=>r.children[1].textContent),
            values:rows.map(r=>r.lastElementChild.textContent),
            expected:digits?.map((n,i)=>{
                const d=ds[i];
                if (!d) return null;
                const fmt=new Intl.NumberFormat("en-US",{minimumFractionDigits:n,maximumFractionDigits:n,
                    useGrouping:false,signDisplay:"negative"});
                return fmt.format(d.rawValues?.[index] ?? d.data[index])+(d.unit==="pp"?" pp":"%");
            }),
            full:chart.tooltip.dataPoints.map(p=>chartTooltipEntry(p,$("rate").value).name),
            accessible:rows.map(r=>r.children[1].getAttribute("aria-label") || r.children[1].textContent),
            singleLine:rows.every(r=>r.offsetHeight<=Math.ceil(parseFloat(getComputedStyle(r).lineHeight))),
            fits:!tip.hidden && box.left>=0 && box.right<=innerWidth && tip.scrollWidth<=tip.clientWidth &&
                rows.length===ds.length};
        chart.tooltip.setActiveElements([],pos);
        return result;
    }""", decimals)
    if not card or not card["fits"] or not all(card["values"]):
        return "miss", "Tooltip should fit in the viewport with all values", card
    if decimals and [v.split(" · ")[0] for v in card["values"]] != card["expected"]:
        return "miss", "Hover readings should use the precision of each plotted rate", card
    if not spec:
        return
    if spec.get("accessibleFullNames") and card["accessible"]!=card["full"]:
        return "miss", "Keep full series names available to assistive technology", card
    if page.viewport_size["width"]<=640 or spec.get("compactDesktop"):
        heading=spec.get("heading")
        if (not card["singleLine"] or sorted(card["labels"])!=sorted(spec["labels"]) or
                heading and (heading not in card["title"] or any(heading in v for v in card["values"]))):
            return "miss", "Use distinct short labels and show common details once", card
        for name,period in zip(spec["labels"],spec.get("periods",[])):
            if not card["values"][card["labels"].index(name)].endswith(" · "+period):
                return "miss", "Mixed rates must stay beside the correct values", card
    elif card["labels"]!=card["full"]:
        return "miss", "Keep full desktop hover labels", card
    if spec.get("labelToggle"):
        toggle=page.locator("#series-label-toggle")
        open_chart_menu(page, "#chart-options")
        expect(toggle).to_be_visible()
        expect(toggle).to_have_text("Label series")
        toggle.click()
        expect(toggle).to_have_attribute("aria-pressed","true")
        page.wait_for_function("seriesLabelInteractions.get(chart)?.boxes.length===selected.length")
        if not page.evaluate("names=>chart.data.datasets.every((d,i)=>d.directLabel===names[i])",spec["labels"]):
            return "miss", "Line and hover labels should agree", card
        toggle.press("Space")
        expect(toggle).to_have_attribute("aria-pressed","false")
        page.keyboard.press("Escape")
        expect(page.locator("#legend")).to_be_visible()


def check_contribution_hover(page, names=None, period="y/y", palette=None, monthly_decimals=2):
    # Activate a real Chart.js tooltip at a date with every category present.
    card = page.evaluate("""digits => {
        const display=new Intl.NumberFormat("en-US",{minimumFractionDigits:digits,maximumFractionDigits:digits,
            useGrouping:false,signDisplay:"negative"});
        const ds=chart.data.datasets;
        const index=ds[0].data.findLastIndex((_,i)=>ds.every(d=>Number.isFinite(d.data[i])));
        if (index<0) return null;
        const tip=document.querySelector('#chart-tooltip');
        const pos=chart.getDatasetMeta(0).data[index].getCenterPoint();
        chart.tooltip.setActiveElements(ds.map((_,datasetIndex)=>({datasetIndex,index})),pos);
        const rows=[...tip.querySelectorAll('.chart-tooltip-row')];
        const result={title:tip.querySelector('strong')?.textContent,
            colors:ds.map((d,i)=>d.type==="bar" ? chart.getDatasetMeta(i).data[index].options.backgroundColor : d.borderColor),
            swatches:rows.map(r=>r.firstChild.style.backgroundColor),
            names:rows.map(r=>r.children[1].textContent),
            values:rows.map(r=>r.lastChild.textContent),
            expected:ds.map(d=>display.format(d.data[index])+(d.unit==="pp"?" pp":"%")),
            fits:!tip.hidden && tip.scrollWidth<=tip.clientWidth && rows.every(r=>
                r.offsetHeight<=Math.ceil(parseFloat(getComputedStyle(r).lineHeight)))};
        chart.tooltip.setActiveElements([],pos);
        return result;
    }""", monthly_decimals if period=="m/m" else 1)
    if (not card or not card["fits"] or not card["title"].endswith(" · "+period)
            or card["values"] != card["expected"]
            or any(not n or len(n)>18 or "contribution" in n.lower() for n in card["names"])
            or (names and sorted(names) != sorted(card["names"]))):
        return "miss", "Incorrect or verbose contribution hover", card
    if palette:
        swatches = ["rgb" + str(tuple(bytes.fromhex(color[1:]))) for color in palette]
        if card["colors"] != palette or card["swatches"] != swatches:
            return "miss", "Wrong inflation chart or hover colors", card


def open_series_controls(page):
    edit = page.locator('#edit-series[aria-expanded="false"]')
    if page.viewport_size["width"]<=640 and edit.count() and not edit.evaluate("el=>el.hidden"):
        open_chart_menu(page, "#chart-options")
    if edit.is_visible():
        edit.click()


def check_stacked_inflation_edits(page, edit):
    if edit == "quarter":
        for rate, command, control, value in [
            ("quarter", "make all series quarter over quarter", "basket", "Core"),
            ("quarterAnnualized", "make all series annualized quarter over quarter", "index", "CPI"),
        ]:
            page.evaluate(SNAPSHOT, command)
            if page.locator("#contribution-rate").input_value() != rate:
                return f"Could not select {rate} growth for contributions"
            page.locator("#contribution-" + control).select_option(value)
            page.wait_for_function("!$('contribution-index').disabled")
            if not page.evaluate("""([rate,control,value]) => $('contribution-'+control).value===value &&
                $('contribution-rate').value===rate && chart.data.datasets.every(d=>
                    d.economicRate===rate && d.data.some(Number.isFinite))""", [rate, control, value]):
                return f"Changing the contribution {control} lost {rate} growth"
        follows_latest = page.evaluate("captureChartEdit().range.followLatest")
        page.locator("#contribution-rate").select_option("monthly")
        if follows_latest and not page.evaluate("$('end').value===latest()"):
            return "Returning to monthly contributions left the date at the last quarter-end"
        return
    page.evaluate(SNAPSHOT, "add core CPI year over year")
    if not page.evaluate("selected.includes('core_cpi')"):
        return "Could not add Core CPI to the inflation stack"
    if edit == "reloadComparison":
        page.select_option("#contribution-index", "CPI")
        page.wait_for_function("!$('contribution-index').disabled")
        page.select_option("#contribution-basket", "Core")
        page.wait_for_function("!$('contribution-basket').disabled")
        if not page.evaluate("""selected.includes('core_cpi') && $('contribution-rate').value==='year' &&
                chart.data.datasets.filter(d=>d.seriesId==='core_cpi').length===1"""):
            return "The Core CPI comparison should coincide with the annual total"
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])", timeout=20_000)
        page.select_option("#contribution-rate", "monthly")
        if not page.evaluate("""()=>{
            const lines=chart.data.datasets.filter(d=>d.seriesId==='core_cpi' && d.type==='line');
            const source=data.series.find(s=>s.id==='core_cpi').rates;
            return lines.length===2 && ['year','monthly'].every(rate=>lines.some(d=>
                d.economicRate===rate && d.data.some(Number.isFinite) &&
                visibleDates().every(({i},k)=>d.data[k]===source[rate][i])));
        }"""):
            return "Reload lost the independent annual Core CPI comparison when switching to monthly"
        return
    if edit == "rate":
        open_series_controls(page)
        page.locator("#legend .stack-handle").first.press("ArrowDown")
        page.locator("#legend .remove-series").first.click()
        page.wait_for_function("!selected.includes('headline')")
        before = page.evaluate("stackedChartDatasets().map(d=>d.seriesId)")
        page.locator("#contribution-rate").select_option("monthly")
    else:
        page.locator("#contribution-index").select_option("CPI")
    page.wait_for_function("!$('contribution-index').disabled")
    if edit == "rate":
        if not page.evaluate("""ids => contributionStack?.manualOrder && !selected.includes('headline') &&
            stackedChartDatasets().map(d=>d.seriesId).join()===ids.join() &&
            stackedChartDatasets().every(d=>d.economicRate==='monthly')""", before):
            return "Rate change reset the manual stack order, restored the total or missed bars"
    else:
        total = "timing_cpiheadline_total" if edit == "timing" else "cpi"
        if not page.evaluate("id=>selected.includes(id)", total):
            return "The inflation stack did not switch to CPI"
    if not page.evaluate("""chart.data.datasets.some(d=>d.seriesId==='core_cpi' &&
        d.economicRate==='year' && d.type==='line' && d.data.some(Number.isFinite))"""):
        return "An inflation stack control lost the independent Core CPI comparison"


def check_stack_drag(page):
    open_series_controls(page)
    snapshot = """() => ({
        legend: [...document.querySelectorAll('#legend [data-stack-id]')].map(c=>c.dataset.stackId),
        stack: stackedChartDatasets().map(d=>d.seriesId).reverse(),
        lines: chart.data.datasets.filter(d=>d.stack!=='contributions').map(d=>d.seriesId),
        dates: [document.querySelector('#start').value, document.querySelector('#end').value],
        series: Object.fromEntries(chart.data.datasets.map(d=>[d.seriesId,[d.borderColor,d.data]]))
    })"""
    before = page.evaluate(snapshot)
    ids = before["stack"]
    if len(ids) < 2 or ids != before["legend"]:
        return "Legend does not follow the positive stack"
    page.locator("#legend").scroll_into_view_if_needed()
    handles = page.locator("#legend .stack-handle")
    def center(handle):
        box = handle.bounding_box()
        return {"x": box["x"] + box["width"]/2, "y": box["y"] + box["height"]/2}
    first, last = center(handles.first), center(handles.last)
    if page.viewport_size["width"] <= 640:
        session = page.context.new_cdp_session(page)
        try:
            for kind, points in [("touchStart", [first]), ("touchMove", [last]), ("touchEnd", [])]:
                session.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": points})
        finally:
            session.detach()
    else:
        page.mouse.move(**first)
        page.mouse.down()
        page.mouse.move(**last, steps=6)
        page.mouse.up()
    moved = ids[1:] + ids[:1]
    if page.evaluate(snapshot) != dict(before, stack=moved, legend=moved):
        return "Drag did not preserve data, colors, dates and total while moving the top component"
    page.evaluate("async () => await undoChartEdit()")
    if page.evaluate(snapshot) != before:
        return "Undo did not restore the contribution chart"
    handles.first.press("ArrowDown")
    shifted = [ids[1], ids[0], *ids[2:]]
    if page.evaluate(snapshot) != dict(before, stack=shifted, legend=shifted):
        return "Arrow key did not move the contribution"
    page.get_by_role("button", name="Reset order", exact=True).click(timeout=4000)
    if page.evaluate(snapshot) != before:
        return "Reset did not restore the default contribution order"


def check_phone_basket(page, size):
    viewport = page.viewport_size
    try:
        page.set_viewport_size(size)
        page.evaluate("window.scrollTo(0,0)")
        menu = page.locator("#menu-interactive")
        open_genie_menu(page, menu)
        if not menu.evaluate("""menu=>{
            const panel=menu.querySelector(".command-tools-panel").getBoundingClientRect();
            const buttons=[...menu.querySelectorAll(".topic-toggle")];
            return buttons.length===4 && buttons.every(button=>{
                const r=button.getBoundingClientRect();
                const expected=button.getAttribute("aria-controls")==="topic-inflation";
                return button.getAttribute("aria-expanded")===String(expected) && r.height>=44 &&
                    r.top>=Math.max(0,panel.top) && r.bottom<=Math.min(innerHeight,panel.bottom);
            });
        }"""):
            return "All four headings should fit and Inflation should stay expanded on reopening"
        for topic in ("topic-markets", "topic-activity", "topic-labor"):
            toggle = menu.locator(f'[aria-controls="{topic}"]')
            toggle.click()
            if (toggle.get_attribute("aria-expanded")!="true" or not menu.locator("#"+topic).is_visible()
                    or menu.locator(".topic-charts:visible").count()!=1):
                return "Only the chosen chart topic should expand"
        menu.locator("summary").click()
        page.locator("#basket-choices summary").click()
        # Common exclusions fit without scrolling. Expand Goods to exercise the long list.
        page.locator('#basket-tree [data-branch="2"]').click()
        if not page.locator("#basket-tree").evaluate("""tree=>{
            const done=document.querySelector("#basket-done");
            const before=done.getBoundingClientRect();
            tree.scrollTop=tree.scrollHeight;
            const after=done.getBoundingClientRect();
            return tree.clientHeight>=100 && tree.scrollTop>0 && before.top===after.top &&
                after.top>=tree.getBoundingClientRect().bottom && after.bottom<=innerHeight &&
                document.elementFromPoint(after.x+after.width/2,after.y+after.height/2)===done;
        }"""):
            return "Done must stay visible and tappable while the category list scrolls"
        page.locator("#basket-done").click()
        if not page.evaluate("""!$('basket-choices').open && $('basket-compact')===document.activeElement &&
                $('basket-compact').textContent==='Edit basket'"""):
            return "Done should close the categories and focus Edit basket"
    finally:
        page.set_viewport_size(viewport)


def edit_inflation_rate(page, rate, name=None):
    open_series_controls(page)
    chips = page.locator("#legend .series-choice")
    if name:
        chips = chips.filter(has=page.get_by_text(name, exact=True))
    chips.first.locator(".series-options").click(timeout=5000)
    page.locator("#series-editor .series-rate").select_option(rate)
    page.locator("#series-editor").get_by_role("button", name="Done").click()


def inflation_range_matches(page, years):
    return page.evaluate("""years=>{
        const end=latest(), start=String(Number(end.slice(0,4))-Number(years))+end.slice(4);
        return $("end").value===end && $("start").value===start &&
            document.querySelector('[data-years][aria-pressed="true"]')?.dataset.years===years;
    }""", years)


def check_published_pce_basket_rate(page, rate, *, reopen=False):
    # Excluding all goods yields a directly published series with its own legend editor.
    page.locator("#basket-choices summary").click()
    page.locator('#basket-tree input[value="2"]').check()
    page.wait_for_function("!$('inflation-builder').busy && selected[0]==='pce_detail_price_150'")
    page.locator("#basket-done").click()
    set_basket_headline(page)
    page.wait_for_function("!$('inflation-builder').busy && chart.data.datasets.length===2")
    if reopen:
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])",timeout=20000)
        if not page.locator("#inflation-builder").is_visible() or not page.locator("#basket-original").is_checked():
            return "Reload dropped the published PCE basket or its headline comparison"
    page.locator("#legend .series-options").first.click()
    editor = page.locator('#series-editor [data-rate-series="pce_detail_price_150"]')
    editor.select_option(rate)
    if not page.evaluate("""rate=>{
        const lines=chart.data.datasets;
        return $('basket-rate').value===rate && lines.length===2 &&
          ['headline','pce_detail_price_150'].every(id=>{
            const line=lines.find(d=>d.seriesId===id), values=data.series.find(s=>s.id===id).rates[rate];
            return line?.economicRate===rate && line.data.some(Number.isFinite) &&
              line.data.every((v,i)=>v===values[data.dates.indexOf(chart.data.labels[i])]);
          });
    }""", rate):
        return "Published PCE basket and headline comparison must follow the same legend rate"
    if editor.locator('option[value="level"]').count():
        return "Custom inflation offers index levels that its rate control cannot represent"


def check_stack_edit_sweep(page, mode):
    ev=page.evaluate
    def edit(command):
        return ev(SNAPSHOT, command)
    def select(field,value):
        page.locator("#contribution-"+field).select_option(value)
        page.wait_for_function("!$('contribution-index').disabled")
    def undo():
        ev("async()=>await undoChartEdit()")
    rows="chart.data.datasets.map(d=>[d.seriesId,d.type,d.borderColor])"
    if mode == "breadth":
        initial = ev(rows)
        for command, position in [("remove the second bar", 1), ("remove the last bar", 5)]:
            result = edit(command)
            assert not result.get("error") and "PCE inflation breadth" in result["title"], result.get("error")
            assert [r[0] for r in ev(rows)] == [r[0] for j, r in enumerate(initial) if j != position]
            assert ev("async()=> (await createChartPNG()).size > 0")
            undo()
            assert ev(rows) == initial and page.locator("#band-index").is_visible()
        return
    select("index","CPI")
    select("basket","Core")
    if mode=="typed":
        initial=ev(rows)
        first=next(row[0] for row in initial if row[1]=="bar")
        edit("make the first bar purple")
        expected=[[i,t,"#6974a0" if i==first else c] for i,t,c in initial]
        assert ev(rows)==expected, ("wrong bar colored",ev(rows))
        undo()
        assert ev(rows)==initial
        edit("make the second line dashed")
        assert ev(rows)==initial, "nonexistent second line mutated a bar"
        edit("remove the first bar")
        assert ev("selected.includes("+repr(initial[0][0])+") && !selected.includes("+repr(first)+")")
        undo()
        assert ev(rows)==initial
    elif mode=="reference":
        edit("add a horizontal line at 2%")
        visible="""chart.data.datasets.some(d=>d.isAnalysis && d.seriesId===selected[0] &&
            d.data.some(v=>v===2) && d.data.every(v=>v==null||v===2))"""
        assert ev(visible), "setup did not show 2% reference"
        select("index","PCE")
        assert ev(visible), "index dropped reference"
        select("basket","Headline")
        assert ev(visible), "measure dropped reference"
        undo()
        assert ev(visible) and ev("$('contribution-basket').value==='Core'")
    elif mode=="order":
        edit("reverse the stack")
        edit("make the first line purple")
        state="chart.data.datasets.map(d=>[d.seriesId.split('_').at(-1),d.borderColor])"
        before=ev(state)
        assert [x[0] for x in before]==["total","10","7","4","1"] and before[0][1]=="#6974a0"
        select("basket","Headline")
        assert ev(state)==before, "measure reset horizon order or colors"
        select("index","PCE")
        assert ev(state)==before
        undo()
        assert ev(state)==before


def check_goods_stack(page, family, labels):
    set_stack_average(page)
    for rate in ("monthly", "three", "year"):
        page.select_option("#contribution-rate", rate, timeout=5000)
        page.wait_for_function("!document.querySelector('#contribution-rate').disabled")
        actual = page.evaluate("""rate=>{
            const bars=chart.data.datasets.filter(d=>d.stack==='contributions').reverse();
            if (chart.data.stackAverage?.rows.length!==4 ||
                bars.some(d=>d.economicRate!==rate || !d.data.some(Number.isFinite)) ||
                document.documentElement.scrollWidth>innerWidth) return null;
            return bars.map(d=>d.directLabel);
        }""", rate)
        if actual != labels:
            return "miss", "Incorrect goods labels, order, or comparison", [family, rate, actual]
    set_stack_average(page, checked=False)
    page.locator(".slideshow-launch:visible").click()
    dialog = page.locator("#chart-slideshow[open]")
    dialog.locator("#ic-columns path").first.wait_for(timeout=15000)
    dialog.locator("#ic-play").click()
    names = dialog.locator("#ic-mobile .ic-pair span, svg text").all_text_contents()
    fills = dialog.locator("#ic-columns path").evaluate_all("els=>els.map(e=>e.getAttribute('fill'))")
    if any(label not in names for label in labels) or fills != ["#ffc428", "#2d5c86", "#79c8e3", "#505050"]:
        return "miss", "Incorrect goods slideshow", [family, names, fills]
    dialog.locator("#ic-exit").click()
    dialog.wait_for(state="detached")


def check_official_totals(page, spec):
    def select(field, value):
        page.select_option("#" + field, value)
        page.wait_for_function("id => !document.getElementById(id).disabled", arg=field)

    set_stack_average(page)
    start = spec.get("switchFrom", spec["start"])
    if start > page.evaluate("chart.data.stackAverage.to"):
        pick_stack_month(page, "to", spec["end"])
        pick_stack_month(page, "from", start)
    else:
        pick_stack_month(page, "from", start)
        pick_stack_month(page, "to", spec["end"])
    if spec["mode"] == "breadth":
        select("band-index", ("core_" if spec["basket"] == "Core" else "") + spec["index"].lower())
        if "switchFrom" in spec:
            if not page.evaluate("""date=>chart.data.stackAverage?.from===date &&
                    !$("stack-notice").hidden""", spec["firstAvailable"]):
                return "A partial comparison should identify the first available CPI month"
            open_stack_options(page)
            expect(page.locator("#stack-notice")).to_be_visible()
            pick_stack_month(page, "from", spec["start"])
        if page.is_visible("#band-weight"):
            return "Unexpected contribution weight selector"
        choices = None, ["weighted"]
    else:
        select("contribution-index", spec["index"])
        select("contribution-basket", spec["basket"])
        choices = "contribution-rate", spec["rates"]
    field, options = choices
    for option in options:
        if field:
            select(field, option)
        rate = "year" if spec["mode"] == "breadth" else option
        problem = page.evaluate("""async ([spec,rate])=>{
            const model=chart.data.stackAverage, bars=stackedChartDatasets();
            // The breadth view only fetches its six bands. Load the independent reference for this assertion.
            await DashboardData.ensure(data,[spec.target]);
            const target=data.series.find(s=>s.id===spec.target).rates[rate];
            if (!target.some(Number.isFinite)) return "No published reference data for "+spec.target;
            const close=(a,b)=>Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b)<1e-8;
            if(!model || model.from!==spec.start || model.to!==spec.end ||
               model.rows.length!==bars.length || bars.length<(spec.parts || 3)) return "Missing comparison or incorrect dates";
            const series=bars.map(d=>data.series.find(s=>s.id===d.seriesId));
            const basis=spec.basis;
            if (!series.every(s=>s.definition.includes(basis))) return "Missing contribution method: "+basis;
            const history=bars.map((d,i)=>series[i].rates[d.economicRate]);
            const split=spec.parts || (spec.mode==="breadth" ? 6 : spec.basket==="Core" ? 3 : 5);
            if (bars.length!==split) return "Wrong breakdown";
            for(const [i,date] of data.dates.entries()){
                const parts=history.map(values=>values[i]);
                if(parts.every(x=>x==null)) continue;
                if(!parts.every(Number.isFinite) || !close(parts.reduce((a,b)=>a+b,0), target[i]))
                    return "Historical total differs from "+spec.target+" ("+rate+") in "+date;
            }
            const plotted=chartSeries();
            const csv=chartCSVRows(plotted,visibleDates(),$("rate").value,false);
            const columns=bars.map(d=>1+plotted.findIndex(s=>s.id===d.seriesId));
            for(const [i,date] of chart.data.labels.entries()){
                const values=bars.map(d=>d.data[i]);
                if(csv[i+1]?.[0]!==date || values.some((v,j)=>csv[i+1][columns[j]]!==(v??"")))
                    return "Exported contributions differ from the chart in "+date;
                if(values.every(x=>x==null)) continue;
                if (!values.every(Number.isFinite) || !close(values.reduce((a,b)=>a+b,0),target[data.dates.indexOf(date)]))
                    return "Plotted total differs from "+spec.target+" ("+rate+") in "+date;
            }
            const official=target.filter((x,i)=>Number.isFinite(x) && data.dates[i]>=spec.start && data.dates[i]<=spec.end);
            if(model.count!==official.length || !close(model.rows.reduce((s,r)=>s+r.average,0),
                    official.reduce((a,b)=>a+b,0)/official.length)) return "Average differs from "+spec.target+" ("+rate+")";
            if(!close(model.rows.reduce((s,r)=>s+r.latest,0),target[data.dates.indexOf(model.date)]))
                return "Latest stack differs from "+spec.target+" ("+rate+")";
        }""", [spec, rate])
        if problem:
            return problem


def series_signature(page):
    return page.evaluate("[selected,$('start').value,$('end').value,chartText.title,chart.data.datasets[0].borderColor]")


def open_taylor_calculator(page):
    menu=page.locator("#menu-calculators")
    open_genie_menu(page, menu)
    menu.get_by_role("button", name="Taylor rule calculator", exact=True).click()
    page.wait_for_function("() => !$('chart-command').readOnly && !!$('taylor')")


def select_treasury_view(page, mode):
    page.locator("#treasury-view").select_option(mode)
    page.wait_for_function("""mode=>treasuryCurveQuery?.mode===mode && !$("treasury-view").disabled &&
        $("treasury-view").value===mode && treasuryCurveChart.canvas.offsetWidth>0""",arg=mode)


def open_path_dates(page, *, single=False):
    button=page.locator("#path-compare")
    if button.get_attribute("aria-expanded")!="true":
        button.click()
    expect(page.locator("#path-dates")).to_be_visible()
    if single:
        # Exercise the one-comparison layout by removing the six-month default.
        page.locator("#path-dates span button").nth(1).click()
        page.wait_for_function("!$('path-dates').inert && $('path-dates').querySelectorAll('input').length===1")


def treasury_end_labels(page, expected):
    # Check the actual canvas text and positions, including coincident yields.
    visible_labels="""expected=>{
        const plot=treasuryCurveChart, ctx=plot.ctx, original=ctx.fillText, labels=[];
        ctx.fillText=function(text,x,y,...rest) {
            if (expected.includes(text)) labels.push({text,x,y,right:x+this.measureText(text).width});
            return original.call(this,text,x,y,...rest);
        };
        try { plot.draw(); } finally { ctx.fillText=original; }
        return !plot.legend.options.display && labels.length===expected.length &&
            expected.every(text=>labels.some(p=>p.text===text)) &&
            labels.every((p,i)=>p.x>plot.chartArea.right && p.right<=plot.width &&
                p.y>=plot.chartArea.top && p.y<=plot.chartArea.bottom &&
                labels.slice(i+1).every(q=>Math.abs(q.y-p.y)>=14));
    }"""
    return page.evaluate(visible_labels,expected)


def check_treasury_switch(page, case):
    toggle=page.locator("#curve-labels")
    if not page.locator("#treasury-view-controls.interactive-controls > label > select#treasury-view").is_visible():
        return "Missing shared interactive view selector"
    if not toggle.is_checked() or not treasury_end_labels(page,case["curveEndLabels"]):
        return "Expected short, separated labels at the ends of the three Treasury curves"
    grouped=case.get("groupCurveLabels") and page.locator("#genie-ask").is_visible()
    if grouped:
        expect(page.locator("#chart-history-options #curve-labels")).to_have_count(1)
        expect(page.locator("#chart-history-options #path-labels")).to_have_count(0)
    click_chart_action(page, "#curve-labels")
    if toggle.is_checked() or not page.evaluate("""expected=>treasuryCurveChart.legend.options.display &&
        treasuryCurveChart.legend.legendItems.map(i=>i.text).join()===expected.join()""",case["defaultCurveLabels"]):
        return "Turning off curve labels should restore the legend"
    help_button=page.locator("#treasury-view-help")
    note=page.locator("#treasury-view-note")
    if note.is_visible() or help_button.get_attribute("aria-expanded")!="false":
        return "Treasury help should start collapsed"
    help_button.click()
    if not note.is_visible() or any(word not in note.inner_text() for word in ("maturity","term premium","13–24")):
        return "Treasury comparison help missing"
    help_button.press("Escape")
    if note.is_visible() or help_button.get_attribute("aria-expanded")!="false":
        return "Treasury help did not close"
    palette="treasuryCurveChart.data.datasets.slice(0,3).map(d=>d.borderColor)"
    colors=page.evaluate(palette)
    select_treasury_view(page,"impliedPath")
    if grouped:
        expect(page.locator("#chart-history-options #path-labels")).to_have_count(1)
        expect(page.locator("#chart-history-options #curve-labels")).to_have_count(0)
    if toggle.is_visible() or not page.locator("#path-labels").is_checked():
        return "Only the rate path label switch should be visible"
    if case.get("matchCurveColors") and (len(set(colors))!=3 or colors!=page.evaluate(palette)):
        return "The same lookback should have the same color in both Treasury views"
    if (page.locator("#path-dates").is_visible() or not page.locator("#path-compare").is_visible()
            or page.locator("#path-styles button").all_text_contents()!=["Latest","1 mo ago","6 mo ago","Fed funds"]):
        return "Wrong rate path defaults or expanded toolbar"
    open_path_dates(page)
    if not page.locator('#treasury-curve-source a[href*="newyorkfed"]').count():
        return "Missing path controls or source"
    page.evaluate(SNAPSHOT,"compare with 2025-06-13")
    if not page.evaluate("treasuryCurveChart.data.datasets.some(d=>d.label==='2025-06-13')"):
        return "Implied path lost the selected comparison"
    select_treasury_view(page,"nominal")
    if toggle.is_checked() or not page.evaluate("treasuryCurveChart.legend.options.display"):
        return "Switching views lost the Treasury label preference"
    click_chart_action(page, "#curve-labels")
    if not treasury_end_labels(page,case["curveEndLabels"]):
        return "Turning curve labels back on failed"
    if page.locator("#path-dates").is_visible() or not page.locator('#treasury-curve-source a[href*="home.treasury"]').count():
        return "Curve has the wrong controls or source"
    select_treasury_view(page,"impliedPath")
    if not page.evaluate("treasuryCurveChart.data.datasets.some(d=>d.label==='2025-06-13')"):
        return "Changing views reset the comparison"
    select_treasury_view(page,"nominal")
    for text,enabled in [("hide line labels",False),("show labels",True)]:
        result=page.evaluate(SNAPSHOT,text)
        if result["error"] or toggle.is_checked()!=enabled or page.evaluate("treasuryCurveChart.legend.options.display")==enabled:
            return "Curve labels did not follow "+text
    if page.evaluate("document.documentElement.scrollWidth>innerWidth+1"):
        return "Treasury dropdown overflow"


def check_tool_transitions(page, spec, initial):
    """Each menu entry must work after every other tool, including a repeated choice."""
    if initial[0]!=spec["returnTo"] or initial[3:]!=[spec["title"],spec["color"]]:
        return "Unexpected starting series "+str(initial)
    if spec.get("reload"):
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])",timeout=20000)
    return page.evaluate("""async ([spec,initial])=>{
        const controls={
            gdp:"activity-tools",imports:"activity-tools",budget:"activity-tools",
            expectations:"expectations-month","fomc-tone":"fomc-release",
            inflation:"contribution-basket","inflation-timing":"contribution-basket","inflation-bands":"band-index",
            "custom-inflation":"basket-rate",waterfall:"waterfall-measure",trend:"trend-category",
            "job-flows":"fd-month","labor-outcomes":"labor-measure","cyclical-pce":"cyclical-pce",path:"treasury-curve-canvas",oil:"oil-months"
        };
        const visible=el=>!!el?.getBoundingClientRect().width;
        async function settle(test) {
            for(let i=0;i<120 && !test();i++) await new Promise(r=>setTimeout(r,20));
            return test();
        }
        const open=key=>runChartCommand("",{action:"preset",key});
        const phone=matchMedia("(max-width: 640px), (max-width: 960px) and (max-height: 500px) and (pointer: coarse)").matches;
        const panel=document.querySelector(".chart-commands"), ask=$("genie-ask");
        const run=panel.querySelector('form button[type="submit"]');
        // Repeat the affected transition with a new snapshot arriving during hydration.
        // Keep every original route and its return-to-series assertions.
        async function openDuringRefresh(key) {
            const load=loadChartSeries;
            let fresh, reads=0;
            try {
                loadChartSeries=async (snapshot,ids)=>{
                    const active=await load(snapshot,ids);
                    if (++reads===1) {
                        fresh=data={...data,series:[...data.series]};
                    } else if (snapshot!==fresh) throw Error("Used an outdated catalog");
                    return active;
                };
                const outcome=await open(key);
                if (outcome?.error) return outcome;
                if (reads!==2 || data!==fresh) return {error:"Expected one fresh contribution lookup"};
                return outcome;
            } finally {
                loadChartSeries=load;
            }
        }
        const activity={
            gdp:()=>selected.includes("real_gdp") && stackedChartDatasets().length===4,
            imports:()=>selected.join()==="ai_sensitive_imports",
            budget:()=>selected.length===3 && selected.includes("projection_sep_gdp") &&
                selected.every(id=>data.series.find(s=>s.id===id)?.projection_vintage),
        };
        const shortcuts={
            histogram:()=>briefingView?.model.kind==="unemploymentHistogram"
        };
        const matches=key=>activity[key] ? visible($("activity-tools")) && $("activity-tools").dataset.tool===key && activity[key]() :
            shortcuts[key] ? shortcuts[key]() : key==="forecast" ?
            briefingView?.model.kind==="spfOutlook" && visible(document.querySelector(
                '#expectations-tools [data-expect-view="forecast"][aria-pressed="true"]')) : visible($(controls[key]));
        const tools=spec.next.filter(key=>!shortcuts[key]);
        const refresh=spec.refreshDuring ? tools.length : -1;
        if (spec.refreshDuring) tools.push(spec.refreshDuring);
        const routes=tools.concat(spec.next.filter(key=>shortcuts[key]));
        for(const [i,key] of routes.entries()) {
            const route=spec.first+" then "+key+(i===refresh?" during refresh":"");
            if (i && (await open(spec.first))?.error) return "Could not reopen "+spec.first;
            if (!matches(spec.first)) return "Missing original control before "+route;
            const result=i===refresh ? await openDuringRefresh(key) : await open(key);
            if (result?.error) return route+" failed: "+result.error;
            const shown=[...new Set(Object.values(controls))].filter(id=>visible($(id)));
            if (visible($("expectations-note"))!==(key==="expectations"))
                return "Incorrect survey footnote after "+route;
            if (!matches(key) || shown.join()!==(controls[key] || "") || (key==="inflation-timing")!==visible($("timing-key")))
                return route+" showed "+shown.join();
            const target=key==="path"?"treasury-curve-canvas":key==="job-flows"?"fd-chart":"chart";
            if (!await settle(()=>visible($(target))) || document.documentElement.scrollWidth>innerWidth+1)
                return route+" has a missing plot or horizontal overflow";
            if (shortcuts[key]) {
                if (!visible($("chart-command")) || !visible(run) || !visible($("menu-interactive")))
                    return route+" did not allow editing or choosing another chart";
                continue;
            }
            const exits=["return-to-series","briefing-exit","treasury-curve-close"].map($)
                .filter(el=>visible(el) && el.textContent==="Back to time series");
            if (phone) {
                if (panel.dataset.mobileSection!=="charts" || !visible($("mobile-chart-title")) ||
                    visible($("chart-command")) || visible(run))
                    return route+" did not switch to the interactive chart layout";
                if (!visible(ask) || ask.disabled || exits.length)
                    return route+" needs Ask Genie as its only return to time series";
            } else if (exits.length!==1) return route+" has "+exits.length+" return actions";
            const exit=phone ? ask : exits[0];
            exit.click();
            if ($("return-to-series").disabled && !(phone ? panel.getAttribute("aria-busy")==="true" : exit.disabled))
                return route+" allows a second return while restoring the first";
            if (!await settle(()=>!$("return-to-series").disabled && !historyBusy && !pendingChartLoad() && visible($("chart")) &&
                (!phone || (!panel.hasAttribute("aria-busy") && panel.dataset.mobileSection==="ask" && !visible($("mobile-chart-title")) &&
                    visible($("chart-command")) && visible(run)))))
                return route+" did not finish returning";
            const restored=[selected,$("start").value,$("end").value,chartText.title,chart.data.datasets[0].borderColor];
            if (shortcuts[spec.first]) {
                if (spec.first!=="histogram" && !matches(spec.first)) return route+" lost the starting series";
                if (Object.values(controls).some(id=>visible($(id)))) return route+" left controls behind";
                continue;
            }
            if (JSON.stringify(restored)!==JSON.stringify(initial) || Object.values(controls).some(id=>visible($(id))))
                return route+" returned to "+JSON.stringify(restored)+" instead of "+JSON.stringify(initial);
        }
    }""",[spec,initial])


def check_chart_name(page, spec):
    for years in ("5", "1"):
        page.locator(f'[data-years="{years}"]').first.click()
        label=page.locator("#chart").get_attribute("aria-label") or ""
        required=page.evaluate("""()=>[chartTitle(),chartDateLabel(chart.data.labels[0]),
            chartDateLabel(chart.data.labels.at(-1)),...chart.data.datasets.map(d=>d.label)]""")
        if spec.lower() not in label.lower() or any(x not in label for x in required):
            return f"Screen reader name out of date after {years}Y: {label}"
        if ("CSV" in label)==page.locator("#csv").is_disabled():
            return "The chart description contradicts CSV availability"


def measure_control(page, key):
    return page.locator("#"+key+(" input:checked" if key=="flow-measure" else ""))


def choose_measure(page, key, value):
    if key=="flow-measure":
        page.locator(f'#flow-measure input[value="{value}"]').check()
    else:
        page.select_option("#"+key,value)


def check_control_parity(page, spec):
    if view := spec.get("expectView"):
        button = page.locator(f'#expectations-tools [data-expect-view="{view}"]')
        button.click()
        expect(button).to_have_attribute("aria-pressed", "true")
        expect(page.locator("#"+spec["expect"])).to_be_visible()
    before=page.evaluate("""()=>JSON.stringify((treasuryCurveChart||chart).data.datasets.map(d=>[d.label,d.data]))""")
    for step, command in enumerate(spec["commands"]):
        reveal_command_box(page)
        field=page.locator("#chart-command")
        field.fill(command)
        field.press("Enter")
        page.wait_for_function("""() => !$('chart-command').readOnly && (!$('chart-command').value ||
            document.querySelector('.chart-commands .command-result').textContent.includes("12-month inflation only"))""",timeout=PRESET_COMMAND_TIMEOUT_MS)
        if spec.get("refuse"):
            if spec["refuse"] not in page.locator(".chart-commands .command-result").inner_text():
                return "Did not explain why the rate is unavailable"
        elif field.input_value():
            return "Control edit failed "+command+" "+page.locator(".chart-commands .command-result").inner_text()
        if step == 0 and spec.get("firstComparison"):
            if page.evaluate("()=>[briefingView.model.from,briefingView.model.to]") != spec["firstComparison"]:
                return "The first end-date edit did not preserve the one-year comparison"
    return page.evaluate("""async ([spec,before])=>{
        const result=document.querySelector(".chart-commands .command-result").textContent;
        const plots=(treasuryCurveChart||chart).data.datasets;
        const values=()=>JSON.stringify(chart.data.datasets.map(d=>d.data));
        if (spec.unchanged && before!==JSON.stringify(plots.map(d=>[d.label,d.data])))
            return "Unexpected edit of the plot after "+spec.commands;
        const control=spec.expect==="flow-measure" ? $("flow-measure").querySelector(":checked") : $(spec.expect);
        if (spec.checkHistoryRange) {
            const pressed=control.querySelectorAll("button[data-expect-years][aria-pressed=true]");
            if (pressed.length!==1 || !pressed[0].getBoundingClientRect().width ||
                pressed[0].disabled || pressed[0].dataset.expectYears!==spec.value)
                return "Expected exactly one visible, active "+spec.value+"-year History button";
            const {model,command,engine}=briefingView;
            if (model.view!=="history" || model.window!==spec.value || command.expectYears!==spec.value)
                return "The typed range did not update the selected History window";
            const end=model.calendar.at(-1), start=(Number(end.slice(0,4))-Number(spec.value))+end.slice(4);
            const months=model.calendar.filter(d=>d>=start);
            if (months[0]!==start || chart.data.labels.join()!==months.join() ||
                engine.csvRows(model).slice(1).map(row=>row[0]).join()!==months.join())
                return "The History plot and CSV must both cover the requested years through the latest month";
        } else if (spec.expect && (!control?.getBoundingClientRect().width || control.value!==spec.value))
            return spec.expect+" expected "+spec.value+", got "+control?.value+" "+result;
        if (spec.series && plots.length!==spec.series || spec.units && plots.some(d=>d.unit!==spec.units))
            return "Unexpected lines "+plots.map(d=>[d.label,d.unit]);
        if (spec.reconcile) {
            const i=plots[0].data.findLastIndex(Number.isFinite);
            const total=plots.slice(1).reduce((sum,d)=>sum+d.data[i],0);
            if (i<0 || Math.abs(total-plots[0].data[i])>1e-7) return "Stack does not reconcile";
        }
        if (spec.start && $("start").value!==spec.start) return "Rate edit changed the range";
        if (spec.exclusions) {
            const {family,sets}=$("inflation-builder").historyState();
            if (sets[family].join()!==spec.exclusions.join()) return "Wrong exclusions "+sets[family];
            const actual=values(), menu=$("basket-rate");
            for (const value of ["year",spec.value]) {menu.value=value; await menu.onchange();}
            if (values()!==actual) return "Typed rate differs from dropdown";
        }
        if (spec.addedMonth && !briefingView?.model.curves.some(c=>c.asOf.startsWith(spec.addedMonth)))
            return "Comparison month missing";
        if (spec.from && (briefingView?.model.from!==spec.from || briefingView?.model.to!==spec.to))
            return "Comparison period differs from request";
    }""",[spec,before])


def add_basket_comparison(page):
    page.locator("#basket-choices summary").click()
    page.locator('#basket-tree input[value="375"]').first.click()
    page.wait_for_function("!$('inflation-builder').busy && $('basket-chips').children.length")
    page.locator("#basket-done").click()
    set_basket_headline(page)
    page.wait_for_function("!$('inflation-builder').busy && chart.data.datasets.length===2")


def check_presentation(page, spec, groups=None):
    if spec.startswith("png-"):
        if spec=="png-count":
            choose_measure(page,"flow-measure","count")
            page.wait_for_function("!$('flow-measure').disabled")
        elif spec=="png-rate":
            page.locator("#labor-measure").select_option("unemployment")
            page.wait_for_function("!$('labor-measure').disabled")
        return page.evaluate(r"""async ()=>{
            let result="No exported chart";
            const check={id:"checkPng",afterDraw(c) {
                if (c===chart) return;
                const {legendHeight,datasets}=c.data;
                result=(!legendHeight || legendHeight>c.chartArea.top)?"Legend overlaps data":
                    datasets.some(d=>/% Percent|thousands Thousands/i.test(d.label))?"Repeated units":null;
            }};
            Chart.register(check);
            try {await createChartPNG();return result;} finally {Chart.unregister(check);}
        }""")
    if spec=="tooltip-percent":
        add_basket_comparison(page)
        reopen_basket_editor(page)
        page.locator("#basket-rate").select_option("annualized")
        page.wait_for_function("!$('inflation-builder').busy")
        return page.evaluate("""()=>{for(const dataset of chart.data.datasets) {
            const dataIndex=dataset.data.findLastIndex(Number.isFinite);
            const {reading}=chartTooltipEntry({dataset,dataIndex,raw:dataset.data[dataIndex]},"series");
            if (!reading.includes("%")) return dataset.label+" missing % on "+reading;
        }}""")
    if spec=="selected-contrast":
        button=page.locator(".waterfall-recent [data-lag='1']")
        button.click()
        page.wait_for_selector(".waterfall-recent [data-lag='1'][aria-pressed=true]")
        button.hover()
        if not button.evaluate(r"""button=>{
            const luminance=color=>color.match(/\d+/g).slice(0,3).reduce((sum,n,i)=>{
                const x=Number(n)/255;
                return sum+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
            },.05);
            const style=getComputedStyle(button),a=luminance(style.color),b=luminance(style.backgroundColor);
            return Math.max(a/b,b/a)>=4.5;
        }"""):
            return "Unreadable selected date shortcut"
    if spec=="tooltip-layer":
        if not page.evaluate("""()=>{const plugin=treasuryCurveChart.config.plugins.find(p=>p.id==="pathLabels");
            return !!plugin?.afterDatasetsDraw && !plugin.afterDraw;}"""):
            return "Path labels may paint over the tooltip"
    if spec in ("age-labels","education-fit"):
        page.locator("#labor-compare").select_option("age" if spec=="age-labels" else "education")
        page.wait_for_function("!$('labor-compare').disabled")
        if groups:
            page.select_option("#labor-measure","employment")
            page.wait_for_function("!$('labor-measure').disabled")
            if not page.evaluate("""async labels=>{
                const ds=chart.data.datasets, legend=[...document.querySelectorAll("#legend .series-name")];
                return currentExportTitle().startsWith("Employment-to-population ratio by ") &&
                    labels.length===ds.length && ds.every((d,i)=>d.directLabel===labels[i] &&
                      legend[i]?.textContent===labels[i] && pngDataset(d).directLabel===labels[i] &&
                      pngDataset(d).label===labels[i]) && (await createChartPNG()).size>1000;
            }""",groups):
                return "Expected compact group labels and one shared employment measure in the export"
        if spec=="education-fit" and not page.locator("#labor-compare").evaluate("""el=>{
            const ctx=document.createElement("canvas").getContext("2d");
            ctx.font=getComputedStyle(el).font;
            return el.clientWidth>=ctx.measureText(el.selectedOptions[0].text).width+20;
        }"""):
            return "Education age qualification clipped"
    if spec.endswith("-labels") and page.viewport_size["width"]<=640:
        if spec=="flow-labels":
            page.locator('#flow-grid [data-flow="EU"]').click()
            page.wait_for_function("!$('flow-grid').disabled && selected.length===2")
        click_chart_action(page, "#series-label-toggle")
        page.wait_for_function("seriesLabelInteractions.get(chart)?.boxes.length===selected.length")
        if not page.evaluate("""()=>seriesLabelInteractions.get(chart).boxes.every(b=>
                b.x>chart.chartArea.right && b.right<=chart.width)"""):
            return "Direct labels cover the mobile plot"


def check_horizon_series_return(page, category=None, *, keyboard=False):
    original=page.evaluate("""() => {
        const view=standardSeriesView;
        return view && [view.selected,view.range.start,view.range.end];
    }""")
    if not original:
        return "Missing original time series before leaving the horizon chart"
    if category:
        page.select_option("#trend-category",category)
        page.wait_for_function("!$('trend-category').disabled")
        expect(page.locator("#trend-category")).to_have_value(category)

    button=page.locator("#briefing-exit")
    ask=page.locator("#genie-ask")
    mobile=ask.is_visible()
    expect(button).to_have_attribute("data-restore","series")
    expect(button).to_be_visible(visible=not mobile)
    expect(page.locator("#return-to-series")).to_be_hidden()
    expect(page.get_by_role("button",name="Show as lines",exact=True)).to_have_count(0)
    if not mobile:
        expect(button).to_have_accessible_name("Back to time series")
    if keyboard:
        (ask if mobile else button).press("Enter")
        wait_for_genie_section(page)
    else:
        return_to_series(page,button)
    page.wait_for_function("!briefingView && !$('return-to-series').disabled && !pendingChartLoad()")
    if mobile:
        expect(page.locator(".chart-commands")).to_have_attribute("data-mobile-section","ask")
    if keyboard:
        expect(ask if mobile else page.locator("#chart-command")).to_be_focused()
    if series_signature(page)[:3]!=original or page.evaluate("chart.data.datasets.map(d=>d.seriesId)")!=original[0]:
        return "Horizon return lost the original plotted series or date range"


def check_return_state(page, spec):
    if spec in ("path-hide-legend","trend-clean-lines"):
        add_basket_comparison(page)
    if spec.endswith("previous-labels"):
        click_chart_action(page, "#series-label-toggle")
    key=spec.split("-")[0]
    page.evaluate("""key=>runChartCommand("",{action:"preset",key})""",key)
    if key=="path":
        select_treasury_view(page,"impliedPath")
    if spec=="path-hide-legend":
        page.wait_for_selector("#treasury-curve-canvas")
        if page.locator("#chart-analysis-legend .remove-series").first.is_visible():
            return "Hidden chart still editable"
    if spec=="trend-clean-lines":
        if page.evaluate("briefingView?.command.kind!=='headline' || chartAnalysis.length>0 || !$('inflation-builder').hidden"):
            return "Exclusions leaked into horizons"
        if problem:=check_horizon_series_return(page):
            return problem
        if page.evaluate("chartAnalysis.length>0 || !$('inflation-builder').hidden"):
            return "Exclusions leaked into the restored time series"
    if spec.endswith("previous-labels"):
        page.locator("#briefing-exit").click()
        if page.locator("#series-label-toggle").get_attribute("aria-pressed")!="true":
            return "Previous chart lost direct labels"
    if spec.endswith("-restore"):
        page.evaluate("rememberViewPreferences()")
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("#treasury-curve-canvas" if key=="path" else "#waterfall-measure",timeout=25000)
        page.wait_for_selector("body:not([data-chart-loading])",timeout=25000)
        message=page.locator(".chart-commands .command-result").inner_text()
        if not any(s in message for s in (("Showing 20","Effective fed funds") if key=="path" else ("PCE","inflation"))):
            return "Stale readout after reload "+message


def check_edit_focus(page, fields):
    for key in fields:
        flow=len(key)==2
        control=page.locator(f'[data-flow="{key}"]' if flow else "#"+key)
        control.focus()
        before=control.evaluate("el=>el.value")
        control.press("Space" if flow else "ArrowUp" if key=="contribution-index" else "ArrowDown")
        page.wait_for_function("s=>!document.querySelector(s).matches(':disabled')",arg="#flow-grid" if flow else "#"+key)
        if not control.evaluate("el=>document.activeElement===el"):
            return "Lost focus editing "+key
        if not flow and before==control.input_value():
            return "Keyboard could not change "+key


def check_label_resize(page, spec):
    size=page.viewport_size
    try:
        page.set_viewport_size({"width":844,"height":390})
        if spec in ("pce-components","pce-landscape"):
            page.select_option("#trend-category","pce-components")
            page.wait_for_function("!$('trend-category').disabled")
            page.set_viewport_size({"width":667 if spec=="pce-components" else 760,"height":375})
            page.wait_for_selector(".briefing-panel")
            if page.locator(".briefing-panel canvas").count()!=3:
                return "Horizon categories not separated on narrow screens"
            return
        if spec=="race":
            page.select_option("#labor-compare",spec)
            page.wait_for_function("!$('labor-compare').disabled")
        else:
            page.locator('[data-flow="EU"]').click()
            page.wait_for_function("!$('flow-grid').disabled")
        click_chart_action(page, "#series-label-toggle")
        page.set_viewport_size({"width":390,"height":810})
        page.wait_for_function("""chart.width<390 && seriesLabelInteractions.get(chart)?.boxes.length===selected.length
            && seriesLabelInteractions.get(chart).boxes.every(b=>b.x>chart.chartArea.right && b.right<=chart.width)""")
    finally:
        page.set_viewport_size(size)


def check_average_index(page, spec):
    set_stack_average(page)
    for side in ("to", "from"):
        pick_stack_month(page, side, spec[side])

    def order():
        return page.evaluate("chart.data.stackAverage.rows.map(r=>data.series.find(s=>s.id===r.id).contribution_group)")

    initial = order()
    page.evaluate(SNAPSHOT, spec["edit"])
    if order() != initial[::-1]:
        return "Failed to reverse the comparison"
    breadth = spec["control"] == "band-index"
    page.select_option("#" + spec["control"], "cpi" if breadth else "CPI")
    page.wait_for_function("id=>!document.getElementById(id).disabled", arg=spec["control"])
    problems = page.evaluate("""async spec=>{
        const m=chart.data.stackAverage, bars=stackedChartDatasets(), issues=[];
        const notice=$("stack-notice").textContent;
        if (m?.count!==spec.complete || m.from!==spec.from || m.to!==spec.to ||
                $("stack-notice").hidden || !notice.includes(spec.complete+" of 5 months"))
            issues.push("Incorrect CPI comparison: "+notice);
        const proto=CanvasRenderingContext2D.prototype,draw=proto.fillText,labels=[];
        proto.fillText=function(text,...args){
            if(this.canvas!==chart.canvas) labels.push(String(text));
            return draw.call(this,text,...args);
        };
        try {await createChartPNG();} finally {proto.fillText=draw;}
        if (!labels.join(" ").includes(notice)) issues.push("PNG omitted "+notice);
        if (!m.rows.every((r,i)=>r.id===bars[i].seriesId && r.color===bars[i].borderColor &&
                labels.some(label=>label.includes(r.name)))) issues.push("PNG comparison labels or stack mismatch");
        return issues;
    }""", spec)
    if order() != initial[::-1]:
        problems.append("Index switch reset stack order")
    return ", ".join(problems)


def check_stack_download(page, spec):
    page.locator('[data-years="1"]').first.click()
    set_stack_average(page)
    for side in ["to","from"]:
        pick_stack_month(page, side, spec[side])
    return page.evaluate("""async spec=>{
        const model=chart.data.stackAverage;
        const save=saveChartCSV;
        let rows, problem="No PNG";
        try {saveChartCSV=r=>{rows=r};$("csv").click();} finally {saveChartCSV=save;}
        const last=rows?.at(-1);
        if (!last || !last[0].includes(spec.from) || !last[0].includes(spec.to) ||
            last.length!==rows[0].length || !model.rows.every(r=>last[chartSeries().findIndex(s=>s.id===r.id)+1]===r.average))
            return "CSV missing displayed comparison or dates";
        const check={id:"checkDates",afterDraw(c) {
            if (c===chart) return;
            const x=c.scales.x, ctx=c.ctx, font=x.options.ticks.font;
            ctx.save();
            ctx.font=font.size+"px "+font.family;
            let right=-Infinity;
            problem=null;
            x.ticks.forEach((tick,i)=>{
                const center=x.getPixelForTick(i), half=ctx.measureText(tick.label).width/2;
                if (center-half<=right) problem="Overlapping PNG date "+tick.label;
                right=center+half;
            });
            ctx.restore();
        }};
        Chart.register(check);
        try {await createChartPNG();return problem;} finally {Chart.unregister(check);}
    }""",spec)


def check_chart_keys(page, spec):
    if spec=="remove-legend":
        open_series_controls(page)
        button=page.locator("#legend .remove-series:visible").last
        button.press("Enter")
        page.wait_for_function("""()=>document.activeElement.matches(
            '#legend .remove-series,#chart-undo,details:has(#chart-undo) > summary')""")
    elif spec=="bar-width":
        if not page.evaluate("desktopChartStyling()"):
            return
        page.locator("#chart").focus()
        page.keyboard.press("Enter")
        if not page.locator(".style-bar-width input:focus").is_visible():
            return "Keyboard could not reach bar width"
        page.keyboard.press("Escape")
    else:
        choice={"line-focus":"cpi","pce-component-lines":"pce-components","cpi-component-exit":"components"}[spec]
        return check_horizon_series_return(page,choice,keyboard=True)


def check_history_keys(page, spec):
    selector=spec["selector"]
    menu=page.locator(selector).first
    values=[menu.input_value()]
    for _ in range(2):
        menu.press("ArrowDown")
        page.wait_for_function("([q,old])=>document.querySelector(q).value!==old && !pendingChartLoad() && !document.querySelector(q).disabled && !document.querySelector(q).closest('[inert]')",arg=[selector,values[-1]])
        values.append(menu.input_value())
    mobile=page.viewport_size["width"]<=640
    if mobile:
        trigger=page.locator(".control-menu:has(.chart-history) > summary")
        expect(trigger).to_have_text(spec["mobileMenu"])
    for action, targets in [("undo",values[1::-1]),("redo",values[1:])]:
        button=page.locator("#chart-"+action)
        if not mobile:
            button.focus()
        for index, value in enumerate(targets):
            # Each mobile action closes Options and returns focus to its trigger.
            if mobile:
                trigger.press("Enter")
                expect(button).to_be_visible()
                button.focus()
            page.keyboard.press("Enter")
            page.wait_for_function("([q,v])=>!historyBusy && document.querySelector(q)?.value===v",arg=[selector,value])
            if mobile:
                expect(button).to_be_hidden()
                expect(trigger).to_be_focused()
            elif index==0:
                expect(button).to_be_focused()


def check_labor_layout(page, spec):
    size=page.viewport_size
    if "compare" in spec:
        page.select_option("#labor-compare",spec["compare"])
        page.wait_for_function("!$('labor-compare').disabled")
        page.locator("#labor-within").select_option(label=spec["within"])
        page.wait_for_function("!$('labor-within').disabled")
    else:
        for code in spec["flows"]:
            page.locator(f'[data-flow="{code}"]').click()
            page.wait_for_function("!$('flow-grid').disabled")
    page.locator('[data-years="2"]').first.click()
    click_chart_action(page, "#series-label-toggle")
    try:
        for width in spec["widths"]:
            page.set_viewport_size({"width":width,"height":360 if width>600 else 680})
            page.wait_for_function("chart.canvas.parentElement.clientWidth===chart.width")
            problem=page.evaluate("""()=>{
                const boxes=seriesLabelInteractions.get(chart)?.boxes;
                if (boxes?.length!==selected.length || boxes.some(b=>b.x<chart.chartArea.right || b.right>chart.width))
                    return "Labels outside the reserved space";
                const ctx=document.createElement("canvas").getContext("2d"), x=chart.scales.x;
                ctx.font='12px "Source Sans"';
                let right=-Infinity;
                for (const [i,tick] of x.ticks.entries()) {
                    const mid=x.getPixelForTick(i),half=ctx.measureText(tick.label).width/2;
                    if (mid-half<right+3) return "Crowded date ticks";
                    right=mid+half;
                }
                for (const el of document.querySelectorAll('#labor-outcomes select')) {
                    if (!el.clientWidth) continue;
                    ctx.font=getComputedStyle(el).font;
                    if (el.clientWidth<ctx.measureText(el.selectedOptions[0].text).width+18)
                        return "Cropped "+el.id;
                }
            }""")
            if problem:
                return problem+" at "+str(width)
    finally:
        page.set_viewport_size(size)


def check_rate_safety(page, spec):
    key=spec["key"]
    if key=="custom-inflation":
        page.select_option("#basket-index","cpi")
        page.wait_for_function("!$('inflation-builder').busy")
        page.locator("#basket-choices summary").click()
        for category in ("cpi_detail_saf1","cpi_detail_sa0e"):
            page.locator(f'#basket-tree input[value="{category}"]').first.click()
            page.wait_for_function("!$('inflation-builder').busy")
        page.locator("#basket-done").click()
        set_basket_headline(page)
        page.wait_for_function("!$('inflation-builder').busy && chart.data.datasets.length===2")
        reopen_basket_editor(page)
    else:
        reply=page.evaluate("()=>runChartCommand('switch to core CPI')")
        if reply.get("error"):
            return "Core CPI setup failed "+reply["error"]
    snapshot="""()=>JSON.stringify([briefingView?.command,selected,chart.data.labels,
        chart.data.datasets.map(d=>[d.label,d.data])])"""
    before=page.evaluate(snapshot)
    reveal_command_box(page)
    field=page.locator("#chart-command")
    field.fill(spec["edit"])
    field.press("Enter")
    page.wait_for_function("""()=>!$('chart-command').readOnly && (!$('chart-command').value ||
        /12-month inflation|Breadth uses/.test(document.querySelector('.chart-commands .command-result').textContent))""",timeout=18000)
    actual=page.evaluate(snapshot)
    if spec["rate"]:
        menu=page.locator("#basket-rate" if key=="custom-inflation" else "#contribution-rate")
        if not menu.is_visible() or menu.input_value()!=spec["rate"]:
            return "Rate edit left the open tool"
        for value in ("year",spec["rate"]):
            menu.select_option(value)
            page.wait_for_function("!$('inflation-builder').busy && !$('contribution-rate').disabled")
        if actual!=page.evaluate(snapshot):
            return "Typed rate differs from corresponding rate menu"
    elif actual!=before:
        return "A different chart replaced Core CPI"
    elif not any(text in page.locator(".chart-commands .command-result").inner_text() for text in
                 ("12-month inflation","already shown","Breadth uses")):
        return "Did not explain the available rate"


def check_context_wording(page, spec):
    for command in spec.get("setup",[]):
        reply=page.evaluate("q=>runChartCommand(q)",command)
        if reply.get("error"):
            return "Setup failed "+command+" "+reply["error"]
    if spec.get("category"):
        page.select_option("#trend-category",spec["category"])
        page.wait_for_function("!$('trend-category').disabled")
    view="()=>JSON.stringify([selected,chart.data.labels,chart.data.datasets.map(d=>d.data)])"
    initial=page.evaluate(view)
    reveal_command_box(page)
    field=page.locator("#chart-command")
    field.fill(spec["edit"])
    field.press("Enter")
    page.wait_for_function("""text=>!$('chart-command').readOnly && (!$('chart-command').value ||
        (text && document.querySelector('.chart-commands .command-result').textContent.includes(text)))""",
        arg=spec.get("refuse"),timeout=14000)
    if spec.get("refuse"):
        if spec["refuse"] not in page.locator(".chart-commands .command-result").inner_text() or page.evaluate(view)!=initial:
            return "Unsupported edit changed the chart or lacked a clear reply"
    if spec.get("field"):
        menu=measure_control(page,spec["field"])
        if not menu.is_visible() or menu.input_value()!=spec["value"]:
            return "Typed edit did not update "+spec["field"]
        if spec["field"]=="flow-measure" and not page.evaluate("""selected.length===2 &&
                chart.data.datasets.every(d=>d.unit==="percent")"""):
            return "Lost one of the selected transitions"
        if spec["field"]=="band-cut" and not page.evaluate("""$("band-index").value==="core_pce" &&
                $("band-weight").value==="equal" && $("band-view").value==="above" """):
            return "Threshold edit lost the selected method"
    if spec.get("end") and not page.evaluate("""s=>briefingView?.command.end===s.end &&
            $("trend-category").value===s.category""",spec):
        return "Historical month changed the selected category"


def check_date_recovery(page, spec):
    open_path_dates(page,single=spec["count"]==1)
    inputs=page.locator("#path-dates input")
    if inputs.count()!=spec["count"]:
        return "Wrong number of comparison inputs"
    for field in inputs.all():
        old=field.input_value()
        before=page.evaluate("JSON.stringify(treasuryCurveChart.data.datasets.map(d=>d.data))")
        field.click(position={"x":13,"y":15})
        field.press("Delete")
        page.locator("#treasury-curve").click(position={"x":3,"y":3})
        if (field.input_value()!=old or "Kept "+old not in page.locator(".chart-commands .command-result").inner_text()
                or before!=page.evaluate("JSON.stringify(treasuryCurveChart.data.datasets.map(d=>d.data))")):
            return "Did not preserve and identify the prior comparison date"


def keep_latest_oil_month(page, benchmark="WTI"):
    """Check the default chart before exercising the single-month controls."""
    page.wait_for_function("name=>briefingView?.model.benchmark===name", arg=benchmark)
    key = "oilCurve" if benchmark == "WTI" else "brentCurve"
    if not page.evaluate(SNAPSHOT, None)[key]:
        raise AssertionError(f"Expected the three latest {benchmark} curves with labels")
    controls = page.locator("#oil-months")
    dates = controls.locator("select").evaluate_all("menus=>menus.map(m=>m.value)")
    for count in (2, 1):
        controls.locator("button[aria-label^='Remove']").last.click()
        page.wait_for_function("""dates=>{
            const menus=$("oil-months").querySelectorAll("select"), curves=briefingView.model.curves;
            return !$("oil-months").inert && menus.length===dates.length && curves.length===dates.length &&
                chart.data.datasets.length===dates.length &&
                dates.every((day,i)=>curves[i].asOf===day && menus[i].value===day);
        }""", arg=dates[:count], timeout=6000)
    if benchmark == "WTI" and not page.evaluate("""()=>{
        const {points}=briefingView.model;
        return points.length>=6 && chart.data.labels.length===points.length &&
            points.every(([,p],i)=>Number.isFinite(p) && chart.data.datasets[0].data[i]===p) &&
            !!document.querySelector('#briefing-subtitle a[href$="Fig1.xlsx"]');
    }"""):
        raise AssertionError("Latest WTI prices or workbook link missing after removing comparison months")


def check_overlay_return(page, spec):
    if spec=="annotation":
        page.evaluate("""async()=>{
            await runChartCommand("compare with March 3 2025");
            await runChartCommand("add June 14 2019");
        }""")
        return page.evaluate("""()=>{
            const c=treasuryCurveChart, ctx=c.ctx, draw=ctx.fillText;
            let y;
            ctx.fillText=function(label,x,top,...args){
                if (/Fed funds.*%/.test(label)) y=top;
                return draw.call(this,label,x,top,...args);
            };
            try {c.draw();} finally {ctx.fillText=draw;}
            if (!Number.isFinite(y) || y+8>=c.chartArea.top) return "Rate annotation overlaps data";
        }""")
    for key in spec:
        page.evaluate("key=>runChartCommand('',{action:'preset',key})",key)
        if key=="path":
            select_treasury_view(page,"impliedPath")
            page.evaluate("()=>runChartCommand('add June 14 2019')")
        elif key=="oil":
            page.locator("#oil-benchmark").select_option("wti")
            keep_latest_oil_month(page)
            page.evaluate("()=>runChartCommand('add June 2024')")
            page.wait_for_function("briefingView.model.curves.length===2")
        if key==spec[0]:
            first=page.evaluate("""()=>JSON.stringify((treasuryCurveChart||chart).data.datasets.map(d=>d.data))""")
    button=page.locator("#treasury-curve-close" if spec[1]=="path" else "#briefing-exit")
    if button.inner_text()!="Previous chart":
        return "Missing previous chart action"
    button.click()
    page.wait_for_function("""key=>key==="path"?!!treasuryCurveQuery:
        !treasuryCurveQuery && briefingView?.command.kind===(key==="oil"?"oilCurve":key)""",arg=spec[0])
    if page.evaluate("()=>JSON.stringify((treasuryCurveChart||chart).data.datasets.map(d=>d.data))")!=first:
        return "Return lost a comparison or changed the earlier chart"


def check_breadth_fit(page, spec):
    size=page.viewport_size
    page.set_viewport_size({"width":spec["width"],"height":680})
    try:
        for key in ["index","view"]:
            page.select_option("#band-"+key,spec[key])
            page.wait_for_function("!$('band-index').disabled")
        return page.evaluate("""()=>{
            const ctx=document.createElement("canvas").getContext("2d");
            for (const el of document.querySelectorAll("#inflation-bands select")) {
                if (!el.clientWidth) continue;
                const style=getComputedStyle(el);
                ctx.font=style.font;
                const needed=ctx.measureText(el.selectedOptions[0].text).width+parseFloat(style.paddingLeft)+
                    parseFloat(style.paddingRight)+20;
                if (needed>el.clientWidth) return "Insufficient space for "+el.id+" "+needed+" vs "+el.clientWidth;
            }
        }""")
    finally:
        page.set_viewport_size(size)


def check_path_tab(page, spec):
    open_path_dates(page,single=True)
    if spec.get("second"):
        page.evaluate("q=>runChartCommand(q)","add "+spec["second"])
    field=page.locator("#path-date")
    field.click(position={"x":16,"y":16})
    page.keyboard.type(spec["date"],delay=40)
    if field.input_value()!=spec["expected"]:
        return "Date entry failed"
    # Leaving the native date subfields should continue to the next control
    # even if the chart refresh replaces the entire row.
    for _ in range(4):
        page.keyboard.press("Tab")
        if not field.evaluate("el=>document.activeElement===el"):
            break
    page.wait_for_function("date=>treasuryCurveChart.data.datasets.some(d=>d.label===date)",arg=spec["expected"])
    expected='#path-dates span button' if spec.get("second") else '#path-add-date'
    if not page.locator(expected).first.evaluate("el=>document.activeElement===el"):
        return "Focus lost when leaving an edited path date"


def check_keep_labels(page, spec):
    if spec.get("add"):
        open_path_dates(page)
        page.locator("#path-add-date").press("Enter")
        page.keyboard.press("Escape")
        page.keyboard.type(spec["add"],delay=50)
        for _ in range(4):
            page.keyboard.press("Tab")
            if not page.evaluate("document.activeElement.id==='path-date-2'"):
                break
        page.wait_for_function("d=>treasuryCurveChart.data.datasets.some(x=>x.label===d)",arg=spec["expected"])
        if spec.get("next"):
            if not page.locator(f'.slideshow-launch[data-show="{spec["next"]}"]').evaluate("el=>el===document.activeElement"):
                return "Tab skipped the path slideshow after adding a date"
            page.keyboard.press("Tab")
        if not page.evaluate("!!document.activeElement.closest('#treasury-curve-source')"):
            return "Keyboard navigation restarted after adding a date"
        return
    if spec["field"]=="labor-within":
        for field,option in (("labor-measure","Employment-to-population ratio"),("labor-compare","Education (ages 25+)"),("labor-within","Men")):
            page.locator("#"+field).select_option(label=option)
            page.wait_for_function("!$('labor-compare').disabled")
    page.locator('[data-years="1"]').first.click()
    click_chart_action(page, "#series-label-toggle")
    if spec["field"]=="flow-measure":
        page.locator("#flow-measure").get_by_title(spec["label"]).click()
    else:
        page.locator("#"+spec["field"]).select_option(label=spec["label"])
    page.wait_for_function("id=>!$(id).disabled && !$('inflation-builder').busy",arg=spec["field"])
    if page.locator("#series-label-toggle").get_attribute("aria-pressed")!="true" or not page.evaluate(
            "seriesLabelInteractions.get(chart)?.boxes.length>0"):
        return "Direct labels disappeared on changing "+spec["field"]


def check_return_caption(page,spec):
    if spec=="narrow":
        page.select_option("#trend-category","pce-components")
        page.wait_for_function("!$('trend-category').disabled")
        return page.evaluate("""()=>{
            chartText.presetBarWidth=.15;
            draw();
            const ctx=chart.ctx, drawText=ctx.fillText, widths=[];
            ctx.fillText=function(text,x,y,maxWidth){
                if (String(text).endsWith("%") && maxWidth)
                    widths.push(maxWidth / this.measureText(text).width);
                return drawText.apply(this,arguments);
            };
            try {chart.draw();} finally {ctx.fillText=drawText;}
            if (!widths.length || Math.min(...widths)<.85)
                return "Horizon label squeezed at minimum bar width: "+widths.join();
        }""")
    if page.is_visible("#inflation-builder"):
        page.select_option("#basket-index","cpi")
        page.wait_for_function("!$('inflation-builder').busy")
        page.select_option("#basket-rate","six")
        page.wait_for_function("!$('inflation-builder').busy")
        page.locator("#basket-choices summary").click()
        page.fill("#basket-search","shelter")
        page.locator('#basket-tree label:visible:has-text("Shelter") input').first.click()
        page.wait_for_function("!$('inflation-builder').busy && $('basket-chips').children.length")
        page.locator("#basket-done").click()
        expected=page.evaluate("chartAnalysis[0].label")
    elif page.is_visible("#labor-outcomes"):
        page.select_option("#labor-measure","employment")
        page.wait_for_function("!$('labor-measure').disabled")
        page.select_option("#labor-within","some_college")
        page.wait_for_function("!$('labor-within').disabled")
        expected=page.evaluate("$('labor-outcomes').caption")
    else:
        choose_measure(page,"flow-measure","count")
        page.wait_for_function("!$('flow-measure').disabled")
        page.locator('[data-flow="EU"]').click()
        page.wait_for_function("!$('flow-grid').disabled")
        expected=page.evaluate("jobFlowCaption($('job-flows').codes)")
    page.evaluate("key=>runChartCommand('',{action:'preset',key})",spec)
    page.locator("#treasury-curve-close" if spec=="path" else "#briefing-exit").click()
    page.wait_for_function("!treasuryCurveQuery && !briefingView")
    caption=page.locator(".chart-commands .command-result").text_content()
    if not expected or expected not in caption:
        return f"Previous chart lost {expected!r}: {caption}"


def check_picker_and_styles(page,spec):
    if spec=="picker":
        size=page.viewport_size
        try:
            for width in [800,915]:
                page.set_viewport_size({"width":width,"height":360})
                page.locator("#basket-choices summary").click()
                page.wait_for_function("$('basket-choices').style.getPropertyValue('--basket-height')")
                visible=page.evaluate("""()=>['basket-search','basket-tree','basket-done'].every(id=>{
                    const r=$(id).getBoundingClientRect();
                    return r.top>=0 && r.bottom<=innerHeight && r.height>20 &&
                        r.left>=0 && r.right<=innerWidth;
                })""")
                if not visible:
                    return f"Custom inflation choices off screen at {width}px"
                page.locator("#basket-done").click()
        finally:
            page.set_viewport_size(size)
        return
    if spec=="measure":
        menu,measures="labor-measure",("employment","unemployment","lfp")
    else:
        page.locator('[data-flow="EU"]').click()
        page.wait_for_function("!$('flow-grid').disabled")
        menu,measures="flow-measure",("count","rate")
    colors="chart.data.datasets.map(d=>d.borderColor)"
    original=page.evaluate(colors)
    page.evaluate("runChartCommand('make the first line green')")
    edited=page.evaluate(colors)
    if edited==original:
        return "Custom color not applied"
    for measure in measures:
        choose_measure(page,menu,measure)
        page.wait_for_function("id=>!$(id).disabled",arg=menu)
        if page.evaluate(colors)!=edited:
            return "Custom color lost when switching to "+measure


def check_interactive_detail(page,spec):
    if spec in ("estimate","official"):
        if spec=="official":
            page.select_option("#basket-index","cpi")
            page.wait_for_function("!$('inflation-builder').busy")
        page.locator("#basket-choices summary").click()
        if spec=="estimate":
            page.locator('#basket-tree [aria-label="Core goods"]').first.click()
        else:
            page.fill("#basket-search","shelter")
            page.locator('#basket-tree label:visible:has-text("Shelter") input').first.click()
        page.wait_for_function("!$('inflation-builder').busy && $('basket-chips').children.length")
        page.locator("#basket-done").click()
        caption=page.locator(".chart-commands .command-result")
        initial=caption.text_content()
        page.evaluate("runChartCommand('',{action:'preset',key:'oil'})")
        page.locator("#briefing-exit").click()
        page.wait_for_function("!briefingView")
        if initial!=caption.text_content() or not any(s in initial for s in ("Chart Genie estimate","published by BLS")):
            return f"Lost estimate or publication status: {initial} -> {caption.text_content()}"
    elif spec=="pce-csv":
        page.select_option("#contribution-basket",label="Services")
        page.wait_for_function("!$('contribution-basket').disabled")
        return page.evaluate("""()=>{
            let header;
            const save=saveChartCSV;
            try {saveChartCSV=rows=>{header=rows[0]}; $("csv").click();} finally {saveChartCSV=save;}
            if (!header || header.slice(1,6).some(h=>!h.includes("PCE") || !h.includes("Services")))
                return "Missing family in category export: "+header;
        }""")
    else:
        if "2 years" in spec:
            page.select_option("#contribution-index","CPI")
            page.wait_for_function("!$('contribution-index').disabled")
            page.select_option("#contribution-basket",label="Core services")
            page.wait_for_function("!$('contribution-basket').disabled")
        before=page.evaluate("selected.join()")
        reveal_command_box(page)
        field=page.locator("#chart-command")
        field.fill(spec)
        field.press("Enter")
        page.wait_for_function("!$('chart-command').readOnly && !$('chart-command').value",timeout=PRESET_COMMAND_TIMEOUT_MS)
        years=spec.split()[-2]
        if before!=page.evaluate("selected.join()") or not page.evaluate("""years=>{
            const month=x=>+x.slice(0,4)*12+Number(x.slice(5));
            return Math.abs(month($("end").value)-month($("start").value)-12*years)<=1;
        }""",years):
            return "Time-only request failed to keep chart and change range"


def check_unavailable_comparison(page,spec):
    page.select_option("#waterfall-measure",label="Core CPI")
    page.wait_for_function("!$('waterfall-measure').disabled")
    button=page.locator(".waterfall-recent [data-lag='1']")
    # Use a missing comparison even after the current gap rolls out of the presets.
    page.evaluate("""()=>{
        const model=briefingView.model;
        const dt=new Date(model.dates.at(-1)+"-01T00:00:00Z");
        dt.setUTCMonth(dt.getUTCMonth()-1);
        const dates=model.dates;
        try {
            model.dates=dates.filter(d=>d!==dt.toISOString().slice(0,7));
            updateWaterfallControls();
        } finally {model.dates=dates;}
    }""")
    reason=button.get_attribute("title")
    if not reason or not button.is_disabled() or "unavailable" not in reason:
        return "Unavailable month has no explanation"
    before=page.evaluate("JSON.stringify(briefingView.command)")
    button.press("Enter")
    if (page.locator(".chart-commands .command-result").text_content()!=reason
            or before!=page.evaluate("JSON.stringify(briefingView.command)")):
        return "Disabled comparison should explain the gap and keep the chart"
    page.select_option("#waterfall-measure",label="Headline PCE")
    page.wait_for_function("!$('waterfall-measure').disabled")
    if button.get_attribute("data-unavailable")=="false" and (button.is_disabled() or button.get_attribute("title")):
        return "Unavailable explanation carried over to a valid comparison"


def check_waterfall_readings(page, spec):
    if error := page.evaluate(SNAPSHOT, spec["range"])["error"]:
        return error
    page.select_option("#waterfall-measure", value=spec["measure"])
    page.wait_for_function("!$('waterfall-measure').disabled")
    if error := page.evaluate(SNAPSHOT, "title the chart " + spec["title"])["error"]:
        return error
    if page.evaluate("[briefingView.model.from, briefingView.model.to]") != spec["dates"]:
        return "Waterfall lost the comparison dates"
    canvas = page.locator("#chart")
    canvas.scroll_into_view_if_needed()
    box = canvas.bounding_box()
    bars = page.evaluate("""() => chart.getDatasetMeta(0).data.map((rect,i)=>{
        const b=briefingView.model.bars[i], v=b.delta;
        const sign=Math.abs(v)<.005?"":v>0?"+":"−";
        return [rect.x/chart.width, (rect.base+rect.y)/(2*chart.height), b.label,
            b.total?b.high.toFixed(1)+"%":sign+Math.abs(v).toFixed(2)+" pp"];
    })""")
    for x, y, label, reading in bars:
        page.mouse.move(box["x"] + x*box["width"], box["y"] + y*box["height"])
        page.wait_for_function("""([label,reading]) => chart.tooltip.opacity>0 &&
            chart.tooltip.title[0]===label && chart.tooltip.body[0].lines.includes(reading)""",
            arg=[label, reading], timeout=4000)
    labels = page.evaluate("""async () => {
        const proto=CanvasRenderingContext2D.prototype, draw=proto.fillText, labels=[];
        proto.fillText=function(text,...args){labels.push(String(text));return draw.call(this,text,...args);};
        try {await createChartPNG();} finally {proto.fillText=draw;}
        return labels;
    }""")
    for token in (spec["title"], spec["name"], "12-month inflation (%)", "percentage points", bars[0][2], bars[-1][2]):
        if not any(token in label for label in labels):
            return f"Missing {token} in retitled waterfall PNG"


def check_comparison_dates(page,spec):
    page.select_option("#waterfall-measure",label=spec["measure"])
    page.wait_for_function("!$('waterfall-measure').disabled")
    lag=spec.get("lag")
    if lag:
        page.locator('.waterfall-recent button[data-lag="'+str(lag)+'"]').click()
        page.wait_for_function("!$('waterfall-measure').disabled")
        expected=page.evaluate("[briefingView.model.from,briefingView.model.to]")
    else:
        expected=[spec["from"],spec["to"]]
    page.locator('.waterfall-recent button[data-lag="12"]' if lag==36 else '.waterfall-recent button[data-lag="36"]').click()
    page.wait_for_function("!$('waterfall-measure').disabled")
    reveal_command_box(page)
    field=page.locator("#chart-command")
    field.fill(spec["query"])
    field.press("Enter")
    page.wait_for_function("!$('chart-command').readOnly && !$('chart-command').value",timeout=PRESET_COMMAND_TIMEOUT_MS)
    if page.locator("#waterfall-measure option:checked").inner_text()!=spec["measure"] or page.evaluate("[briefingView.model.from,briefingView.model.to]")!=expected:
        return "Comparison did not preserve measure and chronological dates"


def check_readable_inflation(page,spec):
    if spec=="above":
        page.select_option("#band-view","above")
        page.wait_for_function("!$('band-cut').disabled")
        page.select_option("#band-cut","6")
        page.wait_for_function("selected[0].endsWith('_6') && !$('band-cut').disabled")
        page.locator('[data-years="5"]').first.click()
        click_chart_action(page, "#series-label-toggle")
        page.wait_for_function("seriesLabelInteractions.get(chart)?.boxes.length===1")
        if not page.evaluate("seriesLabelInteractions.get(chart).boxes[0].x>chart.chartArea.right"):
            return "Threshold label can obscure recent observations"
    else:
        page.locator("#basket-choices summary").click()
        page.locator('#basket-tree [aria-label="Core goods"]').first.click()
        page.wait_for_function("!$('inflation-builder').busy && $('basket-chips').children.length")
        page.locator("#basket-done").click()
        reopen_basket_editor(page)
        page.select_option("#basket-rate","six")
        page.wait_for_function("!$('inflation-builder').busy")
        label=page.locator(".chart-commands .command-result").text_content().lower()
        if "pce excluding core goods" not in label or "6m" not in label or "chart genie estimate" not in label:
            return "Unclear exclusion summary: "+label


def check_edited_followup(page,spec):
    if spec=="rotate":
        size=page.viewport_size
        try:
            for field in ("from","to"):
                page.set_viewport_size({"width":320,"height":568})
                page.locator("#waterfall-"+field).click()
                page.set_viewport_size({"width":568,"height":320})
                page.wait_for_function("""()=>{
                    const picker=$("waterfall-picker"),r=picker.getBoundingClientRect();
                    return r.height>100 && r.top>=0 && r.bottom<=innerHeight &&
                        picker.querySelector(".range-month-grid button:last-child").getBoundingClientRect().bottom<=innerHeight;
                }""",timeout=4000)
                page.keyboard.press("Escape")
        finally:
            page.set_viewport_size(size)
        return
    def choose(name,value):
        page.select_option("#"+name,value)
        page.wait_for_function("id=>!$(id).disabled",arg=name)
    weighting=spec.startswith("weight")
    if weighting:
        choose("band-index","core_pce")
        choose("band-view","above")
        choose("band-cut","6")
        choose("band-weight","equal")
    elif page.is_visible("#labor-outcomes"):
        choose("labor-measure","unemployment")
        choose("labor-compare","age")
        choose("labor-within","women")
    else:
        choose("contribution-index","CPI")
        page.select_option("#contribution-basket",label="Core")
        page.wait_for_function("!$('contribution-basket').disabled")
        choose("contribution-rate","three")
    before=page.evaluate("JSON.stringify([selected,chartRates,$('end').value])")
    reveal_command_box(page)
    field=page.locator("#chart-command")
    field.fill(spec)
    field.press("Enter")
    # The first typed request after a preset also loads the command catalogs.
    # Parsing can begin before the field locks, so wait for the cleared field too.
    page.wait_for_function("!$('chart-command').readOnly && !$('chart-command').value",timeout=PRESET_COMMAND_TIMEOUT_MS)
    if weighting:
        if not page.evaluate("""$('band-weight').value==='weighted' && $('band-cut').value==='6' &&
                selected.join()==='above_core_pce_weighted_6'"""):
            return "Weighting request changed the threshold or failed to update the plotted series"
    elif page.input_value("#start")!="2021-01" or page.evaluate("JSON.stringify([selected,chartRates,$('end').value])")!=before:
        return "Date edit lost the plotted series, rate or end month"


def check_path_toggle(page,spec):
    open_path_dates(page)
    page.locator("#path-add-date").click()
    page.keyboard.press("Escape")
    field=page.locator("#path-date-2")
    page.keyboard.type("01022024",delay=40)
    if field.input_value()!="2024-01-02":
        return "Date entry failed"
    page.keyboard.press("Tab")
    toggle=page.locator("#path-labels")
    before=toggle.is_checked()
    if spec=="slow":
        page.evaluate("""()=>{
            const load=presetFile;
            const gate=new Promise(resolve=>window.releasePath=resolve);
            presetFile=async name=>{
                if (name==="implied-path") {presetFile=load;await gate;}
                return load(name);
            };
        }""")
    # A date commits on blur, while a pointer click is still in progress.
    # Click at the visible location once, without auto-retrying a moved target.
    open_chart_menu(page,".control-menu:has(#path-labels)")
    toggle.scroll_into_view_if_needed()
    pos=toggle.bounding_box()
    page.mouse.click(pos["x"]+pos["width"]/2,pos["y"]+pos["height"]/2,delay=95)
    if spec=="slow":
        page.evaluate("window.releasePath()")
    page.wait_for_function("""before=>!$('path-dates').inert && !$('path-labels').disabled &&
        $('path-labels').checked!==before && treasuryCurveChart.legend.options.display===before &&
        treasuryCurveChart.data.datasets.some(d=>d.label==='2024-01-02')""",arg=before,timeout=5000)


def check_average_tap(page,spec):
    page.locator('[data-years="2"]').first.click()
    set_stack_average(page)
    page.wait_for_function("!!chart.data.stackAverage")
    page.locator("#chart").scroll_into_view_if_needed()
    points=page.evaluate("""()=>{
        const r=$("chart").getBoundingClientRect(), a=chart.chartArea;
        const month=chart.data.labels.indexOf(chart.data.stackAverage.date)-1;
        const x=chart.scales.x.getPixelForValue(month), y=r.y+(a.top+a.bottom)/2;
        return [[r.x+x,y],[r.x+(a.right+chart.width)/2,y]];
    }""")
    # Desktop clicks open the style editor. The tooltip uses hover on desktop.
    point=page.mouse.move if page.evaluate("desktopChartStyling()") else page.mouse.click
    for i in (0,1,0):
        point(*points[i])
        page.wait_for_function("hide=>$('chart-tooltip').hidden===hide",arg=bool(i),timeout=3500)


def check_png_rate(page,spec,monthly_decimals=None):
    if spec=="three":
        page.select_option("#contribution-index","CPI")
        page.wait_for_function("!$('contribution-index').disabled")
        page.select_option("#contribution-basket",label="Core")
        page.wait_for_function("!$('contribution-basket').disabled")
        page.select_option("#contribution-rate",spec)
        page.wait_for_function("!$('contribution-rate').disabled")
    else:
        page.locator("#basket-choices summary").click()
        page.locator('#basket-tree [aria-label="Energy"]').first.click()
        page.wait_for_function("!$('inflation-builder').busy && $('basket-chips').children.length")
        page.locator("#basket-done").click()
        set_basket_headline(page)
        page.wait_for_function("!$('inflation-builder').busy && chart.data.datasets.length===2")
        reopen_basket_editor(page)
        page.select_option("#basket-rate",spec)
        page.wait_for_function("!$('inflation-builder').busy")
        if monthly_decimals and not page.evaluate("""digits=>chart.data.datasets.every(d=>{
            const raw=d.data.findLast(Number.isFinite);
            const expected=raw?.toLocaleString("en-US",{minimumFractionDigits:digits,maximumFractionDigits:digits,
                signDisplay:"negative",useGrouping:false})+"%";
            return Number.isFinite(raw) && chartTooltipEntry({dataset:d,raw},"series").reading.startsWith(expected);
        })""",monthly_decimals):
            return "Incorrect monthly custom inflation tooltip"
    click_chart_action(page, "#series-label-toggle")
    return page.evaluate(r"""async rate=>{
        const proto=CanvasRenderingContext2D.prototype,draw=proto.fillText,labels=[];
        proto.fillText=function(text,...args){labels.push(String(text));return draw.call(this,text,...args);};
        try {await createChartPNG();} finally {proto.fillText=draw;}
        const expected={three:/3(?:m|[- ]mo(?:nth)?\.?) ann/i,six:/6(?:m|[- ]mo(?:nth)?\.?) ann/i,monthly:/m\/m|month.over.month/i};
        if (!labels.some(text=>expected[rate].test(text))) return "Missing "+rate+" horizon in the labeled PNG";
    }""",spec)


def check_available_history(page,spec):
    if spec in ("gasoline","energy"):
        if spec=="gasoline":
            page.select_option("#basket-index","cpi")
            page.wait_for_function("!$('inflation-builder').busy")
        page.select_option("#basket-rate","year" if spec=="gasoline" else "six")
        page.wait_for_function("!$('inflation-builder').busy")
        page.locator("#basket-choices summary").click()
        name="Gasoline (all types)" if spec=="gasoline" else "Energy"
        page.locator("#basket-search").fill(spec)
        page.locator(f'#basket-tree input[aria-label="{name}"]').first.click()
        page.wait_for_function("!$('inflation-builder').busy && $('basket-chips').children.length")
        page.locator("#basket-done").click()
        if spec=="energy":
            set_basket_headline(page)
            page.wait_for_function("!$('inflation-builder').busy && chart.data.datasets.length===2")
        if spec=="gasoline":
            reveal_command_box(page)
            field=page.locator("#chart-command")
            field.fill("from 2006 to 2009")
            field.press("Enter")
            page.wait_for_function("!$('chart-command').readOnly && !$('chart-command').value && $('start').value > '2009-12'")
            first=page.input_value("#start")
    elif spec=="breadth":
        page.select_option("#band-index","core_cpi")
        page.wait_for_function("!$('band-index').disabled")
    else:
        page.select_option("#contribution-index","CPI")
        page.wait_for_function("!$('contribution-index').disabled")
    page.locator('[data-years="all"]').first.click()
    if spec=="gasoline" and page.input_value("#start")!=first:
        return "All changed the available start from "+first+" to "+page.input_value("#start")
    return page.evaluate("""()=>{
        const d=chart.data, valid=d.datasets.map(s=>s.data.findIndex(Number.isFinite)).filter(i=>i>=0);
        if (!valid.length || Math.min(...valid)!==0) return "All leaves empty months before the first reading: "+valid;
    }""")


def check_category_names(page,spec):
    if spec!="bands":
        page.select_option("#contribution-index",spec)
        page.wait_for_function("!$('contribution-index').disabled")
        page.select_option("#contribution-basket",label="Core")
        page.wait_for_function("!$('contribution-basket').disabled")
    return page.evaluate("""scope=>{
        const bands=scope==='bands';
        const ds=chart.data.datasets, item=ds.find(d=>bands ? d.seriesId.endsWith('_4') : d.seriesId.endsWith('_supercore'));
        const legend=[...document.querySelectorAll('.series-choice .series-name')].map(n=>n.textContent);
        const expected=bands ? '>4–6%' : 'Supercore';
        if (bands && !ds.some(d=>d.label==='3–4%')) return 'Missing inclusive band for 4%';
        const headings=chartCSVRows(chartSeries(),visibleDates(),$("rate").value,false)[0];
        if (!headings.some(n=>n.startsWith(expected)) || item?.contributionTooltip?.name!==expected || !item.label.startsWith(expected) ||
            !legend.some(n=>n.startsWith(expected))) return 'Check tooltip, exported label and legend for '+expected+' in '+legend;
    }""",spec)


def check_resize_readout(page,spec):
    size=page.viewport_size
    try:
        page.set_viewport_size({"width":390,"height":810})
        page.locator('[data-years="2"]').first.click()
        canvas=page.locator("#chart")
        canvas.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_function("chart.width<390 && chart.width>200")
        def show_month(n):
            # Use observed months. Some labor transitions have gaps.
            x,date=page.evaluate("""n=>{
                const i=chart.data.labels.map((_,i)=>i).filter(i=>Number.isFinite(chart.data.datasets[0].data[i])).at(n);
                return [chart.scales.x.getPixelForValue(i),chartDateLabel(chart.data.labels[i])];
            }""",n)
            canvas.click(position={"x":x,"y":118})
            page.wait_for_function("d=>!$('chart-tooltip').hidden && $('chart-tooltip').innerText.startsWith(d)",arg=date,timeout=4000)
        show_month(-5)
        before=page.inner_text("#chart-tooltip")
        for width,height in [(810,390),(390,810)]:
            page.set_viewport_size({"width":width,"height":height})
            page.wait_for_function("w=>Math.abs(chart.width-w)<135",arg=width)
            page.evaluate("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))")
            if page.is_visible("#chart-tooltip") and page.inner_text("#chart-tooltip")!=before:
                return "Rotation switched the tooltip from "+before.splitlines()[0]+" to "+page.inner_text("#chart-tooltip").splitlines()[0]
        show_month(4)
    finally:
        page.set_viewport_size(size)


def check_mobile_totals(page,spec):
    size=page.viewport_size
    try:
        if spec=="three":
            page.select_option("#contribution-rate","three")
            page.wait_for_function("!$('contribution-rate').disabled")
        page.locator('[data-years="5"]').first.click()
        set_stack_average(page)
        page.wait_for_function("!!chart.data.stackAverage")
        for w in (320,390):
            page.set_viewport_size({"width":w,"height":810})
            page.wait_for_function("w=>chart.width>w-60 && chart.width<w-20 && chart.height>400",arg=w,timeout=6000)
            error=page.evaluate("""()=>{
                const {ctx,chartArea,data}=chart, model=data.stackAverage, labels=[], draw=ctx.fillText;
                ctx.fillText=function(text,x,y,...args) {
                    labels.push({text,x,y,align:this.textAlign});
                    return draw.call(this,text,x,y,...args);
                };
                try {chart.draw();} finally {ctx.fillText=draw;}
                const header=labels.find(t=>t.text==='Total');
                const first=labels.find(t=>t.text===model.rows[0].name);
                if (!header || header.y<chartArea.bottom+46 || !first || first.y<header.y+24)
                    return "Mobile totals need a dedicated row under the dates";
                const x=chart.scales.x.getPixelForValue(data.labels.indexOf(model.date));
                for(const [key,pos] of [['latest',x],['average',chart.width-30]]) {
                    const total=model.rows.reduce((sum,row)=>sum+row[key],0).toFixed(1).replace('-','−')+'%';
                    if (!labels.some(t=>t.text===total && Math.abs(t.x-pos)<1 && t.y===header.y && t.align==='center'))
                        return "Incorrect or displaced "+key+" reading";
                }
            }""")
            if error:
                return error
    finally:
        page.set_viewport_size(size)


def check_recover_controls(page,spec):
    control,value=spec
    reveal_command_box(page)
    field=page.locator("#chart-command")
    field.fill("unlisted indicator zqxq")
    field.press("Enter")
    # This can be the first typed command in a fresh browser with a cold catalog.
    try:
        page.wait_for_function("""!$('chart-command').readOnly &&
            document.querySelector('.command-result').textContent.includes('recognize')""",timeout=PRESET_COMMAND_TIMEOUT_MS)
    except BrowserTimeout:
        message=page.locator(".command-result").first.text_content()
        return f"Missing rejection before changing {control} (busy={field.evaluate('el=>el.readOnly')}, response={message!r})"
    # Briefings already keep the current plot on unsuccessful text edits.
    if control not in ("trend-category","waterfall-measure") and page.is_visible("#chart"):
        return "Failed request still presenting a chart"
    before=page.evaluate("historyRevision")
    choose_measure(page,control,value)
    page.wait_for_function("([id,rev])=>!$(id).disabled && historyRevision>rev",arg=[control,before],timeout=6000)
    if measure_control(page,control).input_value()!=value or not page.evaluate("""()=> $('unanswered-chart').hidden &&
            $('chart').getBoundingClientRect().width>0 && !document.body.classList.contains('unanswered-chart') &&
            !document.querySelector('.command-result').textContent.includes('Closest suggestions')"""):
        return "An accepted "+control+" edit left the prior failure or chart hidden"


def check_residual_label(page,spec):
    family,basket,series,expected,*flags=spec
    residual=flags[0] if flags else True
    page.select_option("#contribution-index",family)
    page.wait_for_function("!$('contribution-index').disabled")
    page.select_option("#contribution-basket",label=basket)
    page.wait_for_function("!$('contribution-basket').disabled")
    page.locator('[data-years="1"]').first.click()
    if issue:=check_contribution_hover(page):
        return issue[1]
    if not page.evaluate("""([id,name,residual])=>{
        const item=chart.data.datasets.find(d=>d.seriesId===id);
        const columns=chartCSVRows(chartSeries(),visibleDates(),$("rate").value,false)[0];
        return item?.contributionTooltip?.name===name && item.directLabel===name &&
            item.label.includes('residual')===residual && $('chart-tooltip').textContent.includes(name) &&
            columns.some(n=>n.includes("residual"))===residual &&
            (residual || (columns.some(n=>n.includes("Core nondurables")) &&
                columns.some(n=>n.includes("Core durables")) && !selected.includes("cpi_contrib_cpiGoods_other")));
    }""",[series,expected,residual]):
        return "Unexpected category or residual in "+series+" label, CSV or tooltip"
    set_stack_average(page)
    page.wait_for_function("!!chart.data.stackAverage")
    if not page.evaluate("""([id,name])=>chart.data.stackAverage.rows.find(r=>r.id===id)?.name===name""",[series,expected]):
        return "Unexpected category or residual in average comparison"


def check_state_comparison(page,spec):
    measure,text,codes,*dates=spec
    for key,value in (("labor-measure",measure),("labor-compare","state")):
        page.select_option("#"+key,value)
        page.wait_for_function("id=>!$(id).disabled",arg=key)
    before=page.evaluate("selected.join()")
    reveal_command_box(page)
    field=page.locator("#chart-command")
    field.fill(text)
    field.press("Enter")
    # The first typed follow-up can load the catalogs on a cold preset.
    try:
        page.wait_for_function("""()=>!$('chart-command').readOnly && (!$('chart-command').value ||
            document.querySelector('.command-series-choices') || document.querySelector('.command-result').innerText.includes('states'))""",timeout=PRESET_COMMAND_TIMEOUT_MS)
    except BrowserTimeout:
        message=page.locator(".command-result").first.text_content()
        return f"State comparison timed out: {text!r} (busy={field.evaluate('el=>el.readOnly')}, response={message!r})"
    if page.locator(".command-series-choices:visible").count() or "WTI" in page.locator(".command-result").first.inner_text():
        return "Off-topic series prompt for "+text
    if not codes:
        if before!=page.evaluate("selected.join()") or not page.is_visible("#chart") or "states" not in page.locator(".command-result").first.inner_text():
            return "Invalid state comparison did not preserve the previous chart"
        return
    if not page.evaluate("""([measure,codes,dates])=>{
        const ids=laborStateLines(measure,codes).map(row=>row[0]).join();
        return !$('labor-outcomes').hidden && $('labor-measure').value===measure &&
            $('labor-compare').value==='state' && $('labor-states').codes.join()===codes.join() &&
            selected.join()===ids && chart.data.datasets.map(d=>d.seriesId).join()===ids &&
            chart.data.datasets.every(d=>d.data.some(Number.isFinite)) &&
            (!dates[0] || $('start').value===dates[0]) && (!dates[1] || $('end').value===dates[1]);
    }""",[measure,codes,dates]):
        return "Unexpected states, measure or range for "+text


def check_date_overlap(page,spec):
    size=page.viewport_size
    try:
        page.set_viewport_size({"width":360,"height":740})
        page.locator('[data-years="5"]').first.click()
        page.wait_for_function("chart.width<360")
        canvas=page.locator("#chart")
        canvas.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
        canvas.click(position={"x":186,"y":148})
        page.wait_for_function("!$('chart-tooltip').hidden",timeout=4000)
        if not page.evaluate("""()=>{
            const a=$('chart-tooltip').getBoundingClientRect();
            return ['slider-start-label','slider-end-label'].every(id=>{
                const b=$(id).getBoundingClientRect();
                return b.width>0 && (a.bottom<=b.top || a.top>=b.bottom || a.right<=b.left || a.left>=b.right);
            });
        }"""):
            return "Tooltip covers chart date"
    finally:
        page.set_viewport_size(size)


def check_labor_subgroup(page,spec):
    for name,value in (("measure","unemployment"),("within","25-54")):
        page.select_option("#labor-"+name,value)
        page.wait_for_function("!$('labor-measure').disabled")
    page.locator('[data-years="2"]').first.click()
    before=page.evaluate("[selected,$('start').value,$('end').value]")
    reveal_command_box(page)
    field=page.locator("#chart-command")
    field.fill(spec)
    field.press("Enter")
    page.wait_for_function("""!$('chart-command').readOnly && (!$('chart-command').value ||
        document.querySelector('.command-series-choices') || /unavailable|figure out|recognize|find|remove/i.test(document.querySelector('.command-result').innerText))""",timeout=PRESET_COMMAND_TIMEOUT_MS)
    keep=before[0][0 if spec=="keep only men" else 1]
    if not page.evaluate("""([id,start,end])=>!$('labor-outcomes').hidden && $('labor-within').value==='25-54' &&
        $('labor-measure').value==='unemployment' && selected.join()===id &&
        chart.data.datasets.length===1 && chart.data.datasets[0].seriesId===id &&
        $('start').value===start && $('end').value===end""",[keep,*before[1:]]):
        return "Subgroup edit lost the current comparison, age, measure or period"
    click_chart_history(page)
    page.wait_for_function("ids=>selected.join()===ids.join() && $('labor-within').value==='25-54'",arg=before[0],timeout=5000)


def check_headline_removal(page,spec):
    if spec=="cpi":
        page.select_option("#basket-index","cpi")
        page.wait_for_function("!$('inflation-builder').busy")
    page.select_option("#basket-rate","year" if spec in ("cpi","two") else spec)
    page.wait_for_function("!$('inflation-builder').busy")
    page.locator("#basket-choices summary").click()
    page.locator('#basket-tree [aria-label="Energy"]').first.click()
    page.wait_for_function("!$('inflation-builder').busy && $('basket-chips').children.length")
    if spec=="two":
        page.locator('#basket-tree [aria-label="Health care"]').first.click()
        page.wait_for_function("!$('inflation-builder').busy && $('inflation-builder').historyState().sets.pce.length===2",timeout=5000)
    page.locator("#basket-done").click()
    set_basket_headline(page)
    page.wait_for_function("!$('inflation-builder').busy && chart.data.datasets.length===2")
    before=page.evaluate("chart.data.datasets[1].data")
    selector="#legend" if page.evaluate("selected.length") else "#chart-analysis-legend"
    page.locator(selector+" .remove-series").first.click()
    page.wait_for_function("chart.data.datasets.length===1",timeout=5000)
    if not page.evaluate("""([spec,values])=>{
        const message=document.querySelector('.command-result').textContent;
        return /Headline (?:PCE|CPI)/i.test(message) && !/excluding|energy/i.test(message) &&
            JSON.stringify(chart.data.datasets[0].data)===JSON.stringify(values) &&
            (spec==='cpi' || (selected.join()==='headline' && $('series-badge').textContent==='1'));
    }""",[spec,before]):
        return "Headline values, picker or description incorrect after removing exclusions"
    if spec!="cpi":
        page.locator("#series-picker summary").click()
        box=page.locator('#series-menu input[value="headline"]').first
        if not box.is_checked():
            return "Headline PCE should already be checked"
        page.locator("#series-done").click()
        if page.evaluate("chart.data.datasets.length")!=1:
            return "Duplicate headline after opening picker"
    click_chart_history(page)
    page.wait_for_function("chart.data.datasets.length===2 && !$('inflation-builder').hidden",timeout=6000)


def check_horizon_range(page,spec):
    if problem:=check_horizon_series_return(page,spec):
        return problem
    periods="[$('start').value,$('end').value,chart.data.labels.length]"
    initial=page.evaluate(periods)
    page.locator('[data-years="10"][aria-pressed="true"]').click(timeout=4000)
    if initial!=page.evaluate(periods) or initial[2]!=121:
        return "Pressing the active 10Y range changed the dates or observation count"


def check_download_name(page,spec):
    date=page.evaluate("treasuryCurveQuery ? treasuryCurveChart.data.datasets[0].label : $('end').value")
    for ext in ("csv","png"):
        with page.expect_download(timeout=12000) as saved:
            click_chart_action(page, "#"+ext)
        name=saved.value.suggested_filename
        if not name.startswith("chart-genie-"+spec+"-") or date not in name or not name.endswith("."+ext):
            return "Filename missing the chart or date: "+name


def check_range_while_loading(page, spec):
    # Keep the real data and control handlers. Hold history loads until the
    # next user edit, even on a fast connection. Cached series may be instant.
    page.evaluate("""() => {
      const ensure = DashboardData.ensure;
      let resume;
      const gate = new Promise(resolve => resume = resolve);
      DashboardData.ensure = async (...args) => { await gate; return ensure(...args); };
      window.releaseHistoryLoad = () => {
        DashboardData.ensure = ensure;
        resume();
        delete window.releaseHistoryLoad;
      };
    }""")
    field = measure_control(page,spec["id"])
    try:
        choose_measure(page,spec["id"],spec["value"])
        page.locator(f'[data-years="{spec["years"]}"]').click()
    finally:
        page.evaluate("window.releaseHistoryLoad()")
    page.wait_for_function("id => !document.getElementById(id).disabled", arg=spec["id"])
    window = page.evaluate("chartViewSnapshot().range")
    first = str(int(window["end"][:4]) - int(spec["years"])) + window["end"][4:]
    if field.input_value() != spec["value"] or window["years"] != spec["years"] or window["start"] != first:
        return f"Changing {spec['id']} and choosing {spec['years']}Y left {field.input_value()} and {window}"


def check_slide_comparison(page, spec):
    def choose(key, value):
        page.select_option("#" + key, value)
        page.wait_for_function("k=>!$(k).disabled", arg=key)

    if spec == "pairedShare":
        choose("band-view", "above")
        choose("band-weight", "equal")
        choose("band-index", "core_pce")
    elif spec == "pairedHorizon":
        page.evaluate(SNAPSHOT, "switch to core")
        expect(page.locator("#trend-category")).to_have_value("pce-core")
    state = page.evaluate("JSON.stringify(chartHistoryState())")
    size = page.viewport_size
    page.emulate_media(reduced_motion="reduce")
    view = page.locator("#chart-slideshow[open]")
    page.locator(".slideshow-launch:visible").click()
    try:
        view.locator("#ic-play").click(timeout=20000)
        picker = view.locator("#ic-picker")
        count = 2 if spec == "pairedShare" else 4
        if picker.locator("option").count() != count:
            return f"Expected {count} comparisons for {spec}"
        if spec == "pairedHorizon":
            if view.locator("#ic-title").inner_text() != "Headline & core PCE":
                return "Core PCE should open its paired horizon chart"
            for i in range(count):
                picker.select_option(index=i)
                if view.locator("#ic-columns path").count() != (15 if i % 2 else 10):
                    return "Paired horizon chart lost a category or period"
        else:
            if spec == "flowRates":
                if view.locator("#ic-title").inner_text() != "From unemployment":
                    return "The active job flow should select its comparison"
                fit = view.locator("#ic-fit")
                fit.focus()
                for _ in range(2):
                    page.keyboard.press("ArrowRight")
                    if not fit.evaluate("el=>el.getRootNode().activeElement===el"):
                        return "Slide navigation lost keyboard focus"
            if spec == "pairedShare" and ("PCE" not in view.locator("#ic-title").inner_text() or
                                           "Equal weights" not in view.locator("#ic-key").inner_text()):
                return "Breadth lost the selected family or weighting"
            dates = set()
            view.locator("#ic-fit").uncheck()
            grid = view.locator("#ic-grid").inner_html()
            for i in range(count):
                picker.select_option(index=i)
                series = view.locator("#ic-compare small").all_text_contents()
                expected = (2, 2, 3, 2)[i] if spec == "flowRates" else 2 if spec == "pairedShare" else 3
                if len(series) != expected or view.locator("#ic-line path").count() != expected:
                    return f"Expected {expected} lines and labels on {spec} slide {i+1}"
                if view.locator("#ic-grid").inner_html() != grid:
                    return "Shared comparison scale changed"
                if spec == "pairedShare" and series != ["Headline", "Core"]:
                    return "Expected headline and core together"
                if spec in ("oilCurves", "rateCurves"):
                    dates.update(series)
                    if not all(view.locator("#ic-compare b").evaluate_all(
                            "(nodes,unit)=>nodes.map(n=>n.textContent.includes(unit))", "$" if spec == "oilCurves" else "%")):
                        return "Missing curve reading at the shared maturity"
                hit = view.locator("#ic-hit")
                hit.press("Home")
                if hit.get_attribute("aria-valuenow") != "1":
                    return "Keyboard inspection missed first period"
                hit.press("ArrowRight")
                description = view.locator("#ic-description").text_content()
                if hit.get_attribute("aria-valuenow") != "2" or description != hit.get_attribute("aria-valuetext"):
                    return "Accessible inspection did not advance with the display"
                if not all(v in description for v in [*series, *view.locator("#ic-compare b").all_text_contents(),
                                                       view.locator("#ic-month").inner_text()]):
                    return "Stale date, measure or reading during inspection"
                if spec == "flowRates":
                    fit.check()
                    if hit.get_attribute("aria-valuenow") != "2":
                        return "Fitting the chart discarded the inspected month"
                    fit.uncheck()
            if dates and len(dates) != 12:
                return "Market comparisons lost or duplicated a date"
        for width, height in ((320, 640), (568, 320)):
            page.set_viewport_size({"width":width, "height":height})
            page.wait_for_timeout(100)
            for i in range(count):
                picker.select_option(index=i)
                if not view.evaluate("""el=>{
                  const bounds=el.getBoundingClientRect();
                  const visible=n=>{const r=n.getBoundingClientRect();
                    return !r.width || (r.left>=bounds.left && r.right<=bounds.right &&
                      r.top>=bounds.top && r.bottom<=bounds.bottom+1)};
                  return el.scrollWidth<=el.clientWidth+1 &&
                    [...el.querySelectorAll('#ic-compare small,#ic-compare b,#ic-next,#ic-speed,#ic-picker')].every(visible);
                }"""):
                    return f"Comparison clipped at {width}px on {spec} slide {i+1}"
    finally:
        page.keyboard.press("Escape")
        view.wait_for(state="detached")
        page.set_viewport_size(size)
        page.emulate_media(reduced_motion=None)
    if page.evaluate("JSON.stringify(chartHistoryState())") != state:
        return "Slide inspection changed the underlying chart"


def check_slide_state(page, spec):
    def choose(key, value):
        page.select_option("#" + key, value)
        page.wait_for_function("k=>!$(k).disabled", arg=key)

    if spec == "equalContributions":
        choose("band-view", "above")
        choose("band-weight", "equal")
        choose("band-view", "bands")
    elif spec == "partialBenchmark":
        page.evaluate(SNAPSHOT, "average 2025-2026")
        choose("trend-category", "cpi")
        page.wait_for_function("$('briefing-subtitle').innerText.includes('Partial benchmark')")
    elif spec == "missingTiming":
        choose("contribution-index", "CPI")
        choose("contribution-basket", "Core")
        page.locator('[data-years="2"]').click()
    else:
        return f"Unknown slideshow scenario {spec}"

    view = page.locator("#chart-slideshow[open]")
    page.locator(".slideshow-launch:visible").click()
    try:
        view.locator("#ic-play").click(timeout=20000)
        key = view.locator("#ic-key").inner_text()
        if spec == "equalContributions":
            if "Expenditure weights" not in key or "Equal weights" in key:
                return f"Breadth contributions used the share view's weights: {key}"
        elif spec == "partialBenchmark":
            if "Partial benchmark" not in key or not re.search(r"\d+ of 24 months", key):
                return f"Slideshow lost the partial benchmark warning: {key}"
        else:
            labels = page.evaluate("chart.data.labels.slice()")
            box = view.locator("#ic-hit").bounding_box()
            for month, missing in [("2026-07", True), ("2026-11", False)]:
                x = box["x"] + box["width"] * (labels.index(month) + .5) / len(labels)
                page.mouse.move(x, box["y"] + box["height"] / 2)
                date = datetime.strptime(month, "%Y-%m").strftime("%b %Y")
                view.locator("#ic-month").filter(has_text=date).wait_for(timeout=5000)
                description = view.locator("#ic-description").text_content()
                total = view.locator("#ic-total").inner_text()
                if date not in description or total not in description or ("Breakdown unavailable" in description) != missing:
                    return f"Stale slideshow reading for {date}: {description}"
    finally:
        if view.locator("#ic-exit").is_visible():
            view.locator("#ic-exit").click()
            view.wait_for(state="detached")


def check_slide_readability(page, spec):
    size=page.viewport_size
    def choose(key,value):
        choose_measure(page,key,value)
        page.wait_for_function("k=>!$(k).disabled",arg=key)
    if "compare" in spec:
        choose("labor-compare",spec["compare"])
    elif "cpiGaps" in spec and "index" in spec:
        choose("contribution-index",spec["index"])
        choose("contribution-basket",spec["basket"])
    elif "within" in spec:
        choose("labor-within",spec["within"])
        page.get_by_role("button",name=re.compile(r"^(remove|hide).*women",re.I)).click()
    elif "state" in spec:
        choose("labor-compare","state")
        page.locator("#labor-states summary").click()
        page.locator('#labor-states input[value="tx"]').uncheck()
        page.locator("#labor-states button").click()
        page.wait_for_function("$('labor-states').codes.length===1 && !$('labor-compare').disabled")
    elif spec.get("autoCounts"):
        choose("flow-measure","count")
    view=page.locator("#chart-slideshow[open]")
    page.emulate_media(reduced_motion="reduce")
    try:
        page.locator(".slideshow-launch:visible").click()
        view.locator("#ic-play").click(timeout=20000)
        picker=view.locator("#ic-picker")
        if "horizons" in spec:
            for width in spec["horizons"]:
                page.set_viewport_size({"width":width,"height":800})
                page.wait_for_timeout(120)
                positions=[]
                for i in range(4):
                    picker.select_option(index=i)
                    positions.append(view.locator("#ic-next").bounding_box()["y"])
                    aligned=view.evaluate("""(el,groups)=>{
                        const values=[...el.querySelectorAll('#ic-mobile span')];
                        const bars=el.querySelectorAll('#ic-columns path');
                        if(!values.length || !el.querySelector('#ic-mobile').offsetWidth)
                            return el.querySelectorAll('#ic-readout text').length>=bars.length+5;
                        if(values.length!==groups*5)return false;
                        const rect=n=>n.getBoundingClientRect();
                        return values.every((v,k)=>{
                            const j=k%5;
                            const mid=(rect(bars[j*groups]).left+rect(bars[(j+1)*groups-1]).right)/2;
                            return Math.abs(rect(v).left+rect(v).width/2-mid)<2 && v.innerText;
                        });
                    }""",2 if i%2==0 else 3)
                    if not aligned:
                        return f"Horizon values missing or misaligned at {width}px on slide {i+1}"
                if spec["stableNext"] and max(positions)-min(positions)>1:
                    return f"Playback controls shift at {width}px: {positions}"
            if "resizeOnPick" in spec:
                # Resize and select in one task, before ResizeObserver can correct a stale layout.
                stale=view.evaluate("""(el,width)=>{
                    el.style.width=width+"px";
                    const picker=el.querySelector('#ic-picker');
                    picker.selectedIndex=0;
                    picker.dispatchEvent(new Event('change'));
                    const plot=el.querySelector('#ic-plot'),box=el.querySelector('#ic-view').viewBox.baseVal;
                    const rows=el.querySelector('#ic-mobile');
                    const values=rows.offsetWidth ? rows.querySelectorAll('span').length : 0;
                    if(box.width!==plot.clientWidth || box.height!==plot.clientHeight || values!==10)
                        return {plot:[plot.clientWidth,plot.clientHeight],view:[box.width,box.height],values};
                }""",spec["resizeOnPick"])
                if stale:
                    return f"First slide used stale dimensions or missing compact values after resize: {stale}"
        elif "compare" in spec:
            if picker.locator("option").count()!=spec["measures"]:
                return "Expected all education measures"
            for i in range(spec["measures"]):
                picker.select_option(index=i)
                key=view.locator("#ic-key").inner_text()
                if key.lower().count(spec["qualifier"])!=1:
                    return f"Expected one age qualifier on education slide {i+1}: {key}"
        elif "single" in spec or "state" in spec:
            if picker.locator("option").count()!=2:
                return "A single labor group should pair participation and employment"
            for i in range(2):
                picker.select_option(index=i)
                if view.locator("#ic-line path").count()!=(2 if i==0 else 1):
                    return "Wrong number of labor measures in a single-group comparison"
                for key in ("single","state","qualifier"):
                    if key in spec and spec[key] not in view.locator("#ic-key").inner_text():
                        return "Missing demographic context "+spec[key]
        elif "autoCounts" in spec:
            picker.select_option(index=0)
            ticks=view.locator("#ic-grid")
            fit=view.locator("#ic-fit")
            if not fit.is_checked():
                return "Large counts should be fitted too"
            fit.uncheck()
            shared=ticks.text_content()
            fit.check()
            for i in (1,2,3):
                picker.select_option(index=i)
                if not fit.is_checked() or ticks.text_content()==shared:
                    return "Small job counts did not expand automatically"
                fitted=ticks.text_content()
                fit.uncheck()
                if ticks.text_content()!=shared:
                    return "Unchecking Fit slide did not restore the shared scale"
                fit.check()
                if ticks.text_content()!=fitted:
                    return "Fit slide did not restore the per-slide scale"
        elif "cpiGaps" in spec:
            picker.select_option(label=spec.get("basket","Headline")+" CPI")
            if spec.get("adjustment") and spec["adjustment"] not in view.locator("#ic-key").inner_text():
                return "Missing timing adjustment on the current slide"
            readings=view.evaluate("""el=>{
                const hit=el.querySelector('#ic-hit'),r=hit.getBoundingClientRect(),out={};
                for(let i=0;i<512;i++){
                    hit.dispatchEvent(new PointerEvent('pointermove',{pointerType:'mouse',clientX:r.left+r.width*i/512}));
                    out[el.querySelector('#ic-month').textContent]=[el.querySelector('#ic-total').textContent,el.querySelector('#ic-key').textContent];
                }
                return out;
            }""")
            for date,rate in spec["cpiGaps"].items():
                label=datetime.strptime(date,"%Y-%m").strftime("%b %Y")
                value,note=readings.get(label,(None,""))
                if value!=rate or "Breakdown unavailable" not in note:
                    return f"Missing annual rate or breakdown notice in {label}: {value}, {note}"
                if spec.get("adjustment") and spec["adjustment"] not in note:
                    return f"Missing timing adjustment in {label}: {note}"
            if gap:=spec.get("fitGap"):
                target=datetime.strptime(gap["month"],"%Y-%m")
                rate=spec["cpiGaps"][gap["month"]]
                hit=view.locator("#ic-hit")
                if gap.get("pointerExit"):
                    hit.hover()
                else:
                    page.mouse.move(0,0)
                hit.press("End")
                end=datetime.strptime(view.locator("#ic-month").inner_text(),"%b %Y")
                for _ in range((end.year-target.year)*12+end.month-target.month):
                    page.keyboard.press("ArrowLeft")
                if gap.get("pointerExit"):
                    page.mouse.move(0,0)
                page.keyboard.press("Shift+Tab")
                page.keyboard.press("Shift+Tab")
                fit=view.locator("#ic-fit")
                expect(fit).to_be_focused()
                other=390 if size["width"]>650 else 1200
                for fitted,width in ((False,other),(True,size["width"])):
                    page.keyboard.press("Space")
                    if fit.is_checked()!=fitted:
                        return "Space did not toggle Fit slide"
                    for step in ("toggle","resize"):
                        if step=="resize":
                            svg=view.locator("#ic-view")
                            previous=svg.get_attribute("viewBox")
                            page.set_viewport_size({**size,"width":width})
                            expect(svg).not_to_have_attribute("viewBox",previous)
                        month=view.locator("#ic-month").inner_text()
                        value=view.locator("#ic-total").inner_text()
                        note=view.locator("#ic-key").inner_text()
                        if month!=target.strftime("%b %Y") or value!=rate or gap["note"] not in note:
                            return f"Lost timing reading after {step} with Fit slide {fitted}: {month}, {value}, {note}"
        elif "contrast" in spec:
            # Resolve color-mix through a canvas so the browser handles the color space.
            if not view.evaluate("""(el,minimum)=>{
              const c=document.createElement('canvas').getContext('2d');
              const labels=[...el.querySelectorAll('#ic-readout text,#ic-mobile .ic-pair')].filter(n=>n.getClientRects().length);
              return labels.length>0 && labels.every(n=>{
                const style=getComputedStyle(n);
                c.fillStyle=n instanceof SVGElement?style.fill:style.color;
                c.fillRect(0,0,1,1);
                const rgb=c.getImageData(0,0,1,1).data;
                const light=[.2126,.7152,.0722].reduce((sum,k,i)=>{
                    const v=rgb[i]/255;
                    return sum+k*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
                },0);
                return 1.05/(light+.05)>=minimum;
              });
            }""",spec["contrast"]):
                return "Low-contrast slideshow readout"
        elif spec.get("curveTransition"):
            # Compare the complete set of dated curves through the transition.
            pair=view.evaluate("""el=>{
              const p=el.querySelector('#ic-picker'),paths=[];
              for(let i=0;i<p.options.length;i++){
                p.selectedIndex=i;p.dispatchEvent(new Event('change'));
                const d=[...el.querySelectorAll('#ic-line path')].map(n=>n.getAttribute('d'));
                if(i && paths[i-1].some((s,k)=>s.split('L').length!==d[k]?.split('L').length))
                  return [i-1,paths[i-1],d];
                paths.push(d);
              }
              return [paths.length-2,...paths.slice(-2)];
            }""")
            if pair:
                page.emulate_media(reduced_motion="no-preference")
                if not view.evaluate("""(el,[target,prev,next])=>{
                  const p=el.querySelector('#ic-picker');
                  p.selectedIndex=target;p.dispatchEvent(new Event('change'));
                  return new Promise(resolve=>{
                    const check=()=>{
                      const paths=[...el.querySelectorAll('#ic-line path')];
                      const labels=[...el.querySelectorAll('#ic-line text')].map(t=>t.getBoundingClientRect());
                      if(paths.some(a=>![...prev,...next].includes(a.getAttribute('d'))) ||
                          labels.some((r,i)=>i && r.left<labels[i-1].right))return resolve(false);
                      if(el.querySelector('#ic-line circle'))return resolve(true);
                      requestAnimationFrame(check);
                    };
                    check();
                  });
                }""",pair):
                    return "Curve transition distorted a contract or overlapped delivery labels"
    finally:
        page.keyboard.press("Escape")
        page.set_viewport_size(size)
        page.emulate_media(reduced_motion=None)


def check_slide_detail(page, spec, viewport=None):
    if spec=="prices":
        keep_latest_oil_month(page)
        page.locator("#oil-months select").first.select_option(label="Dec 2025")
        page.wait_for_function("()=>briefingView.model.date.startsWith('2025-12')")
        labels=page.evaluate("chart.scales.y.ticks.map(t=>t.label)")
        if len(labels)<2 or any(not re.fullmatch(r"\$\d+(?:\.\d{1,2})?",t) for t in labels):
            return "Unexpected WTI price ticks "+str(labels)
        return
    if spec in ("csv","png"):
        open_path_dates(page)
        page.locator("#path-add-date").click()
        page.keyboard.press("Escape")
        page.locator("#path-date-2").wait_for()
        open_chart_menu(page, "#chart-export")
        target=page.locator("#"+spec)
        target.scroll_into_view_if_needed()
        bounds=target.bounding_box()
        with page.expect_download(timeout=5500) as saved:
            page.mouse.click(bounds["x"]+bounds["width"]/2,bounds["y"]+bounds["height"]/2,delay=125)
        if not saved.value.suggested_filename.endswith("."+spec):
            return "First download after canceling a path date failed"
        return
    def choose(key,value):
        choose_measure(page,key,value)
        page.wait_for_function("key=>!$(key).disabled",arg=key)
    if spec in ("cpi-headline","components"):
        choose("waterfall-measure" if spec=="cpi-headline" else "trend-category",spec)
        spec="Shelter"
    elif spec=="Shelter":
        choose("contribution-index","CPI")
        choose("contribution-rate","monthly")
    if spec=="monthlyAutoScale":
        choose("contribution-rate","monthly")
    if spec=="autoCounts":
        choose("flow-measure","count")
        page.locator('[data-years="1"]').first.click()
    if spec=="unemployment":
        choose("labor-measure",spec)
        page.locator('[data-years="2"]').first.click()
    size=page.viewport_size
    page.locator(".slideshow-launch:visible").click()
    view=page.locator("#chart-slideshow[open]")
    play=view.locator("#ic-play")
    play.wait_for(timeout=15000)
    try:
        if spec=="landscape":
            width,height=viewport or (568,320)
            page.set_viewport_size({"width":width,"height":height})
            page.wait_for_timeout(250)
            ok=view.evaluate("""el=>{
              const box=el.getBoundingClientRect();
              return ['play','prev','next','speed','exit','picker','fit'].every(id=>{
                const b=el.querySelector('#ic-'+id).getBoundingClientRect();
                return b.top>=box.top-1 && b.bottom<=box.bottom+1 && b.left>=box.left-1 && b.right<=box.right+1;
              }) && el.querySelector('#ic-plot').clientHeight>=100;
            }""")
            if not ok or play.inner_text().strip()!="Pause":
                return "Slideshow controls unavailable after rotating a small phone"
        elif spec=="axisMotion":
            play.click()
            page.emulate_media(reduced_motion="no-preference")
            try:
                result=view.evaluate("""async el=>{
                  const get=id=>el.querySelector('#ic-'+id);
                  const picker=get('picker'), grid=get('grid'), before=grid.innerHTML;
                  picker.value=Array.from(picker.options).find(o=>o.text==='PCE goods').value;
                  picker.dispatchEvent(new Event('change'));
                  const frames=new Set(),start=performance.now();
                  let cue=false;
                  while(performance.now()-start<3500){
                    await new Promise(requestAnimationFrame);
                    frames.add(grid.innerHTML);
                    cue ||= get('player').classList.contains('ic-rescaling') && get('scale').textContent.startsWith('Y-axis ');
                    if(get('line').querySelector('circle') && get('title').textContent==='PCE goods')break;
                  }
                  return [cue,frames.size>2,before!==grid.innerHTML,get('view').getAttribute('aria-label').includes(get('scale').textContent)];
                }""")
                if not all(result):
                    return "Missing y-axis animation or new range announcement "+str(result)
            finally:
                page.emulate_media(reduced_motion=None)
        elif spec in ("autoCounts","unemployment","monthlyAutoScale"):
            ticks=view.locator("#ic-grid")
            if not view.locator("#ic-fit").is_checked():
                return "Expected the initial fitted scale"
            before=ticks.text_content()
            play.click()
            view.locator("#ic-fit").uncheck(timeout=2500)
            if play.inner_text().strip()!="Resume" or before==ticks.text_content():
                return "Shared and fitted axes should differ for this slide"
            view.locator("#ic-fit").check(timeout=2500)
            play.click()
            if before!=ticks.text_content() or not view.locator("#ic-fit").is_checked():
                return "Slideshow did not keep the fitted scale during playback"
        else:
            play.click()
            labels=view.locator("#ic-key, #ic-readout, #ic-mobile").all_text_contents()
            if spec not in "".join(labels):
                return "Missing "+spec+" on slide "+str(labels)
    finally:
        page.set_viewport_size(size)
        view.locator("#ic-exit").click()


def check_slide_colors(page, comparison):
    flows=comparison=="EU"
    if flows:
        page.locator('[data-flow="EU"]').click()
        page.wait_for_function("()=>$('job-flows').codes.includes('EU')")
    else:
        for key,value in (("labor-measure","employment"),("labor-compare",comparison)):
            page.select_option("#"+key,value)
            page.wait_for_function("key=>!$(key).disabled",arg=key)
        if page.locator("#chart-options").is_visible():
            click_chart_action(page, "#series-label-toggle")
    colors=page.evaluate("chart.data.datasets.map(d=>d.borderColor)")
    if len(colors)<2:
        return "Expected multiple labor groups"
    page.locator(".slideshow-launch:visible").click()
    view=page.locator("#chart-slideshow[open]")
    view.locator("#ic-play").click()
    if flows:
        view.locator("#ic-picker").select_option(label="Leaving employment")
    for step in range(1 if flows else 2):
        if step:
            view.locator("#ic-next").click()
        page.wait_for_function("""() => {
            const el=$('slideshow-host').shadowRoot;
            return el.querySelector('#ic-title').textContent===el.querySelector('#ic-picker').selectedOptions[0].text &&
                el.querySelector('#ic-line circle');
        }""",timeout=4500)
        actual=view.locator("#ic-line path").evaluate_all("ps=>ps.map(p=>p.getAttribute('stroke'))")
        if flows:
            if len(set(actual))!=2 or actual[0]!=colors[-1]:
                return f"Employed to unemployed lost its selected color: {colors[-1]} vs {actual}"
        elif actual!=colors:
            return f"{comparison} chart colors {colors} became {actual} in the slideshow"
    view.locator("#ic-exit").click()


def check_slide_dates(page, width):
    size=page.viewport_size
    page.set_viewport_size({"width":width,"height":740})
    try:
        page.locator('[data-years="1"]').first.click()
        page.locator(".slideshow-launch:visible").click()
        view=page.locator("#chart-slideshow[open]")
        view.locator("#ic-play").click()
        for i in range(2):
            if i:
                view.locator("#ic-next").click()
            page.wait_for_function("()=>$('slideshow-host').shadowRoot.querySelector('#ic-line circle')")
            warning=view.evaluate("""el=>{
                const get=selector=>el.querySelector(selector);
                const month=get('#ic-month').textContent;
                const center=box=>box.left+box.width/2;
                const last=center(get('#ic-line circle').getBoundingClientRect());
                const ticks=[...el.querySelectorAll('#ic-line text')];
                const label=ticks.at(-1);
                if(!label || label.textContent!==month || Math.abs(last-center(label.getBoundingClientRect()))>2)
                    return 'Final month not centered under the endpoint for '+month;
                let prev=0;
                for(const tick of ticks){
                    const box=tick.getBoundingClientRect();
                    if(box.left<=prev || box.right>innerWidth) return 'Date labels overlap or overflow';
                    prev=box.right;
                }
            }""")
            if warning:
                return warning
    finally:
        page.keyboard.press("Escape")
        page.set_viewport_size(size)


def check_presentation_detail(page,spec):
    if isinstance(spec,int):
        size=page.viewport_size
        try:
            page.set_viewport_size({"width":spec,"height":700})
            page.locator('.waterfall-recent [data-lag="1"]').click()
            page.wait_for_function("chart.width<=340 && !$('waterfall-measure').disabled")
            problem=page.evaluate("""()=>{
                const ctx=chart.ctx, old=ctx.fillText, labels=[];
                ctx.fillText=function(name,x,y,max){
                    if(Number.isFinite(max) && /^[+−0-9]/.test(name))
                        labels.push({x,w:Math.min(this.measureText(name).width,max)});
                    return old.apply(this,arguments);
                };
                try {chart.config.plugins.find(p=>p.id==='waterfallSteps').afterDatasetsDraw(chart)}
                finally {ctx.fillText=old}
                if(labels.length!==briefingView.model.bars.length)return 'Missing category values';
                if(labels.some(({x,w},i)=>i && x-labels[i-1].x-(w+labels[i-1].w)/2<4))
                    return 'One-month changes run together at '+innerWidth+'px';
            }""")
            return problem
        finally:
            page.set_viewport_size(size)
    for key,value in (("labor-measure",spec),("labor-compare","education")):
        page.select_option("#"+key,value)
        page.wait_for_function("key=>!$(key).disabled",arg=key)
    page.select_option("#labor-within",label="Women")
    page.wait_for_function("!$('labor-within').disabled")
    if not page.locator("#labor-adjustment").is_visible():
        return "Missing education adjustment note"
    page.locator('[data-years="2"]').first.click()
    page.locator(".slideshow-launch:visible").click()
    view=page.locator("#chart-slideshow[open]")
    view.locator("#ic-play").click()
    for selector in ("#ic-key","#ic-description"):
        label=view.locator(selector).text_content()
        if "Women" not in label or "Not seasonally adjusted" not in label:
            return "Missing labor context in "+selector+": "+label
    view.locator("#ic-exit").click()


def check_slide_scope(page, family):
    if family=="CPI":
        page.select_option("#contribution-index",family)
        page.wait_for_function("!$('contribution-index').disabled")
    page.select_option("#contribution-basket","Core")
    page.wait_for_function("!$('contribution-basket').disabled")
    original=page.evaluate("selected.join()")
    button=page.locator(".slideshow-launch:visible")
    if button.inner_text().strip()!="Slideshow":
        return "Unexpected notice on a complete core decomposition"
    open_series_controls(page)
    page.locator("#legend .remove-series:visible").last.click()
    page.wait_for_function("ids=>selected.join()!==ids",arg=original)
    remaining=page.evaluate("selected.join()")
    if "full breakdown" not in button.inner_text().lower():
        return "No notice that slides show the full decomposition"
    button.click()
    dialog=page.locator("#chart-slideshow[open]")
    dialog.locator("#ic-play").click()
    if "Full breakdown" not in dialog.locator("#ic-key").inner_text():
        return "Slide omits full-breakdown note"
    dialog.locator("#ic-exit").click()
    if remaining!=page.evaluate("selected.join()"):
        return "Exiting slideshow restored removed series"
    click_chart_history(page)
    page.wait_for_function("ids=>!historyBusy && selected.join()===ids",arg=original)
    if button.inner_text().strip()!="Slideshow":
        return "Full-breakdown notice persisted after Undo"


def check_basket_export(page,spec):
    def ready():
        page.wait_for_function("!$('inflation-builder').busy")

    def check_png(extra=None):
        return page.evaluate("""async ({spec,extra})=>{
            const proto=CanvasRenderingContext2D.prototype, draw=proto.fillText, notes=[], sources=[];
            proto.fillText=function(text,...args){
                if(this.canvas.width===2400 && this.canvas.height===1400){
                    if(this.font.startsWith("34px")) notes.push(String(text));
                    if(this.font.startsWith("36px")) sources.push(String(text));
                }
                return draw.call(this,text,...args);
            };
            try {await createChartPNG();} finally {proto.fillText=draw;}
            const note=notes.join(" ");
            if(!sources.join(" ").includes(spec.source) || notes.length>spec.maxLines+Number(!!extra) ||
                !note.includes("Chart Genie estimate") || !/volatil/i.test(note) || !/monthly/i.test(note) ||
                !spec.cuts.every(n=>note.includes(n+"%")) || (extra && !note.includes(extra)))
                return "Expected a short volatility note and source, got "+notes.length+" lines: "+note.slice(0,150);
            const lists=spec.index ? $("basket-volatility-note").querySelectorAll("tbody tr") :
                $("basket-series-notes").querySelectorAll("ol li");
            const count=chartAnalysis.reduce((n,e)=>n+(e.volatility?.ids.length || 0),0);
            if(!count || lists.length!==count) return "The interactive exclusion list must remain complete";
        }""",{"spec":spec,"extra":extra})

    if spec.get("index"):
        page.select_option("#basket-index",spec["index"])
        ready()
        page.select_option("#basket-volatility",str(spec["cuts"][0]))
        ready()
    if issue:=check_png():
        return issue
    if spec.get("category"):
        page.locator("#basket-series [data-slot]").nth(spec["cuts"].index(spec["editCut"])).click()
        page.locator("#basket-choices summary").click()
        page.locator(f'#basket-tree [aria-label="{spec["category"]}"]').first.click()
        ready()
        page.locator("#basket-done").click()
        page.locator("#basket-close").click()
        return check_png(spec["category"])


def check_basket_source(page,spec):
    family,categories,source=spec
    page.select_option("#basket-index",family)
    page.wait_for_function("!$('inflation-builder').busy")
    page.locator("#basket-choices summary").click()
    for count,label in enumerate(categories,1):
        page.locator(f'#basket-tree [aria-label="{label}"]').first.click()
        page.wait_for_function("""([family,count])=>!$('inflation-builder').busy &&
            $('inflation-builder').historyState().sets[family].length===count""",arg=[family,count],timeout=6000)
    page.locator("#basket-done").click()
    set_basket_headline(page)
    page.wait_for_function("!$('inflation-builder').busy && chart.data.datasets.length===2")
    return page.evaluate("""async ([family,source])=>{
        const proto=CanvasRenderingContext2D.prototype,draw=proto.fillText,labels=[];
        proto.fillText=function(text,...args){
            if(this.canvas.width===2400 && this.canvas.height===1400)labels.push(String(text));
            return draw.call(this,text,...args);
        };
        try {await createChartPNG();} finally {proto.fillText=draw;}
        const text=labels.join(" ");
        if(!text.includes(source) || !text.includes(family==="cpi"?"BLS":"BEA") ||
            (source!=="Chart Genie estimate" && text.includes("Chart Genie estimate")))
            return "Unexpected " + family+" attribution: "+text.slice(-300);
    }""",[family,source])


def check_timing_context(page, spec):
    family,basket,years=spec
    for key,option in (("contribution-index",family),("contribution-basket",basket)):
        page.select_option("#"+key,label=option)
        page.wait_for_function("key=>!$(key).disabled",arg=key)
    page.locator(f'[data-years="{years}"]').first.click()
    hint="Months 1–3 are most recent"
    if not page.evaluate("""async note=>{
        const proto=CanvasRenderingContext2D.prototype,draw=proto.fillText,labels=[];
        proto.fillText=function(text,...args){labels.push(String(text));return draw.call(this,text,...args);};
        try {await createChartPNG();} finally {proto.fillText=draw;}
        return labels.some(s=>s.includes(note));
    }""",hint):
        return "PNG missing chronological direction for "+family
    page.locator(".slideshow-launch:visible").click()
    dialog=page.locator("#chart-slideshow[open]")
    dialog.locator("#ic-play").click()
    if hint not in dialog.locator("#ic-key").inner_text():
        return "Slideshow missing chronological direction for "+family
    dialog.locator("#ic-exit").click()


def check_index_context(page, spec):
    state = """view=>{
        if (view==='bands' && !$('inflation-bands').hidden) return $('band-index').value;
        if (['parts','timing'].includes(view) && !$('basket-control').hidden &&
                Boolean(chartSeries().some(s=>s.timing_scope))===(view==='timing'))
            return ($('contribution-basket').selectedIndex===1?'core_':'')+$('contribution-index').value.toLowerCase();
        if (view==='custom' && !$('inflation-builder').hidden) {
            const {family,sets}=$('inflation-builder').historyState();
            const ids=sets[family];
            if (!ids.length) return family;
            const pair=family==='pce'?[73,371]:['cpi_detail_saf1','cpi_detail_sa0e'];
            if (ids.length===2 && pair.every(id=>ids.includes(id))) return 'core_'+family;
        }
        const cmd=briefingView?.command;
        if (cmd && ((view==='trend' && cmd.kind==='headline') || (view==='change' && cmd.kind==='waterfall')))
            return (cmd.only==='core'?'core_':'')+cmd.family;
        return null;
    }"""
    if spec["view"]=="bands":
        page.select_option("#band-view","above")
        page.wait_for_function("selected[0].startsWith('above_') && !$('band-cut').disabled")
        page.select_option("#band-cut","4")
        page.wait_for_function("selected[0].endsWith('_4') && !$('band-weight').disabled")
        page.select_option("#band-weight","equal")
        page.wait_for_function("selected[0].endsWith('_equal_4') && !$('band-weight').disabled")
    for step, target in zip(spec["steps"], spec["expected"], strict=True):
        reveal_command_box(page)
        field=page.locator("#chart-command")
        field.fill(step)
        field.press("Enter")
        # Parsing and execution take separate locks. Wait through both phases.
        page.wait_for_function("!$('chart-command').readOnly && !$('chart-command').value",timeout=20000)
        actual=page.evaluate(state,spec["view"])
        if actual!=target:
            return f"{step} expected {target} in {spec['view']}, got {actual}. "+page.locator(".command-result").inner_text()
        if spec["view"]=="bands" and page.evaluate("selected[0]")!="above_"+target+"_equal_4":
            return "Switch lost the 4% cutoff or equal weighting"


def check_return_chart(page, spec):
    mobile=page.viewport_size["width"]<=640
    if spec["compact"] and mobile:
        keys=page.locator("#series-key")
        if not keys.is_visible() or keys.bounding_box()["height"]>125:
            return "Missing or oversized compact color key"
        if keys.locator(".key-item").count()!=page.locator("#legend .series-choice").count():
            return "Color key does not describe every series"
        open_chart_menu(page,"#chart-options")
        page.locator("#edit-series").click()
        if not page.locator("#legend .series-options").first.is_visible():
            return "Series editor is unreachable"
        open_chart_menu(page,"#chart-options")
        page.locator("#edit-series").click()
    if spec["view"]=="parts":
        page.select_option("#contribution-index","CPI")
        page.wait_for_function("!$('contribution-index').disabled && $('contribution-index').value==='CPI'")
    if overlay:=spec.get("overlay"):
        page.evaluate("key=>runChartCommand('',{action:'preset',key})",overlay)
        if page.get_by_role("button",name=spec.get("exit","Previous chart"),exact=True).count()!=1:
            return "Overlay lost its separate exit to the underlying interactive chart"
    return_to_series(page, page.get_by_role("button",name="Back to time series",exact=True))
    if mobile:
        expect(page.locator(".chart-commands")).to_have_attribute("data-mobile-section", "ask")
        expect(page.locator("#chart-command")).to_be_visible()
    else:
        page.wait_for_function("$('return-to-series').hidden")
    if page.evaluate("selected")!=spec["returnTo"]:
        return "Return action did not restore the previous chart"
    click_chart_history(page)
    if mobile:
        expect(page.locator(".chart-commands")).to_have_attribute("data-mobile-section", "charts")
        expect(page.locator("#mobile-chart-title")).to_be_visible()
        expect_hidden_command_box(page)
    else:
        page.wait_for_function("!$('return-to-series').hidden")
    if spec["view"]=="parts" and page.input_value("#contribution-index")!="CPI":
        return "Undo after returning dropped the change to CPI"


def pick_stack_month(page, side, month):
    open_stack_options(page)
    button = page.locator("#stack-" + side)
    button.click()
    picker = page.locator("#stack-picker")
    picker.locator("select").select_option(month[:4])
    # The picker lives outside Options. Moving focus there must keep the date controls visible.
    expect(button).to_be_visible()
    picker.locator(f'[data-month="{month}"]').click()
    expect(picker).to_be_hidden()
    expect(button).to_be_visible()
    close_stack_options(page)


def check_quarter_reselection(page, spec, request):
    month, end = spec["month"], spec["end"]
    open_stack_options(page)
    page.click("#stack-from")
    expect(page.locator("#stack-picker")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator("#stack-picker")).to_be_hidden()
    expect(page.locator("#stack-from")).to_be_focused()
    close_stack_options(page)
    page.select_option("#contribution-rate", "year")
    if not page.evaluate("""month=>{const m=chart.data.stackAverage;
            return m?.count===1 && m.from===month && m.to===month;
        }""", month):
        return "Cancelling a quarter selection changed the original monthly average"

    for starts in ([spec["firstQuarter"]], [end, spec["firstQuarter"]]):
        pick_stack_month(page, "from", month)
        pick_stack_month(page, "to", month)
        page.evaluate(SNAPSHOT, request)
        pick_stack_month(page, "to", end)
        for start in starts:
            pick_stack_month(page, "from", start)
        if not page.evaluate("""s=>{const m=chart.data.stackAverage;
                return m?.quarterly && m.count===2 && m.from===s.firstQuarter && m.to===s.end;
            }""", spec):
            return "Expected both selected quarters in the average"
        page.select_option("#contribution-rate", "year")
        if not page.evaluate("""s=>{
            const m=chart.data.stackAverage, values=data.series.find(r=>r.id===s.series).rates.year;
            const months=values.slice(data.dates.indexOf(s.start),data.dates.indexOf(s.end)+1);
            return m?.from===s.start && m.to===s.end && m.count===s.months &&
                months.length===s.months && months.every(Number.isFinite) &&
                Math.abs(m.rows.find(r=>r.id===s.series).average-months.reduce((a,b)=>a+b,0)/s.months)<1e-9;
        }""", spec):
            return "Quarter selections must include every month in the year-over-year average"


def check_stack_average(page, spec):
    toggle = page.locator("#stack-show")
    expect(toggle).to_be_hidden()
    open_stack_options(page)
    if not toggle.is_visible() or toggle.is_checked():
        return "Expected an available, unchecked stack comparison"
    set_stack_average(page)

    def correct(start, end, expected_rate=None):
        # The mobile summary changes the canvas height. Wait for Chart.js to
        # lay out the plot after toggling or restoring the comparison.
        page.wait_for_function("!!chart.data.stackAverage && chart.chartArea.height>100",timeout=4000)
        return page.evaluate("""([start,end,size,inline,minGap,expectedRate])=>{
            const model=chart.data.stackAverage, bars=stackedChartDatasets();
            if (expectedRate && bars.some(d=>d.economicRate!==expectedRate)) return false;
            const names=[...document.querySelectorAll("#stack-readings button")];
            if (model?.from!==start || model?.to!==end || model.rows.length!==size ||
                names.length!==size || bars.length!==size || chart.chartArea.width<38) return false;
            const recent=chart.data.labels.findLastIndex((date,i)=>bars.every(d=>Number.isFinite(d.data[i])));
            const values=bars.map(d=>data.series.find(s=>s.id===d.seriesId).rates[d.economicRate]);
            const complete=data.dates.map((d,i)=>i).filter(i=>data.dates[i]>=start && data.dates[i]<=end &&
                values.every(v=>Number.isFinite(v[i])));
            if (!complete.length || model.count!==complete.length || model.date!==chart.data.labels[recent]) return false;
            if (inline) {
                const {ctx,chartArea:area}=chart, text=ctx.fillText, fill=ctx.fillRect;
                const labels=[], slices=[];
                ctx.fillText=function(label,x,y,...args){
                    labels.push({label,x,y,width:ctx.measureText(label).width,align:ctx.textAlign});
                    return text.call(this,label,x,y,...args);
                };
                ctx.fillRect=function(x,y,w,h){
                    if(x>area.right && w>0) slices.push({x,w});
                    return fill.call(this,x,y,w,h);
                };
                try { chart.draw(); } finally { ctx.fillText=text; ctx.fillRect=fill; }
                // Only one additional stack, even if the latest month has negative components.
                if(slices.length!==size || slices.some(s=>s.x!==slices[0].x)) return false;
                const avg=slices[0].x+slices[0].w/2;
                const monthly=new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2,
                    useGrouping:false,signDisplay:"negative"});
                const fmt=v=>expectedRate==="monthly" ? monthly.format(v).replace("-","−") :
                    (Math.abs(v).toFixed(1)==="0.0"?"0.0":v.toFixed(1).replace("-","−"));
                if (chart.width<640) {
                    const current=chart.scales.x.getPixelForValue(recent);
                    const gap=slices[0].x-area.right;
                    if (gap<0 || gap>34 || area.width<chart.width*.47 ||
                            !chart.scales.x.ticks.some(t=>t.value===recent)) return false;
                    const totalRow=labels.find(t=>t.label==="Total" && t.y>area.bottom+44);
                    if (!totalRow) return false;
                    for (const [key,x] of [["latest",current],["average",avg]]) {
                        const total=fmt(model.rows.reduce((sum,r)=>sum+r[key],0))+"%";
                        if (!labels.some(t=>t.label===total && Math.abs(t.x-x)<1 && t.y===totalRow.y && t.align==="center")) return false;
                    }
                    for (const row of model.rows) {
                        const heading=labels.find(t=>t.label===row.name && t.y>area.bottom);
                        const aligned=(x,value)=>labels.some(t=>t.label===fmt(value) && Math.abs(t.x-x)<1 && t.y===heading.y);
                        if (!heading || !aligned(current,row.latest) || !aligned(avg,row.average)) return false;
                    }
                } else {
                    const values=labels.filter(t=>t.x>avg && t.y<=area.bottom).map(t=>t.label).sort();
                    if (values.join()!==model.rows.map(r=>fmt(r.average)).sort().join()) return false;
                    if (minGap) {
                        const readings=labels.filter(t=>t.x>area.right && t.x<slices[0].x);
                        let column;
                        for (const r of model.rows) {
                            const name=readings.find(t=>t.label===r.name && t.align==="left");
                            const value=readings.find(t=>t.y===name?.y && t.label===fmt(r.latest) && t.align==="right");
                            if (!name || !value || value.x-value.width-name.x-name.width<minGap-.01) return false;
                            column??=value.x;
                            if (value.x!==column) return false;
                        }
                    } else if (!model.rows.every(r=>labels.some(t=>t.label===r.name+" "+fmt(r.latest) &&
                            t.x>area.right && t.x<slices[0].x))) return false;
                }
            }
            const rects=names.map(b=>b.getBoundingClientRect()).sort((a,b)=>a.top-b.top);
            return rects.every((r,i)=>r.width>0 && r.right<=innerWidth+1 && (!i || r.top>=rects[i-1].bottom-1)) &&
              model.rows.every((row,i)=>{
                const j=bars.findIndex(d=>d.seriesId===row.id);
                const mean=complete.reduce((s,t)=>s+values[j][t],0)/complete.length;
                return Math.abs(row.average-mean)<1e-9 && row.latest===bars[j].data[recent] &&
                    row.color===bars[j].backgroundColor && names[i].title.includes(row.name);
              });
        }""", [start, end, spec["parts"], spec.get("inlineValues", False), spec.get("minLabelGap"), expected_rate])

    if not correct(spec["start"], spec["end"]):
        return "Stack labels or common-sample averages do not match the underlying series"
    if bounds := spec.get("clippedAxis"):
        if not page.evaluate("""([min,max])=>{
            const result=setChartYAxisBounds({axis:"left",min,max});
            return !result.error && chart.scales.y.min===min && chart.scales.y.max===max &&
                !chart.data.stackAverage && $("stack-readings").hidden && !$("stack-notice").hidden &&
                $("stack-notice").textContent.includes("axis") && $("stack-show").checked;
        }""", bounds):
            return "A fixed scale must not paint a comparison over the date labels"
        open_stack_options(page)
        expect(page.locator("#stack-notice")).to_be_visible()
        page.evaluate('setChartYAxisBounds({axis:"left",reset:true})')
        expect(toggle).to_be_visible()
        if page.locator("#stack-notice").is_visible() or not correct(spec["start"], spec["end"]):
            return "The comparison did not return after resetting the y-axis"
        close_stack_options(page)
    label = page.locator("#stack-readings button").last
    label.click()
    if label.get_attribute("aria-pressed") != "true":
        return "The category label did not highlight its contribution"
    label.click()
    click_chart_action(page, "#series-label-toggle")
    if page.locator("#legend [data-stack-part]:visible").count() != spec["parts"]:
        return "Category controls were not available for editing"
    click_chart_action(page, "#series-label-toggle")
    def periods():
        return page.evaluate("""()=>[$('start').value,$('end').value,chart.data.stackAverage.from,chart.data.stackAverage.to]""")

    open_stack_options(page)
    for side, value in (("from", spec["customStart"]), ("to", spec["customEnd"])):
        before=periods()
        button=page.locator("#stack-"+side)
        expect(page.locator("#chart-options[open] #stack-"+side)).to_be_visible()
        button.click()
        expect(button).to_be_visible()
        if spec.get("independentPickers"):
            picker=page.locator("#stack-picker")
            if not picker.evaluate("""p=>{
                const box=p.getBoundingClientRect();
                const controls=p.querySelectorAll("select,button");
                return box.left>=0 && box.right<=innerWidth && p.scrollWidth<=p.clientWidth+1 &&
                    controls.length===16 && [...controls].every(c=>{
                        const r=c.getBoundingClientRect();
                        return r.width>0 && r.height>=44 && r.left>=box.left && r.right<=box.right;
                    });
            }"""):
                return "Average month picker controls overflow or are too small"
            limit=before[3 if side=="from" else 2]
            year=picker.locator("select")
            year.select_option(limit[:4])
            if not picker.evaluate("""(p,[side,limit])=>{
                const start=side==="from";
                const arrows=p.querySelectorAll(".range-year-controls button");
                return arrows[start?1:0]?.disabled && [...p.querySelectorAll("[data-month]")].every(b=>
                    b.dataset.month===limit ? !b.disabled : (start?b.dataset.month<limit:b.dataset.month>limit) || b.disabled);
            }""",[side,limit]):
                return "Average picker allowed crossing the other endpoint"
            page.keyboard.press("Escape")
            if picker.is_visible() or not page.locator("#stack-"+side+":focus").count() or periods()!=before:
                return "Cancelling the average picker changed dates or lost focus"
            button.click()
        page.locator("#stack-picker select").select_option(value[:4])
        expect(button).to_be_visible()
        page.locator('#stack-picker [data-month="'+value+'"]').click()
        expect(button).to_be_visible()
        before[2 if side=="from" else 3]=value
        if page.locator("#stack-picker").is_visible() or periods()!=before:
            return "Average picker changed another date or stayed open"
    close_stack_options(page)
    page.locator('[data-years="1"]').click()
    if not correct(spec["customStart"], spec["customEnd"]):
        return "Comparison should use the chosen window even outside the plotted dates"
    if spec["parts"] == 6:
        for key, value in (("index", "core_cpi"), ("view", "above"), ("weight", "equal"), ("view", "bands")):
            page.select_option("#band-"+key, value)
            page.wait_for_function("!$('band-view').disabled")
            if value == "above":
                if page.locator("#chart-options").is_visible():
                    open_chart_menu(page, "#chart-options")
                if toggle.is_visible() or page.evaluate("!!chart.data.stackAverage"):
                    return "Share above is a line and should not display a stacked average"
                close_stack_options(page)
    else:
        for rate in ("monthly", "three", "year"):
            page.select_option("#contribution-rate", rate)
            if not correct(spec["customStart"], spec["customEnd"], rate):
                return "Average did not follow the contribution rate " + rate
        page.select_option("#contribution-index", "CPI")
        page.wait_for_function("!$('contribution-index').disabled")
        spec = dict(spec, parts=5)
    if not correct(spec["customStart"], spec["customEnd"]):
        return "Index change lost the period or showed the wrong comparison"
    open_stack_options(page)
    page.locator("#stack-to").click()
    page.locator("#stack-reset").click()
    expect(page.locator("#stack-picker")).to_be_hidden()
    expect(page.locator("#stack-to")).to_be_visible()
    close_stack_options(page)
    if not correct(spec["start"], spec["end"]):
        return "Average period reset did not restore the pre-pandemic comparison"
    set_stack_average(page, checked=False)
    if page.locator("#stack-readings").is_visible() or page.evaluate("!!chart.data.stackAverage"):
        return "Disabling the average left comparison labels on the chart"


def check_fixed_cpi_basket_window(page):
    def ready():
        page.wait_for_function("!$('inflation-builder').busy && !$('inflation-builder').hidden")

    def cars():
        page.locator("#basket-choices summary").click()
        page.locator('#basket-tree input[value="cpi_detail_seta02"]').first.click()
        ready()

    ready()
    page.locator("#basket-index").select_option("cpi")
    ready()
    page.evaluate("() => runChartCommand('from 1980 to 1989')")
    snapshot = """() => JSON.stringify([$('start').value,$('end').value,chartAnalysis,chart.data.datasets.map(d=>d.data)])"""
    before = page.evaluate(snapshot)
    if not page.evaluate("""$('start').value==='1980-01' && $('end').value==='1989-12' &&
            chart.data.datasets[0].data.filter(Number.isFinite).length===120"""):
        return "Could not establish the historical CPI window"
    cars()
    if (before != page.evaluate(snapshot) or page.locator("#basket-chips button").count()
            or "no weighted CPI data" not in page.locator("#basket-warning").inner_text()):
        return "Unavailable CPI exclusion must retain all 120 points and dates, reject the chip and explain why"
    page.locator("#basket-done").click()
    reopen_basket_editor(page)
    page.evaluate("() => runChartCommand('from 2018 to 2019')")
    cars()
    page.locator("#basket-done").click()
    reopen_basket_editor(page)
    page.locator("#basket-rate").select_option("six")
    ready()
    if not page.evaluate("""() => {
        const values=data.series.find(s=>s.id==='cpi_detail_seta02').rates.exclusion_six;
        const points=chart.data.datasets[0]?.data;
        return !$('basket-warning').textContent && $('start').value==='2018-01' && $('end').value==='2019-12' &&
          points?.length===24 && points.every((v,i)=>Number.isFinite(v) && v===values[data.dates.indexOf(chart.data.labels[i])]);
    }"""):
        return "A supported 2018-19 exclusion should plot the 24 correct six-month rates"
    page.locator("#basket-rate").select_option("monthly")
    ready()
    page.evaluate("() => runChartCommand('from January 2012 to June 2012')")
    before = page.evaluate(snapshot)
    if not page.evaluate("chart.data.datasets[0].data.filter(Number.isFinite).length===6"):
        return "Expected six supported monthly observations at the start of 2012"
    page.locator("#basket-rate").select_option("year")
    ready()
    if (page.evaluate(snapshot) != before or page.locator("#basket-rate").input_value() != "monthly"
            or "no weighted CPI data" not in page.locator(".command-result").inner_text()):
        return "An unsupported annual rate should keep the six monthly values and show a date warning"


def check_breadth_interaction(page, scenario):
    def choose(key, value):
        page.locator("#band-" + key).select_option(value)
        page.wait_for_function("!$('band-view').disabled")

    if scenario == "sources":
        page.locator("details.sources summary").click()
        if "BEA" not in page.locator("details.sources").inner_text():
            return "PCE band contributions are missing their source"
        choose("index", "cpi")
        choose("view", "above")
        sources = page.locator("details.sources").inner_text()
        if "BLS" not in sources or "BEA" in sources:
            return "CPI shares should show the CPI source after switching baskets"
        return
    choose("index", "core_cpi")
    if page.is_visible("#band-weight"):
        return "Weight selector should only appear for shares"
    choose("view", "above")
    choose("weight", "equal")
    choose("cut", "6")
    page.locator('[data-years="3"]').click()
    edit_inflation_rate(page, "monthly")
    if scenario == "shareHover":
        for rate, period in [("monthly", "1m ann."), ("reported", "y/y")]:
            if rate == "reported":
                edit_inflation_rate(page, rate)
            if not page.evaluate("""([rate,period])=>{
                const d=chart.data.datasets[0], index=d.data.findLastIndex(Number.isFinite);
                const pos=chart.getDatasetMeta(0).data[index].getCenterPoint();
                chart.tooltip.setActiveElements([{datasetIndex:0,index}],pos);
                const text=$("chart-tooltip").innerText;
                chart.tooltip.setActiveElements([],pos);
                const source=data.series.find(s=>s.id==="above_core_cpi_equal_6");
                const value=source.rates[rate][data.dates.indexOf(chart.data.labels[index])];
                return text.includes(format(value)+"%") && text.includes(period);
            }""", [rate, period]):
                return "Share hover does not identify the correct inflation horizon or value for " + rate
        return
    choose("view", "bands")
    if scenario == "shareReload":
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])", timeout=20000)
    elif scenario == "shareUndo":
        open_genie_menu(page, page.locator("#menu-interactive"))
        button = page.locator('[data-preset="inflation-bands"]')
        expand_chart_topic(page, button)
        button.click()
        page.wait_for_function("selected[0]==='bands_pce_weighted_0' && !$('chart-command').readOnly")
        click_chart_history(page)
        page.wait_for_function("!historyBusy && selected[0]==='bands_core_cpi_weighted_0'")
    else:
        return "Unknown breadth interaction"
    if page.locator("#band-view").input_value() != "bands":
        return "The contribution view was not restored"
    choose("view", "above")
    if not inflation_range_matches(page, "3") or not page.evaluate("""()=>{
        const d=chart.data.datasets[0];
        return d.seriesId==="above_core_cpi_equal_6" && d.economicRate==="monthly" &&
            $("band-cut").value==="6" && $("band-note").textContent.includes("annualized one-month");
    }"""):
        return "Contributions lost the share threshold, monthly rate or date range"


def check_cpi_breadth_gap(page, month):
    for field, value in [("view","above"), ("index","cpi"), ("weight","equal"), ("cut","4")]:
        page.locator("#band-"+field).select_option(value)
        page.wait_for_function("!$('band-view').disabled")
    page.locator("#legend .series-options").first.click()
    for rate, phrase in [("monthly","following month"), ("reported","year-over-year")]:
        page.locator("#series-editor .series-rate").select_option(rate)
        if not page.evaluate("""([date,rate,phrase])=>{
            const d=chart.data.datasets[0], i=chart.data.labels.indexOf(date);
            const [gap,available]=rate==="monthly"?[1,12]:[12,1];
            return d.seriesId==="above_cpi_equal_4" && d.economicRate===rate &&
              i>=0 && d.data[i]===null && d.data[i+gap]===null &&
              Number.isFinite(d.data[i+available]) && $('band-note').textContent.includes(phrase);
        }""", [month,rate,phrase]):
            return "CPI breadth gap note and plotted observations disagree for "+rate


def check_inflation_builder(page, check_original, overlays, compact_labels):
    panel = page.locator("#inflation-builder")
    tree = panel.locator("#basket-tree")
    menu = panel.locator("#basket-choices summary")

    def ready():
        page.wait_for_function("document.querySelector('#inflation-builder').getAttribute('aria-busy') === 'false'")

    def choose(code):
        tree.locator(f'input[value="{code}"]').first.click()
        ready()

    def change(name, value):
        panel.locator("#basket-"+name).select_option(value)
        ready()

    def basket(kind, ids, rate="year"):
        return page.evaluate("""([kind,ids,rate])=>{
            const e=chartAnalysis[0], line=chart.data.datasets[0];
            return e?.kind===kind+"Exclusion" && JSON.stringify(e.basketCategories)===JSON.stringify(ids)
              && e.exclusionRate===rate && line?.data.some(Number.isFinite);
        }""", [kind, ids, rate])

    def clear():
        panel.get_by_role("button", name="Clear all", exact=True).click()
        ready()

    def check_labels(index):
        # The rate is shared by both lines. Keep the original series metadata
        # for CSV and edits, but do not repeat it on any chart surface.
        return page.evaluate("""expected=>{
            const ds=chart.data.datasets;
            const legend=[...document.querySelectorAll('#chart-analysis-legend li')]
                .map(item=>item.querySelector('.series-options').textContent);
            return ds.length===expected.length && ds.every((d,i)=>{
                const j=d.data.findLastIndex(Number.isFinite);
                const hover=chartTooltipEntry({dataset:d,dataIndex:j,raw:d.data[j]},"series");
                const png=pngDataset(d);
                return legend[i]===expected[i] && d.directLabel===expected[i] &&
                    hover.name===expected[i] && png.label===expected[i] && png.directLabel===expected[i];
            });
        }""",compact_labels[index])

    def comparison(index, rate="year"):
        drop=panel.locator("#basket-compare > summary")
        drop.click()
        label = panel.get_by_role("checkbox", name=check_original[index], exact=True)
        if not label.is_visible() or not label.is_checked() or label.bounding_box()["width"] < 18:
            return False
        drop.click()
        return page.evaluate("""([index,rate])=>{
            const lines=chart.data.datasets;
            const line=lines.find(d=>d.borderDash?.length);
            if (lines.length!==2 || !line || lines.some(d=>d.yAxisID!==line.yAxisID)) return false;
            const id=index==="pce"?"headline":"cpi_detail_sa0";
            const series=data.series.find(s=>s.id===id);
            const levels=index==="pce"?series.levels:series.rates.exclusion_nsa;
            const [lag,power]={year:[12,1],three:[3,4],monthly:[1,1]}[rate];
            const points=line.data.map((v,j)=>[v,data.dates.indexOf(chart.data.labels[j])])
                .filter(([v,i])=>Number.isFinite(v) && levels[i]>0 && levels[i-lag]>0);
            return points.length>12 && points.every(([v,i])=>
                Math.abs(v-100*((levels[i]/levels[i-lag])**power-1))<0.001);
        }""",[index,rate])

    menu.click()
    for key in (2, 3, 4):
        tree.locator(f'[data-branch="{key}"]').click()
    if not tree.locator('input[value="12"]').last.is_visible():
        return "Used vehicles missing under motor vehicles"
    panel.locator("#basket-search").fill("used cars")
    if "Motor vehicles and parts" not in tree.inner_text():
        return "Missing PCE category path"
    choose(12)
    panel.locator("#basket-search").fill("health care")
    choose(172)
    if not basket("pce", [12, 172]):
        return "Wrong PCE basket"
    panel.locator("#basket-done").click()
    if check_original:
        custom = page.evaluate("chart.data.datasets[0].data")
        set_basket_headline(page)
        ready()
        if not comparison("pce") or page.evaluate("chart.data.datasets[0].data")!=custom:
            return "Original PCE did not match or the custom series changed"
    reopen_basket_editor(page)
    change("rate","three")
    if check_original and not comparison("pce","three"):
        return "Original PCE did not follow the annualized rate"
    if not basket("pce", [12, 172], "three"):
        return "PCE selections lost on rate change"
    change("rate","year")
    menu.click()
    choose(375)
    if not basket("pce",[172,375]) or not tree.locator('input[value="12"]').first.is_disabled():
        return "Nested PCE exclusions were counted twice"
    panel.locator("#basket-done").click()
    reopen_basket_editor(page)
    change("index","cpi")
    if not basket("cpi",[]) or page.evaluate("chart.data.datasets.length")!=1:
        return "CPI did not start with the unadjusted headline"
    menu.click()
    choose("cpi_detail_seta02")
    choose("cpi_detail_sam")
    if check_original:
        panel.locator("#basket-done").click()
        if not comparison("cpi"):
            return "Original CPI must use the same unadjusted index"
        reopen_basket_editor(page)
        menu.click()
    if not basket("cpi",["cpi_detail_seta02","cpi_detail_sam"]):
        return "Wrong CPI basket"
    if compact_labels and not check_labels("cpi"):
        return "CPI chart labels repeat the rate or lose the excluded groups"
    choose("cpi_detail_sam")
    if not basket("cpi",["cpi_detail_seta02"]):
        return "CPI checkbox could not restore medical care"
    choose("cpi_detail_sam")
    choose("cpi_detail_sacl1e")
    if not panel.locator("#basket-warning").inner_text() or not basket("cpi",["cpi_detail_seta02","cpi_detail_sam"]):
        return "Unverified CPI overlap changed the chart"
    panel.locator("#basket-done").click()
    reopen_basket_editor(page)
    clear()
    menu.click()
    choose("cpi_detail_sacl1e")
    if not basket("cpi",["cpi_detail_sacl1e"]):
        return "CPI core goods unavailable"
    panel.locator("#basket-done").click()
    reopen_basket_editor(page)
    change("index","pce")
    if check_original:
        if not comparison("pce"):
            return "Original line failed to follow the index"
        set_basket_headline(page,False)
        ready()
        if page.evaluate("chart.data.datasets.length")!=1:
            return "Original line remained after switching comparison off"
    if not basket("pce",[172,375]):
        return "Index switch lost the PCE basket"
    panel.get_by_role("button",name="Restore Core goods",exact=True).click()
    ready()
    if not basket("pce",[172]):
        return "Could not restore a single category"
    if compact_labels:
        menu.click()
        choose(153)
        panel.locator("#basket-done").click()
        reopen_basket_editor(page)
        set_basket_headline(page)
        ready()
        for rate in ("year", "monthly", "annualized", "three", "six"):
            change("rate", rate)
            if not basket("pce",[172,153],rate) or not check_labels("pce"):
                return "Verbose custom or headline PCE label for "+rate
        change("rate","year")
        set_basket_headline(page,False)
        ready()
        panel.get_by_role("button",name="Restore Housing",exact=True).click()
        ready()
    if overlays:
        set_basket_headline(page)
        ready()
        field = page.locator("#chart-command")
        for command, key in zip(overlays, ("core_cpi", "core"), strict=True):
            reveal_command_box(page)
            field.fill(command)
            page.locator(".chart-commands form button[type=submit]").click()
            page.wait_for_function("key => selected.includes(key) && !document.querySelector('#chart-command').readOnly", arg=key, timeout=25000)
        if not page.evaluate("""()=>{
            const lines=chart.data.datasets;
            return selected.includes("core") && selected.includes("core_cpi") && lines.length===4 &&
              lines.every(line=>line.data.some(Number.isFinite) && line.yAxisID===lines[0].yAxisID);
        }"""):
            return "Added core inflation rates must share the custom and original percentage axis"
        menu.click()
        choose("12")
        panel.locator("#basket-done").click()
        reopen_basket_editor(page)
        if not page.evaluate("chart.data.datasets.length===4 && new Set(chart.data.datasets.map(d=>d.yAxisID)).size===1"):
            return "Changing exclusions lost the inflation comparison"
        set_basket_headline(page,False)
        ready()
        if not page.evaluate("chart.data.datasets.length===3 && new Set(chart.data.datasets.map(d=>d.yAxisID)).size===1"):
            return "Turning off original changed added inflation lines"
        for key in ("core","core_cpi"):
            page.locator("#legend .remove-series").first.click()
    clear()
    if page.evaluate("document.documentElement.scrollWidth > window.innerWidth"):
        return "Custom inflation overflow"


def check_range_below_plot(page):
    if not page.evaluate("""() => {
        const presets = document.querySelector('.chart-section > .presets');
        const r = presets?.getBoundingClientRect();
        return r && r.top >= $('chart').getBoundingClientRect().bottom - 1 &&
            r.bottom <= $('date-slider').getBoundingClientRect().top + 1 &&
            r.left >= 0 && r.right <= innerWidth &&
            presets.querySelectorAll('button[data-years]').length===8;
    }"""):
        return "Date presets should fit between the plot and the date slider"
    for years in (5, 10):
        choice = page.locator(f'.presets [data-years="{years}"]')
        choice.click()
        if choice.get_attribute("aria-pressed")!="true" or not page.evaluate("""years => {
            const [y,m]=$('end').value.split('-');
            return $('start').value===(Number(y)-years)+'-'+m &&
                $('slider-start-label').textContent===month($('start').value);
        }""", years):
            return f"Choosing {years}Y should update the chart and slider dates"


def check_series_editing(page, spec):
    chips = page.locator("#legend .series-choice")
    editor = page.locator("#series-editor")
    apply = editor.locator(".series-apply-rate")
    if key := spec.get("axisHistory"):
        def check_axis(right):
            page.locator("#series-picker > summary").click()
            name = page.locator("#picker-selected-list .picker-selected-name").first
            # The details toggle refreshes the selected labels after the click.
            if right:
                expect(name).to_contain_text("(right axis)")
            else:
                expect(name).not_to_contain_text("(right axis)")
            if spec.get("nsa"):
                expect(name).to_contain_text("(NSA)")
            page.locator("#series-done").click()
            if not page.evaluate("""([id,right])=>{
                const d=chart.data.datasets[0], source=data.series.find(s=>s.id===id);
                const values=source.rates.monthly, labels=chart.data.labels;
                return d.seriesId===id && d.yAxisID===(right?"right":"y") &&
                    d.economicRate==="monthly" && d.data.some(Number.isFinite) &&
                    d.data.every((v,i)=>v===values[data.dates.indexOf(labels[i])]) &&
                    document.querySelector("#legend .series-summary").textContent===(right?"MoM · Right":"MoM");
            }""", [key, right]):
                return "Legend, monthly observations and plotted axis must agree"

        chips.first.locator(".series-options").click()
        editor.locator(".series-rate").select_option("monthly")
        editor.locator(".series-axis").select_option("right")
        if issue := check_axis(True):
            return issue
        for action, right in (("Undo", False), ("Redo", True)):
            click_chart_history(page, action)
            page.wait_for_function("!historyBusy")
            if issue := check_axis(right):
                return issue
        if chips.count() == 2:
            chips.last.locator(".remove-series").click()
            page.wait_for_function("selected.length===1 && chart.data.datasets.length===1")
            return check_axis(True)
        return
    if "add" in spec:
        def add(ids):
            page.locator("#series-picker summary").click()
            for key in ids:
                page.locator(f'#series-menu input[value="{key}"]').first.check()
                page.wait_for_function("id=>!pendingSelection && selected.includes(id)", arg=key)
            if page.locator("#series-menu input:checked:visible").count() or page.locator("#picker-selected-list button:visible").count()!=5:
                return "Show each selection once, as a removable chip"
            page.locator("#series-done").click()

        def colors():
            return page.evaluate("chart.data.datasets.map(d=>d.borderColor)")

        if issue := add(spec["add"]):
            return issue
        if page.viewport_size["width"]==390 and not chips.evaluate_all("""items=>items.length===5 &&
            items[0].parentNode.offsetHeight<180 && items.every(chip=>{
                const edit=chip.querySelector(".series-options").getBoundingClientRect();
                const x=chip.querySelector(".remove-series").getBoundingClientRect();
                return Math.min(edit.width,edit.height,x.width,x.height)>=40 && x.left-edit.right>=6 &&
                    x.right<=innerWidth && chip.scrollWidth<=chip.clientWidth+1;
            })"""):
            return "Five lines should wrap compactly with separate edit and remove targets"
        original = colors()
        chips.first.locator(".remove-series").click()
        if colors()!=original[1:]:
            return "Surviving series changed color after removal"
        if issue := add([spec["reuse"]]):
            return issue
        if colors()!=original[1:]+original[:1]:
            return "The new line should reuse the freed palette slot"
        click_chart_history(page)
        page.wait_for_function("selected.length===4 && !historyBusy")
        click_chart_history(page)
        page.wait_for_function("selected[0]==='headline' && !historyBusy")
        if colors()!=original:
            return "Undo should restore all original line colors"
        return

    chips.first.locator(".series-options").click()
    editor.locator(".series-rate").select_option(spec.get("rate","three"))
    if "incompatible" in spec:
        if apply.count() or not page.evaluate("id=>chart.data.datasets.some(d=>d.seriesId===id && d.economicRate==='reported')",spec["incompatible"]):
            return "An incompatible published series should retain its own units and rate"
        return
    if not page.evaluate("r=>chart.data.datasets.map(d=>d.economicRate).join()===r+',year'",spec["rate"]):
        return "Rate edits must remain independent by default"
    apply.click()
    if not page.evaluate("r=>chart.data.datasets.every(d=>d.economicRate===r)",spec["rate"]):
        return "Apply to all should copy the rate to both PCE series"
    click_chart_history(page)
    page.wait_for_function("chart.data.datasets[1].economicRate==='year' && !historyBusy")
    if page.evaluate("chart.data.datasets[0].economicRate")!=spec["rate"]:
        return "Undo should reverse only the shared rate edit"
    if not editor.is_visible():
        chips.first.locator(".series-options").click()
    pattern=editor.locator(f'[data-sample="{spec["pattern"]}"]')
    if pattern.evaluate("el=>getComputedStyle(el,'::before').borderTopStyle")!=spec["pattern"]:
        return "The line sample should preview its actual pattern"
    pattern.click()
    editor.locator(f'[data-sample="{spec["color"]}"]').click()
    chips.last.locator(".remove-series").click()
    if not page.evaluate("color=>chart.data.datasets[0].borderColor===color && chart.data.datasets[0].borderDash.length",spec["color"]):
        return "A custom color and line pattern must survive removal of another line"


def check_compact_toolbar(page, single):
    chips = page.locator("#legend .series-choice")
    editor = page.locator("#series-editor")
    if editor.is_visible() or page.locator("#chart-style-hint,#series-badge").filter(visible=True).count():
        return "Compact toolbar should start with its editor, instructions and count hidden"
    if chips.count() != (1 if single else 2) or chips.locator("select").count():
        return "Expected one compact control per series"
    if not single:
        if chips.locator(".series-summary").all_text_contents()!=["YoY","YoY"]:
            return "Missing the compact rate for each PCE series"
        if page.viewport_size["width"]>=640:
            first,second = [chips.nth(i).bounding_box() for i in range(2)]
            gap = second["x"]-first["x"]-first["width"]
            if not 0<=gap<=16 or abs(first["y"]-second["y"])>1:
                return "The PCE controls must sit next to each other"
    if chips.first.locator(".series-options .swatch").count()!=1 or chips.first.locator("button.swatch").count():
        return "Series color and name should share a single edit button"
    chips.first.locator(".swatch").click()
    if not editor.is_visible() or page.locator("dialog[open]").count():
        return "The sample should open the same inline editor as the name"
    page.keyboard.press("Escape")
    chips.first.locator(".series-name").click()
    if not editor.is_visible() or editor.locator("select.series-rate").count()!=int(not single):
        return "Missing editor or incorrect rate choices for published units"
    if single:
        editor.locator('[data-sample="bar"]').click()
        editor.locator(".series-bars").click()
        width=page.locator("dialog[open] .style-bar-width input")
        width.press("Home")
        if not page.evaluate("chart.data.datasets[0].barPercentage===.15"):
            return "Bar width must remain editable through the series control"
        page.keyboard.press("Escape")
        page.wait_for_function("document.activeElement.matches('#series-editor .series-bars')")
        page.keyboard.press("Escape")
        if editor.is_visible() or not chips.first.locator(".series-options").evaluate("el=>el===document.activeElement"):
            return "Escape should close the editor and restore focus"
        return
    editor.locator(".series-rate").select_option("monthly")
    editor.locator(".series-axis").select_option("right")
    editor.locator('[data-sample="dashed"]').click()
    editor.locator('[data-sample="#669c99"]').click()
    if not page.evaluate("""()=>{
        const [a,b]=chart.data.datasets;
        return a.seriesId==="headline" && a.economicRate==="monthly" && a.yAxisID==="right" &&
            a.borderDash.length && a.borderColor==="#669c99" && b.seriesId==="core" &&
            b.economicRate==="year" && b.yAxisID==="y" && !b.borderDash.length && b.borderColor!=="#669c99" &&
            document.documentElement.scrollWidth<=innerWidth;
    }"""):
        return "Per-series edits must affect only the chosen line"
    editor.get_by_role("button",name="Done").click()
    if editor.is_visible() or chips.first.locator(".series-summary").inner_text()!="MoM · Right":
        return "The closed editor should show the new rate and right axis"
    toggle = page.locator("#series-label-toggle")
    click_chart_action(page, "#series-label-toggle")
    if chips.first.is_visible() or toggle.get_attribute("aria-pressed")!="true":
        return "Direct labels should replace the legend"
    click_chart_action(page, "#series-label-toggle")
    chips.last.locator(".remove-series").click()
    page.wait_for_function("selected.join()==='headline' && chart.data.datasets.length===1",timeout=5000)
    if editor.is_visible() or chips.count()!=1:
        return "Removing a series left a stale editor or legend"


def expand_chart_topic(page, chart):
    topic = page.locator("#menu-interactive .chart-topic").filter(has=chart)
    toggle = topic.locator(".topic-toggle[aria-expanded=false]")
    if toggle.is_visible():
        toggle.click()


def open_forecast_tab(page):
    tab = page.locator('#expectations-tools [data-expect-view="forecast"]')
    tab.click()
    page.wait_for_function("briefingView?.model.kind==='spfOutlook' && !pendingChartLoad()")
    expect(tab).to_have_attribute("aria-pressed","true")
    expect(page.locator("#expectations-tools .expectations-fields")).to_be_hidden()
    for selector in ("#expectations-note","#history-series","#history-presets"):
        expect(page.locator(selector)).to_be_hidden()


def check_market_curve_controls(page, check):
    if "visible" in check:
        state = page.evaluate("""() => {
            const c=treasuryCurveChart, lines=c.data.datasets.filter((d,i)=>c.isDatasetVisible(i));
            return [lines.map(d=>d.pathKey), lines.map(d=>d.label),
                [...$("path-styles").children].map(b=>b.title),
                c.canvas.getAttribute("aria-label")===$("treasury-curve-title").textContent+" · "+lines.map(d=>d.label).join(", ")];
        }""")
        if state[0] != check["visible"] or state[1] != state[2] or not state[3]:
            return f"Visible paths, style buttons or accessible dates disagree: {state}"
    if check.get("dates"):
        open_path_dates(page,single=True)
        field = page.locator("#path-date")
        field.fill("2024-02-25")
        page.wait_for_function("treasuryCurveChart.data.datasets[1].label==='2024-02-23'")
        for invalid in ("2099-01-01", ""):
            field.fill(invalid)
            # Tab can move between date segments without leaving the field.
            page.locator("#treasury-curve").click(position={"x":3,"y":3})
            if field.input_value() != "2024-02-23":
                return "Rejected comparison did not restore the plotted observation date"
        page.locator("#path-add-date").click()
        extra = page.locator("#path-date-1")
        extra.fill("1950-01-01")
        page.locator("#treasury-curve").click(position={"x":3,"y":3})
        if not page.locator("#path-add-date").is_visible() or page.locator("#path-dates input").count()!=1:
            return "An invalid added date displaced the Add date button"
        page.evaluate(SNAPSHOT, "remove the second line")
        if page.locator("#path-dates input").count() or page.evaluate(
                "treasuryCurveChart.data.datasets.some(d=>d.label==='2024-02-23')"):
            return "Could not remove the comparison before re-adding it"
        page.locator("#path-add-date").click()
        field.fill("2024-02-23")
        page.wait_for_function("!$('path-dates').inert && !!$('path-add-date')")
        if not page.evaluate("""treasuryCurveChart.isDatasetVisible(1) &&
            treasuryCurveChart.data.datasets[1].label==='2024-02-23' &&
            document.querySelectorAll('#path-dates input').length===1"""):
            return "Re-adding a removed date did not restore its path"
    if check.get("last"):
        if page.locator("#path-dates button[aria-label='Remove path 2025-06-13']:enabled").count():
            return "The date control allows removing the last visible path"
        page.evaluate(SNAPSHOT, "remove the first line")
        if page.locator("#path-styles button").all_text_contents()!=["2025-06-13"]:
            return "The last visible path was removed through its date control"
    if check.get("resize"):
        original = page.viewport_size
        try:
            for width in (390, 1280):
                page.set_viewport_size({"width": width, "height": 844})
                page.wait_for_function("small=>(treasuryCurveChart.width<560)===small", arg=width<560)
                if not page.evaluate("""()=> {
                    const c=treasuryCurveChart, ctx=c.ctx, draw=ctx.fillText, edges=[];
                    ctx.fillText=function(s,x,...args) {
                        if (x>c.chartArea.right) edges.push(x+this.measureText(s).width);
                        return draw.call(this,s,x,...args);
                    };
                    try { c.draw(); } finally { ctx.fillText=draw; }
                    return edges.length>=2 && edges.every(x=>x<=c.width);
                }"""):
                    return "Treasury comparison dates were clipped after resizing"
        finally:
            page.set_viewport_size(original)


def check_chart_resume(page):
    # Simulate a discarded backing store while layout and release stay unchanged.
    # Chart.js resize and the release loader alone will not repaint this case.
    for event in ("visibilitychange", "pageshow", "contextrestored"):
        restored=page.evaluate("""async name=>{
            const plot=treasuryCurveChart || recessionChart || chart;
            const {canvas,ctx}=plot;
            const before=canvas.toDataURL();
            ctx.save();
            ctx.resetTransform();
            ctx.clearRect(0,0,canvas.width,canvas.height);
            ctx.restore();
            if (canvas.toDataURL()===before) return false;
            if (name==="pageshow") window.dispatchEvent(new PageTransitionEvent(name,{persisted:true}));
            else (name==="visibilitychange"?document:canvas).dispatchEvent(new Event(name));
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            return canvas.offsetWidth>0 && canvas.toDataURL()===before;
        }""",event)
        if not restored:
            return f"Chart did not repaint the same view after {event}"


def check_mobile_chart_share(page):
    # Compare the actual file passed to Web Share with a 1x reference render.
    # Every detached Chart.js plot must fit the PNG even on a 3x display.
    page.evaluate("""async()=>{
        const previous=Chart.defaults.devicePixelRatio;
        window.restoreShareTest=()=>{
            Chart.defaults.devicePixelRatio=previous;
            delete navigator.share; delete navigator.canShare;
            delete window.sharedPNG; delete window.restoreShareTest;
        };
        Chart.defaults.devicePixelRatio=1;
        const reference=new Uint8Array(await (await createChartPNG()).arrayBuffer());
        Chart.defaults.devicePixelRatio=3;
        Object.defineProperty(navigator,"canShare",{configurable:true,value:()=>true});
        Object.defineProperty(navigator,"share",{configurable:true,value:async({files:[f]})=>{
            const bytes=new Uint8Array(await f.arrayBuffer());
            window.sharedPNG=f.type==="image/png" && bytes.length>1000 &&
                bytes.length===reference.length && bytes.every((v,i)=>v===reference[i]);
        }});
    }""")
    try:
        click_chart_action(page,"#share")
        page.wait_for_function("typeof window.sharedPNG==='boolean'")
        if not page.evaluate("window.sharedPNG"):
            return "High-density share cropped or changed the plotted PNG"
    finally:
        page.evaluate("window.restoreShareTest()")


def check_curve_chips(page, spec):
    dates=page.locator("#curve-dates")
    fields=dates.locator('input[type="date"]')
    observed=page.evaluate("treasuryCurveChart.curveDates")
    if not dates.is_visible() or fields.evaluate_all("els=>els.map(e=>e.value)")!=observed:
        return "Exact Treasury comparison dates should be directly editable"
    if page.locator(".chart-commands .command-result").evaluate("el=>el.offsetHeight>1"):
        return "The response repeats the editable dates"
    index=spec["remove"]
    remove=dates.get_by_role("button",name="Remove curve "+observed[index],exact=True)
    remove.click()
    page.wait_for_function("!$('curve-dates').inert && treasuryCurveChart.curveDates.length===2")
    if page.evaluate("treasuryCurveQuery.dates")!=spec["keep"] or page.evaluate(
            "treasuryCurveChart.data.datasets.map(d=>d.caption)")!=spec["labels"]:
        return "Removing a date changed an untouched relative lookback"
    page.evaluate("title=>runChartCommand('title this chart '+title)",spec["title"])
    fields.last.fill("2024-01-03")
    page.wait_for_function("!$('curve-dates').inert && treasuryCurveChart.curveDates.at(-1)==='2024-01-03'")
    title=page.locator("#treasury-curve-title")
    if not title.is_visible() or title.inner_text()!=spec["title"] or page.evaluate(
            "treasuryCurveQuery.dates")!=[spec["keep"][0],"2024-01-03"]:
        return "Editing a date lost the custom title or fixed an untouched lookback"


def check_flow_readouts(page, spec):
    result=page.locator(".chart-commands .command-result")
    picker=page.locator("#fd-month")
    if issue:=check_control_parity(page,{"commands":[spec["month"]],"expect":"fd-month","value":spec["date"]}):
        return issue
    previous=result.inner_text()
    picker.select_option(spec["next"])
    if previous and result.is_visible() and result.inner_text()==previous:
        return "Net flows still reports the typed month after a picker change"
    page.locator("#fd-all").click()
    if issue:=check_control_parity(page,{"commands":[spec["reading"]],"expect":"fd-month","value":spec["next"]}):
        return issue
    reading=page.locator("#fd-metrics").get_attribute("aria-label")
    if reading!=result.inner_text():
        return "All flows did not report the selected month's unemployment change"
    page.locator("#fd-history").click()
    if result.is_visible() and reading in result.inner_text():
        return "Flow history still reports the breakdown's unemployment change"
    if issue:=check_control_parity(page,{"commands":[spec["range"]],"start":spec["start"]}):
        return issue
    if page.locator("#end").input_value()!=spec["end"]:
        return "Flow history lost the end of the requested range"
    previous=result.inner_text()
    page.locator("#fd-net").click()
    if not picker.is_visible() or picker.input_value()!=spec["next"]:
        return "Returning from history lost the breakdown month"
    if previous and result.is_visible() and result.inner_text()==previous:
        return "Net flows still reports the hidden time series range"
    reveal_command_box(page)
    page.locator("#chart-command").fill(spec["pending"])
    # Make the newer choice before the async command parser can finish.
    if not page.evaluate("""async date=>{
        const pending=$("chart-command").form.onsubmit(new Event("submit"));
        const picker=$("fd-month");
        picker.value=date;
        picker.dispatchEvent(new Event("change",{bubbles:true}));
        await pending;
        return picker.value===date && $("fd-body").offsetWidth>0 &&
            $("fd-metrics").getAttribute("aria-label").includes(month(date));
    }""",spec["pickWhilePending"]):
        return "An earlier date command replaced the newer month picker choice"


def check_flow_views(page, spec):
    tabs=page.locator("#flow-drivers [role=tab]")
    if tabs.all_inner_texts()!=spec["tabs"]:
        return "Expected Net flows, All flows, then Flow history"
    def active(index):
        shown=page.locator("#flow-drivers [aria-selected=true]").all_inner_texts()
        if shown!=[spec["tabs"][index]] or page.locator("#fd-body").is_visible()!=(index!=2):
            return False
        if spec.get("matchDashboardTabs") and not tabs.nth(index).evaluate("""selected=>{
            const bar=selected.parentElement, nav=document.querySelector(".dashboard-tabs");
            const reference=getComputedStyle(nav.querySelector("[aria-current=page]"));
            const active=getComputedStyle(selected), box=bar.getBoundingClientRect();
            return getComputedStyle(bar).backgroundColor===getComputedStyle(nav).backgroundColor &&
                active.backgroundColor===reference.backgroundColor && active.color===reference.color &&
                active.boxShadow!=="none" && active.boxShadow===reference.boxShadow &&
                box.left>=0 && box.right<=innerWidth && [...bar.children].every(b=>{
                    const r=b.getBoundingClientRect();
                    return r.left>=box.left && r.right<=box.right && b.scrollWidth<=b.clientWidth+1 &&
                        r.height>=(innerWidth<=640?44:31) && (b===selected || getComputedStyle(b).boxShadow==="none");
                });
        }"""):
            return False
        controls=("#flow-history","#flow-grid","#flow-measure","#chart",".chart-legend-row",
                  ".chart-section > .presets","#date-slider","#chart-export")
        return all(page.locator(selector).is_visible()==(index==2) for selector in controls)
    if not active(0):
        return "Net flows should open alone"
    page.locator("#fd-month").select_option(spec["month"])
    tabs.nth(1).click()
    if not active(1):
        return "All flows should not stack the time series underneath"
    if not page.evaluate("""async request=>{
        const readout=latestChartReadings().message;
        const result=await runChartRequest(request);
        return readout===$("fd-metrics").getAttribute("aria-label") && result?.error?.includes("Flow history");
    }""",spec["hiddenExport"]):
        return "A reading or download request targeted the hidden history"
    tabs.nth(1).press("ArrowRight")
    if not active(2) or not page.locator("#fd-history").evaluate("b=>b===document.activeElement"):
        return "Flow history needs the grid, chart, dates and export in its own tab"
    page.locator(f'#flow-grid [data-flow="{spec["flow"]}"]').click()
    page.wait_for_function("!$('flow-grid').disabled")
    choose_measure(page,"flow-measure",spec["measure"])
    page.wait_for_function("!$('flow-grid').disabled")
    tabs.nth(0).click()
    if not active(0) or page.locator("#fd-month").input_value()!=spec["month"]:
        return "Returning to net flows lost the chosen month or left history visible"
    tabs.nth(2).click()
    if not active(2) or not page.evaluate("""ids=>selected.join()===ids.join() &&
        chart.data.datasets.map(s=>s.seriesId).join()===ids.join() && chart.width>0 &&
        document.documentElement.scrollWidth<=innerWidth""",spec["series"]):
        return "Flow history lost selections or units when switching back"


def check_flow_drivers(page, spec):
    box=page.locator("#flow-drivers")
    if not box.is_visible() or not box.locator(f'[data-mode="{spec["default"]}"][aria-selected=true]').count():
        return "Open job market flows on the net change in the unemployment rate"
    # Check every available month against an independent calculation from the published counts.
    issue=page.evaluate("""spec=>{
        const counts=id=>data.series.find(s=>s.id===id).levels;
        const U=counts("unemploy"),L=counts("clf16ov"),series={};
        for (const [code,id] of Object.entries({UE:171,EU:174,NU:176,UN:179,EN:178,NE:172}))
            series[code]=counts("lns"+id+"00000");
        const available=[], history=flowDriverHistory(data);
        const close=(a,b)=>Math.abs(a-b)<1e-10;
        for (let i=1;i<data.dates.length;i++) {
            const date=data.dates[i], last=data.dates[i-1];
            const month=d=>12*Number(d.slice(0,4))+Number(d.slice(5));
            if (month(date)!==month(last)+1 || ![L[i-1],L[i],U[i-1],U[i],...Object.values(series).map(v=>v[i])].every(Number.isFinite)) continue;
            available.unshift(date);
            const row=history.get(date), u=U[i-1]/L[i-1], change=100*U[i]/L[i]-100*u;
            if (!row || !close(row.change,change)) return "Wrong unemployment change for "+date;
            const factors={UE:-1,EU:1,NU:1-u,UN:u-1,EN:u,NE:-u};
            let total=row.adjustment;
            for (const [code,factor] of Object.entries(factors)) {
                const n=series[code][i], effect=n*100*factor/L[i];
                if (row.gross[code].count!==n || !close(row.gross[code].effect,effect)) return "Wrong gross flow "+code+" in "+date;
                total+=effect;
            }
            for (const [j,code] of spec.pairs.entries()) {
                const reverse=code[1]+code[0], n=series[code][i]-series[reverse][i], item=row.net[j];
                if (item.count!==Math.abs(n) || item.code!==(n>=0?code:reverse) || !close(item.effect,n*100*factors[code]/L[i]))
                    return "Wrong net flow "+code+" in "+date;
            }
            if (!close(total,change) || !close(row.adjustment+row.net.reduce((s,r)=>s+r.effect,0),change))
                return "Net and gross flows do not reconcile in "+date;
        }
        if (!available.length || available.join()!==Array.from($("fd-month").options,o=>o.value).join() ||
            $("fd-month").value!==available[0]) return "Month selection skipped data or crossed a gap";
        if ([...$("fd-chart").querySelectorAll("[data-pair]")].map(b=>b.dataset.pair).join()!==spec.pairs.concat("adjustment").join())
            return "Expected three pairs and a separate population adjustment";
    }""",spec)
    if issue:
        return issue
    box.locator("[data-pair=UE]").click()
    if box.locator(".fd-detail:visible .fd-split").count()!=2:
        return "Tapping a net flow should show both directions"
    box.locator('[data-mode="all"]').click()
    groups=box.locator(".fd-group").evaluate_all("els=>els.map(g=>[...g.querySelectorAll('[data-movement]')].map(b=>b.dataset.movement))")
    if groups!=spec["origins"]:
        return "All flows must group both movements by their starting point"
    box.locator("#fd-month").select_option(index=1)
    if not page.evaluate("""()=>{
        const row=flowDriverHistory(data).get($("fd-month").value);
        return [...$("fd-chart").querySelectorAll("[data-movement]")].every(el=>{
            const value=row.gross[el.dataset.movement]?.effect ?? row.adjustment;
            return Math.abs(Number(el.querySelector(".fd-value").innerText.replace("−","-"))-value)<=.000501;
        }) && document.documentElement.scrollWidth<=window.innerWidth;
    }"""):
        return "Changing month left stale effects or an overflowing chart"
    box.locator('[data-mode="net"]').click()
    if box.locator("#fd-month").evaluate("s=>s.selectedIndex")!=1:
        return "Net flows lost the selected month"
    box.locator("#fd-history").click()
    if box.locator("#fd-body").is_visible() or not page.locator("#flow-grid").is_visible():
        return "Flow history should replace the breakdown"


def check_flow_switch(page, spec):
    switch=page.locator("#flow-measure")
    if not page.locator("#legend .series-options").first.is_visible() or "Unemployed → Employed" not in page.locator("#legend").inner_text():
        return "The flow needs a plain-language description and accessible style control"
    for code in spec["flows"][1:]:
        page.locator(f'#flow-grid [data-flow="{code}"]').click()
        page.wait_for_function("!$('flow-grid').disabled")
    for value, name in (("count","People"),("rate","Rates")):
        switch.get_by_role("radio",name=name,exact=True).click()
        page.wait_for_function("!$('flow-grid').disabled")
        if not page.evaluate("""([value,unit,codes])=>{
            const pressed=[...$("flow-grid").querySelectorAll('[aria-pressed=true]')];
            return $("flow-measure").querySelector(":checked").value===value &&
                $("flow-latest").innerText.includes(unit) && pressed.length===codes.length &&
                pressed.every(b=>codes.includes(b.dataset.flow) && b.title && b.innerText.includes("%")===(value==="rate")) &&
                selected.join()===codes.map(c=>flowId(c,value)).join() &&
                document.querySelector(".chart-commands .command-result").offsetHeight<=1;
        }""",[value,spec[value],spec["flows"]]):
            return "One-tap flow switch lost selections, repeated the legend or showed incorrect units"


def check_yield_legend(page, spec):
    fields=page.locator("#curve-dates input")

    def click_legend(text):
        position=page.evaluate("""text=>{
            const l=treasuryCurveChart.legend;
            const box=l.legendHitBoxes[l.legendItems.findIndex(item=>item.text===text)];
            return {x:box.left+6,y:box.top+box.height/2};
        }""",text)
        page.locator("#treasury-curve-canvas").click(position=position)
        # Chart.js dispatches canvas events on the next animation frame.
        page.evaluate("() => new Promise(resolve=>requestAnimationFrame(()=>resolve()))")

    def check_exports(expected):
        return page.evaluate("""async expected=>{
            const c=treasuryCurveChart, title=$("treasury-curve-title").textContent;
            const visible=plot=>plot.data.datasets.filter((d,i)=>plot.isDatasetVisible(i));
            const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
            const lines=visible(c);
            if (!lines.length || !same(lines.map(d=>d.label),expected)) return "Wrong visible Treasury curves";
            const rows=lines.flatMap(d=>d.data.map(p=>{
                const parts=d.label.split(" ");
                return [parts.length===1?title:parts[0],parts.at(-1),p.tenor,p.y];
            }));
            if (!rows.length || !same(yieldCurveCSVRows(c,title).slice(1),rows))
                return "CSV differs from the visible Treasury dates, types or yields";
            const styles=plot=>visible(plot).map(d=>[d.label,d.borderColor,d.borderDash ?? []]);
            let printed;
            const probe={id:"yieldExportCheck",afterDraw(plot){
                if (!plot.canvas.isConnected) printed=styles(plot);
            }};
            Chart.register(probe);
            try {
                const png=await createChartPNG();
                if (!png.size || !same(printed,styles(c))) return "Treasury PNG lost a line style or visibility";
            } finally {Chart.unregister(probe);}
        }""",expected)

    if "hide" in spec:
        latest,month,six=page.evaluate("treasuryCurveChart.curveDates")
        click_chart_action(page,"#curve-labels")
        if page.evaluate("treasuryCurveChart.legend.legendItems.map(item=>item.text)")!=[
                spec["keep"],spec["remove"],spec["hide"]]:
            return "Unexpected Treasury comparison legend"
        click_legend(spec["hide"])
        if issue:=check_exports([latest,month]):
            return issue
        page.locator("#curve-dates span button").nth(1).click()
        page.wait_for_function("!$('curve-dates').inert && treasuryCurveChart.curveDates.length===2")
        if issue:=check_exports([latest]):
            return issue
        click_legend(spec["keep"])
        click_chart_action(page,"#curve-labels")
        if issue:=check_exports([latest]):
            return issue
        page.locator("#curve-dates span button").first.click()
        page.wait_for_function("!$('curve-dates').inert")
        if fields.count()!=2:
            return "Removing the only visible Treasury date should keep the comparison intact"
        click_chart_action(page,"#curve-labels")
        click_legend(spec["hide"])
        return check_exports([latest,six])

    dates=spec["dates"].copy()
    for day in spec["add"]:
        page.locator("#curve-add-date").click()
        fields.last.fill(day)
        page.wait_for_function("d=>!$('curve-dates').inert && treasuryCurveChart.curveDates.at(-1)===d",arg=day)
        dates.append(day)
    colors=page.evaluate("""dates=>{
        const c=treasuryCurveChart, legend=c.legend;
        const inputs=[...document.querySelectorAll("#curve-dates input")];
        if (!legend.options.display || !legend.options.labels.usePointStyle) return [];
        const swatch=document.createElement("span").style;
        return dates.map((day,i)=>{
            const input=inputs[i], color=getComputedStyle(input).borderLeftColor;
            if (input.value!==day) return null;
            for (const [k,type] of ["Nominal","Real"].entries()) {
                const index=2*i+k, d=c.data.datasets[index], item=legend.legendItems[index];
                swatch.color=d.borderColor;
                // Solid lines may omit the dash array on either the line or its legend key.
                const dash=d.borderDash ?? [], legendDash=item.lineDash ?? [];
                if (color!==swatch.color || d.label!==type+" "+day || item.text!==d.label ||
                    item.strokeStyle!==d.borderColor || item.pointStyle!=="line" ||
                    item.lineWidth!==d.borderWidth || !!dash.length!==!!k ||
                    legendDash.join()!==dash.join()) return null;
            }
            return color;
        });
    }""",dates)
    if None in colors or len(set(colors))!=len(dates):
        return "Each Treasury date needs its own picker color and matching solid nominal and dashed real lines"
    hidden="Real "+dates[1]
    click_legend(hidden)
    page.locator("#curve-dates span button").first.click()
    dates.pop(0)
    page.wait_for_function("d=>!$('curve-dates').inert && treasuryCurveChart.curveDates[0]===d",arg=dates[0])
    def labels():
        return [kind+" "+day for day in dates for kind in ("Nominal","Real")]
    if issue:=check_exports([name for name in labels() if name!=hidden]):
        return issue
    fields.first.fill(spec["replace"])
    dates[0]=spec["replace"]
    page.wait_for_function("d=>!$('curve-dates').inert && treasuryCurveChart.curveDates[0]===d",arg=dates[0])
    return check_exports(labels())


def check_curve_retry(page):
    return page.evaluate("""async () => {
        const history=await treasuryCurveData;
        let release;
        treasuryCurveData=new Promise(resolve=>release=resolve);
        const dated=date=>({action:"treasuryCurve",mode:"nominal",dates:[date]});
        const pending=showTreasuryCurve(dated("2024-01-04"));
        $("treasury-curve-close").click();
        treasuryCurveData=Promise.resolve(history);
        await showTreasuryCurve(dated("2024-01-05"));
        const retry=treasuryCurveChart;
        release(history);
        const reply=await pending;
        const title=$("treasury-curve-title").textContent;
        const rows=yieldCurveCSVRows(treasuryCurveChart,title).slice(1);
        if (!reply.cancelled || retry!==treasuryCurveChart || !title || !rows.length ||
            rows.some(([name,date])=>name!==title || date!=="2024-01-05"))
            return "Late Treasury command changed retry or CSV: "+JSON.stringify(rows[0]);
    }""")


def check_treasury_continuity(page, spec, initial):
    if spec.get("reload"):
        select_treasury_view(page,"impliedPath")
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])",timeout=20_000)
        if page.locator("#treasury-view").input_value()!="impliedPath":
            return "Reopening the page lost the active implied path"
        select_treasury_view(page,"nominal")
        if page.evaluate("treasuryCurveChart.curveDates")!=spec["dates"]:
            return "Reopening the implied path reset the other view's comparison dates"
        if spec.get("refreshDuringSwitch"):
            select_treasury_view(page,"impliedPath")
            # Hold the requested view's archive until a background refresh of
            # the outgoing view has finished. The user's choice must survive.
            switched=page.evaluate("""async dates=>{
                const archive=await DashboardData.download("treasury-curves.json","no-store");
                let release;
                treasuryCurveChecked=Date.now();
                treasuryCurveData=new Promise(resolve=>release=()=>resolve(archive));
                const select=$("treasury-view");
                select.value="nominal";
                const switching=switchTreasuryView(select);
                try {await refreshTreasuryChart();} finally {release();}
                await switching;
                return !select.disabled && select.value==="nominal" &&
                    treasuryCurveQuery.mode==="nominal" && treasuryCurveChart.canvas.offsetWidth>0 &&
                    JSON.stringify(treasuryCurveChart.curveDates)===JSON.stringify(dates);
            }""",spec["dates"])
            if not switched:
                return "Refreshing an outgoing Treasury view reversed the pending view switch"
        return
    if day := spec.get("pending"):
        # Hold the archive response while changing the visible chart's labels.
        page.evaluate("""() => {
            const archive=DashboardData.download("treasury-curves.json","no-store");
            treasuryCurveChecked=Date.now();
            treasuryCurveData=new Promise(resolve=>window.finishArchive=()=>resolve(archive));
        }""")
        page.locator("#curve-add-date").click()
        page.locator("#curve-dates input").last.fill(day)
        page.wait_for_function("$('curve-dates').inert")
        click_chart_action(page,"#curve-labels")
        page.evaluate("finishArchive()")
        page.wait_for_function("day=>treasuryCurveChart.curveDates.includes(day)",arg=day)
        if page.locator("#curve-labels").is_checked() or not page.evaluate("treasuryCurveChart.legend.options.display"):
            return "Adding a yield date overwrote the newer legend choice"
        click_chart_history(page)
        page.wait_for_function("!historyBusy")
        if not page.evaluate("treasuryCurveChart.curveDates.length===3 && treasuryCurveChart.legend.options.display"):
            return "Undoing a date also undid the separate label change"
        return

    select_treasury_view(page,"impliedPath")
    open_path_dates(page)
    page.locator("#path-add-date").click()
    page.locator("#path-dates input").last.fill(spec["path"])
    page.wait_for_function("day=>treasuryCurveChart.data.datasets.some(d=>d.label===day)",arg=spec["path"])
    click_chart_action(page,"#path-labels")
    page.wait_for_function("!$('path-labels').disabled && treasuryCurveChart.legend.options.display")
    click_chart_history(page)
    page.wait_for_function("!historyBusy && $('path-labels').checked")
    select_treasury_view(page,"nominal")
    if page.evaluate("treasuryCurveChart.curveDates")!=spec["dates"]:
        return "Undoing path labels discarded the customized yield dates"
    if not treasury_end_labels(page,spec["dates"]):
        return "The restored yield curves lost their date labels"
    select_treasury_view(page,"impliedPath")
    if not page.evaluate("day=>treasuryCurveChart.data.datasets.some(d=>d.label===day)",spec["path"]):
        return "Returning to the implied path lost its extra comparison"
    end_label=spec["path"] if page.evaluate("treasuryCurveChart.width<560") else spec["endLabel"]
    if not treasury_end_labels(page,[end_label]):
        return "The added path is missing its end date"
    ask=page.locator("#genie-ask")
    (ask if ask.is_visible() else page.locator("#treasury-curve-close")).click()
    page.wait_for_function("!treasuryCurveQuery && !historyBusy && !$('return-to-series').disabled && $('chart').offsetWidth>0")
    if series_signature(page)!=initial:
        return "Closing the Treasury views lost the original unemployment chart or its range"


def check_yield_dates(page):
    dates=page.locator("#curve-dates")
    def plotted():
        return page.evaluate("treasuryCurveChart.data.datasets.map(d=>[d.label,d.borderColor])")
    def ready(n):
        page.wait_for_function("""n=>!$('curve-dates').inert &&
            treasuryCurveChart.curveDates.length===n""",arg=n)
    original=plotted()
    if not dates.is_visible() or page.locator("#curve-compare").count():
        return "Expected editable Treasury dates without a disclosure"
    page.locator("#curve-add-date").click()
    # A slow catalog can finish while the user is still choosing the date.
    page.evaluate("() => refreshTreasuryChart()")
    if (dates.locator("input").count()!=4 or dates.locator("input").last.input_value()
            or plotted()!=original):
        return "Refreshing the catalog interrupted an open yield date picker"
    dates.locator("input").last.fill("2020-03-14")
    ready(4)
    added=plotted()
    if added[:3]!=original or added[3][0]!="2020-03-13" or len(set(d[1] for d in added))!=4:
        return "Added yield curve lost a comparison or missed the prior trading day"
    dates.locator("input").last.fill("2021-04-15")
    page.wait_for_function("treasuryCurveChart.curveDates.at(-1)==='2021-04-15'")
    added=plotted()
    page.locator("#curve-add-date").click()
    dates.locator("input").last.fill(added[-1][0])
    ready(4)
    if plotted()!=added or dates.locator("input").count()!=4:
        return "A duplicate curve date changed the existing plot"
    # A new calendar date may also resolve to an existing trading day.
    dates.locator("input").last.fill("2021-04-16")
    page.wait_for_function("treasuryCurveChart.curveDates.at(-1)==='2021-04-16'")
    friday=plotted()
    page.locator("#curve-add-date").click()
    dates.locator("input").last.fill("2021-04-18")
    ready(4)
    if plotted()!=friday or dates.locator("input").count()!=4:
        return "A weekend duplicate changed the existing yield curve"
    dates.locator("input").last.fill("2021-04-15")
    ready(4)
    if plotted()!=added:
        return "Editing a curve after a duplicate changed its slot"
    dates.locator("span button").nth(1).click()
    ready(3)
    if plotted()!=[added[0],*added[2:]] or page.evaluate("document.documentElement.scrollWidth>innerWidth+1"):
        return "Removing a date changed a surviving curve or overflowed the screen"
    click_chart_history(page)
    page.wait_for_function("!historyBusy && treasuryCurveChart.curveDates.length===4")
    if plotted()!=added:
        return "Undo did not restore the removed yield curve"
    select_treasury_view(page,"impliedPath")
    if dates.is_visible() or page.locator("#curve-compare").is_visible():
        return "Yield curve controls leaked into the implied path"
    select_treasury_view(page,"nominal")
    if plotted()!=added:
        return "Switching Treasury views lost the dated curves"
    if not dates.is_visible():
        return "Yield dates did not return with the curve"
    for count in (3,2,1):
        dates.locator("span button").last.click()
        ready(count)
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("treasuryCurveChart && !document.body.hasAttribute('data-chart-loading')")
    if plotted()!=original[:1]:
        return "Reload brought back removed comparisons instead of keeping latest only"


def check_market_export(page, check):
    if check=="labels":
        if not page.evaluate("""$("path-labels").checked && !treasuryCurveChart.legend.options.display"""):
            return "Show line labels did not restore direct labels"
        return
    if check=="oil":
        menu=page.locator("#menu-interactive")
        if not menu.evaluate("el=>el.open"):
            open_genie_menu(page, menu)
        item=page.locator('[data-preset="oil"]')
        topic=menu.locator(".chart-topic").filter(has=item)
        toggle=topic.locator(".topic-toggle[aria-expanded=false]")
        if toggle.is_visible():
            toggle.click()
        item.click()
        page.wait_for_function("briefingView?.model.kind==='oilCurve'")
        page.locator("#oil-benchmark").select_option("wti")
        keep_latest_oil_month(page)
        page.locator("#oil-months select").first.select_option("2025-03-06")
        page.wait_for_function("briefingView?.model.date==='2025-03-06'")
        if not page.evaluate("""$("briefing-title").textContent==="WTI crude oil futures curve" &&
            chart.data.datasets[0].data[0]===67.402 &&
            briefingView.engine.csvRows(briefingView.model)[1].slice(0,3).join()==="2025-05,67.402,2025-03-06" """):
            return "March 2025 WTI title, first delivery or CSV mismatch"
    capture=page.evaluate("""async()=>{
        const proto=CanvasRenderingContext2D.prototype,original=proto.fillText,text=[];
        proto.fillText=function(s,...args){
            if (!this.canvas.isConnected) text.push(String(s));
            return original.call(this,s,...args);
        };
        try { const blob=await createChartPNG();return [blob.size,text]; }
        finally {proto.fillText=original;}
    }""")
    size,text=capture
    if not size or not text:
        return "Empty PNG"
    if check=="oil":
        if text[0]!="WTI crude oil futures curve" or "Mar 6, 2025" not in text[1]:
            return "Wrong WTI PNG heading or price date "+str(text[:2])
    if check=="sources":
        caption=page.locator("#treasury-curve-source").inner_text()
        for value in [caption," ".join(text)]:
            if "New York Fed ACM model" not in value or "FOMC" in value or "Effective fed funds rate" in value:
                return "Hidden path markers remain in source caption or PNG "+value
        if not page.evaluate("""pathCSVRows(treasuryCurveChart,false).length===37 &&
            treasuryCurveChart.getVisibleDatasetCount()===3"""):
            return "Expected only three dated paths in CSV and chart"


def check_plot_values(page, case):
    if case.get("checkRealGap") or case.get("checkTreasuryOrder"):
        # Recompute from source units, independently of the chart's projection.
        valid=page.evaluate("""gdp=>{
            const read=id=>data.series.find(s=>s.id===id);
            const left=gdp ? read("real_gdp").levels : read("treasury_2y").rates.reported;
            const right=read(gdp?"potential_gdp":"treasury_10y").rates.reported;
            const [line]=chart.data.datasets;
            return chart.data.datasets.length===1 && line.unit===(gdp?"billions":"pp") &&
                line.data.some(Number.isFinite) && line.data.every((y,i)=>{
                    const j=data.dates.indexOf(chart.data.labels[i]);
                    if (!Number.isFinite(left[j]) || !Number.isFinite(right[j])) return y==null;
                    return Number.isFinite(y) && Math.abs(y-(left[j]/(gdp?1000:1)-right[j]))<1e-6;
                });
        }""", bool(case.get("checkRealGap")))
        if not valid:
            return "Subtraction differs from source values in matching units or reverses the operands"
    if year:=case.get("checkStockYear"):
        if not page.evaluate("""year=>chart.data.labels.length===253 &&
            chart.data.labels.every(d=>d.startsWith(year+"-")) &&
            chart.data.datasets[0].data.every(Number.isFinite)""", year):
            return "Expected all 253 daily closes for 2008"
    if case.get("checkCurvePreserved") and not page.evaluate("""()=>treasuryCurveQuery?.dates[0]==="latest" &&
            treasuryCurveChart.canvas.getClientRects().length && selected.join()==="unrate" &&
            chart.getDatasetMeta(0).type==="line" """):
        return "Edit dismissed the curve or modified the time series behind it"


def check_calculator_review(page, review):
    field = page.locator
    if review in ("quarterlyConversion", "quarterlyReset"):
        method, target = field("#qi-method"), field("#qi-target")
        method.select_option("target")
        if review == "quarterlyConversion":
            if not target.evaluate("e => e.value && e.validity.valid"):
                return "The implied quarterly target fails its own input validation"
            target.fill("2")
            field("#qi-unit").select_option("quarterly")
            if target.input_value() != "0.4963" or not target.evaluate("e => e.validity.valid"):
                return "The Q/Q equivalent of 2% annualized should be a valid 0.4963%"
            method.select_option("months")
            if field("#qi-rows input:invalid").count():
                return "Solved monthly rates should be valid forecast inputs"
        else:
            target.fill("9")
            field("#qi-reset").click()
            field("#qi-rows input").first.fill("")
            method.select_option("target")
            if target.input_value() or not field("#qi-validation").is_visible():
                return "An incomplete forecast restored a discarded target after Reset"
        field("#qi-reset").click()
    elif review == "quarterlyTargetUnits":
        measure, unit, target = field("#qi-measure"), field("#qi-unit"), field("#qi-target")
        field("#qi-rows input").last.fill("0.3712")
        for series in ("core_cpi", "cpi", "core", "headline"):
            measure.select_option(series)
        if field("#qi-rows input").last.input_value() != "0.3712":
            return "Changing measures lost the manual headline PCE monthly forecast"
        field("#qi-method").select_option("target")
        target.fill("2.25")
        unit.select_option("quarterly")
        if target.input_value() != "0.5578":
            return "Incorrect quarterly equivalent of a 2.25% annualized target"
        measure.select_option("core_cpi")
        unit.select_option("annualized")
        if float(target.input_value()) != 2.25:
            return "Switching units changed the annualized target to " + target.input_value()
        unit.select_option("quarterly")
        target.fill("-50")
        invalid = field("#qi-validation").is_visible()
        unit.select_option("annualized")
        if float(target.input_value()) != -93.75 or field("#qi-validation").is_visible() != invalid:
            return "Changing units reinterpreted a quarterly target when solving for monthly rates"
        measure.select_option("headline")
        field("#qi-reset").click()
    elif review == "quarterlyEditor":
        inputs = field("#qi-rows input")
        if not inputs.evaluate_all("""els => {
            const box = s => document.querySelector(s).getBoundingClientRect();
            const answer = box("#qi-results"), chart = box("#qi-levels");
            const refs = box("#qi-references");
            return els.length && els.every(el => {
                const r = el.getBoundingClientRect();
                return r.top >= answer.bottom && r.bottom <= chart.top &&
                    (!refs.height || r.bottom <= refs.top) && r.bottom - answer.top < 190;
            });
        }"""):
            return "Unpublished-month forecasts should sit beside the answer, before references and chart"
        before = field("#qi-results").inner_text()
        inputs.last.fill("0.55")
        if field("#qi-results").inner_text() == before or field("#qi-months output").last.inner_text() != "0.55%":
            return "Editing a forecast should update the implied rate and its chart month together"
        field("#qi-reset").click()
    elif review == "pathEditor":
        field("#cp-measure").select_option("headline")
        field("#cp-settings summary").click()
        energy = field("#cp-value-4")
        energy.evaluate("el => el.scrollIntoView({block:'center'})")
        energy.fill("7.50")
        preview = field("#cp-end-rate").inner_text()
        if preview != field("#cp-target").text_content() or preview not in field("#cp-break-title").inner_text():
            return "The chart, breakdown and editor should preview the same rate while typing"
        energy.press("Tab")
        rate = field("#cp-target").text_content()
        gap = round(float(rate.rstrip("%").replace("−", "-")) - 2, 2)
        if (gap <= 0 or preview != rate or field("#cp-end-rate").inner_text() != rate
                or field("#cp-end-gap").inner_text() != f"{gap:.2f} pp above 2%"):
            return "The live Energy edit should show the same end rate as the chart and the gap to 2%"
        if not energy.evaluate("""el => {
            const r = document.querySelector("#cp-editor-result").getBoundingClientRect();
            const e = el.getBoundingClientRect();
            return r.top >= 0 && r.bottom <= e.top && e.bottom <= innerHeight && r.right <= innerWidth;
        }"""):
            return "The end rate and target gap must remain visible while editing Energy"
        field("#cp-reset").click()
        if field("#cp-end-rate").inner_text() != "2.00%" or field("#cp-end-gap").inner_text() != "At 2% target":
            return "Reset should clear the scenario gap"
        field("#cp-measure").select_option("core")
    elif review == "pathBounds":
        field("#cp-settings summary").click()
        if "middle third" not in field("#cp-range-note").inner_text():
            return "The category ranges should identify the middle third of historical rates"
        rate = field("#cp-value-0")
        before = rate.input_value()
        rate.fill(str(float(rate.get_attribute("max")) + 1))
        rate.press("Tab")
        warning = field("#cp-outside-0")
        if rate.input_value() != before or not warning.is_visible() or "Not applied" not in warning.inner_text():
            return "An out-of-bounds rate should explain why the previous rate was retained"
        field("#cp-reset").click()
        if "Not applied" in warning.text_content():
            return "Reset did not clear the category warning"
    elif review == "okunQuarterlyTab":
        field("#yearly").click()
        growth = field("#g1")
        year = int(growth.get_attribute("aria-label").split()[0])
        row = field(f'#ok-rows tr[data-period="{4 * year}"] input').first
        growth.fill("-100")
        field("#quarterly").click()
        if growth.input_value() != "-100" or not field("#err").is_visible() or not growth.is_visible():
            return "Quarterly must validate the annual forecast and keep invalid changes pending"
        growth.fill("3.1")
        field("#quarterly").click()
        if field("#annual").is_visible() or float(row.input_value()) != 3.1:
            return "Quarterly should apply 3.1% growth to the first quarter of the edited year"
        if field("#quarterPick").is_visible():
            field("#quarterPick").select_option(str(4 * year))
        row.fill("3.4")
        field("#yearly").click()
        field("#quarterly").click()
        if field("#annual").is_visible() or float(row.input_value()) != 3.4 or growth.input_value() != "3.1":
            return "Revisiting an applied annual forecast must preserve manual quarterly edits"
        field("#yearly").click()
        growth.fill("3.2")
        prompts = []
        def confirm(dialog):
            prompts.append(dialog.type)
            if len(prompts) == 1:
                dialog.dismiss()
            else:
                dialog.accept()
        page.on("dialog", confirm)
        try:
            field("#quarterly").click()
            if (prompts != ["confirm"] or not growth.is_visible() or growth.input_value() != "3.2"
                    or float(row.input_value()) != 3.4):
                return "Cancelling must retain both the annual draft and the manual quarter"
            field("#quarterly").click()
            if prompts != ["confirm", "confirm"] or field("#annual").is_visible() or float(row.input_value()) != 3.2:
                return "Only a confirmed annual replacement may overwrite manual quarters"
        finally:
            page.remove_listener("dialog", confirm)
    elif review == "okunClearedCell":
        if field("#annual").is_visible():
            field("#quarterly").click()
        gdp = field("#ok-rows .ok-gdp input:not([readonly])")
        picker = field("#quarterPick")
        def select_growth(index):
            cell = gdp.nth(index)
            if picker.is_visible():
                picker.select_option(cell.evaluate("el => el.closest('tr').dataset.period"))
            return cell
        select_growth(1).fill("3.79")
        first = select_growth(0)
        original = first.get_attribute("data-sep")
        first.fill("")
        reset = field("#resetcell")
        if not original or not reset.is_visible():
            return "Clearing one quarterly GDP value removed the option to restore just that SEP value"
        reset.click()
        if first.get_attribute("data-sep") != original or not first.input_value() or gdp.nth(1).input_value() != "3.79":
            return "Restoring a cleared GDP cell must recover its exact SEP value and preserve other edits"
        field("#ok-load-sep").click()
    elif review == "okunRestore":
        if field("#annual").is_visible():
            field("#quarterly").click()
        kind, gap = field("#ok-kind"), field("#ok-gap")
        kind.select_option("unemployment")
        gap.fill("0.1")
        field("#ok-coefficient").fill("0.7")
        restore = field("#ok-reset-gap")
        label = restore.inner_text()
        restore.click()
        if not gap.input_value() or f"({gap.input_value()} pp)" not in label:
            return "Restore should advertise the unemployment gap it actually applies, in pp"
        kind.select_option("output")
        field("#ok-coefficient").fill("0.5")
    else:
        return f"Unknown calculator review {review}"


def check_calculator_consistency(page, case):
    if case.get("checkEquivalentAnnual"):
        if page.locator("#annual").is_visible():
            page.locator("#quarterly").click()
        page.locator("#advanced summary").click()
        page.locator("#ok-long-u").fill("6")
        page.locator("#ok-long-u").press("Tab")
        forecasts=[]
        for edit in (False,True):
            page.locator("#yearly").click()
            if edit:
                growth=page.locator("#g1")
                value=growth.input_value()
                growth.fill(value+("0" if "." in value else ".0"))
                growth.press("Tab")
            page.locator("#apply").click()
            forecasts.append(page.locator("#ok-rows input.ok-rate").evaluate_all("rows=>rows.map(e=>e.value)"))
        if not forecasts[0] or forecasts[0]!=forecasts[1] or float(page.locator("#ok-long-u").input_value())!=6:
            return "Equivalent annual inputs changed the quarterly unemployment forecast or long-run assumption"
    if case.get("checkUndoUnits"):
        kind=page.locator("#ok-kind")
        kind.select_option("unemployment")
        page.locator("#back").click()
        if kind.input_value()!="output" or page.locator("#ok-gap").get_attribute("aria-label")!="Output gap, percent":
            return "Undo failed to restore output gap and accessible units"
    if values:=case.get("checkScenarioDirection"):
        page.locator("#cp-measure").select_option("headline")
        page.locator("#cp-settings summary").click()
        for i, value in enumerate(values):
            page.locator(f"#cp-value-{i}").fill(str(value))
        page.locator("#cp-break summary").click()
        summary=page.locator("#cp-result").inner_text()
        if not page.evaluate("""()=>{
            const text=id=>document.getElementById(id).textContent;
            const direction=text("cp-result").includes("rises")?"up":text("cp-result").includes("falls")?"down":"flat";
            const cells=[...document.querySelectorAll("#cp-changes tr td:last-child,#cp-reconciliation:not([hidden]) td:last-child")];
            const sum=cells.reduce((s,c)=>s+parseFloat(c.textContent.replace("−","-")),0);
            return direction!=="flat" && text("cp-break-title").includes(" "+direction+" ") &&
                text("cp-share-title")===(direction==="up"?"Share of increase":"Share of decline") &&
                Math.abs(sum-100)<0.31;
        }"""):
            return "Inflation summary, direction, and shares do not reconcile for "+summary


def check_path_annual_changes(path, years):
    return path.evaluate("""(root, years)=>{
        const rows=id=>Array.from(root.querySelectorAll(id+" tr"),tr=>
            Array.from(tr.cells,c=>c.textContent));
        const main=rows("#cp-changes"), small=rows("#cp-mobile-changes");
        const number=s=>parseFloat(s.replace("−","-"));
        // Rates and contributions in the table are independently rounded to
        // hundredths. Check their implied changes within that rounding error.
        for (const [i,row] of main.entries()){
            const [start,end,rate,total,annual]=row.slice(1).map(number);
            if (row.length!==7 || ![start,end,rate,total,annual].every(Number.isFinite) ||
                Math.abs(end-start-rate*years)>.010001+.005*years ||
                Math.abs(total-annual*years)>.005001+.005*years ||
                [row[0],...row.slice(4)].join()!==small[i]?.join()) return row;
        }
        const gap=rows("#cp-reconciliation")[0],mobileGap=rows("#cp-mobile-reconciliation")[0];
        if (!main.length || !gap || gap.join()!==mobileGap?.join() ||
            !(Math.abs(number(gap[1])-number(gap[2])*years)<=.005001+.005*years)) return "Gap adjustment";
        return null;
    }""", years)


def reopen_basket_editor(page):
    edit = page.locator('#basket-compact[aria-expanded="false"]')
    if edit.is_visible():
        edit.click()


def set_basket_headline(page, checked=True):
    menu=page.locator("#basket-compare")
    if not menu.evaluate("e=>e.open"):
        menu.locator("summary").click()
    page.locator("#basket-original").set_checked(checked)
    page.wait_for_function("!$('inflation-builder').busy")
    menu.locator("summary").click()


def check_volatility_default(page, spec):
    if page.evaluate("innerWidth>900"):
        spec={**spec,"rankTags":spec["wideRankTags"]}
    def verify(rate, oil_cuts=()):
        return page.evaluate("""async ({spec,rate,oilCuts})=>{
            const rows=chart.data.datasets, labels=seriesLabelInteractions.get(chart)?.boxes || [];
            const expected=["Headline PCE",...spec.cuts.map(n=>"PCE ex "+n+"% · "+spec.rankTags[oilCuts.includes(n)?1:0])];
            if ($("inflation-builder").hidden || rows.length!==4 || chartText.seriesLabels!==spec.labels ||
                $("series-label-toggle").getAttribute("aria-pressed")!=="true" ||
                labels.length!==4 || labels.some((box,i)=>box.right>chart.width || i && box.y<labels[i-1].bottom) ||
                document.documentElement.scrollWidth>innerWidth+1)
                return "Expected four non-overlapping direct labels at "+rate;
            if (rows.map(d=>d.directLabel).sort().join()!==expected.sort().join() ||
                labels.map(b=>b.text).sort().join()!==expected.join() ||
                !rows.every(d=>d.yAxisID===rows[0].yAxisID && d.data.some(Number.isFinite)))
                return "Missing or incorrectly named volatility lines";
            const edits=[...document.querySelectorAll("#basket-series [data-slot] .basket-edit")];
            if (edits.length!==3 || edits.some(el=>el.textContent!==spec.edit || !el.checkVisibility() ||
                el.getBoundingClientRect().left<el.previousElementSibling.getBoundingClientRect().right))
                return "Each cutoff must have a legible Edit exclusions action";
            const ranks=await basketRanking(spec.family);
            const headline=rows.find(d=>chartAnalysis[d.analysisIndex].benchmark===1);
            if (!headline || chartAnalysis[headline.analysisIndex].ids[0]!==spec.benchmark ||
                chartAnalysis[headline.analysisIndex].exclusionRate!==rate || !$("basket-original").checked)
                return "Headline PCE is not the active comparison";
            const source=data.series.find(s=>s.id===spec.benchmark).rates[rate];
            if (!headline.data.every((v,i)=>v===source[data.dates.indexOf(chart.data.labels[i])]))
                return "Headline values differ from published PCE";
            for (const n of spec.cuts) {
                const line=chartAnalysis.find(e=>e.basketSlot?.percent===n);
                const oil=oilCuts.includes(n), filter=oil?line?.oilSensitivity:line?.volatility;
                const ids=oil?spec.oilTop.slice(0,spec.oilCuts[spec.cuts.indexOf(n)]):
                  ranks.slice(0,Math.round(ranks.length*n/100)).map(([id])=>id);
                if (!filter || !!line.basketSlot.oil!==oil || line.basketSlot.family!==spec.family || line.exclusionRate!==rate ||
                    String(filter.ids)!==String(ids) || filter.manual.length ||
                    String([...line.basketCategories].sort())!==String(ids.sort()))
                    return "Incorrect ranked exclusions for "+n+"%";
            }
            if(oilCuts.length===3) {
                const notes=basketExportNotes(rows);
                if(notes.length!==1 || !notes[0].includes("oil sensitivity") || /volatil/i.test(notes[0]) ||
                   !spec.cuts.every(n=>notes[0].includes(n+"%")) ||
                   $("basket-series-notes").querySelectorAll("ol li").length!==spec.oilCuts.reduce((a,b)=>a+b,0))
                    return "Oil sensitivity needs one short export note and complete on-screen details";
            }
        }""",{"spec":spec,"rate":rate,"oilCuts":list(oil_cuts)})
    if issue:=verify(spec["rate"]):
        return issue
    page.locator("#basket-rate").select_option("monthly")
    page.wait_for_function("!$('inflation-builder').busy")
    if issue:=verify("monthly"):
        return issue
    page.reload(wait_until="domcontentloaded")
    page.locator("#basket-series [data-slot]").first.wait_for()
    if issue:=verify("monthly"):
        return issue
    selector=page.locator("#basket-rank-by")
    expect(selector).to_have_value("volatility")
    selector.select_option("oil")
    page.wait_for_function("!$('inflation-builder').busy")
    if issue:=verify("monthly",spec["cuts"]):
        return issue
    page.reload(wait_until="domcontentloaded")
    page.locator("#basket-series [data-slot]").first.wait_for()
    expect(selector).to_have_value("oil")
    if issue:=verify("monthly",spec["cuts"]):
        return issue
    selector.select_option("volatility")
    page.wait_for_function("!$('inflation-builder').busy")
    if issue:=verify("monthly"):
        return issue
    old, new=spec["changeCut"]
    page.get_by_role("button", name=f'{spec["edit"]} for PCE ex {old}% · {spec["rankTags"][0]}', exact=True).click()
    expect(page.locator("#basket-volatility")).to_have_value(str(old))
    expect(page.locator("#basket-choices summary")).to_be_visible()
    page.locator("#basket-volatility").select_option(str(new))
    page.wait_for_function("!$('inflation-builder').busy")
    page.locator("#basket-close").click()
    if issue:=verify("monthly",[old]):
        return issue
    page.get_by_role("button", name=f'{spec["edit"]} for PCE ex {old}% · {spec["rankTags"][1]}', exact=True).click()
    page.locator("#basket-choices summary").click()
    page.locator(f'#basket-tree [aria-label="{spec["category"]}"]').first.click()
    page.wait_for_function("!$('inflation-builder').busy")
    page.locator("#basket-done").click()
    expect(page.locator("#basket-choices summary")).to_have_text(spec["category"])
    page.locator("#basket-close").click()
    if not page.evaluate("""({category,cut})=>{
        const manual=chartAnalysis.filter(e=>e.oilSensitivity?.manual.length);
        return manual.length===1 && manual[0].basketSlot.percent===cut &&
            $("basket-series").querySelectorAll(".basket-reading").length===4 &&
            $("basket-series").querySelectorAll(".basket-edit").length===3 &&
            $("basket-series").textContent.includes(category) && $("basket-series").textContent.includes(cut+"% · Oil") &&
            chart.data.datasets.length===4;
    }""",{"category":spec["category"],"cut":old}):
        return "Adding a category must affect only the edited cutoff and keep all four readings"
    page.locator("#basket-fresh").click()
    page.wait_for_function("!$('inflation-builder').busy")
    if not page.locator("#basket-index").is_visible() or page.evaluate("selected.join()!=='headline' || chartAnalysis.length"):
        return "Build your own should open the single-basket editor"


def check_custom_inflation_controls(page, scenario, expected=None):
    def ready():
        page.wait_for_function("!$('inflation-builder').busy && !$('inflation-builder').hidden")

    def choose(control, value):
        reopen_basket_editor(page)
        page.locator("#basket-"+control).select_option(value)
        ready()

    def exclude(category):
        page.locator("#basket-choices summary").click()
        page.locator(f'#basket-tree input[value="{category}"]').first.check()
        ready()
        page.locator("#basket-done").click()

    def recolor(selector):
        page.locator(selector+" .series-style-trigger").first.click()
        if selector=="#legend":
            color=page.locator("#series-editor .series-color")
            if color.evaluate("el=>el.tagName==='SELECT'"):
                color.select_option("custom")
            else:
                color.click()
        page.locator('dialog[open] [data-color="#669c99"]').click()
        page.get_by_role("button", name="Close chart style").click()

    ready()
    if scenario in ("benchmarks","cpiBenchmarks"):
        cpi=scenario=="cpiBenchmarks"
        if cpi:
            choose("index","cpi")
        exclude("cpi_detail_seta02" if cpi else "12")
        page.locator("#basket-compare summary").click()
        for control in ("original","core","trim","trend"):
            page.locator("#basket-"+control).check()
            ready()
        page.locator("#basket-compare summary").click()
        def correct(rate):
            return page.evaluate("""([expected,rate])=>{
                const ds=chart.data.datasets;
                const refs=chartAnalysis.filter(e=>e.benchmark || e.kind==="inflationOriginal");
                if(refs.map(e=>e.ids[0]).join()!==expected.join() || ds.length!==5 ||
                   ds.some(d=>d.yAxisID!==ds[0].yAxisID) || ds[0].borderDash?.length ||
                   !ds.slice(1).every(d=>d.borderDash.length && d.data.some(Number.isFinite))) return false;
                return refs.every(e=>{
                    const id=e.ids[0], row=seriesWithIds([id])[0];
                    const actual=ds.find(d=>chartAnalysis[d.analysisIndex]===e);
                    const desired=id===CpiBasket.totalId ? CpiBasket.rates(data.dates,row.rates.exclusion_nsa,[],rate)
                        : row.rates[id==="mct"?"reported":id==="cpi_detail_sa0l1e"?"exclusion_"+rate:rate];
                    return actual && actual.data.every((v,i)=>v===(desired[data.dates.indexOf(chart.data.labels[i])] ?? null));
                });
            }""",[expected,rate])
        if not correct("year"):
            return "Wrong annual comparison values, scale or line style"
        choose("rate","three")
        if cpi:
            if not correct("three"):
                return "CPI comparisons did not follow the selected horizon"
        elif not page.evaluate("chart.data.datasets.length===4 && !$('basket-comparison-hint').hidden"):
            return "Dallas must pause with a visible reason at 3m"
        choose("rate","six")
        if not correct("six"):
            return "Supported comparisons did not resume at 6m"
        before=page.evaluate("chart.data.datasets.map(d=>d.data)")
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])",timeout=20000)
        ready()
        if not correct("six") or page.evaluate("chart.data.datasets.map(d=>d.data)")!=before:
            return "Changed benchmark values on reload"
        if not page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"):
            return "Comparison overflow"
        return
    mobile=page.viewport_size["width"]<=640
    if scenario=="switchComparison":
        for count,base in ((2,"core"),(3,"supercore")):
            page.locator("#basket-add").click()
            page.locator("#basket-new").click()
            ready()
            page.locator("#basket-choices summary").click()
            page.locator(f'#basket-start [data-base="{base}"]').click()
            ready()
            if not page.locator("#basket-done").is_visible():
                return "A preset closed the multi-line picker"
            page.locator("#basket-done").click()
            page.locator("#basket-close").click()
            snapshot="""()=>[chartAnalysis.map(e=>e.basketSlot),chart.data.datasets.map(d=>d.data)]"""
            before=page.evaluate(snapshot)
            if len(before[1])!=count or len({str(d) for d in before[1]})!=count:
                return f"Expected {count} distinct custom series before switching charts"
            for key in ("inflation-bands","cyclical-pce"):
                open_genie_menu(page, page.locator("#menu-interactive"))
                button=page.locator(f'[data-preset="{key}"]')
                expand_chart_topic(page,button)
                button.click()
                page.wait_for_selector("#"+key)
                if page.locator("#inflation-builder").is_visible() or page.locator("#basket-series-notes").is_visible():
                    return f"Custom inflation controls remained over {key} after comparing {count} lines"
                click_chart_history(page)
                page.wait_for_selector("#basket-series [data-slot]")
                ready()
                if page.evaluate(snapshot)!=before or page.locator("#basket-series [data-slot]:visible").count()!=count:
                    return f"Undo from {key} failed to restore all {count} baskets and values"
        return
    if scenario=="finishBasket":
        page.locator("#basket-choices summary").click()
        for category in ("12","172"):
            page.locator(f'#basket-tree input[value="{category}"]').first.check()
            ready()
            if not page.locator("#basket-done").is_visible():
                return "Manual exclusions should stay open for further choices"
        page.locator("#basket-done").click()
        if page.evaluate("$('basket-choices').open") or page.locator("#basket-index").is_visible()==mobile:
            return "Done should close the picker and compact only the mobile editor"
        if not page.locator("#basket-compare summary").is_visible() or not page.locator("#basket-add").is_visible():
            return "Comparison actions disappeared after finishing a basket"
        set_basket_headline(page)
        reopen_basket_editor(page)
        if not page.locator("#basket-choices summary").is_visible() or not page.evaluate("""
            chartAnalysis[0].basketCategories.join()==='12,172' && chart.data.datasets.length===2"""):
            return "Editing a finished basket lost its exclusions or comparison"
        page.locator("#basket-choices summary").click()
        page.locator('#basket-start [data-base="supercore"]').click()
        ready()
        if not page.evaluate("""mobile=>$("basket-choices").open===!mobile &&
                $("inflation-builder").hasAttribute("data-compact")===mobile &&
                $("basket-original").checked && chart.data.datasets.length===2 &&
                $("basket-results").textContent.includes("Supercore PCE")""",mobile):
            return "Supercore should keep the benchmark and finish in two taps on mobile"
        return
    if scenario in ("cpiRestoreGoods","cpiWeightsFallback"):
        choose("index","cpi")
        if scenario=="cpiWeightsFallback":
            # Refreshed catalogs can invalidate the embedded calibration.
            page.evaluate("document.getElementById('genie-path-inputs')?.remove()")
        page.locator("#basket-choices summary").click()
        page.locator('#basket-start [data-base="supercore"]').click()
        ready()
        if not page.evaluate("""chartAnalysis[0]?.lessCoreGoods && chart.data.datasets[0].data.some(Number.isFinite)
                && !!$("basket-results").querySelector(".basket-coverage")"""):
            return "CPI supercore lost its rate or retained share"
        if scenario=="cpiRestoreGoods":
            before=page.evaluate("chart.data.datasets[0].data")
            if mobile:
                reopen_basket_editor(page)
                page.locator("#basket-choices summary").click()
            goods=page.locator('#basket-tree input[value="cpi_detail_sacl1e"]').first
            goods.click()
            ready()
            if goods.is_checked() or page.evaluate("chart.data.datasets[0].data")==before:
                return "Removing core goods from the supercore exclusions did not update CPI"
            goods.click()
            ready()
            if not goods.is_checked() or page.evaluate("chart.data.datasets[0].data")!=before:
                return "Restoring the core goods exclusion failed to recover CPI supercore"
        else:
            choose("rate","six")
            if not page.evaluate("""chartAnalysis[0]?.exclusionRate==="six" && chart.data.datasets[0].data.some(Number.isFinite)
                    && !!$("basket-results").querySelector(".basket-coverage")"""):
                return "CPI supercore lost its rate or retained share at six months"
            before=page.evaluate("chart.data.datasets[0].data")
            page.reload(wait_until="domcontentloaded")
            page.wait_for_selector("body:not([data-chart-loading])",timeout=20000)
            ready()
            if page.evaluate("chart.data.datasets[0].data")!=before or not page.locator("#basket-results .basket-coverage").is_visible():
                return "Reload did not preserve CPI supercore values and retained share"
        return
    if scenario=="pausedComparison":
        page.locator("#basket-compare summary").click()
        page.locator("#basket-trim").check()
        ready()
        page.locator("#basket-compare summary").click()
        page.locator("#basket-add").click()
        page.locator("#basket-new").click()
        ready()
        choose("volatility","5")
        choose("rate","three")
        page.locator("#basket-close").click()
        if not page.locator("#basket-comparison-hint").is_visible() or page.evaluate("chart.data.datasets.length")!=2:
            return "Closing a basket editor hid the paused Dallas comparison explanation"
        choose("rate","six")
        if page.locator("#basket-comparison-hint").is_visible() or page.evaluate("chart.data.datasets.length")!=3:
            return "Dallas comparison failed to resume after leaving the three-month horizon"
        return
    if scenario=="customStarts":
        for family in ("pce","cpi"):
            choose("index",family)
            for start in ("core","supercore","headline"):
                page.locator("#basket-choices summary").click()
                page.locator(f'#basket-start [data-base="{start}"]').click()
                ready()
                if mobile:
                    if not page.evaluate("""!$('basket-choices').open && $('basket-compact')===document.activeElement &&
                            $('basket-compact').textContent==='Edit basket'"""):
                        return f"{family} {start} should finish in one selection"
                    if page.locator("#basket-editor label:visible, .basket-picker:visible, #basket-chips:visible").count():
                        return "Compact basket still shows editing controls"
                    reopen_basket_editor(page)
                else:
                    page.locator("#basket-done").click()
                if not page.evaluate("""key=>document.querySelector('[data-base="'+key+'"]').getAttribute('aria-pressed')==='true'
                    && chart.data.datasets.length===1 && chart.data.datasets[0].data.some(Number.isFinite)""",start):
                    return family+" "+start+" shortcut failed"
                if start!="headline":
                    page.wait_for_selector(".basket-coverage",timeout=5000)
            page.locator("#basket-choices summary").click()
            page.locator("#basket-search").fill("gas prices")
            if "gasoline" not in page.locator("#basket-tree").inner_text().lower():
                return "Plain-language gasoline search failed"
            page.locator("#basket-done").click()
            reopen_basket_editor(page)
        if mobile:
            page.locator("#basket-compact").click()
            if page.locator("#basket-index").is_visible():
                return "Compact basket still shows editing controls"
            page.locator("#basket-compact").click()
        return
    if scenario=="duplicateBasket":
        exclude("12")
        set_basket_headline(page)
        page.locator("#basket-add").click()
        page.locator("#basket-copy").click()
        ready()
        if not page.evaluate("""chartAnalysis.filter(e=>e.basketSlot).length===2 &&
            chartAnalysis.slice(0,2).every(e=>e.basketCategories.join()==="12") &&
            chart.data.datasets.length===3"""):
            return "Copy lost original settings or converted the reference to an editable line"
        exclude("172")
        if not page.evaluate("chartAnalysis[0].basketCategories.join()==='12' && chartAnalysis[1].basketCategories.join()==='12,172'"):
            return "Editing the duplicate affected the original"
        return
    if scenario=="removeRankedBasket":
        choose("volatility","5")
        count=page.locator(".basket-cut").text_content()
        page.locator("#basket-add").click()
        page.locator("#basket-new").click()
        ready()
        choose("index","cpi")
        choose("volatility","25")
        groups=page.locator("#basket-series-notes details")
        if groups.count()!=2:
            return "Expected separate PCE and CPI exclusion notes"
        page.locator("#basket-style").click()
        page.locator(".chart-style-menu .style-remove:not(.style-stack)").click()
        ready()
        if groups.count()!=1 or "5%" not in groups.first.text_content() or "25%" in groups.first.text_content():
            return "Exclusion notes retained the deleted CPI cut "+str([t[:60] for t in groups.all_text_contents()])
        page.locator("#basket-series [data-slot]").click()
        if page.locator("#basket-volatility").input_value()!="5" or page.locator(".basket-cut").text_content()!=count:
            return "Surviving PCE cutoff or count changed"
        return
    if scenario=="compareSeries":
        def wait_lines(n):
            page.wait_for_function("""n=>!$('inflation-builder').busy &&
                document.querySelectorAll("#basket-series [data-slot]").length===n &&
                chart.data.datasets.length===n""",arg=n,timeout=12000)

        def detailed_item(item,count):
            page.locator("#basket-choices summary").click()
            page.locator("#basket-browse button").last.click()
            if page.locator("#basket-tree input").count()!=count:
                return "Detailed item list differs from the weighted leaf categories"
            page.locator("#basket-search").fill("eggs")
            page.locator(f'#basket-tree input[value="{item}"]').check()
            ready()
            page.locator("#basket-done").click()

        def values():
            return page.evaluate("""chart.data.datasets.map(d=>d.data.filter(Number.isFinite).at(-1))""")

        def edit_line(n):
            page.locator("#basket-series [data-slot]").nth(n).click()
            ready()

        for n in [2,3]:
            page.locator("#basket-add").click()
            page.locator("#basket-new").click()
            ready()
            choose("volatility","10" if n==2 else "25")
            wait_lines(n)
            page.locator("#basket-close").click()
        before=values()
        if len(set(before))!=3 or page.locator("#basket-add").is_visible():
            return "The three lines should be distinct with no fourth add button"
        if not page.evaluate("""chartAnalysis.map(e=>e.basketSlot.percent).join()==="0,10,25" &&
                !$("chart-analysis-legend").childElementCount && $("basket-editor").hidden"""):
            return "Expected the headline, 10% and 25% comparison with a single compact legend"
        edit_line(0)
        n=page.evaluate("""JSON.parse($("genie-volatility")?.textContent || "{}").pce?.ranking.length""")
        if issue:=detailed_item("88",n or 245):
            return issue
        after=values()
        if before[0]==after[0] or before[1:]!=after[1:]:
            return "Adding a detailed PCE exclusion changed the wrong line"
        choose("index","cpi")
        n=page.evaluate("""JSON.parse($("genie-volatility")?.textContent || "{}").cpi?.ranking.length""")
        if issue:=detailed_item("cpi_detail_sefh",n or 174):
            return issue
        if not page.evaluate("""chartAnalysis[0].basketCategories.includes("cpi_detail_sefh") &&
                $("basket-series-notes").textContent.toLowerCase().includes("eggs")"""):
            return "Detailed CPI item or exclusion note is missing"
        choose("index","pce")
        if values()!=after:
            return "Switching the first line back to PCE lost its exclusions"
        choose("rate","monthly")
        if not page.evaluate("""chartAnalysis.every(e=>e.exclusionRate==="monthly") &&
                [...document.querySelectorAll(".basket-reading")].every(v=>v.textContent.endsWith("%")) &&
                document.documentElement.scrollWidth<=innerWidth+1"""):
            return "The comparison rate, readings or mobile layout is incorrect"
        page.locator("#basket-close").click()
        edit_line(1)
        page.locator("#basket-remove").click()
        wait_lines(2)
        if not page.locator("#basket-add").is_visible():
            return "Removing a series should allow another to be added"
        click_chart_history(page)
        wait_lines(3)
        if not page.evaluate("""$("basket-rate").value==="monthly" && chartAnalysis[0].basketCategories.includes(88)"""):
            return "Undo lost the rate or detailed exclusion"
        saved=values()
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])",timeout=20000)
        wait_lines(3)
        if values()!=saved or page.locator("#chart-analysis-legend").is_visible():
            return "Reload changed the three series or duplicated the editable legend"
        return
    if scenario=="directLabels":
        toggle=page.locator("#series-label-toggle")
        expect(toggle).to_have_text("Label series")
        expect(page.locator("#chart-options #series-label-toggle")).to_have_count(1)
        click_chart_action(page, "#series-label-toggle")
        names=["PCE"]
        short=page.evaluate("innerWidth<=900")
        for percent in (None,10,25):
            if percent:
                page.locator("#basket-add").click()
                page.locator("#basket-new").click()
                ready()
                choose("volatility",str(percent))
                page.locator("#basket-close").click()
                names.append(f"PCE ex {percent}% · "+("Vol" if short else "Volatility"))
            if not page.evaluate("""names=>{
                const boxes=seriesLabelInteractions.get(chart)?.boxes || [];
                return $("series-label-toggle").getAttribute("aria-pressed")==="true" &&
                    boxes.map(b=>b.text).sort().join()===names.sort().join() &&
                    boxes.every((b,i)=>b.right<=chart.width && (!i || b.y>=boxes[i-1].bottom)) &&
                    document.documentElement.scrollWidth<=innerWidth+1;
            }""",names):
                return f"Expected short, separate custom inflation labels for {names}"
        # Identical percentages must identify the two different rules even without the legend.
        page.locator("#basket-series [data-slot]").last.click()
        choose("volatility","oil-10")
        page.locator("#basket-close").click()
        if not page.evaluate("""async expected=>{
            const boxes=seriesLabelInteractions.get(chart).boxes;
            const labels=[...document.querySelectorAll("#basket-series .basket-name")].map(el=>el.textContent);
            const screen=innerWidth<=900?expected.short:expected.full;
            if (!screen.every(name=>labels.includes(name) && boxes.some(b=>b.text===name)) ||
                boxes.some((b,i)=>b.right>chart.width || (i && b.y<boxes[i-1].bottom))) return false;
            const proto=CanvasRenderingContext2D.prototype, draw=proto.fillText, printed=[];
            proto.fillText=function(text,...args) {
                // Labels are rendered onto the export plot before it is composited onto the final PNG.
                if (this.canvas!==chart.canvas) printed.push(String(text));
                return draw.call(this,text,...args);
            };
            try { await createChartPNG(); } finally { proto.fillText=draw; }
            return expected.full.every(name=>printed.includes(name));
        }""",expected):
            return "Same-cutoff oil and volatility labels must be distinct in the editor, chart and PNG"
        click_chart_action(page, "#series-label-toggle")
        if not page.evaluate("""$("series-label-toggle").getAttribute("aria-pressed")==="false" &&
                !seriesLabelInteractions.get(chart).boxes.length &&
                $("basket-series").querySelectorAll("[data-slot]").length===3"""):
            return "Hiding labels should keep the three editable series"
        return
    if scenario=="oilSensitivity":
        def values():
            return page.evaluate("chart.data.datasets[0].data")
        if page.locator("#basket-volatility option").evaluate_all("opts=>opts.map(o=>o.value)")!=["0","5","10","25","oil-5","oil-10","oil-25"]:
            return "PCE needs the same 5%, 10%, 25% cutoffs for both rankings"
        for percent, count in ((5,12),(10,24),(25,61)):
            choose("volatility",f"oil-{percent}")
            if not page.evaluate("""([percent,count])=>{
                const line=chartAnalysis[0], note=$("basket-volatility-note"), ids=line?.oilSensitivity?.ids;
                return ids?.length===count && line.oilSensitivity.percent===percent && !line.volatility &&
                    ids[0]===119 && ids[1]===207 && ids.includes(149) && ids.includes(339) &&
                    line.exclusionSigns[line.ids.indexOf("pce_detail_price_149")/2-1]===-1 &&
                    note.querySelectorAll("tbody tr").length===count && !note.hidden &&
                    note.querySelector("summary").textContent.includes("oil sensitivity") &&
                    note.querySelector("thead th:last-child").textContent==="t-statistic" &&
                    note.querySelector("tbody td:last-child").textContent==="3.1865" &&
                    chart.data.datasets[0].data.some(Number.isFinite);
            }""",[percent,count]):
                return f"Incorrect oil-sensitive PCE basket or notes at {percent}%"
        page.locator("#basket-volatility-note summary").click()
        page.locator("#basket-all-ranks").check()
        if not page.evaluate("""()=>{
            const rows=[...$("basket-volatility-note").querySelectorAll("tbody tr")];
            return rows.length===243 && rows[60].hasAttribute("data-cutoff") &&
                rows.every((r,i)=>!i || Math.abs(+r.cells[2].textContent)<=Math.abs(+rows[i-1].cells[2].textContent)) &&
                document.documentElement.scrollWidth<=innerWidth+1;
        }"""):
            return "Expected the full absolute t ranking without overflow"
        page.locator("#basket-volatility-note summary").click()
        prior=values()
        choose("volatility","25")
        if values()==prior:
            return "Volatility and oil sensitivity produced identical baskets"
        click_chart_history(page)
        ready()
        if values()!=prior or page.locator("#basket-volatility").input_value()!="oil-25":
            return "Undo lost the oil rule"
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])",timeout=20000)
        ready()
        if values()!=prior or page.locator("#basket-volatility").input_value()!="oil-25":
            return "Saved oil exclusions changed on reload"
        choose("index","cpi")
        if page.locator("#basket-volatility option").evaluate_all("opts=>opts.map(o=>o.value)")!=["0","5","10","25"] or page.locator("#basket-volatility").input_value()!="0":
            return "PCE oil rankings must never be applied to CPI"
        # Reopening the preset after a CPI basket must rebuild every PCE option.
        open_genie_menu(page,page.locator("#menu-interactive"))
        preset=page.locator('[data-preset="custom-inflation"]')
        expand_chart_topic(page,preset)
        preset.click()
        page.wait_for_function("!$('chart-command').readOnly && !$('basket-fresh').hidden")
        page.locator("#basket-fresh").click()
        ready()
        if page.locator('#basket-volatility option[value^="oil-"]').count()!=3:
            return "Reopening Custom inflation after CPI lost PCE oil choices"
        choose("volatility","oil-5")
        exclude("153")
        choose("volatility","0")
        if not page.evaluate("""chartAnalysis[0]?.basketCategories?.join()==="153" && !chartAnalysis[0].oilSensitivity"""):
            return "Turning off oil sensitivity must preserve manual exclusions"
        return
    if scenario=="exclusionLabels":
        summary=page.locator("#basket-choices summary")
        automatic=page.locator("#basket-volatility")

        def check_label(text):
            reopen_basket_editor(page)
            expect(summary).to_be_visible()
            expect(summary).to_have_text(text)
            expect(summary).to_have_accessible_name(expected["manual"]+" "+text)
            if summary.evaluate("e=>e.scrollWidth>e.clientWidth || e.getBoundingClientRect().right>innerWidth"):
                raise AssertionError("The category selection must fit the editor")

        expect(automatic).to_have_accessible_name(expected["automatic"])
        check_label(expected["empty"])
        choose("volatility",expected["rule"])
        expect(automatic.locator("option:checked")).to_have_text(expected["option"])
        check_label(expected["empty"])
        summary.click()
        expect(page.locator("#basket-search")).to_have_attribute("placeholder",expected["search"])
        start=page.locator("#basket-start span")
        expect(start).to_be_visible()
        expect(start).to_have_text(expected["start"])
        page.locator("#basket-search").fill(expected["query"])
        first=page.locator("#basket-tree input").first
        expect(first).to_have_accessible_name(expected["firstMatch"])
        first.check()
        ready()
        page.locator("#basket-done").click()
        check_label(expected["firstMatch"])
        for category,label in expected["steps"]:
            exclude(category)
            check_label(label)
        page.get_by_role("button",name="Restore "+expected["restore"],exact=True).click()
        ready()
        check_label(expected["remaining"])
        expect(automatic).to_have_value(expected["rule"])
        choose("index","cpi")
        check_label(expected["empty"])
        choose("index","pce")
        check_label(expected["remaining"])
        page.locator("#basket-chips button").last.click()
        ready()
        check_label(expected["empty"])
        expect(automatic).to_have_value("0")
        return
    if scenario=="rankedCutoffs":
        def check_cut(family, slot):
            return page.evaluate("""async ([family,slot,labels])=>{
                const ranks=await basketRanking(family);
                const ids=ranks.slice(0,Math.round(ranks.length*0.25)).map(([id])=>id);
                const line=chartAnalysis[slot];
                return $("basket-volatility").selectedOptions[0]?.textContent===labels.option &&
                    line?.kind===family+"Exclusion" && line.volatility?.percent===25 &&
                    line.volatility.ids.join()===ids.join() &&
                    chart.data.datasets[slot]?.basketLabel.startsWith((innerWidth<=900?labels.short:labels.full)[family==="cpi"?1:0]) &&
                    chart.data.datasets[slot]?.data.some(Number.isFinite);
            }""",[family,slot,expected])

        choose("volatility","25")
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])",timeout=20000)
        ready()
        if not check_cut("pce",0):
            return "Reload lost the PCE top 25% filter or its ranked exclusions"
        for i in (1,2):
            page.locator("#basket-add").click()
            page.locator("#basket-new").click()
            ready()
            choose("index","cpi" if i==1 else "pce")
            if i==2:
                exclude("153")
            choose("volatility","25")
            if not check_cut("cpi" if i==1 else "pce",i):
                return f"Top 25% failed on comparison line {i+1}"
            page.locator("#basket-close").click()
        if not page.evaluate("""chartAnalysis.length===3 &&
                chartAnalysis.every(e=>e.volatility?.percent===25) &&
                chartAnalysis[2].volatility.manual.includes(153) &&
                $("basket-series-notes").querySelectorAll("ol").length===3"""):
            return "Editing a top 25% comparison lost exclusions or category notes"
        return
    if scenario=="volatility":
        for family in ("pce","cpi"):
            if family=="cpi":
                choose("index","cpi")
            previous=[]
            for percent in (5,10,25):
                choose("volatility",str(percent))
                result=page.evaluate("""([family,percent])=>{
                    const entry=chartAnalysis[0],note=$("basket-volatility-note");
                    const rows=[...note.querySelectorAll("tbody tr")],nodes=inflationChoices(data,family).nodes;
                    const ids=entry?.volatility?.ids || [];
                    const ranking=JSON.parse($("genie-volatility")?.textContent || "{}")[family]?.ranking;
                    const expected=ranking?.slice(0,Math.round(percent*ranking.length/100)).map(([id])=>id);
                    const bad=entry?.kind!==family+"Exclusion" || entry.volatility?.percent!==percent ||
                      !ids.length || (expected && ids.join()!==expected.join()) ||
                      new Set(ids).size!==ids.length || note.hidden || rows.length!==ids.length ||
                      rows.some((row,i)=>row.cells[1].textContent!==nodes.get(ids[i])?.label ||
                        i && +row.cells[2].textContent>+rows[i-1].cells[2].textContent) ||
                      !chart.data.datasets[0]?.data.some(Number.isFinite);
                    return bad ? [] : ids;
                }""",[family,percent])
                if not result or len(result)<=len(previous) or result[:len(previous)]!=previous:
                    return f"{family} top {percent}% volatility basket or ranked note is incorrect"
                previous=result
            choose("rate","monthly" if family=="pce" else "year")
            if page.evaluate("chartAnalysis[0]?.volatility?.ids")!=previous:
                return "A rate change re-ranked the volatility exclusions"
        page.locator("#basket-volatility-note summary").click()
        page.locator("#basket-all-ranks").check()
        if not page.evaluate("""()=>{const note=$("basket-volatility-note");
              return note.querySelectorAll("tbody tr").length>chartAnalysis[0].volatility.ids.length &&
                note.scrollWidth<=note.clientWidth+1 &&
                note.querySelector("td:nth-child(2)").offsetWidth>=note.clientWidth*0.45;}"""):
            return "Full volatility ranking is missing or overflows"
        page.locator("#basket-volatility-note summary").click()
        exclude("cpi_detail_saf1")
        if not page.evaluate("""()=>{const e=chartAnalysis[0],model=inflationChoices(data,"cpi");
             return e.basketCategories.includes("cpi_detail_saf1") && e.volatility?.percent===25 &&
                !e.basketCategories.some(id=>model.covers("cpi_detail_saf1",model.nodes.get(id)));}"""):
            return "CPI manual and automatic exclusions overlap"
        choose("volatility","0")
        if not page.evaluate("""$("basket-volatility-note").hidden && chartAnalysis[0]?.ids[0]==="cpi_detail_sa0l1" """):
            return "Disabling the volatility filter lost the manual exclusion"
        click_chart_history(page)
        page.wait_for_function("""$("basket-volatility").value==="25" && !$("basket-volatility-note").hidden""")
        page.locator("#basket-chips button").last.click()
        ready()
        if not page.evaluate("""$("basket-volatility").value==="0" && chartAnalysis[0]?.ids[0]===CpiBasket.totalId"""):
            return "Clear all retained a volatility exclusion"
        return
    exclude("12")
    original=page.locator("#basket-original")
    if scenario=="headline":
        for family in ("pce","cpi"):
            if family=="cpi":
                choose("index","cpi")
                exclude("cpi_detail_saf1")
            page.evaluate(SNAPSHOT,"show both")
            if not original.is_checked() or not page.evaluate("chart.data.datasets.length===2"):
                return family+" show both left the comparison checkbox out of sync"
            choose("rate","monthly" if family=="pce" else "six")
            if not page.evaluate("chartAnalysis.length===2 && chartAnalysis[1].exclusionRate===$('basket-rate').value"):
                return family+" lost the headline comparison on changing rate"
            page.locator("#chart-analysis-legend .remove-series").last.click()
            ready()
            if original.is_checked() or not page.evaluate("chart.data.datasets.length===1"):
                return family+" failed to remove the headline comparison"
    elif scenario=="manualHeadline":
        page.evaluate(SNAPSHOT,"add headline PCE")
        if original.is_enabled():
            set_basket_headline(page)
            ready()
        if not page.evaluate("selected.includes('headline') && chart.data.datasets.length===2"):
            return "A manually added PCE headline and the comparison control duplicated the same rate"
        page.locator("#legend .remove-series").first.click()
        ready()
        if not original.is_enabled() or original.is_checked():
            return "Removing the manual headline did not re-enable the comparison"
    elif scenario=="basketOverlay":
        page.evaluate(SNAPSHOT,"add CPI excluding food")
        choose("rate","three")
        exclude("2")
        if not page.evaluate("""selected[0]==='pce_detail_price_150' && chart.data.datasets.length===2 &&
                chartAnalysis[0]?.kind==='cpiExclusion' && chartAnalysis[0].ids[0]==='cpi_detail_sa0l1'"""):
            return "Editing a PCE basket discarded the independently added CPI exclusion"
        page.locator("#chart-analysis-legend .remove-series").first.click()
        choose("rate","year")
        if not page.evaluate("chart.data.datasets.length===1 && !chartAnalysis.length"):
            return "An explicitly removed CPI exclusion returned on the next edit"
    elif scenario=="styles":
        for category,selector,rate in ((None,"#chart-analysis-legend","monthly"),("2","#legend","six")):
            if category:
                exclude(category)
            recolor(selector)
            choose("rate",rate)
            if not page.evaluate("chart.data.datasets[0].borderColor==='#669c99'"):
                return selector+" lost the chosen basket color on a rate change"
    else:
        raise ValueError("Unknown custom inflation scenario "+scenario)


def check_basket_horizons(page):
    def ready():
        page.wait_for_function("document.querySelector('#inflation-builder').getAttribute('aria-busy')==='false'")
    ready()
    page.locator("#basket-choices summary").click()
    for category in ("12", "172"):
        page.locator(f'#basket-tree input[value="{category}"]').click()
        ready()
    page.locator("#basket-done").click()
    set_basket_headline(page)
    ready()
    reopen_basket_editor(page)
    for rate in ("monthly","three","six"):
        page.locator("#basket-rate").select_option(rate)
        ready()
        if rate=="monthly":
            page.evaluate(SNAPSHOT,"add Core PCE")
        if rate=="three":
            page.evaluate(SNAPSHOT,"add core CPI year over year")
        if not page.evaluate("""rate=>{
            const lines=chart.data.datasets;
            return lines.find(d=>d.seriesId==="core")?.economicRate===rate &&
                new Set(lines.map(d=>d.yAxisID)).size===1 &&
                (rate==="monthly" || lines.find(d=>d.seriesId==="core_cpi")?.economicRate==="year");
        }""", rate):
            return "Custom inflation overlay lost its horizon, explicit rate or shared axis at "+rate


def expect_hidden_command_box(page):
    expect(page.locator("#command-toggle")).to_have_count(0)
    expect(page.locator("#chart-command:visible, .chart-commands .command-field:visible, "
                        ".chart-commands form button[type=submit]:visible, "
                        ".chart-commands > .command-assist:visible, .chart-commands > .command-examples:visible")).to_have_count(0)


def wait_for_genie_section(page):
    page.locator('.chart-commands[aria-busy="true"]').wait_for(state="detached", timeout=PRESET_COMMAND_TIMEOUT_MS)


def open_genie_menu(page, menu):
    """Open a native picker, allowing one tap to restore a saved phone section."""
    wait_for_genie_section(page)
    if not menu.evaluate("el => el.open"):
        summary = menu.locator(":scope > summary")
        summary.click()
        wait_for_genie_section(page)
        if not menu.evaluate("el => el.open") and page.locator(".chart-commands[data-mobile-section]").count():
            summary.click()
    expect(menu).to_have_js_property("open", True)
    return menu


def return_to_series(page, button):
    panel = page.locator(".chart-commands")
    if panel.get_attribute("data-mobile-section") in ("charts", "calculators"):
        page.locator("#genie-ask").click()
        wait_for_genie_section(page)
        expect(panel).to_have_attribute("data-mobile-section", "ask")
    else:
        button.click()


def reveal_command_box(page):
    """Edit the plotted tool in context. The main Ask tab would restore the old series."""
    field = page.locator("#chart-command")
    if field.is_visible():
        return
    panel = page.locator(".chart-commands")
    if panel.get_attribute("data-mobile-section") == "charts":
        menu = open_chart_menu(page, ".control-menu:has(.chart-history)")
        expect_hidden_command_box(page)
        edit = menu.locator("#edit-in-genie")
        expect(edit).to_have_accessible_name("Edit in Ask Genie")
        edit.click()
        expect(menu.locator(".control-panel")).to_be_hidden()
        expect(field).to_be_focused()
    else:
        # Calculators have no chart Options or editable command context.
        page.locator("#genie-ask").click()
        wait_for_genie_section(page)
    expect(panel).to_have_attribute("data-mobile-section", "ask")
    expect(field).to_be_visible()
    expect(field).to_be_editable()
    expect(page.locator(".chart-commands form button[type=submit]")).to_be_visible()


def check_command_box(page, case):
    scenario = case["checkCommandBox"]
    panel = page.locator(".chart-commands")
    field = page.locator("#chart-command")
    run = panel.locator("form button[type=submit]")
    ask = page.locator("#genie-ask")
    charts = page.locator("#menu-interactive")
    calculators = page.locator("#menu-calculators")
    guide = page.locator("details.command-guide")
    title = page.locator("#mobile-chart-title")
    ask_title = page.locator("#genie-ask-title")
    history = ".control-menu:has(.chart-history)"
    tabs = {"ask": ask, "charts": charts.locator(":scope > summary"),
            "calculators": calculators.locator(":scope > summary")}

    def phone():
        return page.evaluate("matchMedia('(max-width:640px), (max-width:960px) and (max-height:500px) and (pointer:coarse)').matches")

    def layout(section, ask_heading="Time series", *, histogram=False):
        wait_for_genie_section(page)
        mobile = phone()
        expect(page.locator("#command-toggle")).to_have_count(0)
        expect(field).to_have_count(1)
        expect(run).to_have_count(1)
        expect(page.locator(".chart-history")).to_have_count(1)
        if mobile:
            expect(panel).to_have_attribute("data-mobile-section", section)
            expect(panel.locator(".command-heading [aria-current]")).to_have_count(1)
            expect(tabs[section]).to_have_attribute("aria-current", "page")
            expect(ask).to_have_accessible_name("Ask Genie")
            expect(page.locator("#return-to-series")).to_be_hidden()
            back = page.get_by_role("button", name=re.compile(r"^Back to (chart|time series)$", re.I))
            expect(back).to_have_count(1 if histogram else 0)
            if histogram:
                expect(back).to_have_id("briefing-exit")
                expect(back).to_have_accessible_name("Back to time series")
            if not panel.evaluate("""el => {
                const row = ["#genie-ask","#menu-interactive > summary","#menu-calculators > summary"]
                    .map(s => el.querySelector(s).getBoundingClientRect());
                return row.every((b,i) => b.width && b.height >= 40 && b.left >= 0 && b.right <= innerWidth &&
                    Math.abs(b.top-row[0].top) < 3 && (!i || row[i-1].right <= b.left+1));
            }"""):
                return "Ask Genie, Interactive charts and Calculators must fit in one row"
        else:
            expect(page.locator(".chart-commands[data-mobile-section], .command-heading [aria-current]")).to_have_count(0)
            expect(ask).to_be_hidden()
            expect(page.locator("#edit-in-genie")).to_be_hidden()
        if mobile and section != "ask":
            expect_hidden_command_box(page)
            expect(guide).to_be_hidden()
        else:
            expect(field).to_be_visible()
            expect(field).to_be_editable()
            expect(run).to_be_visible()
            expect(run).to_be_enabled()
            expect(guide.locator(":scope > summary")).to_be_visible()
        if mobile and section == "ask":
            expect(ask_title).to_be_visible()
            expect(ask_title).to_have_text(ask_heading)
        else:
            expect(ask_title).to_be_hidden()
        if mobile and section == "charts":
            expect(title).to_be_visible()
            expect(title.locator("button")).to_have_count(0)
        else:
            expect(title).to_be_hidden()
        if mobile and section == "calculators":
            expect(panel.locator(":scope > form")).to_be_hidden()
            expect(page.locator("#chart-history-options")).to_be_hidden()
            expect(page.locator("#chart-options")).to_be_hidden()
        # History moves between the toolbar and the standalone chart's Options.
        expect(page.locator(history + " > summary:visible")).to_have_count(int(mobile and section != "calculators"))
        expect(page.locator("#chart-undo:visible, #chart-redo:visible")).to_have_count(0 if mobile else 2)
        if not page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"):
            return "Horizontal overflow in " + section

    def check_active_tab(heading, menu):
        if case.get("plainHeading"):
            expect(heading).to_be_visible()
            expect(heading.locator("button, [role=button], [aria-haspopup], [aria-controls]")).to_have_count(0)
            if not heading.evaluate("""el => el.matches("h2,h3") && el.textContent.trim().length > 0 &&
                !el.matches("[role=button],[aria-haspopup],[aria-controls]") && !el.onclick &&
                getComputedStyle(el).cursor !== "pointer" &&
                ["none","normal"].includes(getComputedStyle(el,"::after").content)"""):
                raise AssertionError("Expected a plain heading without a dropdown or chevron")
            heading.click()
            expect(menu).to_have_js_property("open", False)
        # Test a single tap directly. The general menu helper allows a restore tap.
        menu.locator(":scope > summary").click()
        expect(menu).to_have_js_property("open", True)
        expect(menu.locator(".command-tools-panel")).to_be_visible()
        expect(panel.locator(".command-heading details[open]")).to_have_count(1)
        page.keyboard.press("Escape")
        expect(menu).to_have_js_property("open", False)

    def check_options(section):
        options = open_chart_menu(page, history)
        expect(options.locator(".chart-history button:visible")).to_have_text(["Undo", "Redo"])
        if section == "charts":
            expect_hidden_command_box(page)
            expect(options.locator("#edit-in-genie")).to_be_visible()
        else:
            expect(page.locator("#edit-in-genie")).to_be_hidden()
        page.keyboard.press("Escape")
        expect(options.locator("summary")).to_be_focused()

    def check_help():
        summary = guide.locator(":scope > summary")
        expect(summary).to_have_accessible_name(re.compile(r"\bHelp\b"))
        if phone() and not summary.evaluate("""el => {
            const help=el.getBoundingClientRect(), title=$("genie-ask-title").getBoundingClientRect();
            return help.left >= title.right-1 && help.right <= innerWidth &&
                Math.abs(help.top+help.height/2-title.top-title.height/2) < 4;
        }"""):
            return "Help must fit beside the Ask Genie heading"
        summary.press("Enter")
        expect(guide.locator(".command-guide-panel")).to_be_visible()
        expect(guide.locator("[role=tabpanel]:visible")).to_have_count(1)
        page.keyboard.press("Escape")
        expect(guide).to_have_js_property("open", False)
        expect(summary).to_be_focused()

    section = case.get("mobileSection", "calculators" if scenario == "calculator" else "charts")
    mobile = phone()
    if issue := layout(section):
        return issue
    if scenario == "tabs":
        spec = case["tabSettings"]
        original = series_signature(page)
        if original[0] != ["unrate"] or original[3:] != [spec["title"], spec["color"]]:
            return "Unexpected starting time series " + str(original)
        field.fill("unfinished request")
        if issue := check_help():
            return issue
        if not mobile:
            return

        # On a first visit the very first tap must open the native picker.
        tabs["charts"].click()
        expect(charts).to_have_js_property("open", True)
        expand_chart_topic(page, page.locator('[data-preset="custom-inflation"]'))
        charts.locator('[data-preset="custom-inflation"]').click()
        basket = page.locator("#inflation-builder")
        expect(basket).to_be_visible()
        expect(basket).to_have_attribute("aria-busy", "false")
        page.locator("#basket-rate").select_option(spec["chartRate"])
        expect(basket).to_have_attribute("aria-busy", "false")
        tabs["calculators"].click()
        expect(calculators).to_have_js_property("open", True)
        calculators.get_by_role("button", name="Quarterly inflation calculator", exact=True).click()
        measure = page.locator("#qi-measure")
        measure.select_option(spec["calculatorMeasure"])
        expect(field).to_have_value("unfinished request")

        # Restore the chart underneath a calculator, then both saved views from Ask.
        for target in ("charts", "calculators", "ask", "charts", "ask", "calculators", "ask"):
            tabs[target].click()
            wait_for_genie_section(page)
            expect(panel.locator(".command-heading details[open]")).to_have_count(0)
            if issue := layout(target):
                return issue
            expect(field).to_have_value("unfinished request")
            if target == "calculators":
                expect(measure).to_be_visible()
                expect(measure).to_have_value(spec["calculatorMeasure"])
                expect(basket).to_be_hidden()
            elif target == "charts":
                expect(measure).to_be_hidden()
                expect(basket).to_be_visible()
                expect(page.locator("#basket-rate")).to_have_value(spec["chartRate"])
                expect(title).to_have_text("Custom inflation")
            else:
                expect(basket).to_be_hidden()
                expect(measure).to_be_hidden()
                if series_signature(page) != original:
                    return "Ask Genie lost the time series, dates, title or line color"
        return

    if mobile and section == "charts":
        expect(title).to_have_text(case["compactTitle"])
        check_active_tab(title, charts)
        check_options(section)
    if scenario == "calculator":
        heading = page.locator(case["calculatorHeading"])
        expect(heading).to_be_visible()
        if mobile:
            kind=case.get("phoneCalculator")
            if kind=="qi":
                expect(page.locator("#qi-references")).to_be_hidden()
                expect(page.locator("#qi-show-references")).to_be_visible()
                expect(page.locator("#qi-rows input").first).to_be_visible()
            elif kind=="cp":
                expect(page.locator("#cp-intro-text")).to_be_hidden()
                expect(page.locator("#cp-key")).to_be_visible()
            elif kind=="ok":
                box=page.locator("#okun-calibrator")
                expect(box.locator("#restore")).to_be_visible()
                expect(box.locator("#history")).to_be_hidden()
                if box.locator("#restore").bounding_box()["y"] < box.locator("#modes").bounding_box()["y"]:
                    return "Reset to SEP must stay beside the annual forecast"
                if case.get("checkQuarterlyResize"):
                    page.evaluate("""()=>{
                        window.okResizeErrors=[];
                        window.okResizeListener=e=>{
                            if (e.message.includes('ResizeObserver')) window.okResizeErrors.push(e.message);
                        };
                        window.addEventListener("error",window.okResizeListener);
                    }""")
                box.locator("#quarterly").click()
                expect(box.locator("#ok-fit")).to_be_visible()
                if not box.evaluate("""el=>{
                    const rect=q=>el.querySelector(q).getBoundingClientRect();
                    return rect('#ok-fit').top>=rect('#ok-table-scroll').bottom &&
                        rect('#ok-fit').bottom<=rect('.ok-setup').top;
                }"""):
                    return "Quarterly fit must follow the inputs without covering settings"
                if case.get("checkQuarterlyResize"):
                    portrait=page.viewport_size
                    try:
                        for w,h in [(320,680),(844,390)]:
                            page.set_viewport_size({"width":w,"height":h})
                            page.wait_for_function("""()=>{
                                const plot=$("ok-charts"), svg=plot.querySelector("svg");
                                return svg && svg.clientWidth>0 && Math.abs(svg.viewBox.baseVal.width-plot.clientWidth)<2;
                            }""",timeout=5000)
                    finally:
                        page.set_viewport_size(portrait)
                        page.evaluate("removeEventListener('error',window.okResizeListener)")
                    if page.evaluate("window.okResizeErrors.length"):
                        return "Quarterly Okun charts caused a resize loop"
                box.locator("#yearly").click()
            elif kind=="taylor":
                expect(page.locator("#tr-compare")).to_have_value("rules")
                expect(page.locator("#tr-frequency")).to_have_value("meeting")
                if not page.evaluate("""()=>{
                    const rect=q=>document.querySelector(q).getBoundingClientRect();
                    return rect('#tr-plot').bottom<=rect('.tr-buttons').top && rect('#tr-plot').top<innerHeight;
                }"""):
                    return "Taylor chart should be visible before detailed assumptions"
            if kind in ("cp","qi","taylor"):
                selectors={"cp":"#cp-measure,#cp-horizon","qi":"#qi-measure,#qi-method","taylor":"#tr-compare,#tr-frequency"}
                if not page.locator(selectors[kind]).evaluate_all("""els=>{
                    const [a,b]=els.map(el=>el.getBoundingClientRect());
                    return Math.abs(a.top-b.top)<2 && a.right<=b.left && b.right<=innerWidth &&
                        a.height>=44 && b.height>=44;
                }"""):
                    return "Calculator controls should share one row with full touch targets"
            check_active_tab(heading, calculators)
            portrait = page.viewport_size
            try:
                page.set_viewport_size({"width":844,"height":390})
                if issue := layout(section):
                    return issue
                expect(heading).to_be_visible()
                expect(heading.locator("button")).to_have_count(0)
            finally:
                page.set_viewport_size(portrait)
            if issue := layout(section):
                return issue
            expect(heading).to_be_visible()
        expect(heading.locator("button")).to_have_count(0)

    # Edit in Ask Genie keeps the tool as the target of suggestions and follow-ups.
    contextual = scenario in ("contributions", "entry")
    if contextual:
        before = series_signature(page)
        reveal_command_box(page)
        if issue := layout("ask", case["compactTitle"]):
            return issue
        if series_signature(page) != before:
            return "Edit in Ask Genie replaced the interactive chart"
        if scenario == "contributions":
            field.fill("LFP of Women · High")
            page.get_by_role("button", name="LFP of Women · High school, no college", exact=True).wait_for(timeout=7000)
        else:
            expect(page.locator("#treasury-curve")).to_be_visible()
            field.fill("unfinished request")
    else:
        expect(field).to_have_value("unfinished request")
    draft = field.input_value()
    back = page.locator(case["commandReturn"])
    if mobile and contextual:
        # The contextual editor already highlights Ask. Tap it to leave the tool.
        ask.click()
        wait_for_genie_section(page)
    else:
        return_to_series(page, back)
    expect(back).to_be_hidden()
    expect(page.locator("#chart")).to_be_visible()
    if issue := layout("ask"):
        return issue
    expect(field).to_have_value(draft)
    if mobile:
        check_options("ask")

    if scenario == "menus":
        option_errors = []
        keys = charts.locator("[data-preset]").evaluate_all("buttons => buttons.map(b=>b.dataset.preset)")
        keys.insert(keys.index("expectations")+1, "forecast")
        for key in keys + case.get("revisitOptions", []):
            open_genie_menu(page, charts)
            entry = "expectations" if key=="forecast" else key
            button = page.locator(f'[data-preset="{entry}"]')
            expand_chart_topic(page, button)
            button.click()
            page.wait_for_function("!$('chart-command').readOnly", timeout=PRESET_COMMAND_TIMEOUT_MS)
            if key=="forecast":
                open_forecast_tab(page)
            # The forecast histogram still uses Ask Genie. The three real
            # activity presets have their own controls and return action.
            ask_options = case["askOptions"].get(key)
            if issue := layout("ask" if ask_options else "charts", histogram=key=="histogram"):
                return f"{key}: {issue}"
            expect(field).to_have_value(draft)
            if key=="job-flows":
                # Net flows has its own live summary. Test time-series controls on the chart tab.
                expect(page.locator("#fd-metrics")).to_be_visible()
                expect(page.locator("#flow-history")).to_be_hidden()
                if case.get("allChartOptions"):
                    menu=open_chart_menu(page,"#chart-history-options" if mobile else "#preset-options")
                    expect(menu.locator("#fd-labels")).to_be_visible()
                    expect(menu.locator("#preset-values")).to_be_visible()
                    expect(menu.locator("#rate-recessions")).to_be_hidden()
                    page.keyboard.press("Escape")
                page.locator("#fd-history").click()
                expect(page.locator("#flow-history")).to_be_visible()
            expect(page.locator(".command-result"),f"Missing confirmation for {key}").to_be_visible()
            if not mobile and case.get("allChartOptions"):
                expect(page.locator("#chart-options:visible,#chart-history-options:visible,#preset-options:visible")).to_have_count(1)
                menu=open_chart_menu(page,"#preset-options" if key=="path" else "#chart-options")
                expect(menu.locator("summary")).to_have_accessible_name("Options")
                expect(menu.locator("#preset-values" if key=="path" else "#latest-values")).to_be_visible()
                labels={"path":"#curve-labels","oil":"#oil-labels"}.get(key,"#series-label-toggle")
                expect(menu.locator(labels)).to_be_visible()
                expect(menu.locator(labels)).to_be_enabled()
                page.keyboard.press("Escape")
            if mobile and case.get("sharedOptionOrder"):
                expect(page.locator("#chart-options:visible,#chart-history-options:visible")).to_have_count(1)
                menu = open_chart_menu(page, history)
                expect(menu.locator("summary")).to_have_accessible_name("Options")
                if ask_options:
                    expected_menu = "chart-options"
                    expect(menu).to_have_id(expected_menu)
                    expect(menu.locator("#edit-in-genie")).to_be_hidden()
                rows=menu.evaluate("""(menu,inChart)=>{
                    const box=el=>el.getBoundingClientRect(), title=box($("mobile-chart-title"));
                    const trigger=box(menu.querySelector("summary")), panel=box(menu.querySelector(".control-panel"));
                    if (inChart && (Math.abs(title.top+title.height/2-trigger.top-trigger.height/2)>3 ||
                        trigger.left<title.right-1)) return [];
                    if (trigger.height<44 || trigger.left<0 || trigger.right>innerWidth || panel.right>innerWidth || panel.left<0 ||
                        Math.abs(panel.right-trigger.right)>2 || panel.top<trigger.bottom) return [];
                    const items=[...menu.querySelectorAll("input,button,#fomc-style")].filter(el=>el.checkVisibility());
                    const visual=items.slice().sort((a,b)=>box(a).top-box(b).top || box(a).left-box(b).left);
                    if (items.some((el,i)=>el!==visual[i])) return "Tab order differs from the visible order";
                    return items.map(el=>el.id);
                }""",ask_options is None)
                shared=case["sharedOptionOrder"]
                settings=[]
                if key in ("inflation","inflation-bands"):
                    settings.append("stack-show")
                if ask_options:
                    settings,shared=ask_options,[]
                elif key=="forecast":
                    settings=case["forecastOptions"]
                elif key in ("path","oil"):
                    settings.extend(["preset-values","curve-labels"] if key=="path" else ["latest-values","oil-labels"])
                elif key=="fomc-tone":
                    settings.extend(case["toneOptionOrder"])
                elif key=="imports":
                    settings.extend(case["aiOptions"])
                elif key in case["snapshots"]:
                    settings.extend(case["snapshotOptions"])
                else:
                    settings.append("recessions")
                    if key in ("inflation","custom-inflation","inflation-bands","inflation-timing","cyclical-pce","job-flows","labor-outcomes","gdp","budget"):
                        settings.append("latest-values")
                    if key in ("inflation","custom-inflation"):
                        settings.append("inflation-target")
                    settings.append("series-label-toggle")
                if key in ("inflation","inflation-bands","inflation-timing"):
                    settings.append("edit-series")
                if rows!=settings+shared:
                    option_errors.append(f"Options placement or row order on {key}: expected {settings+shared}, got {rows}")
                page.keyboard.press("Escape")
                expect(menu.locator("summary")).to_be_focused()
        return "\n".join(option_errors) or None
    if scenario == "entry":
        click_chart_history(page)
        page.wait_for_function("treasuryCurveQuery?.mode==='impliedPath' && !historyBusy")
        if issue := layout("charts"):
            return issue
        reveal_command_box(page)
        expect(field).to_have_value(draft)
        field.fill("add CPI")
        run.click()
        page.wait_for_function("""!$('chart-command').readOnly &&
            document.querySelector('.command-result').textContent.includes("Close the curve first")""")
        if not (field.is_visible() and field.input_value() == "add CPI" and page.locator(".command-result").is_visible()):
            return "A rejected edit must leave the command and reply visible"
    field.fill("show unemployment rate")
    field.press("Enter")
    page.wait_for_function("!$('chart-command').readOnly && selected.join()==='unrate' && !treasuryCurveQuery")
    if issue := layout("ask"):
        return issue
    if scenario == "entry":
        click_chart_history(page)
        page.wait_for_function("treasuryCurveQuery?.mode==='impliedPath' && !historyBusy")
        if issue := layout("charts"):
            return issue
        click_chart_history(page, "Redo")
        page.wait_for_function("!treasuryCurveQuery && !historyBusy")
        return layout("ask")


def check_chart_transition(page, scenario, unsupported):
    def preset(key):
        open_genie_menu(page, page.locator("#menu-interactive"))
        button=page.locator(f'[data-preset="{key}"]')
        expand_chart_topic(page,button)
        button.click()
        page.wait_for_function("!$('chart-command').readOnly")
    if scenario=="contributions":
        preset("inflation")
        if page.locator("#inflation-builder").is_visible() or not page.locator("#contribution-rate").is_visible():
            return "Custom controls overlap the contributions controls"
        page.evaluate(SNAPSHOT,"undo")
        if not page.locator("#inflation-builder").is_visible() or page.locator("#contribution-rate").is_visible():
            return "Undo did not restore just the custom controls"
        return
    if scenario.endswith("Back"):
        tool,selector={"waterfallBack":("waterfall","#inflation-builder"),
                       "oilBack":("oil","#job-flows"),
                       "demographicBack":("waterfall","#labor-outcomes")}[scenario]
        if tool=="oil":
            page.locator('#flow-grid [data-flow="EU"]').click()
            page.wait_for_function("!$('flow-grid').disabled && selected.length===2")
        snapshot="""()=>[selected,chart.data.datasets.map(d=>[d.label,d.data]),$('start').value,$('end').value]"""
        initial=page.evaluate(snapshot)
        preset(tool)
        if page.locator(selector).is_visible() or not page.locator("#briefing-exit").is_visible():
            return "Previous chart controls still visible"
        if scenario=="demographicBack":
            page.reload(wait_until="domcontentloaded")
            page.wait_for_selector("body:not([data-chart-loading])",timeout=20000)
        page.locator("#briefing-exit").click()
        if not page.locator(selector).is_visible() or page.evaluate(snapshot)!=initial:
            return "Back to time series lost the chart or its controls"
        return
    current="""()=>[treasuryCurveQuery?.mode,briefingView?.command.kind,selected,
        (treasuryCurveChart||chart).data.datasets.map(d=>[d.label,d.data]),$('start').value,$('end').value]"""
    expected=page.evaluate(current)
    if page.evaluate("chartEvents.length")!=1:
        return "The starting time series should contain the test marker"
    for request in unsupported:
        reply=page.evaluate(SNAPSHOT,request)
        if not reply["error"] or page.evaluate(current)!=expected or page.evaluate("chartEvents.length")!=1:
            return f"Unsupported edit changed the chart or its events: {request}"
    page.evaluate(SNAPSHOT,"remove event")
    if page.evaluate(current)!=expected or page.evaluate("chartEvents.length"):
        return "Clearing events dismissed the current interactive chart or left a marker"
    result=page.evaluate(SNAPSHOT,"show unemployment rate")
    if result.get("selected")!=["unrate"] or page.evaluate("Boolean(briefingView||treasuryCurveQuery)"):
        return "A new time series must still replace the interactive chart"


def check_tab_restore(page, kind):
    if kind=="publishedPce":
        return check_published_pce_basket_rate(page,"three",reopen=True)
    def ready():
        page.wait_for_function("document.querySelector('#inflation-builder').getAttribute('aria-busy')==='false'")
    if kind in ("pce","cpi"):
        ready()
        if kind=="cpi":
            page.locator("#basket-index").select_option(kind)
            ready()
        page.locator("#basket-choices summary").click()
        for key in (("12","172") if kind=="pce" else ("cpi_detail_seta02","cpi_detail_sam")):
            page.locator(f'#basket-tree input[value="{key}"]').first.click()
            ready()
        page.locator("#basket-done").click()
        set_basket_headline(page)
        ready()
        reopen_basket_editor(page)
        page.locator("#basket-rate").select_option("monthly")
        ready()
        if kind=="pce":
            page.evaluate(SNAPSHOT,"add Core PCE")
        if not page.evaluate("""family=>chartAnalysis[0]?.kind===family+"Exclusion" &&
                chartAnalysis[0].basketCategories.length===2 && chartAnalysis[1]?.kind==="inflationOriginal" """,kind):
            return "Expected both exclusions and the headline comparison before reload"
    elif kind=="okun":
        if page.locator("#annual").is_visible():
            page.locator("#quarterly").click()
        page.locator("#advanced summary").click()
        page.locator("#ok-long-u").fill("6")
        page.locator("#ok-long-u").press("Tab")
    elif kind=="stocks":
        page.evaluate(SNAPSHOT,"make the first line dashed")
    elif kind=="contributionColors":
        colors="()=>Object.fromEntries(chart.data.datasets.map(d=>[d.seriesId,d.borderColor]))"
        defaults=page.evaluate(colors)
        page.locator('[data-years="5"]').first.click()
        set_stack_average(page)
        page.evaluate("""()=>{
            for (const d of chart.data.datasets)
                chartStyles[d.seriesId]={...chartStyles[d.seriesId],color:"#ad048e",barWidth:.6};
            draw();
        }""")
        if set(page.evaluate(colors).values())!={"#ad048e"}:
            return "Could not set the contribution colors before reopening"
    capture="""()=>[selected,$("start").value,$("end").value,chart.data.labels,
        chart.data.datasets.map(d=>[d.label,d.data,d.borderDash,d.yAxisID])]"""
    before=page.evaluate(capture)
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector("body:not([data-chart-loading])",timeout=20000)
    if page.evaluate(capture)!=before:
        return "Reload changed chart dates, series, styling or plotted values"
    if kind=="contributionColors":
        if set(page.evaluate(colors).values())!={"#ad048e"}:
            return "Ordinary reload lost custom contribution colors"
        # A new navigation with the restored tab's sessionStorage must start
        # with the default palette, even when the old chart is still selected.
        page.goto(page.url,wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])",timeout=20_000)
        if page.evaluate(colors)!=defaults:
            return "Reopened chart retained custom colors or lost its preset palette"
        if page.evaluate(capture)!=before or not page.evaluate("""()=>chart.data.stackAverage &&
                stackedChartDatasets().every(d=>d.barPercentage===.6)"""):
            return "Resetting colors changed the stack, date range, average or bar widths"
    if kind in ("pce","cpi"):
        if (not page.locator("#inflation-builder").is_visible() or
                page.locator("#basket-index").input_value()!=kind or
                page.locator("#basket-rate").input_value()!="monthly" or
                not page.locator("#basket-original").is_checked()):
            return "Reload lost the custom inflation controls"
        page.locator("#basket-rate").select_option("three")
        ready()
        if not page.evaluate("""family=>chartAnalysis.length===2 &&
                chartAnalysis.every(a=>a.exclusionRate==="three") &&
                (family!=="pce" || (selected.includes("core") && chartRates.core==="three"))""",kind):
            return "Restored rate control did not update the custom comparison"
    if kind=="okun" and (not page.locator("#okun-calibrator").is_visible() or
                        float(page.locator("#ok-long-u").input_value())!=6):
        return "Reload lost the open Okun calculator or edited assumption"


def check_labor_sweep(page, scenario):
    if scenario == "stateFocus":
        page.locator("#labor-compare").select_option("state")
        page.wait_for_function("!$('labor-measure').disabled")
        picker = page.locator("#labor-states")
        picker.locator("summary").click()
        search = picker.locator('input[type="search"]')
        search.fill("New York")
        search.press("Tab")
        page.keyboard.press("Space")
        page.wait_for_function("!$('labor-measure').disabled && $('labor-states').codes.includes('ny')")
        focused = picker.locator('input[value="ny"]:focus').count()
        page.keyboard.press("Escape")
        if not focused or picker.locator("details[open]").count() or not picker.locator("summary:focus").count():
            return "State selection lost keyboard focus and Escape could not close the list"
        return
    flow = page.locator('#flow-grid [data-flow="NU"]')
    flow.press("Space")
    page.wait_for_function("!$('flow-grid').disabled && selected.includes('lns17600000_rate')")
    for side,month in [("start","2025-10"),("end","2025-11")]:
        page.locator(f"#slider-{side}-button").click()
        page.locator("#range-year").select_option("2025")
        page.locator(f'#range-months [data-month="{month}"]').click()
        if page.locator("#date-range-picker").is_visible():
            return "Month selection should apply immediately and close the picker"
    choose_measure(page,"flow-measure","count")
    page.wait_for_function("!$('flow-grid').disabled")
    state = page.evaluate("""() => [selected, chart.data.datasets.every(d => d.data.some(Number.isFinite)),
        document.querySelector('.command-result').textContent, $('flow-status').textContent]""")
    if state[0] != ["lns17100000","lns17600000"] or not state[1] or "No data for the requested dates" not in state[2] or state[3]:
        return f"Missing October–November 2025 flow data left an unexplained empty chart: {state}"
    click_chart_history(page)
    page.wait_for_function("$('flow-measure').querySelector(':checked').value === 'rate'")
    if page.evaluate("[$('start').value,$('end').value,selected]") != ["2025-10","2025-11",["lns17100000_rate","lns17600000_rate"]]:
        return "Undo skipped the unit change"


def check_demographic_interaction(page, scenario):
    def choose(control, value):
        page.locator("#labor-"+control).select_option(value)
        page.wait_for_function("!$('labor-measure').disabled")

    picker=page.locator("#labor-states")
    if scenario=="stateTab":
        choose("compare","state")
        picker.locator("summary").click()
        picker.locator("button").press("Tab")
        if picker.locator("details[open]").count():
            return "The state picker still covers controls after Tab leaves Done"
        return
    if scenario=="historicalComparison":
        page.evaluate("""() => {
            for (const [id,value] of [['start','1994-01'],['end','1998-01']]) {
                $(id).value=value;
                $(id).dispatchEvent(new Event('change',{bubbles:true}));
            }
        }""")
        choose("compare","race")
        message=page.locator(".command-result").inner_text()
        plotted=page.evaluate("""() => [$('start').value,$('end').value,
            chart.data.datasets.map(d=>d.data.some(Number.isFinite))]""")
        if plotted!=["1994-01","1998-01",[True,True,False,True]] or "Asian has data only" not in message:
            return f"Missing coverage in the historical comparison was not explained: {plotted}, {message}"
        return
    state=scenario=="stateRemoval"
    choose("compare","state" if state else "race")
    choose("measure","unemployment")
    page.locator("#legend .remove-series").first.click()
    page.wait_for_function("n=>selected.length===n",arg=1 if state else 3)
    removed="California" if state else "White"
    message=page.locator(".command-result").inner_text()
    if not page.locator("#labor-outcomes").is_visible() or removed in message or ("Texas" if state else "Black") not in message:
        return f"Legend removal lost the labor controls or left an incorrect summary: {message}"
    if state and (picker.locator("summary").inner_text()!="TX" or picker.locator('input[value="ca"]').is_checked()):
        return "Removing California left the state picker out of sync"
    choose("measure","employment")
    expected=["lasst480000000000007"] if state else ["lns12300006","lns12332183","lns12300009"]
    if page.evaluate("selected")!=expected:
        return "Changing measures restored a removed comparison"


def check_interactive_restore(page, case):
    restore=case.get("checkInteractiveRestore")
    if case.get("checkNewPathDate") or restore=="undoFlow":
        if restore=="undoFlow":
            page.evaluate(SNAPSHOT,"show the Treasury-implied rate path")
        date=case.get("checkNewPathDate","2020-03-13")
        open_path_dates(page)
        if case.get("checkNewPathDate"):
            page.locator("#path-add-date").click()
        field=page.locator("#path-dates input").last if case.get("checkNewPathDate") else page.locator("#path-dates input").first
        field.fill(date)
        field.press("Tab")
        page.wait_for_function("""date=>treasuryCurveChart.data.datasets.some((d,i)=>
            d.label===date && treasuryCurveChart.isDatasetVisible(i) && d.data.length>0)""",arg=date)
        if restore=="undoFlow":
            page.evaluate(SNAPSHOT,"undo")
            page.locator("#treasury-curve-close").click()
            if not page.locator("#flow-grid").is_visible():
                return "Undo lost the underlying job flow controls"
            page.locator('#flow-grid [data-flow="EU"]').click()
            page.wait_for_function("!$('flow-grid').disabled && selected.length===2")
    if restore=="oilMonths":
        page.locator('#flow-grid [data-flow="EU"]').click()
        page.wait_for_function("!$('flow-grid').disabled && selected.length===2")
        choose_measure(page,"flow-measure","count")
        page.wait_for_function("!$('flow-grid').disabled")
        page.locator("#menu-interactive summary").click()
        expand_chart_topic(page, page.locator('[data-preset="oil"]'))
        page.locator('[data-preset="oil"]').click()
        keep_latest_oil_month(page, "Brent")
        page.locator("#oil-months").get_by_role("button",name="+ Add month").click()
        page.wait_for_function("chart.data.datasets.length===2")
        capture="""()=>[...document.querySelectorAll("#oil-months select")].filter(e=>e.offsetWidth).map(e=>e.value)"""
    elif restore=="states":
        for key,value in (("compare","state"),("measure","unemployment")):
            page.locator("#labor-"+key).select_option(value)
            page.wait_for_function("!$('labor-measure').disabled")
        picker=page.locator("#labor-states")
        picker.locator("summary").click()
        picker.locator("input[type=search]").fill("New York")
        picker.locator('input[value="ny"]').click()
        page.wait_for_function("!$('labor-measure').disabled && selected.length===3")
        capture="""()=>[$("labor-compare").value,$("labor-measure").value,
            $("labor-states").offsetWidth>0,document.querySelector('#labor-states input[value="ny"]').checked]"""
    else:
        return
    controls=page.evaluate(capture)
    if (restore=="oilMonths" and len(set(controls))!=2 or
            restore=="states" and controls!=["state","unemployment",True,True]):
        return f"Incorrect comparison before reload: {controls}"
    plot="()=>chart.data.datasets.map(d=>[d.label,d.data])"
    before=page.evaluate(plot)
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector("body:not([data-chart-loading])", timeout=20_000)
    if page.evaluate(capture)!=controls or page.evaluate(plot)!=before:
        return "Reload changed the comparison, its controls or its data"


def choose_chart_window(page, spec):
    if years := spec.get("years"):
        page.locator(f'[data-years="{years}"]').click()
    else:
        for side, key in (("start", "from"), ("end", "to")):
            date = spec[key]
            page.locator(f"#slider-{side}-button").click()
            page.locator("#range-year").select_option(date[:4])
            page.locator(f'#range-months [value="{date}"]').click()
            page.wait_for_function("([side,date])=>$(side).value===date", arg=[side,date])


def check_command_window(page, case):
    spec = case["checkCommandWindow"]
    for action in ("add", *spec["history"], "remove"):
        if action in ("Undo", "Redo"):
            click_chart_history(page, action)
            page.wait_for_function("!historyBusy && !pendingChartLoad()")
        elif action == "remove":
            reply = page.evaluate(SNAPSHOT, spec["remove"])
            if reply["error"] or reply["clarifies"]:
                return "Could not remove the added series"
        added = action in ("add", "Redo")
        series = case["result"]["series"] if added else ["headline", "core"]
        start = case["result"]["start"] if added else spec["before"]
        end = spec.get("to") or page.evaluate("latest()")
        actual = page.evaluate("""() => [selected, $("start").value, chart.data.labels[0],
            $("end").value, chart.data.labels.at(-1), chartRangeSnapshot().years,
            chart.data.datasets.at(-1).data.findIndex(Number.isFinite)]""")
        if actual != [series, start, start, end, end, spec.get("years"), 0]:
            return f"Incorrect chart window after {action}: {actual}"


def check_picker_window(page, spec):
    choose_chart_window(page, spec)
    years = spec.get("years")
    if spec.get("empty"):
        if not page.evaluate("""() => chart.data.datasets.length===2 &&
            chart.data.datasets.every(d=>!d.data.some(Number.isFinite)) &&
            !$("date-slider").hidden && !$("empty-chart").hidden &&
            /no data/i.test($("empty-chart").textContent) &&
            /no data/i.test($("chart").ariaLabel) && !/csv/i.test($("chart").ariaLabel) &&
            ["csv","png","share"].every(id=>$(id).disabled)"""):
            return "Empty dates must explain the gap, keep dates editable and disable exports"
        page.locator(f'[data-years="{spec["recover"]}"]').click()
        if not page.evaluate("""() => $("empty-chart").hidden && /csv/i.test($("chart").ariaLabel) &&
            chart.data.datasets.every(d=>d.data.some(Number.isFinite)) &&
            ["csv","png","share"].every(id=>!$(id).disabled)"""):
            return "A populated range must restore the chart and exports"
        return

    for add, key in ((True, "first"), (False, "afterRemoval")):
        page.locator("#series-picker > summary").click()
        if add:
            page.locator("#series-search").fill("unemployment rate")
            page.locator(f'#series-menu label:has(input[value="{spec["add"]}"])').click()
        else:
            page.locator("#picker-selected-list button").last.click()
        page.wait_for_function("([id,add])=>!pendingSelection && selected.includes(id)===add", arg=[spec["add"],add])
        page.locator("#series-done").click()
        actual = page.evaluate("""() => [$("start").value,chart.data.labels[0],$("end").value,
            chart.data.labels.at(-1),document.querySelector('[data-years][aria-pressed="true"]')?.dataset.years,
            chart.data.datasets.some(d=>Number.isFinite(d.data[0]))]""")
        end = spec.get("to") or page.evaluate("latest()")
        if actual != [spec[key],spec[key],end,end,years,True]:
            return f"Incorrect picker window at {key}: {actual}"


def check_chart_interaction_review(page, scenario):
    original = page.viewport_size
    try:
        if scenario == "pickerTab":
            page.set_viewport_size({"width": 360, "height": 640})
            page.locator("#series-picker > summary").click()
            page.locator("#series-done").press("Tab")
            if not page.evaluate("""() => {
                const e = document.activeElement, r = e.getBoundingClientRect();
                return !document.querySelector('#series-picker').open && e !== document.body &&
                    e.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
            }"""):
                return "Tab past Done must leave the picker and expose the next focused control"
        elif scenario == "customColorFocus":
            page.locator("#legend .series-options").first.click()
            color = page.locator("#series-editor .series-color")
            color.focus()
            color.click()
            page.locator('dialog[open] [data-color="#669c99"]').click()
            page.keyboard.press("Escape")
            page.wait_for_function("document.activeElement === document.querySelector('#series-editor .series-color')", timeout=3000)
            page.keyboard.press("Escape")
            if page.locator("#series-editor").is_visible() or not page.locator("#legend .series-options").first.evaluate("e=>e===document.activeElement"):
                return "Escape from Custom color must return through the editor to the same series"
        elif scenario == "landscapeCalculators":
            page.set_viewport_size({"width":844,"height":390})
            open_genie_menu(page,page.locator("#menu-calculators"))
            rect=page.locator("#menu-calculators .command-tools-panel").bounding_box()
            if not rect or rect["x"]<0 or rect["x"]+rect["width"]>845:
                return "Keep landscape calculator choices within the screen"
            page.keyboard.press("Escape")
        elif scenario == "landscapeTopics":
            page.set_viewport_size({"width": 568, "height": 320})
            page.locator("#menu-interactive summary").click()
            page.locator('[aria-controls="topic-inflation"]').click()
            page.wait_for_function("""() => {
                const topic = document.querySelector('#topic-inflation');
                const box = topic.getBoundingClientRect(), first = topic.querySelector('button').getBoundingClientRect();
                const panel = topic.closest('.command-tools-panel').getBoundingClientRect();
                return first.height && first.top >= box.top-1 && first.bottom <= box.bottom+1 &&
                    panel.top >= 0 && panel.bottom <= innerHeight+1;
            }""", timeout=3000)
            page.keyboard.press("Escape")
        elif scenario in ("styleRotation", "labelResize"):
            if scenario == "styleRotation":
                page.set_viewport_size({"width": 360, "height": 780})
                page.locator("#legend .series-style-trigger").first.click()
                page.locator("#series-editor .series-color").click()
            else:
                if not page.evaluate("desktopChartStyling()"):
                    return
                page.set_viewport_size({"width": 1366, "height": 850})
                page.locator("#chart").scroll_into_view_if_needed()
                page.wait_for_function("chart.width > 600 && seriesLabelInteractions.get(chart)?.boxes.length")
                point = page.evaluate("""() => {
                    const b=seriesLabelInteractions.get(chart).boxes.at(-1), r=chart.canvas.getBoundingClientRect();
                    return [r.left+(b.x+b.right)/2, r.top+(b.y+b.bottom)/2];
                }""")
                page.mouse.click(*point)
                page.get_by_role("dialog", name="Edit series label").wait_for(timeout=3000)
            page.locator("dialog.chart-style-menu[open]").wait_for(timeout=3000)
            page.set_viewport_size({"width": 568, "height": 320})
            page.wait_for_function("""() => {
                const r = document.querySelector('dialog.chart-style-menu[open]')?.getBoundingClientRect();
                return r && r.left>=0 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight;
            }""", timeout=3000)
            page.keyboard.press("Escape")
        else:
            raise ValueError(f"Unknown chart interaction: {scenario}")
    finally:
        page.set_viewport_size(original)


def check_narrow_picker(page):
    original=page.viewport_size
    try:
        page.set_viewport_size({"width":360,"height":780})
        ids=["lns14027659","lns14027660","lns14027689","lns14027662","cps_unemployment_men_associate"]
        page.evaluate("ids=>changeSelection(ids)",ids)
        page.locator("#series-picker > summary").click()
        if not page.locator(".picker-selected-name").evaluate_all("""items=>
            new Set(items.map(e=>e.textContent)).size===5 && items.every(e=>
                e.clientWidth && e.scrollWidth<=e.clientWidth+1 && e.scrollHeight<=e.clientHeight+1)"""):
            return "Selected unemployment labels are clipped or indistinguishable"
        page.set_viewport_size({"width":568,"height":320})
        page.locator("#series-search").fill("headline pce")
        page.wait_for_function("""()=>{
            const box=document.querySelector(".picker-options").getBoundingClientRect();
            const done=document.getElementById("series-done").getBoundingClientRect();
            const rows=[...document.querySelectorAll("#series-menu label")].filter(e=>{
                const b=e.getBoundingClientRect();
                return b.height && b.top>=box.top && b.bottom<=box.bottom;
            });
            return box.height>=120 && rows.length>=2 && done.height && done.bottom<=innerHeight;
        }""")
    finally:
        page.set_viewport_size(original)


def check_iterate_custom(page, spec):
    field = page.locator
    summary = field("#basket-choices summary")

    def ready():
        page.wait_for_function("!$('inflation-builder').hidden && !$('inflation-builder').busy")

    def focused(control):
        return control.evaluate("el=>document.activeElement===el")

    def category(key):
        return field(f'#basket-tree input[value="{spec[key]}"]').first

    def press(key):
        page.keyboard.press(key)
        ready()

    ready()
    scenario = spec["scenario"]
    index = field("#basket-index")
    if scenario == "indexKeys":
        index.focus()
        for key, expected in zip(spec["keys"], spec["expected"]):
            press(key)
            if not focused(index) or index.input_value()!=expected:
                return "Index lost keyboard focus or failed to select "+expected
    elif scenario == "categoryKeys":
        summary.click()
        category("exclude").focus()
        press("Space")
        if not focused(category("exclude")) or not category("exclude").is_checked():
            return "Space lost the selected exclusion while loading its data"
        press("Tab")
        if not focused(category("next")):
            return "Tab did not advance to the next exclusion"
        press("Space")
        category("parent").focus()
        press("Space")
        if (not focused(category("parent")) or not category("exclude").is_disabled()
                or page.evaluate("chartAnalysis[0].basketCategories")!=spec["expected"]):
            return "Parent exclusion must replace its child once and keep keyboard focus"
        press("Escape")
        rate = field("#basket-rate")
        rate.focus()
        press("ArrowUp")
        if not focused(rate) or page.evaluate("chartAnalysis[0].exclusionRate")!=spec["rate"]:
            return "Rate did not keep keyboard control of the basket"
        chips = field("#basket-chips button")
        chips.first.focus()
        press("Enter")
        if not focused(chips.first) or chips.count()!=2:
            return "Restore must focus the next excluded category"
        press("Tab")
        press("Enter")
        if not focused(summary) or page.evaluate("selected")!=[spec["afterClear"]]:
            return "Clear all must restore headline and return to Choose categories"
    elif scenario == "sameComparison":
        def matching_rates(rates):
            return page.evaluate("""([id,rates])=>{
                const ds=chart.data.datasets, source=data.series.find(s=>s.id===id);
                return ds.length===rates.length && chartAnalysis.length===rates.length && rates.every((rate,i)=>{
                    const values=source?.rates["exclusion_"+rate];
                    return chartAnalysis[i].ids[0]===id && chartAnalysis[i].exclusionRate===rate &&
                        ds[i].data.some(Number.isFinite) && ds[i].data.every((v,j)=>
                            v===(values[data.dates.indexOf(chart.data.labels[j])]??null));
                });
            }""", [spec["published"], rates])

        summary.click()
        category("exclude").click()
        ready()
        field("#basket-done").click()
        reopen_basket_editor(page)
        page.evaluate(SNAPSHOT, spec["add"])
        index.select_option(spec["index"])
        ready()
        if page.evaluate("chartAnalysis.length")!=2:
            return "The CPI comparison was missing before applying its matching basket"
        summary.click()
        category("apply").click()
        ready()
        field("#basket-done").click()
        if not matching_rates(spec["match"]):
            return "A published comparison identical to the applied basket should appear once"
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])", timeout=20000)
        ready()
        rate = field("#basket-rate")
        rate.select_option(spec["split"][0])
        ready()
        if not matching_rates(spec["split"]):
            return "Editing the basket after reload lost the independently added annual inflation rate"
        click_chart_history(page)
        ready()
        if not matching_rates(spec["match"]):
            return "Undo duplicated the published comparison"
        click_chart_history(page, "Redo")
        ready()
        if not matching_rates(spec["split"]):
            return "Redo failed to restore both CPI rates"
        if spec["removeComparison"]:
            field("#chart-analysis-legend .remove-series").last.click()
            rate.select_option(spec["match"][0])
            ready()
            rate.select_option(spec["split"][0])
            ready()
            if not matching_rates(spec["split"][:1]):
                return "A removed comparison reappeared after another rate edit"
    elif scenario in ("dismissOverlap", "coreGoods"):
        index.select_option(spec["index"])
        ready()
        summary.click()
        category("exclude").click()
        ready()
        expected = [spec["published"]]
        if scenario == "coreGoods":
            if page.evaluate("chartAnalysis[0].ids") != expected:
                return "Food alone must use published CPI less food"
            if category("goods").locator("..").locator("small").all_text_contents() != [spec["goodsHint"]]:
                return "Core goods must identify the compatible exclusions"
            category("goods").click()
            ready()
            expected = [spec["exclude"], spec["goods"]]
            if (field("#basket-warning").inner_text() or not category("goods").is_checked()
                    or not page.evaluate("chartAnalysis[0].lessCoreGoods && chart.data.datasets[0].data.some(Number.isFinite)")
                    or page.evaluate("chartAnalysis[0].ids") != expected):
                return "Food and core goods must combine without an overlap warning"
        before = page.evaluate("chart.data.datasets[0].data")
        category("conflict").click()
        ready()
        warning = field("#basket-warning")
        if spec["expectedWarning"] not in warning.inner_text() or category("conflict").is_checked():
            return "An incompatible exclusion must explain the conflict and remain unchecked"
        field("#basket-done").click()
        if warning.text_content()!=spec["warningAfterDone"]:
            return "Done left the rejected overlap warning on the active basket"
        reopen_basket_editor(page)
        summary.click()
        if (warning.inner_text()!=spec["warningAfterReopen"] or not category("exclude").is_checked()
                or page.evaluate("chartAnalysis[0].ids")!=expected
                or page.evaluate("chart.data.datasets[0].data")!=before):
            return "Reopening a valid basket must not report a rejected overlap"
    else:
        raise ValueError("Unknown custom interaction "+scenario)


def select_taylor_view(page, setting):
    select=page.locator("#tr-frequency" if setting in ("meeting","quarter") else "#tr-compare")
    button=page.locator(f'#taylor [data-do="{setting}"]')
    if select.is_visible():
        select.select_option(setting)
        expect(select).to_have_value(setting)
    else:
        button.click()
    expect(button).to_have_attribute("aria-pressed","true")


def check_taylor_treasury(page, spec):
    toggle = page.locator("#tr-treasury")
    path = page.locator("#tr-figure [data-treasury]")
    expect(toggle).to_be_checked()
    expect(page.locator("#tr-market-label")).to_contain_text(spec["label"])
    expect(path).to_be_visible(timeout=25_000)
    if spec.get("help"):
        info = page.get_by_role("button", name=spec["help"], exact=True)
        note = page.locator("#tr-market-note")
        expect(note).to_be_hidden()
        info.press("Enter")
        expect(note).to_be_visible()
        expect(toggle).to_be_checked()
        expect(info).to_have_attribute("aria-expanded", "true")
        expect(note).to_contain_text("FOMC meetings")
        expect(note).to_contain_text("ACM model")
        expect(note.locator("tbody td:nth-child(2)")).to_have_text(
            ["3m", "2 × 6m − 3m", "2 × 1y − 6m", "2 × 2y − 1y"])
        if not note.evaluate("el => el.scrollWidth <= el.clientWidth + 1"):
            return "Treasury explanation clips its calculations"
        page.keyboard.press("Escape")
        expect(note).to_be_hidden()
        expect(info).to_be_focused()
        info.click()
        link = note.get_by_role("link", name="Open interactive Treasury chart")
        expect(link).to_have_attribute("href", "chart-genie.html?chart=" + spec["chart"])
        with page.expect_popup() as opened:
            link.click()
        chart_page = opened.value
        try:
            chart_page.wait_for_selector('#treasury-view')
            chart_page.wait_for_function("""() => treasuryCurveQuery?.mode==="impliedPath" &&
                $("treasury-view").value==="impliedPath" && treasuryCurveChart?.canvas.offsetWidth>0""")
            rates = chart_page.evaluate("""() => treasuryCurveChart.data.datasets[0].data
                .filter(point=>point.x<2).map(point=>point.y.toFixed(2)+"%")""")
            expect(note.locator("tbody td:last-child")).to_have_text(rates)
        finally:
            chart_page.close()
        page.bring_to_front()
        expect(toggle).to_be_checked()
        page.locator("#tr-now").click()
        expect(note).to_be_hidden()
    # Compare the actual plot coordinates to the latest blue curve, including
    # short forward periods that can fall entirely between two Taylor dates.
    for frequency in ("quarter", "meeting"):
        select_taylor_view(page, frequency)
        matches = page.evaluate("""async spec=>{
            const {daily,points}=impliedPathData(await recentImpliedPath()),row=daily.at(-1);
            const steps=points(row).filter(p=>12*p.x<spec.end);
            const svg=document.querySelector('#tr-figure svg'),line=svg.querySelector('[data-treasury]');
            const grid=[...svg.querySelectorAll(':scope > text[text-anchor=end]')];
            const y=t=>Number(t.getAttribute('y'))-4;
            const [a,b]=grid, scale=(y(b)-y(a))/(Number(b.textContent)-Number(a.textContent));
            const vertices=line.getAttribute('d').split(/[ML]/).slice(1).map(p=>p.trim().split(' ').map(Number));
            return line.dataset.treasury===row[0] && line.getAttribute('stroke')===colors[0] &&
                steps.length===spec.months.length && vertices.length===2*steps.length &&
                steps.every(({x,y:rate},i)=>{
                    const [left,right]=vertices.slice(2*i,2*i+2);
                    return x*12===spec.months[i] && left[0]<right[0] && left[1]===right[1] &&
                        (!i || left[0]===vertices[2*i-1][0]) &&
                        Math.abs(left[1]-y(a)-(rate-Number(a.textContent))*scale)<1e-6;
                });
        }""", spec)
        if not matches:
            return "Treasury overlay disagrees with the latest implied path in " + frequency
    rules = page.locator("#tr-results").locator("tr").first.inner_text()
    toggle.uncheck()
    expect(path).to_have_count(0)
    expect(page.locator('#tr-chips [data-pick="treasury"]')).to_have_count(0)
    toggle.check()
    expect(path).to_be_visible(timeout=25_000)
    if page.locator("#tr-results tr").first.inner_text() != rules:
        return "Toggling the Treasury overlay changed the rule projection"


def check_taylor_star_labels(page, spec):
    select_taylor_view(page, "stars")
    expect(page.locator("#tr-chart-title")).to_have_text("Federal funds rate paths")
    expect(page.locator("#tr-figure")).to_contain_text("Federal funds rate (%)")
    page.locator('#taylor [data-do="choose"]').click()
    page.locator(f'#tr-pop input[data-toggle="{spec["forecast"]}"]').check()
    page.locator('#tr-pop [data-do="done"]').click()
    keys = [*spec["fixed"], spec["forecast"]]
    for scale in ("meeting", "quarter"):
        select_taylor_view(page, scale)
        with page.expect_download() as saved:
            page.locator('#taylor [data-do="csv"]').click()
        with saved.value.path().open(encoding="utf-8-sig", newline="") as stream:
            header, today, *rows = csv.reader(stream)
        inputs = [i for i, h in enumerate(header) if h.startswith("r* input (%)")]
        outputs = [i for i, h in enumerate(header) if h.startswith("Fed funds (%)")]
        if len(inputs) != len(keys) or len(outputs) != len(keys):
            return "CSV does not distinguish neutral rates from policy rate paths"
        for index in (1, len(rows)):
            page.locator("#tr-date").select_option(str(index))
            for key, x, y in zip(keys, inputs, outputs):
                chip = page.locator(f'#tr-chips [data-focus="{key}"]')
                label = "Forecast r*" if key == spec["forecast"] else "Fixed r*"
                assumption = chip.locator("[data-neutral]").inner_text()
                output = chip.locator(".tr-policy-output")
                expect(output).to_contain_text(spec["output"])
                rate = float(output.locator("[data-pick]").inner_text().rstrip("%"))
                row = rows[index-1]
                if (not assumption.startswith(label + " ") or
                        abs(float(assumption.split()[-1].rstrip("%"))-float(row[x])) > .005001 or
                        abs(rate-float(row[y])) > .005001):
                    return f"Incorrect r* or fed funds label for {key} on {row[0]}"
    page.locator('#taylor [data-do="reset"]').click()


def check_taylor_rule_chips(page, spec, defaults):
    if spec.get("checkVersion") and not page.evaluate("""()=>
        new URL($('taylor-layout').href).searchParams.get('v')===chartCommandParserVersion"""):
        return "Taylor layout is not using the packaged application version"
    chooser = page.locator('#taylor [data-do="choose"]')
    chooser.click()
    for rule in spec["add"]:
        page.locator(f'#tr-pop input[data-toggle="{rule}"]').check()
    page.keyboard.press("Escape")
    expect(chooser).to_be_focused()
    chips = page.locator("#tr-chips [data-focus]")
    if chips.evaluate_all("buttons => buttons.map(b => b.dataset.focus)") != defaults + spec["add"]:
        return "Taylor calculator did not show all selected rules"
    original = page.viewport_size
    try:
        for width in spec["widths"]:
            page.set_viewport_size({**original, "width": width})
            overflow = chips.evaluate_all("""buttons => buttons.filter(b => {
                const remove = b.parentElement.querySelector("[data-toggle]")?.getBoundingClientRect();
                const box = b.getBoundingClientRect();
                return !remove?.width || !box.width || b.scrollWidth > b.clientWidth + 1 ||
                    box.right > remove.left + 1 || box.left < 0 || remove.right > innerWidth;
            }).map(b => b.dataset.focus)""")
            if overflow:
                return f"Taylor rule labels or remove buttons overlap or overflow at {width}px: {overflow}"
    finally:
        page.set_viewport_size(original)
    for step in spec["keyboardRemove"]:
        page.locator(f'#tr-chips [data-toggle="{step["rule"]}"]').press("Enter")
        expect(page.locator(f'#tr-chips [data-focus="{step["rule"]}"]')).to_have_count(0)
        expect(page.locator(f'#tr-chips [data-focus="{step["focus"]}"]')).to_be_focused()


def check_taylor_edit(page, spec):
    edit = page.locator('#taylor [data-do="edit"]')
    dialog = page.locator("#tr-dialog")
    done = dialog.get_by_role("button", name="Done", exact=True)
    cell = dialog.get_by_role("spinbutton", name=spec["field"]).first
    alert = dialog.locator("#tr-alert")
    edit.click()
    expect(cell).to_be_visible()
    original = cell.input_value()
    assert abs(float(original)) <= 50
    cell.fill(spec["invalid"])
    done.click()
    if dialog.is_visible() != spec["dialogOpen"]:
        return "Done closed the Taylor outlook after an invalid edit"
    expect(alert).to_be_visible()
    expect(alert).to_have_text(spec["warning"])
    expect(cell).to_have_value(original)
    expect(cell).to_be_focused()
    cell.fill(spec["corrected"])
    done.click()
    expect(dialog).to_be_hidden()
    edit.click()
    expect(cell).to_have_value(spec["corrected"])
    cell.fill(spec["invalid"])
    cell.press("Tab")
    expect(alert).to_be_visible()
    expect(cell).to_have_value(spec["corrected"])
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    edit.click()
    expect(alert).to_be_hidden()
    expect(cell).to_have_value(spec["corrected"])
    cell.fill(spec["invalid"])
    done.click()
    expect(alert).to_be_visible()
    dialog.locator('[data-do="clear"]').click()
    if alert.is_visible() != spec["alertAfterRestore"]:
        return "Restoring the Taylor inputs left an invalid-entry warning visible"
    expect(cell).to_have_value(original)
    done.click()
    expect(dialog).to_be_hidden()


def check_taylor_scenario(page, spec):
    def action(name):
        page.locator(f"#taylor [data-do={name}]").click()

    alert = page.locator("#tr-alert")
    if "real" in spec:
        star = page.locator("#tr-star")
        compact = not star.is_visible()
        if compact:
            action("assumptions")
        star.select_option("custom")
        rate = page.locator("#tr-real")
        rate.fill(spec["real"])
        rate.press("Tab")
        rate.fill(spec["invalid"])
        rate.press("Tab")
        expect(rate).to_have_value(spec["real"])
        expect(alert).to_be_visible()
        star.select_option("sep")
        if alert.is_visible():
            return "Custom r* bounds still displayed beside unemployment after switching to SEP"
        star.select_option("custom")
        expect(rate).to_have_value(spec["real"])
        if compact:
            action("finish")
        return

    if "uStar" in spec:
        field = page.locator("#tr-uStar")
        compact = not field.is_visible()
        if compact:
            action("assumptions")
        original = field.input_value()
        field.fill(spec["uStar"])
        field.press("Tab")
        field.fill(spec["invalid"])
        field.press("Tab")
        expect(field).to_have_value(spec["uStar"])
        expect(alert).to_be_visible()
        action("use-sep-u")
        expect(field).to_have_value(original)
        if alert.is_visible() != spec["alertAfterRestore"]:
            return "Restoring SEP unemployment left the invalid-entry warning visible"
        if compact:
            action("finish")
        return

    action("edit")
    core = page.locator('#tr-inputs [data-path="core"][data-idx="0"]')
    if "draftCore" in spec:
        size = page.viewport_size
        points = "#tr-live [data-line=t99] circle"
        rates = lambda: page.locator(points).evaluate_all("nodes => nodes.map(n => n.dataset.rate)")
        initial = rates()
        core.fill(spec["draftCore"])
        draft = rates()
        assert draft and draft != initial
        try:
            page.set_viewport_size({**size, "height": spec["resizeHeight"]})
            page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))")
            if rates() != draft:
                return "Resizing the outlook lost the uncommitted Taylor preview"
            action("finish")
            if page.locator(points.replace("#tr-live", "#tr-figure")).evaluate_all("nodes => nodes.map(n => n.dataset.rate)") != draft:
                return "Committed Taylor path differs from the preview"
        finally:
            page.set_viewport_size(size)
        return

    unemployment = page.locator('#tr-inputs [data-path="u"][data-idx="0"]')
    original = (core.input_value(), unemployment.input_value())
    core.fill(spec["core"])
    unemployment.fill(spec["u"])
    action("finish")
    action("edit")
    core.fill(spec["invalid"])
    action("finish")
    expect(alert).to_be_visible()
    if core.input_value() != spec["core"]:
        return "Invalid replacement rounded the previous Taylor input"
    action("finish")
    page.locator(f'#taylor [data-key="{spec["rebuild"]}"]').click()
    action("edit")
    if core.input_value() != spec["core"] or float(unemployment.input_value()) != float(spec["u"]):
        return "Rebuilding the outlook changed the accepted Taylor inputs"
    action("finish")
    action("reset")
    action("edit")
    if (core.input_value(), unemployment.input_value()) != original:
        return "Reset did not restore the original Taylor inputs"
    action("finish")


def check_calculator_transition(page, transition):
    field = page.locator
    if spec := transition.get("pathScale"):
        field("#cp-settings summary").click()
        i = spec["category"]
        entry, slider = field(f"#cp-value-{i}"), field(f"#cp-range-{i}")
        def limits():
            return slider.evaluate("""s => {
                const pct = x => Number(x).toFixed(2).replace("-", "−") + "%";
                const labels = Array.from(s.parentNode.querySelectorAll(".cp-limits span"), el=>el.textContent);
                return {labels, bounds:[pct(s.min),pct(s.max)]};
            }""")
        initial = limits()
        entry.fill(spec["rate"])
        entry.press("Tab")
        field("#cp-horizon").select_option(spec["horizon"])
        field("#cp-base").check()
        edited = limits()
        if initial["labels"] != initial["bounds"] or edited["labels"] != edited["bounds"]:
            return f"Slider labels disagree with selectable endpoints: {initial}, {edited}"
        slider.press("Home")
        if entry.input_value() != spec["rate"] or not field(f"#cp-outside-{i}").is_visible():
            return "The extended slider lost the entered rate or its historical range warning"
        field("#cp-reset").click()
        if (limits() != initial or field("#cp-base").is_checked() or
                field("#cp-horizon").input_value() != spec["horizon"] or field("#cp-target").text_content() != "2.00%"):
            return "Reset did not restore the default slider scale and target at the selected horizon"
        return

    if spec := transition.get("pathTyping"):
        field("#cp-settings summary").click()
        i = spec["category"]
        entry, slider = field(f"#cp-value-{i}"), field(f"#cp-range-{i}")
        before = slider.get_attribute("min")
        entry.select_text()
        entry.press_sequentially(spec["rate"])
        entry.press("Tab")
        slider.press("Home")
        if float(entry.input_value()) != float(before):
            return f"Typing {spec['rate']} moved the slider minimum from {before} to {entry.input_value()}"
        return

    if spec := transition.get("pathMix"):
        field("#cp-settings summary").click()
        field("#cp-horizon").select_option(spec["horizon"])
        inspect = field("#cp-inspect")
        inspect.press("End")
        reference = field("#cp-rows").text_content()
        entry = field(f"#cp-value-{spec['category']}")
        entry.fill(f"{float(entry.input_value()) + spec['step']:.2f}")
        entry.press("Tab")
        field("#cp-base").check()
        inspect.press("End")
        if (field("#cp-end-gap").inner_text() != "At 2% target" or
                field("#cp-when").inner_text() != "2.0% mix" or field("#cp-rows").text_content() != reference):
            return "A displayed 2.00% endpoint changed the 2% reference mix"
        inspect.press("ArrowLeft")
        if field("#cp-rows").text_content() == reference:
            return "The last scenario bar lost the edited category rate"
        return

    if spec := transition.get("pathReturn"):
        field("#cp-measure").select_option(spec["measure"])
        field("#cp-settings summary").click()
        for i, value in enumerate(spec["targets"]):
            field(f"#cp-value-{i}").fill(value)
        field("#cp-value-4").blur()
        # Later releases have a different starting rate. Match it with the
        # visible controls so the same comparison survives a data refresh.
        matched = page.evaluate("""() => {
            const chart = document.querySelector('#cp-chart');
            const rate = () => chart.querySelector('#cp-target').textContent;
            const start = chart.querySelector('g[data-index="5"]').ariaLabel.split(' · ')[1].split(' |')[0];
            const value = s => parseFloat(s.replace('−','-'));
            for (const input of document.querySelectorAll('#cp-sliders input[type=number]')) {
                if (rate() === start) break;
                let lo = Math.round(+input.min*100), hi = Math.round(+input.max*100);
                while (lo <= hi) {
                    const mid = Math.floor((lo+hi)/2);
                    input.value = (mid/100).toFixed(2);
                    input.dispatchEvent(new Event('change', {bubbles:true}));
                    if (rate() === start) break;
                    if (value(rate()) < value(start)) lo = mid+1;
                    else hi = mid-1;
                }
            }
            return rate() === start;
        }""")
        if not matched:
            return "Unable to match the displayed current inflation rate"
        target = field("#cp-target").text_content()
        for enabled in (False, True, False):
            field("#cp-base").set_checked(enabled)
            bars = field("#cp-chart g[data-index]").evaluate_all(
                "gs=>gs.slice(-13,-1).map(g=>g.ariaLabel.split(' · ')[1].split(' |')[0])")
            if len(bars) != 12 or bars[-1] != target or any(x != target for x in bars) != enabled:
                return f"Unexpected monthly inflation path for {target}: {bars}"
            expected = spec["return" if enabled else "flat"]
            heading = spec["breakdown"] if enabled else "What keeps inflation at"
            if (expected + " " + target not in field("#cp-result").inner_text() or
                    not field("#cp-break-title").inner_text().startswith(heading + " ") or
                    field("#cp-share-title").text_content() != "Share"):
                return f"Expected '{expected}' and '{heading}' for {bars}"
        field("#cp-reset").click()
        if field("#cp-target").text_content() != "2.00%":
            return "Reset must restore the inflation target"
        return

    annual, first = field("#annual"), field("#ok-rows .ok-gdp input:not([readonly])").first
    read = lambda: field("#ok-rows input:not(.ok-rate)").evaluate_all("xs=>xs.map(x=>x.value)")
    if spec := transition.get("okunReentry"):
        field("#yearly").click()
        field("#g0").fill(spec["annual"])
        field("#apply").click()
        original = read()
        if not first.input_value() or field("#ok-status").inner_text():
            return "Expected a complete initial quarterly projection"
        for action in spec["actions"]:
            field("#ok-clear").click()
            if first.input_value():
                return "Clear forecasts left a GDP draft"
            field("#yearly").click()
            if field("#g0").input_value() != spec["annual"]:
                return "Clearing quarters discarded the annual inputs"
            field("#" + action).click()
            if annual.is_visible() or read() != original or field("#ok-status").inner_text():
                return f"{action} must rebuild the cleared quarterly projection from annual inputs"
            field("#ok-clear").click()
            first.fill(spec["manual"])
            manual = read()
            field("#yearly").click()
            field("#" + action).click()
            if annual.is_visible() or read() != manual:
                return f"{action} overwrote a manual entry after Clear forecasts"
            field("#back").click()
            field("#back").click()
            if read() != original:
                return "Undo should restore the previous forecast after clearing and editing"
        return

    spec = transition["okunAnnualUnits"]
    if annual.is_visible():
        field("#quarterly").click()
    paths = []
    for unit in spec["units"]:
        field("#ok-unit").select_option(unit)
        before, closing = read(), field("#ok-horizon").input_value()
        field("#yearly").click()
        # With one unpublished quarter, -99% implies -100% at annualized
        # four-decimal precision. Exercise the same bound in earlier quarters.
        partial = int(field("#ok-start").input_value()) % 4 == 2
        field("#g0").fill(spec["invalid"] if partial else "-99.999999")
        field("#apply").click()
        if (not field("#err").is_visible() or spec["error"] not in field("#err").inner_text()
                or read() != before or field("#ok-horizon").input_value() != closing):
            return f"{unit} must reject an unrepresentable annualized path without changing quarters"
        field("#g0").fill(spec["valid"])
        field("#apply").click()
        if annual.is_visible() or field("#ok-status").inner_text():
            return f"Valid annual forecast failed in {unit}"
        if unit == "quarterly":
            field("#ok-unit").select_option("annualized")
        paths.append(read())
        field("#ok-load-sep").click()
    if paths[0] != paths[1]:
        return f"The annual projection changed with the GDP display units: {paths}"
    field("#ok-unit").select_option("quarterly")
    first.fill("-99")
    field("#ok-unit").select_option("annualized")
    if abs(float(first.input_value()) - (-99.999999)) > 1e-10:
        return "A valid quarterly edit must not display as -100% annualized"
    field("#ok-unit").select_option("quarterly")
    if first.input_value() != "-99":
        return "Switching back must restore the original quarterly edit"


def check_calculator_edits(page, scenario, import_case=None, growth_trip=None):
    field = page.locator
    if scenario == "overflow":
        field("#qi-rows input").last.fill("1.1e79")
        if not field("#qi-validation").is_visible() or "∞" in field("#qi-results").inner_text():
            return "A nonfinite quarterly estimate needs a validation message"
        field("#qi-reset").click()
    elif scenario == "slider":
        field("#cp-settings summary").click()
        value = field("#cp-value-0")
        value.fill("2.40")
        value.press("Tab")
        field("#cp-range-0").press("ArrowLeft")
        if value.evaluate("el=>el.valueAsNumber") != 2.39:
            return "The slider should step down from the rate entered by the user"
        field("#cp-reset").click()
    elif scenario == "importPreview":
        field("#quarterly").click()
        field("#ok-import summary").first.click()
        commit = field("#commit")
        if import_case:
            field("#ok-unit").select_option(import_case["units"])
            field("#raw").fill(import_case["paste"])
            if (commit.is_enabled() != import_case["applyEnabled"] or
                    import_case["notice"] not in field("#notice").inner_text()):
                return "The reviewed GDP import did not flag the mismatched growth period"
            for header in import_case.get("additionalInvalidHeaders", []):
                field("#raw").fill(f"Quarter,{header},Unemployment\n2026Q4,2.4,4.1\n2027Q1,2.1,4.2")
                if commit.is_enabled():
                    return f"The import incorrectly allowed {header} in annualized mode"
            for header in import_case.get("annualizedHeaders", []):
                field("#raw").fill(f"Quarter\t{header}\tUnemployment\n2026Q4\t1.2\t4.1\n2027Q1\t2.1\t4.2")
                if not commit.is_enabled():
                    return f"The import did not recognize annualized GDP in {header}"
        for units in ("Y-o-Y", "Q4 to Q4", "Q-o-Q", "quarterly rate", "Q/Q at annual rates"):
            field("#raw").fill(f"Quarter,Real GDP growth ({units}),Unemployment\n2026Q4,2.4,4.1\n2027Q1,2.1,4.2")
            if commit.is_enabled() != (units == "Q/Q at annual rates"):
                return f"Unexpected import eligibility for {units} in annualized mode"
        field("#yearly").click()
        field("#g1").fill("3.7")
        if commit.is_enabled():
            return "A pending annual edit should block the previewed quarterly import"
        field("#apply").click()
        if not commit.is_enabled():
            return "Reviewing the annual forecast should restore the quarterly import"
    elif scenario == "gdpUnits":
        field("#yearly").click()
        field("#g0").fill("-99")
        field("#apply").click()
        field("#quarterly").click()
        closing = field("#ok-horizon option:checked").inner_text()
        if not (closing == field("#ok-close-period").text_content() == field("#ok-rows tr:last-child th").text_content()):
            return "An invalid annual review must leave the closing quarter consistent"
        field("#yearly").click()
        field("#restore").click()
        field("#apply").click()
        first = field("#ok-rows tr:first-child input").first
        first.fill("0.000001")
        field("#ok-unit").select_option("quarterly")
        if field("#ok-status").text_content():
            return "A valid small GDP change became invalid on conversion"
        field("#ok-unit").select_option("annualized")
        if abs(float(first.input_value()) - 1e-6) > 1e-12:
            return "GDP changed after switching units twice"
        if growth_trip:
            first.fill(growth_trip["annualized"])
            for unit in ("quarterly", "annualized"):
                field("#ok-unit").select_option(unit)
                if first.input_value() != growth_trip[unit + "Display"]:
                    return f"GDP conversion displayed {first.input_value()} in {unit} units"
        field("#ok-load-sep").click()
        field("#ok-import summary").first.click()
        field("#raw").fill("Quarter,GDP growth (Q/Q),Unemployment\n2026Q4,0.5,4.1\n2027Q1,0.6,4.2")
        if field("#commit").is_enabled():
            field("#commit").click()
            field("#ok-unit").select_option("quarterly")
            if abs(float(first.input_value()) - .5) > 1e-6:
                return "Q/Q GDP imports must retain their specified units"
        elif not field("#notice").inner_text().strip():
            return "Explain why GDP import was blocked"
    else:
        raise ValueError(scenario)


def check_custom_review(page, spec):
    scenario = spec["scenario"]
    field = page.locator

    def ready():
        page.wait_for_function("!$('inflation-builder').hidden && !$('inflation-builder').busy")

    def choose(control, value):
        field("#basket-"+control).select_option(value)
        ready()

    def exclude(category):
        field(f'#basket-tree input[value="{category}"]').first.click()
        ready()

    def measure():
        field("#waterfall-measure").select_option(spec["measure"])
        page.wait_for_function("!$('waterfall-measure').disabled")

    def pick(button, panel, date):
        field("#"+button).click()
        field("#"+panel+" select").select_option(date[:4])
        field(f'#{panel} [data-month="{date}"]').click()
        page.wait_for_function("!$('waterfall-measure').disabled")

    if scenario == "monthColumn":
        measure()
        if error := page.evaluate(SNAPSHOT, spec["initialDates"])["error"]:
            return error
        pick("waterfall-to", "waterfall-picker", spec["end"])
        field("#waterfall-to").click()
        if not field(f'#waterfall-months [data-month="{spec["disabled"]}"]').is_disabled():
            return "Expected the missing CPI month to be disabled"
        page.keyboard.press("ArrowUp")
        if page.evaluate("document.activeElement.value") != spec["expectedEnd"]:
            return "ArrowUp skipped the available month directly above the selected month"
        page.keyboard.press("ArrowDown")
        if page.evaluate("document.activeElement.value") != spec["end"]:
            return "ArrowDown changed calendar columns across a missing month"
        page.keyboard.press("ArrowUp")
        page.keyboard.press("Enter")
        page.wait_for_function("!$('waterfall-measure').disabled")
        if page.evaluate("briefingView.model.to") != spec["expectedEnd"]:
            return "Enter did not apply the focused end month"
        return

    if scenario == "mobileReadings":
        original = page.viewport_size
        try:
            page.set_viewport_size({"width":spec["width"], "height":780})
            pick("waterfall-to", "waterfall-picker", spec["to"])
            # A statistical revision can move any given step away from zero.
            # Keep the original date pair and require both legend states using real data.
            dates = page.evaluate("""spec => briefingView.model.dates.filter(d=>d<spec.to)
                .slice(-spec.neutralLookback).reverse()""", spec)
            states = set()
            for date in dict.fromkeys([spec["from"], *dates]):
                pick("waterfall-from", "waterfall-picker", date)
                page.wait_for_function("chart.width <= innerWidth")
                result = page.evaluate(r"""spec => {
                    const {bars,from,to}=briefingView.model, steps=bars.slice(1,-1);
                    const labels=chart.legend.legendItems, ctx=chart.ctx, readings=[];
                    const drawText=ctx.fillText;
                    ctx.fillText=function(text,...args) {
                        if (/^[+−]\d+\.\d\d$|^0\.00$/.test(text))
                            readings.push([text,parseFloat(this.font.match(/[\d.]+px/)[0])]);
                        return drawText.call(this,text,...args);
                    };
                    try { chart.draw(); } finally { ctx.fillText=drawText; }
                    const key=labels.find(l=>l.text===spec.neutralKey);
                    const flat=steps.some(b=>Math.abs(b.delta)<.005);
                    const ok=Boolean(key)===flat && readings.length===steps.length &&
                        steps.every(({delta},i)=>{
                            const tiny=Math.abs(delta)<.005;
                            const value=tiny?"0.00":(delta<0?"−":"+")+Math.abs(delta).toFixed(2);
                            return readings[i][0]===value && readings[i][1]>=spec.minFont &&
                                (!tiny || key.fillStyle===chart.data.datasets[0].backgroundColor[i+1]);
                        }) && document.documentElement.scrollWidth<=innerWidth;
                    return {ok,flat,from,to};
                }""", spec)
                if not result["ok"] or result["from"] != date or result["to"] != spec["to"]:
                    return f"Incorrect small-screen waterfall readings or neutral key for {date} to {spec['to']}"
                states.add(result["flat"])
                if len(states) == 2:
                    return
            return "Missing waterfall coverage with and without a gray 0.00 step"
        finally:
            page.set_viewport_size(original)

    ready()
    if "index" in spec:
        choose("index", spec["index"])
    summary = field("#basket-choices summary")
    summary.click()
    for category in spec["exclude"]:
        exclude(category)
    if scenario == "restoredWarning":
        exclude(spec["conflict"])
        if "overlap" not in field("#basket-warning").inner_text():
            return "Expected the incompatible CPI exclusion warning"
    field("#basket-done").click()
    reopen_basket_editor(page)
    if spec.get("compare"):
        set_basket_headline(page)
        ready()

    if scenario == "coveredLegend":
        legend = field("#chart-analysis-legend")
        if legend.locator(".remove-series:visible").count() != spec["expectedLines"]:
            return "Expected both PCE lines before switching to the category chart"
        before = page.evaluate("chart.data.datasets.map(d=>d.data)")
        field("#menu-interactive summary").click()
        button = field('[data-preset="waterfall"]')
        expand_chart_topic(page, button)
        button.click()
        page.wait_for_function("!$('chart-command').readOnly")
        measure()
        if legend.is_visible() or legend.locator("button:visible").count():
            return "A previous PCE legend remained active over the Core CPI waterfall"
        field("#briefing-exit").click()
        ready()
        if (legend.locator(".remove-series:visible").count() != spec["expectedLines"]
                or page.evaluate("chart.data.datasets.map(d=>d.data)") != before):
            return "Returning from the waterfall lost the original basket or comparison"
    elif scenario == "unavailableYear":
        choose("rate", spec["rate"])
        pick("slider-start-button", "date-range-picker", spec["from"])
        pick("slider-end-button", "date-range-picker", spec["to"])
        snapshot = """() => [$('start').value,$('end').value,$('basket-rate').value,
            $('basket-chips').innerText,chart.data.datasets.map(d=>d.data)]"""
        before = page.evaluate(snapshot)
        if (before[:2] != [spec["from"],spec["to"]] or len(before[-1]) != 2
                or any(len(line)!=spec["points"] or None in line for line in before[-1])):
            return "Expected both monthly series across the historical window"
        choose("rate", spec["requestRate"])
        if page.evaluate(snapshot) != before or spec["earliest"] not in field(".command-result").inner_text():
            return "An unsupported y/y choice must keep both monthly series and give the earliest available month"
    elif scenario == "emptySearchClear":
        summary.click()
        field("#basket-search").fill(spec["search"])
        if field("#basket-tree").inner_text() != "No matching categories.":
            return "Expected an empty category search"
        if page.viewport_size["width"] <= 640:
            page.keyboard.press("Escape")
        field("#basket-chips").get_by_text("Clear all", exact=True).click(delay=100, timeout=3000)
        ready()
        if field("#basket-chips button").count() or field("#basket-count").text_content() != "0 excluded":
            return "Clear all left exclusions after an empty category search"
    elif scenario == "pickerFocus":
        summary.click()
        field("#basket-search").fill(spec["search"])
        for i, button in enumerate(("All categories", "Detailed items")):
            page.keyboard.press("Tab")
            if not field("#basket-browse button").nth(i).evaluate("b=>b===document.activeElement"):
                return f"Expected keyboard access to {button} after category search"
        for _ in range(3):
            page.keyboard.press("Tab")
        if (field("#basket-choices").get_attribute("open") is not None
                or not summary.evaluate("s=>s===document.activeElement")):
            return "Tab past Done must close categories and return focus to the summary"
        page.keyboard.press("Tab")
        page.keyboard.press("Space")
        ready()
        if field("#basket-count").text_content() != spec["expectedCount"]:
            return "Tab and Space restored an exclusion behind the picker"
        summary.click()
        field("#basket-search").focus()
        page.keyboard.press("Escape")
        if not summary.evaluate("s=>!s.parentElement.open && s===document.activeElement"):
            return "Escape must close categories and return focus to the summary"
    elif scenario == "restoredWarning":
        for _ in range(spec["undo"]):
            click_chart_history(page)
            ready()
        summary.click()
        if (field("#basket-index").input_value()!=spec["expectedIndex"] or field("#basket-warning").text_content()
                or field("#basket-chips button").count()):
            return "Undo leaked a CPI overlap warning into an empty PCE basket"
    else:
        raise ValueError("Unknown custom review scenario "+scenario)


def check_review_bands_coverage(page, spec):
    breadth = spec["mode"] == "breadth"
    index = "band-index" if breadth else "contribution-index"
    original, target = ("pce","cpi") if breadth else ("PCE","CPI")
    notice = page.locator("#inflation-coverage")
    use_dates = notice.get_by_role("button", name="Use available dates")
    start, end = spec["start"], spec["end"]

    def select(field, value):
        page.locator("#"+field).select_option(value)
        page.wait_for_function("id=>!$(id).disabled", arg=field)

    def pick(side, value, average=False):
        panel = "#stack-picker" if average else "#date-range-picker"
        if average:
            open_stack_options(page)
        page.locator("#stack-"+side if average else "#slider-"+side+"-button").click()
        page.locator(panel+" select").select_option(value[:4])
        page.locator(f'{panel} [data-month="{value}"]').click()
        if average:
            close_stack_options(page)

    def range_matches(a, b):
        return page.evaluate("""([a,b])=> $('start').value===a && $('end').value===b &&
            $('slider-start-label').textContent===month(a) && $('slider-end-label').textContent===month(b) &&
            chart.data.labels[0]===a && chart.data.labels.at(-1)===b""", [a,b])

    def warned(first):
        return notice.is_visible() and use_dates.is_visible() and page.evaluate("""first=>{
            const n=$('inflation-coverage'), r=n.getBoundingClientRect();
            return n.textContent.includes('CPI') && n.textContent.includes(month(first)) &&
                r.left>=0 && r.right<=innerWidth+1 && n.scrollWidth<=n.clientWidth+1;
        }""", first)

    if spec.get("averageOnly"):
        set_stack_average(page)
        pick("from",start,True)
        pick("to",end,True)
        select(index,target)
        chart_dates=page.evaluate("[$('start').value,$('end').value]")
        if notice.is_visible() or not page.evaluate("""d=>$("stack-from").disabled &&
                !$("stack-to").disabled && !$("stack-notice").hidden &&
                $("stack-notice").textContent.includes(month(d))""", spec["firstAvailable"]):
            return "An out-of-range average left a dead date picker or an unexplained comparison"
        pick("to","2019-12",True)
        pick("from","2011-01",True)
        if not range_matches(*chart_dates) or not page.evaluate("""()=>$("stack-notice").hidden &&
                chart.data.stackAverage?.count===108"""):
            return "Correcting the average dates failed to restore the comparison independently"
        return

    pick("start", start)
    pick("end", end)
    if not range_matches(start,end) or notice.is_visible():
        return "PCE did not display the selected historical range"
    select(index,target)
    if not range_matches(start,end) or not warned(spec["firstAvailable"]):
        return "CPI switch lost the requested dates or omitted coverage with Show average off"
    if not page.evaluate("""({breadth,categories})=>{
        const sets=chart.data.datasets, has=d=>d.data.some(Number.isFinite);
        return breadth ? sets.length===6 && !sets.some(has) :
            sets.length===categories+1 && sets.some(d=>d.seriesId==='cpi' && has(d)) &&
            sets.filter(d=>d.seriesId!=='cpi').every(d=>!has(d));
    }""", {"breadth":breadth,"categories":spec.get("categories")}):
        return "Unexpected chart values before CPI coverage"

    set_stack_average(page)
    pick("from","2017-03",True)
    pick("to","2019-05",True)
    if breadth:
        select("band-view","above")
        select("band-weight","equal")
        select("band-cut","4")
        edit_inflation_rate(page,"monthly")
        if not warned("2010-01") or not range_matches(start,end):
            return "The monthly share did not refresh its date coverage"
        select("band-view","bands")
    else:
        select("contribution-basket","Goods")
        select("contribution-rate","three")
        if not warned(spec["goodsThreeMonthStart"]) or not range_matches(start,end):
            return "Goods left a stale coverage date after the measure or rate changed"
        select("contribution-basket","Headline")
    select(index,original)
    if notice.is_visible() or not range_matches(start,end) or not page.evaluate("!!chart.data.stackAverage"):
        return "Switching back to PCE did not recover the original chart and comparison"
    select(index,target)
    first = spec["firstAvailable"]
    if not warned(first) or not range_matches(start,end):
        return "A repeated CPI switch lost the requested range or its warning"
    use_dates.click()
    if notice.is_visible() or not page.evaluate("""first=>{
        const m=chart.data.stackAverage;
        return $('start').value===first && $('end').value===latest() &&
            m?.from==='2017-03' && m.to==='2019-05' && m.count===27 &&
            chart.data.datasets.every(d=>d.data.some(Number.isFinite));
    }""", first):
        return "Use available dates failed to recover the chart and preserve the average"
    click_chart_history(page)
    page.wait_for_function("d=>$('start').value===d", arg=start)
    if not warned(first) or not range_matches(start,end):
        return "Undo did not restore the original unavailable comparison"
    pick("end","2019-12")
    if not warned(first) or not range_matches(start,"2019-12"):
        return "Partial CPI coverage was silently clipped"
    pick("start","2014-01")
    if notice.is_visible() or not range_matches("2014-01","2019-12"):
        return "The coverage notice persisted after choosing valid dates"


def check_review_curves(page, scenario):
    if scenario == "removeComparison":
        open_path_dates(page)
        june, feb = "2025-06-13", "2024-02-29"
        def comparisons():
            page.wait_for_function("!$('path-dates').inert")
            return page.evaluate("""() => [
                Array.from(document.querySelectorAll('#path-dates input'), input=>input.value),
                treasuryCurveChart.data.datasets.filter(d=>comparisonKeys.includes(d.pathKey)).map(d=>d.label)
            ]""")
        page.locator('#path-styles [data-path-index="1"]').click()
        page.locator("dialog[open] .style-remove:not(.style-stack)").click()
        if comparisons() != [[feb], [feb]] or june in page.locator(".chart-commands .command-result").inner_text():
            return "Removing June left a stale comparison date, series or status"
        page.locator("#path-date").fill(june)
        if comparisons() != [[june], [june]] or june not in page.locator(".chart-commands .command-result").inner_text():
            return "Could not reuse the removed June date for the February path"
        for expected in ([feb], [june, feb]):
            page.evaluate(SNAPSHOT, "undo")
            if comparisons() != [expected, expected]:
                return f"Undo did not restore the date fields and plotted paths to {expected}"
    elif scenario == "yieldHistory":
        before=page.evaluate("treasuryCurveChart.curveDates")
        page.locator("#path-views [data-history=daily]").click()
        page.wait_for_function("treasuryCurveQuery.history==='daily' && !$('path-views').inert")
        if not page.evaluate("""() => {
            const c=treasuryCurveChart, d=c.data.datasets;
            return c.data.labels.length>200 && c.data.labels.length<270 &&
                d.map(line=>line.label).join()==='3-month,6-month,1-year' &&
                c.options.interaction.mode==='index' && !$('curve-dates').offsetWidth &&
                $('treasury-curve-source').textContent.includes('U.S. Treasury') &&
                !$('treasury-curve-source').textContent.includes('ACM');
        }"""):
            return "Expected daily Treasury par yields, with nominal rates from the curve"
        page.locator('#path-ranges [data-months="0"]').click()
        page.wait_for_function("treasuryCurveQuery.dailyMonths===0")
        page.locator("#yield-picker").click()
        for term in ["10 yr","30 yr"]:
            page.locator(f'#yield-tenors [data-tenor="{term}"]').click()
            page.wait_for_function("k=>treasuryCurveQuery.terms?.includes(k)",arg=term)
        error = page.evaluate("""async () => {
            const {nominal:{rows,tenors}}=await treasuryCurveData;
            const c=treasuryCurveChart,{labels,datasets}=c.data;
            if (labels.length!==rows.length || labels[0]!=='1990-01-02' || datasets.length!==5) return 'Incomplete Treasury yield history';
            for (const [j,term] of ['3 mo','6 mo','1 yr','10 yr','30 yr'].entries()) {
                const k=tenors.indexOf(term)+1;
                if (!k || !rows.every(([day,...y],i)=>labels[i]===day && datasets[j].data[i]===y[k-1]))
                    return 'Wrong Treasury yield for '+term;
            }
            if (document.documentElement.scrollWidth>innerWidth+2) return 'Treasury yield history overflows the screen';
            const csv=pathCSVRows(c,'daily'), png=await createChartPNG();
            if (!png?.size || csv.length!==1+5*rows.length || csv.at(-1)[1]!==rows.at(-1)[0] ||
                !csv.some(r=>r[0]==='30-year' && r[2]==='')) return 'Daily Treasury export lost maturities, dates or gaps';
            return '';
        }""")
        if error:
            return error
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])",timeout=20000)
        if not page.evaluate("""treasuryCurveQuery?.history==='daily' && treasuryCurveQuery.dailyMonths===0 &&
                treasuryCurveChart.data.datasets.length===5"""):
            return "Reload lost the selected Treasury maturities"
        page.locator("#path-views [data-history=path]").click()
        page.wait_for_function("!treasuryCurveQuery.history && !$('path-views').inert")
        if page.evaluate("treasuryCurveChart.curveDates")!=before:
            return "Switching back from history lost Treasury curve dates"
    elif scenario == "dailyHistory":
        previous=page.evaluate("treasuryCurveChart.data.datasets.map(d=>d.label)")
        page.locator("#path-views [data-history=daily]").click()
        page.wait_for_function("treasuryCurveQuery.history==='daily' && !$('path-views').inert")
        if not page.evaluate("""() => {
            const c=treasuryCurveChart, d=c.data.datasets, rows=pathCSVRows(c,'daily');
            return c.data.labels.length>200 && c.data.labels.length<270 &&
                d.map(line=>line.label).join()==='Months 1–3,Months 4–6,Months 7–12' &&
                c.options.interaction.mode==='index' && c.options.interaction.axis==='x' &&
                rows[0][1]==='Date' && rows.length===1+3*c.data.labels.length &&
                rows.at(-1)[1]===c.data.labels.at(-1) && !$('path-compare').offsetWidth &&
                !$('treasury-curve-source').textContent.includes('fed funds') &&
                $('treasury-curve-source').textContent.includes('Months 1–6') &&
                $('treasury-curve-source').textContent.includes('SF Fed term premiums') &&
                $('treasury-curve-source').textContent.includes('Months 7–12') &&
                $('treasury-curve-source').textContent.includes('New York Fed ACM model') &&
                !!$('path-ranges').querySelector('[data-months="12"][aria-pressed="true"]');
        }"""):
            return "Daily history controls, source, tooltip or CSV disagree with the selected chart"
        for months in [3,24,60,120,0]:
            page.locator(f'#path-ranges [data-months="{months}"]').click()
            page.wait_for_function("n=>treasuryCurveQuery.dailyMonths===n && !$('path-ranges').inert",arg=months)
        error = page.evaluate("""async () => {
            const {daily,bills}=await presetFile('implied-path'), quotes=new Map(bills.map(row=>[row[0],row]));
            const rows=daily.filter(r=>quotes.has(r[0])), {labels,datasets}=treasuryCurveChart.data;
            if (rows.length!==labels.length || labels[0]!=='2002-01-02') return 'Incomplete history';
            for(const [i,[date,annual]] of rows.entries()){
                const [,three,six]=quotes.get(date), [a,b,c]=datasets.map(line=>line.data[i]);
                if (labels[i]!==date || a!==three || Math.abs((a+b)/2-six)>1e-9 ||
                    Math.abs((a+b+2*c)/4-annual)>1e-9) return 'Wrong daily rate on '+date;
            }
            if (document.documentElement.scrollWidth>innerWidth+2) return 'History overflows the screen';
            const png=await createChartPNG();
            if (!png?.size) return 'No daily PNG';
            return '';
        }""")
        if error:
            return error
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])",timeout=20000)
        if not page.evaluate("""treasuryCurveQuery?.history==='daily' && treasuryCurveQuery.dailyMonths===0 &&
                document.querySelector('#path-ranges [data-months="0"][aria-pressed="true"]')?.offsetWidth>0"""):
            return "Reload lost the daily rate chart or date range"
        page.locator("#path-views [data-history=path]").click()
        page.wait_for_function("!treasuryCurveQuery.history && !$('path-views').inert")
        if page.evaluate("treasuryCurveChart.data.datasets.map(d=>d.label)") != previous:
            return "History lost comparison dates on return to the path"
    elif scenario == "historyYears":
        original = page.viewport_size
        try:
            for width in sorted({original["width"], 360, 390}):
                page.set_viewport_size({**original, "width": width})
                count, gap = page.evaluate("""() => {
                    const c=treasuryCurveChart, ctx=c.ctx;
                    c.resize();
                    const ticks=c.scales.x.getLabelItems().map(item=>{
                        ctx.save();
                        ctx.font=item.font.string;
                        const half=ctx.measureText(item.label).width/2, x=item.options.translation[0];
                        ctx.restore();
                        return [x-half,x+half];
                    });
                    return [ticks.length, Math.min(...ticks.slice(1).map(([left],i)=>left-ticks[i][1]))];
                }""")
                if not page.locator("#path-labels").is_checked() or count < 3 or gap < 4:
                    return f"At {width}px, labeled rate history has {count} ticks with {gap:.1f}px minimum gap"
        finally:
            page.set_viewport_size(original)
    elif scenario == "fundsVintage":
        error = page.evaluate("""async () => {
            const {effr:[date,rate]}=await presetFile('implied-path'), c=treasuryCurveChart;
            const ctx=c.ctx, fill=ctx.fillText, captions=[];
            ctx.fillText=function(text,x,...args){
                if (String(text).startsWith('Fed funds ')) captions.push([text,x+this.measureText(text).width]);
                return fill.call(this,text,x,...args);
            };
            try { c.draw(); } finally { ctx.fillText=fill; }
            const expected='Fed funds '+date+' · '+rate.toFixed(2)+'%';
            if (!captions.some(([text,right])=>text===expected && right<=c.width))
                return 'Expected '+expected+' on the chart, saw '+JSON.stringify(captions);
            const datasetIndex=c.data.datasets.findIndex(d=>d.pathKey===2);
            const pos=c.getDatasetMeta(datasetIndex).data[0].getCenterPoint();
            c.tooltip.setActiveElements([{datasetIndex,index:0}],pos);
            const tip=[...c.tooltip.title,...c.tooltip.body.flatMap(r=>r.lines)].join(' ');
            c.tooltip.setActiveElements([],pos);
            c.draw();
            if (!tip.includes(date) || !tip.includes(rate.toFixed(2)+'%') || /today|now/i.test(tip))
                return 'Incorrect fed funds tooltip: '+tip;
            // Exports use an independent high-resolution plot. Verify its dated
            // label and that those pixels reach the actual downloaded image.
            const proto=CanvasRenderingContext2D.prototype, draw=proto.drawImage, write=proto.fillText;
            let stamp, box;
            proto.fillText=function(text,x,y,...args) {
                if (text===expected && this.canvas!==c.canvas) {
                    const m=this.measureText(text), t=this.getTransform();
                    stamp={plot:this.canvas,x:(x-m.actualBoundingBoxLeft)*t.a+t.e,
                        y:(y-m.actualBoundingBoxAscent)*t.d+t.f,
                        w:(m.actualBoundingBoxLeft+m.actualBoundingBoxRight)*t.a,
                        h:(m.actualBoundingBoxAscent+m.actualBoundingBoxDescent)*t.d};
                }
                return write.call(this,text,x,y,...args);
            };
            proto.drawImage=function(src,x,y,w,h) {
                if (stamp && src===stamp.plot) {
                    const t=this.getTransform(), sx=t.a*w/src.width, sy=t.d*h/src.height;
                    box=[Math.floor(t.a*x+t.e+stamp.x*sx),Math.floor(t.d*y+t.f+stamp.y*sy),
                        Math.ceil(stamp.w*sx),Math.ceil(stamp.h*sy)];
                }
                return draw.apply(this,arguments);
            };
            let png;
            try { png=await createChartPNG(); }
            finally { proto.drawImage=draw; proto.fillText=write; }
            if (!png.size || png.type!=='image/png' || !box) return 'Missing dated PNG caption: '+expected;
            const image=await createImageBitmap(png), [x,y,w,h]=box;
            try {
                if (w<=0 || h<=0 || x<0 || y<0 || x+w>image.width || y+h>image.height)
                    return 'Clipped Fed funds caption: '+box;
                const sample=document.createElement('canvas');
                sample.width=w; sample.height=h;
                const ctx=sample.getContext('2d');
                ctx.drawImage(image,-x,-y);
                const pixels=ctx.getImageData(0,0,w,h).data;
                if (!pixels.some((v,i)=>i%4===0 && v<160 && pixels[i+3]>0)) return 'Blank dated PNG caption';
            } finally { image.close(); }
        }""")
        if error:
            return error
    else:
        return f"Unknown curves review scenario {scenario}"


def check_review_labor(page, spec):
    def ready():
        page.wait_for_function("!$('labor-measure').disabled && !$('flow-grid').disabled")

    def choose(control, value):
        page.locator("#"+control).select_option(value)
        ready()

    def select_dates():
        for side, field in (("start", "from"), ("end", "to")):
            month = spec[field]
            page.locator(f"#slider-{side}-button").click()
            page.locator("#range-year").select_option(month[:4])
            page.locator(f'#range-months [data-month="{month}"]').click()
            page.wait_for_function("([key,v])=>$(key).value===v", arg=[side,month])

    status = page.locator(".chart-commands .command-result")
    counts = "chart.data.datasets.map(d=>d.data.filter(Number.isFinite).length)"
    scenario = spec["scenario"]
    if scenario == "coverage":
        select_dates()
        choose("labor-compare", "race")
        page.locator(f'#legend .remove-series[aria-label*="{spec["remove"]}"]').click()
        page.wait_for_function("selected.length===3")
        message = status.inner_text()
        if (page.evaluate(counts)!=spec["counts"] or spec["remove"] in message or
                "Black" not in message or "Hispanic" not in message or
                "Asian has data only" not in message or spec["first"] not in message or
                message.count("Asian")!=1):
            return f"Incorrect historical participation coverage after legend removal: {message}"
        page.locator('[data-years="1"]').first.click()
        if "has data only" in status.inner_text() or "Asian" not in status.inner_text() or not all(page.evaluate(counts)):
            return "The restored Asian series still has a missing-data warning or is absent from the summary"
        page.locator('[data-years="all"]').first.click()
        choose("labor-measure", "employment")
        if "Asian has data only" not in status.inner_text() or spec["first"] not in status.inner_text():
            return "All-history comparison lost the later start of Asian employment when changing measures"
    elif scenario == "narrowHistory":
        choose("labor-compare", "race")
        select_dates()
        if command := spec.get("command"):
            choose("labor-measure", spec["measure"])
            reveal_command_box(page)
            field = page.locator("#chart-command")
            field.fill(command)
            field.press("Enter")
            page.wait_for_function("!$('chart-command').readOnly && selected.length===1", timeout=PRESET_COMMAND_TIMEOUT_MS)
        else:
            for group in spec["remove"]:
                page.locator(f'#legend .remove-series[aria-label*="{group}"]').click()
                ready()
        message = status.inner_text()
        actual = page.evaluate("[selected,$('start').value,$('end').value]")
        end = page.evaluate("latest()") if spec["to"] < spec["start"] else spec["to"]
        if (actual != [[spec["id"]], spec["start"], end] or not all(page.evaluate(counts)) or
                not status.is_visible() or spec["notice"] not in message or "Jan 2003" not in message):
            return f"Narrowing the comparison should explain the adjusted window: {actual}, {message}"
        page.locator('[data-years="1"]').first.click()
        if spec["notice"] in status.inner_text():
            return "The old availability notice remained after choosing an available year"
    elif scenario == "flowWindow":
        select_dates()
        gap = page.locator("#flow-status")
        if page.evaluate(counts)!=[0] or "No data" not in gap.inner_text():
            return "The empty flow window needs a persistent explanation"
        choose_measure(page,"flow-measure","count")
        ready()
        if not all(page.evaluate(counts)) or "No data for the requested dates" not in status.inner_text() or gap.inner_text():
            return "Switching units did not explain the fallback to available flow history"
        page.locator(f'[data-years="{spec["recover"]}"]').first.click()
        message = status.inner_text()
        if (not all(page.evaluate(counts)) or "Unemployed → Employed" not in message or
                "No data" in message or "all available data" in message or gap.inner_text()):
            return f"Recovered flow chart still reports missing observations: {message}"
    elif scenario == "initialWindow":
        button = page.locator(f'[data-years="{spec["years"]}"]').first
        snapshot = "[$('start').value,$('end').value,chart.data.labels,chart.data.datasets[0].data]"
        before = page.evaluate(snapshot)
        end = page.evaluate("selected.map(id=>data.series.find(s=>s.id===id).through).sort().at(-1)")
        start = str(int(end[:4])-int(spec["years"]))+end[4:]
        if button.get_attribute("aria-pressed")!="true" or before[:2]!=[start,end]:
            return f"Initial labor window {before[:2]} should be {[start,end]}"
        button.click()
        if page.evaluate(snapshot)!=before:
            return "Reapplying the active labor window changed the dates or plotted observations"
    elif scenario == "keyboard":
        for control, expected in spec["controls"].items():
            field = measure_control(page,control)
            field.focus()
            for key, value in zip(("ArrowDown","ArrowUp" if control=="flow-measure" else "ArrowDown"), expected):
                page.keyboard.press(key)
                ready()
                if field.input_value()!=value or not field.evaluate("el=>el===document.activeElement"):
                    return f"{control} lost focus or failed to select {value} with {key}"
    elif scenario == "summary":
        for key in ("measure", "compare", "within"):
            choose("labor-"+key, spec[key])
        message = status.inner_text()
        if (len(message)>spec["maxChars"] or not all(word in message.lower() for word in
                ("employment", "women", "education", "25+")) or
                len(page.evaluate(counts))!=4 or not all(page.evaluate(counts)) or
                not page.locator("#labor-adjustment").is_visible()):
            return f"Expected a concise education summary and visible adjustment notice: {message}"
    elif scenario == "limit":
        grid = page.locator("#flow-grid")
        count = page.locator("#flow-count")
        if grid.locator("button").count()!=9 or count.inner_text()!=spec["first"]:
            return "Distinguish the nine flow choices from the five simultaneous selections"
        for code in ("EU","NU","UU","EN","NN"):
            grid.locator(f'[data-flow="{code}"]').click()
            ready()
        if (count.inner_text()!=spec["last"] or grid.locator('[aria-pressed="true"]').count()!=5 or
                "up to five" not in page.locator("#flow-status").inner_text()):
            return "The flow count or limit feedback disagrees with the five active flows"
    else:
        raise ValueError(f"Unknown labor review scenario {scenario}")


def check_export_link_restore(page, spec):
    genie = page.url.split("?")[0]
    page.goto(genie.rsplit("/", 1)[0] + "/" + spec["dashboard"], wait_until="domcontentloaded")
    page.wait_for_selector("#heatmap-body .heatmap-row:not([inert])")
    page.locator("#heat-filters summary").click()
    page.select_option("#heatmap-rate", spec["rate"])
    page.locator("#heat-filters .filter-done").click()
    panel = "definition-heatmap-" + spec["link"]
    page.locator(f'[aria-controls="{panel}"]').click()
    page.locator("#" + panel).get_by_role("link", name="Open in Chart Genie", exact=True).click()
    page.wait_for_url("**/chart-genie.html?**", wait_until="domcontentloaded")

    def loaded():
        page.wait_for_selector("body:not([data-chart-loading])", timeout=20_000)
        page.evaluate("() => initialReleaseCheck")

    def linked(key, rate):
        loaded()
        return check_result(page.evaluate(SNAPSHOT, None), {"series":[key], "plottedRates":{key:rate}})

    if issue := linked(spec["link"], spec["rate"]):
        return "Incoming dashboard link: " + issue
    page.locator("#menu-interactive summary").click()
    button = page.locator(f'button[data-preset="{spec["edit"]}"]')
    expand_chart_topic(page, button)
    button.click()
    page.wait_for_function("() => !!briefingView && !$('chart-command').readOnly")
    if spec["edit"] == "trend":
        page.select_option("#trend-category", "pce-components")
        page.wait_for_function("() => !$('trend-category').disabled && briefingView.command.family==='pce'")
    elif not page.locator("#oil-months").is_visible():
        return "WTI controls missing after following link"
    capture = "() => [briefingView?.command, briefingView?.model.title, chart.data.datasets.map(d=>d.data)]"
    edited = page.evaluate(capture)
    page.reload(wait_until="domcontentloaded")
    loaded()
    if page.evaluate(capture) != edited:
        return "Reload replaced the edited chart with the original link"
    if page.evaluate("['series','rate'].some(key=>new URLSearchParams(location.search).has(key))"):
        return "Edited chart still advertises an old series or rate"
    # A second incoming link must win over the tab's saved view, without
    # overwriting the previous history entry when the user goes Back.
    page.goto(genie + f'?series={spec["next"]}&rate={spec["nextRate"]}', wait_until="domcontentloaded")
    if issue := linked(spec["next"], spec["nextRate"]):
        return "New link lost to saved chart: " + issue
    page.go_back(wait_until="domcontentloaded")
    loaded()
    if page.evaluate(capture) != edited:
        return "Back lost the edited chart"
    page.go_forward(wait_until="domcontentloaded")
    if issue := linked(spec["next"], spec["nextRate"]):
        return "Forward lost the new link: " + issue


def check_export_png_file(page, stem, share=False):
    filename = "chart-genie-" + stem + ".png"
    with page.expect_download() as download:
        click_chart_action(page, "#png")
    png = download.value
    if png.suggested_filename != filename:
        return f"Expected {filename}, downloaded {png.suggested_filename}"
    with png.path().open("rb") as stream:
        if stream.read(8) != b"\x89PNG\r\n\x1a\n":
            return "Missing PNG signature"
    if share:
        # Inspect the real outgoing file locally. Never open an OS share target.
        page.evaluate("""() => {
            Object.defineProperty(navigator,"canShare",{configurable:true,value:()=>true});
            Object.defineProperty(navigator,"share",{configurable:true,value:async ({files:[f]})=>{
                window.exportReviewFile=[f.name,f.type,f.size>1000];
            }});
        }""")
        try:
            click_chart_action(page, "#share")
            page.wait_for_function("() => !!window.exportReviewFile")
            if page.evaluate("window.exportReviewFile") != [filename,"image/png",True]:
                return "Share PNG did not use the saved chart filename"
        finally:
            page.evaluate("delete navigator.share; delete navigator.canShare; delete window.exportReviewFile")


def check_export_review(page, spec):
    if "addCurve" in spec:
        page.locator("#curve-add-date").click()
        page.locator("#curve-dates input").last.fill(spec["addCurve"])
        page.wait_for_function("treasuryCurveChart.curveDates.length===2")
        return check_export_png_file(page, spec["stem"], spec["share"])
    if "link" in spec:
        return check_export_link_restore(page, spec)
    if "oil" in spec:
        menus = page.locator("#oil-months select")
        dates = menus.evaluate_all("menus=>menus.map(m=>m.value)")
        if issue := check_export_png_file(page, f"wti-futures-{min(dates)}-to-{max(dates)}", spec.get("share")):
            return issue
        keep_latest_oil_month(page)
        latest = menus.first.input_value()
        if issue := check_export_png_file(page, "wti-futures-" + latest, spec.get("share")):
            return issue
        if dates := spec.get("compare"):
            page.locator("#oil-months").get_by_role("button", name="+ Add month").click()
            page.wait_for_function("chart.data.datasets.length===2")
            for i, date in enumerate(dates):
                menus.nth(i).select_option(date)
                page.wait_for_function("([i,d])=>briefingView.model.curves[i].asOf===d", arg=[i,date])
            return check_export_png_file(page, f"wti-futures-{min(dates)}-to-{max(dates)}", spec.get("share"))
        return None
    with page.expect_download() as download:
        click_chart_action(page, "#csv")
    exported = download.value
    if exported.suggested_filename != "chart-genie-" + spec["stem"] + ".csv":
        return "Incorrect Horizon filename: " + exported.suggested_filename
    with exported.path().open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.reader(stream))
    model = page.evaluate("briefingView.model")
    if coverage := spec.get("coverage"):
        if "Partial benchmark" not in model["subtitle"] or [row[-1] for row in rows] != [
                "Benchmark coverage (monthly y/y rates)", *coverage]:
            return f"Horizon CSV lost the partial benchmark coverage: {rows[0]}"
        rows = [row[:-1] for row in rows]
    if rows[0] != ["Measure","Observation month","Category",*model["labels"]] or len(rows) != len(model["groups"])+1:
        return "Horizon CSV header or row count differs from the chart"
    for row, group in zip(rows[1:], model["groups"]):
        label = group["label"]
        category = " ".join(label) if isinstance(label, list) else label
        if row[:3] != [spec["measure"],spec["month"],category] or row[3:] != list(map(str,group["values"])):
            return "Missing Horizon measure, month, category or chart readings"
    return check_export_png_file(page, spec["stem"])


def check_iterate_trends(page, spec):
    def select(value):
        page.locator("#waterfall-measure").select_option(value)
        page.wait_for_function("() => !$('waterfall-measure').disabled")

    if keys := spec.get("keyboard"):
        control, last, previous = keys
        menu = page.locator("#" + control)
        menu.focus()
        for key, value in (("End", last), ("ArrowUp", previous)):
            page.keyboard.press(key)
            page.wait_for_function("id => !$(id).disabled", arg=control)
            if menu.input_value() != value or not menu.evaluate("el => el === document.activeElement"):
                return f"{control} lost keyboard focus or failed to select {value} with {key}"

    for value, expected in spec.get("credits", []):
        if page.locator("#waterfall-measure").input_value() != value:
            select(value)
        details = page.locator("details.sources")
        if not details.evaluate("el => el.open"):
            details.locator("summary").click()
        credits = details.inner_text()
        other = "BLS CPI" if expected == "BEA PCE" else "BEA PCE"
        if expected not in credits or other in credits or "Unemployment" in credits:
            return f"Wrong waterfall credits for {value}: {credits}"

    # Historical checks need fixed endpoints regardless of the rolling one-year default.
    if initial := spec.get("initialDates"):
        if error := page.evaluate(SNAPSHOT, initial)["error"]:
            return error
    for request, start, end, *error in spec.get("dates", []):
        reply = page.evaluate(SNAPSHOT, request)
        if (error[0] not in (reply["error"] or "") if error else reply["error"]):
            return f"Unexpected waterfall response to {request}: {reply['error']}"
        if not page.evaluate("""([start,end]) => {
            const {model,command}=briefingView;
            return model.from===start && model.to===end && command.from===start && command.to===end &&
                $("waterfall-from").value===start && $("waterfall-to").value===end &&
                chart.data.labels[0]===model.dateLabels[start] && chart.data.labels.at(-1)===model.dateLabels[end];
        }""", [start, end]):
            return f"Waterfall dates and labels should show {start} to {end} after {request}"

    if stem := spec.get("export"):
        select("cpi-core")
        for request in ("through July 2024", "title the chart Price changes"):
            if error := page.evaluate(SNAPSHOT, request)["error"]:
                return error
        with page.expect_download() as download:
            click_chart_action(page, "#csv")
        file = download.value
        if file.suggested_filename != f"chart-genie-{stem}.csv":
            return f"Incorrect waterfall filename: {file.suggested_filename}"
        with file.path().open(encoding="utf-8-sig", newline="") as stream:
            rows = list(csv.reader(stream))
        if rows[0][1:3] != ["2022-06", "2024-07"] or "Core CPI" not in rows[1][0]:
            return "Waterfall CSV lost the edited months or measure"
        return check_export_png_file(page, stem, share=True)


def check_review_horizon(page, spec):
    def choose(control, value):
        page.locator("#" + control).select_option(value)
        page.wait_for_function("id => !document.getElementById(id).disabled", arg=control)

    def submit():
        reveal_command_box(page)
        field = page.locator("#chart-command")
        previous = page.locator(".command-result").first.text_content()
        field.fill(spec["command"])
        field.press("Enter")
        # The field unlocks between parsing and submission. Wait for the reply as well.
        page.wait_for_function("""previous => {
            const reply=document.querySelector(".command-result").textContent;
            return !$("chart-command").readOnly && reply && reply!==previous;
        }""", arg=previous, timeout=20000)

    def credits():
        details = page.locator("details.sources")
        if not details.evaluate("el => el.open"):
            details.locator("summary").click()
        return details.inner_text()

    mode = spec["mode"]
    if mode in ("convert", "unavailable"):
        choose("trend-category", spec["category"])
        before = page.locator("#briefing-title").inner_text()
        submit()
        if mode == "unavailable":
            if (not page.locator("#briefing-title").is_visible() or
                    page.locator("#briefing-title").inner_text() != before or
                    "supercore" not in page.locator(".command-result").first.inner_text().lower()):
                return "Unavailable CPI conversion must explain supercore and preserve the horizon chart"
        elif not page.evaluate("""({ids,rate}) => !briefingView && chart.data.datasets.length===ids.length &&
            chart.data.datasets.every((d,i)=>d.seriesId===ids[i] && d.economicRate===rate &&
              d.data.some(Number.isFinite) && d.data.every((v,j)=>!Number.isFinite(v) ||
                v===seriesWithIds([ids[i]])[0].rates[rate][data.dates.indexOf(chart.data.labels[j])]))""", spec):
            return "Monthly rates must use the three visible PCE categories"
        else:
            click_chart_history(page)
            page.wait_for_function("!!briefingView && !$('trend-category').disabled")
            if page.locator("#briefing-title").inner_text() != before:
                return "Undo lost the converted horizon categories"
    elif mode == "sources":
        for category in spec["categories"]:
            choose("trend-category", category)
            text = credits()
            right, wrong = ("BEA", "BLS") if category.startswith("pce") else ("BLS", "BEA")
            if right not in text or wrong in text or "benchmark" not in text.lower():
                return f"Wrong horizon source or missing benchmark note for {category}: {text}"
            if "components" in category:
                denominator = spec["denominators"][category]
                if denominator not in text or "shares" not in text.lower():
                    return f"Missing share denominator for {category}: {text}"
                if category == "components":
                    year = page.evaluate("Number(briefingView.model.date.slice(0,4))-1")
                    if f"December {year}" not in text:
                        return f"Wrong CPI weight vintage: {text}"
    elif mode == "oil":
        text = credits()
        if "EIA" not in text or "NYMEX" not in text or any(s in text for s in ("BLS", "BEA", "Unemployment", "PCE")):
            return f"WTI retained previous credits: {text}"
    elif mode == "stackSources":
        for family, right, wrong in [("PCE", "BEA", "BLS"), ("CPI", "BLS", "BEA"), ("PCE", "BEA", "BLS")]:
            choose("contribution-index", family)
            text = credits()
            if right not in text or wrong in text or "Unemployment" in text:
                return f"Wrong stacked {family} source: {text}"
    elif mode == "comparison":
        choose("contribution-index", "CPI")
        choose("contribution-basket", "Core")
        submit()
        if not page.evaluate("selected.includes('core') && selected.includes('timing_cpicore_total')"):
            return "Could not add the Core PCE comparison to Core CPI"
        if spec.get("removeTotal"):
            open_series_controls(page)
            page.locator('#legend .remove-series[title*="12-month"]').first.click()
            page.wait_for_function("!selected.includes('timing_cpicore_total') && selected.includes('core')")
            choose("contribution-index", "PCE")
            if not page.evaluate("""() => {
                const ds=chart.data.datasets;
                return ds.length===5 && ds.filter(d=>d.stack==="contributions").length===4 &&
                    ds.some(d=>d.seriesId==="core" && d.type==="line" && d.economicRate==="year" &&
                        d.data.some(Number.isFinite)) && !selected.includes("timing_core_total");
            }"""):
                return "Switching to PCE dropped the annual comparison despite the removed timing total"
            return
        choose("contribution-index", "PCE")
        if not page.evaluate("""keep => {
            const ds=chart.data.datasets, lines=ds.filter(d=>d.type==='line');
            return ds.length===(keep?6:5) && lines.length===(keep?2:1) &&
                lines.some(d=>d.seriesId==='timing_core_total') && selected.includes('core')===keep &&
                (!keep || lines.some(d=>d.seriesId==='core' && d.economicRate==='monthly'));
        }""", spec["keep"]):
            return "Keep a distinct monthly comparison and remove a redundant 12-month rate"
    elif mode == "key":
        submit()
        key = page.locator("#timing-key")
        if (not key.is_visible() or "Months 1–3 are most recent" not in key.inner_text() or
                not page.evaluate("selected.includes('core_cpi') && document.documentElement.scrollWidth<=innerWidth+1")):
            return "Stack orientation must remain visible after edits and fit the viewport"
    else:
        return f"Unknown horizon check {mode}"


def check_iterate_breadth(page, scenario):
    if scenario == "thresholds":
        def check(basket, weight, cuts):
            return page.evaluate("""([basket,weight,cuts])=>{
                const lines=chart.data.datasets;
                return !$("inflation-bands").hidden && $("band-index").value===basket &&
                    $("band-weight").value===weight && $("band-view").value==="above" &&
                    $("band-cut").value===cuts.join(",") && lines.length===cuts.length &&
                    document.documentElement.scrollWidth<=innerWidth+1 &&
                    lines.every((line,j)=>{
                        const id="above_"+basket+"_"+weight+"_"+cuts[j];
                        const values=data.series.find(s=>s.id===id).rates.reported;
                        return line.type==="line" && line.seriesId===id && line.data.some(Number.isFinite) &&
                            line.data.every((v,i)=>v===values[data.dates.indexOf(chart.data.labels[i])] &&
                                (j===0 || v==null || v<=lines[j-1].data[i]));
                    });
            }""", [basket, weight, cuts])
        cuts = [1, 2, 3, 4, 5, 6]
        if not check("core_pce", "equal", cuts):
            return "Core PCE shares should decline across the six thresholds"
        for key, value in [("index", "core_cpi"), ("weight", "weighted"), ("cut", "5"),
                           ("cut", "1,2,3,4,5,6"), ("view", "bands"), ("view", "above")]:
            page.select_option("#band-"+key, value)
            page.wait_for_function("!$('band-cut').disabled")
            if value == "bands":
                if not page.locator("#band-cut-control").is_hidden():
                    return "The cutoff selector belongs only to the share view"
            elif not check("core_cpi", "equal" if key=="index" else "weighted", [5] if value=="5" else cuts):
                return "Incorrect category share after changing " + key
        return
    if scenario != "allDates":
        return f"Unknown breadth check {scenario}"
    all_dates = page.locator('[data-years="all"]').first
    all_dates.click()
    for rate, command in (("reported", None), ("monthly", "monthly"), ("reported", "year over year"),
                          ("monthly", None), ("reported", None)):
        if command:
            page.evaluate(SNAPSHOT, command)
        elif page.evaluate("chart.data.datasets[0].economicRate") != rate:
            edit_inflation_rate(page, rate)
        if not page.evaluate("""rate=>{
            const d=chart.data.datasets[0], labels=chart.data.labels;
            const values=data.series.find(s=>s.id==="above_cpi_weighted_6").rates[rate];
            const first=data.dates[values.findIndex(Number.isFinite)];
            return d.seriesId==="above_cpi_weighted_6" && d.economicRate===rate &&
                $('start').value===first && labels[0]===first && Number.isFinite(d.data[0]) &&
                $('inflation-coverage').hidden && document.querySelector('[data-years="all"][aria-pressed="true"]');
        }""", rate):
            return f"All dates did not show the full {rate} share history"
    page.locator('[data-years="3"]').first.click()
    dates = page.evaluate("chart.data.labels.slice()")
    edit_inflation_rate(page, "monthly")
    if page.evaluate("chart.data.labels") != dates:
        return "Switching the share horizon replaced a three-year range"


def check_iterate_prices(page, spec):
    def change(field, value):
        page.locator("#contribution-"+field).select_option(value)
        page.wait_for_function("!$('contribution-index').disabled")

    def date(side, value):
        page.locator("#slider-"+side+"-button").click()
        picker = page.locator("#date-range-picker")
        picker.locator("select").select_option(value[:4])
        picker.locator('[data-month="'+value+'"]').click()

    scenario = spec["scenario"]
    if scenario == "partialBands":
        set_stack_average(page)
        page.evaluate(SNAPSHOT,spec["request"])
        for basket in spec["indices"]:
            expect(page.locator("#band-index")).to_be_visible()
            if page.locator("#band-index").input_value()!=basket:
                page.locator("#band-index").select_option(basket)
                page.wait_for_function("!$('band-index').disabled")
            expected = [f"bands_{basket}_weighted_{i}" for i in spec["keep"]]
            if not page.evaluate("""ids=>{
                const m=chart.data.stackAverage, bars=stackedChartDatasets();
                return m?.subtotal && m.rows.length===ids.length && bars.length===ids.length &&
                    ids.every(id=>bars.some(d=>d.seriesId===id)) && $("stack-show").checked &&
                    !$("band-note").textContent.includes("sum to published");
            }""",expected):
                return f"Partial {basket} breadth stack lost its selection or subtotal"
    elif scenario == "partialAverage" and spec.get("omit"):
        if "index" in spec:
            change("index",spec["index"])
        set_stack_average(page)
        click_chart_action(page, "#series-label-toggle")
        open_series_controls(page)
        page.locator('#legend .remove-series[title*="'+spec["omit"]+'"]').click()
        page.wait_for_function("selected.length===5")
        if spec.get("preserveStack") and not page.evaluate("""()=>{
            const m=chart.data.stackAverage;
            return m?.subtotal && m.rows.length===4 && stackedChartDatasets().length===4 && $("stack-show").checked;
        }"""):
            return "Removing one category lost the stack or average"
        for action, count in zip(("Undo","Redo"),spec.get("undoRedoRows",[])):
            click_chart_history(page,action)
            page.wait_for_function("""count=>!historyBusy && stackedChartDatasets().length===count &&
                chart.data.stackAverage?.rows.length===count && !!chart.data.stackAverage.subtotal===(count<5)""",arg=count)
        page.evaluate(SNAPSHOT, spec["request"])
        open_stack_options(page)
        expect(page.locator("#stack-notice")).to_be_visible()
        if not page.evaluate("""s=>{
            const m=chart.data.stackAverage, notice=$('stack-notice');
            if (m?.rows.length!==4 || notice.hidden || !notice.innerText.includes('selected categories')) return false;
            if (chart.width>=640) return true;
            const ctx=chart.ctx, fill=ctx.fillText, labels=[];
            ctx.fillText=function(t,...args){labels.push(t);return fill.call(this,t,...args)};
            try {chart.draw()} finally {ctx.fillText=fill}
            return ['latest','average'].every(k=>labels.includes(
                m.rows.reduce((sum,row)=>sum+row[k],0).toFixed(1).replace('-','−')+' '+s.units));
        }""", spec):
            return "A subset was presented as the full inflation rate"
        close_stack_options(page)
        change("basket","Core")
        if not page.evaluate("chart.data.stackAverage?.rows.length===3 && $('stack-notice').hidden"):
            return "The restored full stack still showed a subtotal"
    elif scenario == "comparisonRate":
        change("rate",spec["rate"])
        page.evaluate(SNAPSHOT,spec["comparison"])
        change("index", spec["index"])
        values = page.evaluate("""s=>chart.data.datasets.find(d=>d.seriesId===s.series &&
            d.economicRate===s.keepRate)?.data""",spec)
        if not values:
            return "The independent comparison was not plotted"
        change("basket",spec["basket"])
        if not page.evaluate("""([s,values])=>{
            const lines=chart.data.datasets.filter(d=>d.seriesId===s.series && d.type==='line');
            return lines.some(d=>d.economicRate===s.rate && !d.isAnalysis) &&
                lines.some(d=>d.economicRate===s.keepRate && JSON.stringify(d.data)===JSON.stringify(values));
        }""",[spec,values]):
            return "Switching to the comparison basket silently replaced the comparison rate"
        change("basket","Headline")
        if not page.evaluate("""([s,values])=>chart.data.datasets.some(d=>d.seriesId===s.series &&
                !d.isAnalysis && d.economicRate===s.keepRate && JSON.stringify(d.data)===JSON.stringify(values))""",
                [spec,values]):
            return "Switching back failed to restore the original comparison"
    if scenario == "timingWindow":
        date("start", spec["start"])
        date("end", spec["end"])
        change("index", spec["index"])
        change("basket", spec["basket"])
        if not page.evaluate("""s=>{
            const n=$('inflation-coverage');
            return $('start').value===s.start && $('end').value===s.end &&
                $('slider-start-label').textContent===month(s.start) &&
                $('slider-end-label').textContent===month(s.end) &&
                !n.hidden && n.innerText.includes(month(s.first)) && n.innerText.includes('Supercore CPI') &&
                chart.data.datasets.every(d=>!d.data.some(Number.isFinite));
        }""", spec):
            return "Timing switch silently changed the historical dates or omitted coverage"
        page.locator("#inflation-coverage button").click()
        if not page.evaluate("""s=>$('inflation-coverage').hidden && $('start').value===s.first &&
                chart.data.datasets.every(d=>d.data.some(Number.isFinite))""", spec):
            return "The available timing dates did not recover the selected breakdown"
        page.evaluate("async()=>await undoChartEdit()")
        change("index", "PCE")
        if not page.evaluate("""s=>$('inflation-coverage').hidden && $('start').value===s.start &&
                $('end').value===s.end && chart.data.datasets.every(d=>d.data.some(Number.isFinite))""", spec):
            return "The original period was not recovered when switching back to PCE"
    elif scenario == "timingSubset":
        open_series_controls(page)
        page.locator('#legend .remove-series[title*="Months '+spec["remove"]+'"]').click()
        page.wait_for_function("selected.length===4")
        for field,value in [("basket","Core"), ("index","CPI")]:
            change(field,value)
            if page.evaluate("selected.map(id=>id.split('_').at(-1))") != spec["expected"]:
                return "Timing switch reintroduced the removed horizon"
        open_series_controls(page)
        page.locator('#legend .remove-series[title*="12-month"]').click()
        page.wait_for_function("selected.length===3")
        change("basket","Headline")
        if page.evaluate("selected.map(id=>id.split('_').at(-1))") != spec["expected"][1:]:
            return "Timing switch reintroduced the removed total"


def check_iterate_jobs(page, spec):
    def ready():
        page.wait_for_function("!$('labor-measure').disabled && !$('flow-grid').disabled && !historyBusy")

    def choose(key, value):
        page.locator("#labor-" + key).select_option(value)
        ready()

    def flow(code):
        page.locator(f'#flow-grid [data-flow="{code}"]').click()
        ready()

    def state(code):
        page.locator(f'#labor-states input[value="{code}"]').click()
        ready()

    def set_dates():
        for side, month in (("start", spec["from"]), ("end", spec["to"])):
            page.locator(f"#slider-{side}-button").click()
            page.locator("#range-year").select_option(month[:4])
            page.locator(f'#range-months [data-month="{month}"]').click()
            page.wait_for_function("([key,v])=>$(key).value===v", arg=[side,month])

    mode = spec["scenario"]
    if mode == "stateViewport":
        original = page.viewport_size
        try:
            width, height = spec["size"]
            page.set_viewport_size({"width": width, "height": height})
            choose("compare", "state")
            page.evaluate("window.scrollTo(0,0)")
            page.locator("#labor-states summary").click()
            page.wait_for_function("""() => {
                const panel=document.querySelector(".labor-state-panel").getBoundingClientRect();
                return panel.height>0 && panel.top>=0 && panel.bottom<=innerHeight+1;
            }""", timeout=4000)
            page.locator("#labor-states input[type=search]").fill("New York")
            state(spec["add"])
            page.locator("#labor-states button").click()
            if not page.evaluate("code => $('labor-states').codes.includes(code) && selected.length===3", spec["add"]):
                return "Phone state picker failed to apply the selection"
        finally:
            page.set_viewport_size(original)
    elif mode in ("lastState", "lastFlow"):
        if mode == "lastState":
            choose("compare", "state")
            page.locator("#labor-states summary").click()
            state(spec["remove"])
            page.locator("#labor-states button").click()
        else:
            flow(spec["extra"])
            page.locator("#legend .remove-series").last.click()
            ready()
        if (page.locator("#legend .remove-series:visible:enabled").count() or
                not page.evaluate("""code => selected.length===1 &&
                    ($('job-flows').hidden ? $('labor-states').codes : $('job-flows').codes).join()===code""", spec["remaining"])):
            return "Legend must honor the last selection required by the comparison controls"
    elif mode in ("stateEdits", "flowEdits"):
        if mode == "stateEdits":
            choose("compare", "state")
        page.evaluate(SNAPSHOT, spec["color"])
        if mode == "flowEdits":
            page.evaluate(SNAPSHOT, spec["overlay"])
        values = "chart.data.datasets.filter(d=>d.seriesId==="+repr(spec["id"])+").map(d=>[d.borderColor,d.data])"
        before = page.evaluate(values)
        if len(before)!=(2 if mode=="flowEdits" else 1) or before[0][0]!="#6974a0":
            return "Could not prepare comparison styling and analysis"
        if mode == "flowEdits":
            flow(spec["extra"])
        else:
            page.locator("#labor-states summary").click()
            state(spec["add"])
            page.locator("#labor-states button").click()
        if page.evaluate(values)!=before or page.evaluate("selected.length")!=(2 if mode=="flowEdits" else 3):
            return "Adding a comparison lost the existing line style, window or moving average"
    elif mode in ("gapUndo", "gapGuard"):
        if mode == "gapUndo":
            choose("compare", "race")
        set_dates()
        if mode == "gapUndo":
            page.locator("#legend .remove-series").first.click()
            click_chart_history(page)
            page.wait_for_function("!historyBusy && selected.length===4")
            if spec["missing"]+" · No data" not in page.locator("#legend").inner_text():
                return "Undo hid the unavailable demographic series warning"
        else:
            flow(spec["remaining"])
            text = page.locator("#flow-status").inner_text()
            if "No data" not in text or "last" not in text:
                return "The selection limit replaced the empty-window warning"
        page.locator('[data-years="1"]').first.click()
        if "No data" in page.locator("#legend").inner_text() or page.locator("#flow-status").inner_text():
            return "An available date window retained a gap warning"
    else:
        return f"Unknown jobs check {mode}"


def check_iterate_rates(page, spec):
    scenario = spec["scenario"]
    oil = page.locator("#oil-months select")
    date = page.locator("#path-date")
    if scenario.startswith("path") and scenario!="pathLabels":
        open_path_dates(page)
    focused = "el=>el===document.activeElement"

    def oil_ready():
        page.wait_for_function("!$('oil-months').inert")

    def set_date(value):
        date.fill(value)
        page.wait_for_function("!$('path-dates').inert")

    if scenario == "oilKeyboard":
        oil.first.select_option(spec["start"])
        oil_ready()
        oil.first.focus()
        for _ in range(2):
            page.keyboard.press("ArrowDown")
            oil_ready()
            if not oil.first.evaluate(focused):
                return "Changing a WTI month dropped keyboard focus"
        if page.evaluate("briefingView.model.date") != spec["through"]:
            return "Consecutive arrow keys did not reach the requested WTI observation"
        survivors = oil.evaluate_all("menus=>menus.map(m=>m.value)")
        page.locator("#oil-months > button").press("Enter")
        oil_ready()
        if oil.count()!=spec["afterRemove"]+1 or not oil.last.evaluate(focused):
            return "Adding a WTI month did not focus its picker"
        page.locator("#oil-months span button").last.press("Enter")
        oil_ready()
        if (oil.count()!=spec["afterRemove"] or not oil.last.evaluate(focused) or
                oil.evaluate_all("menus=>menus.map(m=>m.value)")!=survivors):
            return "Removing a month lost the surviving WTI picker"
    elif scenario == "pathKeyboard":
        set_date(spec["start"])
        date.blur()
        date.focus()
        # Chromium's en-US date control starts on the month. Move to the day.
        for key in ("ArrowRight","ArrowUp","ArrowUp"):
            page.keyboard.press(key)
        if not date.evaluate(focused) or date.input_value()!=spec["end"]:
            return "Keyboard edit lost the day segment before the second increment"
        page.keyboard.press("Enter")
        page.wait_for_function("!$('path-dates').inert")
        if page.evaluate("treasuryCurveChart.data.datasets[1].label")!=spec["end"]:
            return "Committed comparison does not match the entered date"
    elif scenario == "pathMixedEdit":
        set_date(spec["start"])
        date.blur()
        date.focus()
        page.keyboard.press("ArrowRight")
        page.keyboard.press("ArrowUp")
        date.click(position={"x":14,"y":12})
        page.locator("#treasury-curve").click(position={"x":3,"y":3})
        page.wait_for_function("!$('path-dates').inert")
        if (date.input_value()!=spec["end"] or
                page.evaluate("treasuryCurveChart.data.datasets[1].label")!=spec["end"]):
            return "Clicking inside a keyboard-edited comparison discarded its pending date"
    elif scenario == "pathLabels":
        toggle = page.locator("#path-labels")
        open_chart_menu(page,".control-menu:has(#path-labels)")
        toggle.press("Space")
        page.wait_for_function("!$('path-labels').disabled",timeout=20000)
        if (toggle.is_checked()!=spec["checked"] or not toggle.evaluate(focused)
                or not page.evaluate("treasuryCurveChart.options.plugins.legend.display")):
            return "Label lines lost keyboard focus or failed to show the legend"
        page.keyboard.press("Space")
        page.wait_for_function("!$('path-labels').disabled",timeout=20000)
        if not toggle.is_checked() or page.evaluate("treasuryCurveChart.options.plugins.legend.display"):
            return "The second Space did not restore the direct path labels"
    elif scenario in ("pathExit","pathStyle"):
        # Hold just the comparison download while the user interacts with the chart.
        page.evaluate("""fail=>{
            const load=presetFile;
            const gate=new Promise(resolve=>window.releasePath=resolve);
            presetFile=async name=>{
                if (name==="implied-path") {
                    presetFile=load;
                    window.waitingForComparison=true;
                    await gate;
                    if (fail) throw Error("Delayed comparison failed");
                }
                return load(name);
            };
        }""", spec["response"]=="failure")
        chart_state = """()=>[treasuryCurveChart.data.datasets[0].borderColor,
            treasuryCurveChart.data.datasets[1].label,chartUndoHistory.length]"""
        original,prior,depth = page.evaluate(chart_state)
        if command := spec.get("command"):
            reveal_command_box(page)
            field=page.locator("#chart-command")
            field.fill(command)
            field.press("Enter")
            page.wait_for_function("window.waitingForComparison && $('chart-command').readOnly")
        else:
            date.fill(spec["date"])
            page.wait_for_function("!!$('path-dates').pendingDates")
            page.evaluate("()=>{window.delayedPath=$('path-dates').pendingDates;}")
        if scenario=="pathStyle":
            page.locator('#path-styles [data-path-index="0"]').click()
            swatch=page.locator('dialog[open] .style-colors button[aria-pressed="false"]').first
            color=swatch.get_attribute("data-color")
            swatch.click()
            page.keyboard.press("Escape")
            if color==original or page.evaluate(chart_state)!=[color,prior,depth+1]:
                return "Editing the path color while a date loaded did not record one color change"
            if spec.get("openComparison"):
                page.locator('#path-styles [data-path-index="1"]').click()
            page.evaluate("async()=>{window.releasePath();await window.delayedPath;}")
            if spec.get("openComparison"):
                expect(page.locator("dialog[open] #chart-style-heading")).to_have_text(spec["date"])
                page.keyboard.press("Escape")
                expect(page.locator('#path-styles [data-path-index="1"]')).to_be_focused()
            if spec["response"]=="success":
                if page.evaluate(chart_state)!=[color,spec["date"],depth+2]:
                    return "A delayed Treasury date discarded the newer path color or its history"
                page.evaluate("()=>undoChartEdit()")
            if page.evaluate(chart_state)!=[color,prior,depth+1] or date.input_value()!=prior:
                return "A failed or undone Treasury date failed to preserve the independent color change"
            page.evaluate("()=>undoChartEdit()")
            if page.evaluate(chart_state)!=[original,prior,depth]:
                return "Undo did not restore the original Treasury path color and date"
            return
        if page.locator("#genie-ask").is_visible():
            page.locator("#genie-ask").click()
        else:
            page.locator("#treasury-curve-close").click()
        expect(page.locator("#chart")).to_be_visible()
        state = """()=>[document.querySelector('.command-result').textContent,
            sessionStorage.getItem(viewStorageKey),chartUndoHistory.length,chartRedoHistory.length]"""
        before = page.evaluate(state)
        page.evaluate("async()=>{window.releasePath();await window.delayedPath;}")
        if command:
            page.wait_for_function("!$('chart-command').readOnly")
        if page.is_visible("#treasury-curve") or not page.is_visible("#chart") or page.evaluate(state)!=before:
            return "A delayed Treasury comparison changed the chart, feedback or history after closing"
    elif scenario in ("pathRetry","oilRetry"):
        if scenario=="oilRetry":
            keep_latest_oil_month(page)
            page.locator("#oil-months > button").click()
            oil_ready()
            oil.last.select_option(spec["date"])
            oil_ready()
            read = "briefingView?.model.curves.map(c=>c.asOf)"
        else:
            set_date(spec["date"])
            read = "treasuryCurveChart?.data.datasets.filter(d=>!d.pathMarker).map(d=>d.label)"
        before = page.evaluate(read)
        if len(before)!=(3 if scenario=="pathRetry" else 2) or before[1]!=spec["date"]:
            return "The requested market comparison was not ready before reload"
        asset = "**/assets/"+spec["asset"]+"*"
        def block(route):
            route.abort()
        page.route(asset,block)
        try:
            page.reload(wait_until="domcontentloaded")
            page.wait_for_selector("body:not([data-chart-loading])",timeout=25000)
            notice=page.locator(".command-result").inner_text()
        finally:
            page.unroute(asset,block)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])",timeout=25000)
        if spec["expected"] not in notice or "reload" not in notice.lower() or page.evaluate(read)!=before:
            return "A failed restore erased the comparison or failed to explain recovery for "+spec["expected"]
    else:
        raise ValueError("Unknown market interaction "+scenario)


def open_chart_menu(page, selector):
    menu = page.locator(selector)
    if not menu.evaluate("el=>el.open"):
        menu.locator("summary").click()
    expect(menu.locator(".control-panel")).to_be_visible()
    return menu


def open_stack_options(page):
    menu = open_chart_menu(page, "#chart-options")
    expect(menu.locator("#stack-show")).to_be_visible()


def close_stack_options(page):
    menu = page.locator("#chart-options[open]:has(#stack-show)")
    if menu.count():
        menu.locator("summary").click()
        expect(page.locator("#stack-show")).to_be_hidden()


def set_stack_average(page, checked=True):
    open_stack_options(page)
    page.locator("#stack-show").set_checked(checked)
    expect(page.locator("#stack-dates")).to_be_visible(visible=checked)
    close_stack_options(page)


def open_chart_history(page):
    if page.viewport_size["width"] <= 640:
        return open_chart_menu(page, ".control-menu:has(.chart-history)")


def click_chart_history(page, action="Undo"):
    menu = open_chart_history(page)
    page.get_by_role("button", name=f"{action} chart edit", exact=True).click()
    if menu:
        expect(menu.locator(".control-panel")).to_be_hidden()


def click_chart_action(page, selector):
    settings = selector in ("#recessions", "#series-label-toggle", "#curve-labels", "#path-labels", "#oil-labels")
    if settings and page.locator(selector).is_visible():
        page.locator(selector).click()
        return
    menu = open_chart_menu(page, ".control-menu:has("+selector+")" if settings else "#chart-export")
    page.locator(selector).click()
    if menu.evaluate("el=>el.open"):
        menu.locator("summary").click()


def check_release_fallback(page):
    # Reproduce a rollout with a missing immutable URL and a stale mirror.
    # The temporary routes only cover this synthetic catalog.
    import hashlib
    payload = json.dumps({"browser_schema":1,"version":"fixture","dates":["2020-01"],
                          "series":[{"id":"fixture"}]})
    digest = hashlib.sha256(payload.encode()).hexdigest()[:24]
    asset = f"assets/data/{digest}.json"
    original, mirror = "**/"+asset+"*", "**/assets/catalog.json?v="+digest+"*"
    attempts = []
    def unavailable(route):
        route.fulfill(status=404)
    def respond(route):
        attempts.append(route.request.url)
        route.fulfill(content_type="application/json",body=payload if "retry=" in attempts[-1] else "{}")
    page.route(original,unavailable)
    page.route(mirror,respond)
    try:
        result=page.evaluate("""async asset=>{
            const catalog=await DashboardData.load({browser_schema:1,browser_data:asset,version:'fixture'},'',[]);
            return catalog.series[0].id;
        }""",asset)
        if result!="fixture" or len(set(attempts))<2:
            return "Catalog recovery did not request a fresh copy after the stale response"
    finally:
        page.unroute(original,unavailable)
        page.unroute(mirror,respond)


def check_expectation_heading(page):
    title = page.locator("#briefing-title")
    if page.viewport_size["width"]<=640:
        expect(page.locator("#mobile-chart-title")).to_have_text(title.text_content())
        expect(title).to_be_hidden()
        expect(page.locator(".command-result")).not_to_have_text(re.compile("^Inflation expectations ·"))
    else:
        expect(title).to_be_visible()
    expect(page.locator("#briefing-subtitle")).to_be_visible()


def check_calculator_resume(page, tool):
    if tool=="date":
        page.select_option("#tr-frequency","quarter")
        page.select_option("#tr-compare","stars")
        page.select_option("#tr-date",index=2)
        page.locator(".tr-method summary").click()
        page.select_option("#tr-calc-q",index=3)
        selectors = ["#tr-date","#tr-calc-q"]
        rates = page.locator("[data-pick]").all_text_contents()
    elif tool=="quarterly":
        page.locator("#g0").fill("1.7")
        page.locator("#apply").click()
        expect(page.locator("#quarterly")).to_have_attribute("aria-pressed","true")
        selectors = ["#ok-coefficient","#ok-horizon"]
    elif tool=="breakdown":
        page.locator("#cp-settings summary").click()
        page.locator("#cp-value-0").fill("-1.2")
        page.locator("#cp-value-0").blur()
        page.locator("#cp-break summary").click()
        selectors = ["#cp-measure","#cp-horizon","#cp-value-0"]
    else:
        page.select_option("#qi-method","target")
        page.locator("#qi-show-references").click()
        selectors = ["#qi-method","#qi-target"]
    before = [page.locator(q).input_value() for q in selectors]
    page.locator("#menu-interactive summary").click()
    expect(page.locator("#expectations-month")).to_be_visible()
    check_expectation_heading(page)
    page.locator("#menu-calculators summary").click()
    for q,value in zip(selectors,before):
        expect(page.locator(q)).to_be_visible()
        expect(page.locator(q)).to_have_value(value)
    if tool=="date":
        expect(page.locator("[data-pick]")).to_have_text(rates)
    elif tool=="quarterly":
        expect(page.locator("#quarterly")).to_have_attribute("aria-pressed","true")
        page.locator("#yearly").click()
        expect(page.locator("#g0")).to_have_value("1.7")
    elif tool=="breakdown":
        expect(page.locator("#cp-break")).to_have_attribute("open","")
    else:
        expect(page.locator("#qi-show-references")).to_have_attribute("aria-expanded","true")


def check_quarter_end_edit(page, spec):
    page.locator('[data-years="5"]').click()
    click_chart_history(page)
    page.wait_for_function("!historyBusy")
    if page.viewport_size["width"] <= 640:
        page.locator("#slider-end-button").click()
        page.keyboard.press("ArrowLeft")
        page.keyboard.press("Enter")
    else:
        page.locator("#slider-end").press("ArrowLeft")
    page.wait_for_function("!sliderDrawPending")
    expect(page.locator("#end")).to_have_value(spec["end"])
    page.locator("#legend .remove-series").last.click()
    expect(page.locator("#slider-start-label")).to_have_text("Jan 2023")
    expect(page.locator("#start")).to_have_value(spec["monthlyStart"])
    expect(page.locator("#end")).to_have_value(spec["end"])


def check_range_focus(page, date):
    original = page.viewport_size
    try:
        page.locator("#slider-end-button").click()
        current = page.locator(f'#range-months [value="{date}"]')
        expect(current).to_be_focused()
        page.set_viewport_size({**original, "height": 180})
        page.wait_for_function("$('date-range-picker').offsetHeight <= 180")
        expect(current).to_be_in_viewport(ratio=1, timeout=1500)
        page.keyboard.press("ArrowLeft")
        expect(page.locator("#range-months :focus")).to_be_in_viewport(ratio=1, timeout=1500)
    finally:
        page.keyboard.press("Escape")
        page.set_viewport_size(original)


def check_date_history_keys(page, check_mobile_trigger):
    page.locator("#slider-end-button").click()
    prev, nxt = page.locator("#range-year-prev"), page.locator("#range-year-next")
    prev.press("Enter")
    nxt.press("Enter")
    expect(nxt).to_be_disabled()
    expect(page.locator("#range-year")).to_be_focused()
    page.keyboard.press("Escape")
    page.locator('.presets [data-years="5"]').click()
    for action,other in (("undo","redo"),("redo","undo")):
        button=page.locator("#chart-"+action)
        expect(button).to_be_enabled()
        mobile = check_mobile_trigger and page.viewport_size["width"]<=640
        for _ in range(4):
            if mobile:
                history = open_chart_history(page)
                expect(button).to_be_visible()
            button.focus()
            page.keyboard.down("Enter")
            page.wait_for_function("!historyBusy")
            if button.is_disabled():
                page.keyboard.down("Enter")
                page.wait_for_function("!historyBusy")
            page.keyboard.up("Enter")
            if button.is_disabled():
                break
        expect(button).to_be_disabled()
        if mobile:
            expect(history.locator(".control-panel")).to_be_hidden()
            expect(history.locator("summary")).to_be_focused()
            open_chart_history(page)
            expect(page.locator("#chart-"+other)).to_be_enabled()
            page.keyboard.press("Escape")
        else:
            expect(page.locator("#chart-"+other)).to_be_focused()
    expect(page.locator('.presets [data-years="5"]')).to_have_attribute("aria-pressed","true")


def check_path_color_drag(page):
    read="() => [chartUndoHistory.length,treasuryCurveChart.data.datasets[0].borderColor]"
    depth, color=page.evaluate(read)
    page.locator('#path-styles [data-path-index="0"]').click()
    slider=page.locator("dialog[open] .style-color-hue")
    slider.scroll_into_view_if_needed()
    r=slider.bounding_box()
    page.mouse.move(r["x"]+r["width"]*.15,r["y"]+r["height"]/2)
    page.mouse.down()
    page.mouse.move(r["x"]+r["width"]*.7,r["y"]+r["height"]/2,steps=8)
    page.mouse.up()
    page.keyboard.press("Escape")
    count,changed=page.evaluate(read)
    if count!=depth+1 or changed==color:
        return "A single hue drag should change the path color and create one undo step"
    click_chart_history(page)
    page.wait_for_function("!historyBusy")
    if page.evaluate(read)!=[depth,color]:
        return "Undo did not restore the starting path color"


def check_pending_chart_change(page, change):
    """Hold the data response even on a warm cache. Never use elapsed time as the success condition."""
    control, value = {
        "labor": ("labor-measure", "unemployment"),
        "inflation": ("contribution-index", "CPI"),
        "custom": ("basket-index", "cpi"),
        "flows": ("flow-measure", "count"),
        "trend": ("trend-category", "components"),
        "waterfall": ("waterfall-measure", "cpi-headline"),
        "breadth": ("band-index", "cpi"),
    }[change]
    labor = change in ("labor", "flows")
    if change == "flows":
        page.locator("#fd-history").click()
    def set_measure(choice):
        if change == "flows":
            page.locator(f'#flow-measure input[value="{choice}"]').check()
        else:
            page.select_option("#" + control, choice)
    field = page.locator("#flow-measure input:checked" if change == "flows" else "#" + control)
    initial = field.input_value()
    status = page.locator(".chart-commands .command-result")
    for action in ("fail", "complete", "switch"):
        previous = page.evaluate("[currentExportTitle(),chart.data.datasets.map(d=>d.label)]")
        page.evaluate("""({id, fail}) => {
            const owner = $(id);
            const handler = owner.onchange;
            window.historyFinished = false;
            owner.onchange = async function(event) {
                owner.onchange = handler;
                try { return await handler.call(owner,event); }
                finally { window.historyFinished = true; }
            };
            const original = DashboardData.ensure;
            // Exercise the cold-history path even when another test has primed the cache.
            const band = id==="band-index" && data.series.find(s=>s.id==="bands_cpi_weighted_0");
            const loaded = band && band.historyLoaded;
            if (band) band.historyLoaded=false;
            const gate = new Promise(resolve => window.releaseHistory = resolve);
            window.historyHeld = false;
            DashboardData.ensure = async (...args) => {
                DashboardData.ensure = original;
                if (band) band.historyLoaded=loaded;
                window.historyHeld = true;
                await gate;
                if (fail) throw new Error("Simulated unavailable chart history");
                return original(...args);
            };
            window.resetHistory = () => {
                if (band && !window.historyHeld) band.historyLoaded=loaded;
                DashboardData.ensure = original;
                window.releaseHistory();
            };
        }""", {"id": "labor-outcomes" if change=="labor" else control, "fail": action=="fail"})
        try:
            set_measure(value)
            page.wait_for_function("window.historyHeld", timeout=5000)
            for name in ("csv", "png", "share"):
                if page.locator("#"+name).is_enabled():
                    return "miss", "Export enabled during a measure change", [change, name]
            if action=="switch":
                open_genie_menu(page, page.locator("#menu-interactive"))
                key = "inflation" if labor else "labor-outcomes"
                chart = page.locator(f'button[data-preset="{key}"]')
                expand_chart_topic(page, chart)
                chart.click(timeout=5000)
                page.wait_for_function("!$('chart-command').readOnly", timeout=10000)
                if not page.evaluate("id => !$(id).hidden", "basket-control" if labor else "labor-outcomes"):
                    return "miss", "New chart did not open while previous data were pending", change
                expected = page.evaluate("[currentExportTitle(),chart.data.datasets.map(d=>d.label)]")
                caption = status.text_content()
                expect(page.locator("#csv")).to_be_enabled(timeout=3000)
        finally:
            page.evaluate("window.resetHistory()")
        page.wait_for_function("id => window.historyFinished && !$(id).disabled && !$('chart-command').readOnly",
                               arg=control,timeout=10000)
        actual = page.evaluate("[currentExportTitle(),chart.data.datasets.map(d=>d.label)]")
        if action=="switch":
            if actual != expected or status.text_content() != caption:
                return "miss", "A delayed request replaced a newer chart", change
            with page.expect_download(timeout=10000) as saved:
                click_chart_action(page, "#csv")
            with saved.value.path().open(encoding="utf-8-sig", newline="") as stream:
                rows = csv.reader(stream)
                columns, reading = next(rows, []), next(rows, [])
            stem, measure = (("pce-contributions-headline", "Headline PCE") if labor
                             else ("labor-lfp-sex", "Participation"))
            if (not saved.value.suggested_filename.startswith("chart-genie-"+stem+"-") or
                    len(columns)<2 or measure not in columns[1] or len(reading)!=len(columns)):
                return "miss", "CSV did not follow the new chart", [saved.value.suggested_filename, columns]
        elif action=="fail":
            if actual != previous or field.input_value() != initial:
                return "miss", "Failed request did not restore the prior measure and export", [change, actual]
        else:
            title = page.evaluate("currentExportTitle()")
            label = page.evaluate("chart.data.datasets[0].label")
            term = {"labor":"Unemployment","flows":"People"}.get(change,"CPI")
            if term not in title or field.input_value()!=value:
                return "miss", "Loaded measure and export title disagree", [value, title]
            if change in ("labor","inflation","custom") and term not in label:
                return "miss", "Loaded measure and export title disagree", [label, title]
            if change=="flows" and "Thousands of Persons" not in label:
                return "miss", "Flow chart kept the old units", label
        for name in ("csv", "png", "share"):
            expect(page.locator("#"+name)).to_be_enabled(timeout=3000)
        if action=="complete":
            set_measure(initial)
            page.wait_for_function("id => !$(id).disabled && !pendingChartLoad()",arg=control,timeout=10000)
    return "correct", None, None


def check_genie_navigation(page, case):
    section = case["checkGenieNavigation"]
    original = page.viewport_size
    mobile = original["width"] <= 640
    field = page.locator("#chart-command")
    if section == "finder":
        menu = page.locator("#menu-interactive")
        summary = menu.locator("summary")
        toggle = menu.locator('[aria-controls="topic-inflation"]')
        first = menu.locator('[data-preset="inflation"]')
        summary.press("Enter")
        page.keyboard.press("Tab")
        expect(menu.get_by_role("searchbox")).to_be_focused()
        page.keyboard.press("Tab")
        expect(toggle if mobile else first).to_be_focused()
        if case.get("checkEarlyBlur"):
            # A resize can hide and blur a topic before the media query callback.
            (toggle if mobile else first).evaluate("""button => window.addEventListener("resize", () => {
                if (!button.getClientRects().length) button.blur();
            }, {once:true})""")
        try:
            page.set_viewport_size({"width": 1280 if mobile else 390, "height": 800})
            expect(first if mobile else toggle).to_be_focused()
            page.keyboard.press("Escape")
            expect(menu).to_have_js_property("open", False)
            expect(summary).to_be_focused()
        finally:
            page.set_viewport_size(original)
        return

    panel = page.locator(".chart-commands")
    destination = page.locator("#mobile-chart-title" if section == "charts" else "#menu-calculators > summary")
    result = page.locator("#expectations-month" if section == "charts" else "#quarterly-inflation")
    field.fill(case["request"])
    field.press("Enter")
    expect(result).to_be_visible(timeout=PRESET_COMMAND_TIMEOUT_MS)
    expect(field).to_have_js_property("readOnly", False)
    expect(destination if mobile else field).to_be_focused()
    if not mobile:
        return
    expect(panel).to_have_attribute("data-mobile-section", section)
    if section == "charts":
        page.keyboard.press("Tab")
        options = panel.locator("details.control-menu:visible > summary")
        expect(options).to_be_focused()
        page.keyboard.press("Enter")
        # The two snapshot settings precede Edit in Genie in visual and keyboard order.
        settings = [page.locator("#" + name) for name in case["keyboardChartOptions"]]
        for control in settings:
            page.keyboard.press("Tab")
            expect(control).to_be_visible()
            expect(control).to_be_enabled()
            expect(control).to_be_focused()
        page.keyboard.press("Tab")
        expect(page.locator("#edit-in-genie")).to_be_focused()
        for control in reversed(settings):
            page.keyboard.press("Shift+Tab")
            expect(control).to_be_focused()
        for control in settings[1:]:
            page.keyboard.press("Tab")
            expect(control).to_be_focused()
        page.keyboard.press("Tab")
        expect(page.locator("#edit-in-genie")).to_be_focused()
        page.keyboard.press("Enter")
        expect(field).to_be_focused()
        field.fill(case["request"])
        field.press("Enter")
        expect(destination).to_be_focused(timeout=PRESET_COMMAND_TIMEOUT_MS)
    else:
        ask = page.locator("#genie-ask")
        ask.press("Enter")
        expect(field).to_be_visible()
        expect(ask).to_be_focused()
        if case.get("checkEarlyBlur"):
            # Some browsers drop focus on display:none before media query callbacks.
            ask.evaluate('''button => window.addEventListener("resize", () => {
                if (!button.getClientRects().length) button.blur();
            }, {once:true})''')
        try:
            page.set_viewport_size({"width": 1280, "height": 800})
            expect(field).to_be_focused()
            expect(ask).to_be_hidden()
        finally:
            page.set_viewport_size(original)
        expect(panel).to_have_attribute("data-mobile-section", "ask")
        destination.press("Enter")
        expect(result).to_be_visible()
        expect(destination).to_be_focused()


def run_case(page, case, url, *, live=False):
    if not case.get("appleDevice"):
        outcome = run_chart_case(page, case, url, live=live)
        if case.get("checkDirectInput") and not outcome[1]:
            calls = page.evaluate("window.inputSearches")
            if calls != 0:
                return "miss", "Expected a typed request without full series search", calls
        return outcome
    # Set device properties before the first chart registers its gestures.
    # A separate page prevents the emulation from affecting other cases.
    with page.context.new_page() as apple:
        apple.add_init_script("""{
            const phone = innerWidth <= 640;
            Object.defineProperties(navigator, {
                userAgent: {value: phone ? "Mozilla/5.0 (iPhone) Mobile Safari" : "Mozilla/5.0 (Macintosh) Safari"},
                platform: {value: phone ? "iPhone" : "MacIntel"},
                maxTouchPoints: {value: 5}
            });
        }""")
        return run_chart_case(apple, case, url, live=live)


def run_chart_case(page, case, url, *, live=False):
    # Pages redirects to the custom domain. Reset the chart on its actual
    # origin, including when the last case left only a derived series.
    if urlsplit(page.url).path.endswith("/chart-genie.html"):
        page.evaluate("""() => {
            // A pending calculator <details> toggle can save again between
            // clear() and navigation. Suspend saves on the outgoing page only.
            if (typeof restoringView === "boolean") restoringView = true;
            if (typeof rememberViewPreferences === "function")
                window.removeEventListener("pagehide", rememberViewPreferences);
            if (typeof saveHiddenChartView === "function")
                document.removeEventListener("visibilitychange", saveHiddenChartView);
            sessionStorage.clear();
            // A previous scenario can save an edited output gap, including via
            // a menu or another calculator. Preserve drafts only within a case.
            for (const key of Object.keys(localStorage)) {
                if (key.startsWith("eh.okun.")) localStorage.removeItem(key);
            }
        }""")
    if topic := case.get("openChartTopic"):
        url += ("&" if "?" in url else "?") + "topic=" + topic
    if case.get("openCyclicalLink"):
        url += ("&" if "?" in url else "?") + "chart=cyclical-pce"
    open_chart(page, url, live=live)
    if case.get("toolButton")=="GDP forecasts":
        # Assert the dated label even when a new Fed release rolls in.
        release=page.evaluate("JSON.parse($('okun-sep').textContent).date")
        label=datetime.fromisoformat(release).strftime("Fed SEP %b %Y")
        def dated(labels):
            return [label if name=="Fed SEP (latest)" else name for name in labels]
        case={**case,"result":{**case["result"],"projectionVintages":dated(case["result"]["projectionVintages"])}}
        if hover:=case.get("checkMobileHover"):
            case["checkMobileHover"]={**hover,"labels":dated(hover["labels"])}
    if case.get("checkDirectInput"):
        # Observe genuine form submissions, leaving the actual search and its timing intact.
        page.evaluate("""() => {
            window.inputSearches = null;
            document.getElementById("chart-command").form.addEventListener("submit", () => {
                const prepare = window.prepareChartRequests;
                window.inputSearches = 0;
                window.prepareChartRequests = (...args) => {
                    window.inputSearches++;
                    return prepare(...args);
                };
            }, {capture:true, once:true});
        }""")
    if case.get("retiredCalculation"):
        page.evaluate("""() => {
            restoringView=true;
            window.removeEventListener("pagehide",rememberViewPreferences);
            document.removeEventListener("visibilitychange",saveHiddenChartView);
            const line={kind:"relativeTrailing",years:10,ids:["retired_gdp"],label:"Retired GDP"};
            const raw=JSON.stringify({schema:1,selected:[],analysis:[line]});
            sessionStorage.setItem(viewStorageKey,raw);
            if (linkedEntry) sessionStorage.setItem(viewStorageKey+":"+linkedEntry,raw);
        }""")
        open_chart(page, url, live=live)
        if not page.evaluate("""() => savedView?.analysis?.[0]?.ids[0]==="retired_gdp" &&
                !chartAnalysis.length && selected.join(",")==="headline,core" """):
            return "miss", "Retired calculation did not restore defaults", case["request"]
    if topic:
        menu = page.locator("#menu-interactive")
        expect(menu).to_have_js_property("open", True)
        linked = menu.locator(".chart-topic[data-linked]")
        expect(linked.locator(".topic-charts")).to_have_id("topic-" + topic)
        if page.evaluate("matchMedia('(max-width: 660px), (max-width: 960px) and (max-height: 500px) and (pointer: coarse)').matches"):
            expect(menu.locator(".topic-charts:visible")).to_have_count(1)
        else:
            expect(menu.locator(".chart-topic h3:visible")).to_have_text(case["desktopChartTopics"])
            expect(menu.locator(".topic-charts:visible")).to_have_count(len(case["desktopChartTopics"]))
            if not linked.evaluate("""group => {
                const highlight = getComputedStyle(group).backgroundColor;
                return highlight !== "rgba(0, 0, 0, 0)" && [...group.parentElement.children].every(
                    other => other === group || getComputedStyle(other).backgroundColor !== highlight);
            }"""):
                return "miss", "Expected only the originating chart topic to be highlighted", topic
        expect(menu.locator("#topic-" + topic).get_by_role("button", name=case["toolButton"], exact=True)).to_be_visible()
        if preset := case.get("checkTopicReload"):
            menu.locator(f'[data-preset="{preset}"]').click()
            page.wait_for_function("() => !$('chart-command').readOnly && !$('menu-interactive').open")
            page.wait_for_function("() => !new URL(location.href).searchParams.has('topic')", timeout=5000)
            # A second dashboard link can replace the tab's general saved chart.
            # The chart under this history entry must survive independently.
            original = page.evaluate("selected")
            page.reload(wait_until="domcontentloaded")
            page.wait_for_function("typeof initialReleaseCheck !== 'undefined'")
            page.evaluate("async () => { await initialReleaseCheck; }")
            if not page.evaluate("""([ids, key]) => {
                const entry = history.state?.chartGenieEntry;
                const saved = entry && JSON.parse(sessionStorage.getItem(viewStorageKey + ":" + entry));
                return saved?.selected.join()===ids.join() && selected.join()===ids.join() &&
                    (key==="inflation" ? stackedChartDatasets().length===5 :
                     key==="gdp" ? selected.includes("real_gdp") && stackedChartDatasets().length===4 : !$('job-flows').hidden);
            }""", [original, preset]):
                return "miss", "The linked chart did not survive a reload", original
            expect(menu).to_have_js_property("open", False)
            open_genie_menu(page, menu)
        page.keyboard.press("Escape")
        expect(menu).to_have_js_property("open", False)
        expect(menu.locator("[data-linked]")).to_have_count(0)
        if preset and preset!="gdp":
            return_to_series(page, page.locator("#return-to-series"))
    if case.get("openCyclicalLink") and not page.evaluate("""()=>
        $("cyclical-pce").offsetWidth>0 && selected.join()==="pce_contrib_cyclical,pce_contrib_acyclical" &&
        stackedChartDatasets().length===2"""):
        return "miss", "Direct link did not open cyclical and acyclical contributions", url
    if case.get("checkReleaseFallback"):
        if issue:=check_release_fallback(page):
            return "miss",issue,case["request"]
    if case.get("checkDateHistoryKeys"):
        check_date_history_keys(page, case.get("checkMobileHistoryTrigger"))
    steps = case.get("setup", [])
    checks = case.get("verifySteps")
    if checks is not None and len(checks) != len(steps):
        raise ValueError("Each conversation step needs a matching expectation")
    for index, request in enumerate(steps):
        setup = page.evaluate(SNAPSHOT, request)
        if setup["error"] or setup["clarifies"]:
            return "miss", "setup did not complete", setup["error"] or request
        if setup.get("renderProblem"):
            return "miss", f"step {index + 1}: {setup['renderProblem']}", request
        if checks is not None:
            problem = check_result(setup, checks[index])
            if problem:
                return "miss", f"step {index + 1}: {problem}", request

    if spec := case.get("checkRecommendation"):
        reveal_command_box(page)
        field = page.locator("#chart-command")
        field.fill(case["request"])
        target = ".command-examples"
        if spec["afterRun"]:
            field.press("Enter")
            target = ".command-result"
        link = page.locator(f'{target} button[data-recommendation="{spec["key"]}"]')
        try:
            link.wait_for(state="visible", timeout=20000)
            link.click(timeout=12000)
            page.wait_for_function("""() => !$("chart-command").readOnly &&
                !document.querySelector("button[data-recommendation]")""", timeout=20000)
        except BrowserTimeout:
            return "miss", "Missing or inactive chart recommendation", case["request"]
        result = page.evaluate(SNAPSHOT, None)
        problem = result.get("renderProblem") or check_result(result, case["result"])
        if problem:
            return "miss", problem, [result.get("message"), result.get("selected"), result.get("laborChoice")]
        if case.get("repeatRecommendation"):
            again = page.evaluate(SNAPSHOT, case["request"])
            if (again["message"] != "This interactive chart is already open." or
                    check_result(again, case["result"]) or page.locator('button[data-recommendation]:visible').count()):
                return "miss", "Redundant shortcut to active chart", again["message"]
        if case.get("checkPopulationSlideshow"):
            before = page.evaluate("selected.join()")
            page.locator(".slideshow-launch:visible").click()
            dialog = page.locator("#chart-slideshow[open]")
            dialog.locator("#ic-play").click()
            caption = dialog.locator("#ic-key").text_content() + dialog.locator("#ic-description").text_content()
            if "thousands" not in caption or "Percent" in caption or "Not seasonally adjusted" not in caption:
                return "miss", "Incorrect population slide units", caption
            dialog.locator("#ic-exit").click()
            if page.evaluate("selected.join()") != before:
                return "miss", "Population slideshow changed the original chart", before
        return "correct", "", ""

    if case.get("checkScatterExport", {}).get("swap"):
        swapped = page.evaluate("""() => {
            const {x,plots:[{axis,points}]}=displayedScatter;
            return [axis.unit,x.unit,points.map(p=>[p.date,p.y,p.x])];
        }""")
    if window := case.get("checkCommandWindow"):
        choose_chart_window(page, window)
    if case.get("checkPartialQuarter") or case.get("checkQuarterReselection") or case.get("checkStackFont"):
        set_stack_average(page)
        page.wait_for_function("!!chart.data.stackAverage")
    if spec := case.get("checkQuarterReselection"):
        page.select_option("#contribution-rate", "year")
        pick_stack_month(page, "to", spec["end"])
        pick_stack_month(page, "from", spec["month"])
        pick_stack_month(page, "to", spec["month"])
    if spec := case.get("checkPartialQuarter"):
        page.select_option("#contribution-rate", "year")
        for side in ("from", "to"):
            pick_stack_month(page, side, spec[side])
        if page.evaluate("chart.data.stackAverage?.count") != 2:
            return "miss", "Expected two monthly observations before switching rates", case["request"]
    if case.get("checkQuarterStack"):
        page.locator('[data-years="10"]').click()
        set_stack_average(page)
    if dashboard := case.get("dashboardDefinition"):
        # Navigate with a saved chart in this tab. Both entry points must agree.
        genie = page.url.split("?")[0]
        page.goto(genie.rsplit("/", 1)[0] + "/" + dashboard, wait_until="domcontentloaded")
        page.wait_for_selector("#heatmap-body .heatmap-row:not([inert])")
        page.locator("#heat-filters summary").click()
        page.select_option("#heatmap-rate", case.get("growth", "year"))
        page.locator("#heat-filters .filter-done").click()
        series = case["result"]["series"][0]
        for key in [*case.get("noDefinitionLink", []), series]:
            panel = "definition-heatmap-" + key
            page.locator(f'[aria-controls="{panel}"]').click()
            meta = page.locator(f"#{panel} .definition-meta")
            meta.wait_for()
            link = meta.get_by_role("link", name="Open in Chart Genie", exact=True)
            shortcut = page.locator(f'.heatmap-row:has([aria-controls="{panel}"]) .heat-chart-link')
            if key != series:
                if link.count() or shortcut.count():
                    return "miss", "unrelated benchmark offered for dashboard-only measure", key
                continue
            if not link.is_visible() or not meta.locator("a[target=_blank]").is_visible():
                return "miss", "missing Chart Genie or Source link", key
            if not shortcut.is_visible() or shortcut.get_attribute("href") != link.get_attribute("href"):
                return "miss", "heatmap shortcut disagrees with definition", key
            if case.get("checkHeatmapMotion"):
                page.locator(f'[aria-controls="{panel}"]').click()
                link = shortcut
                # The replay reuses this page, so limit observation to the link under test.
                destination = json.dumps(link.evaluate("a => a.href"))
                page.add_init_script("if (location.href === " + destination + """) {
                    window.heatmapFlights = 0;
                    window.arrivalDimmed = false;
                    document.addEventListener('animationstart', event => {
                        if (event.target.matches('main > .chart-section') &&
                            event.target.getAnimations().some(a => a.effect.getKeyframes()
                                .some(k => Number(k.opacity) < 1))) window.arrivalDimmed = true;
                    });
                    const observer = new MutationObserver(records => {
                        for (const r of records) for (const n of r.addedNodes)
                            if (n.classList?.contains('heat-chart-point')) ++window.heatmapFlights;
                        if (window.heatmapFlights) observer.disconnect();
                    });
                    observer.observe(document, {childList:true, subtree:true});
                }""")
            link.click()
        page.wait_for_url("**/chart-genie.html?**", wait_until="domcontentloaded")
        page.evaluate("() => initialReleaseCheck")
        if case.get("checkHeatmapMotion") and page.evaluate(
                "() => !document.hidden && matchMedia('(prefers-reduced-motion: no-preference)').matches"):
            page.wait_for_function("window.heatmapFlights > 0 && !document.querySelector('.heat-chart-point')",
                                   timeout=5000)
            if page.evaluate("window.heatmapFlights") > 12:
                return "miss", "too many animated heatmap tiles", series
            if case.get("checkStableArrival") and page.evaluate("window.arrivalDimmed"):
                return "miss", "chart dimmed during the heatmap transition", series
        result = page.evaluate(SNAPSHOT, None)
        if problem := check_result(result, case["result"]):
            return "miss", problem, result["plottedRates"]
        if case.get("checkMissingDefinition"):
            page.goto(genie + "?series=missing_dashboard_measure&rate=year", wait_until="domcontentloaded")
            page.evaluate("() => initialReleaseCheck")
            if (not page.evaluate("() => !selected.length && !chart.data.datasets.length") or
                    "unavailable" not in page.locator("#chart-feedback").inner_text()):
                return "miss", "unavailable link silently substituted another chart", None
        return "correct", None, None

    if suggestion := case.get("checkSpfSuggestion"):
        if suggestion is True:  # Replay reports saved before the label was part of the fixture.
            suggestion = "SPF · 5-year CPI and PCE"
        field = page.locator("#chart-command")
        field.fill(case["request"])
        choices = page.locator(".chart-commands > .command-examples")
        choices.get_by_role("button", name="SPF · CPI, 1-year ahead", exact=True).wait_for()
        first = choices.locator("button").first
        if first.inner_text() != "SPF · CPI and PCE forecasts" or page.locator(".command-ghost").is_visible():
            return "miss", "wrong SPF autocomplete", choices.inner_text()
        field.press("Tab")
        if field.input_value() != case["request"]:
            return "miss", "Tab replaced the SPF shortcut", field.input_value()
        choices.get_by_role("button", name=suggestion, exact=True).click()
        page.wait_for_function("""() => briefingView?.model.terms.join()==="5Y" &&
            selected.join()==="cpi,headline" """)
        # The five-year chart collapses the command box on phones.
        reveal_command_box(page)
        field.fill(case["request"])
        first.click()
        page.wait_for_function("""() => briefingView?.model.terms.includes("5y5y") &&
            selected.join()==="cpi,headline" """)
    if case.get("checkSpfFiveYear"):
        field = page.locator("#chart-command")
        field.fill(case["request"])
        page.locator(".chart-commands > .command-examples").get_by_role(
            "button", name="SPF · 5-year CPI and PCE", exact=True
        ).wait_for()
        field.press("Enter")
        page.wait_for_function("""() => {
            const survey=data.spf_inflation;
            const expected=["5-year median","CPI "+survey.cpi[5].estimate.toFixed(1)+"%",
                "PCE "+survey.pce[5].estimate.toFixed(1)+"%"];
            return !document.querySelector("#chart-command").readOnly &&
                expected.every(text=>document.querySelector("#briefing-subtitle").textContent.includes(text));
        }""")

    dot_style = """() => ({
        dots: chart.data.datasets.filter(set=>set.scatterIndex!==undefined).map(set=>set.pointHoverBackgroundColor),
        fits: chart.data.datasets.filter(set=>set.type==="line").map(set=>set.borderColor)
    })"""
    before_dots = page.evaluate(dot_style) if case.get("checkDotColor") else None
    before = page.evaluate("() => [...selected]")
    if case.get("checkFirstMarketClose") or case.get("checkFirstYield"):
        market_window = page.evaluate("() => [$('start').value, $('end').value]")
    plot_size = page.evaluate("() => [chart.chartArea.width, chart.chartArea.height]") if case.get("checkPlotSize") else None
    if case.get("checkOutlookBars"):
        before_history = page.evaluate("() => [briefingView.model.dates,briefingView.model.lines]")
    if case.get("checkPlottedDifference"):
        operands = case["result"]["analysis"]["ids"]
        original = page.evaluate("""ids => ({
            dates:visibleDates().map(d=>d.d),
            lines:ids.map(id=>chart.data.datasets.find(d=>d.seriesId===id)?.data)
        })""", operands)
        field = page.locator("#chart-command")
        field.fill(case["request"])
        field.press("Enter")
        page.wait_for_function("""() => !document.querySelector('#chart-command').readOnly &&
            document.querySelector('.command-result').textContent.length>0""", timeout=15_000)
        valid = page.evaluate("""({original,operands}) => {
            const [a,b]=original.lines, lines=chart.data.datasets;
            if (!a || !b || lines.length!==1 || selected.length || chartAnalysis[0]?.kind!=="subtract" ||
                chartAnalysis[0].ids.join()!==operands.join() ||
                original.dates.join()!==visibleDates().map(d=>d.d).join()) return false;
            const values=lines[0].data;
            return values.length===a.length && values.some(Number.isFinite) && values.every((v,i)=>
                Number.isFinite(a[i]) && Number.isFinite(b[i]) ?
                    Number.isFinite(v) && Math.abs(v-(a[i]-b[i]))<1e-5 : !Number.isFinite(v));
        }""", dict(original=original, operands=operands))
        if not valid:
            return "miss", "incorrect plotted difference", page.locator(".command-result").text_content()
        return "correct", None, None
    if case.get("helpButton"):
        page.locator(".command-guide summary").click()
        if names := case.get("helpTabs"):
            tabs = page.locator(".command-guide").get_by_role("tab")
            if not page.locator("#help-examples").is_visible() or page.locator("#tab-examples").get_attribute("aria-selected")!="true":
                return "miss", "Examples & Help must open to Examples", None
            if page.locator(".command-guide-panel h3.sr-only").all_text_contents() != case["helpHeadings"]:
                return "miss", "Missing accessible Help section headings", None
            if tabs.all_text_contents() != names or not page.evaluate("""()=>{
                const rect=q=>document.querySelector(q).getBoundingClientRect();
                const calc=rect("#menu-calculators summary"),help=rect(".command-guide summary");
                const panel=rect(".command-guide-panel"),row=rect(".command-heading");
                const title=rect("#genie-ask-title");
                const adjacent=title.width ? help.left>=title.right-1 && help.top>=calc.bottom-1 &&
                    Math.abs(help.top+help.height/2-title.top-title.height/2)<=1 :
                    help.left>=calc.right && help.left-calc.right<=30 && Math.abs(help.top-calc.top)<=1;
                return adjacent && panel.left>=row.left-1 && panel.right<=row.right+1;
            }"""):
                return "miss", "Help must sit beside Time series on phones or Calculators on desktop and stay inside the chart", None
            tabs.first.press("ArrowRight")
            if page.locator("#help-edits h3:visible").all_text_contents() != case["helpTopics"]:
                return "miss", "Missing grouped chart edits", None
            edits = page.locator("#help-edits button[data-command]:visible").all_text_contents()
            if edits!=case["helpEdits"]:
                return "miss", "Unexpected Chart edits menu", edits
            expect(page.locator(".command-guide [data-preset]")).to_have_count(0)
            if tab := case.get("rememberHelpTab"):
                guide = page.locator(".command-guide summary")
                guide.click()
                guide.click()
                expect(page.locator("#"+tab)).to_have_attribute("aria-selected","true")
                expect(page.locator("#help-edits")).to_be_visible()
            tabs.last.press("ArrowRight")
            expect(tabs.first).to_have_attribute("aria-selected","true")
            tabs.last.press("Home")
            if page.locator('.command-guide [role=tabpanel]:visible').count()!=1:
                return "miss", "Show one Help section at a time", None
        page.locator(".command-guide").get_by_role("tab", name=case.get("helpTab","Examples"), exact=True).click()
        button = page.locator(".command-help-examples").get_by_role("button", name=case["helpButton"], exact=True)
        section = button.evaluate("b => b.closest('section')?.querySelector('h3')?.textContent")
        if section != case["helpSection"]:
            return "miss", "wrong Help section", section
        button.click()
        editor = page.locator(".help-command:visible")
        if editor.locator("textarea").input_value()!=case["request"] or button.get_attribute("aria-pressed")!="true":
            return "miss", "Help did not select the expected command", case["request"]
        # The command field briefly unlocks between catalog preparation and
        # rendering. Wait for the actual submission result before inspecting it.
        page.evaluate("""()=>{
            window.reportChartSubmission=(text,status,reason)=>{window.helpSubmitted={text,status,reason};};
        }""")
        editor.get_by_role("button", name="Run", exact=True).click()
        page.wait_for_function("window.helpSubmitted", timeout=30_000)
        submitted = page.evaluate("window.helpSubmitted")
        if (submitted["text"]!=case["request"] or submitted["status"]!="worked"
                or page.locator(".command-guide[open]").count()):
            return "miss", "Help did not run the expected command", submitted
    if spec := case.get("checkForecastReturn"):
        choose_chart_window(page, spec)
        prior_series=series_signature(page)
        if prior_series[0]!=spec["series"] or page.evaluate("chartRangeSnapshot().years")!=spec["years"]:
            return "miss", "Unexpected starting chart before opening forecasts", prior_series
    if case.get("checkToolTransitions") or case.get("checkCalculatorReturn") or case.get("checkTreasuryContinuity"):
        prior_series=series_signature(page)
    if case.get("checkShortLandscape") and page.viewport_size["width"]<=640:
        original=page.viewport_size
        try:
            page.locator("#menu-interactive > summary").click()
            topic=page.locator('[aria-controls="topic-inflation"]')
            if topic.get_attribute("aria-expanded")!="true":
                topic.click()
            page.set_viewport_size({"width":568,"height":186})
            page.locator("#menu-interactive .command-tools-panel").scroll_into_view_if_needed()
            if page.locator("#topic-inflation").evaluate("n=>n.clientHeight")<44:
                return "miss","The open Inflation list must fit a complete tap target in landscape",None
            page.locator('#topic-inflation [data-preset="expectations"]').click(timeout=4000)
            page.wait_for_function("!$('menu-interactive').open && $('mobile-chart-title').textContent.includes('Inflation expectations')")
        finally:
            page.set_viewport_size(original)
    if case.get("toolButton"):
        if not page.locator(".canvas-wrap canvas").first.is_visible():
            return "miss", "Missing chart before Tools preset", ""
        if case.get("checkCalculatorReturn")=="before":
            open_taylor_calculator(page)
        if case.get("checkPresetSwitches"):
            page.evaluate("""() => {
                window.originalDraw=draw;
                window.draw=()=>{window.drawCount++;return originalDraw()};
            }""")
            try:
                for preset in ("trend","oil","labor-outcomes","inflation","path","custom-inflation",
                               "waterfall","inflation-bands","job-flows","cyclical-pce","inflation-timing"):
                    open_genie_menu(page, page.locator("#menu-interactive"))
                    expand_chart_topic(page, page.locator(f'button[data-preset="{preset}"]'))
                    page.evaluate("window.drawCount=0")
                    page.locator(f'button[data-preset="{preset}"]').click()
                    page.wait_for_function("!document.querySelector('#chart-command').readOnly")
                    state = page.evaluate("""([key,treasuryControls]) => {
                        const expected = {
                            trend:briefingView?.model.kind==="bars" && $("trend-category").offsetWidth>0,
                            waterfall:briefingView?.model.kind==="waterfall" && $("waterfall-to").offsetWidth>0,
                            "inflation-bands":$("band-index").offsetWidth>0 && selected[0]?.startsWith("bands_"),
                            "job-flows":$("fd-chart").offsetWidth>0 && $("fd-net").ariaSelected==="true" &&
                                !$("flow-measure").offsetWidth && selected[0]==="lns17100000_rate",
                            "cyclical-pce":$("cyclical-pce").offsetWidth>0 && selected[0]==="pce_contrib_cyclical",
                            "inflation-timing":$("contribution-basket").offsetWidth>0 && selected[0]==="timing_headline_total",
                            oil:briefingView?.model.kind==="oilCurve",
                            "labor-outcomes":!briefingView && !$("labor-outcomes").hidden &&
                                chart.data.datasets.map(d=>d.seriesId).join()==="lns11300001,lns11300002",
                            inflation:!briefingView && selected.includes("headline") && stackedChartDatasets().length===5,
                            path:treasuryCurveQuery?.mode==="nominal" && $("treasury-view").value==="nominal" &&
                                [...document.querySelectorAll(".interactive-controls select")].filter(s=>s.offsetWidth)
                                    .map(s=>s.id).join()===treasuryControls.join(),
                            "custom-inflation":!briefingView && !treasuryCurveQuery && !$("inflation-builder").hidden &&
                                chart.data.datasets.length===4 && chartText.seriesLabels==="direct" &&
                                chartAnalysis.some(e=>e.benchmark===1 && e.ids[0]==="headline") &&
                                chartAnalysis.filter(e=>e.basketSlot).map(e=>e.basketSlot.percent).join()==="5,10,25"
                        };
                        return [expected[key],window.drawCount];
                    }""",[preset,case["treasuryControls"]])
                    if not state[0] or state[1] > 1:
                        return "miss", "Incorrect preset or redundant redraw", [preset, state]
                    if case.get("hideInteractivePicker"):
                        picker = page.locator("#series-picker > summary")
                        if picker.is_visible():
                            return "miss", "Unexpected Choose series visibility", preset
                        if preset == "oil":
                            return_to_series(page, page.locator("#briefing-exit"))
                            if not picker.is_visible():
                                return "miss", "Choose series missing after returning to time series", preset
                            picker.click()
                            page.locator("#series-picker[open] .series-panel").wait_for()
                            page.keyboard.press("Escape")
                            page.locator("#series-picker[open]").wait_for(state="detached", timeout=3000)
            finally:
                page.evaluate("window.draw=window.originalDraw")
        field = page.locator("#chart-command")
        reveal_command_box(page)
        draft = case.get("pendingQuery", "unfinished request")
        field.fill(draft)
        if case.get("pendingQuery"):
            page.evaluate("""async () => {
                await prepareChartRequests();
                const original=parserCall, field=$("chart-command"), form=field.form;
                const gate=new Promise(resolve=>window.releaseQuery=resolve);
                window.queryHeld=false;
                parserCall=async (method,...args)=>{
                    if (method==="commands" && !field.readOnly) {
                        parserCall=original;
                        window.queryHeld=true;
                        await gate;
                    }
                    return original(method,...args);
                };
                const submit=form.onsubmit;
                form.onsubmit=function(event){
                    form.onsubmit=submit;
                    return window.pendingQuery=submit.call(this,event);
                };
            }""")
            field.press("Enter")
            page.wait_for_function("window.queryHeld", timeout=5000)
            if action := case.get("interruptQuery"):
                if action == "Undo":
                    click_chart_history(page)
                    page.wait_for_function("!historyBusy && chartRedoHistory.length > 0")
                else:
                    field.press(action)
                if not page.evaluate("""async () => {
                    const revision=historyRevision, ids=selected.join();
                    window.releaseQuery();
                    await window.pendingQuery;
                    return revision===historyRevision && ids===selected.join();
                }"""):
                    return "miss", "Pending query changed chart or history after " + action, draft
        headings = page.locator(".command-heading details > summary").all_text_contents()
        if headings != ["Interactive charts", "Calculators", "Examples & Help"]:
            return "miss", "Unexpected chart menu order", headings
        if case.get("checkMenuVisibility") and not page.evaluate("""()=>{
            return [...document.querySelectorAll(".command-heading details > summary")].every(el=>{
                const box=el.getBoundingClientRect();
                return box.height>=30 && parseFloat(getComputedStyle(el).fontSize)>=14 && box.left>=0 &&
                    box.right<=innerWidth && el.scrollWidth<=el.clientWidth;
            });
        }"""):
            return "miss", "Chart menu buttons clipped or too small", headings
        section = case.get("toolSection", "Interactive charts")
        menu = page.locator({"Interactive charts":"#menu-interactive", "Calculators":"#menu-calculators"}[section])
        if menu.locator("summary").first.text_content().strip() != case.get("toolMenu",section):
            return "miss", "Wrong menu for chart", section
        open_genie_menu(page, menu)
        if searches := case.get("checkChartSearch"):
            finder=menu.get_by_role("searchbox",name="Search charts by name or topic")
            before=menu.locator(".topic-toggle").evaluate_all("ts=>ts.map(t=>t.ariaExpanded)")
            finder.fill("no-such-chart")
            expect(menu.locator(".no-charts")).to_be_visible()
            expect(menu.locator(".chart-topic:visible")).to_have_count(0)
            finder.press("Escape")
            expect(finder).to_have_value("")
            expect(menu).to_have_js_property("open", True)
            for query, expected in searches.items():
                finder.fill(query)
                actual=menu.locator(".topic-charts > :visible").evaluate_all("items=>items.map(b=>b.dataset.preset)")
                if actual!=expected:
                    return "miss", "Incorrect chart matches for "+query, actual
                if query!=list(searches)[-1]:
                    menu.get_by_role("button",name="Clear search").click()
                    expect(finder).to_be_focused()
                    if before!=menu.locator(".topic-toggle").evaluate_all("ts=>ts.map(t=>t.ariaExpanded)"):
                        return "miss", "Search changed the expanded topic", query
        if first := case.get("firstInteractiveCharts"):
            order = page.locator("#menu-interactive .tool-group").first.locator("button[data-preset]").evaluate_all(
                "buttons => buttons.map(button => button.dataset.preset)")
            if order[:len(first)] != first:
                return "miss", "Inflation charts should come first", order
        if topics := case.get("chartTopics"):
            actual = menu.locator(".chart-topic").evaluate_all("""groups=>Object.fromEntries(groups.map(group=>[
                group.querySelector("h3").textContent,
                [...group.querySelectorAll("[data-preset]")].map(b=>b.dataset.preset)
            ]))""")
            if actual!=topics or menu.get_by_role("searchbox").count()!=1 or menu.locator("[data-preset] svg use").count()!=sum(map(len,topics.values())):
                return "miss", "Expected all charts grouped by topic with thumbnails and one search field", actual
            if links := case.get("chartDashboardLinks"):
                inflation = menu.locator("#topic-inflation")
                dashboards = inflation.locator("a").evaluate_all("""links=>links.map(a=>[
                    a.textContent.trim(),a.href,!!a.offsetWidth && !!a.querySelector("svg use")
                ])""")
                if dashboards != [[name,url,True] for name,url in links.items()]:
                    return "miss", "Expected links to both full inflation dashboards with thumbnails", dashboards
                count = menu.locator('[aria-controls="topic-inflation"] span').text_content()
                if count != str(len(topics["Inflation"])+len(links)):
                    return "miss", "Inflation chart count must include the full dashboards", count
            if not menu.evaluate("""menu=>{
                const topics=[...menu.querySelectorAll(".chart-topic")];
                const [a,b,c,d]=topics.map(t=>t.getBoundingClientRect());
                if (topics.some(t=>Number(t.querySelector(".topic-toggle span").textContent)!==t.querySelector(".topic-charts").children.length)) return false;
                return menu.querySelector(".topic-toggle").offsetWidth ?
                    topics.every(t=>!!t.querySelector(".topic-charts").offsetWidth===
                        (t.querySelector(".topic-charts").id==="topic-inflation")) :
                    a.right<=b.left && b.bottom<=c.top && c.bottom<=d.top && Math.abs(a.top-b.top)<1;
            }"""):
                return "miss", "Expected two columns on desktop and the last inflation topic on mobile", None
            if sizes := case.get("fitChartMenu"):
                viewport = page.viewport_size
                phone = menu.locator(".topic-toggle").first.is_visible()
                try:
                    for width, height in ([(viewport["width"], viewport["height"])] if phone else sizes):
                        if not phone:
                            page.set_viewport_size({"width": width, "height": height})
                        if not menu.evaluate("""async menu=>{
                            await document.fonts.ready;
                            await new Promise(requestAnimationFrame);
                            const links=document.querySelectorAll('.dashboard-related a, #about-toggle');
                            if (links.length!==3 || [...links].some(el=>!el.offsetWidth || el.getBoundingClientRect().right>innerWidth+1))
                                return false;
                            const panel=menu.querySelector(".command-tools-panel");
                            const box=panel.getBoundingClientRect();
                            const lists=[panel,...menu.querySelectorAll(".topic-charts")];
                            const buttons=[...menu.querySelectorAll("[data-preset],.topic-charts a")].filter(b=>b.offsetWidth);
                            return box.top>=0 && box.bottom<=innerHeight+1 &&
                                lists.every(el=>el.scrollHeight<=el.clientHeight && el.scrollWidth<=el.clientWidth) &&
                                buttons.every(b=>{
                                    const r=b.getBoundingClientRect();
                                    return r.top>=box.top && r.bottom<=box.bottom && r.height>=30 &&
                                        r.left>=box.left && r.right<=box.right;
                                });
                        }"""):
                            return "miss", "Chart choices must fit without scrolling", [width, height]
                finally:
                    if not phone:
                        page.set_viewport_size(viewport)
        if section=="Interactive charts":
            probe = case.get("checkFlowWarmup") and menu.locator(".topic-toggle").first.is_visible()
            if probe:
                page.evaluate("""() => {
                    const ensure=DashboardData.ensure;
                    window.flowProbe={ensure,ids:new Set()};
                    DashboardData.ensure=(snapshot,ids)=>{
                        for (const id of ids) window.flowProbe.ids.add(id);
                        return ensure(snapshot,ids);
                    };
                }""")
            expand_chart_topic(page, page.get_by_text(case["toolButton"], exact=True))
            if probe:
                ready=page.evaluate("""async () => {
                    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
                    const {ensure,ids}=window.flowProbe;
                    DashboardData.ensure=ensure;
                    delete window.flowProbe;
                    const constrained=navigator.connection?.saveData ||
                        ["slow-2g","2g","3g"].includes(navigator.connection?.effectiveType);
                    return Object.keys(flowSeries).every(code=>ids.has(flowId(code,"rate"))===!constrained);
                }""")
                if not ready:
                    return "miss", "Labor topic should prepare all nine flow rates only on unconstrained connections", None
        if case.get("checkDirectPreset"):
            page.evaluate("""() => {
                window.presetSearchCalls=[];
                window.presetOriginals={interpretChartGenie,prepareChartRequests};
                for (const [name,fn] of Object.entries(window.presetOriginals))
                    window[name]=(...args)=>{window.presetSearchCalls.push(name);return fn(...args)};
            }""")
        menu.locator(".tool-group").get_by_role("button", name=case["toolButton"], exact=True).click()
        # Calculators deliberately leave the reply empty. Check the actual view below.
        page.wait_for_function("""() => !document.querySelector('#chart-command').readOnly""", timeout=30_000)
        if case.get("openForecastTab"):
            open_forecast_tab(page)
        if case.get("checkChartSearch"):
            expect(menu.locator("#chart-filter")).to_have_value("")
        # Existing basket-edit scenarios start with one unmodified headline series.
        default_baskets=case.get("checkVolatilityDefault") or (
            "checkBasketExport" in case and not case["checkBasketExport"].get("index"))
        if case["toolButton"]=="Custom inflation" and not default_baskets:
            page.locator("#basket-fresh").click()
            page.wait_for_function("!$('inflation-builder').busy && !$('basket-editor').hidden")
        # Time-series scenarios exercise the transition grid and its chart on the third tab.
        if case["toolButton"]=="Job market flows" and not any(case.get(k) for k in
                ("checkFlowDrivers","checkFlowKeyboard","checkFlowViews","checkFlowReadouts","checkToolTransitions")):
            page.get_by_role("tab",name="Flow history",exact=True).click()
            page.locator("#flow-grid").wait_for()
        if case.get("oilBenchmark") or case.get("checkBrentSwitch"):
            if not page.evaluate("""briefingView?.model.displayOnly && $("oil-benchmark").value==="brent" &&
                    $("csv").disabled && !briefingView.engine.csvRows(briefingView.model).length"""):
                return "miss","Oil menu did not open display-only Brent",None
            if case.get("checkBrentSwitch"):
                protected = page.evaluate("""async()=>{
                    const saveCSV=saveChartCSV;
                    let count=0;
                    saveChartCSV=()=>count++;
                    try {await $("csv").onclick();}
                    finally {saveChartCSV=saveCSV;}
                    return !count && !$("chart").getAttribute("aria-label").includes("CSV");
                }""")
                if not protected:
                    return "miss","Brent CSV handler exposed a download",None
                keep_latest_oil_month(page, "Brent")
                page.locator("#oil-months").get_by_role("button",name="+ Add month").click()
                page.wait_for_function("briefingView.model.curves.length===2 && $('csv').disabled")
                source = page.locator("#briefing-subtitle")
                if source.locator("a").count() or case["brentSourceText"] not in source.text_content():
                    return "miss","Brent comparison needs a plain-text ICE credit",None
            page.locator("#oil-benchmark").select_option("wti")
            page.wait_for_function("briefingView.model.benchmark==='WTI' && !$('csv').disabled")
            if case.get("checkBrentSwitch"):
                if not page.evaluate(SNAPSHOT, None)["oilCurve"]:
                    return "miss","Switching from Brent did not open the three latest WTI curves with labels",None
                page.locator("#oil-benchmark").select_option("brent")
                page.wait_for_function("briefingView.model.benchmark==='Brent' && $('csv').disabled")
                if not page.evaluate("""briefingView.model.curves.length===3 && $("oil-labels").checked &&
                        !$("briefing-subtitle").textContent.includes("NYMEX")"""):
                    return "miss","WTI labels or dates carried into Brent",None
        if case.get("treasuryView") or case.get("checkTreasurySwitch"):
            if not page.evaluate("""treasuryCurveQuery?.mode==="nominal" && $("treasury-view").value==="nominal" &&
                    $("treasury-view").offsetWidth>0 && treasuryCurveChart.data.datasets[0].data.length>=10"""):
                return "miss", "Treasury Yield Curve did not open the latest nominal curve", None
            if case.get("treasuryView"):
                select_treasury_view(page,case["treasuryView"])
        if case.get("checkDirectPreset"):
            calls=page.evaluate("""() => {
                Object.assign(window,window.presetOriginals);
                return window.presetSearchCalls;
            }""")
            if calls:
                return "miss", "Preset waited for command search", calls
        if case.get("pendingQuery") and not case.get("interruptQuery"):
            if not page.evaluate("""async () => {
                const view=calculatorView, revision=historyRevision, ids=selected.join();
                window.releaseQuery();
                await window.pendingQuery;
                return !!view && view===calculatorView && revision===historyRevision && ids===selected.join();
            }"""):
                return "miss", "Pending query changed the calculator, chart or undo history", draft
        if field.input_value() != draft or page.locator(".command-heading details[open]").count():
            return "miss", "Tools did not close or lost the draft", field.input_value()
        if change := case.get("checkPendingChange"):
            return check_pending_chart_change(page, change)
        if maturities := case.get("maturityLabels"):
            spacing = page.evaluate("""labels=>{
                const plot=treasuryCurveChart, axis=plot.scales.x;
                const ticks=axis.ticks.map(t=>t.label);
                const pixels=axis.ticks.map((_,i)=>axis.getPixelForTick(i));
                const points=plot.data.datasets[0].data, dots=plot.getDatasetMeta(0).data;
                const step=pixels[1]-pixels[0];
                const aligned=points.length===labels.length && points.every(({tenor},i)=>{
                    const label=tenor.replace(" mo","M").replace(" yr","Y"),j=labels.indexOf(label);
                    return j>=0 && Math.abs(dots[i].x-pixels[j])<.5 &&
                           (!i || dots[i].x>dots[i-1].x);
                });
                const bills=points.filter(p=>p.tenor.endsWith(" mo")).map(p=>p.tenor);
                const csv=yieldCurveCSVRows(plot,"Treasury").filter(row=>row[1]===plot.data.datasets[0].label)
                    .map(row=>row[2]).filter(t=>t.endsWith(" mo"));
                return {ticks,aligned,bills,csv,even:step>0 && pixels.every((x,i)=>Math.abs(x-pixels[0]-i*step)<.5)};
            }""",maturities)
            if spacing != {"ticks":maturities,"aligned":True,"even":True,
                           "bills":case["billMaturities"],"csv":case["billMaturities"]}:
                return "miss","Treasury maturity labels or plotted positions are incorrect",spacing
        if case.get("checkTreasurySwitch"):
            curves=page.evaluate("""async()=>{
                const {rows,tenors}=(await DashboardData.download("treasury-curves.json","no-store")).nominal;
                const [y,m,d]=rows.at(-1)[0].split("-").map(Number);
                const expected=[0,1,6].map(n=>{
                    const last=new Date(Date.UTC(y,m-n,0)).getUTCDate();
                    const day=new Date(Date.UTC(y,m-1-n,Math.min(last,d))).toISOString().slice(0,10);
                    return rows.findLast(r=>r[0]<=day);
                });
                const plot=treasuryCurveChart;
                return {legend:plot.legend.legendItems.map(i=>i.text),
                    matches:plot.data.datasets.every((line,i)=>line.label===expected[i][0] &&
                        line.data.length===11 && line.data.every(point=>
                            point.y===expected[i][1+tenors.indexOf(point.tenor)]))};
            }""")
            if curves != {"legend":case["defaultCurveLabels"],"matches":True}:
                return "miss","Default Treasury curves do not match calendar lookbacks",curves
            if problem:=check_treasury_switch(page, case):
                return "miss",problem,None
        if case.get("calculatorIntro") and page.locator("#cp-intro-text").inner_text()!=case["calculatorIntro"]:
            return "miss", "Wrong calculator introduction", None
        if case.get("calculatorTitle") and page.locator("#cp-title").inner_text()!=case["calculatorTitle"]:
            return "miss", "Wrong calculator title", None
        if controls := case.get("briefingControls"):
            if page.locator("#series-picker:visible, .range-group:visible, #date-slider:visible, #series-label-toggle:visible").count():
                return "miss", "Unrelated time-series controls on a briefing chart", controls
            outlook=controls=="outlook"
            menu=open_chart_menu(page,"#chart-options")
            if page.locator(".recession-option").is_visible()!=outlook:
                return "miss", "Recession option does not match the chart", controls
            expect(menu.locator("#latest-values")).to_be_visible()
            expect(menu.locator("#oil-labels" if controls=="oil" else "#series-label-toggle")).to_be_visible()
            page.keyboard.press("Escape")
            if page.locator("#chart-style-hint").is_visible() != (controls!="oil" and page.viewport_size["width"]>640):
                return "miss", "Bar width hint does not match the chart", controls
        if review := case.get("calculatorReview"):
            if issue := check_calculator_review(page, review):
                return "miss", issue, review
        if case.get("checkPceReference"):
            path = page.locator("#core-pce-path")
            if path.locator("select:visible").count() != 2 or not all(path.locator(f"#cp-{key}").is_visible() for key in ("horizon","measure")) or path.locator("#cp-year").count():
                return "miss", "Expected only the measure and time horizon", None
            breakdown = path.locator("#cp-break-title").text_content()
            disclosures = [title.format(breakdown=breakdown) for title in case["pathDisclosures"]]
            if path.locator("summary:visible").all_text_contents() != disclosures or path.locator("table:visible, p:visible:not(#cp-intro-text), details[open]").count():
                return "miss", "The calculator should start with details tucked away", None
            if path.locator("#cp-method, #cp-explain, #cp-sample").count() or "How we get to 2%" in path.text_content():
                return "miss", "Unexpected methodology section in the inflation path calculator", None
            if path.locator("#cp-data").count() or "See the numbers" in path.text_content():
                return "miss", "The old numbers table should be removed", None
            path.locator("#cp-break > summary").click()
            path.locator("#cp-settings > summary").click()
            measure = path.locator("#cp-measure")
            inspect_bar = path.locator("#cp-inspect")
            tip = path.locator("#cp-tip")
            sliders = path.locator("#cp-sliders input[type=range]")
            horizon = path.locator("#cp-horizon")
            changes = path.locator("#cp-changes")
            for key,category in (("core_cpi","Shelter"),("cpi","Shelter"),("headline","Housing"),("core","Housing")):
                measure.select_option(key)
                label = measure.locator("option:checked").inner_text()
                sources = path.locator("#cp-source a[href]:visible").all_inner_texts()
                if sources != case["pathSources"]["cpi" if key.endswith("cpi") else "pce"]:
                    return "miss", "Wrong inflation path source links", [key, sources]
                note = path.locator("#cp-range-note").inner_text()
                if case["pathPeriod"] not in note or f'{case["pathSampleSizes"][key]} months' not in note:
                    return "miss", "Wrong reference period or sample size", [key, note]
                if case["pathRangeNote"] not in note or label[0].lower() + label[1:] not in note or "1.8%–2.2%" not in note:
                    return "miss", "Ranges must use the selected aggregate's near-2% months", note
                current = float(path.locator("#cp-chart g[data-index='5']").get_attribute("aria-label").split(" · ")[1].split("%")[0].replace("−", "-"))
                direction = "down" if current > 2 else "up" if current < 2 else "flat"
                labels = path.locator("#cp-break summary, #cp-break thead th:last-child:visible").all_inner_texts()
                if labels != case["pathBreakdown"][direction]:
                    return "miss", "Unexpected inflation breakdown labels", [key, current, labels]
                for months, years in case["pathYears"].items():
                    horizon.select_option(months)
                    end = horizon.locator("option:checked").inner_text().split(" · ")[-1]
                    expected = [col.format(end=end, share=labels[1]) for col in case["pathBreakdownColumns"]]
                    if page.viewport_size["width"]<=600:
                        expected = expected[:4]+[col.format(share=labels[1]) for col in case["pathMobileContributions"]]
                    headers = path.locator("#cp-break thead th:visible").all_text_contents()
                    if headers != expected or not path.locator("#cp-break").evaluate("el=>el.scrollWidth<=el.clientWidth+1"):
                        return "miss", "Wrong or overflowing inflation breakdown columns", [key, months, headers]
                    if issue := check_path_annual_changes(path, years):
                        return "miss", "Annual inflation changes differ from the selected horizon", [key, months, issue]
                horizon.select_option("12")
                end = horizon.locator("option:checked").inner_text().split(" · ")[-1]
                inspect_bar.press("ArrowRight")
                inspect_bar.press("ArrowLeft")
                current_rates = tip.locator("tbody tr td:nth-child(3)").all_inner_texts()
                if not current_rates or changes.locator("tr td:nth-child(2)").all_inner_texts() != current_rates:
                    return "miss", "Current rates should match the last observed bar", [key, current_rates]
                inspect_bar.press("End")
                if not tip.is_visible() or path.locator("#cp-when").inner_text() != case["pathComparison"] or tip.locator("thead th").all_inner_texts() != case["pathHoverColumns"]:
                    return "miss", "Missing benchmark details on the chart", key
                reference = tip.inner_text()
                full = key in ("headline","cpi")
                if category not in reference or ("Energy" in reference) != full or "2.00%" not in reference:
                    return "miss", "Wrong inflation mix", [key, reference]
                if sliders.count() != (5 if full else 3) or sliders.evaluate_all("items=>items.some(s=>s.disabled)") or path.locator("#cp-target").text_content() != "2.00%":
                    return "miss", "All categories should be editable with a 2% default", key
                inspect_bar.press("ArrowLeft")
                final_rates = tip.locator("tbody tr td:nth-child(3)").all_inner_texts()
                if path.locator("#cp-when").inner_text() != end or changes.locator("tr td:nth-child(3)").all_inner_texts() != final_rates:
                    return "miss", "Final rates should match the last scenario bar", [key, end, final_rates]
                inspect_bar.press("Escape")
                if tip.is_visible():
                    return "miss", "Could not dismiss chart detail", key
            bounds = sliders.evaluate_all("items=>items.map(s=>[s.min,s.max])")
            if bounds != case["pathCoreRanges"]:
                return "miss", "Wrong historical core PCE ranges", bounds
            inspect_bar.press("End")
            assumptions = tip.locator("tbody tr td:nth-child(3)").all_inner_texts()
            if assumptions != case["pathDefaults"]:
                return "miss", "Unexpected core PCE assumptions", assumptions
            inspect_bar.press("ArrowLeft")
            if tip.locator("tbody tr td:nth-child(3)").all_inner_texts() != assumptions:
                return "miss", "Default path should end at the 2% mix", None
            original = path.locator("#cp-result").inner_text()
            if path.locator("#cp-solve").count() or path.locator("#cp-horizon-name").inner_text() != case["pathHorizon"]:
                return "miss", "Missing hypothetical time label or unexpected forced endpoint", None
            for i, (total, *rates) in enumerate(case["pathIndependentRates"]):
                sliders.nth(i).press("Home" if i == 0 else "End")
                inspect_bar.press("End")
                above = float(total.rstrip("%")) > 2
                mix_label = total + " mix" if above else case["pathComparison"]
                if path.locator("#cp-mix-label").text_content() != mix_label or path.locator("#cp-when").inner_text() != mix_label:
                    return "miss", "Final bar and hover should name the same mix", mix_label
                if above:
                    if total not in path.locator("#cp-total").inner_text() or tip.locator("tbody tr td:nth-child(3)").all_inner_texts() != rates:
                        return "miss", "Above 2%, the mix must use the edited category rates", tip.inner_text()
                    stacks = path.locator("#cp-chart g").evaluate_all("bars => bars.slice(-2).map(g => Array.from(g.querySelectorAll('rect'), r => [r.getAttribute('y'), r.getAttribute('height')]))")
                    if not stacks[0] or stacks[0] != stacks[1]:
                        return "miss", "Above 2%, the final bar should match the scenario stack", stacks
                elif tip.inner_text() != reference:
                    return "miss", "Keep the 2% comparison at or below target", reference
                inspect_bar.press("ArrowLeft")
                if tip.locator("tbody tr td:nth-child(3)").all_inner_texts() != rates:
                    return "miss", "Each category should change independently", tip.inner_text()
                if (changes.locator("tr td:nth-child(2)").all_inner_texts() != current_rates or
                        changes.locator("tr td:nth-child(3)").all_inner_texts() != rates):
                    return "miss", "Category edits should update final rates and preserve current rates", rates
                if issue := check_path_annual_changes(path, 1):
                    return "miss", "Annual inflation changes did not follow the edited target", issue
                if path.locator("#cp-target").text_content() != total or any(total not in path.locator(sel).text_content() for sel in ("#cp-result","#cp-break-title","#cp-total")):
                    return "miss", "The chart, breakdown and hover should use the scenario total", total
            base = path.locator("#cp-base")
            help_button = path.get_by_role("button", name=case["pathBaseHelp"], exact=True)
            help_tip = path.locator("#cp-base-tip")
            help_button.click()
            if not help_tip.is_visible() or case["pathBaseTip"] != help_tip.inner_text() or base.is_checked():
                return "miss", "Base effects help should explain the option without enabling it", None
            help_button.press("Escape")
            if help_tip.is_visible() or not path.is_visible():
                return "miss", "Escape should dismiss only the base effects explanation", None
            base.check()
            if path.locator("#cp-target").text_content() != case["pathIndependentRates"][-1][0]:
                return "miss", "Base effects changed the endpoint", None
            path.get_by_role("button", name=case["pathReset"], exact=True).click()
            if path.locator("#cp-result").inner_text() != original or path.locator("#cp-target").text_content() != "2.00%" or path.locator("#cp-mix-label").text_content() != case["pathComparison"]:
                return "miss", "Reset did not restore the 2% benchmark", None
            path.locator("#cp-settings summary").click()
            path.locator("#cp-break > summary").click()
        if case.get("checkOkunTerms"):
            if page.locator("#annual").is_visible():
                page.locator("#quarterly").click()
            terms=page.locator("#ok-terms")
            terms.locator("summary").click()
            if not all(term in terms.inner_text() for term in ("u*", "g*", "y-gap", "percentage points")):
                return "miss", "Missing Okun table definitions", None
            terms.locator("summary").click()
        if case.get("checkBasketHint"):
            page.locator("#basket-compare summary").click()
            if (page.locator("#basket-original").is_enabled() or
                    "already shown" not in page.locator("#basket-original-label").inner_text()):
                return "miss", "The unchanged headline must be explained and protected from duplication", None
            page.locator("#basket-compare summary").click()
        if case.get("checkBasketHelp"):
            help_box=page.locator("#basket-help")
            if help_box.get_attribute("open") is not None:
                return "miss","Custom inflation help should start collapsed",None
            help_box.locator("summary").click()
            paragraphs=help_box.locator("p:visible").all_inner_texts()
            if not paragraphs or any(term not in " ".join(paragraphs) for term in case["checkBasketHelp"]):
                return "miss","Missing Custom inflation instructions",paragraphs
            help_box.locator("summary").click()
            if page.locator("#basket-rate option").all_text_contents()!=["m/m","1m ann.","3m ann.","6m ann.","y/y"]:
                return "miss","Unexpected custom rate labels",None
        if size := case.get("phoneBasket"):
            if page.viewport_size["width"]<=640 and (problem := check_phone_basket(page,size)):
                return "miss", problem, size
        if rate := case.get("basketSwitchRate"):
            page.locator('[data-years="3"]').click()
            edit_inflation_rate(page, rate)
            for family in ("cpi", "pce"):
                page.select_option("#basket-index", family)
                page.wait_for_function("!$('basket-index').disabled")
                if not inflation_range_matches(page, "3") or not page.evaluate("""([family,rate])=>
                    $("basket-index").value===family && $("basket-rate").value===rate &&
                    (family==="cpi" ? chartAnalysis[0]?.exclusionRate : chart.data.datasets[0].economicRate)===rate
                """, [family, rate]):
                    return "miss", "Custom inflation lost the rate or horizon", family
            page.select_option("#basket-rate", "year")
            page.wait_for_function("!$('basket-rate').disabled")
        if case.get("checkInflationBuilder"):
            problem = check_inflation_builder(page, case.get("checkOriginalInflation"), case.get("inflationOverlays"), case.get("checkBasketLabels"))
            if problem:
                return "miss", problem, page.locator(".command-result").inner_text()
        if case.get("checkLaborOutcomes"):
            saved_states = ["ca", "tx"]
            for measure, group, within, expected in case["checkLaborOutcomes"]:
                for name, value in (("measure", measure), ("compare", group), ("within", within)):
                    if name=="within" and group=="state":
                        picker=page.locator("#labor-states")
                        if page.locator("#labor-within").is_visible() or not picker.is_visible():
                            return "miss", "Missing state selector", measure
                        picker.locator("summary").click()
                        boxes=picker.locator('input[type="checkbox"]')
                        if boxes.count()!=51:
                            return "miss", "State coverage", boxes.count()
                        prior=boxes.evaluate_all("xs=>xs.filter(x=>x.checked).map(x=>x.value)")
                        if set(prior)!=set(saved_states):
                            return "miss", "State selection was lost", [prior,saved_states]
                        saved_states=value
                        search=picker.locator("input[type=search]")
                        for code in [v for v in value if v not in prior]+[v for v in prior if v not in value]:
                            search.fill(code)
                            picker.locator(f'input[value="{code}"]').click()
                            page.wait_for_function("!document.querySelector('#labor-measure').disabled")
                        if case.get("checkStatePicker"):
                            if picker.locator("#labor-count").inner_text()!=f"{len(value)} of 5 selected":
                                return "miss", "Incorrect state count", value
                            search.fill("no such state")
                            if not picker.locator("#labor-no-results").is_visible():
                                return "miss", "Missing empty state search feedback", None
                            picker.get_by_role("button", name="Done").click()
                            if picker.locator("details[open]").count():
                                return "miss", "State selection did not close", None
                        else:
                            picker.locator("summary").click()
                        continue
                    control = page.locator("#labor-"+name)
                    if control.input_value()!=value:
                        control.select_option(value)
                        page.wait_for_function("!document.querySelector('#labor-measure').disabled")
                if page.evaluate("selected") != expected or not page.locator("#labor-outcomes").is_visible():
                    return "miss", "Labor dropdown mismatch", [group,within,page.evaluate("selected")]
                if page.viewport_size["width"]<=640:
                    if page.locator("#legend").bounding_box()["height"]>160:
                        return "miss", "Oversized mobile labor legend", [group,within]
                    if page.evaluate("document.documentElement.scrollWidth>window.innerWidth"):
                        return "miss", "Mobile labor controls overflow", [group,within]
    state = """() => JSON.stringify([selected, chartRates, chartStyles, chartAnalysis,
        $("start").value, $("end").value, chart.data.labels, chart.data.datasets.map(d=>d.data)])"""
    prior = page.evaluate(state) if case.get("preserveChart") else None
    if export := case.get("checkActiveCSV"):
        with page.expect_download(timeout=6000) as downloaded:
            result = page.evaluate(SNAPSHOT, case["request"])
        with downloaded.value.path().open(encoding="utf-8-sig", newline="") as stream:
            rows = list(csv.reader(stream))
        menu = open_chart_menu(page, "#chart-export")
        if page.locator("#chart").is_visible() or not page.locator("#csv").is_visible():
            return "miss", "Export target is ambiguous", export
        menu.locator("summary").click()
        if export == "treasury":
            expected = page.evaluate("""() => treasuryCurveChart.data.datasets.flatMap(d=>
                d.data.map(p=>["Treasury yield curve",d.label,p.tenor,String(p.y)]))""")
            if rows != [["Curve","Date","Maturity","Percent"], *expected] or len(expected)<10:
                return "miss", "Expected plotted Treasury maturities, dates and yields", rows[:2]
        elif export == "recession":
            expected = page.evaluate("""() => recessionChart.data.labels.map((x,i)=>[
                String(x),...recessionChart.data.datasets.map(d=>String(d.data[i] ?? ""))])""")
            if (not rows or rows[0][0]!="Months from peak" or len(rows[0])!=5 or
                    [row[::2] for row in rows[1:]]!=expected):
                return "miss", "Expected both plotted recession paths", rows[:2]
    else:
        navigation = case.get("checkGenieNavigation")
        if case.get("checkTabFontSwap") and page.viewport_size["width"] <= 640:
            page.evaluate("document.fonts.ready")
            heights = page.locator(".dashboard-tabs").evaluate("""tabs => {
                const height = () => tabs.getBoundingClientRect().height;
                const current = height(), family = tabs.style.fontFamily;
                try {
                    tabs.style.fontFamily = "sans-serif";
                    return [current, height()];
                } finally { tabs.style.fontFamily = family; }
            }""")
            if abs(heights[0] - heights[1]) >= 0.5:
                return "miss", "Mobile tabs change height during font swap", heights
        if navigation:
            check_genie_navigation(page, case)
        already_run = case.get("toolButton") or case.get("helpButton") or navigation in ("charts", "calculators")
        result = page.evaluate(SNAPSHOT, None if already_run else case["request"])
    if case.get("group")=="Chart accuracy and continuity":
        issue=check_plot_values(page,case) or check_calculator_consistency(page,case) or check_interactive_restore(page,case)
        if not issue and case.get("checkBasketOverlayHorizon"):
            issue=check_basket_horizons(page)
        if not issue and case.get("checkNarrowPicker"):
            issue=check_narrow_picker(page)
        if issue:
            return "miss",issue,case["request"]
    if restore_kind:=case.get("checkTabRestore"):
        if issue:=check_tab_restore(page,restore_kind):
            return "miss",issue,restore_kind
    if history_menu := case.get("checkHistoryMenu"):
        if page.viewport_size["width"] <= 640:
            def check_entry():
                if case.get("mobileSection") == "ask":
                    expect(page.locator("#genie-ask")).to_have_attribute("aria-current", "page")
                    expect(page.locator("#chart-command")).to_be_visible()
                    expect(page.locator(".chart-commands form button[type=submit]")).to_be_visible()
                else:
                    expect_hidden_command_box(page)
            check_entry()
            expect(page.locator("#chart-options:visible, #chart-history-options:visible")).to_have_count(1)
            expect(page.locator(".chart-commands form > .chart-history")).to_have_count(0)
            menu = open_chart_history(page)
            expect(menu).to_have_id(history_menu)
            check_entry()
            expect(menu.get_by_role("button", name="Type a command", exact=True)).to_have_count(0)
            expect(menu.locator("summary")).to_have_text("Options")
            expect(menu.locator(".chart-history button:visible")).to_have_text(["Undo", "Redo"])
            for button in menu.locator(".chart-history button").all():
                box = button.bounding_box()
                if not box or min(box["width"],box["height"])<44 or box["x"]<0 or box["x"]+box["width"]>page.viewport_size["width"]:
                    return "miss","Clipped or undersized history action",box
            page.keyboard.press("Escape")
            expect(menu.locator("summary")).to_be_focused()
            # Rotate with Options open. No stale popup should cover either layout.
            portrait = page.viewport_size
            open_chart_history(page)
            try:
                page.set_viewport_size({"width":844,"height":390})
                if page.evaluate("matchMedia('(pointer: coarse)').matches"):
                    # A landscape phone stays compact. Cross to desktop separately.
                    check_entry()
                    expect(page.locator(".control-menu:has(.chart-history) > summary")).to_be_visible()
                    page.set_viewport_size({"width":1280,"height":850})
                expect(page.locator(".chart-commands form > .chart-history button")).to_have_text(["↶","↷"])
                expect(page.locator("#chart-undo")).to_be_visible()
                expect(page.locator("#chart-command")).to_be_visible()
                expect(page.locator(".chart-commands form button[type=submit]")).to_be_visible()
            finally:
                page.set_viewport_size(portrait)
            expect(page.locator(f"#{history_menu} .chart-history button")).to_have_text(["Undo","Redo"])
            expect(page.locator("#chart-undo")).to_be_hidden()
        else:
            expect(page.locator(".chart-commands form > .chart-history button")).to_have_text(["↶","↷"])
    if scenario := case.get("checkCommandBox"):
        if scenario == "contributions" and page.viewport_size["width"]<=640:
            expect(page.get_by_role("heading", name=case["compactTitle"], exact=True)).to_be_visible()
            expect(page.locator("#return-to-series")).to_be_hidden()
            expect(page.locator("#genie-ask")).to_be_visible()
            if not page.evaluate("""()=>{
                const nodes=["#mobile-chart-title",".chart-commands #chart-options summary"].map(
                    s=>document.querySelector(s)?.getBoundingClientRect());
                return nodes.every(b=>b?.width && b.left>=0 && b.right<=innerWidth &&
                    Math.abs(b.top+b.height/2-nodes[0].top-nodes[0].height/2)<3) &&
                    !document.querySelector("#chart-options #stack-show").checkVisibility() &&
                    !document.querySelector("#chart-options #edit-series").checkVisibility();
            }"""):
                return "miss","Expected Options beside the title with average and series editing inside",case["request"]
            expect(page.locator(".chart-tools .slideshow-launch:visible")).to_have_count(1)
        if issue := check_command_box(page, case):
            return "miss", issue, scenario
    if scenario:=case.get("checkSwitch"):
        if issue:=check_chart_transition(page,scenario,case.get("unsupportedEdits", [])):
            return "miss",issue,scenario
    if case.get("checkMainChartFocus"):
        if page.locator(".recession-comparison:visible").count() or not page.locator("#chart").is_visible():
            return "miss", "The previous chart obscures the new request", case["request"]
    if case.get("checkPathColorDrag"):
        if issue:=check_path_color_drag(page):
            return "miss",issue,case["request"]
    if case.get("mobileExportFooter") and page.evaluate("matchMedia('(max-width:640px)').matches"):
        if not page.evaluate("""()=>{
            const footer=document.querySelector('.chart-footer'), menus=document.querySelectorAll('#chart-export');
            if (!footer || menus.length!==1 || !footer.contains(menus[0])) return false;
            const rect=menus[0].querySelector('summary').getBoundingClientRect();
            const visible=selector=>[...document.querySelectorAll(selector)].filter(el=>el.offsetHeight);
            const plots=visible('.chart-section canvas');
            const controls=visible('.chart-section > .presets, #date-slider, .chart-footer .sources summary');
            return plots.length>0 && rect.height>=44 && Math.abs(rect.right-footer.getBoundingClientRect().right)<1 &&
                plots.every(el=>el.getBoundingClientRect().bottom<=rect.top) &&
                controls.every(el=>el.matches('summary') ? el.getBoundingClientRect().right<=rect.left :
                    el.getBoundingClientRect().bottom<=rect.top);
        }"""):
            return "miss", "Expected one bottom-right Export after the chart and date controls", case["request"]
    if case.get("checkNoChartOptions"):
        if page.locator("#chart-options:visible, .recession-option:visible, #series-label-toggle:visible").count():
            return "miss", "An unavailable setting is shown on the scatterplot", case["request"]
    if case.get("checkRebasedReading"):
        error = page.evaluate("""() => {
            const line = chart.data.datasets.find(d => d.isAnalysis);
            const value = line.data.findLast(Number.isFinite);
            const label = endpointText(line, value), message = latestChartReadings().message;
            if (message?.includes("undefined") || value < 300 || label !== value.toLocaleString("en-US", {maximumFractionDigits:2}) ||
                !message?.endsWith(" " + Number(value.toFixed(1)))) return {value, label, message};
        }""")
        if error:
            return "miss", "Expected latest index without source percent suffix", error
    if view := case.get("checkRecessionOptions"):
        control=page.locator("#recessions")
        expect(control).to_have_count(1)
        expect(control).to_be_hidden()
        open_chart_menu(page, "#chart-options")
        host="#chart-options .control-panel"
        expect(page.locator(host+" > .recession-option")).to_be_visible()
        expect(page.locator("#latest-values")).to_be_visible()
        if view=="outlook":
            expect(page.locator("#inflation-target")).to_be_visible()
        else:
            expect(page.locator(host+" > #series-label-toggle")).to_be_visible()
        before=control.is_checked()
        for target in (not before,before):
            page.locator("label.recession-option").click()
            if control.is_checked()!=target or page.evaluate("""()=>briefingView
                ? briefingView.model.showRecessions : chart.options.plugins.recessionBands.enabled""")!=target:
                return "miss","Direct checkbox did not change recession shading",view
        if page.viewport_size["width"]<=640:
            box=page.locator("label.recession-option").bounding_box()
            if box["height"]<44 or box["x"]<0 or box["x"]+box["width"]>page.viewport_size["width"]:
                return "miss","Recessions tap target clipped or too small",box
        page.keyboard.press("Escape")
    if heading := case.get("singleChartHeading"):
        confirmation=page.locator(".command-result")
        mobile=page.viewport_size["width"]<=640
        if mobile:
            expect(page.locator("#mobile-chart-title")).to_be_visible()
            expect(confirmation).to_have_class(re.compile(r"\brepeats-selection\b"))
            if confirmation.bounding_box()["height"]>1:
                return "miss","Duplicate mobile status",confirmation.inner_text()
        if heading=="trend":
            title=page.locator("#briefing-title")
            expect(page.locator("#briefing-subtitle")).to_be_visible()
            if mobile:
                expect(page.locator("#mobile-chart-title")).to_have_text(title.text_content())
                if title.bounding_box()["height"]>1:
                    return "miss","Repeated horizon heading",None
            elif title.bounding_box()["height"]<10:
                return "miss","Desktop heading missing",None
            if title.text_content()!=page.evaluate("currentExportTitle()"):
                return "miss","Export lost the horizon title",None
        if mobile and (topic := case.get("rememberTopic")):
            menu=page.locator("#menu-interactive")
            menu.locator("summary").click()
            expect(menu.locator("#"+topic)).to_be_visible()
            menu.locator('[aria-controls="topic-markets"]').click()
            expect(menu.locator("#"+topic)).to_be_hidden()
            menu.locator("summary").click()
            menu.locator("summary").click()
            expect(menu.locator("#topic-markets")).to_be_visible()
            menu.locator('[aria-controls="topic-markets"]').click()
            expect(menu.locator(".topic-charts:visible")).to_have_count(0)
            menu.locator("summary").click()
    if case.get("checkHelpResizeFocus"):
        original = page.viewport_size
        try:
            page.set_viewport_size({"width": 840, "height": 780})
            guide = page.locator(".command-guide")
            guide.locator("summary").press("Enter")
            page.keyboard.press("Tab")
            expect(guide.locator('[role="tab"]:focus')).to_have_count(1)
            page.set_viewport_size({"width": 375, "height": 780})
            expect(guide).to_be_hidden()
            trigger = page.locator("#menu-calculators > summary")
            expect(trigger).to_be_focused(timeout=1200)
            page.keyboard.press("Enter")
            page.keyboard.press("Tab")
            expect(page.locator("#menu-calculators button:focus")).to_have_count(1)
            page.keyboard.press("Escape")
            expect(trigger).to_be_focused()
            expect(page.locator("#menu-calculators[open]")).to_have_count(0)
            page.keyboard.press("Shift+Tab")
            charts = page.locator("#menu-interactive")
            expect(charts.locator("summary")).to_be_focused()
            page.keyboard.press("Enter")
            page.keyboard.press("Tab")
            expect(charts.get_by_role("searchbox")).to_be_focused()
            page.keyboard.press("Tab")
            topic = charts.locator(".topic-toggle").first
            expect(topic).to_be_focused()
            expect(topic).to_have_attribute("aria-expanded", "false")
            page.keyboard.press("Enter")
            expect(topic).to_have_attribute("aria-expanded", "true")
            page.keyboard.press("Tab")
            page.keyboard.press("Escape")
            expect(charts.locator("summary")).to_be_focused()
            page.keyboard.press("Enter")
            expect(topic).to_have_attribute("aria-expanded", "true")
            expect(charts.locator("#topic-inflation")).to_be_visible()
            page.keyboard.press("Escape")
        finally:
            page.set_viewport_size(original)
    if kind := case.get("checkChartMenus"):
        mobile=page.evaluate("matchMedia('(max-width:640px)').matches")
        if not mobile:
            options = page.locator("#chart-options summary").bounding_box()
            export = page.locator("#chart-export summary").bounding_box()
            if not options or not export or abs(options["y"] - export["y"]) > 2 or not (
                0 <= export["x"] - options["x"] - options["width"] <= 16
            ) or export["y"] >= page.locator("#chart").bounding_box()["y"]:
                return "miss", "Export must sit beside Options above the chart", [options, export]
        for selector in ("#chart-options", "#chart-export"):
            menu = page.locator(selector)
            expect(menu.locator("summary")).to_be_visible()
            expect(menu.locator(".control-panel")).to_be_hidden()
            open_chart_menu(page, selector)
            if not menu.evaluate("""(el, above) => {
                const panel=el.querySelector('.control-panel').getBoundingClientRect();
                const button=el.querySelector('summary').getBoundingClientRect();
                return above ? panel.bottom<=button.top+1 : panel.top>=button.bottom-1;
            }""", mobile and selector=="#chart-export"):
                return "miss", "Footer menus must open up and toolbar menus down", selector
            if not menu.locator(".control-panel").evaluate("e=>e.getBoundingClientRect().left>=0 && e.getBoundingClientRect().right<=innerWidth"):
                return "miss", "Chart menu outside viewport", selector
            page.keyboard.press("Escape")
            expect(menu.locator("summary")).to_be_focused()
            expect(menu.locator(".control-panel")).to_be_hidden()
        for selector, attr in [("#recessions", "checked"), ("#series-label-toggle", "aria-pressed")]:
            control = page.locator(selector)
            def state():
                return control.is_checked() if attr=="checked" else control.get_attribute(attr)=="true"
            before = state()
            for target in [not before, before]:
                click_chart_action(page, selector)
                if state()!=target:
                    return "miss", "Chart option failed to toggle", [kind, selector]
        export = open_chart_menu(page, "#chart-export")
        for action in ["#csv","#png","#share"]:
            expect(export.locator(action)).to_be_visible()
        title = export.locator("#png-title")
        suggested = page.evaluate("currentExportTitle()")
        expect(title).to_have_value(suggested)
        title.fill("Canceled")
        page.keyboard.press("Escape")
        expect(export.locator("summary")).to_be_focused()
        open_chart_menu(page, "#chart-export")
        expect(title).to_have_value(suggested)
        title.fill(case["pngMenuTitle"])
        page.evaluate("""() => {
            window.originalPNG=createChartPNG;
            createChartPNG=t=>{window.savedTitle=t; return window.originalPNG(t)};
        }""")
        try:
            with page.expect_download(timeout=10000) as saved:
                export.locator("#png").click()
            if not saved.value.suggested_filename.endswith(".png") or page.evaluate("window.savedTitle") != case["pngMenuTitle"]:
                return "miss", "One-tap PNG download ignored the inline title", kind
            expect(export.locator(".control-panel")).to_be_hidden()
        finally:
            page.evaluate("()=>{createChartPNG=window.originalPNG; delete window.originalPNG; delete window.savedTitle}")
    if links := case.get("checkCompanionLinks"):
        actual = page.locator("[data-source-series]:not([hidden]) .companion-links a").evaluate_all(
            "els=>els.map(a=>a.href)")
        if sorted(actual) != sorted("https://econheatmap.org/" + url for url in links):
            return "miss", "Sources must match all selected companion measures", actual
    if expected_bars := case.get("checkStackSum"):
        info = page.evaluate("""()=>{
            const ds=chart.data.datasets, bars=ds.filter(d=>d.stack==="contributions");
            const i=chart.data.labels.findLastIndex((_,i)=>bars.every(d=>Number.isFinite(d.data[i])));
            if(!bars.length || i<0)return null;
            const pos=chart.getDatasetMeta(ds.indexOf(bars[0])).data[i].getCenterPoint();
            chart.tooltip.setActiveElements(ds.map((_,datasetIndex)=>({datasetIndex,index:i})),pos);
            const tip=document.querySelector("#chart-tooltip:not([hidden]) .chart-tooltip-total");
            const info=[bars.length,tip?.textContent,bars.reduce((v,d)=>v+d.data[i],0).toFixed(2)];
            chart.tooltip.setActiveElements([],pos);
            return info;
        }""")
        caption = "Visible subtotal" if case.get("checkSubtotal") else "Total contribution"
        if not info or info[:2] != [expected_bars, caption + info[2].replace("-0.00","0.00") + " pp"]:
            return "miss", "Contribution total must sum only the unrounded bars", info
    if years := case.get("checkManualRange"):
        # Use the visible command box too. The API-only snapshot does not write its reply.
        reveal_command_box(page)
        field = page.locator("#chart-command")
        field.fill(case["request"])
        field.press("Enter")
        message = page.locator(".chart-commands .command-result")
        expect(message).to_contain_text("2020-01 to ")
        page.locator(f'[data-years="{years}"]').first.click()
        start, end = page.evaluate("[document.getElementById('start').value,document.getElementById('end').value]")
        if start[:4] != str(int(end[:4]) - int(years)) or message.inner_text().strip() != f"Showing {start} to {end}.":
            return "miss", "Date reply contradicted the edited range", message.inner_text()
    if missing := case.get("checkMissingMonth"):
        if not page.evaluate("m=>chart.data.labels.includes(m)", missing):
            page.locator('[data-years="all"]').first.click()
        canvas = page.locator("#chart")
        canvas.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
        missing_count = case.get("missingCount", 1)
        points = page.evaluate("""([m,count])=>{
            const i=chart.data.labels.indexOf(m);
            if(i<1 || !chart.data.datasets.every(d=>d.data.slice(i,i+count).every(v=>v===null))
                || !chart.data.datasets.some(d=>Number.isFinite(d.data[i+count])))return [];
            return Array.from({length:count+1},(_,j)=>[chart.scales.x.getPixelForValue(i+j),chartDateLabel(chart.data.labels[i+j])]);
        }""", [missing, missing_count])
        if not points:
            return "miss", "Missing month was absent or filled in", missing
        tip = page.locator("#chart-tooltip")
        for index, (x, title) in enumerate(points):
            canvas.click(position={"x":x,"y":110})
            expect(tip).to_be_visible()
            expect(tip.locator(".chart-tooltip-date")).to_contain_text(title)
            if index < missing_count:
                expect(tip).to_contain_text("Data unavailable")
            else:
                expect(tip).not_to_contain_text("Data unavailable")
    if interaction := case.get("checkChartInteraction"):
        issue = check_chart_interaction_review(page, interaction)
        if issue:
            return "miss", issue, interaction
    if case.get("checkVacancyLabels"):
        page.locator("#series-picker summary").first.click()
        page.locator("#series-search").fill("job openings")
        for key in ("jtsjol", "jtsjor", "jts1000jol", "jts1000jor"):
            choice = page.locator(f'#series-picker label:has(input[value="{key}"])')
            if page.evaluate("id=>selected.includes(id)",key):
                choice=page.locator("#picker-selected-list .picker-selected-name").nth(page.evaluate("id=>selected.indexOf(id)",key))
            choice.first.wait_for(state="visible", timeout=5000)
            labels = [choice.first.inner_text(),page.evaluate("id=>legendSeriesName(data.series.find(s=>s.id===id))",key)]
            if any(("thousand" if key.endswith("jol") else "%") not in name.lower() for name in labels):
                return "miss", "Job opening rates and levels need units", [key,labels]
        page.keyboard.press("Escape")
    if case.get("checkIndependentDates"):
        page.locator("#slider-end-button").click()
        page.keyboard.press("Escape")
        if page.locator("#date-range-picker").is_visible() or not page.locator("#slider-end-button:focus").count():
            return "miss", "Escape should close the date picker and return focus to To", None
    if scenario := case.get("checkLaborSweep"):
        if issue := check_labor_sweep(page, scenario):
            return "miss", issue, scenario
    if case.get("checkDemographicInteraction"):
        issue=check_demographic_interaction(page,case["checkDemographicInteraction"])
        if issue:
            return "miss",issue,case["checkDemographicInteraction"]
    if case.get("checkFlowEdits") or case.get("checkStateWindow"):
        if case.get("checkStateWindow"):
            for key,value in [("compare","state"),("measure","unemployment")]:
                page.locator("#labor-"+key).select_option(value)
                page.wait_for_function("!$('labor-measure').disabled")
        page.locator('[data-years="1"]').first.click()
        window = """() => [$("start").value,$("end").value,document.querySelector('[data-years="1"]').ariaPressed]"""
        before = page.evaluate(window)
        if case.get("checkFlowEdits"):
            page.locator('#flow-grid [data-flow="EU"]').click()
            page.wait_for_function("!$('flow-grid').disabled && selected.length===2")
            page.locator("#legend .remove-series").first.click()
            page.wait_for_function("selected.length===1")
            summary = page.locator(".command-result").inner_text()
            if "Employed → Unemployed" not in summary or "Unemployed → Employed" in summary:
                return "miss", "Removed flow still appears in summary", summary
        else:
            picker=page.locator("#labor-states")
            picker.locator("summary").click()
            picker.locator("input[type=search]").fill("New York")
            picker.locator('input[value="ny"]').click()
            page.wait_for_function("!$('labor-measure').disabled && selected.length===3")
        if before[2]!="true" or page.evaluate(window)!=before:
            return "miss","Comparison changed the one-year window",[before,page.evaluate(window)]
    if case.get("checkOilHistory"):
        page.locator("#oil-views button").last.click()
        page.wait_for_function("briefingView?.model.oilHistory==='brent'")
        if page.evaluate(SNAPSHOT,None)["oilHistory"]!="brent":
            return "miss","Missing display-only Brent history",None
        if not page.evaluate("""async()=>{
            const original=saveChartCSV;
            let count=0;
            saveChartCSV=()=>count++;
            try {await $("csv").onclick();} finally {saveChartCSV=original;}
            return !count && !document.querySelector("#briefing-subtitle a") &&
              !document.querySelector("#oil-controls .slideshow-launch") &&
              !document.querySelector("#chart").getAttribute("aria-label").includes("CSV");
        }"""):
            return "miss","Brent history exposed a data export",None
        for benchmark,view in [("brent","brent"),("wti","monthly")]:
            if benchmark=="wti":
                page.locator("#oil-benchmark").select_option(benchmark)
                page.wait_for_function("briefingView.model.oilHistory==='monthly'")
            stem=page.evaluate("briefingExportSuffix(briefingView.model)")
            if not stem.startswith(benchmark+"-futures-history-"):
                return "miss","Missing oil history export name",stem
            if issue := check_export_png_file(page,stem):
                return "miss",issue,stem
            ranges=page.evaluate("briefingView.model.ranges")
            if benchmark=="brent" and case.get("checkBrentArchive"):
                if not {1,3,6,12,0}.issubset(ranges):
                    return "miss","Missing extended Brent ranges",ranges
            for index,months in enumerate(ranges):
                page.locator("#oil-ranges button").nth(index).click()
                page.wait_for_function("n=>briefingView.model.months===n",arg=months)
                if page.evaluate(SNAPSHOT,None)["oilHistory"]!=view:
                    return "miss","Oil history range failed",[benchmark,months]
                if benchmark=="brent" and not months and case.get("checkBrentArchive"):
                    if not page.evaluate("""()=>{
                        const {rows,blocks}=briefingView.model;
                        const days=[...new Set(blocks.flatMap(b=>b.dates))];
                        return rows.length===days.length && days.length>=250 &&
                          days[0]<="2025-12-23" && days.at(-1)===briefingView.model.date &&
                          days.every((day,i)=>day===rows[i].day && day===chart.data.labels[i]) &&
                          blocks.every(b=>b.dates.every((d,i)=>days[b.index+i]===d));
                    }"""):
                        return "miss","All must show every available Brent session",None
                if benchmark=="brent" and case.get("checkBrentStroke"):
                    # Observe the actual stroke transform. Stretching a raster or
                    # the pen itself produces different widths at different slopes.
                    widths=page.evaluate("""()=>{
                        const {engine,model}=briefingView;
                        const colors=model.lines.map(l=>l.color);
                        function measure(target,paint){
                            const ctx=target.getContext("2d"),stroke=ctx.stroke,seen=new Map();
                            ctx.stroke=function(path){
                                if (path instanceof Path2D && colors.includes(this.strokeStyle)){
                                    const t=this.getTransform();
                                    seen.set(this.strokeStyle,[Math.hypot(t.a,t.b),Math.hypot(t.c,t.d)]
                                      .map(scale=>+(this.lineWidth*scale).toFixed(2)));
                                }
                                return stroke.apply(this,arguments);
                            };
                            try {paint();} finally {ctx.stroke=stroke;}
                            return colors.map(color=>seen.get(color));
                        }
                        const png=document.createElement("canvas");
                        png.width=2220;png.height=1000;
                        const config=engine.configuration(model,true);
                        config.options.devicePixelRatio=1;
                        return [measure(chart.canvas,()=>chart.draw()),chart.currentDevicePixelRatio,
                          measure(png,()=>new Chart(png,config).destroy())];
                    }""")
                    screen,ratio,png=widths
                    if screen!=[[round(2*ratio,2)]*2]*3 or png!=[[4,4]]*3:
                        return "miss","Brent line width depends on the image scale",widths
            page.locator("#oil-labels").evaluate("e=>e.click()")
            if not page.evaluate("chart.options.plugins.legend.display && !$('oil-labels').checked"):
                return "miss","Oil history legend did not replace labels",benchmark
            page.locator("#oil-labels").evaluate("e=>e.click()")
        page.locator("#oil-views button").first.click()
        page.wait_for_function("!briefingView.model.oilHistory")
        if not page.evaluate(SNAPSHOT,None)["oilCurve"]:
            return "miss","Existing WTI curve and CSV did not return",None
        page.locator("#oil-benchmark").select_option("brent")
        page.wait_for_function("briefingView.model.benchmark==='Brent' && $('csv').disabled")
    if case.get("checkOilReturn"):
        keep_latest_oil_month(page)
        page.locator("#oil-months").get_by_role("button",name="+ Add month").click()
        page.wait_for_function("chart.data.datasets.length===2")
        reveal_command_box(page)
        page.locator("#chart-command").fill("show the Treasury-implied rate path")
        page.locator("#chart-command").press("Enter")
        page.locator("#treasury-curve-close").click(timeout=PRESET_COMMAND_TIMEOUT_MS)
        page.locator("#oil-months").wait_for(state="visible")
        summary = page.locator(".command-result").inner_text()
        if not page.locator("#oil-months").is_visible() or re.search("fed funds|treasury",summary,re.I):
            return "miss", "Oil chart retained the rate path caption", summary
    if case.get("oilSource"):
        source = page.evaluate("() => briefingView?.model.source")
        if source != case["oilSource"]:
            return "miss", "Unexpected WTI source", source
    if case.get("cleanPathPng"):
        path_png=page.evaluate("""async()=>{
            const live=recessionChart || treasuryCurveChart;
            const index=live.data.datasets[0].data.findIndex(v=>v!=null);
            const pos=live.getDatasetMeta(0).data[index].getCenterPoint();
            const select=items=>{
                live.setActiveElements(items);
                live.tooltip.setActiveElements(items,pos);
                live.update("none");
            };
            select([]);
            const clean=await createChartPNG();
            select([{datasetIndex:0,index}]);
            const active=!!live.tooltip.opacity, hovered=await createChartPNG();
            const size=await createImageBitmap(hovered);
            const a=new Uint8Array(await clean.arrayBuffer()),b=new Uint8Array(await hovered.arrayBuffer());
            const result={width:size.width,active,retained:!!live.tooltip.opacity,
                same:a.length===b.length && a.every((v,i)=>v===b[i])};
            size.close();
            select([]);
            return result;
        }""")
        if not all(path_png.values()) or path_png["width"]!=2400:
            return "miss", "PNG should be full resolution and independent of live hover state",path_png
    if note:=case.get("pngFootnote"):
        png_text=page.evaluate("""async()=>{
            const pen=CanvasRenderingContext2D.prototype, fill=pen.fillText, written=[];
            pen.fillText=function(t,...args){written.push(String(t));return fill.call(this,t,...args)};
            try {await createChartPNG();return written.join(" ");}
            finally {pen.fillText=fill;}
        }""")
        if png_text.count(note)!=1:
            return "miss","Include the weighting method once in the export",png_text
    if case.get("checkChartDownloads"):
        if page.locator(".genie-downloads, #excel, #spending-excel, #labor-excel").count():
            return "miss", "All-data Excel menu still present", case["request"]
        menu = open_chart_menu(page, "#chart-export")
        if not all(page.locator(selector).is_visible() for selector in ("#csv", "#png")):
            return "miss", "Individual chart downloads missing", case["request"]
        menu.locator("summary").click()
    if width := case.get("defaultBarWidth"):
        widths = page.evaluate("""() => chart.data.datasets.filter(d=>(d.type || chart.config.type)==="bar")
            .map(d=>d.barPercentage*100)""")
        if not widths or any(value != width for value in widths):
            return "miss", "Unexpected default contribution bar width", widths
    if "slideshow" in case:
        if issue := check_slideshow(page,case["slideshow"],case.get("compactSlideshow"),case.get("defaultSpeed")):
            return "miss",issue,case["request"]
    if palette := case.get("checkStackPalette"):
        fills = page.evaluate("stackedChartDatasets().map(d=>d.backgroundColor)")
        if fills != palette:
            return "miss", "Expected contrasting stacked bar colors", fills
    if case.get("group")=="Phone rotation and short menus" and case.get("toolButton") in ("Inflation breadth","Inflation contributions","Custom inflation","Cyclical and acyclical inflation","Crude oil futures curve","Treasury yield curve") and page.viewport_size["width"]<640:
        original=page.viewport_size
        export=open_chart_menu(page,"#chart-export")
        field=export.locator("#png-title")
        field.fill("My chart title")
        try:
            for size in ({"width":844,"height":312},original):
                page.set_viewport_size(size)
                expect(field).to_be_visible(timeout=3000)
                expect(field).to_have_value("My chart title")
                expect(export.locator("#png")).to_be_visible()
        finally:
            page.set_viewport_size(original)
            if export.evaluate("n=>n.open"):
                export.locator("summary").click()
    if suffix := case.get("checkExportSuffix"):
        if page.evaluate("interactiveExportSuffix()")!=suffix:
            return "miss","Export must refer to the visible chart",suffix
    if outlook := case.get("checkOutlookLabels"):
        check=page.evaluate("""()=>{
            const model=briefingView.model;
            return [briefingExportSuffix(model),model.sourceKey,model.note,model.subtitle];
        }""")
        if "-"+check[1]+"-" not in check[0] or (outlook["noteOnce"] and check[2] and check[2] in check[3]):
            return "miss","Key the download to its source and avoid duplicate notes",check
    if large := case.get("checkLargePlot"):
        if large.get("direct"):
            page.select_option("#labor-compare","race")
            page.select_option("#labor-within","25-54")
            page.select_option("#labor-measure","unemployment")
            page.wait_for_function("!pendingChartLoad() && !$('labor-adjustment').hidden")
            page.locator('.presets [data-years="5"]').click()
            page.evaluate("setSeriesLabelMode('direct')")
        else:
            page.select_option("#contribution-rate","three")
            page.wait_for_function("!pendingChartLoad() && chart.data.datasets[0].economicRate==='three'")
            page.locator('.presets [data-years="2"]').click()
        for size in large["sizes"]:
            problems=page.evaluate("""async size=>{
                await runChartCommand("set chart font size to "+size+" pixels");
                await document.fonts.ready;
                const errors=[], pen=CanvasRenderingContext2D.prototype, write=pen.fillText;
                const dates=new Map();
                pen.fillText=function(text,...args){
                    if (typeof text==="string" && (this.canvas===chart.canvas || this.canvas.width===2200)){
                        const m=this.getTransform(), width=this.measureText(text).width;
                        if (/^[A-Z][a-z]{2} [0-9’]+$/.test(text) && !m.b) {
                            const x=m.e/m.a+args[0], end=dates.get(this.canvas) ?? -Infinity;
                            if (x-width/2<end+2) errors.push(text+" overlaps adjacent date");
                            dates.set(this.canvas,x+width/2);
                        }
                        if (m.b && text.includes("percentage points") && width>this.canvas.height/Math.abs(m.b))
                            errors.push("Clipped "+text);
                    }
                    return write.call(this,text,...args);
                };
                try {
                    chart.draw();
                    await createChartPNG("Inflation and the labor market before and after the pandemic with a comparison of the most recent published observations");
                    if (chartText.dateLabelSize!==size) errors.push("Font edit failed");
                    if (!dates.size) errors.push("No dates rendered");
                    return errors;
                } finally {pen.fillText=write;}
            }""",size)
            if problems:
                return "miss","Large text overlaps on screen or in PNG",problems
    if case.get("checkBasketAxisPng"):
        page.select_option("#basket-rate","monthly")
        page.wait_for_function("!pendingChartLoad()")
        page.evaluate("setSeriesLabelMode('direct')")
        labels=page.evaluate("""async ()=>{
            await runChartCommand('label the y axis "Price changes (%)"');
            const pen=CanvasRenderingContext2D.prototype, write=pen.fillText, labels=[];
            pen.fillText=function(text,...args){
                if (this.canvas.width>=2200) labels.push(String(text));
                return write.call(this,text,...args);
            };
            try {await createChartPNG("Custom prices");return labels;}
            finally {pen.fillText=write;}
        }""")
        if "Price changes (%)" not in labels or "Rate · m/m" not in labels:
            return "miss","Keep the shared rate after an axis rename",labels
    if unit := case.get("checkReadingUnit"):
        reading=page.evaluate("""()=>{
            const d=chart.data.datasets[0], index=d.data.findLastIndex(Number.isFinite);
            const pos=chart.getDatasetMeta(0).data[index].getCenterPoint();
            chart.tooltip.setActiveElements([{datasetIndex:0,index}],pos);
            const tip=$("chart-tooltip"), v=tip.querySelector(".chart-tooltip-value");
            const result=[v?.textContent, v?.getAttribute("aria-label"), tip.scrollWidth<=tip.clientWidth];
            chart.tooltip.setActiveElements([],pos);
            return result;
        }""")
        if not reading[0] or unit not in reading[0] or not reading[1] or len(reading[0])>30 or not reading[2]:
            return "miss","Keep compact units and the original accessible reading",reading
    if case.get("checkStatisticLine"):
        intact=page.evaluate("""async ()=>{
            const stat=displayedScatter.plots[0].regression.statistic;
            const pen=CanvasRenderingContext2D.prototype, draw=pen.fillText;
            let printed=false;
            pen.fillText=function(text,...args){
                if(this.canvas.width===2400 && String(text).includes(stat)) printed=true;
                return draw.call(this,text,...args);
            };
            try {await createChartPNG();return printed;}
            finally {pen.fillText=draw;}
        }""")
        if not intact:
            return "miss","Keep the regression statistic and its value on the same PNG line",None
    if case.get("checkOkunBase"):
        page.locator("#quarterly").click()
        cursor=page.locator("#ok-cursor")
        for key,kind in [("Home","Actual"),("ArrowRight","Forecast"),("End","Target")]:
            cursor.press(key)
            if not all(s.startswith(kind+" · ") for s in (page.locator("#ok-gap-date").inner_text(),cursor.get_attribute("aria-valuetext"))):
                return "miss","Identify the base quarter as actual and later estimates as forecasts",kind
    if case.get("group")=="Historical labor readings":
        filename,first,last=page.evaluate("()=>{const m=briefingView.model;return [briefingExportSuffix(m),m.dates[0],m.dates.at(-1)]}")
        if not filename or not filename.endswith(last) or first not in filename:
            return "miss","Export filename must match the plotted labor history",filename
    if spec := case.get("mixedMonthlyCSV"):
        for i, rate in enumerate(spec["rates"]):
            open_series_controls(page)
            page.locator("#legend .series-choice .series-options").nth(i).click(timeout=5000)
            page.locator("#series-editor .series-rate").select_option(rate)
            page.get_by_role("button", name="Done", exact=True).first.click()
        with page.expect_download() as saved:
            click_chart_action(page, "#csv")
        with saved.value.path().open(encoding="utf-8-sig", newline="") as stream:
            header, *rows = csv.reader(stream)
        expected = page.evaluate("""([ids,rates,dates])=>ids.map((id,i)=>{
            const source=data.series.find(s=>s.id===id).rates[rates[i]];
            return [chart.data.datasets.find(d=>d.seriesId===id).data, dates.map(d=>source[data.dates.indexOf(d)])];
        })""", [case["result"]["series"], spec["rates"], [row[0] for row in rows]])
        for i, label in enumerate(spec["headers"], 1):
            values = [float(row[i]) for row in rows]
            if len(values)!=12 or any(values!=column for column in expected[i-1]) or label not in header[i]:
                return "miss", "Expected monthly and annualized percentages matching the plot", [header, rows[:1]]
    if spec := case.get("checkQuarterExport"):
        if edit := spec.get("edit"):
            edit_inflation_rate(page, edit)
            click_chart_history(page)
            click_chart_history(page, "Redo")
        with page.expect_download() as saved:
            click_chart_action(page, "#csv")
        with saved.value.path().open(encoding="utf-8-sig") as stream:
            header, *rows = csv.reader(stream)
        export = page.evaluate("""async () => {
            const labels=[], proto=CanvasRenderingContext2D.prototype, draw=proto.fillText;
            proto.fillText=function(text,...args){
                if (this.canvas.width===2200) labels.push(String(text));
                return draw.call(this,text,...args);
            };
            try { await createChartPNG(); } finally { proto.fillText=draw; }
            const cpi=chart.data.datasets.find(d=>d.seriesId==="cpi");
            const hover=chartTooltipEntry({dataset:cpi,dataIndex:0,raw:cpi.data[0]},"series").period;
            return {axis:cpi.yAxisID, hover, values:cpi.data, text:labels.join(" ")};
        }""")
        if (spec["csv"] not in header[1] or export["axis"] != spec["axis"] or export["hover"] != spec["hover"] or
                spec["png"] not in export["text"] or spec["exclude"] in export["text"] or
                (edit and ([row[0] for row in rows] != [f"2023 Q{i}" for i in range(1,5)] or
                           abs(float(rows[0][1])-spec["first"]) > 1e-6 or
                           [float(row[1]) for row in rows] != export["values"]))):
            return "miss", "Quarterly export disagrees with the edited CPI chart", [header, rows[:1], export]
    if once := case.get("checkPngOnce"):
        label=page.evaluate("pngDataset(chart.data.datasets[0]).label")
        if label.count(once)!=1 or "High school of less" in label:
            return "miss","Use the complete reporting horizon once in the key",label
    if case.get("checkProjectionEdge"):
        hit=page.evaluate("""()=>{
            const a=chart.chartArea, box=chart.canvas.getBoundingClientRect();
            const x=a.right-1, y=(a.top+a.bottom)/2;
            chart.canvas.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,
                clientX:box.left+x,clientY:box.top+y}));
            return chartDateLabel(chart.data.labels.at(-1));
        }""")
        page.wait_for_function("!$('chart-tooltip').hidden",timeout=4000)
        tip=page.locator("#chart-tooltip").inner_text()
        if hit not in tip or "Data unavailable" in tip or "…BO " in tip:
            return "miss","The last plotted budget observation must remain reachable",tip
    if case.get("centeredEndpoint"):
        labels = page.evaluate("""() => seriesLabelInteractions.get(chart).boxes.map(box=>box.text)""")
        if sorted(labels) != ["Unemployment", "Unemployment · 4m centered avg"]:
            return "miss", "Distinguish the centered average from its source at the endpoints", labels
    if case.get("checkDirectPng") or case.get("checkLaborPngContext") or case.get("checkContributionGap") or any(
        case.get(k) for k in ("checkPastCurveLabels","checkSFRate","checkCpiTimingNote","checkMixedBasketRate")
    ):
        def labels_on_export(title=None):
            return page.evaluate("""async title=>{
                const proto=CanvasRenderingContext2D.prototype, write=proto.fillText, labels=[];
                proto.fillText=function(text,...args) {
                    if([2200,2320,2400].includes(this.canvas.width)) labels.push(String(text));
                    return write.call(this,text,...args);
                };
                try {
                    const png=await createChartPNG(title===null ? undefined : title);
                    if (!png.size) throw Error("Empty PNG");
                    return labels;
                } finally {proto.fillText=write;}
            }""",title)
        if case.get("checkPastCurveLabels"):
            page.locator("#curve-dates input").first.fill("2008-12-31")
            page.wait_for_function("treasuryCurveChart.curveDates[0]==='2008-12-31'")
            dates=page.evaluate("treasuryCurveChart.data.datasets.map(d=>d.label)")
            for toggle in (True,False):
                page.locator("#curve-labels").evaluate("(el,on)=>{if(el.checked!==on)el.click()}",toggle)
                labels=" ".join(labels_on_export())
                if len(dates)<3 or any(date not in labels for date in dates):
                    return "miss","Retain every comparison date in saved Treasury charts",labels
        elif sf := case.get("checkSFRate"):
            page.select_option("#contribution-basket","Core goods")
            page.select_option("#contribution-rate",sf["rate"])
            page.wait_for_function("rate=>!pendingChartLoad() && chart.data.datasets.every(d=>d.economicRate===rate)",arg=sf["rate"])
            page.evaluate("runChartCommand('SF Fed format')")
            for title in (None,"Cost pressures",""):
                labels=labels_on_export(title)
                if sf["label"] not in " ".join(labels):
                    return "miss","Keep the inflation rate when the comparison table replaces the key",labels
        elif case.get("checkCpiTimingNote"):
            page.select_option("#contribution-index","CPI")
            page.select_option("#contribution-basket","Core services")
            page.wait_for_function("!pendingChartLoad()")
            page.evaluate("setSeriesLabelMode('direct')")
            labels=" ".join(labels_on_export())
            if "Not seasonally adjusted" not in labels or "NSA series" in labels:
                return "miss","Clarify seasonal adjustment when every timing bar is unadjusted",labels
        elif case.get("checkMixedBasketRate"):
            page.select_option("#basket-rate","annualized")
            for name in ("trend","trim","core"):
                page.locator("#basket-"+name).evaluate("e=>{if(!e.checked)e.click()}")
                page.wait_for_function("!pendingChartLoad()")
            for mode in ("direct","legend"):
                page.evaluate("m=>setSeriesLabelMode(m)",mode)
                labels=" ".join(labels_on_export("Cost pressures"))
                if "1-month annualized" not in labels or "annual trend" not in labels.lower():
                    return "miss","Show the custom rate and distinguish the annual trend comparison",labels
        elif case.get("checkLaborPngContext"):
            page.select_option("#labor-compare","race")
            page.select_option("#labor-within","25-54")
            page.select_option("#labor-measure","unemployment")
            page.wait_for_function("!pendingChartLoad() && !$('labor-adjustment').hidden")
            page.locator('.presets [data-years="2"]').click()
            for mode in ("legend","direct"):
                page.evaluate("m=>setSeriesLabelMode(m)",mode)
                notes=" ".join(labels_on_export("Labor market"))
                if "Not seasonally adjusted" not in notes or "NSA series" in notes or "October 2025" not in notes:
                    return "miss","Specify adjustment and the missing household survey month",notes
        else:
            check=case.get("checkDirectPng",{})
            rate=check.get("rate") or case["checkContributionGap"]
            if "view" in check:
                page.locator('#cyclical-pce [data-view="'+check["view"]+'"]').click()
                page.wait_for_function("!pendingChartLoad()")
                page.locator('#cyclical-pce [data-rate="'+rate+'"]').click()
            elif "basket" in check or "checkContributionGap" in case:
                page.select_option("#contribution-index",check.get("index","CPI"))
                page.select_option("#contribution-basket",label=check.get("basket","Services"))
                page.select_option("#contribution-rate",rate)
            page.wait_for_function("rate=>!pendingChartLoad() && chart.data.datasets.every(d=>d.economicRate===rate)",arg=rate)
            if check:
                page.evaluate("setSeriesLabelMode('direct')")
                for title in (None,"My comparison",""):
                    labels=labels_on_export(title)
                    if (title and title not in labels) or sum(s.endswith(" · "+check["expect"]) for s in labels)!=1:
                        return "miss","A directly labelled export needs its rate exactly once",labels
                    if check.get("keepRateTogether") and " ".join(labels).count(check["expect"]) != 1:
                        return "miss","The rate must stay together without a repeated fragment",labels
            else:
                page.locator('.presets [data-years="2"]').click()
                for mode in ("legend","direct"):
                    page.evaluate("m=>setSeriesLabelMode(m)",mode)
                    labels=labels_on_export()
                    if " ".join(labels).count("October 2025")!=1:
                        return "miss","Explain missing CPI contributions once",labels
    if month := case.get("checkCpiBreadthGap"):
        if issue := check_cpi_breadth_gap(page, month):
            return "miss", issue, case["request"]
    if concise := case.get("checkConciseNote"):
        if concise=="breadth":
            note=page.locator("#band-note").text_content()
            if len(note)>215 or "linear interpolation" not in note or "year-over-year" not in note:
                return "miss","Keep CPI weights and gap treatment in one short note",note
        elif concise=="treasury":
            note=page.locator("#treasury-curve-source").text_content()
            if len(note)>220 or "term premiums" not in note or "New York Fed ACM model" not in note:
                return "miss","Keep the rate path method and its source together",note
        else:
            note=page.locator("#chart-note").text_content()
            adjusted="is not seasonally adjusted" if concise=="year" else "is seasonally adjusted"
            if adjusted not in note or len(note)>170:
                return "miss","Describe only the adjustment of the plotted CPI rate",note
    if caption := case.get("checkScatterCaption"):
        summary = page.evaluate("displayedScatter?.summary")
        if not summary or not summary.startswith(caption):
            return "miss", "Incorrect observation count in scatter chart or PNG", summary
    if spec := case.get("checkAveragePng"):
        basket, rate, horizon = spec
        page.select_option("#contribution-index", "CPI")
        page.select_option("#contribution-basket", basket)
        page.select_option("#contribution-rate", rate)
        page.wait_for_function("r => stackedChartDatasets().length && stackedChartDatasets().every(d=>d.economicRate===r)", arg=rate)
        set_stack_average(page)
        page.wait_for_function("!!chart.data.stackAverage")
        missing_caption = page.evaluate("""async horizon=>{
            const draw=CanvasRenderingContext2D.prototype.fillText, labels=[];
            CanvasRenderingContext2D.prototype.fillText=function(text,...args){
                if (this.canvas.width===2400) labels.push(String(text));
                return draw.call(this,text,...args);
            };
            try {
                const png=await createChartPNG();
                if (!png.size || !labels.some(line=>line.endsWith(" · "+horizon))) return labels;
                labels.length=0;
                await createChartPNG("My CPI comparison");
                if (!labels.includes("My CPI comparison") || !labels.some(line=>line.endsWith(" · "+horizon))) return labels;
                return null;
            } finally { CanvasRenderingContext2D.prototype.fillText=draw; }
        }""",horizon)
        if missing_caption is not None:
            return "miss", "The bar-only comparison PNG must identify its rate and retain custom titles", missing_caption
    if context := case.get("checkNoteContext"):
        info = page.evaluate("""() => ({
            note:$("chart-note").textContent, title:currentExportTitle(),
            labels:chart.data.datasets.map(d=>pngDataset(d).label)
        })""")
        if ("manufacturing" in info["note"].lower()) != (context == "manufacturing"):
            return "miss", "Only use the manufacturing note for shipments and orders", info
        if any(v.lower().count("nominal") > 1 for v in [info["title"], *info["labels"]]):
            return "miss", "Show nominal once per title or legend entry", info
    if case.get("checkNsaRateLabels"):
        labels = page.evaluate("""() => {
            const ctx=chart.ctx, draw=ctx.fillText, text=[];
            ctx.fillText=function(value,...args){text.push(value);return draw.call(this,value,...args)};
            try { chart.draw(); } finally { ctx.fillText=draw; }
            return [$("legend").textContent,$("chart-analysis-legend").textContent,text.join(" ")];
        }""")
        if not ("NSA" in labels[0] and "NSA" in labels[1] and "Year-over-year" in labels[1]
                and labels[2].count("NSA")>=2 and "m/m" in labels[2] and "y/y" in labels[2]):
            return "miss", "Missing CPI adjustment or rate", labels
    if spec := case.get("checkHoverAndPng"):
        if issue := check_catalog_readout(page,spec):
            return issue
    if case.get("checkMobileHover") or case.get("checkHoverDecimals"):
        if issue := check_mobile_hover(page, case.get("checkMobileHover"), case.get("checkHoverDecimals")):
            return issue
    if names := case.get("checkContributionHover"):
        if issue := check_contribution_hover(page, names, "q/q ann." if "Real GDP" in names else "y/y"):
            return issue
    if case.get("checkBarWidth"):
        if problem := check_bar_width(page, read_only=case.get("appleDevice")):
            return "miss", problem, case["request"]
    if plot := case.get("checkPlotTap"):
        canvas=page.locator("#treasury-curve-canvas" if plot=="path" else "#chart")
        canvas.scroll_into_view_if_needed()
        x,y=page.evaluate("""p=>{
            const c=p==="path"?treasuryCurveChart:chart, a=c.chartArea;
            const dot=c.getDatasetMeta(0).data.find(d=>!d.skip && d.x>a.left+a.width*.3 && d.y>a.top && d.y<a.bottom);
            const box=c.canvas.getBoundingClientRect();
            return [box.left+dot.x+(p==="path"?3:0),box.top+dot.y];
        }""",plot)
        if case.get("appleDevice") or page.viewport_size["width"]<=640:
            if issue:=check_phone_tap(page,x,y,plot):
                return "miss",issue,plot
            if case.get("appleDevice") and plot=="line":
                page.locator("#legend .series-options").first.click()
                expect(page.locator("#series-editor")).to_be_visible()
                page.locator("#series-editor .series-done").click()
        else:
            page.mouse.click(x,y)
            page.locator(".chart-style-menu[open]").wait_for(timeout=4000)
            page.keyboard.press("Escape")
    if spec := case.get("checkIterateCustom"):
        if problem := check_iterate_custom(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkCustomReview"):
        if problem := check_custom_review(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkIterateBreadth"):
        if problem := check_iterate_breadth(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkBandsCoverage"):
        if problem := check_review_bands_coverage(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkReviewCurves"):
        if problem := check_review_curves(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkIterateJobs"):
        if problem := check_iterate_jobs(page, spec):
            return "miss", problem, spec["scenario"]
    if spec := case.get("checkReviewLabor"):
        if problem := check_review_labor(page, spec):
            return "miss", problem, spec["scenario"]
    if preset := case.get("checkPresetBack"):
        genie = page.url.split("?")[0]
        page.goto(genie + "?chart=" + preset, wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])")
        history_button = page.locator('[data-expect-view="history"]')
        history_button.click()
        page.wait_for_function("!new URLSearchParams(location.search).has('chart')")
        page.go_back(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])")
        if issue := check_result(page.evaluate(SNAPSHOT, None), case["result"]):
            return "miss", "Back lost the previous chart: " + issue, case["request"]
        page.go_forward(wait_until="domcontentloaded")
        page.wait_for_selector("body:not([data-chart-loading])")
        if not history_button.is_visible() or history_button.get_attribute("aria-pressed") != "true":
            return "miss", "Forward lost the edited preset", case["request"]
    if spec := case.get("checkExportReview"):
        if problem := check_export_review(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkIterateTrends"):
        if problem := check_iterate_trends(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkReviewHorizon"):
        if problem := check_review_horizon(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkPriceIteration"):
        if problem := check_iterate_prices(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkIterateRates"):
        if problem := check_iterate_rates(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkOfficialTotals"):
        if problem := check_official_totals(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkChartName"):
        if problem := check_chart_name(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkControlParity"):
        if problem := check_control_parity(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkPresentation"):
        if case.get("exportTitle") and not page.evaluate("title=>currentExportTitle().startsWith(title)",case["exportTitle"]):
            return "miss", "Wrong export title", case["exportTitle"]
        if problem := check_presentation(page, spec, case.get("compactGroups")):
            return "miss", problem, case["request"]
        if case.get("checkGroupHover"):
            if issue := check_mobile_hover(page, {"labels":case["compactGroups"],"compactDesktop":True}):
                return issue
    if spec := case.get("checkReturnState"):
        if problem := check_return_state(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkEditFocus"):
        if problem := check_edit_focus(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkLabelResize"):
        if problem := check_label_resize(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkAverageIndex"):
        if problem := check_average_index(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkStackDownload"):
        if problem := check_stack_download(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkChartKeys"):
        if problem := check_chart_keys(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkHistoryKeys"):
        if problem := check_history_keys(page, spec):
            return "miss", problem, case["request"]
    if case.get("checkPrimeAge"):
        def select_labor(field, value):
            page.select_option("#labor-"+field,value)
            page.wait_for_function("!$('labor-measure').disabled")
        for group,suffixes in (("sex",["00061","00062"]),("age",["00060","00089","00091","00093"]),
                               ("race",["00063","00066","32249","00069"])):
            select_labor("compare",group)
            if page.locator('#labor-within option[value="25-54"]').all_text_contents()!=["Prime age (25–54)"]:
                return "miss","Missing or duplicate prime-age filter",group
            if group=="sex":
                select_labor("within","25-54")
            for measure,rate in (("lfp","13"),("unemployment","40"),("employment","23")):
                select_labor("measure",measure)
                ids=[("lnu0" if group=="race" else "lns1")+rate+suffix for suffix in suffixes]
                if not page.evaluate("""ids=>$("labor-within").value==="25-54" &&
                        chart.data.datasets.map(d=>d.seriesId).join()===ids.join() &&
                        chart.data.datasets.every(d=>d.data.some(Number.isFinite))""",ids):
                    return "miss","Incorrect prime-age comparison",[group,measure,page.evaluate("selected")]
    if spec := case.get("checkLaborLayout"):
        if problem := check_labor_layout(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkRateSafety"):
        if problem := check_rate_safety(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkContextWording"):
        if problem := check_context_wording(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkDateRecovery"):
        if problem := check_date_recovery(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkOverlayReturn"):
        if problem := check_overlay_return(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkBreadthFit"):
        if problem := check_breadth_fit(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkPathTab"):
        if problem := check_path_tab(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkKeepLabels"):
        if problem := check_keep_labels(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkReturnCaption"):
        if problem := check_return_caption(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkPickerAndStyles"):
        if problem := check_picker_and_styles(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkInteractiveDetail"):
        if problem := check_interactive_detail(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkUnavailableComparison"):
        if problem := check_unavailable_comparison(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkWaterfallReadings"):
        if problem := check_waterfall_readings(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkComparisonDates"):
        if problem := check_comparison_dates(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkReadableInflation"):
        if problem := check_readable_inflation(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkEditedFollowup"):
        if problem := check_edited_followup(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkPathToggle"):
        if problem := check_path_toggle(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkAverageTap"):
        if problem := check_average_tap(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkPngRate"):
        if problem := check_png_rate(page, spec, case.get("monthlyDecimals")):
            return "miss", problem, case["request"]
    if spec := case.get("checkAvailableHistory"):
        if problem := check_available_history(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkCategoryNames"):
        if problem := check_category_names(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkResizeReadout"):
        if problem := check_resize_readout(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkMobileTotals"):
        if problem := check_mobile_totals(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkRecoverControls"):
        if problem := check_recover_controls(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkResidualLabel"):
        if problem := check_residual_label(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkStateComparison"):
        if problem := check_state_comparison(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkDateOverlap"):
        if problem := check_date_overlap(page, spec):
            return "miss", problem, case["request"]
    if case.get("checkRenamedLaborGap"):
        page.evaluate("requestPlotLabel({series:'all series'})")
        if "October 2025 household survey unavailable" not in page.locator("#chart-note").text_content():
            return "miss", "Keep the survey gap after labeling the remaining group", case["request"]
    if spec := case.get("checkLaborSubgroup"):
        if problem := check_labor_subgroup(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkHeadlineRemoval"):
        if problem := check_headline_removal(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkHorizonRange"):
        if problem := check_horizon_range(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkDownloadName"):
        if problem := check_download_name(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkRangeWhileLoading"):
        if problem := check_range_while_loading(page, spec):
            return "miss", problem, case["request"]
    if size := case.get("checkStackFont"):
        if not page.evaluate("""size=>{
            const {ctx,chartArea,data}=chart, model=data.stackAverage, labels=[], draw=ctx.fillText;
            if (!model || chartArea.width<38) return false;
            ctx.fillText=function(text,x,y,...args) {
                if (chart.width<640 ? y>chartArea.bottom : x>chartArea.right && y<=chartArea.bottom)
                    labels.push({text,y,font:this.font});
                return draw.call(this,text,x,y,...args);
            };
            try {chart.draw();} finally {ctx.fillText=draw;}
            const rows=model.rows.map(r=>labels.find(t=>t.text===r.name || t.text.startsWith(r.name+" ")));
            return rows.every(t=>t?.font.includes(size+"px")) &&
                rows.every((t,i)=>rows.slice(0,i).every(u=>Math.abs(t.y-u.y)>=size-0.1));
        }""", size):
            return "miss", f"Expected distinct {size}px category labels on the stack comparison", case["request"]
    if spec := case.get("checkPartialQuarter"):
        open_stack_options(page)
        if not page.evaluate("""s=>!chart.data.stackAverage && !$("stack-notice").hidden &&
                $("stack-notice").innerText.includes("No complete quarters") &&
                $("stack-from").innerText===s.labels[0] && $("stack-to").innerText===s.labels[1] &&
                chartText.stackAverage.from===s.from && chartText.stackAverage.to===s.to""", spec):
            return "miss", "Partial quarter must keep the monthly bounds and explain the empty comparison", case["request"]
        for side in ("from", "to"):
            page.click("#stack-" + side)
            if page.locator("#stack-picker select").input_value() != spec["quarter"][:4]:
                return "miss", "Quarter picker jumped away from the selected year", side
            if side == "from":
                page.keyboard.press("Escape")
        page.click(f'#stack-picker [data-month="{spec["quarter"]}"]')
        if not page.evaluate("""end=>chart.data.stackAverage?.count===1 &&
                chart.data.stackAverage.from===end && chart.data.stackAverage.to===end &&
                $("stack-notice").hidden""", spec["quarter"]):
            return "miss", "Selecting the quarter end should restore the comparison", case["request"]
        close_stack_options(page)
    if spec := case.get("checkQuarterReselection"):
        if problem := check_quarter_reselection(page, spec, case["request"]):
            return "miss", problem, case["request"]
    if spec := case.get("checkQuarterPicker"):
        page.locator('[data-years="15"]').click()
        set_stack_average(page)
        open_stack_options(page)
        page.wait_for_function("!!chart.data.stackAverage")
        label = spec["quarter"] + " " + spec["year"]
        if page.inner_text("#stack-from") != label or page.evaluate("chart.data.stackAverage.count") != 16:
            return "miss", "Quarterly benchmark must begin at " + label + " and include 16 quarters", case["request"]
        page.click("#stack-to")
        picker = page.locator("#stack-picker")
        picker.locator("select").select_option(spec["year"])
        if picker.locator("[data-month]").all_text_contents() != ["Q1", "Q2", "Q3", "Q4"]:
            return "miss", "Quarterly average offered non-quarter endpoints", case["request"]
        picker.get_by_role("button", name=label, exact=True).click()
        if not page.evaluate("""([date,label])=>{
            const m=chart.data.stackAverage;
            return m?.count===1 && m.from===date && m.to===date && $("stack-to").innerText===label &&
                m.rows.every(row=>row.average===chart.data.datasets.find(d=>d.seriesId===row.id).data[chart.data.labels.indexOf(date)]);
        }""", [spec["end"],label]):
            return "miss", "One-quarter average differs from its plotted contributions", case["request"]
        close_stack_options(page)
        page.select_option("#contribution-rate", "year")
        if not page.evaluate("""([from,end])=>{const m=chart.data.stackAverage;
            return m?.count===3 && m.from===from && m.to===end;
        }""", [spec["from"],spec["end"]]):
            return "miss", "Monthly comparison lost part of the selected quarter", case["request"]
    if quarter_rate := case.get("checkQuarterStack"):
        if not page.evaluate("""rate=>{
            const range=chartRangeSnapshot(), labels=chart.data.labels;
            return range.years==="10" && range.followLatest && labels.length>=40 && labels.length<=41 &&
                labels.every(date=>Number(date.slice(5))%3===0) && $("inflation-coverage").hidden &&
                chart.data.datasets.every(d=>d.economicRate===rate) && chart.data.stackAverage?.count===16;
        }""", quarter_rate):
            return "miss", "Expected a complete rolling 10Y chart with quarter-end contributions and 16 quarterly benchmark readings", case["request"]
        page.select_option("#contribution-rate", "year")
        if not page.evaluate("""()=>chartRangeSnapshot().years==="10" && chartRangeSnapshot().followLatest &&
                chart.data.labels.at(-1)===latest() && chart.data.stackAverage?.count===48"""):
            return "miss", "Returning to monthly dates lost the rolling window or average", case["request"]
    if spec := case.get("checkSlideComparison"):
        if problem := check_slide_comparison(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkSlidePlayback"):
        if problem := check_slide_playback(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkSlideState"):
        if problem := check_slide_state(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkSlideReadability"):
        if problem := check_slide_readability(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkSlideDetail"):
        if problem := check_slide_detail(page, spec, case.get("checkSlideViewport")):
            return "miss", problem, case["request"]
    if spec := case.get("checkSlideColors"):
        if problem := check_slide_colors(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkSlideDates"):
        if problem := check_slide_dates(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkPresentationDetail"):
        if problem := check_presentation_detail(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkSlideScope"):
        if problem := check_slide_scope(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkBasketExport"):
        if problem := check_basket_export(page, spec):
            return "miss", problem, case["request"]
    if case.get("checkLeapCurve"):
        if not page.evaluate("""() => {
            const leap = treasuryCurveChart.data.datasets[0].label;
            const previous = rows => treasuryCurveRow([...rows, [leap]], "year-ago")?.[0];
            return leap === "2024-02-29" &&
                previous([["2023-02-21"], ["2023-03-01"]]) === "2023-02-21" &&
                previous([["2023-02-20"]]) === undefined;
        }"""):
            return "miss", "Leap day should use the prior February end with a seven-day fallback", case["request"]
    if case.get("checkTenYearBreakeven"):
        if not page.evaluate("""() => {
            const note = document.querySelector('[data-source-series="exp_market_10"]:not([hidden])');
            return note?.querySelector('a[href^="https://home.treasury.gov/"]') &&
                note.textContent.includes("TIPS") && note.querySelector('a[href$="/T10YIE"]') &&
                chart.data.datasets.every(d => chart.scales[d.yAxisID || "y"].options.title.text === "Percent");
        }"""):
            return "miss", "Expected Treasury/TIPS attribution, earlier FRED history and percent units", case["request"]
    if spec := case.get("checkBasketSource"):
        if problem := check_basket_source(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkTimingContext"):
        if problem := check_timing_context(page, spec):
            return "miss", problem, case["request"]
    if spec := case.get("checkIndexContext"):
        if problem := check_index_context(page, spec):
            return "miss", problem, case["request"]
    if route := case.get("checkCalculatorReturn"):
        if route=="reload":
            open_taylor_calculator(page)
            page.reload(wait_until="domcontentloaded")
            page.wait_for_selector("body:not([data-chart-loading]) #taylor")
            note=page.locator(".chart-commands .command-result").inner_text()
            if page.locator("#genie-ask").is_visible():
                page.locator("#menu-interactive > summary").click()
                expect(page.locator("#menu-interactive > summary")).to_have_attribute("aria-current", "page")
            else:
                page.locator("#taylor [data-do=back]").click()
            if not page.locator("#cyclical-pce").is_visible():
                return "miss", "Back to chart lost the interactive view after reload", None
        return_to_series(page, page.locator("#return-to-series"))
        page.wait_for_function("""() => !$('return-to-series').disabled && $('return-to-series').hidden &&
            !historyBusy && !pendingChartLoad()""")
        restored=series_signature(page)
        if restored!=prior_series:
            return "miss", f"Calculator ({route}) lost the original chart {prior_series}", restored
        if route=="reload" and note:
            return "miss", "Restored calculator showed the hidden chart's message", note
    if case.get("checkSelectFit"):
        original = page.viewport_size
        for width in (320,375,original["width"]):
            page.set_viewport_size({**original,"width":width})
            if not page.evaluate("""()=>[...document.querySelectorAll("#labor-outcomes select")].every(el=>{
                const s=getComputedStyle(el);
                return el.offsetWidth>0 && el.clientHeight-parseFloat(s.paddingTop)-parseFloat(s.paddingBottom)>=parseFloat(s.fontSize)*2;
            }) && document.documentElement.scrollWidth<=innerWidth"""):
                return "miss","Clipped interactive selector",width
    if case.get("checkResumeTool") and page.viewport_size["width"]<=640:
        check_calculator_resume(page,case["checkResumeTool"])
    if spec := case.get("checkSurveySelection"):
        page.select_option("#expectations-month",spec["barMonth"])
        page.wait_for_function("d=>briefingView.model.date===d",arg=spec["barMonth"])
        # An unavailable bar has zero height. Activate it at its baseline even
        # when that falls between two physical pixels on the current device.
        title=page.evaluate("""i=>{
            const bar=chart.getDatasetMeta(0).data[i];
            chart.tooltip.setActiveElements([{datasetIndex:0,index:i}],{x:bar.x,y:bar.base});
            return chart.tooltip.title[0];
        }""",spec["missingIndex"])
        if title!=spec["missingTitle"]:
            return "miss","Unavailable survey reading",title
        # The comparison calendar and CSV follow History dates while
        # returning to the bar chart must still show the saved survey.
        def history_matches(start, end):
            return page.evaluate("""([start,end,survey])=>{
                const {command,model,engine}=briefingView;
                if (model.view!=="history" || command.end!==survey ||
                    (command.expectEnd ?? null)!==end || model.date!==(end ?? model.calendar.at(-1)))
                    return false;
                const first=start ?? model.months[0];
                const dates=model.calendar.filter(d=>d>=first && (!end || d<=end));
                return (!start || (command.expectStart===start && dates[0]===start)) &&
                    (!end || dates.at(-1)===end) &&
                    [chart.data.labels,engine.csvRows(model).slice(1).map(row=>row[0])].every(
                        months=>months.join()===dates.join());
            }""",[start,end,spec["returnTo"]])

        for view in spec["views"]:
            page.locator(f'[data-expect-view="{view}"]').click()
            page.wait_for_function("v=>briefingView.model.view===v",arg=view)
            reply=page.evaluate("q=>runChartCommand(q)",spec["followup"])
            if not reply.get("clarification") or spec["clarify"] not in reply.get("error",""):
                return "miss","A date edit should explain how to pick a survey month",(view,reply)
            if view=="history" and spec.get("historyThrough"):
                if not page.evaluate("d=>briefingView.command.end===d && !briefingView.command.expectEnd",spec["returnTo"]):
                    return "miss","Survey clarification changed the saved month or History endpoint",view
                limited=page.evaluate("q=>runChartCommand(q)",spec["historyThrough"])
                if limited.get("error") or not history_matches(None,spec["historyEnd"]):
                    return "miss","Explicit History end changed the saved survey month or export",limited
                ranged=page.evaluate("q=>runChartCommand(q)",spec["historyRange"])
                if ranged.get("error") or not history_matches(spec["historyStart"],spec["historyEnd"]):
                    return "miss","History range did not match the plotted and exported months",ranged
            latest=page.evaluate("q=>runChartCommand(q)",spec["latest"])
            if latest.get("error") or not page.evaluate("""([v,d])=>briefingView.model.view===v &&
                    briefingView.command.end===d""",[view,spec["returnTo"]]):
                return "miss","A view edit changed the saved survey month",view
            if view=="history" and spec.get("historyThrough") and not history_matches(spec["historyStart"],None):
                return "miss","Latest month did not extend History while preserving its start",latest
        page.locator('[data-expect-view="bars"]').click()
        expect(page.locator("#expectations-month")).to_have_value(spec["returnTo"])
        page.wait_for_function("d=>briefingView.engine.csvRows(briefingView.model)[1][0]===d",arg=spec["returnTo"])
    if survey := case.get("savedSurvey"):
        month = page.locator("#expectations-month")
        month.select_option(survey["month"])
        page.wait_for_function("d=>briefingView.model.date===d", arg=survey["month"])
        position = page.evaluate("""i=>{
            const b=chart.getDatasetMeta(0).data[i];
            return {x:b.x,y:(b.base+b.y)/2};
        }""", survey["source"])
        page.locator("#chart").click(position=position)
        page.wait_for_function("i=>briefingView.model.focusedSource===i", arg=survey["source"], timeout=3000)
        for view in ("change", "bars"):
            button = page.locator(f'#expectations-tools [data-expect-view="{view}"]')
            button.click()
            expect(button).to_have_attribute("aria-pressed", "true")
        for step in ("switch", "reload"):
            if step == "reload":
                page.reload()
            expect(month).to_have_value(survey["month"])
            if page.evaluate("briefingView.model.focusedSource") != survey["source"]:
                return "miss", "Lost survey source after "+step, survey
    if case.get("checkExpectationDates"):
        month = page.locator("#expectations-month")
        dates = month.locator("option").evaluate_all("opts=>opts.map(o=>o.value)")
        current = month.input_value()
        if len(dates)<20 or current!=dates[0] or dates!=sorted(set(dates),reverse=True):
            return "miss","Missing or unordered survey months",dates[:4]
        if label := case.get("checkMarketLabel"):
            if not page.evaluate("""name=>{
                const title=chart.options.plugins.tooltip.callbacks.title;
                return [5,10,15].every(i=>chart.data.labels[i]===name &&
                    title([{dataIndex:i,parsed:{y:chart.data.datasets[0].data[i]}}]).startsWith(name+" · ")) &&
                    $("expectations-details").textContent.includes(name+" · Years 6–10");
            }""", label):
                return "miss","Market label missing from chart, tooltip or other horizons",label
        palette = case["checkExpectationPalette"]
        if not page.evaluate("""()=>{
            const phone=matchMedia("(max-width:700px)").matches;
            const first=chart.getDatasetMeta(0).data;
            return chart.height>0 && chart.height<=(phone?432:330) &&
                first[0].width <= (first[1].x-first[0].x)*.63;
        }"""):
            return "miss","Inflation expectations bars are too tall or wide",current
        if michigan := case.get("checkMichiganHorizon"):
            if not page.evaluate("""s=>{
                const {model,engine}=briefingView;
                const rows=engine.csvRows(model).filter(r=>r[2]==="Michigan" && r[3]===s.horizon);
                const i=chart.data.labels.indexOf(s.label);
                return i>=0 && chart.options.plugins.tooltip.callbacks.label({dataIndex:i})===s.horizon &&
                    rows.length===1 && rows[0][1]===s.group && rows[0][4]===chart.data.datasets[0].data[i];
            }""",michigan):
                return "miss","Michigan long-term survey group or horizon",current
        for index in (0,1,6,7,11,12,14):
            position = page.evaluate("""i=>{
                const b=chart.getDatasetMeta(0).data[i];
                return {x:b.x,y:i===1||i===14?(b.base+b.y)/2:b.base+14};
            }""", index)
            plot = page.locator("#chart")
            for focused in (True,False):
                plot.click(position=position)
                page.wait_for_function("""([i,focus,palette])=>{
                    const bars=briefingView.model.groups.flatMap(g=>g.bars);
                    const screen=chart.data.datasets[0];
                    const png=briefingView.engine.configuration(briefingView.model,true).data.datasets[0];
                    return bars.every(({index},j)=>{
                        const color=focus && index!==bars[i].index?"#dce6ec":palette[index];
                        return screen.backgroundColor[j]===color && png.backgroundColor[j]===color;
                    });
                }""", arg=[index,focused,palette],timeout=3000)
        pce_history = case.get("checkSpfPceHistory", {})
        for date in [dates[1],"2008-11",dates[-1],*pce_history,current]:
            month.select_option(date)
            page.wait_for_function("date=>briefingView.model.date===date",arg=date)
            if not page.evaluate(SNAPSHOT,None)["expectations"]:
                return "miss","Wrong survey period, labels, colors or estimates",date
            if date in pce_history and page.evaluate("chart.data.datasets[0].data[4]") != pce_history[date]:
                return "miss","Incorrect one-year SPF PCE reading",date
        if views := case.get("checkExpectationViews"):
            buttons = page.locator("#expectations-tools [data-expect-view]")
            if buttons.all_text_contents() != views or buttons.first.get_attribute("aria-pressed") != "true":
                return "miss","Wrong expectations views or default",buttons.all_text_contents()
            if case.get("checkEmbeddedForecast"):
                history = page.locator('[data-expect-view="history"]')
                history.click()
                page.select_option("#expectations-horizon","1")
                page.wait_for_function("briefingView.model.view==='history' && briefingView.model.horizon===1")
                open_forecast_tab(page)
                snapshot = page.evaluate(SNAPSHOT,None)
                if snapshot["spfOutlook"] is not True or snapshot["selected"] != ["cpi","headline"]:
                    return "miss","Missing CPI or PCE history and forecast bars",snapshot["selected"]
                history.click()
                page.wait_for_function("briefingView.model.view==='history'")
                expect(page.locator("#expectations-horizon")).to_have_value("1")
                expect(page.locator("#history-series")).to_be_visible()
                page.select_option("#expectations-horizon","0")
                page.wait_for_function("briefingView.model.horizon===0")
            for mode in ("change","history","range","bars"):
                page.locator(f'[data-expect-view="{mode}"]').click()
                page.wait_for_function("m=>briefingView.model.view===m",arg=mode)
                if case.get("oneExpectationHeading"):
                    check_expectation_heading(page)
                if mode in ("change","history") and michigan:
                    for horizon in (1,2,0):
                        page.select_option("#expectations-horizon",str(horizon))
                        page.wait_for_function("h=>briefingView.model.horizon===h",arg=horizon)
                        if not page.evaluate("""s=>{
                            const m=briefingView.model, long=m.horizon===2;
                            const items=m.view==="change"?m.rows:m.options;
                            return items.some(o=>o.id==="mich_5_10" && o.label===s.label)===long &&
                                items.some(o=>o.id==="ny_5" && o.label==="NY Fed*")===(m.horizon===1) &&
                                $("expectations-note").textContent.includes("5–10 years")===long;
                        }""",michigan):
                            return "miss","Wrong long-term survey or footnote",mode
                if mode=="change":
                    if case.get("checkChangeArrows") and not page.evaluate("""()=>{
                        // Replay just the comparison layer on an isolated canvas. Inspect the
                        // horizontal shafts and both markers, even for sub-pixel changes.
                        const ctx=document.createElement("canvas").getContext("2d"), dots=[], arrows=[];
                        let start;
                        ctx.arc=(x,y)=>dots.push({x,y});
                        ctx.moveTo=(x,y)=>{start={x,y}};
                        ctx.lineTo=(x,y)=>{
                            if (start.y===y) arrows.push({x:(x+start.x)/2,y,dir:Math.sign(x-start.x)});
                            start={x,y};
                        };
                        chart.config.plugins.find(p=>p.id==="expectationComparison").afterDatasetsDraw({
                            ctx,width:chart.width,height:chart.height,scales:chart.scales
                        });
                        return briefingView.model.rows.every((r,i)=>{
                            const y=chart.scales.y.getPixelForValue(i);
                            const marks=dots.filter(d=>d.y===y);
                            const above=arrows.filter(a=>y-a.y>6 && y-a.y<20);
                            if (marks.length!==Number(r.before!==null)+Number(r.after!==null)) return false;
                            if (!r.delta) return !above.length;
                            return above.length===1 && above[0].dir===Math.sign(r.delta) &&
                                Math.abs(above[0].x-(marks[0].x+marks[1].x)/2)<.01;
                        });
                    }"""):
                        return "miss","Missing or misplaced expectation change arrow",mode
                    if shortcuts := case.get("checkCompareWith"):
                        compare = page.locator("#expectations-compare")
                        expect(compare).to_have_value(dates[1])
                        previous = shortcuts[0]
                        expect(compare.locator("option:checked")).to_have_text(previous)
                        if compare.locator("option").all_text_contents()!=shortcuts or compare.locator("optgroup").count():
                            return "miss","Unexpected comparison choices",mode
                        year = int(current[:4])
                        for label in shortcuts[1:]:
                            target = (f"{year}-{case['checkYtdMonth']}" if label=="YTD"
                                      else str(year-int(label.split()[0]))+current[4:])
                            if label!="YTD" and target not in dates:
                                expect(compare.get_by_role("option",name=label,exact=True)).to_be_disabled()
                                continue
                            compare.select_option(label=label)
                            page.wait_for_function("d=>briefingView.model.from===d",arg=target)
                            expect(compare.locator("option:checked")).to_have_text(label)
                            if not page.evaluate("""d=>{
                                const {model,engine}=briefingView;
                                const t=data.dates.indexOf(d);
                                const csv=engine.csvRows(model);
                                return t>=0 && csv[0][2]===d+" (%)" && model.rows.every((r,i)=>{
                                    const before=data.series.find(s=>s.id==="exp_"+r.id).rates.reported[t]??null;
                                    if(r.before!==before || csv[i+1][2]!== (before??"")) return false;
                                    return before===null || r.after===null ? r.delta===null && csv[i+1][4]==="" :
                                        Number.isFinite(r.delta) && Math.abs(r.delta-(r.after-before))<1e-8 && csv[i+1][4]===r.delta;
                                });
                            }""",target):
                                return "miss","Wrong survey month in chart or export",label
                        compare.select_option(label=previous)
                        page.wait_for_function("d=>briefingView.model.from===d",arg=dates[1])
                        if not page.evaluate("""d=>!briefingView.command.expectFrom &&
                            briefingView.engine.csvRows(briefingView.model)[0][2]===d+" (%)" """,dates[1]):
                            return "miss","Previous quarter was pinned to a fixed month or exported the wrong date",previous
                if mode=="history":
                    def history_window(window):
                        page.locator(f'#history-presets [data-expect-years="{window}"]').click()
                        page.wait_for_function("w=>briefingView.model.window===w && chart.data.labels[0]===briefingView.model.months[0]",arg=window)
                    if spacing:=case.get("checkExpectationHistoryTicks"):
                        for window in spacing["windows"]:
                            history_window(window)
                            layout=page.evaluate("""async()=>{
                                const measure=c=>{
                                    const x=c.scales.x, ctx=c.ctx;
                                    ctx.save();
                                    ctx.font=Chart.helpers.toFont(x.options.ticks.font).string;
                                    const ticks=x.ticks.filter(t=>t.label).map(t=>({
                                        i:t.value,px:x.getPixelForValue(t.value),w:ctx.measureText(t.label).width}));
                                    ctx.restore();
                                    const gaps=ticks.slice(1).map((t,i)=>t.px-ticks[i].px-(t.w+ticks[i].w)/2);
                                    return {count:ticks.length,gap:Math.min(...gaps),
                                        ends:ticks[0]?.i===0 && ticks.at(-1)?.i===briefingView.model.months.length-1};
                                };
                                const result={screen:measure(chart)};
                                const observer={id:"historySpacing",afterDraw(c){if (c!==chart) result.png=measure(c)}};
                                Chart.register(observer);
                                try {await createChartPNG();return result;}
                                finally {Chart.unregister(observer);}
                            }""")
                            if (not all(layout[key]["ends"] for key in ("screen","png")) or
                                    layout["screen"]["gap"]<spacing["minScreenGapPx"] or
                                    layout["png"]["gap"]<spacing["minPngGapPx"] or
                                    layout["png"]["count"]<spacing["minPngLabels"]):
                                return "miss","History dates must fit and preserve both endpoints",(window,layout)
                    if span:=case.get("historyRange"):
                        shortcuts=page.locator("#history-presets button")
                        if shortcuts.evaluate_all("bs=>bs.map(b=>b.dataset.expectYears)")!=span["presets"]:
                            return "miss","History is missing the standard date presets",span
                        if not page.locator("#date-slider").is_visible():
                            return "miss","History date controls are hidden",span
                        original=page.evaluate("[$('start').value,$('end').value,chartRangeSnapshot().years]")
                        for side,date in [("start",span["from"]),("end",span["to"])]:
                            page.locator(f"#slider-{side}-button").click()
                            page.select_option("#range-year",date[:4])
                            page.locator(f'#range-months [data-month="{date}"]').click()
                            page.wait_for_function("([side,d])=>chart.data.labels.at(side==='start'?0:-1)===d",arg=[side,date])
                        if not page.evaluate("""async ([span,original])=>{
                            const {model:m,engine}=briefingView,rows=engine.csvRows(m);
                            const png=engine.configuration(m,true);
                            const dates=data.dates.filter(d=>d>=span.from && d<=span.to);
                            const actual=id=>data.series.find(s=>s.id===id).rates.reported;
                            const spf=actual('exp_spf_pce_1'),mich=actual('exp_mich_1');
                            return m.months.join()===dates.join() && png.data.labels.join()===dates.join() &&
                                !m.window && !$('history-presets').querySelector('[aria-pressed=true]') &&
                                m.date===span.to && rows.length===dates.length+1 && dates.every((d,i)=>{
                                    const j=data.dates.indexOf(d);
                                    return rows[i+1][0]===d && rows[i+1][2]===(mich[j]??'') &&
                                        rows[i+1][3]===(spf[j]??'') && png.data.datasets[1].data[i]===(spf[j]??null);
                                }) && rows.at(-1)[3]==='' && rows.at(-1)[2]!=='' &&
                                [$('start').value,$('end').value,chartRangeSnapshot().years].join()===original.join() &&
                                document.documentElement.scrollWidth<=innerWidth+1 && (await createChartPNG()).size>5000;
                        }""",[span,original]):
                            return "miss","Custom History dates, source cadence or export",span
                        page.locator("#slider-start").evaluate("s=>{s.stepUp();s.dispatchEvent(new Event('input'))}")
                        page.wait_for_function("d=>chart.data.labels[0]===data.dates[data.dates.indexOf(d)+1]",arg=span["from"])
                    if additions:=case.get("compareHistorySources"):
                        for n,source in enumerate(additions,3):
                            page.select_option("#history-series-add",str(source))
                            page.wait_for_function("n=>briefingView.model.lines.length===n",arg=n)
                        if not page.evaluate("""async sources=>{
                            const {model:m,engine}=briefingView, ds=chart.data.datasets, csv=engine.csvRows(m);
                            const png=engine.configuration(m,true);
                            return m.lines.map(l=>l.index).join()===[0,4,...sources].join() &&
                                ds.length===6 && new Set(ds.map(d=>d.borderColor)).size===6 &&
                                $('history-series-add').hidden && $('history-series').querySelectorAll('button').length===6 &&
                                document.documentElement.scrollWidth<=innerWidth+1 &&
                                png.data.datasets.length===6 && png.options.plugins.legend.display &&
                                ds.every((d,j)=>d.label===m.lines[j].label && d.data.every((v,i)=>
                                    v===png.data.datasets[j].data[i] && (v??'')===csv[i+1][j+2])) &&
                                (await createChartPNG()).size>5000;
                        }""",additions):
                            return "miss","Six-source history or export",mode
                        page.select_option("#expectations-horizon","1")
                        page.wait_for_function("briefingView.model.horizon===1 && chart.data.datasets.length===5")
                        page.locator('#history-series button[data-key="3"]').click()
                        page.wait_for_function("chart.data.datasets.length===4")
                        page.select_option("#history-series-add","3")
                        page.wait_for_function("chart.data.datasets.length===5")
                        page.select_option("#expectations-horizon","0")
                        page.wait_for_function("briefingView.model.horizon===0 && chart.data.datasets.length===6")
                        if case.get("historyRange") and page.evaluate("chart.data.labels.at(-1)")!=case["historyRange"]["to"]:
                            return "miss","Changing sources or horizon lost the custom end month",mode
                        for source in [4,*additions[:-1]]:
                            page.locator(f'#history-series button[data-key="{source}"]').click()
                            page.wait_for_function("i=>!briefingView.model.lines.some(l=>l.index===i)",arg=source)
                    else:
                        page.locator('#history-series button[data-key="4"]').click()
                        page.select_option("#history-series-add","5")
                    page.wait_for_function("briefingView.model.lines[1].index===5")
                    page.select_option("#expectations-horizon","2")
                    page.wait_for_function("briefingView.model.horizon===2")
                    history_window("all")
                    if not page.evaluate("""()=>{
                        const m=briefingView.model;
                        const first=m.lines.map(l=>data.series.find(s=>s.id==='exp_'+l.id).rates.reported.findIndex(Number.isFinite));
                        return chart.config.type==="line" && m.months[0]===data.dates[Math.min(...first)] &&
                            m.lines[0].index!==m.lines[1].index && m.lines[1].label==="Market-based" &&
                            chart.data.datasets[1].data.at(-1)===briefingView.engine.csvRows(m).at(-1)[3];
                    }"""):
                        return "miss","Wrong history sources, dates or export",mode
                if mode=="range":
                    if page.locator("#date-slider, #history-presets").evaluate_all("els=>els.some(el=>el.offsetWidth)"):
                        return "miss","History date controls leaked to SPF range",mode
                    for index in ("PCE","CPI"):
                        page.select_option("#expectations-index",index)
                        page.wait_for_function("i=>briefingView.model.index===i",arg=index)
                        if not page.evaluate("""()=>{
                            const m=briefingView.model, published=data.spf_inflation[m.index.toLowerCase()];
                            return ["1","5","10","5y5y"].every((key,i)=>
                                ["p25","estimate","p75","n"].every(k=>m.rows[i][k]===published[key][k]));
                        }"""):
                            return "miss","Incorrect published SPF range",index
                if not page.evaluate("""async ()=>{
                    const blob=await createBriefingPNG(briefingView,briefingView.model.title);
                    return blob.type==="image/png" && blob.size>5000 &&
                        document.documentElement.scrollWidth<=innerWidth+1;
                }"""):
                    return "miss","Expectations PNG or width",mode
            if not page.evaluate(SNAPSHOT,None)["expectations"]:
                return "miss","Could not restore expectations bars",current
    if zip_check := case.get("checkFomcZip"):
        sources = page.locator("details.sources:has(#fomc-zip)")
        summary = sources.locator("summary")
        was_open = sources.evaluate("e=>e.open")
        if not was_open:
            summary.click()
        link = sources.locator("#fomc-zip")
        expect(link).to_be_visible()
        expect(link).to_have_attribute("href", "assets/fomc-replication.zip")
        expect(link).to_have_attribute("download", "FOMC-Hawk-Dove-replication.zip")
        if zip_check == "download":
            if live:
                with page.expect_download(timeout=12000) as saved:
                    link.click()
                if saved.value.suggested_filename != "FOMC-Hawk-Dove-replication.zip":
                    return "miss","FOMC replication filename",case["request"]
                package = saved.value.path()
            else:
                # Intercepted local responses do not reliably trigger native downloads.
                encoded = link.evaluate("""async a=>{
                    const response=await fetch(a.href);
                    if (!response.ok) throw Error("Missing replication ZIP");
                    const blob=await response.blob();
                    return new Promise((resolve,reject)=>{
                        const reader=new FileReader();
                        reader.onload=()=>resolve(reader.result.split(",")[1]);
                        reader.onerror=reject;
                        reader.readAsDataURL(blob);
                    });
                }""")
                package = BytesIO(base64.b64decode(encoded,validate=True))
            with ZipFile(package) as archive:
                names = {"FOMC-Hawk-Dove/"+name for name in (
                    "README.md", "requirements.txt", "weights-future.csv", "tools/fomc_ai.py",
                    "assets/fomc-readers.json", "assets/fomc-ai-minutes.json",
                    "assets/fomc-ai-statement.json", "assets/fomc-ai-press.json", "tools/fed_speeches.py",
                    "assets/fomc-speeches.json","assets/fomc-ai-speeches.json")}
                if not names.issubset(archive.namelist()) or archive.testzip() is not None:
                    return "miss","Incomplete FOMC replication ZIP",case["request"]
        if not was_open:
            summary.click()
    if speech_filter := case.get("checkSpeechFilter"):
        select = page.locator("#fomc-speaker")
        expect(select).to_have_value(speech_filter)
        if not page.evaluate("""f=>{
            const m=briefingView.model;
            return m.speech && m.rows.length && m.rows.every(r=>f==="presidents" ?
                r.bank!=="Board of Governors" : r.bank===f || r.speaker===f) &&
                document.documentElement.scrollWidth<=innerWidth+1;
        }""",speech_filter):
            return "miss","Incorrect speaker selection",case["request"]
        if speech_filter=="Beth Hammack":
            page.locator("#fomc-range").select_option("0")
            page.wait_for_function("briefingView.model.years===0 && briefingView.model.ai")
            url=page.evaluate("briefingView.model.rows.find(r=>r.meeting==='2026-11-17').source")
            page.locator("#fomc-release").select_option(url)
            expect(page.locator("#fomc-value")).to_have_text("No clear signal")
            expect(page.locator("#fomc-source")).to_have_attribute("href",url)
            if not page.evaluate("""()=>{
                const m=briefingView.model, r=m.rows[m.index];
                return r.value===null && !r.focus && $("fomc-explanation").textContent.includes("no clear") &&
                    chart.options.plugins.tooltip.callbacks.label({dataIndex:m.index})[0]==="No clear signal";
            }"""):
                return "miss","Unsupported policy signal",case["request"]
        if speech_filter=="San Francisco":
            select.select_option("Mary Daly")
            page.wait_for_function("briefingView.model.speaker==='Mary Daly'")
            page.locator("#fomc-range").select_option("0")
            page.wait_for_function("briefingView.model.years===0")
            page.locator("#fomc-measure").select_option("auto")
            page.wait_for_function("briefingView.model.ai")
            if not page.evaluate("""()=>{
                const m=briefingView.model;
                return m.rows.every(r=>r.speaker==="Mary Daly") &&
                    m.rows.some(r=>r.meeting==="2026-11-12" && r.transcript) &&
                    m.rows.some(r=>r.meeting==="2026-11-13" && r.transcript);
            }"""):
                return "miss","SF Fed transcript history",case["request"]
            page.locator("#fomc-document").select_option("minutes")
            expect(select).to_be_hidden()
            page.locator("#fomc-document").select_option("speech")
            expect(select).to_be_visible()
            expect(select).to_have_value("")
    if speech_check := case.get("checkSpeeches"):
        expect(page.locator("#fomc-document")).to_have_value("speech")
        expect(page.locator("#fomc-measure")).to_have_value("auto" if speech_check=="auto" else "apel")
        expect(page.locator("#fomc-next-speaker")).to_be_visible()
        if not page.evaluate("""()=>{
            const m=briefingView.model, r=m.rows[m.index], speaker=$("fomc-next-speaker");
            const picker=$("fomc-document");
            return Array.from(picker.options,o=>o.value).join()==="minutes,press,statement,speech" &&
                picker.selectedOptions[0].textContent==="Speeches" && m.speech && m.rows.length===30 &&
                $("fomc-release").value===r.source && $("fomc-speech-title").textContent.includes(r.speaker) &&
                (speaker.querySelector("a")?.href.startsWith("https://") || speaker.textContent.startsWith("No upcoming")) &&
                document.documentElement.scrollWidth<=innerWidth+1;
        }"""):
            return "miss","Fed speech menu, attribution or calendar",case["request"]
        if speech_check!="next":
            # Exercise two different speakers on the same date, including a real bar hit.
            page.locator("#fomc-range").select_option("0")
            page.wait_for_function("briefingView.model.speech && briefingView.model.rows.length>3400")
            ids=page.evaluate("""()=>briefingView.model.rows.filter(r=>r.meeting==='2026-11-19').map(r=>r.source)""")
            if len(ids)<2:
                return "miss","Missing same-day speeches",case["request"]
            for url in ids[:2]:
                page.locator("#fomc-release").select_option(url)
                if not page.evaluate("""url=>{
                    const m=briefingView.model, r=m.rows[m.index], c=chart.getDatasetMeta(0).data[m.index];
                    const cb=chart.options.plugins.tooltip.callbacks;
                    return r.source===url && $("fomc-source").href===(r.pdf||url) &&
                        $("fomc-speech-title").textContent.includes(r.speaker) &&
                        cb.title([{dataIndex:m.index}]).join(" ").includes(r.speaker) &&
                        chart.getDatasetMeta(0).data[m.index-1].x<c.x &&
                        briefingView.engine.csvRows(m)[m.index+1].at(-1)===url;
                }""",url):
                    return "miss","Same-day speech attribution or export",url
            measure=page.locator("#fomc-measure")
            measure.select_option("auto" if speech_check=="apel" else "apel")
            page.wait_for_function("ai=>briefingView.model.ai===ai",arg=speech_check=="apel")
            expect(page.locator("#fomc-release")).to_have_value(ids[1])
            page.locator("#fomc-range").select_option("-1")
            page.wait_for_function("briefingView.model.rows.length===30")
            if not page.evaluate("""async ()=>{
                const m=briefingView.model, png=await createBriefingPNG(briefingView,m.title);
                return png.size>5000 && document.documentElement.scrollWidth<=innerWidth+1;
            }"""):
                return "miss","Speech PNG or width",case["request"]
            page.locator("#fomc-document").select_option("statement")
            page.wait_for_function("briefingView.model.statement")
            expect(page.locator("#fomc-speech-title")).to_be_hidden()
            expect(page.locator("#fomc-date-label")).to_have_text("Statement date")
    if case.get("checkMinutesTone"):
        if not page.evaluate("""async ()=>{
            const view=briefingView, m=view?.model, picker=$("fomc-release");
            if (m?.kind!=="fomcTone" || m.title!=="FOMC Minutes Tone" || $("briefing-title").textContent!==m.title ||
                !picker.offsetWidth || picker.options.length!==m.rows.length ||
                m.rows.length<272 || m.rows[0].release!=="1993-03-26" ||
                picker.value!==m.date || m.rows.find(r=>r.release==="2026-12-30")?.value!==60 ||
                chart.data.datasets[0].data.length!==m.rows.length) return false;
            $("fomc-previous").click();
            const prior=m.rows.at(-2);
            if (picker.value!==prior.release || $("fomc-source").href!==prior.source ||
                $("fomc-pairs").rows.length!==prior.pairs.length) return false;
            $("fomc-next").click();
            const csv=view.engine.csvRows(m), png=await createBriefingPNG(view,m.title);
            return picker.value===m.date && csv.length===m.rows.length+1 &&
                csv.at(-1)[0]===m.date && png.type==="image/png" && png.size>5000 &&
                document.documentElement.scrollWidth<=innerWidth+1;
        }"""):
            return "miss","FOMC tone, date controls, match details or export",case["request"]
    if case.get("checkStatementTone"):
        expect(page.locator("#fomc-document")).to_have_value("statement")
        expect(page.locator("#fomc-measure")).to_have_value("apel")
        expect(page.locator("#briefing-title")).to_have_text("FOMC Statement Tone")
        if not page.evaluate("""()=>{
            const {model:m,engine}=briefingView, csv=engine.csvRows(m);
            return m.statement && m.rows.length>=176 && m.rows[0].meeting==="2006-01-31" &&
                csv[0][0]==="Statement date" && csv.some(r=>r[0]==="2020-03-03" && r[1]==="") &&
                m.rows.every(r=>r.meeting===r.release) && $("fomc-source").href===m.rows.at(-1).source;
        }"""):
            return "miss","FOMC statement dates or CSV",case["request"]
        page.locator("#fomc-release").select_option("2020-03-03")
        expect(page.locator("#fomc-value")).to_have_text("No matches")
        page.locator("#fomc-measure").select_option("auto")
        page.wait_for_function("briefingView.model.ai && briefingView.model.statement")
        expect(page.locator("#fomc-release")).to_have_value("2020-03-03")
        if not page.evaluate("Number.isFinite(briefingView.model.rows[briefingView.model.index].value)"):
            return "miss","Statement AI score unavailable when the dictionary has no matches",case["request"]
    if source := case.get("checkAutoTone"):
        expect(page.locator("#fomc-document")).to_have_value(source)
        expect(page.locator("#fomc-measure")).to_have_value("auto")
        if not page.evaluate("""async source=>{
            const {model:m,engine}=briefingView, r=m.rows[m.index];
            const csv=engine.csvRows(m), png=await createBriefingPNG(briefingView,m.title);
            return m.documentType===source && m.ai && m.rows.length>=97 &&
                r.excerpts.length===$("fomc-excerpts").querySelectorAll("blockquote").length &&
                $("fomc-explanation").textContent.length>0 && $("fomc-details-title").textContent==="Score & quotes" &&
                Array.from($("fomc-measure").options,o=>o.value).join()==="apel,auto" &&
                $("fomc-dictionary").hidden && !$("fomc-replication").hidden && $("fomc-source").href===r.source &&
                chart.scales.y.max===2 && csv[m.index+1][2]===r.value && csv[m.index+1].slice(3,6).join()===r.parts.join() &&
                png.type==="image/png" && png.size>5000 && document.documentElement.scrollWidth<=innerWidth+1;
        }""",source):
            return "miss","AI model source, excerpts, formula, scale or export",case["request"]
        if source=="statement":
            for other in ("press","minutes","statement"):
                page.locator("#fomc-document").select_option(other)
                page.wait_for_function("s=>briefingView.model.documentType===s && briefingView.model.ai",arg=other)
                expect(page.locator("#fomc-measure")).to_have_value("auto")
    if date := case.get("checkToneQuotes"):
        page.locator("#fomc-release").select_option(date)
        page.locator("#fomc-details-title").click()
        expect(page.locator("#fomc-attribution")).to_have_text("FOMC minutes · Dec 9, 2026 meeting")
        expect(page.locator("#fomc-featured blockquote")).to_contain_text("further increases")
        expect(page.locator("#fomc-explanation")).to_contain_text("hawkish")
        expect(page.locator("#fomc-more > summary")).to_have_text("4 more quotes")
        page.locator("#fomc-more > summary").click()
        if not page.evaluate("""()=>{
            const m=briefingView.model, r=m.rows[m.index];
            const blocks=Array.from($("fomc-excerpts").querySelectorAll("blockquote"));
            return blocks.every(b=>b.offsetWidth && b.cite===r.source) &&
                r.excerpts.every(s=>blocks.some(b=>b.textContent==="“"+s+"”")) &&
                document.documentElement.scrollWidth<=innerWidth+1;
        }"""):
            return "miss","Unattributed or incorrect FOMC quotes",case["request"]
        page.locator("#fomc-previous").click()
        expect(page.locator("#fomc-more")).not_to_have_attribute("open","")
        expect(page.locator("#fomc-attribution")).not_to_contain_text("Dec 9, 2026")
        page.locator("#fomc-next").click()
        page.locator("#fomc-details-title").click()
    if dates := case.get("checkRejectedMoves"):
        page.locator("#fomc-details-title").click()
        for day in dates:
            page.locator("#fomc-release").select_option(day)
            if not page.evaluate("""()=>{
                const m=briefingView.model, r=m.rows[m.index];
                const quote=$("fomc-featured").querySelector("blockquote");
                return r.parts[1]===0 && quote?.cite===r.source && quote.offsetWidth &&
                  quote.textContent==="“"+r.excerpts[r.focus.index]+"”" &&
                  $("fomc-attribution").textContent.includes(r.chair) &&
                  $("fomc-explanation").textContent.includes(r.focus.topic==="noHike"?"no hawkish":"no dovish");
            }"""):
                return "miss","Rejected policy move counted as guidance or missing quote",day
        page.locator("#fomc-details-title").click()
    if initial := case.get("checkToneMeasure"):
        measure = page.locator("#fomc-measure")
        expect(measure).to_have_value(initial)
        if initial == "apel":
            page.locator("#fomc-previous").click()
            selected = page.locator("#fomc-release").input_value()
            measure.select_option("auto")
            page.wait_for_function("briefingView.model.ai")
            expect(page.locator("#fomc-release")).to_have_value(selected)
        if not page.evaluate("""async ()=>{
            const {model:m,engine}=briefingView, r=m.rows[m.index];
            const csv=engine.csvRows(m), png=await createBriefingPNG(briefingView,m.title);
            return m.ai && !m.press && r.parts.length===3 && Number.isFinite(r.value) &&
                chart.scales.y.max===2 && chart.scales.y.min===-2 && $("fomc-excerpts").querySelectorAll("blockquote").length===r.excerpts.length &&
                $("fomc-pairs").closest("table").hidden && $("fomc-dictionary").hidden &&
                csv[m.index+1][2]===r.value && csv[m.index+1].slice(3,6).join()===r.parts.join() &&
                png.type==="image/png" && png.size>5000 && document.documentElement.scrollWidth<=innerWidth+1;
        }"""):
            return "miss","AI scores, scale, source quotes or export",case["request"]
        if initial=="apel":
            measure.select_option("apel")
            page.wait_for_function("!briefingView.model.ai && chart.scales.y.max===100")
            expect(page.locator("#fomc-release")).to_have_value(selected)
            page.locator("#fomc-next").click()
    tone_menu = "details.control-menu:has(#fomc-style)"
    if style := case.get("checkToneStyle"):
        menu = open_chart_menu(page, tone_menu)
        picker = menu.locator("#fomc-style")
        expect(picker).to_have_value(style)
        if not page.evaluate("""()=>chart.config.type==="bar" &&
            chart.getDatasetMeta(0).data.every(b=>b.width>0 && Number.isFinite(b.x))"""):
            return "miss","Default FOMC bars",case["request"]
        picker.select_option("line")
        page.wait_for_function("chart.config.type==='line'")
        picker.select_option("bar")
        page.wait_for_function("chart.config.type==='bar'")
        page.keyboard.press("Escape")
    if dates := case.get("checkChairChanges"):
        open_chart_menu(page, tone_menu)
        toggle = page.locator("#fomc-chair-changes")
        expect(toggle).to_be_visible()
        expect(toggle).to_be_checked()
        if not page.evaluate("""dates=>{
            const m=briefingView.model;
            return m.showChairChanges && m.chairChanges.map(c=>c.start).join()===dates.join() &&
                chart.config.plugins.some(p=>p.id==="fomcChairs") &&
                $("chart").getAttribute("aria-label").includes("Warsh took office May 22, 2026");
        }""",dates):
            return "miss","Missing Fed Chair event dates",case["request"]
        selected = page.locator("#fomc-release").input_value()
        toggle.uncheck()
        if not page.evaluate("""()=>!briefingView.model.showChairChanges &&
            !chart.config.plugins.some(p=>p.id==="fomcChairs") &&
            !$("chart").getAttribute("aria-label").includes("took office")"""):
            return "miss","Fed Chair events did not turn off",case["request"]
        expect(page.locator("#fomc-release")).to_have_value(selected)
        toggle.check()
        page.keyboard.press("Escape")
    if case.get("checkToneSources"):
        expect(page.locator("#fomc-document")).to_have_value("minutes")
        page.locator("#fomc-document").select_option("press")
        page.wait_for_function("briefingView?.model?.press === true")
    if case.get("checkPressTone") or case.get("checkToneSources"):
        years = 5 if case.get("checkPressTone") == 5 else 0
        if not page.evaluate("""async years=>{
            const {model:m,engine}=briefingView, picker=$("fomc-release");
            if (!m?.press || m.years!==years || m.title!=="Press Conference Tone" ||
                $("fomc-document").value!=="press" || $("fomc-date-label").textContent!=="Conference date" ||
                !picker.offsetWidth || picker.options.length!==m.rows.length ||
                (!years && (m.rows.length<97 || m.rows[0].release!=="2011-04-27")) ||
                picker.value!==m.date || m.rows.some(r=>r.meeting!==r.release || !r.chair) ||
                chart.data.datasets[0].data.length!==m.rows.length) return false;
            $("fomc-previous").click();
            const prior=m.rows.at(-2), link=$("fomc-source");
            if (picker.value!==prior.meeting || link.href!==prior.source ||
                !link.textContent.includes(prior.chair) || $("fomc-pairs").rows.length!==prior.pairs.length) return false;
            $("fomc-next").click();
            const csv=engine.csvRows(m), png=await createBriefingPNG(briefingView,m.title);
            return picker.value===m.date && csv[0][0]==="Conference date" && csv.at(-1)[0]===m.date &&
                csv.at(-1)[1]===m.rows.at(-1).chair && csv.at(-1).at(-1)===link.href &&
                link.href.endsWith(".pdf") && png.type==="image/png" && png.size>5000 &&
                document.documentElement.scrollWidth<=innerWidth+1;
        }""", years):
            return "miss","Chair press conference source, date, transcript or export",case["request"]
    if case.get("checkToneSources"):
        open_chart_menu(page, tone_menu)
        page.locator("#fomc-chair-changes").uncheck()
        page.keyboard.press("Escape")
        page.locator("#fomc-range").select_option("5")
        page.wait_for_function("briefingView?.model?.press && briefingView.model.years===5")
        page.locator("#fomc-document").select_option("minutes")
        page.wait_for_function("briefingView?.model?.press===false && briefingView.model.years===5")
        expect(page.locator("#fomc-date-label")).to_have_text("Release date")
        expect(page.locator("#briefing-title")).to_have_text("FOMC Minutes Tone")
        open_chart_menu(page, tone_menu)
        expect(page.locator("#fomc-chair-changes")).not_to_be_checked()
        page.locator("#fomc-chair-changes").check()
        page.keyboard.press("Escape")
        if not page.evaluate("briefingView.model.showChairChanges && chart.config.plugins.some(p=>p.id==='fomcChairs')"):
            return "miss","Chair changes did not return after switching sources",case["request"]
    if tone_selection:=case.get("compareToneSeries") or case.get("compareToneSpeakers"):
        if case.get("compareToneSpeakers"):
            page.select_option("#fomc-document","speech")
            page.wait_for_function("briefingView.model.speech")
            page.select_option("#fomc-speaker",tone_selection[0])
            page.wait_for_function("s=>briefingView.model.speaker===s",arg=tone_selection[0])
            keys=["speech:"+s for s in tone_selection]
        else:
            keys=["minutes",*tone_selection]
        for count,key in enumerate(keys[1:],2):
            page.select_option("#tone-series-add",key)
            page.wait_for_function("n=>briefingView.model.series?.length===n",arg=count)
        for method in ("apel","auto"):
            page.select_option("#fomc-measure",method)
            page.wait_for_function("method=>briefingView.model.method===method",arg=method)
            if not page.evaluate("""async keys=>{
                const {model:m,engine}=briefingView,ds=chart.data.datasets;
                const png=engine.configuration(m,true),csv=engine.csvRows(m);
                return chart.config.type==="line" && ds.length===keys.length &&
                    m.series.map(s=>s.key).join()===keys.join() && png.options.plugins.legend.display &&
                    png.data.datasets.length===keys.length && csv.length===m.rows.length+1 &&
                    ds.every((d,i)=>d.data.length===m.series[i].rows.length && d.data.every((p,j)=>{
                        const r=m.rows[p.rowIndex],row=csv[p.rowIndex+1];
                        return r.seriesIndex===i && Date.parse(r.release)===p.x && r.value===p.y &&
                            row[0]===r.release && row[1]===d.label && row[2]===(r.value??"") &&
                            png.data.datasets[i].data[j].y===p.y;
                    })) && (await createChartPNG()).size>5000 && document.documentElement.scrollWidth<=innerWidth+1;
            }""",keys):
                return "miss","FOMC comparison, calendar alignment or export",keys
            if not page.evaluate("""()=>{
                const m=briefingView.model, ds=chart.data.datasets[1];
                const index=ds.data.findIndex(p=>Number.isFinite(p.y));
                if (index<0) return false;
                const raw=ds.data[index];
                chart.options.onClick(null,[{datasetIndex:1,index}]);
                const r=m.rows[raw.rowIndex],cb=chart.options.plugins.tooltip.callbacks;
                return m.index===raw.rowIndex && $("fomc-source").href===(r.pdf||r.source) &&
                    cb.title([{raw}]) && cb.label({raw,dataset:ds}).includes($("fomc-value").textContent);
            }"""):
                return "miss","A point on the second line must open its own score and source",keys
            page.select_option("#fomc-release",index=1)
            if not page.evaluate("""()=>{
                const m=briefingView.model,r=m.rows[m.index];
                return m.index===m.rows.length-2 && $("fomc-source").href===(r.pdf||r.source);
            }"""):
                return "miss","FOMC observation selected the wrong document",keys
        for key in keys[:-1]:
            page.locator(f'#tone-series button[data-key="{key}"]').click()
            page.wait_for_function("s=>!briefingView.model.series?.some(l=>l.key===s)",arg=key)
        if not page.evaluate("""key=>{
            const m=briefingView.model;
            return !m.series && m.ai && chart.data.datasets.length===1 &&
                (m.speech?"speech:"+m.speaker:m.documentType)===key && !$("fomc-document").parentElement.hidden;
        }""",keys[-1]):
            return "miss","Removing a series must restore the remaining FOMC chart",keys
    if tool := case.get("checkActivityTool"):
        panel=page.locator("#activity-tools")
        expect(panel).to_be_visible()
        expect(panel).to_have_attribute("data-tool",tool)
        if options := case.get("checkAIOptions"):
            def toggle_option(name):
                menu=open_chart_menu(page,"#chart-options")
                expect(menu.locator("#inflation-target")).to_be_hidden()
                menu.get_by_role("button" if name==options[2] else "checkbox",name=name,exact=True).click()
                if menu.evaluate("el=>el.open"):
                    page.keyboard.press("Escape")
            toggle_option(options[0])
            if not page.evaluate("""()=>{
                const o=chart.options.plugins.recessionBands, m=chart.activity.model;
                return o.enabled && o.quarterly===(m.tool==="spending") &&
                    o.dates.join()===m.rows.map(r=>r.date).join();
            }"""):
                return "miss","Recessions must use the selected calendar",tool
            toggle_option(options[1])
            if not page.evaluate("""()=>{
                const boxes=seriesLabelInteractions.get(chart).boxes;
                return boxes.length===chart.data.datasets.length && boxes.every(b=>b.reading && b.text.endsWith("B"));
            }"""):
                return "miss","Show the latest dollar values independently",tool
            toggle_option(options[1])
            toggle_option(options[2])
            if not page.evaluate("""()=>{
                const boxes=seriesLabelInteractions.get(chart).boxes;
                return boxes.length===chart.data.datasets.length && boxes.every(b=>!b.reading);
            }"""):
                return "miss","Label each selected series without requiring latest values",tool
            toggle_option(options[1])
        def check_activity_mode(mode):
            panel.locator(f'button[data-control="{mode}"]').click()
            page.wait_for_function("m=>chart?.activity?.model.mode===m",arg=mode)
            return page.evaluate("""async()=>{
                const {engine,model:m}=chart.activity, csv=m.csv;
                const png=engine.configuration(m,true);
                if (["imports","spending"].includes(m.tool)) {
                    const boxes=seriesLabelInteractions.get(chart).boxes;
                    if (!chart.options.plugins.recessionBands.enabled || boxes.length!==2*(m.parts.length+1) ||
                        new Set(boxes.map(b=>b.key)).size!==boxes.length ||
                        boxes.some(b=>b.x<0 || b.right>chart.width+1 || b.y<0 || b.bottom>chart.height+1)) return false;
                    const proto=CanvasRenderingContext2D.prototype, write=proto.fillText, printed=[];
                    proto.fillText=function(text,...args) {
                        if (this.canvas.width===2220) printed.push(String(text));
                        return write.call(this,text,...args);
                    };
                    try { if ((await createChartPNG()).size<=5000) return false; }
                    finally { proto.fillText=write; }
                    if (!chart.data.datasets.every(d=>{
                        const box=boxes.find(b=>!b.reading && b.text===d.label);
                        const value=boxes.find(b=>b.key==="value:"+(d.labelId || d.seriesId));
                        const unit=m.mode==="levels" ? "B" : m.mode==="growth" && d.componentId ? " pp" : "%";
                        return box && value?.reading && value.text.endsWith(unit) && box.right<=value.x &&
                            Math.abs(box.y+box.bottom-value.y-value.bottom)<2 && value.text===endpointText(d,d.data.at(-1)) &&
                            printed.includes(value.text) && printed.join(" ").includes(d.label);
                    })) return false;
                } else if ((await createChartPNG()).size<=5000) return false;
                return m.rows.length>0 && document.documentElement.scrollWidth<=innerWidth+1 &&
                    JSON.stringify(png.data.labels)===JSON.stringify(chart.data.labels) &&
                    JSON.stringify(png.data.datasets.map(d=>d.data))===JSON.stringify(chart.data.datasets.map(d=>d.data)) &&
                    csv.length>=m.rows.length+1;
            }""")
        if tool=="imports":
            if label := case.get("importPartsLabel"):
                parts=panel.locator('[data-control="accessories"]')
                expect(parts).to_have_accessible_name(label)
                expect(parts).to_contain_text(label)
                if not page.evaluate("""label=>{
                    const {engine,model:m}=chart.activity;
                    const named=d=>d.componentId==="accessories" && d.label===label;
                    return chart.data.datasets.some(named) && engine.configuration(m,true).data.datasets.some(named) &&
                        m.csv[0].includes(label+" ($ billions)");
                }""",label):
                    return "miss","Computer parts label must match on screen and in both exports",label
            if not check_activity_mode("levels") or not page.evaluate("""()=>{
                const s=data.series.find(s=>s.id==="ai_sensitive_imports");
                const [line,...bars]=chart.data.datasets;
                return line.seriesId===s.id && bars.map(b=>b.componentId).join()==="computers,accessories,chips,telecom,metals" &&
                    chart.activity.model.rows.every((r,i)=>Math.abs(r.value-s.rates.reported[data.dates.indexOf(r.date)])<.00001 &&
                        Math.abs(bars.reduce((sum,b)=>sum+b.data[i],0)-line.data[i])<.00001);
            }"""):
                return "miss","Import categories do not match the aggregate",tool
            panel.locator('[data-control="metals"]').click()
            for mode in ("growth","share"):
                if not check_activity_mode(mode) or not page.evaluate("""()=>{
                    const m=chart.activity.model,p=activityPacks.get('imports').pack;
                    const sum=i=>p.computers[i]+p.accessories[i]+p.chips[i]+p.telecom[i];
                    return m.parts.length===4 && !m.csv[0].join().includes("Metals") && m.rows.every((r,j)=>{
                        const i=p.dates.indexOf(r.date),v=m.mode==="share"?100*sum(i)/p.goods[i]:100*(sum(i)/sum(i-12)-1);
                        return Math.abs(v-m.csv[j+1][1])<1e-6 && Math.abs(v-chart.data.datasets[0].data[j])<1e-6;
                    });
                }"""):
                    return "miss","Selected import basket, comparison or download",mode
            panel.locator('[data-control="metals"]').click()
            panel.locator('[data-control="levels"]').click()
            if categories := case.get("spendingCategories"):
                panel.locator('[data-control="spending"]').click()
                expect(panel).to_have_attribute("data-tool","spending",timeout=15000)
                expect(panel.locator(".activity-key button")).to_have_count(len(categories))
                for label in categories:
                    button=panel.get_by_role("button",name=label,exact=True)
                    expect(button).to_have_attribute("aria-pressed","true")
                    button.click()
                    expect(button).to_have_attribute("aria-pressed","false")
                    button.click()
                panel.locator('[data-control="software"]').click()
                for mode in ("levels","growth","share"):
                    if not check_activity_mode(mode) or not page.evaluate("""()=>{
                        const m=chart.activity.model,p=activityPacks.get("spending").pack;
                        const sum=i=>p.equipment[i]+p.centers[i];
                        return selected.join()==="ai_sensitive_spending" && m.parts.length===2 &&
                            !m.csv[0].join().includes("Software") && m.rows.every((r,j)=>{
                            const i=p.dates.indexOf(r.date),v=m.mode==="share"?100*sum(i)/p.business[i]:
                                m.mode==="growth"?100*(sum(i)/sum(i-4)-1):sum(i);
                            return r.label.startsWith("Q") && Math.abs(v-m.csv[j+1][1])<1e-6 &&
                                Math.abs(v-chart.data.datasets[0].data[j])<1e-6;
                        });
                    }"""):
                        return "miss","Quarterly AI-sensitive investment, selection or download",mode
                panel.locator('[data-control="levels"]').click()
                panel.locator('[data-control="imports"]').click()
                expect(panel).to_have_attribute("data-tool","imports",timeout=15000)
                expect(panel.locator('[data-control="metals"]')).to_have_attribute("aria-pressed","true")
        elif tool=="spending":
            if not check_activity_mode("levels") or not page.evaluate("""()=>{
                const p=activityPacks.get("spending").pack,m=chart.activity.model;
                const series=data.series.find(s=>s.id==="ai_sensitive_spending");
                return m.parts.length===3 && m.rows.at(-1).date===p.dates.at(-1) &&
                    m.rows.every((r,j)=>Math.abs(r.value-series.rates.reported[data.dates.indexOf(r.date)])<1e-6 &&
                        Math.abs(r.value-r.values.reduce((a,b)=>a+b,0))<1e-6);
            }"""):
                return "miss","AI-sensitive spending must open on the latest complete BEA quarter",tool
        elif tool=="gdp":
            if not page.evaluate("""()=>{
                const range=chartRangeSnapshot(), dates=chart.data.labels;
                return range.years==="1" && range.followLatest && dates.length===5 &&
                    dates[0]===range.start && dates.at(-1)===range.end &&
                    stackedChartDatasets().every(d=>d.data.filter(Number.isFinite).length===dates.length);
            }"""):
                return "miss","GDP contributions must open at 1Y through the latest quarter",page.evaluate("chartRangeSnapshot()")
            if not check_activity_mode("detail") or not page.evaluate("""()=>{
                const m=chart.activity.model;
                return m.parts.length===6 && m.rows.every(r=>Math.abs(r.value-r.values.reduce((a,b)=>a+b,0))<.09);
            }"""):
                return "miss","GDP contributions did not reconcile",tool
            if not page.evaluate('chartRangeSnapshot().years==="1" && chart.activity.model.rows.length===5'):
                return "miss","Detailed GDP lost the default year",tool
            choose_chart_window(page, {"years":"2"})
            if not page.evaluate("chart.activity.model.rows.length===9"):
                return "miss","GDP history did not expand to 2Y",tool
            if not check_activity_mode("change"):
                return "miss","Missing GDP comparison or export",tool
            panel.locator('[data-control="from"]').select_option(index=5)
            panel.locator('[data-control="to"]').select_option(index=2)
            if not page.evaluate("""()=>{
                const m=chart.activity.model,p=activityPacks.get('gdp').pack;
                return m.from===p.dates.at(-6) && m.to===p.dates.at(-3) && $('date-slider').hidden &&
                    m.rows.every((r,i)=>Math.abs(p[r.id].at(-3)-p[r.id].at(-6)-m.csv[i+1][3])<1e-6);
            }"""):
                return "miss","Wrong quarter or contribution change",tool
            panel.locator('[data-control="broad"]').click()
            if not page.evaluate("!$('date-slider').hidden && stackedChartDatasets().length===4"):
                return "miss","GDP history controls did not return",tool
            if not page.evaluate('chartRangeSnapshot().years==="2" && chart.data.labels.length===9'):
                return "miss","Returning to Broad reset the selected GDP range",tool
        else:
            expect(panel.locator('[data-control="gap"]')).to_have_count(0)
            sources=panel.locator(".forecast-sources")
            expect(panel.locator(".activity-fields select")).to_have_count(0)
            if sources.locator("button").evaluate_all("els=>els.map(b=>b.dataset.control)")!=case["forecastSources"]:
                return "miss","GDP forecast sources must appear exactly once",tool
            def pick(source, active):
                sources.locator(f'[data-control="{source}"]').click()
                page.wait_for_function("""ids=>{
                    const host=$('activity-tools');
                    const picked=Array.from(host.querySelectorAll('.forecast-sources [aria-pressed=true]'),b=>b.dataset.control);
                    return !host.hasAttribute('aria-busy') && picked.join()===ids.join() &&
                        selected.map(id=>id.split('_')[1]).join()===ids.join() &&
                        chart.data.datasets.length===ids.length && host.querySelector('.activity-error').hidden;
                }""",arg=active.split(),timeout=12000)
            expect(sources.locator('[aria-pressed="true"]')).to_have_count(3)
            if not page.evaluate("""()=>{
                const fed=JSON.parse($('okun-sep').textContent),d=chart.data.datasets;
                return d.length===3 && d.every(s=>s.data.length===fed.years.length) &&
                    chart.scales.x.ticks.length===fed.years.length &&
                    d[2].data.every((v,i)=>Math.abs(v-fed.growth[i])<1e-6) &&
                    $('activity-tools').innerText.includes("Q4 over previous Q4") &&
                    $('activity-note').querySelector("a")?.href.endsWith("fomcprojtabl"+fed.date.replaceAll("-","")+".htm");
            }"""):
                return "miss","GDP projections must compare the same Q4 periods as the Fed SEP",tool
            if not check_activity_mode("index") or not page.evaluate("""()=>{
                const m=chart.activity.model;
                return m.csv[1].length===4 && m.csv[1].slice(1).every(x=>x===100) &&
                    m.subtitle.includes("Q4") && new Set(chart.data.datasets.map(d=>d.borderColor)).size===3;
            }"""):
                return "miss","SEP index, base quarter or exports",tool
            pick("dsge","cbo omb sep dsge")
            if not check_activity_mode("index") or not page.evaluate("""()=>{
                const m=chart.activity.model;
                return m.csv[1].length===5 && m.csv[1].slice(1).every(x=>x===100) &&
                    new Set(chart.data.datasets.map(d=>d.borderColor)).size===4;
            }"""):
                return "miss","Four-source Q4 comparison or export",tool
            pick("sep","cbo omb dsge")
            if not check_activity_mode("index") or not page.evaluate("""async()=>{
                const f=await presetFile("dsge-gdp"),m=chart.activity.model;
                let level=100;
                return m.columns[2].startsWith("NY Fed DSGE ") && m.subtitle.includes("Q4 ") &&
                    m.rows.length>1 && m.csv[1][3]===100 && m.rows.slice(1).every((r,i)=>{
                        level*=1+f.growth[Number(r.label)-f.year]/100;
                        return Math.abs(level-m.csv[i+2][3])<1e-7;
                    }) && $('activity-note').innerText.includes("unofficial") &&
                    $('activity-note').querySelector('a').href==="https://libertystreeteconomics.newyorkfed.org"+f.path;
            }"""):
                return "miss","NY Fed DSGE release, base year or export",tool
            panel.locator('[data-control="growth"]').click()
            if not page.evaluate("""async()=>{
                const f=await presetFile("dsge-gdp");
                return selected.slice(0,2).every(id=>id.endsWith("_q4")) &&
                    chart.data.datasets.length===3 && chart.data.labels.length>0 &&
                    chart.data.datasets[2].data.every((v,i)=>v===f.growth[Number(chart.data.labels[i].slice(0,4))-f.year]);
            }"""):
                return "miss","DSGE must use Q4/Q4 GDP growth",tool
            pick("omb","cbo dsge")
            pick("sep","cbo sep dsge")
            if not page.evaluate("""()=>selected[2]==="projection_dsge_gdp" &&
                $('activity-note').querySelectorAll("a").length===2"""):
                return "miss","Joint SEP and NY Fed DSGE comparison",tool
            pick("omb","cbo omb sep dsge")
            pick("spf","cbo omb spf")
            if not check_activity_mode("index") or not page.evaluate("""async()=>{
                const survey=await presetFile("spf-gdp"),m=chart.activity.model;
                let index=100;
                return m.columns[2]==="SPF Q"+survey.quarter+" "+survey.year && !m.subtitle.includes("Q4 ") &&
                    m.csv[1][3]===100 && m.rows.slice(1).every((r,i)=>{
                        index*=1+survey.growth[Number(r.label)-survey.year]/100;
                        return Math.abs(index-m.csv[i+2][3])<1e-7;
                    }) && $('activity-note').querySelector('a').href.endsWith("/spf-q"+survey.quarter+"-"+survey.year);
            }"""):
                return "miss","SPF index, base year, citation or export",tool
            panel.locator('[data-control="growth"]').click()
            if not page.evaluate("""async()=>{
                const survey=await presetFile("spf-gdp");
                return !selected.some(id=>id.endsWith("_q4")) && $('activity-tools').innerText.includes("Annual average") &&
                    chart.data.datasets.length===3 && chart.data.labels.length>0 &&
                    chart.data.datasets[2].data.every((v,i)=>v===survey.growth[Number(chart.data.labels[i].slice(0,4))-survey.year]);
            }"""):
                return "miss","SPF and budget forecasts must share annual-average growth",tool
            pick("spf","cbo omb")
            panel.locator('[data-control="index"]').click()
            if not page.evaluate("chart.activity.model.rows.length>5 && !chart.activity.model.subtitle.includes('Q4')"):
                return "miss","Annual projections did not return after removing SEP",tool
            panel.locator('[data-control="growth"]').click()
            pick("omb","cbo")
            expect(sources.locator('[data-control="cbo"]')).to_be_disabled()
            if not check_activity_mode("index") or not page.evaluate("""()=>{
                const m=chart.activity.model;
                return m.csv[1].length===2 && m.csv[1][1]===100 && m.columns[0].startsWith("CBO") &&
                    m.rows.at(-1).values.every(Number.isFinite);
            }"""):
                return "miss","Single-source budget projection or indexed growth",tool
            panel.locator('[data-control="growth"]').click()
            pick("omb","cbo omb")
            pick("cbo","omb")
            pick("spf","omb spf")
            pick("omb","spf")
            pick("dsge","dsge")
            pick("sep","sep dsge")
            pick("dsge","sep")
            pick("cbo","cbo sep")
            pick("omb","cbo omb sep")
    if spec := case.get("checkToolTransitions"):
        if problem := check_tool_transitions(page,spec,prior_series):
            return "miss", problem, case["request"]
    if spec := case.get("checkForecastReturn"):
        button_name = spec.get("buttonName", "Back to time series")
        if not page.locator("#genie-ask").is_visible():
            expect(page.locator("#briefing-exit")).to_have_accessible_name(button_name)
        return_to_series(page, page.get_by_role("button", name=button_name, exact=True))
        page.wait_for_function("!briefingView && !$('return-to-series').disabled && !pendingChartLoad()")
        restored=series_signature(page)
        if restored!=prior_series or page.evaluate("chartRangeSnapshot().years")!=spec["years"]:
            return "miss", f"Forecast return lost the original chart {prior_series}", restored
    if spec := case.get("checkReturnChart"):
        if problem := check_return_chart(page, spec):
            return "miss", problem, case["request"]
    if case.get("averageInOptions"):
        expect(page.get_by_label("Show average", exact=True)).to_have_count(1)
        expect(page.locator("#stack-show")).to_be_hidden()
        open_stack_options(page)
        expect(page.locator("#chart-options .stack-check")).to_have_text("Show average")
        expect(page.locator("#stack-dates")).to_be_hidden()
        close_stack_options(page)
    if spec := case.get("checkStackAverage"):
        if problem := check_stack_average(page, spec):
            return "miss", problem, case["request"]
    if mode := case.get("checkStackEditSweep"):
        try:
            check_stack_edit_sweep(page, mode)
        except AssertionError as exc:
            return "miss", "Stack edit failed in " + mode, str(exc)
    if edit := case.get("checkStackedInflationEdits"):
        if problem := check_stacked_inflation_edits(page, edit):
            return "miss", problem, case["request"]
    if case.get("checkStackDrag"):
        if page.locator("#chart-options").is_visible():
            click_chart_action(page, "#series-label-toggle")
            labels = page.evaluate("chart.data.datasets.map(d=>d.directLabel)")
            if not page.evaluate("""() => {
                const boxes = seriesLabelInteractions.get(chart).boxes;
                return boxes.length === chart.data.datasets.length && boxes.every((b,i) =>
                    b.x > chart.chartArea.right && b.right <= chart.width && (!i || b.y >= boxes[i-1].bottom));
            }"""):
                return "miss", "Contribution labels overlap the plot or one another", labels
            click_chart_action(page, "#series-label-toggle")
            if any(not label or len(label)>18 or "contribution" in label.lower() for label in labels):
                return "miss", "Verbose contribution labels", labels
        problem = check_stack_drag(page)
        if problem:
            return "miss", problem, case["request"]
    if case.get("checkHistogramRecessions"):
        control = page.locator("label.recession-option")
        menu=open_chart_menu(page,"#chart-options")
        if control.is_visible() or not menu.locator("#latest-values").is_visible():
            return "miss", "Histogram needs bar values without recession shading", case["request"]
        page.keyboard.press("Escape")
        page.locator("#briefing-exit").click()
        open_chart_menu(page, "#chart-options")
        if not control.is_visible():
            return "miss", "Recessions missing after returning to time series", case["request"]
        page.locator("#chart-options summary").click()
    if case.get("oilWorkbookPrices") or case.get("checkOilMonths"):
        keep_latest_oil_month(page)
    if prices := case.get("oilWorkbookPrices"):
        menu = page.locator("#oil-months select").first
        latest = menu.input_value()
        for day, price in prices.items():
            menu.select_option(day)
            page.wait_for_function("""([day,price])=>briefingView.model.date===day &&
                !chart.data.datasets[0].label.includes("≈") && chart.data.datasets[0].data[0]===price &&
                briefingView.engine.csvRows(briefingView.model)[1][1]===price &&
                briefingView.engine.csvRows(briefingView.model)[1][3]==="Published workbook" &&
                !!document.querySelector('#briefing-subtitle a[href*="web.archive.org"]')""",
                arg=[day, price],timeout=6000)
        menu.select_option(latest)
        page.wait_for_function("day=>briefingView.model.date===day",arg=latest,timeout=6000)
    if case.get("checkOilComparisonRestore"):
        click_chart_action(page, "#oil-labels")
        page.locator("#oil-benchmark").select_option("brent")
        page.wait_for_function("briefingView?.model.displayOnly && $('csv').disabled")
        if not page.evaluate("""() => $("oil-labels").checked && briefingView.model.directLabels &&
                briefingView.model.curves.length===3 && chart.data.datasets.every(d=>!d.data.length)"""):
            return "miss", "Switching to Brent carried over WTI comparison settings", None
        open_chart_history(page)
        page.locator("#chart-undo").click()
        page.wait_for_function("briefingView?.model.benchmark==='WTI' && !historyBusy")
        for reload in (False, True):
            if reload:
                page.reload(wait_until="domcontentloaded")
                page.wait_for_function("typeof briefingView!=='undefined' && briefingView?.model.benchmark==='WTI'")
            if not page.evaluate("""() => {
                const menus=[...document.querySelectorAll("#oil-months select")];
                return menus.length===2 && menus[0].value==="2025-03-06" && menus[1].value==="2024-01-04" &&
                    !$("oil-labels").checked && chart.options.plugins.legend.display && !$("csv").disabled;
            }"""):
                return "miss", "WTI dates or legend lost on "+("reload" if reload else "undo"), None
        export_menu = open_chart_menu(page, "#chart-export")
        expect(page.locator("#png-title")).to_have_value("WTI crude oil futures curve")
        if not page.evaluate("""async () => {
            const pen=CanvasRenderingContext2D.prototype, write=pen.fillText, text=[];
            pen.fillText=function(label,...args) {
                if (this.canvas!==chart.canvas) text.push(label);
                return write.call(this,label,...args);
            };
            try {await createChartPNG($("png-title").value);} finally {pen.fillText=write;}
            return ["WTI crude oil futures curve","Mar 6, 2025","Jan 4, 2024"].every(s=>text.includes(s));
        }"""):
            return "miss", "Restored WTI PNG did not match the chart title and comparison dates", None
        export_menu.locator("summary").click()
    if spec := case.get("checkOilDefaults"):
        dates = page.evaluate("briefingView.model.curves.map(c=>c.asOf)")
        if len(dates) != spec["months"]:
            return "miss", "Wrong number of oil curves", dates
        states = [spec["labels"]]
        if spec.get("toggle"):
            states.extend([False, True])
        for step, enabled in enumerate(states):
            if step:
                click_chart_action(page, "#oil-labels")
            valid = page.evaluate("""([dates,enabled])=>{
                const model=briefingView.model, ctx=chart.ctx, write=ctx.fillText, labels=[];
                ctx.fillText=function(text,x,y,...rest){
                    if(x>chart.chartArea.right && model.curves.some(c=>c.color===this.fillStyle))
                        labels.push({text,y});
                    return write.call(this,text,x,y,...rest);
                };
                try { chart.draw(); } finally { ctx.fillText=write; }
                const menus=[...document.querySelectorAll("#oil-months select")];
                return $("oil-labels")?.checked===enabled && model.directLabels===enabled &&
                    chart.options.plugins.legend.display===(!enabled && dates.length>1) &&
                    labels.length===(enabled?dates.length:0) &&
                    labels.every((l,i)=>labels.slice(i+1).every(r=>Math.abs(r.y-l.y)>=12)) &&
                    dates.every((d,i)=>{
                        const c=model.curves[i];
                        const caption=chart.width<560?c.through.slice(0,3)+" ’"+d.slice(2,4):c.through;
                        return c.asOf===d && menus[i]?.value===d &&
                            (!enabled || labels.some(l=>l.text.endsWith(caption)));
                    });
            }""", [dates, enabled])
            if not valid:
                return "miss", "Oil dates, direct labels or legend did not match the toggle", [dates, enabled]
    if case.get("checkOilMonths"):
        controls = page.locator("#oil-months")
        for count in (2, 3):
            controls.get_by_role("button", name="+ Add month").click()
            page.wait_for_function("n=>chart.data.datasets.length===n", arg=count, timeout=6000)
        controls.locator("select").first.select_option("2025-12-04")
        page.wait_for_function("""()=>briefingView.model.date==="2025-12-04" &&
            chart.data.datasets[0].label.includes("Dec 4, 2025") &&
            chart.data.datasets.length===3 && chart.data.datasets.every((line,i)=>
              briefingView.model.curves[i].points.every(([,p],j)=>
                line.data[j+briefingView.model.curves[i].offset-1]===p)) &&
            briefingView.engine.csvRows(briefingView.model).some(row=>row[2]==="2025-12-04")""", timeout=6000)
        controls.locator("button[aria-label^='Remove']").last.click()
        page.wait_for_function("()=>chart.data.datasets.length===2", timeout=6000)
    if spec := case.get("checkVolatilityDefault"):
        if issue:=check_volatility_default(page,spec):
            return "miss",issue,case["request"]
    if scenario := case.get("checkCustomInflation"):
        if issue := check_custom_inflation_controls(page, scenario, case.get("checkRankLabels",case.get("checkBenchmarks"))):
            return "miss", issue, case["request"]
    if case.get("checkFixedCpiBasketWindow"):
        if issue := check_fixed_cpi_basket_window(page):
            return "miss", issue, case["request"]
    if rate := case.get("checkPublishedPceRate"):
        if issue := check_published_pce_basket_rate(page, rate):
            return "miss", issue, case["request"]
    if interaction := case.get("checkBreadthInteraction"):
        if issue := check_breadth_interaction(page, interaction):
            return "miss", issue, interaction
    if checks := case.get("checkHorizonChange"):
        if issue := check_horizon_change_display(page, checks):
            return "miss", issue, case["request"]
    if totals := case.get("checkWaterfall"):
        if not page.locator("#briefing-title").inner_text().startswith(case["toolButton"]+" · "):
            return "miss", "Inflation chart title should match the menu", None
        menu = page.locator("#waterfall-measure")
        measures = case["waterfallMeasures"]
        if (page.locator("#inflation-controls select:visible").count() != 1 or not menu.is_visible()
                or menu.locator("option").all_text_contents() != list(measures.values())
                or menu.locator("option:checked").text_content() != measures["headline"]):
            return "miss", "Expected one inflation measure dropdown defaulting to Headline PCE", None
        if not menu.evaluate("""menu=>{
            const m=menu.getBoundingClientRect(), a=document.querySelector("#waterfall-from").getBoundingClientRect(),
                  b=document.querySelector("#waterfall-to").getBoundingClientRect();
            return a.top===b.top && a.right<b.left && b.right<=innerWidth &&
                (innerWidth<=640 ? m.bottom<a.top && Math.abs(m.width-(b.right-a.left))<2 : m.right<a.left);
        }"""):
            return "miss", "The waterfall measure and comparison dates should fit together", None
        if labels := case.get("comparisonShortcuts"):
            shortcuts=page.locator(".waterfall-recent button")
            if not shortcuts.evaluate_all("""(buttons,labels)=>{
                const row=buttons[0]?.getBoundingClientRect().top;
                const end=document.querySelector('#waterfall-to').getBoundingClientRect();
                return buttons.length===labels.length && buttons.every((b,i)=>{
                    const box=b.getBoundingClientRect();
                    return b.innerText===labels[i] && b.getAttribute("aria-label")?.includes("ago") &&
                        box.top===row && box.width>0 && box.right<=innerWidth &&
                        (innerWidth<1000 || (box.top<end.bottom && box.bottom>end.top));
                });
            }""", labels):
                return "miss", "Expected a single accessible row of quick comparisons beside the dates on desktop", None
            exit_name = "Ask Genie" if page.locator("#genie-ask").is_visible() else "Back to time series"
            if not page.get_by_role("button", name=exit_name, exact=True).is_visible():
                return "miss", "Keep the comparison exit accessible by name", None
            if page.locator("#waterfall-from").inner_text() in page.locator("#briefing-title").inner_text():
                return "miss", "Comparison dates should not be repeated in the on-screen chart title", None
        def select_waterfall(total):
            menu.select_option(label=measures[total], timeout=5000)
            page.wait_for_function("!document.querySelector('#waterfall-measure').disabled")
        layout = "mobile" if page.viewport_size["width"] < 600 else "desktop"
        if page.evaluate("chart.scales.x.options.ticks.font.size") != case["waterfallLabelSize"][layout]:
            return "miss", "Incorrect category label size", None
        if not page.evaluate("""() => {
            const {from,to,dates}=briefingView.model;
            const prior=d=>(Number(d.slice(0,4))-1)+d.slice(4);
            return to===dates.findLast(d=>dates.includes(prior(d))) && from===prior(to) &&
                (to!==dates.at(-1) || document.querySelector('.waterfall-recent [data-lag="12"]').getAttribute("aria-pressed")==="true");
        }"""):
            return "miss", "Waterfall should default to the latest one-year comparison", None
        # Keep a fixed historical example for the direction and accounting checks.
        pick_waterfall_month(page,"from","2022-06")
        pick_waterfall_month(page,"to","2023-06")
        directions = page.evaluate("chart.data.datasets[0].directions.slice(0,5)")
        if directions != case["waterfallDirections"]:
            return "miss", "Incorrect inflation waterfall arrows", directions
        for total in totals:
            family = "cpi" if "cpi" in total else "pce"
            measure = "core" if total.startswith("core") else "headline"
            if menu.locator("option:checked").text_content() != measures[total]:
                select_waterfall(total)
            if not page.evaluate("""async ([total,family,measure,weightNote])=>{
                const {engine,model:m}=briefingView;
                const read=(id,date)=>data.series.find(s=>s.id===id).rates.year[data.dates.indexOf(date)];
                const groups=["core_goods","housing","supercore"];
                if(measure==="headline") groups.unshift("energy","food");
                const start=read(total,"2022-06"),end=read(total,"2023-06");
                const changes=m.bars.slice(1,-1);
                const weights=family==="cpi"?await presetFile("briefing-cpi-weights"):null;
                const adjusted=date=>{
                    const pos=data.dates.indexOf(date.slice(0,4)+"-05");
                    const dollars=n=>data.series.find(s=>s.id==="pce_detail_nominal_"+n).levels[pos];
                    const w=weights?.[Number(date.slice(0,4))-1];
                    const shares=w?[w.core_goods,w.housing,w.services-w.housing]:
                        [dollars(375),dollars(153),dollars(376)-dollars(153)];
                    if (measure==="headline") shares.unshift(...(w?[w.energy,w.food]:[dollars(371),dollars(73)]));
                    const sum=a=>a.reduce((s,v)=>s+v,0);
                    const raw=groups.map(g=>read(family+"_contrib_"+measure+"_"+g,date));
                    const gap=read(total,date)-sum(raw);
                    return raw.map((v,k)=>v+gap*shares[k]/sum(shares));
                };
                const first=adjusted("2022-06"),last=adjusted("2023-06");
                const csv=engine.csvRows(m);
                const near=(a,b)=>Math.abs(a-b)<1e-9;
                return m.kind==="waterfall" && m.bars[0].high===start && m.bars.at(-1).high===end &&
                    m.note.includes(weightNote) && changes.length===groups.length &&
                    changes.every((bar,i)=>bar.label!=="Residual" && near(bar.first,first[i]) &&
                        near(bar.last,last[i]) && near(bar.delta,last[i]-first[i]) &&
                        csv[i+2][0]===bar.label && near(csv[i+2][1],first[i]) &&
                        near(csv[i+2][2],last[i]) && near(csv[i+2][3],bar.delta)) &&
                    near(changes.reduce((v,b)=>v+b.delta,start),end) && near(changes.at(-1).high,end) &&
                    csv.length===m.bars.length &&
                    chart.getDatasetMeta(0).data.length===m.bars.length &&
                    document.documentElement.scrollWidth<=innerWidth;
            }""", [total, family, measure, case["waterfallWeights"][family]]):
                return "miss", "Incorrect change in inflation contributions", total
        if not page.evaluate("""async ()=>(await createChartPNG()).size>1000"""):
            return "miss", "Empty waterfall PNG", None
        pick_waterfall_month(page,"to","2025-06")
        pick_waterfall_month(page,"from","2024-06")
        for total in ("core_cpi", "headline"):
            select_waterfall(total)
            if (menu.locator("option:checked").text_content() != measures[total] or
                    page.evaluate("[briefingView.model.from, briefingView.model.to]") != ["2024-06", "2025-06"]):
                return "miss", "Changing the inflation measure should retain available comparison months", total
        page.locator("#waterfall-to").click()
        page.locator("#waterfall-picker select").select_option("2024")
        if not page.evaluate("""()=>briefingView.model.from==="2024-06" &&
                briefingView.model.to==="2025-06" && document.querySelector('#waterfall-months button[value="2024-06"]').disabled"""):
            return "miss", "Waterfall dates did not update", None
        page.keyboard.press("Escape")
        if page.locator("#waterfall-picker").is_visible():
            return "miss", "Waterfall picker did not close", None
        pick_waterfall_month(page,"to",case["missingCpiMonth"])
        for total, family in (("cpi","cpi"), ("headline","pce")):
            select_waterfall(total)
            if not page.evaluate("""family=>{
                const {command,model}=briefingView;
                return command.family===family && model.from==="2024-06" &&
                    model.to==="2025-09" && command.to===model.to &&
                    document.querySelector("#waterfall-to").value===model.to &&
                    (family!=="cpi" || document.querySelector(".command-result").textContent.includes("Sep 2025"));
            }""", family):
                return "miss", "Measure switch failed across missing CPI month", total
        if case.get("checkWaterfallPicker"):
            page.locator("#waterfall-from").click()
            page.locator("#waterfall-picker select").select_option("2025")
            if not page.locator('#waterfall-months button[value="2025-12"]').is_disabled():
                return "miss", "A start after the selected end must be disabled", None
            page.keyboard.press("Escape")
            pick_waterfall_month(page,"from",case["independentWaterfallStart"])
            if not page.evaluate("briefingView.model.from==='2025-06' && briefingView.model.to==='2025-09'"):
                return "miss", "Changing the start should preserve the selected end", None
            if case.get("comparisonShortcuts") and not page.evaluate("""()=>{
                const {dates,dateLabels}=briefingView.model;
                const caption=document.querySelector('#comparison-period');
                return caption.offsetWidth>1 && caption.textContent.includes(dateLabels[dates.at(-1)]);
            }"""):
                return "miss", "Quick ranges must identify the latest month when viewing historical dates", None
            for lag in case["waterfallLags"]:
                shortcut=page.locator(f'.waterfall-recent button[data-lag="{lag}"]')
                shortcut.click()
                page.wait_for_function("!document.querySelector('#waterfall-measure').disabled")
                if not page.evaluate("""lag=>{
                    const {from,to,dates}=briefingView.model;
                    const n=d=>Number(d.slice(0,4))*12+Number(d.slice(5));
                    return to===dates.at(-1) && n(to)-n(from)===lag;
                }""", lag):
                    return "miss", "Unexpected recent comparison", lag
    if single := case.get("trendSingle"):
        menu = page.locator("#trend-category")
        expect(menu.locator("option:checked")).to_have_text(single)
        expect(menu.locator("option:not([hidden])")).to_have_count(4)
        family = single.split()[-1].lower()
        menu.select_option(family)
        page.wait_for_function("!$('trend-category').disabled && briefingView.model.groups.length===2")
        expect(menu).to_have_value(family)
        expect(menu.locator("option")).to_have_count(4)
    if case.get("checkBarLabelScope"):
        toggle = page.locator("#series-label-toggle")
        expect(toggle).to_be_disabled()
        expect(toggle).to_be_hidden()
        original = page.evaluate("briefingView.model.showLabels")
        series_mode = page.evaluate("chartText.seriesLabels")
        for shown in (not original, original):
            menu = open_chart_menu(page, "#chart-options")
            expect(menu.locator("#series-label-toggle")).to_be_enabled()
            toggle.click()
            expect(toggle).to_have_attribute("aria-pressed", str(shown).lower())
            page.wait_for_function("""shown => briefingView.model.showLabels === shown &&
                chart.options.scales.x.ticks.display === shown""", arg=shown, timeout=4000)
            assert page.evaluate("chartText.seriesLabels") == series_mode
            if menu.evaluate("el=>el.open"):
                page.keyboard.press("Escape")
            expect(toggle).to_be_hidden()
            expect(toggle).to_be_disabled()
    if case.get("checkTrendMenu"):
        menu = page.locator("#trend-category")
        expect(menu).to_have_value("pce")
        expect(menu.locator("option")).to_have_text(case["trendChoices"])
        for title, (value, labels) in zip(case["trendTitles"], [
            ("pce", ["Headline PCE", "Core PCE"]),
            ("pce-components", case["pceCategories"]),
            ("cpi", ["Headline CPI", "Core CPI"]),
            ("components", ["Supercore", "Housing (shelter)", "Core goods"])
        ], strict=True):
            menu.select_option(value, timeout=4000)
            page.wait_for_function("""([value, labels]) => {
                const menu = document.querySelector('#trend-category');
                const groups = briefingView.model.groups;
                return !menu.disabled && menu.value === value && groups.length === labels.length &&
                    groups.every((g,i) => (Array.isArray(g.label) ? g.label[0] : g.label) === labels[i]
                        && g.values.every(Number.isFinite));
            }""", arg=[value, labels], timeout=5000)
            actual = page.locator("#briefing-title").text_content()
            if actual != title:
                return "miss", f"Expected {title}", actual
    if target := case.get("checkHorizonReturn"):
        family="PCE" if target.startswith("pce") else "CPI"
        ids=case.get("returnSeries", ["headline","core"])
        page.select_option("#trend-category", target)
        page.wait_for_function("""([family,target])=>!$('trend-category').disabled &&
            $('trend-category').value===target && briefingView.model.title.includes(family)""",arg=[family,target])
        button=page.locator("#briefing-exit")
        expect(page.get_by_role("button",name="Show as lines",exact=True)).to_have_count(0)
        if page.locator("#genie-ask").is_visible():
            expect(button).to_be_hidden()
        else:
            expect(button).to_have_accessible_name("Back to time series")
        return_to_series(page, button)
        page.wait_for_function("!briefingView && !$('return-to-series').disabled")
        if not page.evaluate("""ids=>
            !briefingView && chart.data.datasets.map(d=>d.seriesId).join()===ids.join() &&
            chart.data.datasets.every((d,i)=>d.type==="line" && chart.getDatasetMeta(i).type==="line" && d.data.some(Number.isFinite)) &&
            document.querySelector(".chart-commands .command-result").textContent==="Showing "+chartTitle()+"."
        """,arg=ids):
            return "miss", "Horizon exit must restore the original series and caption", page.evaluate("selected")
    if steps := case.get("linkedContributionRates"):
        page.select_option("#contribution-basket", label="Core")
        page.wait_for_function("!$('contribution-basket').disabled")
        page.locator('[data-years="3"]').click()
        for name, rate in steps:
            edit_inflation_rate(page, rate, name)
            if rate=="three":
                page.select_option("#contribution-index", "CPI")
                page.wait_for_function("!$('contribution-index').disabled")
            if not inflation_range_matches(page, "3") or not page.evaluate("""rate=>{
                const ds=chart.data.datasets;
                return $("contribution-rate").value===rate && ds.length===4 &&
                    ds.filter(d=>d.stack==="contributions").length===3 &&
                    ds.every(d=>d.economicRate===rate && d.data.some(Number.isFinite));
            }""", rate):
                return "miss", "Total and components must share the rate and horizon", [name,rate]
    if scopes := case.get("checkInflationTiming"):
        if years := case.get("timingRange"):
            page.locator(f'[data-years="{years}"]').click()
        index=page.locator("#contribution-index")
        menu=page.locator("#contribution-basket")
        if index.input_value() != "PCE" or menu.input_value() != "Headline":
            return "miss", "Expected headline PCE on opening", index.input_value()
        for family, targets in (("CPI",scopes[:7]), ("PCE",scopes[7:])):
            index.select_option(family, timeout=5000)
            page.wait_for_function("!document.querySelector('#contribution-index').disabled")
            if years and not inflation_range_matches(page, years):
                return "miss", "Index change shifted the timing chart horizon", family
            for i in [*range(1, len(targets)), 0]:
                menu.select_option(index=i, timeout=5000)
                page.wait_for_function("!document.querySelector('#contribution-basket').disabled")
                if not page.evaluate("""async ([scope,direct])=>{
                    const ds=chart.data.datasets, [total,...bars]=ds;
                    const config=contributionBreakdowns[scope];
                    const ids=direct ? [direct] : config.barsOnly ?
                        config.groups.map(g=>data.series.find(s=>s.contribution_scope===scope && s.contribution_group===g).id) :
                        [config.total || scope];
                    await DashboardData.ensure(data,ids);
                    const sources=seriesWithIds(ids);
                    const last=total.data.findLastIndex(Number.isFinite);
                    const pos=data.dates.indexOf(chart.data.labels[last]);
                    const expected=sources.map(s=>s.rates.year[pos]);
                    if (!expected.every(Number.isFinite) ||
                        Math.abs(total.data[last]-expected.reduce((a,b)=>a+b,0))>0.0001) return false;
                    if (direct && !total.data.every((v,k)=>{
                        const official=sources[0].rates.year[data.dates.indexOf(chart.data.labels[k])];
                        return v===null ? !Number.isFinite(official) :
                            Number.isFinite(official) && Math.abs(v-official)<1e-6;
                    })) return false;
                    const prefix="timing_"+scope.toLowerCase()+"_";
                    return ds.length===5 && total.type==="line" && total.seriesId===prefix+"total" &&
                      bars.every((d,j)=>d.type==="bar" && d.stack==="contributions" &&
                        d.seriesId===prefix+[1,4,7,10][j] && d.yAxisID===total.yAxisID) &&
                      total.data.some(Number.isFinite) && total.data.every((v,k)=>{
                        if (bars.every(d=>Number.isFinite(d.data[k])))
                            return Number.isFinite(v) && Math.abs(v-bars.reduce((sum,d)=>sum+d.data[k],0))<1e-6;
                        if (!bars.every(d=>d.data[k]===null)) return false;
                        if (config.family!=="CPI") return v===null;
                        const pos=data.dates.indexOf(chart.data.labels[k]);
                        const annual=sources.map(s=>s.rates.year[pos]);
                        return annual.every(Number.isFinite) ?
                            Number.isFinite(v) && Math.abs(v-annual.reduce((a,b)=>a+b,0))<1e-6 : v===null;
                      }) &&
                      document.documentElement.scrollWidth<=innerWidth;
                }""",[targets[i],case.get("timingTotals",{}).get(targets[i])]) or page.locator("#contribution-rate").is_visible():
                    return "miss", "Incorrect 12-month stack", targets[i]
                for month, expected in case.get("timingGaps",{}).get(targets[i],{}).items():
                    point=page.evaluate("""m=>{
                        const k=chart.data.labels.indexOf(m);
                        if(k<0 || !chart.data.datasets.slice(1).every(d=>d.data[k]===null)) return null;
                        return {x:chart.scales.x.getPixelForValue(k),y:(chart.chartArea.top+chart.chartArea.bottom)/2};
                    }""",month)
                    if not point:
                        return "miss", "Missing date or invented timing bars", [targets[i],month]
                    page.locator("#chart").hover(position=point)
                    tip=page.locator("#chart-tooltip")
                    page.wait_for_function("""value=>!$("chart-tooltip").hidden &&
                        $("chart-tooltip").innerText.includes(value)""",arg=expected or "Data unavailable",timeout=3000)
                    text=tip.inner_text()
                    if expected and (case["timingGapNote"] not in text or text.count("—")!=4 or
                                     "Data unavailable" in text or tip.locator(".chart-tooltip-total").count()):
                        return "miss", "Incorrect incomplete timing tooltip", [targets[i],month,text]
                if issue := check_contribution_hover(page, palette=case.get("checkInflationPalette")):
                    return issue
    if family := case.get("checkContributionMenu"):
        menu = page.get_by_role("combobox", name=case["measureLabel"], exact=True)
        scopes = (["cpiCore", "cpiSupercore", "cpiGoods", "cpiCoreGoods", "cpiHeadline"]
                  if family == "CPI" else ["core", "supercore", "goods", "coreGoods", "headline"])
        index = page.get_by_role("combobox", name="Index", exact=True)
        if page.locator("#contribution-rate option").all_text_contents()!=["m/m","3m ann.","y/y"]:
            return "miss","Unexpected contribution rate labels",None
        if index.input_value() != family:
            return "miss", "Incorrect contribution index", index.input_value()
        for rate in case.get("contributionRates",[]):
            page.select_option("#contribution-rate", rate, timeout=5000)
            page.wait_for_function("!document.querySelector('#contribution-rate').disabled")
            if not page.evaluate("""rate=>chart.data.datasets.every(d=>d.economicRate===rate &&
                d.data.some(Number.isFinite)) && stackedChartDatasets().length>=4 &&
                document.documentElement.scrollWidth<=innerWidth""",rate):
                return "miss", "Contribution rate mismatch", [family,rate]
            if issue := check_contribution_hover(page, period={"monthly":"m/m","three":"3m ann.","year":"y/y"}[rate],
                                                 monthly_decimals=case["monthlyDecimals"]):
                return issue
        scopes[-1:-1] = case["serviceScopes"]
        labels = ["Core", "Supercore", "Goods", "Core goods", "Services", "Core services", "Headline"]
        for label, scope in zip(labels, scopes, strict=True):
            menu.select_option(label=label, timeout=4000)
            page.wait_for_function("""scope => !document.querySelector('#contribution-basket').disabled &&
                chartSeries().filter(s=>s.contribution_scope===scope).length===contributionBreakdowns[scope].groups.length &&
                chart.data.datasets.filter(d=>d.stack==='contributions' && d.data.some(Number.isFinite)).length===
                contributionBreakdowns[scope].groups.length""", arg=scope, timeout=5000)
            if page.locator("#legend .stack-handle").count() != page.evaluate("stackedChartDatasets().length"):
                return "miss", "Missing draggable category", label
            if issue := check_contribution_hover(page):
                return issue
            if label == "Goods" and case.get("goodsStack"):
                if issue := check_goods_stack(page, family, case["goodsStack"]):
                    return issue
            if label == "Services" and not page.evaluate("""()=>
                chart.data.datasets.filter(d=>d.stack==='contributions').at(-1).seriesId.endsWith('_energy')"""):
                return "miss", "Energy services should top the stack", family
            if label == "Core services":
                for choice in ("PCE" if family == "CPI" else "CPI", family):
                    index.select_option(label=choice, timeout=4000)
                    page.wait_for_function("""choice => !document.querySelector('#contribution-index').disabled &&
                        document.querySelector('#contribution-index').value === choice &&
                        selected.includes(choice==='CPI' ? 'cpi_services_ex_energy' : 'core_services') &&
                        chart.data.datasets.filter(d=>d.stack==='contributions' && d.data.some(Number.isFinite)).length===2
                    """, arg=choice, timeout=5000)
        if measure := case.get("marketMeasure"):
            menu.select_option(label=measure, timeout=4000)
            page.wait_for_function("!document.querySelector('#contribution-basket').disabled")
            for rate, period in (("monthly","m/m"), ("three","3m ann."), ("year","y/y")):
                page.select_option("#contribution-rate", rate, timeout=4000)
                page.wait_for_function("!document.querySelector('#contribution-rate').disabled")
                if not page.evaluate("""rate=>{
                    const ds=chart.data.datasets, total=ds.find(d=>d.seriesId==="market");
                    const parts=ds.filter(d=>d.stack==="contributions");
                    return total?.type==="line" && parts.length===5 &&
                        parts.every(d=>d.seriesId.startsWith("pce_contrib_market_")) &&
                        ds.every(d=>d.economicRate===rate && d.data.some(Number.isFinite)) &&
                        total.data.every((v,i)=>v==null ? parts.every(d=>d.data[i]==null) :
                            parts.every(d=>Number.isFinite(d.data[i])) &&
                            Math.abs(v-parts.reduce((sum,d)=>sum+d.data[i],0))<0.000004) &&
                        document.querySelector("#chart-context-note").textContent.includes("market-based spending") &&
                        document.querySelector('.sources [data-source-series*="pce_contrib_market_"]:not([hidden]) a')!==null &&
                        document.documentElement.scrollWidth<=innerWidth;
                }""", rate):
                    return "miss","Incorrect market-based PCE contributions",rate
                if issue := check_contribution_hover(page, ["Market-based PCE","Housing","Supercore","Core goods","Food","Energy"], period):
                    return issue
            index.select_option("CPI")
            page.wait_for_function("!document.querySelector('#contribution-index').disabled")
            if menu.input_value()!="Headline" or measure in menu.locator("option").all_text_contents() or not page.evaluate("selected.includes('cpi')"):
                return "miss","Expected headline CPI after leaving market-based PCE",menu.input_value()
    if case.get("checkAcmCitation"):
        citation = page.locator("#treasury-curve-source a").evaluate_all("""links => links.filter(a =>
            a.textContent.trim() === "New York Fed ACM model" &&
            a.href === "https://www.newyorkfed.org/research/data_indicators/term-premia-tabs" &&
            a.target === "_blank" && a.relList.contains("noopener")).length""")
        if citation != 1:
            return "miss", "Missing or duplicate New York Fed ACM citation", citation
    if case.get("checkMultiplePaths"):
        open_path_dates(page)
        links = page.locator("#treasury-curve-source a").evaluate_all("items=>items.map(item=>item.href)")
        if "https://www.newyorkfed.org/research/data_indicators/term-premia-tabs" not in links:
            return "miss", "Missing ACM link", links
        for enabled in (False, True):
            if page.locator("#path-labels").is_checked()!=enabled:
                click_chart_action(page, "#path-labels")
            page.wait_for_function("enabled=>treasuryCurveQuery.directLabels===enabled && treasuryCurveChart.options.plugins.legend.display!==enabled",arg=enabled)
        await_dates = """dates=>[...document.querySelectorAll("#path-dates input")].map(e=>e.value).join()===dates &&
            treasuryCurveChart.data.datasets.filter(d=>d.stepped).slice(1).map(d=>d.label).join()===dates"""
        page.locator("#path-add-date").click()
        page.locator("#path-date-2").fill("2023-06-15")
        page.wait_for_function(await_dates, arg="2025-06-13,2024-02-29,2023-06-15")
        page.evaluate(SNAPSHOT, "make the third line dashed")
        page.get_by_role("button", name="Remove path 2025-06-13").click()
        page.wait_for_function(await_dates, arg="2024-02-29,2023-06-15")
        if not page.evaluate("treasuryCurveChart.data.datasets[1].borderDash?.join()==='8,5'"):
            return "miss", "Comparison style changed during removal", None
        page.evaluate(SNAPSHOT,"undo")
        page.wait_for_function(await_dates, arg="2025-06-13,2024-02-29,2023-06-15")
        page.evaluate(SNAPSHOT,"undo")
        page.evaluate(SNAPSHOT,"undo")
        page.wait_for_function(await_dates, arg="2025-06-13,2024-02-29")
    if case.get("checkPathRefresh"):
        if not page.evaluate("""async () => {
            const full=await presetFile("implied-path"), plot=treasuryCurveChart.data.datasets;
            const recent=$("genie-path-inputs") ? await presetFile("implied-path-recent") : full;
            const [date,rate]=full.effr, marker=plot.find(d=>d.pathKey===2);
            const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
            return date===full.bills.at(-1)[0] && plot[0].label===date &&
                marker.label==="Fed funds "+date && marker.data[0].y===rate &&
                same(recent.effr,full.effr) && same(recent.bills.at(-1),full.bills.at(-1)) &&
                same(recent.daily.find(r=>r[0]===date),full.daily.find(r=>r[0]===date)) &&
                plot.filter(d=>d.stepped).every(d=>same(d.billRates,full.bills.find(r=>r[0]===d.label)));
        }"""):
            return "miss", "Inconsistent Treasury path dates or data after refresh", result["message"]
    if case.get("checkBillBoundary"):
        if not page.evaluate("treasuryCurveChart.data.datasets[1].billRates?.[0]==='2002-01-02'"):
            return "miss", "Missing first adjusted bill date", case["request"]
        page.evaluate(SNAPSHOT, "compare with 2001-12-31")
        page.evaluate(SNAPSHOT, "remove the first line")
        if not page.evaluate("""() => {
            const [latest,prior]=treasuryCurveChart.data.datasets;
            const note=$("treasury-curve-source");
            return latest.hidden && prior.label==="2001-12-31" && !prior.billRates && prior.data[1].x===1 &&
                note.textContent.includes("Annual steps only") && !note.querySelector('a[href*="frbsf.org"]');
        }"""):
            return "miss", "Missing annual-only disclosure before adjusted bills", case["request"]
    if case.get("checkBillRates"):
        open_path_dates(page)
        picker = page.locator("#path-date")
        picker.fill("2025-06-15")
        page.wait_for_function("treasuryCurveChart.data.datasets[1].label==='2025-06-13'")
        if not page.evaluate("""async () => {
            const {daily,bills}=await presetFile("implied-path"), plot=treasuryCurveChart;
            const csv=pathCSVRows(plot,false), lines=plot.data.datasets.filter(d=>d.stepped);
            const latest=bills.findLast(r=>daily.some(row=>row[0]===r[0]));
            const painted=[], ctx=plot.ctx, draw=ctx.fillText;
            ctx.fillText=function(s,...args){painted.push(s);return draw.call(this,s,...args);};
            try {plot.draw();} finally {ctx.fillText=draw;}
            return [1,2].every(i=>painted.some(s=>String(s).includes(latest[i].toFixed(2)+"%"))) &&
                $("treasury-curve-source").querySelector('a[href*="frbsf.org"]') &&
                $("treasury-curve-source").querySelector('a[href*="daily_treasury_bill_rates"]') &&
                lines.length===3 && lines[0].label===latest[0] && csv.length===38 &&
                [latest,bills.find(r=>r[0]==="2025-06-13")].every(([date,q,h],i)=>{
                    const year=daily.find(r=>r[0]===date)[1];
                    return [[0,.25,q],[.25,.5,2*h-q],[.5,1,2*year-h]].every(([start,end,rate],j)=>
                        csv[1+i*12+j].join()===[date,start,end,rate].join() && lines[i].data[j].y===rate);
                }) && (await createChartPNG()).size>1000;
        }"""):
            return "miss", "Wrong bill forwards, comparison date, source or export", picker.input_value()
        picker.fill("2001-06-13")
        page.wait_for_function("treasuryCurveChart.data.datasets[1].label==='2001-06-13'")
        if not page.evaluate("""treasuryCurveChart.data.datasets[1].data.length===11 &&
            treasuryCurveChart.data.datasets[1].data[1].x===1 && pathCSVRows(treasuryCurveChart,false).length===36"""):
            return "miss", "Invented rates before Treasury bill history", picker.input_value()
    if case.get("checkPathDate"):
        open_path_dates(page)
        picker = page.locator("#path-date")
        if not picker.is_visible() or picker.input_value() != "2025-06-10":
            return "miss", "Missing or incorrect path date", result["message"]
        picker.fill("2025-06-15")
        page.wait_for_function("() => treasuryCurveChart.data.datasets[1].label==='2025-06-13'")
        if not page.evaluate("""async () => {
            const [latest,prior]=treasuryCurveChart.data.datasets, {daily,bills}=await presetFile("implied-path");
            const expected=daily.find(r=>r[0]==="2025-06-13");
            const [,q,h]=bills.find(r=>r[0]===expected[0]);
            return latest.label===daily.findLast(row=>bills.some(r=>r[0]===row[0]))[0] && prior.borderDash.join()==="8,5" &&
                $("path-date").value===expected[0] && prior.data[0].y===q && prior.data[1].y===2*h-q &&
                prior.data[2].y===2*expected[1]-h && prior.data.slice(3).every((p,i)=>p.y===expected[Math.min(10,i+2)]);
        }"""):
            return "miss", "Wrong comparison date, data or style", picker.input_value()
        page.evaluate(SNAPSHOT, "undo")
        if picker.input_value() != "2025-06-10":
            return "miss", "Comparison date did not undo", picker.input_value()
    if case.get("checkPathEdits"):
        edited = page.evaluate("""async () => {
            const plot=treasuryCurveChart, lines=plot?.data.datasets;
            return !!plot && lines[0].borderColor==="#ad4a48" && lines[1].borderDash.join()==="8,5" &&
                plot.scales.y.min===3 && plot.scales.y.max===6 && plot.scales.y.options.title.text==="Rate" &&
                $("treasury-curve-title").textContent==="Rates ahead" && pathCSVRows(plot,false).length===26 &&
                (await createChartPNG("Rates ahead")).size>1000;
        }""")
        if not edited:
            return "miss", "Path edits or exports failed", str(result["message"])
    if prior is not None and prior != page.evaluate(state):
        return "miss", "clarification changed the existing chart", case["request"]
    if categories := case.get("compareBasket"):
        if not page.evaluate("""categories => {
            const [adjusted, original] = chartAnalysis;
            return chartAnalysis.length===2 && adjusted.basketCategories?.join()===categories.join() &&
                original.kind==="inflationOriginal" && adjusted.exclusionRate===original.exclusionRate &&
                chart.data.datasets.length===2 && chart.data.datasets.every((line,i)=>
                    chart.isDatasetVisible(i) && line.analysisIndex===i && line.data.some(Number.isFinite));
        }""", categories):
            return "miss", "missing adjusted or matching original inflation line", result
    if case.get("checkOutlookBars"):
        after_history = page.evaluate("() => [briefingView?.model.dates,briefingView?.model.lines]")
        if before_history != after_history:
            return "miss", "changed inflation history", result
    clarification = case.get("clarification")
    correct = case.get("result")
    if result["clarifies"]:
        if (clarification and clarification["question"] in result["error"]
                and all(any(option in label for label in result["choices"])
                        for option in clarification["choices"])
                and result["selected"] == before):
            if case.get("checkInput") or case.get("choose"):
                reveal_command_box(page)
                field = page.locator("#chart-command")
                field.fill(case["request"])
                field.press("Enter")
                page.get_by_text(clarification["question"], exact=False).first.wait_for(timeout=15_000)
            if case["group"] == "Contextual chart follow-ups":
                buttons = page.locator(".chart-commands > .command-examples button")
                if buttons.all_text_contents() != clarification["choices"] or page.evaluate(state) != prior:
                    return "miss", "unexpected suggestions or changed chart", buttons.all_text_contents()
            if choice := case.get("choose"):
                choices = page.locator(".command-series-choices")
                if query := choice.get("filter"):
                    search = choices.get_by_placeholder("Filter series")
                    for missing in ["unmatched99999", *choice.get("unmatched", [])]:
                        search.fill(missing)
                        if choices.get_by_role("status").inner_text() != "No matches" or choices.get_by_role("button").count():
                            return "miss", "incorrect empty series filter", missing
                    search.fill(query)
                if series_id := choice.get("id"):
                    choices.locator(f'button[data-series-id="{series_id}"]').click()
                else:
                    choices.get_by_role("button", name=choice["label"], exact=True).click()
                if basket := choice.get("basket"):
                    page.wait_for_function("""([kind, category]) => !selected.length && chartAnalysis.length===1 &&
                        chartAnalysis[0].kind===kind && chartAnalysis[0].basketCategories?.length===1 &&
                        chartAnalysis[0].basketCategories[0]===category && chart.data.datasets.length===1 &&
                        chart.data.datasets[0].data.some(Number.isFinite)""", arg=basket, timeout=15_000)
                    return "clarification", None, None
                page.wait_for_function(
                    "ids => ids.every(id => selected.includes(id) && chart.data.datasets.some"
                    "(line => line.seriesId === id && line.data.some(Number.isFinite)))",
                    arg=choice["series"], timeout=15_000,
                )
                if case["group"] == "Contextual chart follow-ups":
                    if problem := check_result(page.evaluate(SNAPSHOT, None), {"series": choice["series"]}):
                        return "miss", problem, choice
                for edge in ("start", "end"):
                    if edge in choice and page.locator("#" + edge).input_value() != choice[edge]:
                        return "miss", "choice lost requested date", page.locator("#" + edge).input_value()
            return "clarification", None, None
        return "miss", "unexpected clarification", result["error"]
    if case.get("checkFirstMarketClose") or case.get("checkFirstYield"):
        # The first market session plus overnight delivery. Jan 1 is a holiday,
        # observed on Jan 2 when Jan 1 falls on Sunday.
        day = datetime.fromisoformat(result["requestInstant"]).astimezone(ZoneInfo("America/New_York"))
        first = day.replace(month=1, day=2, hour=16, minute=0, second=0, microsecond=0)
        if first.weekday() == 0:
            first += timedelta(days=1)
        while first.weekday() >= 5:
            first += timedelta(days=1)
        if day < first + timedelta(hours=20):
            if case.get("checkFirstYield"):
                through = page.evaluate("() => data.series.find(s => s.id === 'treasury_10y')?.through")
                pending = through == f"{day.year-1}-12"
                warning = f"Waiting for the first {day.year} Treasury yield."
            else:
                closes = page.evaluate("""ids => ids.map(id => {
                    const rows = data.series.find(s=>s.id===id)?.stock_closes;
                    return rows?.length && rows.every(([date,v])=>Number.isFinite(v) && date<=rows.at(-1)[0])
                        ? rows.at(-1)[0] : null;
                })""", correct["series"])
                pending = closes and all(d and f"{day.year-1}-12-28" <= d < f"{day.year}-01-01" for d in closes)
                warning = f"No stock index closes are available here for {day.year} yet."
            if pending:
                if (result["error"] != warning or result["selected"] != before
                        or [result["start"], result["end"]] != market_window):
                    return "miss", "expected a pre-open notice without changing the chart", result
                return "declined", None, None
    if "decline" in case:
        if result["error"] == case["decline"] and result["selected"] == before:
            if case.get("checkInput"):
                reveal_command_box(page)
                field = page.locator("#chart-command")
                field.fill(case["request"])
                field.press("Enter")
                page.wait_for_function(
                    """expected => document.querySelector('.command-result').textContent === expected
                       && !document.querySelector('#chart-command').readOnly""",
                    arg=case["decline"], timeout=15_000,
                )
                if (page.locator(".chart-commands > .command-examples button").count()
                        or page.evaluate("() => [...selected]") != before):
                    return "miss", "decline offered suggestions or changed the chart", result
            return "declined", None, None
        return "miss", "expected a decline without changing the chart", result
    if result["error"]:
        return "miss", "request error", result["error"]
    if case.get("checkSpfDifference"):
        matches = page.evaluate("""([first,second]) => {
            const model=briefingView?.model, survey=data.spf_inflation;
            return model?.date===survey.survey && model.difference?.join()===[first,second].join() &&
                chart.config.type==="bar" && model.bars.length===selected.length &&
                model.bars.every(({id,forecasts},i)=>{
                    const family=survey[id==="cpi"?"cpi":"pce"];
                    const expected=Number((family[first].estimate-family[second].estimate).toFixed(4));
                    return forecasts[0].estimate===expected && chart.data.datasets[0].data[i]===expected;
                });
        }""", case["checkSpfDifference"])
        if not matches:
            return "miss", "incorrect SPF spread", result
    if correct is None:
        return "miss", "expected clarification", result["message"]
    problem = check_result(result, correct)
    if not problem and case.get("checkMobileSeriesTargets") and page.viewport_size["width"]<=640:
        if not page.locator("#legend .series-choice").evaluate_all("""chips=>chips.length===2 && chips.every(chip=>{
            const edit=chip.querySelector(".series-options").getBoundingClientRect();
            const remove=chip.querySelector(".remove-series").getBoundingClientRect();
            return Math.min(edit.height,edit.width,remove.height,remove.width)>=40 &&
                remove.left-edit.right>=6 && remove.right<=innerWidth;
        })"""):
            return "miss", "Mobile edit and remove targets are too small or too close", None
    if not problem and (spec := case.get("checkQuarterEndEdit")):
        check_quarter_end_edit(page, spec)
    if not problem and (date := case.get("checkRangeFocus")):
        check_range_focus(page, date)
    if not problem and case.get("checkRangeBelowPlot"):
        problem = check_range_below_plot(page)
    if not problem and case.get("checkMixedLineOrdinal"):
        for action, pattern in [(None, "dashed"), ("undo", "regular"), ("redo", "dashed")]:
            if action:
                page.evaluate("action => document.getElementById('chart-'+action).click()", action)
            styles = page.evaluate("""() => chart.data.datasets.map((d,i)=>{
                const swatch=document.querySelectorAll('#legend .swatch')[i];
                return [d.seriesId,d.type,datasetLinePattern(d),swatch.dataset.type,swatch.dataset.line];
            })""")
            if styles != [["headline","bar","regular","bar","regular"],["core","line",pattern,"line",pattern]]:
                return "miss", f"Mixed chart after {action or 'edit'}: {styles}", None
    if not problem and (spec := case.get("checkSeriesEditing")):
        problem = check_series_editing(page, spec)
    if not problem and (case.get("checkCompactToolbar") or case.get("checkCompactSingle")):
        problem = check_compact_toolbar(page, bool(case.get("checkCompactSingle")))
    if not problem and case.get("checkPickerAfterBriefing"):
        summary=page.locator("#series-picker > summary")
        if summary.is_visible():
            return "miss", "Choose series should be hidden on the horizon chart", None
        return_to_series(page, page.locator("#briefing-exit"))
        page.wait_for_function("!briefingView")
        if not summary.is_visible():
            return "miss", "Choose series should return with the time series", None
    if not problem and case.get("checkPickerPaginationFocus"):
        page.locator("#series-picker > summary").click()
        page.locator("#series-search").fill("price")
        page.locator("#series-more").wait_for()
        page.locator("#series-reset").press("Shift+Tab")
        page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))")
        if not page.locator("#series-more:focus").is_visible():
            return "miss", "Scrolling to Show more lost keyboard focus", None
        page.keyboard.press("Enter")
        if not page.locator("#series-menu input:focus").is_visible():
            return "miss", "Show more should focus a visible series", None
        page.keyboard.press("Escape")
        if not page.locator("#series-picker:not([open]) > summary:focus").is_visible():
            return "miss", "Escape should restore Choose series focus", None
    if not problem and (picker := case.get("checkSeriesPicker")):
        summary=page.locator("#series-picker > summary")
        summary.click()
        rows=page.locator("#series-menu input")
        rows.first.wait_for()
        initial=rows.count()
        if not 0 < initial <= picker["limit"]:
            return "miss", "Picker rendered too many rows at open", initial
        pce=page.locator('#series-menu fieldset:has(input[value="headline"]) input').evaluate_all("items=>items.map(s=>s.value)")
        if pce != picker["mainPce"]:
            return "miss","Unexpected main PCE choices",pce
        page.locator(".picker-options").evaluate("el=>el.scrollTop=el.scrollHeight")
        page.wait_for_function("n=>document.querySelectorAll('#series-menu input').length>n",arg=initial)
        search=page.locator("#series-search")
        search.fill("no-such-series-xyz")
        page.locator("#series-empty").wait_for()
        search.fill(picker["excluded"])
        page.locator("#series-empty").wait_for()
        search.fill(picker["search"])
        target=page.locator(f'#series-menu input[value="{picker["id"]}"]')
        if picker.get("escapeReopen"):
            target.wait_for(state="attached")
            # Reopen before the browser delivers the deferred details toggle.
            search.evaluate("""input=>{
                input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
                document.activeElement.click();
            }""")
            page.locator('#series-menu input[value="headline"]').wait_for(state="attached")
            if search.input_value():
                return "miss","Escape left a stale series search",search.input_value()
            page.keyboard.press("Escape")
            return "correct", "", None
        target.check()
        page.wait_for_function("id=>selected.includes(id) && !pendingSelection",arg=picker["id"])
        page.locator("#series-done").click()
        summary.click()
        rows.first.wait_for()
        if search.input_value() or rows.count()>picker["limit"]:
            return "miss","Picker failed to reset on reopen",rows.count()
        page.locator('button[data-family="Labor Market"]').click()
        page.locator('#series-menu fieldset[data-origin="Labor Market"]').first.wait_for()
        if page.locator('#series-menu fieldset:not([data-origin="Labor Market"])').count():
            return "miss","Wrong category after scrolling",None
        page.locator('button[data-family="All"]').click()
        search.fill(picker["id"])
        target.wait_for(state="attached")
        chip = page.locator("#picker-selected-list button").last
        if not target.is_checked() or target.is_visible() or not chip.is_visible():
            return "miss","Picker should show the selected match only as a removable chip",picker["id"]
        chip.click()
        page.wait_for_function("selected.join()==='cpi' && !pendingSelection")
        if not target.is_visible() or target.is_checked():
            return "miss","Removing a chip must restore its unselected search result",picker["id"]
        page.keyboard.press("Escape")
    if not problem and case.get("checkAboveShare"):
        for key,value in [("weight","weighted"), ("index","cpi"), ("cut","3"), ("cut","4"),
                          ("index","core_pce"), ("cut","6"), ("index","core_cpi"), ("weight","equal")]:
            page.select_option("#band-"+key,value,timeout=5000)
            page.wait_for_function("""()=>{
                const val=k=>document.getElementById("band-"+k).value;
                const id=["above",val("index"),val("weight"),val("cut")].join("_");
                const ds=chart.data.datasets[0];
                return !document.getElementById("band-view").disabled && ds.seriesId===id &&
                  ds.type==="line" && ds.data.some(Number.isFinite) &&
                  ds.data.every(v=>v==null || v>=0 && v<=100) &&
                  document.documentElement.scrollWidth<=innerWidth;
            }""",timeout=8000)
        keep = case["retainShare"]
        years = keep["years"]
        page.locator(f'[data-years="{years}"]').click()
        edit_inflation_rate(page, keep["rate"])
        for key, value in [("view","bands"), ("index","core_pce"), ("view","above"), ("index","core_cpi")]:
            page.select_option("#band-"+key, value)
            page.wait_for_function("!$('band-view').disabled")
            if not inflation_range_matches(page, years):
                return "miss", "Breadth lost the date horizon", [key, value]
            if not page.evaluate("""keep=>{
                const id="above_"+$("band-index").value+"_equal_"+keep.threshold;
                if ($("band-view").value==="bands")
                    return chart.data.datasets.length===6 && $("band-cut-control").hidden;
                return selected.join()===id && !$("band-cut-control").hidden &&
                    $("band-cut").value===keep.threshold && chartRates[id]===keep.rate &&
                    chart.data.datasets[0].data.some(Number.isFinite);
            }""", keep):
                return "miss", "Breadth lost the share threshold or rate", [key, value]
    if not problem and case.get("checkCyclicalPce"):
        panel = page.locator("#cyclical-pce")
        if not panel.is_visible() or page.locator("#series-picker > summary").is_visible():
            return "miss", "Missing cyclical PCE controls or unexpected series picker", None
        title = case.get("cyclicalTitle")
        if title:
            page.evaluate(SNAPSHOT, "title this chart " + title)
        page.locator('.presets [data-years="5"]').click()
        dates = page.evaluate("[$('start').value,$('end').value]")
        for view, rate, action in [
            ("contributions", "year", None), ("rates", "year", "data-view=rates"),
            ("rates", "annualized", "data-rate=annualized"),
            ("contributions", "annualized", "data-view=contributions"),
            ("contributions", "year", "data-rate=year"),
        ]:
            if action:
                panel.locator(f"button[{action}]").click()
            page.wait_for_function("!pendingChartLoad()")
            if title and not page.evaluate("""title => chart.options.plugins.title?.display &&
                    chart.options.plugins.title.text === title && chartTitle() === title""", title):
                return "miss", "Cyclical PCE lost its custom title", [view, rate]
            correct = page.evaluate("""([view,rate,dates])=>{
                const bars=view==="contributions", sets=chart.data.datasets, panel=$("cyclical-pce");
                const ids=bars?["pce_contrib_cyclical","pce_contrib_acyclical"]:["cyclical_pce","acyclical_pce"];
                const visible=visibleDates(), last=visible.findLastIndex((_,i)=>sets.every(d=>Number.isFinite(d.data[i])));
                const pressed=[...panel.querySelectorAll('button[aria-pressed=true]')];
                return panel.offsetWidth>0 && panel.scrollWidth<=panel.clientWidth+1 &&
                    interactiveExportSuffix()===["cyclical-pce",view,rate==="year"?"12m":"1m-ann",dates[0],"to",dates[1]].join("-") &&
                    pressed.length===2 && pressed[0].dataset.view===view && pressed[1].dataset.rate===rate &&
                    $("start").value===dates[0] && $("end").value===dates[1] &&
                    sets.length===2 && last>=0 && $("cycle-date").textContent.includes(month(visible[last].d)) &&
                    ids.every(id=>{
                        const d=sets.find(d=>d.seriesId===id), source=data.series.find(s=>s.id===id).rates[rate];
                        return d?.type===(bars?"bar":"line") && (d.stack==="contributions")===bars &&
                            visible.every(({i},k)=>d.data[k]===source[i]) &&
                            $("legend").textContent.includes(d.data[last].toFixed(2)+(bars?" pp":"%"));
                    });
            }""", [view, rate, dates])
            if not correct:
                return "miss", "Cyclical PCE controls, dates, unit labels or SF Fed observations", [view, rate]
    if not problem and case.get("checkInflationBands"):
        if case.get("checkBandContrast") and not page.evaluate("""()=>{
            const colors=stackedChartDatasets().map(d=>d.backgroundColor);
            const luminance=hex=>hex.slice(1).match(/../g).reduce((sum,pair,i)=>{
                const v=parseInt(pair,16)/255;
                return sum+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
            },0);
            const light=colors.map(luminance);
            return new Set(colors).size===6 && (light[4]+.05)/(light[5]+.05)>=3;
        }"""):
            return "miss","Insufficient separation of the highest inflation bands",None
        for basket in ("cpi","core_cpi","pce","core_pce"):
            page.select_option("#band-index", basket)
            page.wait_for_function("""prefix => chart.data.datasets.length===6 &&
              chart.data.datasets[4].label.startsWith(">4–6%") &&
              chart.data.datasets[5].label.startsWith("Above 6%") &&
              chart.data.datasets.every(d=>d.seriesId.startsWith(prefix) && d.stack==="contributions" &&
              d.data.some(Number.isFinite)) && !document.getElementById("band-weight").disabled""",
              arg=f"bands_{basket}_weighted_",timeout=8000)
            if issue := check_contribution_hover(page, palette=case.get("checkInflationPalette")):
                return issue
            if case.get("checkCpiInterpolation") and basket.endswith("cpi"):
                page.wait_for_function("""() => selected.every(id => {
                    const rates=data.series.find(s=>s.id===id).rates.reported;
                    return ["2024-06","2024-07","2024-08","2024-09","2025-11","2026-01","2026-02","2026-04"]
                      .every(m=>Number.isFinite(rates[data.dates.indexOf(m)])) &&
                      ["2025-10","2026-10"].every(m=>rates[data.dates.indexOf(m)]===null);
                })""",timeout=5000)
        if followup := case.get("hoverFollowup"):
            response = page.evaluate(SNAPSHOT, followup)
            expected = {"series":["core","supply_core_pce","demand_core_pce","ambiguous_core_pce"]}
            if failure := check_result(response, expected):
                return "miss", "Wrong breakdown after inflation breadth", failure
            if issue := check_contribution_hover(page, ["Core PCE","Supply-driven","Demand-driven","Ambiguous"]):
                return issue
    if not problem and case.get("mixedLabelRates"):
        # Inspect the text actually drawn by the export, including wrapped rate suffixes.
        text = page.evaluate("""async () => {
            const proto=CanvasRenderingContext2D.prototype, draw=proto.fillText, lines=[];
            proto.fillText=function(...args){lines.push(String(args[0]));return draw.apply(this,args);};
            try {await createChartPNG(); return lines.join(" ");} finally {proto.fillText=draw;}
        }""")
        if any(rate not in text for rate in case["mixedLabelRates"]):
            return "miss", "Missing direct label rates on PNG", text[:500]
    if not problem and case.get("sharePNG"):
        open_chart_menu(page, "#chart-export")
        share=page.locator("#share")
        if share.inner_text()!="Share PNG":
            return "miss", "Missing PNG format on share button", share.inner_text()
        page.locator("#png-title").fill(case["shareTitle"])
        page.evaluate("""() => {
            window.originalPNG=createChartPNG;
            createChartPNG=t=>{window.sharedTitle=t; return window.originalPNG(t)};
            Object.defineProperty(navigator,"canShare",{configurable:true,value:()=>true});
            Object.defineProperty(navigator,"share",{configurable:true,value:async ({files:[f]})=>{
                window.sharedPNG=[f.type,f.size>1000,window.sharedTitle];
            }});
        }""")
        try:
            share.click()
            page.wait_for_function("() => !!window.sharedPNG")
            if page.evaluate("window.sharedPNG") != ["image/png",True,case["shareTitle"]]:
                return "miss", "Share should send one PNG with the edited title", page.evaluate("window.sharedPNG")
        finally:
            page.evaluate("""() => {
                delete navigator.canShare; delete navigator.share;
                createChartPNG=window.originalPNG; delete window.originalPNG; delete window.sharedPNG; delete window.sharedTitle;
            }""")
    if not problem and case.get("checkCommandWindow"):
        if issue := check_command_window(page, case):
            return "miss", issue, case["request"]
    if not problem and (window := case.get("checkPickerWindow")):
        if issue := check_picker_window(page, window):
            return "miss", issue, window
    if not problem and case.get("clearPicker"):
        page.locator("#series-picker summary").click()
        page.locator("#series-clear").click()
        page.wait_for_function("!selected.length && !chartAnalysis.length && !document.querySelector('#empty-chart').hidden")
        if not page.evaluate("""() => !/csv/i.test($("chart").ariaLabel) &&
                ["csv","png","share"].every(id=>$(id).disabled)"""):
            return "miss", "Clear all still offers an export or announces a CSV", None
        if not page.locator("#series-picker[open] #series-search").is_visible():
            return "miss", "Clear all must leave the picker ready to choose series", None
        page.locator("#series-reset").click()
        page.wait_for_function("selected.join() === defaultSeries.join()")
        page.locator("#series-done").click()
    if not problem and case.get("checkEventMarker"):
        def marker_command(text):
            reveal_command_box(page)
            field=page.locator("#chart-command")
            field.fill(text)
            field.press("Enter")
            page.wait_for_function("document.querySelector('#chart-command').value==='' && !document.querySelector('#chart-command').readOnly",timeout=7000)
        def click_event(label):
            point=page.evaluate("""label=>{
                const hit=chart.eventHits[0], b=hit.box;
                return label ? {x:(b.left+b.right)/2,y:(b.top+b.bottom)/2} :
                    {x:hit.x,y:(chart.chartArea.top+chart.chartArea.bottom)/2};
            }""",label)
            page.locator("#chart").click(position=point,timeout=5000)
            if page.viewport_size["width"]<=640:
                page.evaluate("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))")
                if page.locator(".event-editor[open]").count():
                    return "Phone tap on event opened an editor"
                page.locator('#chart-event-legend [aria-label^="Edit event "]').first.click()
            page.locator(".event-editor[open]").wait_for(timeout=4000)
        if not page.evaluate("""chartEvents[0].style==='solid' && chartEvents[0].color===ChartCommands.commandColor('red')"""):
            return "miss","Event line command failed",None
        if issue:=click_event(False):
            return "miss",issue,None
        editor=page.locator(".event-editor")
        editor.locator("input[name=label]").fill("Shutdown")
        editor.locator("input[name=date]").fill("2020-04")
        editor.locator("select[name=style]").select_option("dotted")
        editor.locator("input[name=width]").fill("3")
        editor.get_by_role("button",name="Apply changes").click()
        if not page.evaluate("""chartEvents[0].label==='Shutdown' && chartEvents[0].style==='dotted' &&
                chartEvents[0].period[0]==='2020-04' && chartEvents[0].width===3"""):
            return "miss","Event editor did not apply changes",None
        if issue:=click_event(True):
            return "miss",issue,None
        editor.locator("input[name=label]").fill("Discard me")
        page.keyboard.press("Escape")
        marker_command("Make the event label blue")
        marker_command("Set the event label size to 18")
        if not page.evaluate("""chartEvents[0].label==='Shutdown' && chartEvents[0].fontSize===18 &&
                chartEvents[0].labelColor===ChartCommands.commandColor('blue')"""):
            return "miss","Event label commands or cancel failed",page.evaluate("chartEvents")
        marker_command("Undo")
        if page.evaluate("chartEvents[0].fontSize===18"):
            return "miss","Could not undo event style",None
        if case.get("checkEventWording"):
            marker_command("Change the event label to 18 px")
            if not page.evaluate("chartEvents[0].fontSize===18 && chartEvents[0].label==='Shutdown'"):
                return "miss","A size command replaced the label",None
            marker_command("Rename the event label to Bottom")
            if not page.evaluate("chartEvents[0].label==='Bottom' && chartEvents[0].position!=='bottom'"):
                return "miss","Explicit rename was treated as placement",None
            marker_command("Set the event line width to 1.25 px")
            click_event(False)
            if not editor.locator("form").evaluate("f=>f.checkValidity()"):
                return "miss","Typed line width prevents subsequent edits",None
            editor.locator("input[name=label]").fill("Shutdown")
            editor.get_by_role("button",name="Apply changes").click()
        marker_command("Move the event label to the bottom")
        marker_command("Move the event line to May 2020")
        if not page.evaluate("""chartEvents[0].period[0]==='2020-05' &&
                chart.eventHits[0].box.top>chart.chartArea.top+chart.chartArea.height/2"""):
            return "miss","Event date or label position did not update",None
        marker_command("Add an event in January 2022 labeled Peak")
        marker_command('Rename the "Shutdown" event to Early pandemic')
        if not page.evaluate("""chartEvents.length===2 && chartEvents[0].label==='Early pandemic' &&
                chartEvents[1].label==='Peak'"""):
            return "miss","Named edit changed the wrong event",page.evaluate("chartEvents")
        if not page.evaluate("""async ()=>(await createChartPNG()).size>1000"""):
            return "miss","Empty event chart PNG",None
    if not problem and (target := case.get("deleteEvent")):
        field = page.locator("#chart-command")
        def event_command(text):
            # Wait for the submitted command itself, not an empty field. A rejection
            # leaves the original input in place and should report its actual reply.
            page.evaluate("""() => {
                window.eventResult=null;
                window.reportChartSubmission=(command,status,reason)=>{window.eventResult={command,status,reason};};
            }""")
            reveal_command_box(page)
            field.fill(text)
            field.press("Enter")
            page.wait_for_function("window.eventResult", timeout=30000)
            reply=page.evaluate("window.eventResult")
            if reply["command"]!=text or reply["status"]!="worked" or field.input_value() or field.is_editable() is False:
                raise Error(f"Event command {text!r} did not complete: {reply}")
        interactive = bool(case.get("checkInflationTiming"))
        if interactive:
            event_command("Add an event in May 2025 labeled " + target)
        before = page.evaluate("chartEvents.map(e=>e.label)")
        point = page.evaluate("""target=>{
            const hit=chart.eventHits.find(h=>chartEvents[h.index].label===target);
            if (!hit) return null;
            const b=hit.box;
            return b ? {x:(b.left+b.right)/2,y:(b.top+b.bottom)/2} :
                {x:hit.x,y:(chart.chartArea.top+chart.chartArea.bottom)/2};
        }""", target)
        if not point:
            return "miss", "Event is missing from plot", before
        page.locator("#chart").click(position=point,timeout=5000)
        if page.viewport_size["width"]<=640:
            page.evaluate("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))")
            if page.locator(".event-editor[open]").count():
                return "miss","Phone tap opened an event editor",target
            page.get_by_role("button",name="Edit event "+target,exact=True).click()
        page.get_by_role("button",name="Delete event",exact=True).click(timeout=4000)
        if page.evaluate("chartEvents.map(e=>e.label)") != [name for name in before if name!=target]:
            return "miss", "Deleted wrong event", before
        if interactive and not page.locator("#contribution-index").is_visible():
            return "miss", "Event deletion closed interactive controls", None
        event_command("Undo")
        if page.evaluate("chartEvents.map(e=>e.label)") != before:
            return "miss", "Undo did not restore event", before
        if command := case.get("clearEventCommand"):
            event_command("Add an event in June 2025 labeled Second marker")
            snapshot = page.evaluate("({labels:chartEvents.map(e=>e.label),series:selected.slice()})")
            event_command(command)
            if len(snapshot["labels"])<2 or page.evaluate("chartEvents.length || chart.eventHits.length") or page.evaluate("selected")!=snapshot["series"]:
                return "miss", "Remove event should clear all markers and preserve the series", snapshot
            if interactive and not page.locator("#contribution-index").is_visible():
                return "miss", "Clearing events closed interactive controls", None
            event_command("Undo")
            if page.evaluate("chartEvents.map(e=>e.label)")!=snapshot["labels"]:
                return "miss", "Undo did not restore all events", snapshot
    if not problem and (spec := case.get("checkTaylorAssumptions")):
        size = page.viewport_size
        touch = spec["touch"] and not page.evaluate("matchMedia('(pointer:coarse)').matches")
        session = page.context.new_cdp_session(page) if touch else None
        try:
            if session:
                session.send("Emulation.setTouchEmulationEnabled", {"enabled": True})
            for width, height in spec["viewports"]:
                page.set_viewport_size({"width": width, "height": height})
                page.wait_for_function("matchMedia('(pointer:coarse)').matches", timeout=2500)
                button = page.locator('#taylor [data-do="assumptions"]')
                expect(button).to_be_visible(timeout=2500)
                expect(button).to_contain_text(spec["button"])
                button.click()
                dialog = page.locator(spec["dialog"])
                expect(dialog).to_have_attribute("data-view", spec["view"])
                expect(dialog.locator('[data-key="uStar"]')).to_be_visible()
                dialog.locator('[data-do="finish"]').click()
                expect(dialog).to_be_hidden()
        finally:
            if session:
                session.send("Emulation.setTouchEmulationEnabled", {"enabled": False})
                session.detach()
            page.set_viewport_size(size)

    if not problem and (spec := case.get("checkOkunQuarterRestore")):
        size = page.viewport_size
        try:
            width, height = spec["viewport"]
            page.set_viewport_size({"width": width, "height": height})
            root = page.locator("#okun-calibrator")
            root.get_by_role("button", name=spec["mode"], exact=True).click()
            rows = root.locator("#ok-rows tr")
            n = rows.count()
            q = str(int(rows.last.get_attribute("data-period")) + 1)
            def check_added_quarter():
                expect(rows).to_have_count(n + 1)
                expect(root.locator("#quarterPick")).to_have_value(q)
                expect(root.locator("#ok-rows tr.selected")).to_have_attribute("data-period", q)
                expect(root.locator("#ok-cursor")).to_have_attribute("aria-valuemax", q)
                expect(rows.last.locator(".ok-rate")).to_have_count(2)
                for rate in rows.last.locator(".ok-rate").all():
                    expect(rate).to_have_value(re.compile(r"\d.*%"))
            root.locator("#ok-add").click()
            check_added_quarter()
            root.locator("#back").click()
            expect(rows).to_have_count(n)
            root.locator("#forward").click()
            check_added_quarter()
            page.locator("#genie-ask").click()
            expect(root).to_be_hidden()
            page.locator("#menu-calculators > summary").click()
            check_added_quarter()
        finally:
            page.set_viewport_size(size)

    if not problem and case.get("checkFlowReadouts"):
        if issue:=check_flow_readouts(page,case["checkFlowReadouts"]):
            return "miss",issue,case["request"]
    if not problem and case.get("checkFlowKeyboard"):
        picker=page.locator("#fd-month")
        picker.select_option(case["checkFlowKeyboard"])
        page.locator("#fd-net").focus()
        for key,mode in [("Control+End","net"),("ArrowLeft","history"),("Home","net"),("ArrowRight","all"),("End","history"),("ArrowRight","net")]:
            page.keyboard.press(key)
            if picker.input_value()!=case["checkFlowKeyboard"] or not page.locator("#fd-"+mode).evaluate("""tab=>
                tab===document.activeElement && [...tab.parentElement.children].every(b=>
                    b.tabIndex===(b===tab?0:-1) && b.getAttribute("aria-selected")===String(b===tab)) &&
                $(tab.getAttribute("aria-controls")).getAttribute("aria-labelledby")===tab.id &&
                !$(tab.getAttribute("aria-controls")).hidden"""):
                return "miss",f"{key} should leave {mode} focused and selected with the chosen month",case["request"]
    if not problem and case.get("checkFlowViews"):
        if issue:=check_flow_views(page,case["checkFlowViews"]):
            return "miss",issue,case["request"]
    if not problem and case.get("checkFlowDrivers"):
        if issue:=check_flow_drivers(page,case["checkFlowDrivers"]):
            return "miss",issue,case["request"]
    if not problem and case.get("checkFlowSwitch"):
        if issue:=check_flow_switch(page,case["checkFlowSwitch"]):
            return "miss",issue,case["request"]
    if not problem and case.get("checkCurveChips"):
        if issue:=check_curve_chips(page,case["checkCurveChips"]):
            return "miss",issue,case["request"]
    if not problem and case.get("checkJobFlows"):
        grid=page.locator("#flow-grid")
        transitions={"EE":170,"EU":174,"EN":178,"UE":171,"UU":175,"UN":179,"NE":172,"NU":176,"NN":180}
        def wait_flow():
            page.wait_for_function("!document.getElementById('flow-grid').disabled",timeout=8000)
        def choose_flow(code):
            grid.locator(f"button[data-flow='{code}']").click()
            wait_flow()
        if grid.locator("button").count()!=9:
            return "miss","Expected the complete 3 by 3 CPS matrix",None
        if page.locator("#flow-compare").count():
            return "miss","Flow selection should work without a comparison mode",None
        active="UE"
        for measure in ("rate","count"):
            choose_measure(page,"flow-measure",measure)
            wait_flow()
            for code,key in transitions.items():
                choose_flow(code)
                choose_flow(active)
                active=code
                expected=f"lns{key}00000"+("_rate" if measure=="rate" else "")
                if not page.evaluate("""id=>{
                    const series=data.series.find(s=>s.id===id), line=chart.data.datasets[0];
                    return selected.length===1 && selected[0]===id && line.seriesId===id &&
                        line.data.at(-1)===series.rates.reported.findLast(Number.isFinite);
                }""",expected):
                    return "miss","CPS transition mismatch",[code,measure,page.evaluate("selected")]
        choose_flow("UE")
        choose_flow(active)
        choose_flow("UE")
        if page.evaluate("selected")!=["lns17100000"] or not page.locator("#flow-status").inner_text():
            return "miss","Keep one active flow and explain how to switch",None
        choose_flow("EU")
        choose_measure(page,"flow-measure","rate")
        wait_flow()
        if page.evaluate("selected")!=["lns17100000_rate","lns17400000_rate"]:
            return "miss","Changing units lost a comparison",page.evaluate("selected")
        for code in ("NE","UN","NU","EN"):
            choose_flow(code)
        if page.evaluate("selected.length")!=5 or not page.locator("#flow-status").inner_text():
            return "miss","Expected comparison limit with feedback",page.evaluate("selected")
        choose_flow("UE")
        if page.evaluate("selected.length")!=4 or page.locator("#flow-grid [data-flow=UE]").get_attribute("aria-pressed")!="false":
            return "miss","Deselecting a flow left an active selection",page.evaluate("selected")
        open_series_controls(page)
        page.locator("#legend .remove-series").first.click()
        page.wait_for_function("selected.length===3")
        if case.get("checkFlowCount") and page.locator("#flow-count").inner_text()!="3 selected · up to 5":
            return "miss","Flow count did not follow the legend",None
        if grid.locator('[aria-pressed=true]').count()!=3:
            return "miss","Removing a legend entry left a stale flow button",None
        if page.evaluate("document.documentElement.scrollWidth>window.innerWidth"):
            return "miss","Flow matrix overflows the viewport",None
    for key,check in (("checkCurveRetry",check_curve_retry),("checkResumeCanvas",check_chart_resume),
                      ("checkMobileShare",check_mobile_chart_share),("checkYieldDates",check_yield_dates)):
        if not problem and case.get(key):
            if issue:=check(page):
                return "miss",issue,case["request"]
    if not problem and case.get("checkTreasuryContinuity"):
        if issue := check_treasury_continuity(page, case["checkTreasuryContinuity"], prior_series):
            return "miss", issue, case["request"]
    if not problem and case.get("checkYieldLegend"):
        if issue := check_yield_legend(page, case["checkYieldLegend"]):
            return "miss", issue, case["request"]
    if not problem and case.get("checkMarketExport"):
        if issue := check_market_export(page, case["checkMarketExport"]):
            return "miss", issue, case["request"]
    if not problem and case.get("checkMarketCurve"):
        if issue := check_market_curve_controls(page, case["checkMarketCurve"]):
            return "miss", issue, case["request"]
    if not problem and case.get("checkPathIntervals"):
        mismatch=page.evaluate("""mobileTitle => {
            const plot=treasuryCurveChart, {x,y}=plot.scales;
            const title=plot.options.plugins.tooltip.callbacks.title;
            for (const [datasetIndex,dataset] of plot.data.datasets.entries()) {
                for (const [index,raw] of dataset.data.entries()) {
                    const text=title([{dataset,datasetIndex,dataIndex:index,raw}]);
                    const start=Math.min(raw.x,9);
                    const period=start<1 ? ["Months 1–3","Months 4–6","Months 7–12"][index] :
                        "Year "+(start+1)+" · Months "+(12*start+1)+"–"+(12*start+12);
                    const expected=dataset.pathMarker ? (raw.year||dataset.label) :
                        [innerWidth<=640 ? mobileTitle : "Expected average short-term rate",period];
                    if (JSON.stringify(text)!==JSON.stringify(expected)) return [index,text,expected];
                    if (dataset.pathMarker || index===dataset.data.length-1) continue;
                    // Near the end of a step, the next vertex is closer in x only.
                    const event={native:{},type:"mousemove",x:x.getPixelForValue(start+.85*(dataset.data[index+1].x-start)),y:y.getPixelForValue(raw.y)};
                    const hit=plot.getElementsAtEventForMode(event,plot.options.interaction.mode,plot.options.interaction,false)[0];
                    if (hit?.index!==index) return [index,hit?.index];
                }
            }
        }""",case.get("mobilePathTitle","Implied avg. short rate"))
        if mismatch:
            return "miss","Expected each Treasury step to show its actual averaging interval",mismatch
    if not problem and case.get("checkDateColors"):
        if not page.locator("#path-date").evaluate("""el=>{
            const line=document.querySelector('#path-styles [data-path-index="1"]');
            return line && el.style.borderLeftColor && el.style.borderLeftColor===getComputedStyle(line,'::before').borderTopColor;
        }"""):
            return "miss","Comparison date color does not match the corresponding path",None
    if not problem and case.get("checkRateCaption"):
        if not page.evaluate("""({decimals,prefix})=>{
            const instance=treasuryCurveChart, ctx=instance.ctx, fill=ctx.fillText;
            const captions=[];
            ctx.fillText=function(text,...args){
                if (String(text).startsWith(prefix)) captions.push(text);
                return fill.call(this,text,...args);
            };
            try { instance.draw(); } finally { ctx.fillText=fill; }
            const marker=instance.data.datasets.find(d=>d.pathKey===2);
            return captions.includes(marker.label+" · "+marker.data[0].y.toFixed(decimals)+"%");
        }""", case["checkRateCaption"]):
            return "miss","Missing current rate caption on comparison paths",None
    if not problem and case.get("checkPathRemoval"):
        buttons=page.locator("#path-styles button")
        original=buttons.evaluate_all("buttons=>buttons.map(b=>b.title)")
        for direct in (True, False):
            if not direct:
                reply=page.evaluate(SNAPSHOT, "hide line labels")
                if reply["error"]:
                    return "miss","Unable to switch to the path legend",reply["error"]
            buttons.first.click()
            page.locator("dialog[open] .style-remove:not(.style-stack)").click()
            state=page.evaluate("""() => {
                const plot=treasuryCurveChart;
                return {buttons:[...$("path-styles").children].map(b=>b.title),
                        legend:plot.legend.legendItems.map(item=>item.text),
                        visible:plot.data.datasets.filter((_,i)=>plot.isDatasetVisible(i)).map(d=>d.label),
                        label:plot.canvas.getAttribute("aria-label")};
            }""")
            if (state["buttons"]!=original[1:] or state["visible"]!=original[1:] or
                    not state["label"].endswith(" · "+", ".join(original[1:])) or state["legend"]!=original[1:]):
                return "miss","Removed rate must disappear from every path legend",state
            if not direct:
                if page.evaluate("desktopChartStyling()"):
                    page.evaluate("""() => {
                        const legend=treasuryCurveChart.legend;
                        legend.options.onClick({},legend.legendItems[0],legend);
                    }""")
                else:
                    # Touch devices open the style editor through the series buttons.
                    buttons.first.click()
                if page.locator("#chart-style-heading").inner_text()!=original[1]:
                    return "miss","Legend targeted the wrong remaining series",None
                page.keyboard.press("Escape")
            page.evaluate(SNAPSHOT,"undo")
            if buttons.evaluate_all("buttons=>buttons.map(b=>b.title)")!=original:
                return "miss","Undo did not restore removed path label",buttons.all_text_contents()
    if not problem and case.get("checkDateTicks"):
        limits = page.evaluate("""() => [
            chart.scales.x.options.ticks.maxTicksLimit,
            ...[375, 380, 390, 639, 640, 1280].map(width => responsiveTickLimit(width))
        ]""")
        if limits != [4 if page.viewport_size["width"] == 390 else 7, 3, 4, 4, 4, 7, 7]:
            return "miss", "wrong date tick limits", limits
    if not problem and case.get("checkObservation"):
        matches = page.evaluate("""kind => {
            const line=chart.data.datasets[0], dates=visibleDates();
            const source=data.series.find(s=>s.id===line.seriesId);
            if (!source || line.data.length!==dates.length) return false;
            if (kind==="points" && line.unit!=="pp") return false;
            if (kind==="priceIndex") {
                const levels=source.normalizationLevels || source.levels;
                if (line.economicRate!=="level" || !/^Index/i.test(line.unit) || !levels) return false;
                return line.data.some(Number.isFinite) && dates.every(({i},j)=>
                    Number.isFinite(levels[i]) ? Number.isFinite(line.data[j]) && Math.abs(line.data[j]-levels[i])<1e-5 :
                        !Number.isFinite(line.data[j]));
            }
            if (kind==="base") {
                const i=dates.findIndex(({d})=>d===chartAnalysis[0].base);
                return Math.abs(line.data[i]-100)<1e-6;
            }
            const rate=id=>data.series.find(s=>s.id===id).rates.year;
            const core=kind==="gap" && rate("core"), headline=kind==="gap" && rate("headline");
            let checked=0;
            for (const [j,{i}] of dates.entries()) {
                if (!Number.isFinite(line.data[j])) continue;
                const expected=kind==="points" ? source.rates.reported[i]-source.rates.reported[i-(chartAnalysis[0].window || 1)] :
                    kind==="gap" ? headline[i]-core[i] : kind==="index" ? source.normalizationLevels[i] :
                    source.rates[kind][i];
                if (!Number.isFinite(expected) || Math.abs(line.data[j]-expected)>1e-5) return false;
                checked++;
            }
            return checked>0;
        }""", case["checkObservation"])
        if not matches:
            return "miss", "wrong plotted values or units", result
    if not problem and case.get("checkViewResume"):
        if resume_problem := check_view_resume(page, case):
            return "miss", resume_problem, None
    if not problem and case.get("checkRollingWindow"):
        if not page.evaluate("""years=>{
            const {start,end,followLatest}=chartRangeSnapshot();
            const month = date => Number(date.slice(0,4))*12 + Number(date.slice(5,7));
            return followLatest && month(end)-month(start)+1===years*12;
        }""", case["checkRollingWindow"]):
            return "miss", "Date edit did not restore the requested rolling window", case["request"]
    if not problem and case.get("checkTargetUnit") and page.locator("#qi-unit").input_value() != case["checkTargetUnit"]:
        return "miss", "Quarterly calculator misread the target units", case["request"]
    if not problem and (spec := case.get("checkTreasuryOverlay")):
        if issue := check_taylor_treasury(page, spec):
            return "miss", issue, case["request"]
    if not problem and (formats := case.get("taylorDownloads")):
        buttons = page.locator("#taylor .tr-export button")
        if buttons.all_text_contents() != formats:
            return "miss", "Unexpected Taylor download options", buttons.all_text_contents()
        for fmt in formats:
            with page.expect_download() as saved:
                page.locator("#taylor .tr-export").get_by_role("button", name="Download " + fmt, exact=True).click()
            download = saved.value
            if not download.suggested_filename.endswith("." + fmt.lower()) or not download.path().stat().st_size:
                return "miss", "Incorrect or empty Taylor download", fmt
    if not problem and (spec := case.get("checkTaylorStarLabels")):
        if issue := check_taylor_star_labels(page, spec):
            return "miss", issue, case["request"]
    if not problem and (optional := case.get("checkTaylorOptionalRule")):
        defaults = case["result"]["calculator"]
        page.locator('#taylor [data-do="choose"]').click()
        choice = page.locator(f'#tr-pop input[data-toggle="{optional}"]')
        expect(choice).not_to_be_checked()
        choice.click()
        expect(choice).to_be_checked()
        page.locator('#tr-pop [data-do="done"]').click()
        added = {**defaults, "ruleIds": [*defaults["ruleIds"], optional], "ruleLines": defaults["ruleLines"] + 1}
        if page.evaluate(SNAPSHOT, None)["calculator"] != added:
            return "miss", "Optional Taylor rule or its eight-quarter path is incorrect", optional
        page.locator('#taylor [data-do="reset"]').click()
        if page.evaluate(SNAPSHOT, None)["calculator"] != defaults:
            return "miss", "Reset did not restore the default Taylor rules", optional
    if not problem and (spec := case.get("checkTaylorRuleChips")):
        if issue := check_taylor_rule_chips(page, spec, case["result"]["calculator"]["ruleIds"]):
            return "miss", issue, case["request"]
    if not problem and (spec := case.get("checkTaylorEdit")):
        if issue := check_taylor_edit(page, spec):
            return "miss", issue, case["request"]
    if not problem and (spec := case.get("checkTaylorScenario")):
        if issue := check_taylor_scenario(page, spec):
            return "miss", issue, case["request"]
    if not problem and (transition := case.get("calculatorTransition")):
        if issue := check_calculator_transition(page, transition):
            return "miss", issue, transition
    if not problem and case.get("checkCalculatorEdits"):
        if issue := check_calculator_edits(page, case["checkCalculatorEdits"], case.get("okunImport"), case.get("okunGrowthRoundTrip")):
            return "miss", issue, case["request"]
    if not problem and case.get("checkQuarterlyInflationCopy"):
        calculator=page.locator("#quarterly-inflation")
        result_text=calculator.locator("#qi-results").inner_text()
        if not calculator.locator("#qi-levels").is_visible() or "%" not in result_text:
            return "miss", "Quarterly inflation calculator should still show its chart and estimates", result_text
        monthly_input=calculator.locator("#qi-rows input").last
        monthly_input.fill("0.35" if monthly_input.input_value()!="0.35" else "0.45")
        if (calculator.locator("#qi-bridge").count()!=0 or "With a flat" in calculator.inner_text()
                or calculator.locator("#qi-results").inner_text()==result_text):
            return "miss", "Quarterly inflation should recalculate without the flat-month comparison", None
    if not problem and case.get("checkQuarterlyInflationReferenceButtons"):
        calculator=page.locator("#quarterly-inflation")
        toggle=calculator.locator("#qi-show-references")
        if page.locator("#genie-ask").is_visible():
            expect(toggle).to_have_text(case["phoneReferences"])
            expect(calculator.locator("#qi-references")).to_be_hidden()
            toggle.click()
            expect(toggle).to_have_attribute("aria-expanded","true")
        else:
            expect(toggle).to_be_hidden()
        expect(calculator.locator("#qi-references")).to_be_visible()
        references=json.loads(page.locator("#inflation-references").text_content())
        inputs=calculator.locator("#qi-rows input")
        assumptions=inputs.evaluate_all("(fields) => fields.map(field => field.value)")
        def reference_rate(value):
            digits=case["monthlyDecimals"]
            return f'{round(value,digits) or 0:.{digits}f}'
        for measure in ("headline", "core", "cpi", "core_cpi", "headline"):
            calculator.locator("#qi-measure").select_option(measure)
            dates={}
            monthly_entries=[]
            for key, prefix, unit in (("nowcast", "", "m/m"), ("forecast", "Through ", "annualized")):
                row=calculator.locator(f"#qi-{key}")
                estimate=references[measure][key]
                if estimate["period"] is None or estimate["value"] is None:
                    if row.is_visible():
                        return "miss", "Unavailable inflation reference should be hidden", measure
                    continue
                dates[key]=datetime.strptime(estimate["period"], "%Y-%m")
                month=dates[key].strftime("%b %Y")
                rate=(reference_rate(estimate["value"]) if key=="nowcast"
                      else f'{round(estimate["value"], 1) or 0:.1f}')
                expected=f'{prefix}{month} · {rate}% {unit}'
                if not row.is_visible() or row.locator("dd").inner_text()!=expected:
                    return "miss", "Incorrect inflation reference for the selected measure", (measure, key, expected)
                if key=="nowcast":
                    monthly_entries.append((row.locator("dd > *"), dates[key], f'{round(estimate["value"], 2) or 0:.2f}'))
            first, third=dates.get("nowcast"), dates.get("forecast")
            nowcast, forecast=(references[measure][key]["value"] for key in ("nowcast", "forecast"))
            implied=calculator.locator("#qi-implied")
            if (not first or not third or 12*(third.year-first.year)+third.month-first.month!=2
                    or min(nowcast, forecast)<=-100):
                if implied.is_visible():
                    return "miss", "Implied forecast requires the nowcast for month one", measure
            else:
                second=first+timedelta(days=32)
                monthly=100*(((1+forecast/100)**0.25/(1+nowcast/100))**0.5-1)
                expected=[f'{month:%b %Y} · {reference_rate(monthly)}%' for month in (second, third)]
                entries=implied.locator("dd > *")
                if not implied.is_visible() or entries.all_inner_texts()!=expected:
                    return "miss", "Implied monthly rates should compound to the three-month forecast", (measure, expected)
                monthly_entries.extend((entries.nth(i), month, f"{round(monthly, 2) or 0:.2f}") for i, month in enumerate((second, third)))
            for entry, month, rate in monthly_entries:
                month_key=month.strftime("%Y-%m")
                field=calculator.locator(f'#qi-rows input[data-month="{month_key}"]')
                editable=field.count()==1 and float(rate)>-100
                is_button=entry.evaluate("(node) => node.tagName === 'BUTTON'")
                if is_button!=editable:
                    return "miss", "Only references for editable months should be clickable", (measure, month_key)
                if not editable:
                    continue
                original=field.input_value()
                expected_fields=inputs.evaluate_all(
                    "(fields, [month, rate]) => fields.map(field => field.dataset.month===month ? rate : field.value)",
                    [month_key, rate],
                )
                field.fill(str(float(rate)+1))
                before=calculator.locator("#qi-results").inner_text()
                entry.click()
                if case.get("checkAppliedRate") and f"{rate}% to {month:%b %Y}" not in calculator.locator("#qi-applied").inner_text():
                    return "miss","Missing applied rate confirmation", (measure, month_key)
                if (inputs.evaluate_all("(fields) => fields.map(field => field.value)")!=expected_fields
                        or calculator.locator("#qi-results").inner_text()==before):
                    return "miss", "Applying an inflation reference should fill only its month and recalculate", (measure, month_key)
                field.fill(original)
        if inputs.evaluate_all("(fields) => fields.map(field => field.value)")!=assumptions:
            return "miss", "Switching inflation references should preserve monthly assumptions", None
        calculator.locator("#qi-method").select_option("target")
        if calculator.locator("#qi-references button").count():
            return "miss", "Rates solved from the quarterly target should stay read-only", None
    if not problem and case.get("group")=="Okun calibrator" and (case.get("result",{}).get("calculator") or {}).get("type")=="okun":
        panel=page.locator("#okun-calibrator")
        if case.get("checkCompactOkun"):
            if panel.locator("#raw").is_visible() or not panel.locator("#ok-import > summary").is_visible():
                return "miss", "Expected a collapsed forecast importer", None
            panel.locator("#ok-import > summary").click()
            if not panel.locator("#raw").is_visible():
                return "miss", "Forecast importer did not open", None
            panel.locator("#ok-import > summary").click()
            if panel.locator("#annual").is_visible() and panel.bounding_box()["height"]>800:
                return "miss", "Annual calculator is too tall on mobile", None
        if panel.locator("#annual").is_visible():
            panel.locator("#quarterly").click()
        if case.get("checkCompactOkun") and not panel.evaluate("""p=>{
            const rect=s=>p.querySelector(s).getBoundingClientRect();
            const mark=p.querySelector('#ok-rows tr.selected .ok-adjustment-label:not([hidden])') ||
                p.querySelector('#ok-rows .ok-adjustment-label:not([hidden])');
            if(!mark || !getComputedStyle(mark,'::after').content.match(/[▲▼]/)) return false;
            return document.documentElement.scrollWidth<=innerWidth && (innerWidth<1190 ||
                (rect('.ok-setup').bottom<=rect('.ok-path').top && rect('#ok-charts').left>=rect('.ok-path').right &&
                 rect('.ok-setup').height<120 && rect('.ok-workspace').height<850));
        }"""):
            return "miss", "Unexpected compact Okun layout or adjustment markers", None
        if case.get("checkOkunPager"):
            if not page.evaluate("!!document.getElementById('okun-layout')?.sheet"):
                return "miss", "Okun opened before its stylesheet loaded", None
            if panel.locator("#allq").is_visible()!=page.evaluate("matchMedia('(max-width: 920px)').matches"):
                return "miss", "Quarter pager does not match viewport", None
        if panel.locator("#allq").is_visible():
            panel.locator("#allq").click()
        panel.locator("#advanced summary").click()
    if not problem and case.get("checkClosingGaps"):
        if (panel.locator("#ok-close-period").inner_text()!=panel.locator("#ok-horizon option:checked").text_content()
                or panel.locator("#ok-gaps dt").all_inner_texts()!=["Output gap","Unemployment gap"]
                or not panel.locator("#ok-output-value").inner_text().endswith("%")
                or not panel.locator("#ok-unemployment-value").inner_text().endswith(" pp")):
            return "miss","Check closing quarter, gap labels and units",None
    if not problem and case.get("checkImpliedLabels"):
        for selector,label in (("#ok-gdp-trend","GDP growth implied by unemployment"),
                               ("#ok-trend","Unemployment implied by GDP growth")):
            section=panel.locator(selector)
            if section.locator("summary").inner_text()!=label or section.locator("thead th").all_text_contents()!=[
                    "Quarter","Your forecast","Okun-implied","Difference"]:
                return "miss","Incorrect Okun comparison labels",label
    if not problem and case.get("checkOkunGrowth"):
        growth=panel.locator("#ok-gdp-trend")
        if growth.locator("table").is_visible():
            return "miss","GDP growth fit should start collapsed",None
        growth.locator("summary").click()
        if not growth.locator("table").is_visible() or growth.locator("tbody tr").count()!=12:
            return "miss","GDP growth fit should cover the forecast",None
        if not panel.evaluate("""box=>[...box.querySelectorAll('#ok-gdp-rows tr')].every((row,i)=>{
            const field=box.querySelectorAll('#ok-rows .ok-gdp')[i];
            const implied=Number.parseFloat(row.cells[2].textContent);
            return Number.isFinite(implied)&&(!field.dataset.adjustment||Math.abs(implied-Number(field.dataset.implied))<.005)
        })"""):
            return "miss","GDP growth table must match the implied adjustment",None
        growth.locator("summary").click()
    if not problem and case.get("checkOkunHelp"):
        help_box = page.locator("#okun-calibrator #ok-help")
        if help_box.count() != 1:
            return "miss", "Okun explanation missing", None
        summary = help_box.locator("summary")
        summary.click()
        explanation = help_box.inner_text()
        closing = page.locator("#ok-horizon option:checked").text_content()
        summary.click()
        if (case["checkOkunHelp"]["exclude"] in explanation or len(explanation.split()) > 65
                or not all(term in explanation for term in
                           ("g*", "u* is unemployment at potential GDP", "unemployment forecast", closing))):
            return "miss", "concise Okun explanation without the numerical example", explanation
    if not problem and case.get("okunDelta"):
        trend = page.locator("#ok-trend")
        if (trend.locator("#ok-fit-summary + p").text_content() != case["okunDelta"] or
                trend.locator("th:last-child").get_attribute("title") != case["okunDelta"]):
            return "miss", "Incorrect Okun adjustment explanation", ""
    if not problem and case.get("checkOkunSep"):
        baseline=page.evaluate("""() => {
            const box=document.querySelector("#okun-calibrator");
            const sep=JSON.parse(document.querySelector("#okun-sep")?.textContent || "null");
            if (!sep || !box || !box.querySelector("#ok-charts").getClientRects().length) return false;
            const fields=[...box.querySelectorAll("#ok-rows input:not(.ok-rate):not([readonly])")];
            return fields.length>0 && fields.every(f=>f.value && isFinite(Number(f.dataset.sep))) &&
                Number(box.querySelector("#ok-long-u").value)===sep.longU &&
                Number(box.querySelector("#ok-long-g").value)===sep.longG &&
                !/halfway/i.test(box.textContent) && box.querySelector("#ok-horizon").value==="12";
        }""")
        if not baseline:
            return "miss", "Okun SEP forecast at launch", baseline
    if not problem and case.get("checkOkunDecimalComma"):
        values = page.evaluate("""() => {
            const cells=()=>Array.from(document.querySelectorAll('#ok-rows input.ok-rate:not([readonly]):not([disabled])'));
            const [input,neighbor]=cells();
            if (!input || !neighbor) return null;
            const paste=text=>{
                const transfer=new DataTransfer();
                transfer.setData("text/plain",text);
                cells()[0].dispatchEvent(new ClipboardEvent("paste",{clipboardData:transfer,bubbles:true,cancelable:true}));
            };
            // The fitted neighbor can legitimately move. First give it a fixed value.
            paste("4\\t2.5");
            const read=()=>cells().slice(0,2).map(field=>parseFloat(field.value));
            const before=read();
            paste("4,25%");
            return [...before,...read()];
        }""")
        if values != [4, 2.5, 4.25, 2.5]:
            return "miss", "Decimal comma changed the neighboring rate", values
    if not problem and case.get("checkOkunGapConversion"):
        box=page.locator("#okun-calibrator")
        gap=box.locator("#ok-gap")
        kind=box.locator("#ok-kind")
        rates=box.locator("#ok-rows input.ok-rate")
        read="fields=>fields.map(f=>f.value)"
        gap.fill("2.00")
        original=rates.evaluate_all(read)
        kind.select_option("unemployment")
        if gap.input_value()!="-0.99" or not original or rates.evaluate_all(read)!=original:
            return "miss", "convert output to unemployment without changing the fit", gap.input_value()
        box.locator("#ok-coefficient").fill("0.4")
        if gap.input_value()!="-0.79":
            return "miss", "refresh implied unemployment gap with coefficient", gap.input_value()
        gap.fill("0.30")
        kind.select_option("output")
        if gap.input_value()!="-0.75":
            return "miss", "convert unemployment gap back to output", gap.input_value()
    if not problem and case.get("checkOkunGapPeriod"):
        box=page.locator("#okun-calibrator")
        start=box.locator("#ok-start")
        period=box.locator("#ok-gap-period")
        initial=start.input_value()
        for index in (None,0):
            if index is not None:
                start.select_option(index=index)
            expected="Base quarter · "+start.locator("option:checked").text_content()
            if not period.is_visible() or period.inner_text()!=expected:
                return "miss", "Okun gap label must show the selected base quarter", expected
        start.select_option(initial)
    if not problem and case.get("checkOkunFit"):
        box=page.locator("#okun-calibrator")
        fit=box.locator("#ok-trend")
        estimates=fit.locator("#ok-results")
        if (not fit.is_visible() or estimates.is_visible() or fit.locator("#ok-fit-summary").is_visible()
                or not box.locator("#ok-check").is_visible()):
            return "miss", "Okun fit should start collapsed with gap status visible", None
        fit.locator("summary").click()
        if (not estimates.is_visible() or not fit.locator("#ok-trend-rows tr").first.is_visible()
                or "RMSE" not in fit.locator("#ok-fit-summary").inner_text()
                or not all(estimates.locator(k).inner_text().endswith("%") for k in ("#ok-ustar","#ok-growth"))):
            return "miss", "Okun fit should show the quarterly comparison and estimates", None
        fit.locator("summary").click()
    if not problem and case.get("checkOkunTargets"):
        box=page.locator("#okun-calibrator")
        inputs=box.locator("#ok-rows tr")
        read="rs=>rs.map(r=>[...r.querySelectorAll('input')].map(f=>f.value))"
        original=inputs.evaluate_all(read)
        sep=json.loads(page.locator("#okun-sep").text_content())
        u=round(sep["longU"]+0.4,2)
        g=round(sep["longG"]+0.4,2)
        box.locator("#ok-long-u").fill(str(u))
        box.locator("#ok-long-g").fill(str(g))
        adjusted=inputs.evaluate_all(read)
        if (len(adjusted)!=12 or adjusted[-1]!=[f"{g:.2f}",f"{u:.2f}",f"{u:.2f}%",f"{g:.2f}%"]
                or not all(any(a[k]!=b[k] for a,b in zip(original[:-1],adjusted[:-1])) for k in (0,1))
                or "Both gaps close" not in box.locator("#ok-check-title").inner_text()):
            return "miss", "Okun adjusted forecast and fitted paths", adjusted
        return_to_series(page, box.locator("#ok-close"))
        reopened=page.evaluate(SNAPSHOT, case["request"])
        if reopened["error"] or inputs.evaluate_all(read)!=adjusted:
            return "miss", "Okun should restore local adjustments", reopened["error"]
        if box.locator("#annual").is_visible():
            box.locator("#quarterly").click()
        box.locator("#ok-load-sep").click()
        if inputs.evaluate_all(read)!=original:
            return "miss", "Reset should restore the original SEP", reopened["error"]
    if not problem and case.get("checkWorkbookCalendar"):
        box = page.locator("#okun-calibrator")
        page.add_script_tag(url="assets/sheetjs-0.20.3.js")
        box.locator("#upload").evaluate("""el => {
            const book=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet([[46388,2],[46478,3]]);
            sheet.A1.z=sheet.A2.z="yyyy-mm-dd";
            XLSX.utils.book_append_sheet(book,sheet,"Forecast");
            const transfer=new DataTransfer();
            transfer.items.add(new File([XLSX.write(book,{type:"array",bookType:"xlsx"})],"forecast.xlsx"));
            el.files=transfer.files;
            el.dispatchEvent(new Event("change",{bubbles:true}));
        }""")
        raw = box.locator("#raw")
        raw.evaluate("el=>new Promise((resolve)=>{let n=0; const timer=setInterval(()=>{if(el.value||++n>100){clearInterval(timer);resolve()}},100)})")
        if raw.input_value() != "2027-01-01\t2\n2027-04-01\t3":
            return "miss", "Excel quarter boundary changed", raw.input_value()
    if not problem and case.get("checkOkunExcel"):
        box=page.locator("#okun-calibrator")
        first=box.locator("#ok-rows input:not([readonly])").first
        imported=first.evaluate(r"""el=>{
            const rows=[...document.querySelectorAll('#ok-rows tr')];
            const lines=rows.map((r,i)=>[r.cells[0].textContent,2.2,i===rows.length-1?2:4.1].join('\t'));
            const data=new DataTransfer();
            data.setData('text/plain','Quarter\tGDP growth\tUnemployment\n'+lines.reverse().join('\n'));
            el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
            const apply=document.querySelector('#okun-calibrator #commit');
            if (!apply || apply.disabled) return 'Valid import could not be reviewed';
            apply.click();
            return [document.querySelector('#ok-rows input').value,document.querySelector('#ok-rows tr:last-child').querySelectorAll('input')[1].value];
        }""")
        if imported!=["2.2","2"]:
            return "miss", "Okun dated paste", imported
        if case.get("checkNoOkunAdvice") and box.locator("#ok-advice").count():
            return "miss", "Unexpected standalone unemployment advice", None
        page.evaluate("""()=>Object.defineProperty(navigator.clipboard,'writeText',{
            configurable:true,value:async text=>{window.okunCopiedTable=text;}
        })""")
        box.locator("#ok-copy").click()
        copied=page.evaluate("""()=>{const text=window.okunCopiedTable;delete navigator.clipboard.writeText;
            delete window.okunCopiedTable;return text;}""")
        if not copied or len(copied.splitlines())!=13 or "\tFitted unemployment (%)" not in copied:
            return "miss", "Okun Excel table export", copied
        if case.get("checkOkunGapColumns"):
            headers=copied.splitlines()[0].split("\t")
            if headers[-2:]!=["y-gap (Okun coefficient × log output gap, pp)","u-gap (u* − u, pp)"]:
                return "miss", "Okun Excel export should include both gap columns", headers
            records=[line.split("\t") for line in copied.splitlines()[1:]]
            if any(len(values)!=8 for values in records):
                return "miss", "Okun Excel export should populate both gap columns", records
            cursor=box.locator("#ok-cursor")
            cursor.press("Home")
            cursor.press("ArrowRight")
            for series,selector,value in zip(("okunGap","negativeGap"),(".ok-y-gap",".ok-u-gap"),records[0][-2:]):
                shown=box.locator("#ok-rows tr").first.locator(selector).inner_text()
                chart=box.locator(f'[data-value="{series}"]').inner_text()
                if (shown+" pp"!=chart or not value or
                        abs(float(value)-float(shown.replace("−","-")))>.00500001):
                    return "miss", "Okun gap columns should match the chart and copied values", [shown,chart,value]
    if not problem and case.get("checkOkunSavedFitReset"):
        box=page.locator("#okun-calibrator")
        fit=box.locator("#ok-fit")
        reset=box.locator("#ok-load-sep")
        fields=box.locator("#ok-rows input")
        read="inputs=>inputs.map(input=>input.value)"
        original=fields.evaluate_all(read)
        fit.click()
        fitted=fields.evaluate_all(read)
        if not original or fitted==original or "Balanced fit" not in fit.inner_text():
            return "miss", "Fit should balance the unedited SEP forecast", None
        def reopen_okun():
            return_to_series(page, box.locator("#ok-close"))
            reopened=page.evaluate(SNAPSHOT, case["request"])
            if box.locator("#annual").is_visible():
                box.locator("#quarterly").click()
            return reopened["error"]
        error=reopen_okun()
        if error or fields.evaluate_all(read)!=fitted or not reset.is_visible() or "Balanced fit" not in fit.inner_text():
            return "miss", "Reset to SEP should be available after reopening a balanced fit", error
        reset.click()
        if fields.evaluate_all(read)!=original or not fit.is_enabled() or reset.is_visible():
            return "miss", "Reset should restore the original SEP and re-enable fitting", None
        error=reopen_okun()
        if error or fields.evaluate_all(read)!=original or not fit.is_enabled() or reset.is_visible():
            return "miss", "The original SEP should remain after reopening", error
    if not problem and case.get("checkOkunAnnualReset"):
        box=page.locator("#okun-calibrator")
        def forecasts():
            return box.evaluate("""root => ["#years", "#ok-rows"].map(id =>
                Array.from(root.querySelectorAll(id + " input"), el => el.value))""")
        original=forecasts()
        gdp=box.locator("#ok-rows .ok-gdp input:not([readonly])").first
        picker=box.locator("#quarterPick")
        if picker.is_visible():
            picker.select_option(gdp.evaluate("el => el.closest('tr').dataset.period"))
        gdp.fill("5.67")
        box.locator("#yearly").click()
        box.locator("#g1").fill("3.7")
        box.locator("#u1").fill("5.8")
        edited=forecasts()
        if any(a==b for a,b in zip(original,edited)):
            return "miss", "Expected distinct annual and quarterly edits before SEP reset", None
        box.locator("#restore").click()
        if (forecasts()!=original or not box.locator("#annual").is_visible()
                or not box.locator("#source").inner_text().endswith(" SEP")
                or "Edited" in box.locator("#annual .source").inner_text()
                or "Pending" in box.locator("#annual .source").inner_text()):
            return "miss", "Annual Reset to SEP must immediately restore both forecasts and the SEP label", None
        box.locator("#back").click()
        if forecasts()!=edited:
            return "miss", "One Undo should recover both sets of edits after Reset to SEP", None
        box.locator("#forward").click()
        if forecasts()!=original:
            return "miss", "Redo should restore both SEP forecasts", None
        box.locator("#quarterly").click()
        if box.locator("#annual").is_visible() or forecasts()!=original:
            return "miss", "Opening Quarterly after reset should not reapply or change either forecast", None
        box.locator("#yearly").click()
        box.locator("#g1").fill("3.7")
        box.locator("#quarterly").click()
        box.locator("#ok-load-sep").click()
        if forecasts()[0]!=original[0] or box.locator("#years .edited").count():
            return "miss", "Quarterly Reset to SEP should also restore the annual forecast", None
    if not problem and case.get("checkOkunPrimaryFit"):
        box = page.locator("#okun-calibrator")
        fit = box.get_by_role("button", name="Fit by adjusting u* and g*")
        if not fit.is_visible() or not fit.evaluate("""button => {
            const rect=button.getBoundingClientRect();
            const background=getComputedStyle(button).backgroundColor;
            return button===button.parentElement.firstElementChild && rect.height>=44 &&
                rect.left>=0 && rect.right<=document.documentElement.clientWidth &&
                !["rgba(0, 0, 0, 0)", "rgb(255, 255, 255)"].includes(background);
        }"""):
            return "miss", "Okun fit should be a visible primary button with a touch-sized target", None
        box.locator("#ok-horizon").select_option("6")
        box.locator("#ok-gap").fill("1.2")
        box.locator("#ok-long-u").fill("4.2")
        box.locator("#ok-long-g").fill("2")
        rows = box.locator("#ok-rows tr")
        for i, (gdp, unemployment) in enumerate([(2.3, 4.9), (2, 4.3), (1.6, 4.9), (3, 4.4), (1.1, 4.3), (2, 4.2)]):
            rows.nth(i).locator(".ok-gdp input").fill(str(gdp))
            field = rows.nth(i).locator(".ok-unemployment input")
            if field.is_editable():
                field.fill(str(unemployment))
        snapshot = """rows => rows.map(row => ({
            forecast: [...row.querySelectorAll("input:not(.ok-rate)")].map(input => input.value),
            stars: [...row.querySelectorAll(".ok-rate")].map(input => input.value),
            gaps: [...row.querySelectorAll(".ok-y-gap,.ok-u-gap")].map(cell => cell.textContent)
        }))"""
        unfitted = rows.evaluate_all(snapshot)
        fit.click()
        fitted = rows.evaluate_all(snapshot)
        if (any(row["gaps"][0]!=row["gaps"][1] for row in fitted)
                or not all(any(after["stars"][k]!=before["stars"][k] for before, after in zip(unfitted, fitted))
                           for k in range(2))
                or [row["forecast"] for row in fitted]!=[row["forecast"] for row in unfitted]
                or box.locator(".ok-lock:visible").count()):
            return "miss", "Okun should balance both short-run paths without editing forecasts or locking new values", fitted
        box.locator("#back").click()
        if rows.evaluate_all(snapshot)!=unfitted or not box.locator("#forward").is_enabled():
            return "miss", "Undo should restore the entire pre-fit Okun path", None
    if not problem and case.get("checkOkunUndo"):
        box=page.locator("#okun-calibrator")
        rates=box.locator("#ok-rows .ok-rate-editor")
        u_star=rates.nth(0).locator("input")
        g_star=rates.nth(1).locator("input")
        u_lock=rates.nth(0).locator("button")
        g_lock=rates.nth(1).locator("button")
        undo=box.locator("#back")
        original=rates.evaluate_all("cells=>cells.map(c=>Number.parseFloat(c.firstElementChild.value))")
        if undo.is_enabled() or u_lock.is_visible() or g_lock.is_visible():
            return "miss", "Okun locks and Undo should appear after editing", None
        u_star.fill("4.75")
        g_star.fill("3.15")
        if not u_lock.is_visible() or not g_lock.is_visible():
            return "miss", "Okun short-run rate locks should be visible", None
        g_lock.click()
        if g_lock.is_visible() or not u_lock.is_visible() or u_star.input_value()!="4.75%":
            return "miss", "Okun should release just the selected lock", None
        undo.click()
        if not g_lock.is_visible() or g_star.input_value()!="3.15%":
            return "miss", "Okun Undo should restore a released lock", None
        undo.click()
        if g_lock.is_visible() or not u_lock.is_visible():
            return "miss", "Okun Undo should revert just the last rate edit", None
        undo.click()
        if undo.is_enabled() or rates.evaluate_all(
                "cells=>cells.map(c=>Number.parseFloat(c.firstElementChild.value))")!=original:
            return "miss", "Okun Undo should restore the original fitted rates", None
    if not problem and case.get("checkOkunStarAdvice"):
        box=page.locator("#okun-calibrator")
        box.locator("#ok-gap").fill("0")
        row=box.locator("#ok-rows tr").first
        gdp=row.locator(".ok-gdp input")
        unemployment=row.locator(".ok-unemployment input")
        u_star=row.locator(".ok-rate").first
        g_star=row.locator(".ok-rate").last
        gdp.fill("2")
        unemployment.fill("4.1")
        g_star.fill("2")
        for entered,wording,other in [("4.6","Too high","Too low"),("3.6","Too low","Too high")]:
            u_star.fill(entered)
            fit_labels=row.locator(".ok-estimate .ok-adjustment-label:visible").all_inner_texts()
            forecast_labels=row.locator(".ok-forecast-cell .ok-adjustment-label:visible").all_inner_texts()
            if fit_labels!=[wording,wording] or forecast_labels!=[other,other]:
                return "miss", "Okun should advise opposite changes to forecasts and fitted rates", [fit_labels,forecast_labels]
            descriptions=[field.get_attribute("aria-description") for field in (u_star,g_star)]
            u_expected="Too high by 0.50 pp. Implied value 4.10%." if entered=="4.6" else "Too low by 0.50 pp. Implied value 4.10%."
            g_expected="Too high by 4.00 pp. Implied value -2.00%." if entered=="4.6" else "Too low by 4.16 pp. Implied value 6.16%."
            if descriptions!=[u_expected,g_expected]:
                return "miss", "Okun fitted-rate advice should quantify the adjustment", descriptions
        tolerance=case["checkOkunStarAdvice"]["gapTolerance"]
        for residual in (0,tolerance,-tolerance,0.975*tolerance,-0.975*tolerance):
            entered=f"{4.1+residual:.4f}"
            u_star.fill(entered)
            if (row.locator(".ok-adjustment-label:visible").count()!=0 or
                    row.locator("input[aria-description]").count()!=0):
                return "miss", "Okun should leave small gap differences unmarked in all four cells", entered
        for sign in (-1,1):
            u_star.fill(f"{4.1+sign*(tolerance+0.002):.4f}")
            if row.locator(".ok-adjustment-label:visible").count()!=4:
                return "miss", "Okun should still label larger gap differences", sign
        if box.locator("#ok-rows tr").last.locator(".ok-estimate .ok-adjustment-label:visible").count()!=0:
            return "miss", "Okun closing-quarter fitted targets should remain unmarked", None
    if not problem and case.get("checkOkunPaths"):
        # A mid-forecast rise in unemployment should bend both paths away
        # from a single interpolation. The final rates still belong to the user.
        rates = page.evaluate("""() => {
            const panel=document.querySelector("#okun-calibrator");
            panel.querySelector("#ok-clear").click();
            const rows=[...panel.querySelectorAll("#ok-rows tr")];
            const fields=rows.map(row=>row.querySelectorAll("input"));
            for (const [i,[g,u]] of fields.entries()) {
                if (!g.readOnly) g.value="2";
                if (!u.readOnly) u.value=i>=3 && i<=6?"4.8":"4.2";
            }
            panel.querySelector("#ok-long-u").value="4.2";
            panel.querySelector("#ok-long-g").value="2";
            const gap=panel.querySelector("#ok-gap");
            gap.value="0";
            gap.dispatchEvent(new Event("input",{bubbles:true}));
            const read=()=>rows.map(row=>[...row.querySelectorAll(".ok-estimate")].map(cell=>
                cell.getClientRects().length ? parseFloat(cell.querySelector("input")?.value || cell.textContent) : null));
            const original=read();
            const g=rows[0].cells[4].querySelector("input:enabled");
            if (!g) return [];
            g.value="2.5";
            g.dispatchEvent(new Event("input",{bubbles:true}));
            const changed=read();
            if (changed[0][1]!==2.5 || changed[0][0]===original[0][0] || changed.at(-1)[0]!==4.2 ||
                changed.at(-1)[1]!==2 || !panel.querySelector("#ok-check-title").textContent.includes("Both gaps close"))
                return [];
            panel.querySelector("#ok-restore").click();
            return JSON.stringify(read())===JSON.stringify(original)?original:[];
        }""")
        if (len(rates)!=12 or rates[-1]!=[4.2,2] or any(len(r)!=2 or None in r for r in rates)
                or any(not (any(a>b for a,b in zip(col,col[1:])) and any(a<b for a,b in zip(col,col[1:])))
                       for col in zip(*rates))):
            return "miss", "quarterly Okun paths", rates
    if not problem and case.get("checkOkunCharts"):
        inspected = page.evaluate("""() => {
            const box=document.querySelector("#okun-calibrator");
            const close=box.querySelector("#ok-horizon");
            const charts=box.querySelector("#ok-charts");
            if (!charts || close.tagName!=="SELECT") return false;
            close.value="6";
            close.dispatchEvent(new Event("change",{bubbles:true}));
            const curves=[...charts.querySelectorAll("[data-series]")];
            return charts.getClientRects().length>0 && curves.length===6 &&
                curves.every(c=>c.getAttribute("d")?.includes("L")) &&
                charts.querySelector("#ok-cursor").textContent===close.selectedOptions[0].text &&
                charts.querySelector('[data-value="okunGap"]').textContent==="0.00 pp" &&
                charts.querySelector('[data-value="negativeGap"]').textContent==="−0.60 pp";
        }""")
        if not inspected:
            return "miss", "Okun levels, signed gaps or closing quarter", inspected
    if not problem and case.get("checkOkunGapAlignment"):
        box=page.locator("#okun-calibrator")
        rate=box.locator("#ok-rows tr").nth(5).locator(".ok-unemployment input")
        cell=rate.locator("xpath=ancestor::td[1]")
        label=cell.locator(".ok-adjustment-label")
        for value,direction,text in [("3.8","raise","Too low"),("4.6","lower","Too high"),("4.2",None,"")]:
            rate.fill(value)
            if (cell.get_attribute("data-adjustment")!=direction or
                    (direction and (not label.is_visible() or label.inner_text()!=text)) or
                    (direction is None and label.is_visible())):
                return "miss", "Okun forecast cell should show the direction of adjustment", value
        box.locator("#ok-gap").fill("2")
        box.locator("#ok-cursor").press("Home")
        charts=box.locator("#ok-gap-plot")
        implied=charts.locator('[data-value="okunGap"]')
        if implied.inner_text()!="+0.99 pp":
            return "miss", "Okun gap chart should use the default coefficient", implied.inner_text()
        if box.locator("#ok-y-gap-factor").inner_text()!="0.5 ×":
            return "miss", "Okun y-gap column should show the default coefficient", None
        box.locator("#ok-coefficient").fill("0.75")
        if (implied.inner_text()!="+1.49 pp" or
                charts.locator('[data-legend="okunGap"]').inner_text()!="0.75 × log output gap"):
            return "miss", "Okun gap chart should use the selected coefficient in percentage points", None
        if box.locator("#ok-y-gap-factor").inner_text()!="0.75 ×":
            return "miss", "Okun y-gap column should show the selected coefficient", None
    if not problem and case.get("checkOkunGdpAdjustment"):
        box=page.locator("#okun-calibrator")
        closing_row=box.locator("#ok-rows tr").nth(5)
        growth=closing_row.locator(".ok-gdp input")
        rate=closing_row.locator(".ok-unemployment input")
        label=closing_row.locator(".ok-gdp .ok-adjustment-label")
        detail=closing_row.locator(".ok-gdp .ok-adjustment-detail")
        wording=case["checkOkunGdpAdjustment"]
        box.locator("#ok-coefficient").fill("0.5")
        rate.fill("3.8")
        if (label.inner_text()!=wording["low"] or not label.is_visible() or
                growth.get_attribute("aria-description")!="Too low by 3.32 pp. Implied value 5.32%."):
            return "miss", "Okun should show the implied annualized GDP growth increase", growth.get_attribute("aria-description")
        box.locator("#ok-unit").select_option("quarterly")
        if growth.get_attribute("aria-description")!="Too low by 0.81 pp. Implied value 1.30%.":
            return "miss", "Okun GDP advice should use the selected GDP growth units", growth.get_attribute("aria-description")
        rate.fill("4.6")
        if label.inner_text()!=wording["high"] or not label.is_visible():
            return "miss", "Okun should flag GDP growth that exceeds the implied path", None
        growth.focus()
        if not detail.is_visible() or not detail.inner_text().startswith(wording["high"]+" by "):
            return "miss", "Okun should show adjustment details when focusing GDP growth", None
        rate.fill("")
        if label.is_visible():
            return "miss", "Okun GDP advice requires unemployment for the same quarter", None
    if not problem and case.get("checkLatestBasket"):
        latest_is_visible = page.evaluate("""() => {
            const entry = chartAnalysis.at(-1);
            const items = entry.ids.map(id=>data.series.find(item=>item.id===id));
            const result = deriveChartValues(entry,items,"series");
            const last = result.values.findLastIndex(Number.isFinite);
            const displayed = chart.data.labels.indexOf(result.input.dates[last]);
            return displayed>=0 && chart.data.datasets.some(line=>Number.isFinite(line.data[displayed]));
        }""")
        if not latest_is_visible:
            return "miss", "latest basket observation", "The chart clipped the newest published month."
    if not problem and plot_size is not None:
        current_size = page.evaluate("() => [chart.chartArea.width, chart.chartArea.height]")
        if any(abs(before - after) > 1 for before, after in zip(plot_size, current_size)):
            problem = f"plot resized from {plot_size} to {current_size}"
    if not problem and case.get("checkChartHistory"):
        history_menu = open_chart_history(page)
        undo = page.get_by_role("button", name="Undo chart edit", exact=True)
        redo = page.get_by_role("button", name="Redo chart edit", exact=True)
        if not undo.is_visible() or not undo.is_enabled() or not redo.is_visible() or redo.is_enabled():
            return "miss", "Incorrect history controls after redo", None
        if history_menu:
            history_menu.locator("summary").click()
        def history_state():
            return page.evaluate("""() => [selected.join(),chart.data.datasets[0]?.borderDash?.length>0,
                $("start").value,$("end").value,$("recessions").checked]""")
        page.locator("#legend .series-options").first.click()
        page.locator('#series-editor [data-sample="dashed"]').click()
        page.locator("#series-editor .series-done").click()
        styled = history_state()
        page.locator("#legend .remove-series").last.click()
        removed = history_state()
        if not styled[1] or removed[0] != "cpi" or not page.locator("#chart-history-feedback button").is_visible():
            return "miss", "Missing removal feedback or incorrect series", removed
        page.locator("#chart-history-feedback button").click()
        if history_state() != styled:
            return "miss", "Undo removal also changed the preceding style", history_state()
        click_chart_history(page, "Redo")
        if history_state() != removed:
            return "miss", "Redo removal", history_state()
        click_chart_history(page)
        page.locator('[data-years="1"]').click()
        short = history_state()
        if short[2] == styled[2] or page.locator("#chart-redo").is_enabled():
            return "miss", "Range edit did not invalidate redo", short
        if page.viewport_size["width"]<=640:
            # The mobile layout replaces the track with the From month picker.
            page.locator("#slider-start-button").click()
            page.locator('#range-months [aria-pressed="true"]').press("ArrowRight")
            page.keyboard.press("Enter")
        else:
            page.locator("#slider-start").press("ArrowRight")
        moved = history_state()
        if case.get("checkFromMonthStep"):
            year,month=map(int,short[2].split("-"))
            next_month=f"{year+month//12}-{month%12+1:02d}"
            if moved!=[*short[:2],next_month,*short[3:]]:
                return "miss", "From should advance one month without changing To", moved
        click_chart_history(page)
        if moved == short or history_state() != short:
            return "miss", "Undo start date edit", history_state()
        click_chart_history(page)
        if history_state() != styled:
            return "miss", "Undo date preset", history_state()
        click_chart_action(page, "#recessions")
        if history_state()[4] == styled[4]:
            return "miss", "Recession shading did not toggle", history_state()
        click_chart_history(page)
        if history_state() != styled:
            return "miss", "Undo shading", history_state()
        page.locator("#chart-command").fill("redo")
        page.locator("#chart-command").press("Enter")
        page.wait_for_function('() => !$("chart-command").value && !$("chart-command").readOnly', timeout=10000)
        if history_state()[4] == styled[4]:
            return "miss", "Typed redo shading", history_state()
    if not problem and case.get("checkLabelNames"):
        names = page.evaluate("seriesLabelInteractions.get(chart).boxes.map(b=>b.text)")
        if sorted(names) != sorted(case["checkLabelNames"]):
            return "miss", "Expected compact series labels", names
    if not problem and case.get("checkReadOnlyLabel"):
        page.locator("#chart").scroll_into_view_if_needed()
        x,y = page.evaluate("""() => {
            const b=seriesLabelInteractions.get(chart).boxes.at(-1), rect=chart.canvas.getBoundingClientRect();
            return [rect.left+(b.x+b.right)/2,rect.top+(b.y+b.bottom)/2];
        }""")
        page.mouse.click(x,y)
        page.evaluate("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))")
        if page.locator("dialog[open], #chart-style-hint:visible").count():
            return "miss", "An Apple device offered an editor on the chart label", case["request"]
    if not problem and case.get("checkDirectLabelEdit"):
        touch = page.viewport_size["width"] <= 640
        def gesture(x, y, end=None):
            if touch:
                session = page.context.new_cdp_session(page)
                try:
                    session.send("Input.dispatchTouchEvent", {"type":"touchStart", "touchPoints":[{"x":x,"y":y}]})
                    if end:
                        session.send("Input.dispatchTouchEvent", {"type":"touchMove", "touchPoints":[{"x":end[0],"y":end[1]}]})
                    session.send("Input.dispatchTouchEvent", {"type":"touchEnd", "touchPoints":[]})
                finally:
                    session.detach()
            else:
                page.mouse.move(x, y)
                page.mouse.down()
                if end:
                    page.mouse.move(*end, steps=5)
                page.mouse.up()

        page.locator("#chart").scroll_into_view_if_needed()
        label = page.evaluate("""() => {
            const {x, y, right, bottom, key, text} = seriesLabelInteractions.get(chart).boxes.at(-1);
            const bounds = chart.canvas.getBoundingClientRect();
            return {x: bounds.left+(x+right)/2, y: bounds.top+(y+bottom)/2, key, text};
        }""")
        gesture(label["x"], label["y"])
        editor = page.get_by_role("dialog", name="Edit series label")
        field = editor.get_by_role("textbox")
        field.wait_for(timeout=5000)
        if field.input_value() != label["text"]:
            return "miss", "series label editor", "The current label was not prefilled."
        field.fill("Inflation benchmark")
        field.press("Enter")
        query = "key => seriesLabelInteractions.get(chart)?.boxes.find(box => box.key === key)?.text"
        if page.evaluate(query, label["key"]) != "Inflation benchmark":
            return "miss", "series label editor", "The new label was not drawn."
        page.reload(wait_until="domcontentloaded")
        page.wait_for_function(
            f"key => ({query})(key) === 'Inflation benchmark'", arg=label["key"], timeout=15_000
        )
        page.locator("#chart").scroll_into_view_if_needed()
        point = page.evaluate("""key => {
            const {x, y, right, bottom} = seriesLabelInteractions.get(chart).boxes.find(box => box.key === key);
            const bounds = chart.canvas.getBoundingClientRect();
            return [bounds.left+(x+right)/2, bounds.top+(y+bottom)/2];
        }""", label["key"])
        # Drop the middle of the label right on a data point.
        target = page.evaluate("""key => {
            const r=chart.canvas.getBoundingClientRect();
            const i=chart.data.datasets.findIndex(d=>"series:"+d.seriesId===key);
            const points=chart.getDatasetMeta(i).data.filter(p=>!p.skip);
            const p=points[Math.floor(points.length/2)];
            return [r.left+p.x,r.top+p.y];
        }""", label["key"])
        gesture(*point, target)
        if editor.is_visible() or not page.evaluate("key => Boolean(chartText.seriesLabelPositions?.[key])", label["key"]):
            return "miss", "series label editor", "Dragging did not move the label independently."
        if not page.evaluate("""([key,x,y]) => {
            const r=chart.canvas.getBoundingClientRect();
            const b=seriesLabelInteractions.get(chart).boxes.find(b=>b.key===key);
            return b && Math.hypot(r.left+(b.x+b.right)/2-x,r.top+(b.y+b.bottom)/2-y)>5 &&
                seriesLabelInteractions.get(chart).boxes.every(box=>{
                    const i=chart.data.datasets.findIndex(d=>"series:"+d.seriesId===box.key);
                    const points=chart.getDatasetMeta(i).data;
                    return points.every((p,j)=>{
                        const q=points[j-1];
                        if (!q || p.skip || q.skip) return true;
                        const steps=Math.ceil(Math.hypot(p.x-q.x,p.y-q.y));
                        for (let k=0;k<=steps;k++) {
                            const t=k/(steps || 1), px=q.x+(p.x-q.x)*t,py=q.y+(p.y-q.y)*t;
                            if (px>=box.x-1 && px<=box.right+1 && py>=box.y-1 && py<=box.bottom+1) return false;
                        }
                        return true;
                    });
                });
        }""", [label["key"],*point]):
            return "miss", "series label placement", "Label did not move clear of its line."
    if not problem and case.get("checkColorSpectrum") and page.evaluate("desktopChartStyling()"):
        page.locator("#legend .series-style-trigger").first.click()
        page.locator("#series-editor .series-color").click()
        spectrum = page.locator(".style-color-plane")
        background = spectrum.evaluate("element => getComputedStyle(element).backgroundImage")
        spectrum.hover()
        if "linear-gradient" not in background or spectrum.evaluate(
            "element => getComputedStyle(element).backgroundImage"
        ) != background:
            problem = "color spectrum disappears on hover"
    if not problem and case.get("checkBarLabelRows"):
        issue=page.evaluate("""async()=>{
            const toggle=$("series-label-toggle"),latest=$("latest-values");
            if (chartText.seriesLabels!=="direct") toggle.click();
            if (!latest.checked) latest.click();
            function verify(c,boxes) {
                const names=boxes.filter(b=>!b.reading),values=boxes.filter(b=>b.reading);
                if (names.length!==c.data.datasets.length || names.length!==values.length)
                    return "Missing labels or latest values";
                if (boxes.some(b=>b.x<c.chartArea.right || b.right>c.width+.5 ||
                    b.y<c.chartArea.top-.5 || b.bottom>c.chartArea.bottom+.5)) return "Label outside margin";
                for (const n of names) {
                    const v=values.find(b=>b.key===n.key.replace("series:","value:"));
                    if (!v || v.x<n.right+3 || Math.abs((n.y+n.bottom)-(v.y+v.bottom))>1)
                        return "Name and value do not share a row: "+n.text;
                    if (names.some(other=>other!==n && other.y<n.bottom && n.y<other.bottom))
                        return "Overlapping names";
                }
            }
            const error=verify(chart,seriesLabelInteractions.get(chart).boxes);
            if (error) return error;
            // Inspect the actual PNG canvas before Chart.js releases it.
            let pngError="Missing export";
            const probe={id:"verifyBarLabelRows",beforeDatasetsDraw(c){
                if (c!==chart && c.options.plugins.directSeriesLabels?.fontSize)
                    seriesLabelInteractions.set(c,{boxes:[],events:new AbortController()});
            },afterDraw(c){
                if (c!==chart && seriesLabelInteractions.has(c))
                    pngError=verify(c,seriesLabelInteractions.get(c).boxes);
            }};
            Chart.register(probe);
            try {await createChartPNG();} finally {Chart.unregister(probe);}
            if (pngError) return "PNG: "+pngError;
            latest.click();
            if (seriesLabelInteractions.get(chart).boxes.some(b=>b.reading || b.x<chart.chartArea.right))
                return "Turning off latest values misplaced names";
            toggle.click();
        }""")
        if issue:
            return "miss", "Bar label placement", issue
    if not problem and (readings := case.get("checkLatestValues")):
        open_chart_menu(page, "#chart-options")
        target = page.locator("#inflation-target")
        if readings.get("stack"):
            page.locator("#stack-show").check()
        periods = readings["periods"]
        if periods:
            expect(target).to_be_visible()
            target.check()
        else:
            expect(target).to_be_hidden()
        page.locator("#latest-values").check()
        page.keyboard.press("Escape")
        page.wait_for_function("""({periods,stack}) => {
            const guide=chart.options.plugins.chartReadings.guide;
            const boxes=seriesLabelInteractions.get(chart)?.boxes.filter(b=>b.reading);
            return (periods ? guide?.periods===periods && Math.abs((1+guide.value/100)**periods-1.02)<1e-9 : !guide)
              && boxes?.length===(stack ? 1 : chart.data.datasets.length)
              && (!stack || (chart.data.stackAverage && boxes[0].right<=chart.chartArea.right))
              && boxes.every(b=>b.x>=0 && b.right<=chart.width && b.text.endsWith("%"));
        }""", arg=readings, timeout=10000)
    if not problem and case.get("checkSeriesFontInput"):
        field = page.locator("#chart-command")
        for request, size in [("set the label font size to 18 px", 18), ("undo", 14), ("redo", 18)]:
            field.fill(request)
            field.press("Enter")
            page.wait_for_function("""size => {
                const boxes=seriesLabelInteractions.get(chart)?.boxes;
                return !$("chart-command").readOnly && boxes?.length===2 &&
                    boxes.every(b=>b.size===size && b.bottom-b.y>=size);
            }""", arg=size, timeout=10000)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_function("seriesLabelInteractions.get(chart)?.boxes[0]?.size===18", timeout=20000)
        if not page.evaluate("""async () => {
            const fill=CanvasRenderingContext2D.prototype.fillText, seen=new Set();
            CanvasRenderingContext2D.prototype.fillText=function(text,...args) {
                if (this.font.includes("76px")) seen.add(text);
                return fill.call(this,text,...args);
            };
            try { await createChartPNG(); } finally { CanvasRenderingContext2D.prototype.fillText=fill; }
            return seen.has("Core PCE") && seen.has("CPI");
        }"""):
            return "miss", "series font", "Export did not scale both labels"
    if not problem and case.get("checkFontCommandInput"):
        field = page.locator("#chart-command")
        field.fill("set y-axis label font size to 19 px")
        field.press("Enter")
        page.wait_for_function("chart.scales.y.options.title.font.size === 19", timeout=5000)
        if page.evaluate("chart.scales.y.options.ticks.font.size") != correct["leftTickSize"]:
            return "miss", "axis title font", "Changing the axis title resized the tick numbers."
    if not problem and (spec := case.get("checkScatterExport")):
        if spec.get("swap") and swapped != page.evaluate("""() => {
            const {x,plots:[{axis,points}]}=displayedScatter;
            return [x.unit,axis.unit,points.map(p=>[p.date,p.x,p.y])];
        }"""):
            return "miss", "Scatter swap changed units or paired values", case["request"]
        issue = page.evaluate("""async spec => {
            const save=saveChartCSV, drawPlot=drawExportPlot;
            let rows, png;
            try {
                saveChartCSV=r=>{rows=r};
                $("csv").click();
                drawExportPlot=(ctx,plot,config,...args)=>{
                    png=config.options.scales;
                    return drawPlot(ctx,plot,config,...args);
                };
                await createChartPNG("Scatter");
            } finally {saveChartCSV=save; drawExportPlot=drawPlot;}
            const points=chart.data.datasets.find(d=>d.scatterIndex===0)?.data;
            if (!png || rows?.length!==13 || points?.length!==12) return "Missing 2023 observations or export";
            for (const [i,axis] of ["x","y"].entries()) {
                const title=spec.titles?.[i] || rows[0][i+1];
                for (const scales of [chart.options.scales,png]) {
                    const text=scales[axis].title.text;
                    if ([].concat(text).join(" ")!==title) return "Wrong "+axis+" title: "+text;
                }
            }
            const series=data.series.find(s=>s.id===spec.series);
            const column=spec.axis==="x" ? 1 : 2;
            if (series && !rows[0][column].endsWith(spec.horizon)) return "Wrong CSV horizon";
            for (const [date,x,y] of rows.slice(1)) {
                const point=points.find(p=>p.date===date);
                if (point?.x!==x || point.y!==y) return "CSV and scatter disagree on "+date;
                if (spec.axis && point[spec.axis]!==series.rates[spec.rate][data.dates.indexOf(date)])
                    return "Wrong transformed value on "+date;
                if (spec.titles && (y<chart.scales.y.min || y>chart.scales.y.max))
                    return "Previous Y limits clip unemployment";
            }
        }""", spec)
        if issue:
            return "miss", "scatter export", issue
    if not problem and case.get("checkScatterAxisTitle") and page.evaluate("desktopChartStyling()"):
        page.locator("#chart").scroll_into_view_if_needed()
        axis_id = "x" if case["checkScatterAxisTitle"] == "x" else "y"
        x, y = page.evaluate("""id => {
            const axis = chart.scales[id];
            const canvas = chart.canvas.getBoundingClientRect();
            if (id === "y") return [canvas.left+axis.left+8, canvas.top+(axis.top+axis.bottom)/2];
            const title = axis.options.title;
            const bottom = axis.bottom-Chart.helpers.toPadding(title.padding).bottom;
            return [canvas.left+(axis.left+axis.right)/2, canvas.top+bottom-Chart.helpers.toFont(title.font).lineHeight/2];
        }""", axis_id)
        page.mouse.click(x, y)
        editor = page.get_by_role("dialog", name=f"Edit {axis_id}-axis label")
        field = editor.get_by_role("textbox")
        field.wait_for(timeout=5000)
        original, changed = ("Inflation (%)", "Consumer price growth") if axis_id == "y" else (
            "Unemployment (%)", "Share unemployed"
        )
        if field.input_value() != original:
            return "miss", "scatter axis label", "The active axis title was not prefilled."
        field.fill(changed)
        field.press("Enter")
        if page.evaluate("id => chart.scales[id].options.title.text", axis_id) != changed:
            return "miss", "scatter axis label", "The edited title was not drawn."
    if not problem and case.get("checkHorizontalTickSize") and page.evaluate("desktopChartStyling()"):
        canvas = page.locator("#chart")
        canvas.scroll_into_view_if_needed()
        tick = page.evaluate("""() => {
            const scale = chart.scales.x;
            const labels = scale.getLabelItems().filter(item => String(item.label).trim());
            const {font, options, textOffset} = labels[Math.floor(labels.length / 2)];
            return {position: {x: options.translation[0], y: options.translation[1] + textOffset}, size: font.size};
        }""")
        canvas.click(position=tick["position"])
        popup = page.get_by_role("dialog", name="X-axis tick label font size")
        popup.get_by_role("button", name="Increase x-axis tick label size").click(timeout=5000)
        if page.evaluate("chart.scales.x.getLabelItems()[0].font.size") != tick["size"] + 2:
            return "miss", "horizontal tick size", "The axis tick labels did not resize."
        page.keyboard.press("Escape")
    if not problem and (preset := case.get("checkSF")):
        state = page.evaluate("""() => ({
            enabled: !!chartText.sfFed,
            split: !!chart.options.plugins.briefingLabels?.panel,
            layout: chart.config.plugins.some(p=>p.id==="sfFedLayout"),
            endpoints: chart.config.plugins.some(p=>p.id==="sfSeriesKey"),
            dash: chart.data.datasets.at(-1).borderDash, types: chart.data.datasets.map(d=>d.type),
            first: chart.data.datasets[0].backgroundColor,
            last: chart.data.datasets.at(-1).backgroundColor
        })""")
        if (state["enabled"] != (preset != "reset") or state["layout"] != (preset in ("line","stack","endpoints","mixed"))
                or (preset in ("endpoints","mixed") and not state["endpoints"])
                or (preset == "mixed" and (state["first"] != "#8fad3c" or state["last"] != "#2d5c86" or state["dash"] or state["types"] != ["bar","line"]))
                or (preset == "line" and state["first"] != "#2d5c86")
                or (preset == "bars" and state["split"] and state["first"] != ["#2d5c86"]*4+["#880000"])
                or (preset == "bars" and not state["split"] and
                    (state["first"] != ["#2d5c86","#8fad3c"] or state["last"] != ["#880000","#880000"]))):
            return "miss", "SF Fed chart format", state
        if preset != "reset":
            png = page.evaluate("""async names => {
                // Inspect what the canvas actually paints, including the offscreen PNG.
                const screen=[], exported=[];
                const proto=CanvasRenderingContext2D.prototype, original=proto.fillText;
                if (names) proto.fillText=function(text,...args) {
                    if (names.includes(text)) (this.canvas===chart.canvas ? screen : exported).push([text,this.fillStyle]);
                    return original.call(this,text,...args);
                };
                let blob;
                try {
                    if (names) chart.draw();
                    blob=await createChartPNG();
                } finally {
                    if (names) proto.fillText=original;
                }
                const bitmap=await createImageBitmap(blob);
                const canvas=document.createElement("canvas");
                canvas.width=bitmap.width;canvas.height=140;
                const ctx=canvas.getContext("2d");
                ctx.drawImage(bitmap,0,0);
                const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
                let blue=0;
                for(let i=0;i<pixels.length;i+=4)
                    if(pixels[i]===0 && pixels[i+1]===126 && pixels[i+2]===181) blue++;
                const ok=bitmap.width===2400 && bitmap.height===1400 && blue>10;
                bitmap.close();
                return {ok,screen,exported};
            }""", case.get("checkSFLabels"))
            if not png["ok"]:
                return "miss", "SF Fed PNG heading or dimensions", state
            if names := case.get("checkSFLabels"):
                for surface in ("screen","exported"):
                    painted=png[surface]
                    # Every name appears in both the summary and the direct labels.
                    if any(sum(text==name for text,_ in painted)<2 for name in names):
                        return "miss", "Missing SF Fed labels on "+surface, painted
                    for text,color in painted:
                        channels=[v/255 for v in bytes.fromhex(color.removeprefix("#"))]
                        r,g,b=[c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4 for c in channels]
                        if 1.05/(.05+.2126*r+.7152*g+.0722*b)<4.5:
                            return "miss", "Low contrast SF Fed label on "+surface, [text,color]
    if not problem and (grid_state := case.get("checkGridlines")):
        widths = page.evaluate("""() => Object.values(chart.scales).filter(scale=>
            scale.options.display!==false && scale.options.grid.display && scale.options.grid.drawOnChartArea
        ).flatMap(scale=>scale.ticks.map(tick=>[tick.value,scale.getLineWidthForValue(tick.value)]))""")
        nonzero_visible = any(value != 0 and width > 0 for value, width in widths)
        zero_visible = any(value == 0 and width > 0 for value, width in widths)
        if (not widths or nonzero_visible != (grid_state == "restored")
                or grid_state == "zeroOnly" and not zero_visible):
            return "miss", "gridlines", {"state": grid_state, "widths": widths}
    if not problem and before_dots is not None:
        after_dots = page.evaluate(dot_style)

        def brightness(hex_color):
            return sum(bytes.fromhex(hex_color.removeprefix("#")))

        deltas = [brightness(after) - brightness(before)
                  for before, after in zip(before_dots["dots"], after_dots["dots"], strict=True)]
        direction = 1 if case["checkDotColor"] == "lighter" else -1
        if (not deltas or any(direction*delta <= 0 for delta in deltas)
                or len(set(after_dots["dots"])) != len(after_dots["dots"])
                or after_dots["fits"] != before_dots["fits"]):
            return "miss", "scatter dot color", "The dot colors or regression lines changed incorrectly."
    if not problem and (base := case.get("checkNormalization")):
        checks = page.evaluate("""({base, source}) => {
            const labels = chart.data.labels;
            const anchor = labels.indexOf(base);
            const next = anchor+1;
            return chart.data.datasets.map(line=>{
                const item = data.series.find(series=>series.id===line.seriesId);
                const nextIndex = data.dates.indexOf(labels[next]);
                const values = item.rates[source];
                const expected = source==="quarterlyGrowth" ? 100*(1+item.rates.three[nextIndex]/100)**0.25 :
                    100*values[nextIndex]/values[data.dates.indexOf(base)];
                return line.unit==="normalized_index" && line.data[anchor]===100 &&
                    Math.abs(line.data[next] - expected)<1e-9;
            });
        }""", {"base": base, "source": case.get("normalizationSource", "reported")})
        if not checks or not all(checks):
            return "miss", "normalization", "One or more curves did not match the published values rebased to 100."
    if not problem and case.get("checkScatterPointEditor"):
        editor = page.locator("#scatter-style")
        field = editor.get_by_role("textbox", name="Label this dot")
        page.get_by_role("button", name="Edit dots", exact=True).click()
        editor.wait_for()
        read_only=case.get("appleDevice") or page.viewport_size["width"]<=640
        if field.is_visible() or editor.get_by_text("Click a dot on the chart to label it.").is_visible()==read_only:
            return "miss", "scatter point editor", "The series editor did not distinguish a single point label."
        editor.get_by_role("button", name="Cancel").click()
        page.locator("#chart").scroll_into_view_if_needed()
        x, y = page.evaluate("""() => {
            const bounds = chart.canvas.getBoundingClientRect();
            const {left,right,top,bottom} = chart.chartArea;
            const dot = chart.getDatasetMeta(0).data.find(point=>
                point.x>left+20 && point.x<right-20 && point.y>top+20 && point.y<bottom-20);
            return [bounds.left+dot.x, bounds.top+dot.y];
        }""")
        if read_only:
            if issue:=check_phone_tap(page,x,y):
                return "miss",issue,"scatter"
        else:
            page.mouse.click(x, y)
            field.wait_for(timeout=5000)
            field.fill("Observed release")
            editor.get_by_role("button", name="Apply").click()
            if page.evaluate("""() => chart.data.datasets.flatMap(set=>set.data)
                .filter(point=>point.label==="Observed release").length""") != 1:
                return "miss", "scatter point editor", "Applying a label did not annotate the selected dot."
    if not problem and case.get("checkPolynomialControls"):
        order = page.get_by_role("combobox", name="Regression order")
        if order.input_value() != str(correct["regressionDegree"]):
            return "miss", "polynomial regression", "The selector did not reflect the requested order."
        order.select_option("5")
        equation = page.locator("#scatter-equation")
        if "t⁵" not in equation.inner_text() or not page.evaluate("""() =>
            chart.data.datasets.some(dataset => dataset.type === "line" && dataset.data.length > 2)"""):
            return "miss", "polynomial regression", "The updated equation or curve was missing."
        with page.expect_download() as pending_download:
            click_chart_action(page, "#png")
        if pending_download.value.failure():
            return "miss", "polynomial regression", "The chart PNG failed to export."
    if not problem and (case.get("checkSurveyTooltip") or case.get("checkOutlookBars")):
        canvas = page.locator("#chart")
        canvas.scroll_into_view_if_needed()
        box = canvas.bounding_box()
        bars = page.evaluate("""() => briefingView.model.bars.flatMap((line,i) => {
            const points = chart.getDatasetMeta(briefingView.model.lines.length+i).data.filter(p=>Number.isFinite(p.y) && !p.skip);
            return line.forecasts.map((f,j)=>({
                x: points[j].x / chart.width, y: (points[j].y + points[j].base) / (2*chart.height),
                expected: [line.label, briefingView.model.terms[j], f.estimate.toFixed(1),
                           ...(f.n ? [f.p25.toFixed(1), f.p75.toFixed(1), "Responses  "+f.n] : [])]
            }));
        })""")
        count = len(result["selected"]) if result["outlookSource"] in ("spf", "model") else 1
        if len(bars) != count*len(result["outlookTerms"]):
            return "miss", "wrong forecast bar count", result
        for bar in bars:
            page.mouse.move(box["x"] + bar["x"]*box["width"], box["y"] + bar["y"]*box["height"])
            page.wait_for_function("""expected => chart.tooltip.opacity > 0 &&
                expected.every(token=>JSON.stringify(chart.tooltip.body || []).includes(token))""",
                arg=bar["expected"], timeout=4_000)
    if not problem and case.get("checkTradeGold"):
        field = page.locator("#chart-command")
        field.fill(case["request"])
        field.press("Enter")
        page.get_by_text("with and without nonmonetary gold", exact=False).first.wait_for(timeout=15_000)
        page.locator(".command-result").get_by_role("button", name="Yes", exact=True).click()
        page.wait_for_function("selected.includes('trade_balance_ex_gold') && selected.includes('bopgstb')",
                               timeout=15_000)
    if not problem and case.get("checkCommandSteps"):
        field = page.locator("#chart-command")
        field.fill("show CPI inflation followed by add unemployment rate and finally move CPI to the right axis")
        field.press("Enter")
        page.wait_for_function("""() => !document.querySelector("#chart-command").readOnly &&
            selected.join() === "cpi,unrate" &&
            chart.data.datasets.some(d => d.seriesId === "cpi" && d.yAxisID === "right")""", timeout=15_000)
        field.fill("show core CPI inflation; hide gridlines; plot completelymissing123xyz; add unemployment rate")
        field.press("Enter")
        page.wait_for_function("""() => !document.querySelector("#chart-command").readOnly &&
            document.querySelector(".command-result").textContent.includes("Stopped at step 3 of 4.")""", timeout=15_000)
        if not page.evaluate('() => selected.join() === "core_cpi" && chartText.hideGridlines'):
            return "miss", "did not stop at the failed step", None
    return ("miss", problem, result) if problem else ("correct", None, None)


def wait_for_release(release):
    for attempt in range(24):
        try:
            with urlopen(SITE + f"chart-genie-release.txt?run={release}&check={attempt}", timeout=10) as response:
                if response.read().decode().strip() == release:
                    return
        except OSError:
            pass
        time.sleep(5)
    raise RuntimeError(f"Pages did not serve Chart Genie release {release}.")


def public_fixture(relative, file):
    """Cache only published JSON for parser CI, with no dashboard build credentials."""
    import re
    from tempfile import NamedTemporaryFile
    if not re.fullmatch(r"(?:[a-z0-9-]+|assets/(?:data/[0-9a-f]{24}|[a-z0-9-]+)|projection-data/[a-z0-9-]+)\.json(?:\.gz)?", relative):
        return
    for attempt in range(3):
        try:
            with urlopen("https://econheatmap.org/" + relative, timeout=20) as response:
                payload = response.read()
            if relative.endswith(".json"):
                json.loads(payload)
            file.parent.mkdir(parents=True, exist_ok=True)
            with NamedTemporaryFile(dir=file.parent, delete=False) as temp:
                temp.write(payload)
            try:
                os.link(temp.name, file)
            except FileExistsError:
                pass  # Another browser shard already populated this immutable fixture.
            finally:
                Path(temp.name).unlink()
            return
        except (OSError, ValueError) as error:
            if getattr(error, "code", None) == 404 or attempt == 2:
                print("Public fixture unavailable", relative, type(error).__name__)
                return
            time.sleep(1 + attempt)


def route_site(context, root):
    def respond(route):
        relative = unquote(urlsplit(route.request.url).path).removeprefix("/data-dashboard/")
        file = (root / relative).resolve()
        if (os.environ.get("CHART_GENIE_PUBLIC_DATA") == "1" and route.request.method == "GET"
                and file.is_relative_to(root) and not file.exists()):
            public_fixture(relative, file)
        if not file.is_relative_to(root) or not file.is_file():
            route.fulfill(status=404)
            return
        mime = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
        route.fulfill(path=file, content_type=mime)

    context.route(SITE + "**", respond)


def route_engine(context, engine):
    def respond(route):
        # Preserve the browser's origin and use the normal Worker HTTP contract.
        endpoint = urlsplit(route.request.url).path
        response = route.fetch(url=engine + endpoint, max_redirects=0)
        route.fulfill(response=response)

    context.route(ENGINE + "/v1/**", respond)
    context.route("https://chart-genie-standby.chart-genie-engine.workers.dev/v1/**", respond)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, help="Use a packaged dashboard checkout instead of Pages")
    parser.add_argument("--engine", help="Use a local or staging Worker instead of production")
    parser.add_argument("--release", help="Wait for this Pages deployment before testing")
    parser.add_argument("--channel", help="Use a system browser channel such as chrome")
    parser.add_argument("--viewport", choices=("desktop", "mobile", "both"), default="desktop")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--cases", type=Path, default=CASES)
    parser.add_argument("--quick", action="store_true", help="Safety cases plus every new/edited regression")
    parser.add_argument("--base", default="HEAD^", help="Git baseline for changed request cases; use HEAD locally")
    parser.add_argument("--group", action="append", default=[], help="Replay a complete named group; repeatable")
    parser.add_argument("--partitions", type=int, default=1, help="Number of CI runners sharing this selection")
    parser.add_argument("--partition", type=int, default=0, help="Zero-based runner index")
    parser.add_argument("--shards", type=int, default=1)
    parser.add_argument("--shard", type=int, default=0)
    args = parser.parse_args()
    try:
        cases, selection = load_cases(args.cases, quick=args.quick, base=args.base, groups=args.group)
        cases, selection = partition_cases(cases, selection, args.partition, args.partitions)
    except ValueError as error:
        parser.error(str(error))
    if args.shards < 1 or not 0 <= args.shard < args.shards:
        parser.error("Require --shards >= 1 and 0 <= --shard < --shards")
    cases = cases[args.shard::args.shards]
    page_url = SITE + "chart-genie.html"
    if args.release:
        wait_for_release(args.release)
        page_url += f"?release={args.release}"
    counts = {}
    failures = defaultdict(list)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.channel)
        for viewport, width in (("desktop", 1280), ("mobile", 390)):
            if args.viewport not in (viewport, "both"):
                continue
            counts[viewport] = Counter(correct=0, clarification=0, miss=0)
            context = browser.new_context(viewport={"width": width, "height": 850})
            context.add_init_script("try { localStorage.setItem('skipgc', 't'); } catch {}")
            context.route(re.compile(r"^https?://(?:[^/]+\.)?(?:gc\.zgo\.at|goatcounter\.com)(?:[:/]|$)"), lambda route: route.abort())
            # Verify that a browser with Cloudflare blocked can still interpret and render requests.
            context.route("https://*.workers.dev/**", lambda route: route.abort())
            if args.site:
                route_site(context, args.site.resolve())
            if args.engine:
                route_engine(context, args.engine.rstrip("/"))
            # Fresh navigation isolates in-memory chart state. The context
            # retains the packaged catalog so the replay stays inexpensive.
            page = context.new_page()
            if not args.site:
                # Keep diagnostics for startup failures without recording query strings.
                def log_startup_failure(message):
                    if message.type == "error" and message.text.startswith(("Dashboard load failed", "Catalog refresh failed")):
                        print(message.text.splitlines()[0].split("?")[0][:200], flush=True)
                page.on("console", log_startup_failure)
            anchored = False
            for case in cases:
                if "asOf" in case or anchored:
                    anchored = "asOf" in case
                    page.clock.set_fixed_time(datetime.fromisoformat(case["asOf"])
                                              if anchored else datetime.now(timezone.utc))
                try:
                    outcome, problem, detail = run_case(page, case, page_url, live=not args.site)
                except (Error, AssertionError) as error:
                    outcome, problem, detail = "miss", "browser error", "\n".join(str(error).splitlines()[:4])
                counts[viewport][outcome] += 1
                completed = sum(counts[viewport].values())
                if completed % 25 == 0 or outcome == "miss":
                    print(f"{viewport} shard {args.shard + 1}/{args.shards}: {completed}/{len(cases)} {dict(counts[viewport])}" +
                          (f" — {case['request']}: {problem}" if outcome == "miss" else ""), flush=True)
                if problem:
                    failures[(case["group"], problem)].append({
                        "viewport": viewport, "request": case["request"], "detail": detail,
                        # Replay the reviewed oracle including setup, never infer success from failed output.
                        "replay": case,
                    })
            context.close()
    lines = ["### Chart Genie request replay", "",
             "| Viewport | Correct | Appropriate clarifications | Declined as expected | Misses |",
             "| --- | ---: | ---: | ---: | ---: |"]
    for viewport, values in counts.items():
        lines.append(f"| {viewport} | {values['correct']} | {values['clarification']} | {values['declined']} | {values['miss']} |")
    for (group, problem), rows in sorted(failures.items(), key=lambda item: -len(item[1])):
        lines.append(f"- {group} / {problem} ({len(rows)}) — {rows[0]['request']}")
    summary = "\n".join(lines)
    print(summary, flush=True)
    if destination := os.getenv("GITHUB_STEP_SUMMARY"):
        with open(destination, "a", encoding="utf-8") as handle:
            handle.write(summary + "\n")
    if args.output:
        args.output.write_text(json.dumps({"selection": selection, "counts": counts, "failures": [
            {"category": group, "problem": problem, **row}
            for (group, problem), rows in failures.items() for row in rows
        ], "groups": [
            {"category": group, "problem": problem, "count": len(rows), "examples": rows[:3]}
            for (group, problem), rows in failures.items()
        ]}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return bool(failures)


if __name__ == "__main__":
    raise SystemExit(main())
