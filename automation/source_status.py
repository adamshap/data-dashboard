"""Source-specific freshness checks without data-processing dependencies."""
from datetime import datetime, timedelta, timezone
from inflation_breadth_ids import CPI_IDS as BREADTH_IDS
SF_CONTRIBUTION_IDS=('pce_contrib_cyclical','pce_contrib_acyclical')
SF_IDS=('cyclical_pce','acyclical_pce',*SF_CONTRIBUTION_IDS)
SD_IDS=tuple(f'{kind}_{scope}_pce' for scope in ('headline','core') for kind in ('supply','demand','ambiguous'))
CPI_IDS=frozenset(BREADTH_IDS)|frozenset(('cpi','core_cpi','cpi_ex_shelter','cpi_food','cpi_energy','cpi_core_goods','cpi_services_ex_energy','cpi_shelter','cpi_rent','cpi_oer','median_cpi','trimmed_cpi','sticky_cpi','flexible_cpi','core_sticky_cpi','core_flexible_cpi'))
PPI_IDS=frozenset(('ppi','ppi_core'))
IMPORT_IDS=frozenset(('import_prices','import_nonfuel'))
RENT_IDS=frozenset(('zillow_zori',))

def rents_need_refresh(series,expected_month):
    return any(key not in series or series[key]['through']<expected_month for key in RENT_IDS)

def producer_import_needs_refresh(series,expected_month):
    return any(key not in series or series[key]['through']<expected_month for key in PPI_IDS|IMPORT_IDS)

def cpi_needs_refresh(series,expected_month):
    return any(key not in series or series[key].get('source_as_of',series[key]['through'])<expected_month for key in CPI_IDS)

def cpi_contributions_needs_refresh(series, cpi_through):
    return any(series.get(key, {}).get('through', '') < cpi_through
               for key in ('cpi_contrib_headline_housing', 'cpi_contrib_core_housing'))

def sf_needs_refresh(series,expected_month):
    return any(key not in series or series[key]['through']<expected_month for key in SF_IDS)

def sd_needs_refresh(series,expected_month):
    return any(key not in series or series[key]['through']<expected_month for key in SD_IDS)

def ismi_needs_refresh(series,expected_month):
    return 'ismi' not in series or series['ismi']['through']<expected_month

def expectations_due(state,now):
    try:
        checked=datetime.fromisoformat(state['checked_at'])
        return checked.tzinfo is None or now-checked>=timedelta(hours=6)
    except (KeyError,TypeError,ValueError):return True
