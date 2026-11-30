"""Source-specific freshness checks without data-processing dependencies."""
SF_IDS=('cyclical_pce','acyclical_pce')

def sf_needs_refresh(series,expected_month):
    return any(key not in series or series[key]['through']<expected_month for key in SF_IDS)
