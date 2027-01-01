"""Calendar date for US dashboard release and freshness checks."""
from datetime import datetime
from zoneinfo import ZoneInfo

EASTERN = ZoneInfo("America/New_York")


def today(now=None):
    return (now.astimezone(EASTERN) if now is not None else datetime.now(EASTERN)).date()
