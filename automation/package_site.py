"""Stage public files with content-versioned styles and scripts."""
from pathlib import Path
import argparse
import math
from datetime import date
import hashlib
import gzip
import json
import shutil
from sharing_preview import generate,generate_spending,generate_labor,BASE_URL
from browser_data import public_labor_snapshot, stage, write_content
from validate_barometers import validate, validate_gdp_target_alignment, validate_industry_inputs
from pce_detail import add_rates
from source_releases import apply_ppi_dates
from inflation_bridge_inputs import BridgePanel
from industry_ppi import ROWS as INDUSTRY_ROWS
from pce_nowcast import MEASURES, add_nowcast, annualize, ensure_pce_month, forecast, load_first_releases
from evaluate_pce_nowcast import evaluate as evaluate_pce_nowcast, evaluate_measure
from stock_indexes import stage_stocks
from dashboard_data_revision import REVISION_FILE, data_revision
from chart_genie_parser import verify_parser
from bea_quantity import materialize as materialize_bea_quantity
from dashboard_first_paint import render as render_first_paint, FILES as DIALS
from dial_details import build as build_dial_details

ROOT=Path(__file__).resolve().parents[1]
def stage_forecast_revisions(output):
    """Use the existing overview manifest check for forecast-only releases."""
    for prefix, keys in (("labor-", ("employment", "wage", "tightness")),
                         ("spending-", ("activity", "gdp-forecast", "gdp-year-forecast"))):
        manifest_path = output / (prefix + "manifest.json")
        manifest = json.loads(manifest_path.read_bytes())
        revisions = {}
        for key in keys:
            dial = key + "-barometer"
            path = output / DIALS[dial]
            content = path.read_bytes()
            payload = json.loads(content)
            revisions[dial] = payload["revision"] = hashlib.sha256(content).hexdigest()[:16]
            path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
        manifest["forecast_revisions"] = revisions
        manifest_path.write_text(json.dumps(manifest, separators=(",", ":")), encoding="utf-8")


def nowcast_position(value):
    return max(0,min(1,0.5+(value-2)/12))


def package(output):
    validate(ROOT)
    validate_gdp_target_alignment(ROOT)
    validate_industry_inputs(ROOT)
    verify_parser(ROOT)
    output.mkdir(parents=True,exist_ok=True)
    (output / REVISION_FILE).write_text(data_revision(ROOT)+'\n', encoding='ascii')
    for name in ('index.html','chart-genie.html','googleccef145d9de8210f.html', 'analytics-preferences.html','style.css','app.js','barometer.json','barometer-quarter.json','barometer-year.json','barometer-measures.json','activity-barometer.json','gdp-forecast.json','gdp-year-forecast.json','wage-barometer.json','tightness-barometer.json','employment-barometer.json','data.json','manifest.json','inflation.csv','inflation.xlsx','spending.html','spending-data.json','spending-manifest.json','spending.csv','spending.xlsx','labor.html','labor-data.json','labor-manifest.json','labor.csv','labor.xlsx'):
        shutil.copy2(ROOT/name,output/name)
    shutil.copytree(ROOT/'assets',output/'assets',dirs_exist_ok=True)
    if (ROOT/'projection-data'/'index.json').exists():
        shutil.copytree(ROOT/'projection-data',output/'projection-data',dirs_exist_ok=True)
    shutil.copy2(ROOT/'automation/cpi-contribution-weights.json',output/'assets/briefing-cpi-weights.json')
    inflation = output/'data.json'
    snapshot = json.loads(inflation.read_bytes())
    snapshot['spf_inflation'] = json.loads((ROOT/'automation/spf-inflation.json').read_bytes())
    ensure_pce_month(snapshot)
    first_releases = load_first_releases()
    apply_ppi_dates(snapshot, first_releases)
    weights = {key: {} for key in MEASURES}
    input_dates = {key: {} for key in MEASURES}
    methods = {key: {} for key in MEASURES}
    historical_inputs = BridgePanel(snapshot, first_releases)
    live_terms = {key: {} for key in MEASURES}
    estimates = {measure: forecast(snapshot, measure=measure, weights=weights[measure], input_dates=input_dates[measure],
                                  method=methods[measure],terms=live_terms[measure]) for measure in MEASURES if measure != "headline"}
    estimates["headline"] = add_nowcast(snapshot, weights=weights["headline"], input_dates=input_dates["headline"],
                                        method=methods["headline"],terms=live_terms["headline"])
    forecasts_by_measure = json.loads((output / 'barometer-measures.json').read_bytes())['measures']
    forecasts_by_measure['headline'] = {
        h: json.loads((output / filename).read_bytes())
        for h, filename in [('3', 'barometer-quarter.json'), ('12', 'barometer-year.json')]
    }
    snapshot['outlook_models'] = {
        key: {h: {field: model[field] for field in ('value', 'target_end')}
              for h, model in forecasts_by_measure[key].items()}
        for key in ('cpi', 'headline')
    }
    inflation_dates = snapshot["dates"]
    inflation.write_text(json.dumps(snapshot, separators=(',', ':'), ensure_ascii=False), encoding='utf-8')
    manifest_path = output/'manifest.json'
    manifest = json.loads(manifest_path.read_bytes())
    manifest['latest_month'] = snapshot['latest_month']
    manifest['barometer_version'] = manifest['version']
    manifest['version'] = hashlib.sha256(inflation.read_bytes()).hexdigest()[:16]
    manifest_path.write_text(json.dumps(manifest), encoding='utf-8')
    labor=output/'labor-data.json'
    labor_source=json.loads(labor.read_text(encoding='utf-8'))
    payroll=next((series for series in labor_source['series'] if series['id']=='uspriv'),None)
    compensation=json.loads((ROOT/'assets/briefing-compensation.json').read_text(encoding='utf-8'))
    briefing_labor={
        'compensation':compensation,
        'payrolls':{date:value for date,value in zip(labor_source['dates'],payroll['levels'] if payroll else []) if value is not None}
    }
    (output/'assets/briefing-labor.json').write_text(json.dumps(briefing_labor,separators=(',',':')),encoding='utf-8')
    snapshot=public_labor_snapshot(labor_source)
    labor.write_text(json.dumps(snapshot,separators=(',',':'))+'\n',encoding='utf-8')
    for prefix in ('financial-','fiscal-','education-','demographics-'):
        for suffix in ('data.json','manifest.json'):
            name=prefix+suffix
            shutil.copy2(ROOT/name,output/name)
    detail=output/'pce-detail-data.json'
    with gzip.open(ROOT/'pce-detail-data.json.gz','rt',encoding='utf-8') as source:
        detail.write_text(json.dumps(add_rates(json.load(source)),separators=(',',':'),ensure_ascii=False),encoding='utf-8')
    shutil.copy2(ROOT/'pce-detail-manifest.json',output/'pce-detail-manifest.json')
    cpi=output/'cpi-detail-data.json'
    cpi.write_bytes(gzip.decompress((ROOT/'cpi-detail-data.json.gz').read_bytes()))
    shutil.copy2(ROOT/'cpi-detail-manifest.json',output/'cpi-detail-manifest.json')
    quantity=output/'bea-quantity-data.json'
    with gzip.open(ROOT/'bea-quantity-data.json.gz','rt',encoding='utf-8') as source:
        quantity.write_text(json.dumps(materialize_bea_quantity(json.load(source)),separators=(',',':'),ensure_ascii=False),encoding='utf-8')
    shutil.copy2(ROOT/'bea-quantity-manifest.json',output/'bea-quantity-manifest.json')
    stage_stocks(output)
    prefixes=('', 'stock-', 'spending-', 'labor-', 'financial-', 'fiscal-', 'education-', 'demographics-', 'pce-detail-', 'cpi-detail-', 'bea-quantity-')
    for prefix in prefixes:
        stage(output,prefix)
    stage_forecast_revisions(output)
    packaged_manifests=json.dumps({
        prefix:json.loads((output/(prefix+'manifest.json')).read_text(encoding='utf-8'))
        for prefix in prefixes
    },separators=(',',':')).replace('<','\\u003c')
    detail.unlink()
    cpi.unlink()
    quantity.unlink()
    (output/'treasury-curves.json').write_bytes(gzip.decompress((ROOT/'treasury-curves.json.gz').read_bytes()))
    image_url=generate(output)
    spending_image=generate_spending(output)
    labor_image=generate_labor(output)
    inflation_references = {}
    for page in ('index.html','spending.html','labor.html','chart-genie.html'):
        html=(ROOT/page).read_text(encoding='utf-8')
        if page in ('index.html','chart-genie.html'):html=html.replace(BASE_URL+'preview.png',image_url)
        elif page=='spending.html':html=html.replace(BASE_URL+'spending-preview.png',spending_image)
        else:html=html.replace(BASE_URL+'labor-preview.png',labor_image)
        if page == 'index.html':
            forecasts = estimates['headline']
            if forecasts:
                i, value, _ = forecasts[0]
                monthly = 100*math.expm1(math.log1p(value/100)/12)
                # The dial spans +/- 6 annualized percentage points around 2%.
                angle = math.pi * (1-nowcast_position(value))
                html = (html.replace('NOWCAST_PERIOD',date.fromisoformat(inflation_dates[i]+'-01').strftime('%B %Y'))
                        .replace('NOWCAST_READING',f'{monthly:.2f}%')
                        .replace('NOWCAST_ANNUALIZED',f'{value:.2f}% annualized')
                        .replace('NOWCAST_X',f'{240+166*math.cos(angle):.2f}')
                        .replace('NOWCAST_Y',f'{207-166*math.sin(angle):.2f}'))
            else:
                html = html.replace('NOWCAST_ANNUALIZED','Annualized monthly nowcasts')
                html = html.replace('NOWCAST_PERIOD','').replace('NOWCAST_READING','—').replace('role="status" hidden></p>','role="status">No current estimate available.</p>',1)
                html = html.replace('x2="NOWCAST_X" y2="NOWCAST_Y"','visibility="hidden" x2="240" y2="45"')
            scores, _ = evaluate_pce_nowcast(panel=historical_inputs)
            complete = scores["CPI and PPI"]
            targets = first_releases["headline"]
            history = [(month, annualize(targets[month][1]+error)) for month, error, _ in complete]
            # Include the ranking inputs without loading extra forecast histories in the browser.
            nowcasts = {}
            for measure, rows in estimates.items():
                historical = history if measure == "headline" else evaluate_measure(
                    measure,first_releases,panel=historical_inputs)
                record = {"history": [dict(date=day, value=round(value,4), position=nowcast_position(value))
                                      for day, value in historical]}
                if rows:
                    i, value, _ = rows[0]
                    importance = {}
                    for key, weight in weights[measure].items():
                        row = key.removesuffix("_monthly") if "_breadth_" in key else key.removesuffix("_target")
                        row = INDUSTRY_ROWS.get(row, row)
                        importance[row] = importance.get(row,0.) + weight
                    record.update(method=methods[measure], importance=importance, input_importance=weights[measure], input_dates=input_dates[measure],
                                  period=inflation_dates[i], value=value, position=nowcast_position(value),
                                  monthly=100*math.expm1(math.log1p(value/100)/12))
                record['forecast_importance'] = {
                    h: model.get('importance', {}) for h, model in forecasts_by_measure[measure].items()
                }
                nowcasts[measure] = record
                forecast_3m = forecasts_by_measure[measure]['3']
                inflation_references[measure] = {
                    'nowcast': {'period': record.get('period'), 'value': record.get('monthly')},
                    'forecast': {'period': forecast_3m['target_end'], 'value': forecast_3m['value']},
                }
            build_dial_details(ROOT,output,nowcasts,forecasts_by_measure,live_terms)
            # Give open tabs a versioned copy of the same payload as first paint.
            manifests = json.loads(packaged_manifests)
            manifests['']['nowcasts'] = write_content(output, nowcasts)
            manifest_path.write_text(json.dumps(manifests['']), encoding='utf-8')
            packaged_manifests = json.dumps(manifests, separators=(',',':')).replace('<',r'\u003c')
            html = html.replace('id="inflation-nowcast-measures">{}',
                                'id="inflation-nowcast-measures">'+json.dumps(nowcasts,separators=(',',':'),allow_nan=False))
        html = render_first_paint(html, output)
        for name in ('style.css','assets/dashboard-shell.css','assets/about.css','assets/about.js','app.js','assets/stock-indexes.js','assets/analytics.js','assets/barometer.js','assets/data-loader.js','assets/chart-commands.js','assets/chart-topic-requests.js','assets/chart-analyst-requests.js','assets/cpi-basket.js','assets/scatter-chart.js','assets/scatter-labels.js','assets/scatter-edits.js'):
            digest=hashlib.sha256((ROOT/name).read_bytes())
            if name == 'app.js':
                digest.update((ROOT/'assets/parser-worker.mjs').read_bytes())
                digest.update((ROOT/'assets/chart-command-parser.mjs').read_bytes())
                digest.update((ROOT/'assets/briefing-charts.mjs').read_bytes())
                digest.update((ROOT/'assets/outlook-sources.mjs').read_bytes())
                digest.update((ROOT/'assets/quarterly-inflation.mjs').read_bytes())
                digest.update((ROOT/'assets/okun.mjs').read_bytes())
                digest.update((ROOT/'assets/series-search.mjs').read_bytes())
                digest.update((ROOT/'assets/budget-projections.mjs').read_bytes())
            version=digest.hexdigest()[:12]
            html=html.replace('"'+name+'"','"'+name+'?v='+version+'"')
        if page == 'chart-genie.html':
            # Include the last validated release without a browser-side Fed request.
            sep = json.loads((ROOT/'automation/okun-sep.json').read_bytes())
            sep_json = json.dumps(sep, separators=(',',':'), allow_nan=False).replace('<',r'\u003c')
            references_json = json.dumps(inflation_references, separators=(',',':'), allow_nan=False)
            html = html.replace('</head>', f'<script type="application/json" id="okun-sep">{sep_json}</script>\n'
                                f'<script type="application/json" id="inflation-references">{references_json}</script>\n</head>')
            primary = json.loads(packaged_manifests)['']['browser_data']
            html = html.replace('<link rel="stylesheet"', f'<link rel="preload" as="fetch" crossorigin href="{primary}" fetchpriority="high" />\n    <link rel="stylesheet"', 1)
        manifest_tag='<script type="application/json" id="packaged-dashboard-manifests">'+packaged_manifests+'</script>'
        (output/page).write_text(html.replace('</head>',manifest_tag+'\n</head>'),encoding='utf-8')

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--output',type=Path,default=ROOT/'_site');package(p.parse_args().output)
