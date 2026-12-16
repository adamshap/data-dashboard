"""Identify the dashboard data inputs used by a Pages build."""
from hashlib import sha256

DATA_INPUTS = (
    "data.json", "spending-data.json", "labor-data.json",
    "financial-data.json", "fiscal-data.json", "education-data.json",
    "demographics-data.json", "pce-detail-data.json.gz",
    "cpi-detail-data.json.gz", "treasury-curves.json.gz", "stock-closes.json.gz", "bea-quantity-data.json.gz",
    "barometer.json", "barometer-quarter.json", "barometer-year.json", "barometer-measures.json",
    "activity-barometer.json", "gdp-forecast.json", "gdp-year-forecast.json",
    "wage-barometer.json", "tightness-barometer.json", "employment-barometer.json",
    "automation/pce-first-releases.json", "automation/pce-component-releases.json",
    "automation/pce-wti-daily.csv", "automation/pce-brent-daily.csv", "automation/heatmap-oil.json",
    "assets/briefing-compensation.json", "automation/spf-inflation.json",
)
REVISION_FILE = "dashboard-data-revision.txt"


def data_revision(root):
    digest = sha256()
    for name in DATA_INPUTS:
        digest.update(sha256((root / name).read_bytes()).digest())
    for name in ("projection-data/index.json", "assets/chicago-fed-labor-probabilities.json"):
        if (root / name).is_file():
            digest.update(sha256((root / name).read_bytes()).digest())
    return digest.hexdigest()
