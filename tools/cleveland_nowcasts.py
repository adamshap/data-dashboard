"""Read the Cleveland Fed's latest published monthly inflation nowcasts."""
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import json
import re
from zoneinfo import ZoneInfo

URL = "https://www.clevelandfed.org/indicators-and-data/inflation-nowcasting"
DATA = "https://www.clevelandfed.org/-/media/files/webcharts/inflationnowcasting/nowcast_month.json?sc_lang=en"
SERIES = {
    "headline/now": "PCE Inflation", "core/now": "Core PCE Inflation",
    "cpi/now": "CPI Inflation", "core_cpi/now": "Core CPI Inflation",
}


def day_labels(panel, year, month):
    # Chart separators use labels such as "CPI Nov" instead of dates.
    labels = []
    for entry in panel["categories"][0]["category"]:
        if entry.get("vline") in ("true", True):
            continue
        label = entry["label"]
        if not re.fullmatch(r"\d{2}/\d{2}", label):
            raise ValueError("Invalid Cleveland Fed observation date")
        m, d = map(int, label.split("/"))
        stamp = date(year + int(m < month), m, d)
        if labels and stamp <= labels[-1]:
            raise ValueError("Unordered Cleveland Fed observations")
        labels.append(stamp)
    return labels


def estimates(targets, cutoff, read):
    """Exclude actual releases and never substitute a nearby month or a prior blank."""
    if cutoff.utcoffset() is None:
        raise ValueError("Timezone required")
    close = cutoff.astimezone(ZoneInfo("America/New_York")).date()
    wanted = {k: v for k, v in targets.items() if k in SERIES}
    if not wanted:
        return {}
    panels = json.loads(read(DATA))
    if not isinstance(panels, list) or not panels:
        raise ValueError("Missing Cleveland Fed chart")
    result, seen = {}, set()
    for panel in panels:
        chart = panel["chart"]
        year, month = map(int, chart["subcaption"].split("-"))
        period = f"{year:04d}-{month:02d}"
        if period not in wanted.values():
            continue
        if period in seen or chart["yaxisname"] != "Month-over-month percent change":
            raise ValueError("Duplicate target or wrong inflation horizon")
        seen.add(period)
        days = day_labels(panel, year, month)
        i = next((i for i in reversed(range(len(days))) if days[i] <= close), None)
        if i is None or (close - days[i]).days > 7:
            continue
        series = {s["seriesname"]: s["data"] for s in panel["dataset"]}
        if len(series) != len(panel["dataset"]):
            raise ValueError("Duplicate Cleveland Fed series")
        for key, target in wanted.items():
            if target != period:
                continue
            name = SERIES[key]
            points, actual = series[name], series["Actual " + name]
            if len(points) != len(days) or len(actual) != len(days):
                raise ValueError("Misaligned Cleveland Fed chart")
            point = points[i]
            if point["value"] == "" or any(t["value"] != "" for t in actual[:i + 1]):
                continue
            if point["tooltext"].split("{br}")[1] != days[i].strftime("%m/%d"):
                raise ValueError("Inconsistent Cleveland Fed observation date")
            try:
                value = Decimal(str(point["value"]))
                if not value.is_finite() or abs(value) > 100:
                    raise ValueError("Invalid monthly percent change")
                rounded = value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            except InvalidOperation as exc:
                raise ValueError("Invalid monthly percent change") from exc
            result[key] = {"value": f"{rounded or 0:.2f}%", "date": days[i].isoformat(), "url": URL}
    return result
