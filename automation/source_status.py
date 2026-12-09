"""Source-specific freshness checks without data-processing dependencies."""
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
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


def wti_refresh_due(state, now):
    """Let an hourly run cover a missed 5 p.m. Pacific oil refresh."""
    local = now.astimezone(ZoneInfo('America/Los_Angeles'))
    close = local.replace(hour=17, minute=0, second=0, microsecond=0)
    if local < close:
        return False
    try:
        checked = datetime.fromisoformat(state['wti_checked_at'])
        return checked.tzinfo is None or checked < close
    except (KeyError, TypeError, ValueError):
        return True

def ny_sce_needs_refresh(series, now):
    """Keep checking for the prior month's SCE after the release window opens."""
    today = now.astimezone(ZoneInfo('America/New_York')).date()
    if today.day < 5:
        return False
    previous = (today.replace(day=1)-timedelta(days=1)).strftime('%Y-%m')
    return any(series.get(f'exp_ny_{horizon}', {}).get('through', '') < previous
               for horizon in (1, 3, 5))

def ny_sce_retry_due(series, runs, now):
    if not ny_sce_needs_refresh(series, now) or any(run['status'] != 'completed' for run in runs):
        return False
    cutoff = now-timedelta(minutes=75)
    return not any(datetime.fromisoformat(run['createdAt']) >= cutoff for run in runs)
