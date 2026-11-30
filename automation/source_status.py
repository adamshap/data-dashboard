"""Source-specific freshness checks without data-processing dependencies."""
from datetime import datetime, timedelta, timezone
SF_IDS=('cyclical_pce','acyclical_pce')
SD_IDS=tuple(f'{kind}_{scope}_pce' for scope in ('headline','core') for kind in ('supply','demand','ambiguous'))

def sf_needs_refresh(series,expected_month):
    return any(key not in series or series[key]['through']<expected_month for key in SF_IDS)

def sd_needs_refresh(series,expected_month):
    return any(key not in series or series[key]['through']<expected_month for key in SD_IDS)

def expectations_due(state,now):
    try:
        checked=datetime.fromisoformat(state['checked_at'])
        return checked.tzinfo is None or now-checked>=timedelta(hours=6)
    except (KeyError,TypeError,ValueError):return True
