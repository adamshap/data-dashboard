"""Lightweight calendar gate before installing data-processing dependencies."""
from datetime import datetime, timezone
from pathlib import Path
import json
import os
from release_calendar import download_calendar, parse_calendar, decide
from bls_price_calendar import expected_prices
from pce_components import PPI_COMPONENTS, CPI_COMPONENTS, CORE_VINTAGES
from source_status import sf_needs_refresh,sd_needs_refresh,expectations_due,cpi_needs_refresh,cpi_contributions_needs_refresh,ismi_needs_refresh,rents_need_refresh
from source_releases import due as release_dates_due
from source_status import IMPORT_IDS, PPI_IDS, ny_sce_needs_refresh, wti_refresh_due
from source_status import pce_derived_pending
from heatmap_oil import PATH as HEATMAP_OIL_PATH, refresh_due as heatmap_oil_due

root=Path(__file__).resolve().parents[1]
state=json.loads((root/'data.json').read_text(encoding='utf-8'))
try:
    gate=decide(parse_calendar(download_calendar()),state['bea_through'],datetime.now(timezone.utc))
except Exception:
    # A BEA calendar outage must not prevent the CPI sources from updating.
    gate={'run_update':True,'expected_month':state['bea_through'],'reason':'calendar_unavailable_retry'}
now=datetime.now(timezone.utc)
previous_month=f'{now.year-1}-12' if now.month==1 else f'{now.year}-{now.month-1:02}'
extra={s['id']:s for s in state['series']}
try:
    bls=expected_prices(now,include_imports=True)
except ValueError as exc:
    print(f'{exc}; checking the official data feeds directly.')
    bls={'cpi':previous_month,'ppi':previous_month,'imports':min((extra.get(key,{}).get('through','') for key in IMPORT_IDS),default='')}
detail=json.loads((root/'cpi-detail-manifest.json').read_bytes())
archive=json.loads((root/'automation/pce-first-releases.json').read_bytes())
cpi_pending=cpi_needs_refresh(extra,max(bls['cpi'],state.get('cpi_through','')))
ppi_pending=any(extra.get(key,{}).get('through','')<bls['ppi'] for key in PPI_IDS)
vintages_pending=any(bls[release] and bls[release] not in archive[key]['observations']
                     for release, keys in (('cpi', ('cpi','core_cpi')), ('ppi', ('ppi','ppi_ex_food_energy')))
                     for key in keys)
# A headline release can precede ALFRED publication of the industry vintages.
components=json.loads((root/'automation/pce-component-releases.json').read_bytes())
vintages_pending |= any(bls[release] and bls[release] not in components.get(code,{}).get('observations',{})
                        for release, codes in (('ppi',PPI_COMPONENTS),('cpi',CPI_COMPONENTS)) for code in codes)
# Retry if the precise index vintage trails the aggregate release.
for key, (code, _) in CORE_VINTAGES.items():
    latest = max(archive[key]['observations'], default='')
    vintages_pending |= bool(latest and latest not in components.get(code, {}).get('observations', {}))
imports_pending=any(extra.get(key,{}).get('through','')<bls['imports'] for key in IMPORT_IDS)
detail_pending=detail['through']<bls['cpi']
cpi_contributions_pending=cpi_contributions_needs_refresh(extra,extra.get('cpi',{}).get('through',''))
median_pending='median_pce' not in extra or extra['median_pce']['through']<gate.get('expected_month','')
sf_expected=max(state['bea_through'],gate.get('expected_month',''))
sf_pending=sf_needs_refresh(extra,sf_expected)
contributions_pending=pce_derived_pending(extra,state['bea_through'],state.get('bea_release_date'))
sd_pending=sd_needs_refresh(extra,sf_expected)
ismi_pending=ismi_needs_refresh(extra,sf_expected)
nonhousing_pending='pce_nonhousing_services' not in extra or extra['pce_nonhousing_services']['through']<sf_expected
expectation_path=root/'automation/expectations-state.json'
expectation_state=json.loads(expectation_path.read_text()) if expectation_path.exists() else {}
barometer_state=root/'automation/barometer-state.json'
spot_due=heatmap_oil_due(json.loads(HEATMAP_OIL_PATH.read_bytes()),now)
oil_due=wti_refresh_due(json.loads(barometer_state.read_bytes()) if barometer_state.exists() else {},now)
expectation_pending=ny_sce_needs_refresh(extra,now) or expectations_due(expectation_state,now) or not state.get('recessions') or release_dates_due(expectation_state,now) or not state.get('source_releases')
spf_summary=json.loads((root/'automation/spf-inflation.json').read_bytes())
spf_pending=spf_summary['survey'] != extra['exp_spf_cpi_1']['source_period']
pending=spf_pending or gate['run_update'] or state['dallas_through'] < gate.get('expected_month','') or cpi_pending or ppi_pending or vintages_pending or cpi_contributions_pending or imports_pending or rents_need_refresh(extra,previous_month) or median_pending or sf_pending or contributions_pending or sd_pending or ismi_pending or nonhousing_pending or expectation_pending or os.environ.get('FORCE')=='true'
print(json.dumps({**gate,'bls_expected':bls,'fetch_sources':pending,'check_wti':oil_due,'check_heatmap_oil':spot_due,'fetch_cpi_detail':detail_pending}))
if os.environ.get('GITHUB_OUTPUT'):
    with open(os.environ['GITHUB_OUTPUT'],'a',encoding='utf-8') as output:
        output.write('fetch_sources='+str(pending).lower()+'\n')
        output.write('check_heatmap_oil='+str(spot_due).lower()+'\n')
        output.write('check_wti='+str(oil_due).lower()+'\n')
        output.write('fetch_cpi_detail='+str(detail_pending).lower()+'\n')
        output.write('cpi_expected='+bls['cpi']+'\n')
        output.write('ppi_expected='+bls['ppi']+'\n')
        output.write('imports_expected='+bls['imports']+'\n')
