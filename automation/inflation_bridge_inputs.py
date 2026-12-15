"""Dated oil and breadth predictors shared by the inflation bridge and its replay."""
from datetime import date, timedelta
from functools import lru_cache
import math

from industry_ppi import CODES
from pce_wti import OILS, load_prices, market_prices, oil_signal


@lru_cache(maxsize=8192)
def offset(period, months):
    year, month = map(int, period.split("-"))
    year, month = divmod(year * 12 + month - 1 + months, 12)
    return f"{year}-{month+1:02}"


def distance(period, other):
    return 12 * (int(other[:4]) - int(period[:4])) + int(other[-2:]) - int(period[-2:])


class BridgePanel:
    """Keep release dates distinct from the month each observation describes."""

    def __init__(self, snapshot, history, *, live_as_of=None, include_oil=True):
        # Many walk-forward origins use the same historical lags and day counts.
        # Keep these only for the lifetime of this snapshot.
        self.training = {}
        self.oil = {}
        if include_oil:
            self.oil = market_prices(live_as_of) if live_as_of else {k: load_prices(k) for k in OILS}
        # Earlier stages use the last published industry changes. Once the
        # target PPI arrives the detailed bridge takes over, without duplication.
        self.industry = {key:history[code] for key,code in CODES.items() if code in history}
        self.breadth = {}
        for series in snapshot["series"]:
            if series.get("measure_type") != "breadth":
                continue
            family = "cpi" if series["family"] == "CPI" else "headline"
            release = snapshot.get("source_releases", {}).get(series["source"], {})
            for rate in ("reported", "monthly"):
                dates = {}
                for period, value in zip(snapshot["dates"], series["rates"][rate], strict=True):
                    if value is None:
                        continue
                    # Breadth uses revised component indexes. Use the first release
                    # calendar for timing, never a category from an unreleased month.
                    stamp = history[family].get(period, [None])[0]
                    if not stamp and period == series["through"]:
                        stamp = series.get("source_release_date") or (
                            release.get("date") if release.get("period") == period else None)
                    if stamp:
                        dates[period] = (stamp, value)
                name = series["id"] + ("_monthly" if rate == "monthly" else "")
                self.breadth[name] = dates

    def inputs(self, period, origin, signals, *, live=False):
        # Use the close actually available on the live feed. Historical evaluations
        # leave a week for the legacy weekly price archive to have been published.
        cutoff = origin if live else (date.fromisoformat(origin) - timedelta(days=7)).isoformat()
        columns = {}
        for key, market in self.oil.items():
            for month in sorted(market, reverse=True):
                if month > cutoff[:7]:
                    continue
                quote = oil_signal(market, month, cutoff)
                if not quote:
                    continue
                # Keep target-month oil when a newer partial month is already
                # available for a pending PCE release. Do not count it twice.
                if month > period:
                    target = oil_signal(market, period, cutoff)
                    if target:
                        columns[key + "_target"] = (period, target[0], None, target[2])
                columns[key] = (month, quote[0], quote[1] if month == cutoff[:7] else None, quote[2])
                break
        lagged = {} if {"ppi", "ppi_ex_food_energy"}.intersection(signals) else self.industry
        for key, values in lagged.items():
            for lag in (1, 2, 3):
                month = offset(period, -lag)
                item = values.get(month)
                if item and item[0] <= origin:
                    columns[key] = (month, item[1], None, item[0])
                    break
        for name, values in self.breadth.items():
            # CPI breadth for the target month requires a same-month CPI print.
            # PCE breadth for the target month would disclose the PCE release.
            allow_current = name.startswith("cpi_") and "cpi" in signals
            last = period if allow_current else offset(period, -1)
            for month in reversed(values):
                published, value = values[month]
                if month <= last and published <= origin:
                    columns[name] = (month, value, None, published)
                    break
        return BridgeInputs(self, period, columns)


class BridgeInputs:
    def __init__(self, panel, period, columns):
        self.panel = panel
        self.values = {name: row[1] for name, row in columns.items()}
        self.dates = {name: row[3] if name.startswith("commodity_") else row[0] for name, row in columns.items()}
        specs = tuple((name.removesuffix("_target"), distance(period, month), days)
                      for name, (month, _, days, _) in columns.items())
        self.specs = specs
        self.training = panel.training.setdefault(specs, {})

    def without_cpi_breadth(self):
        # Match the core backtest. Historical CPI breadth vintages are incomplete.
        import copy
        filtered = copy.copy(self)
        filtered.values = {k:v for k,v in self.values.items() if not k.startswith("cpi_breadth")}
        filtered.dates = {k:v for k,v in self.dates.items() if k in filtered.values}
        filtered.specs = tuple(s for s in self.specs if not s[0].startswith("cpi_breadth"))
        filtered.training = self.panel.training.setdefault(filtered.specs, {})
        return filtered

    def training_row(self, period, release):
        # Match the live lags and partial-month trading-day count in each past
        # example. No observation may reveal the target before its release.
        cache_key = (period, release)
        if cache_key in self.training:
            return self.training[cache_key]
        cutoff = (date.fromisoformat(release) - timedelta(days=8)).isoformat()
        row = []
        for key, lag, days in self.specs:
            month = offset(period, lag)
            if key in self.panel.oil:
                oil = oil_signal(self.panel.oil[key], month, cutoff, days)
                row.append(oil[0] if oil else math.nan)
            else:
                source = self.panel.industry if key in self.panel.industry else self.panel.breadth
                item = source[key].get(month)
                row.append(item[1] if item and item[0] < release else math.nan)
        self.training[cache_key] = row
        return row
