"""Refresh Chart Genie's monthly financial and fiscal histories from publishers."""
import argparse
import csv
from calendar import monthrange
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from hashlib import sha256
from io import BytesIO, StringIO
import json
import math
import re
from pathlib import Path
from statistics import mean
from time import sleep
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zipfile import BadZipFile, ZipFile

from openpyxl import load_workbook
from news_series import NEWS_GROUPS, feeds as news_feeds

ROOT = Path(__file__).resolve().parents[1]
TREASURY = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates"
FISCAL_API = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/"
MTS_PAGE = "https://fiscaldata.treasury.gov/datasets/monthly-treasury-statement/"
DEBT_PAGE = "https://fiscaldata.treasury.gov/datasets/debt-to-the-penny/"
MSPD_PAGE = "https://fiscaldata.treasury.gov/datasets/monthly-statement-public-debt/"
DEBT_HISTORY_PAGE = "https://fiscaldata.treasury.gov/datasets/historical-debt-outstanding/"
DEBT_LIMIT_PAGE = "https://fiscaldata.treasury.gov/datasets/daily-treasury-statement/debt-subject-to-limit"
NYFED = "https://www.newyorkfed.org/markets/reference-rates"
NYFED_API = "https://markets.newyorkfed.org/api/rates/"
SF_FED_PROXY = "https://www.frbsf.org/research-and-insights/data-and-indicators/proxy-funds-rate/"
SF_FED_PROXY_BOOK = "https://www.frbsf.org/wp-content/uploads/proxy-funds-rate-data.xlsx"
FED_RESEARCH = "https://www.federalreserve.gov/econres/economic-research-data.htm"
MORTGAGE = "https://www.freddiemac.com/pmms"
REDFIN_HOME_SALES = "https://www.redfin.com/news/data-center/existing-home-sales/"
REDFIN_DOWNLOADS = "https://www.redfin.com/news/data-center/downloads/"
REDFIN_HOME_SALES_CSV = (
    "https://redfin-public-data.s3.us-west-2.amazonaws.com/redfin_data_center/ehs/monthly/country.csv"
)
BEA = "https://www.bea.gov/data/gdp/gross-domestic-product"
GDP_BOOK = "https://apps.bea.gov/national/Release/XLS/Survey/Section1All_xls.xlsx"

TRADE_DATA = "https://www.bea.gov/international/detailed-trade-data"
TRADE_ARCHIVE = "https://apps.bea.gov/international/zip/IDS0182"
TRADE_GROUP = "International trade"
AI_IMPORT_CODES = (
    "M21300", "M21301", "M21320", "M21400",  # Computers, accessories, semiconductors, telecom equipment
    "M14200", "M14220", "M14240", "M14250", "M14260", "M14290",  # Nonprecious metals
)
OIL_EXPORT_BASELINE = "2026-02-28"

FINANCIAL_GROUPS = ("Policy & funding rates", "Treasury yields", "Yield curve spreads",
                    "Credit & financial conditions", "Mortgage rates", "Stock indexes",
                    "Energy commodities", "Metals", "Agricultural commodities", "Dollar & exchange rates", "Fed balance sheet", "Commodity indexes",
                    "Household wealth", "Wealth distribution", TRADE_GROUP,
                    "Commercial bank credit", "Money stock", "Reserve aggregates", "Market valuation",
                    "Chicago Fed labor market indicators", "Housing market", "Labor market", *NEWS_GROUPS)
FISCAL_GROUPS = ("Budget balance", "Federal receipts", "Federal outlays", "Federal debt", "Share of GDP")


def fetch(url):
    if isinstance(url,str) and url.startswith('https://fred.stlouisfed.org/graph/fredgraph.csv'):
        from fred_download import read
        return read(Request(url,headers={'User-Agent':'Economic-data-dashboard/1.0'}),timeout=25)
    for attempt in range(3):
        try:
            request = url if isinstance(url, Request) or url.startswith("https://fred.stlouisfed.org/") else Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urlopen(request, timeout=25) as response:
                return response.read()
        except OSError:
            if attempt == 2:
                raise
            sleep(2 ** attempt)


def csv_rows(raw):
    return csv.DictReader(StringIO(raw.decode("utf-8-sig")))


def numeric(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def fiscal_rows(endpoint, fields, **filters):
    query = {"fields": ",".join(fields), "sort": "record_date", "page[size]": 10000}
    if filters:
        query["filter"] = ",".join(f"{key}:{value}" for key, value in filters.items())
    page = 1
    while True:
        query["page[number]"] = page
        payload = json.loads(fetch(FISCAL_API + endpoint + "?" + urlencode(query)))
        yield from payload["data"]
        if not payload["links"].get("next"):
            return
        page += 1


def series(id, name, group, source, url, definition, records, *, aliases=(), unit="percent",
           horizon="Percent", aggregation="mean", frequency="Monthly", published=None, minimum=8):
    records = {str(day): round(value, 7) for day, value in records.items() if value is not None}
    if len(records) < minimum:
        raise ValueError(f"Insufficient observations for {name}")
    latest = max(records)
    monthly = {}
    for day, value in sorted(records.items()):
        monthly[day[:7]] = value
    info = dict(id=id, name=name, provider_name=name, group=group, family=group, source=source,
                source_url=url, definition=definition, aliases=list(aliases), unit=unit,
                horizon=horizon, frequency=frequency, through=latest[:7],
                source_as_of=latest, chart_only=True, measure_type="published_finance",
                quarter_aggregation=aggregation, partial_month=latest[:7] == date.today().isoformat()[:7]
                and len(latest) == 10 and latest != month_end(latest[:7]))
    if published:
        info["source_release_date"] = published
    return info, monthly


def month_end(month):
    year, number = map(int, month.split("-"))
    return f"{month}-{monthrange(year, number)[1]:02d}"


def monthly_average(values):
    buckets = defaultdict(list)
    for day, value in sorted(values.items()):
        if value is not None:
            buckets[day[:7]].append((day, value))
    return {rows[-1][0]: mean(value for _, value in rows) for rows in buckets.values()}


def yield_file(kind, year, download=fetch):
    url = f"{TREASURY}/daily-treasury-rates.csv/{year}/all?" + urlencode(
        {"type": kind, "field_tdr_date_value": year, "_format": "csv"})
    rows = csv_rows(download(url))
    return {datetime.strptime(row["Date"], "%m/%d/%Y").date().isoformat():
            {key.lower(): numeric(value) for key, value in row.items() if key and key != "Date"}
            for row in rows}


def treasury_yields(previous):
    this_year = date.today().year
    first_year = this_year - 1 if previous else 1990
    nominal_kind, real_kind = "daily_treasury_yield_curve", "daily_treasury_real_yield_curve"
    requests = [(kind, year) for kind, start in [(nominal_kind, first_year), (real_kind, max(2003, first_year))]
                for year in range(start, this_year + 1)]
    calendars = {nominal_kind: {}, real_kind: {}}
    with ThreadPoolExecutor(max_workers=6) as pool:
        for (kind, _), rows in zip(requests, pool.map(lambda item: yield_file(*item), requests)):
            calendars[kind].update(rows)
    nominal, real = calendars[nominal_kind], calendars[real_kind]
    out = []
    page = f"{TREASURY}/TextView?type={nominal_kind}"

    def add(id, name, dates, column, definition, aliases, group=FINANCIAL_GROUPS[1], unit="percent"):
        observations = monthly_average({day: row.get(column) for day, row in dates.items()})
        if id in previous:
            observations.update({month: value for month, value in previous[id][1].items()
                                 if month < f"{first_year}-01"})
        url = f"{TREASURY}/TextView?type={real_kind}" if dates is real else page
        label = "Percentage points" if unit == "pp" else "Percent"
        out.append(series(id, name, group, "U.S. Treasury · Par yield curves", url,
                          definition + " Monthly average of published trading days.",
                          observations, aliases=aliases, unit=unit, horizon=label))

    for tenor in ("3 mo", "6 mo", "1 yr", "2 yr", "5 yr", "10 yr", "20 yr", "30 yr"):
        n, period = tenor.split()
        duration = "month" if period == "mo" else "year"
        short = "m" if period == "mo" else "y"
        add(f"treasury_{n}{short}", f"{n}-{duration} Treasury yield", nominal, tenor,
            "Nominal par yield on U.S. Treasury securities.",
            [f"{n} {period} treasury", f"treasury {n}{short}", f"{n}{short} treasury yield",
             f"{n}-{duration} yield", f"{n}-{duration} Treasury rate", f"{n}{short} yield"])
    for n in (5, 10, 30):
        add(f"treasury_real_{n}y", f"{n}-year real Treasury yield", real, f"{n} yr",
            "Inflation-adjusted par yield on Treasury Inflation-Protected Securities (TIPS).",
            [f"{n}y real yield", f"{n}-year TIPS yield", f"real {n}-year Treasury", f"{n}yr TIPS"])
    for id, name, shorter, aliases in [
        ("treasury_10y_2y", "10-year minus 2-year Treasury yield", "2 yr", ["2s10s", "10y-2y", "10 year 2 year spread", "yield curve slope", "Treasury yield curve slope"]),
        ("treasury_10y_3m", "10-year minus 3-month Treasury yield", "3 mo", ["3m10y", "10y-3m", "10-year 3-month spread", "10 year 3 month yield curve"])]:
        spread = {day: {"spread": row["10 yr"] - row[shorter]} for day, row in nominal.items()
                  if row.get("10 yr") is not None and row.get(shorter) is not None}
        add(id, name, spread, "spread", "Difference between the two nominal Treasury yields on the same trading day.",
            aliases, FINANCIAL_GROUPS[2], "pp")
    return out


def policy_rates():
    out = []
    for key, path, start, specs in [
        ("effr", "unsecured/effr", "1993-01-01", [
            ("effective_fed_funds", "Effective federal funds rate", "percentRate", ("fed funds", "fed funds rate", "EFFR", "federal funds rate", "effective funds rate")),
            ("fed_funds_lower", "Fed funds target range · Lower bound", "targetRateFrom", ("target rate lower bound", "fed funds target lower limit")),
            ("fed_funds_upper", "Fed funds target range · Upper bound", "targetRateTo", ("target rate upper bound", "fed funds target upper limit")),
            ("fed_funds_midpoint", "Fed funds target range · Midpoint", "midpoint", ("Fed policy rate", "Fed target rate", "federal funds target midpoint", "FOMC target midpoint"))]),
        ("sofr", "secured/sofr", "2018-04-01", [
            ("sofr", "Secured Overnight Financing Rate (SOFR)", "percentRate", ("SOFR rate", "overnight repo rate", "secured overnight rate"))])]:
        records = json.loads(fetch(f"{NYFED_API}{path}/search.json?startDate={start}"))["refRates"]
        for row in records:
            lower, upper = (numeric(row.get(field)) for field in ("targetRateFrom", "targetRateTo"))
            # A single policy target preceded the target range. Both bounds represent that point.
            if key == "effr" and lower is not None and upper is None:
                row["targetRateTo"] = upper = lower
            row["midpoint"] = mean((lower, upper)) if None not in (lower, upper) else None
        for id, name, field, aliases in specs:
            out.append(series(id, name, FINANCIAL_GROUPS[0], "New York Fed · Reference rates", NYFED + "/" + key,
                              "Monthly average of the FOMC target. Before a range was used, both bounds equal the single target." if field != "percentRate"
                              else "Monthly average of the New York Fed's published daily reference rate.",
                              monthly_average({row["effectiveDate"]: numeric(row.get(field)) for row in records}), aliases=aliases))
    return out


def corporate_credit():
    rows = list(csv_rows(fetch("https://www.federalreserve.gov/econresdata/notes/feds-notes/2016/files/ebp_csv.csv")))
    return [series(id, name, FINANCIAL_GROUPS[3], "Federal Reserve Board · Corporate credit", FED_RESEARCH,
                   definition, {row["date"][:7]: numeric(row[field]) for row in rows},
                   aliases=aliases, unit="pp", horizon="Percentage points")
            for id, name, field, definition, aliases in [
                ("gz_credit_spread", "Corporate credit spread (Gilchrist–Zakrajšek)", "gz_spread",
                 "Gilchrist–Zakrajšek spread on U.S. nonfinancial corporate bonds over comparable Treasury securities.",
                 ("credit spread", "corporate credit spread", "GZ spread", "corporate bond spread")),
                ("excess_bond_premium", "Excess bond premium", "ebp",
                 "Part of the Gilchrist–Zakrajšek spread beyond the component explained by expected defaults.",
                 ("EBP", "excess premium", "corporate bond risk premium"))]]


def financial_conditions():
    rows = csv_rows(fetch("https://www.federalreserve.gov/econres/notes/feds-notes/fci_g_public_monthly_3yr.csv"))
    return [series("fci_growth", "Financial Conditions Impulse on Growth (FCI-G)", FINANCIAL_GROUPS[3],
                   "Federal Reserve Board · Financial conditions", FED_RESEARCH,
                   "Estimated effect of financial conditions on real GDP growth over the next year, using the three-year lookback. Positive readings indicate a drag on growth.",
                   {row["date"][:7]: numeric(row["FCI-G Index (baseline)"]) for row in rows},
                   aliases=("financial conditions impulse", "FCI-G", "Fed financial conditions impulse"),
                   unit="pp", horizon="Percentage points")]


def term_premium():
    page = "https://www.newyorkfed.org/research/data_indicators/term-premia-tabs"
    rows = csv_rows(fetch("https://www.newyorkfed.org/medialibrary/media/research/data_indicators/acmPlot_data.csv"))
    return [series("treasury_term_premium_10y", "10-year Treasury term premium (ACM)", FINANCIAL_GROUPS[2],
                   "New York Fed · ACM Treasury term premium", page,
                   "End-of-month 10-year term premium estimated by Adrian, Crump, and Moench.",
                   {datetime.strptime(row["RunDates"], "%d-%b-%Y").date().isoformat(): numeric(row["TERMYld"]) for row in rows},
                   aliases=("term premium", "ACM term premium", "10-year term premium", "10y term premium"),
                   unit="pp", horizon="Percentage points", aggregation="last")]


def chicago_conditions():
    page = "https://www.chicagofed.org/research/data/nfci/current-data"
    data = fetch("https://api.data.chicagofed.org/NFCI/nfci-data-series-csv.csv")
    rows = list(csv_rows(data))
    return [series(id, name, FINANCIAL_GROUPS[3], "Chicago Fed · NFCI", page,
                   description + " Monthly average of weekly readings. Positive readings indicate tighter conditions.",
                   monthly_average({datetime.strptime(row["Friday_of_Week"], "%m/%d/%Y").date().isoformat():
                                    numeric(row[column]) for row in rows}), aliases=aliases,
                   unit="index_level", horizon="Index")
            for id, name, column, description, aliases in [
                ("nfci", "National Financial Conditions Index (NFCI)", "NFCI",
                 "Chicago Fed's broad measure of U.S. financial conditions.", ("NFCI", "Chicago Fed financial conditions")),
                ("anfci", "Adjusted National Financial Conditions Index (ANFCI)", "ANFCI",
                 "Financial conditions after accounting for their relationship with economic conditions.", ("ANFCI", "adjusted financial conditions"))]]


def financial_stress():
    page = "https://www.financialresearch.gov/financial-stress-index/"
    data = json.loads(fetch(page + "data/fsi.json"))["OFRFSI"]["data"]
    values = {datetime.fromtimestamp(timestamp / 1000, UTC).date().isoformat(): numeric(value) for timestamp, value in data}
    return [series("ofr_financial_stress", "OFR Financial Stress Index", FINANCIAL_GROUPS[3],
                   "Office of Financial Research · Financial Stress Index", page,
                   "Monthly average of the daily global financial stress index. Positive values indicate above-average stress.",
                   monthly_average(values), aliases=("financial stress", "market stress", "financial stress index", "OFR FSI"),
                   unit="index_level", horizon="Index")]


def involuntary_part_time():
    code = "LNS12032194"
    url = "https://fred.stlouisfed.org/series/" + code
    records = {month_end(row["observation_date"][:7]): numeric(row[code])
               for row in csv_rows(fetch("https://fred.stlouisfed.org/graph/fredgraph.csv?id=" + code))}
    return [series(
        code.lower(), "Employed part time for economic reasons", "Labor market", "BLS via FRED", url,
        "Seasonally adjusted number of people employed part time for economic reasons in the CPS.",
        records, aliases=("PTER", "involuntary PT", "involuntary part-time employment"),
        unit="thousands", horizon="Thousands of people",
    )]


def redfin_home_sales():
    records = {}
    for row in csv_rows(fetch(REDFIN_HOME_SALES_CSV)):
        if row["REGION NAME"] != "National" or row["FREQUENCY"] != "Monthly":
            continue
        period = date.fromisoformat(row["PERIOD END"]).isoformat()
        value = numeric(row["SEASONALLY ADJUSTED ANNUAL RATE"])
        if period in records or period != month_end(period[:7]) or value is None or value <= 0:
            raise ValueError("Invalid Redfin national home sales observation")
        records[period] = value / 1_000_000
    item, values = series(
        "redfin_existing_home_sales", "Existing home sales (Redfin)", "Housing market",
        "Redfin", REDFIN_HOME_SALES,
        "Redfin's estimate of U.S. closed resales, seasonally adjusted at an annual rate. "
        "Redfin calibrates regional estimates to historical NAR totals. "
        "Data provided by Redfin for noncommercial use. CSV downloads are unavailable for this series.",
        records, aliases=("existing home sales", "existing house sales", "existing homes sold",
                          "home resales", "redfin existing home sales"),
        unit="home_sales_millions", horizon="Millions of homes (SAAR)",
    )
    item.update(csv_download=False, source_license=REDFIN_DOWNLOADS)
    return [(item, values)]


def mortgage_rates():
    book = load_workbook(BytesIO(fetch(MORTGAGE + "/docs/historicalweeklydata.xlsx")), read_only=True, data_only=True)
    try:
        rows = [row for row in book.active.iter_rows(min_row=8, max_col=4, values_only=True) if isinstance(row[0], datetime)]
    finally:
        book.close()
    return [series(id, f"{term}-year fixed mortgage rate", FINANCIAL_GROUPS[4],
                   "Freddie Mac · Primary Mortgage Market Survey", MORTGAGE,
                   "Monthly average of Freddie Mac's weekly U.S. conforming fixed-rate mortgage rates.",
                   monthly_average({row[0].date().isoformat(): numeric(row[column]) for row in rows}),
                   aliases=(f"{term}yr mortgage", f"{term}y mortgage rate", f"{term}-year mortgage",
                            *(("mortgage rate", "mortgage rates") if term == 30 else ())), published=max(row[0].date().isoformat() for row in rows if numeric(row[column]) is not None))
            for id, term, column in [("mortgage_rate_30y", 30, 1), ("mortgage_rate_15y", 15, 3)]]


WORLD_BANK = "https://www.worldbank.org/en/research/commodity-markets"
COMMODITIES = (
    ("brent", "Crude oil, Brent", "Brent crude oil", "barrel", 6, ("brent", "brent oil", "brent prices")),
    ("wti", "Crude oil, WTI", "WTI crude oil", "barrel", 6, ("wti", "oil prices", "crude oil prices", "west texas intermediate")),
    ("natural_gas", "Natural gas, US", "Henry Hub natural gas", "MMBtu", 6, ("natural gas", "henry hub", "natural gas prices")),
    ("coal", "Coal, Australian", "Australian thermal coal", "metric ton", 6, ("coal", "coal price")),
    ("gold", "Gold", "Gold", "troy ounce", 7, ("gold price", "gold prices", "spot gold")),
    ("silver", "Silver", "Silver", "troy ounce", 7, ("silver price", "silver prices", "spot silver")),
    ("copper", "Copper", "Copper", "metric ton", 7, ("copper price", "copper prices")),
    ("aluminum", "Aluminum", "Aluminum", "metric ton", 7, ("aluminium price", "aluminum prices")),
    ("iron", "Iron ore, cfr spot", "Iron ore", "dry metric ton", 7, ("iron ore price", "iron ore prices")),
    ("platinum", "Platinum", "Platinum", "troy ounce", 7, ("platinum price", "platinum prices")),
    ("wheat", "Wheat, US HRW", "U.S. hard red winter wheat", "metric ton", 8, ("wheat", "wheat price")),
    ("corn", "Maize", "Corn (maize)", "metric ton", 8, ("corn", "corn price", "maize price")),
    ("soybeans", "Soybeans", "Soybeans", "metric ton", 8, ("soybean price", "soy prices")),
    ("coffee", "Coffee, Arabica", "Arabica coffee", "kilogram", 8, ("coffee price", "coffee prices")),
    ("cocoa", "Cocoa", "Cocoa", "kilogram", 8, ("cocoa price", "cocoa prices")),
)


def commodity_prices(raw=None):
    if raw is None:
        page = fetch(WORLD_BANK).decode()
        url = re.search(r'https://thedocs[.]worldbank[.]org/[^"<>]+/CMO-Historical-Data-Monthly[.]xlsx', page)
        if not url:
            raise ValueError("World Bank monthly workbook link is unavailable")
        raw = fetch(url[0])
    book = load_workbook(BytesIO(raw), read_only=True, data_only=True)
    try:
        rows = list(book["Monthly Prices"].values)
        indices = list(book["Monthly Indices"].values)
    finally:
        book.close()
    published = datetime.strptime(rows[3][0].removeprefix("Updated on "), "%B %d, %Y").date().isoformat()
    header = [value.strip() if isinstance(value, str) else value for value in rows[4]]
    result = []
    for key, column, label, denomination, group, aliases in COMMODITIES:
        i = header.index(column)
        values = {row[0].replace("M", "-"): row[i] for row in rows[6:]
                  if isinstance(row[0], str) and re.fullmatch(r"[0-9]{4}M[0-9]{2}", row[0])
                  and isinstance(row[i], (int, float)) and math.isfinite(row[i])}
        result.append(series("commodity_" + key, label, FINANCIAL_GROUPS[group], "World Bank: Commodity Price Data (Pink Sheet)",
                             WORLD_BANK, "World Bank monthly benchmark commodity prices, nominal U.S. dollars. CC BY 4.0.",
                             values, aliases=aliases, unit="commodity_price", horizon=f"USD per {denomination}",
                             published=published))
    index_specs = (
        ("all", "Total Index", "Commodity price index", ("commodities", "commodity index", "all commodity prices")),
        ("energy", "Energy", "Energy commodity price index", ("energy commodity prices", "energy commodities index")),
        ("nonenergy", "Non-energy **", "Non-energy commodity price index", ("non energy commodities", "nonenergy index")),
        ("agriculture", "Agriculture **", "Agricultural commodity price index", ("agriculture prices", "agricultural commodities index")),
        ("metals", "Metals  & Minerals", "Metals and minerals price index", ("industrial metal prices", "metals index")),
        ("precious", "Precious Metals", "Precious metals price index", ("precious metals prices", "precious metals index")),
    )
    headings = {name.strip(): i for row in indices[5:9] for i, name in enumerate(row)
                if isinstance(name, str) and name.strip()}
    for key, column, label, aliases in index_specs:
        i = headings[column]
        values = {row[0].replace("M", "-"): row[i] for row in indices[9:]
                  if isinstance(row[0], str) and re.fullmatch(r"[0-9]{4}M[0-9]{2}", row[0])
                  and isinstance(row[i], (int, float)) and math.isfinite(row[i])}
        result.append(series("commodity_index_" + key, label, FINANCIAL_GROUPS[11],
                             "World Bank: Commodity Price Data (Pink Sheet)", WORLD_BANK,
                             "World Bank commodity price index, based on nominal U.S. dollars. CC BY 4.0.",
                             values, aliases=aliases, unit="index_level", horizon="Index (2010 = 100)",
                             published=published))
    return result


def federal_reserve_series(specs, group, *, start=None):
    observations = {}
    for code, name, unit, horizon, aliases in specs:
        link = "https://fred.stlouisfed.org/series/" + code
        query = {"id": code}
        if start:
            query["cosd"] = start
        raw = fetch("https://fred.stlouisfed.org/graph/fredgraph.csv?" + urlencode(query))
        rows = csv_rows(raw)
        today = date.today().isoformat()
        by_day = {row["observation_date"]: numeric(row.get(code)) for row in rows if row["observation_date"] <= today}
        if unit == "usd_billions":
            by_day = {day: value / 1000 if value is not None else None for day, value in by_day.items()}
        values = monthly_average(by_day)
        observations[code] = series(code.lower(), name, FINANCIAL_GROUPS[group], "Federal Reserve Board via FRED", link,
                                   "Monthly average of Federal Reserve Board observations distributed by FRED.",
                                   values, aliases=aliases, unit=unit, horizon=horizon)
    return list(observations.values())


def consumer_credit():
    group = FINANCIAL_GROUPS[3]
    specs = (
        ("TOTALSL", "Total consumer credit", ("consumer credit", "consumer credit outstanding",
          "total consumer credit outstanding", "consumer borrowing")),
        ("REVOLSL", "Revolving consumer credit", ("revolving credit", "revolving consumer credit outstanding")),
        ("NONREVSL", "Nonrevolving consumer credit", ("nonrevolving credit", "non-revolving credit",
          "non-revolving consumer credit", "nonrevolving consumer credit outstanding")),
    )
    codes = ",".join(code for code, _, _ in specs)
    raw = fetch("https://fred.stlouisfed.org/graph/fredgraph.csv?" + urlencode({"id": codes}))
    rows = list(csv_rows(raw))
    result = []
    for code, name, aliases in specs:
        balances = {}
        for row in rows:
            value = numeric(row.get(code))
            if value is not None:
                balances[month_end(row["observation_date"][:7])] = value / 1000
        result.append(series(code.lower(), name, group, "Federal Reserve Board · G.19 via FRED",
                             "https://fred.stlouisfed.org/series/" + code,
                             "Consumer credit outstanding, seasonally adjusted. Excludes loans secured by real estate.",
                             balances, aliases=(*aliases, code), unit="usd_billions",
                             horizon="$ billions", aggregation="last"))
    return result


def fed_monthly_catalog(group, release, specs):
    """Read Fed Board series distributed by FRED and preserve their reported units."""
    out = []
    for start in range(0, len(specs), 10):
        batch = specs[start:start + 10]
        rows = list(csv_rows(fetch("https://fred.stlouisfed.org/graph/fredgraph.csv?" +
                                  urlencode({"id": ",".join(spec[0] for spec in batch)}))))
        for code, name, aliases, adjustment, divisor in batch:
            values = {month_end(row["observation_date"][:7]): value / divisor for row in rows
                      if (value := numeric(row[code])) is not None}
            out.append(series(code.lower(), name, group, f"Federal Reserve Board · {release} via FRED",
                              "https://fred.stlouisfed.org/series/" + code,
                              f"{name}. U.S. monthly levels in billions of dollars, {adjustment}.",
                              values, aliases=(code, *aliases), unit="usd_billions", horizon="$ billions"))
    return out


def commercial_bank_credit():
    pairs = (
        ("LOANINV", "LOANINVNSA", "Bank credit", ("bank credit", "commercial bank credit", "total bank credit", "bank credit at commercial banks")),
        ("INVEST", "INVESTNSA", "Securities in bank credit", ("bank investment securities", "investment securities at commercial banks", "bank securities holdings", "securities in bank credit")),
        ("USGSEC", "USGSECNSA", "Treasury and agency securities", ("treasury and agency securities at banks", "bank holdings of Treasury and agency securities")),
        ("OTHSEC", "OTHSECNSA", "Other securities", ("other securities at commercial banks",)),
        ("LOANS", "LOANSNSA", "Loans and leases in bank credit", ("bank loans and leases", "loans and leases", "bank lending", "total bank loans")),
        ("BUSLOANS", "BUSLOANSNSA", "Commercial and industrial loans", ("C&I loans", "C and I loans", "CI loans", "bank business loans", "commercial industrial loans")),
        ("REALLN", "REALLNNSA", "Real estate loans", ("bank real estate loans", "real estate lending at banks")),
        ("CREACBM027SBOG", "CREACBM027NBOG", "Commercial real estate loans", ("CRE loans", "commercial real estate lending", "commercial real estate loans at banks")),
        ("RREACBM027SBOG", "RREACBM027NBOG", "Residential real estate loans", ("residential real estate lending at banks", "bank residential real estate loans")),
        ("CONSUMER", "CONSUMERNSA", "Consumer loans", ("consumer loans", "bank consumer loans", "consumer loans at commercial banks")),
        ("AOLACBM027SBOG", "AOLACBM027NBOG", "All other loans and leases", ("other bank loans", "other commercial bank loans", "other loans and leases", "all other loans and leases")),
    )
    specs = []
    for adjusted, unadjusted, name, aliases in pairs:
        title = name + " · All commercial banks"
        specs.append((adjusted, title, aliases, "seasonally adjusted", 1))
        specs.append((unadjusted, title + " (NSA)",
                      tuple(f"{alias} {suffix}" for alias in aliases for suffix in ("NSA", "unadjusted", "not seasonally adjusted")),
                      "not seasonally adjusted", 1))
    return fed_monthly_catalog("Commercial bank credit", "H.8", specs)


def money_and_reserves():
    stocks = (
        ("M1SL", "M1 money stock", ("M1", "M1 money supply"), "seasonally adjusted", 1),
        ("M1NS", "M1 money stock (NSA)", ("M1 NSA", "M1 unadjusted", "M1 not seasonally adjusted"), "not seasonally adjusted", 1),
        ("M2SL", "M2 money stock", ("M2", "money supply", "money stock", "M2 money supply", "broad money"), "seasonally adjusted", 1),
        ("M2NS", "M2 money stock (NSA)", ("M2 NSA", "M2 unadjusted", "M2 not seasonally adjusted"), "not seasonally adjusted", 1),
        ("M3SL", "M3 money stock (discontinued)", ("M3", "M3 money supply", "M3 money stock"), "seasonally adjusted", 1),
        ("M3NS", "M3 money stock (NSA, discontinued)", ("M3 NSA", "M3 unadjusted"), "not seasonally adjusted", 1),
        ("MDLM", "Other liquid deposits", (), "seasonally adjusted", 1),
        ("STDSL", "Small-denomination time deposits", ("small time deposits",), "seasonally adjusted", 1),
        ("RMFSL", "Retail money market funds", ("retail money market fund balances",), "seasonally adjusted", 1),
    )
    reserves = (
        ("BOGMBASE", "Monetary base", ("base money", "high powered money", "monetary base total"), "not seasonally adjusted", 1),
        ("MBCURRCIR", "Currency in circulation · Monetary base", ("currency in circulation", "currency component of the monetary base"), "not seasonally adjusted", 1),
        ("BOGMBBM", "Reserve balances · Monetary base", ("reserve balances", "bank reserves at the Fed", "monetary base reserve balances"), "not seasonally adjusted", 1),
        ("TOTRESNS", "Total reserves of depository institutions", ("total reserves", "reserve aggregates", "aggregate reserves"), "not seasonally adjusted", 1),
        ("NONBORRES", "Nonborrowed reserves", ("non-borrowed reserves",), "not seasonally adjusted", 1),
        ("BORROW", "Total borrowings from the Federal Reserve", ("borrowed reserves", "Fed borrowings"), "not seasonally adjusted", 1000),
    )
    return fed_monthly_catalog("Money stock", "H.6", stocks) + fed_monthly_catalog("Reserve aggregates", "H.6", reserves)


def reserve_interest_rates():
    specs = (
        ("IORB", "Interest rate on reserve balances (IORB)", ("IORB rate", "interest on reserve balances")),
        ("IOER", "Interest rate on excess reserves (IOER, discontinued)", ("IOER", "interest on excess reserves")),
        ("IORR", "Interest rate on required reserves (IORR, discontinued)", ("IORR", "interest on required reserves")),
    )
    rows = list(csv_rows(fetch("https://fred.stlouisfed.org/graph/fredgraph.csv?id=IORB,IOER,IORR")))
    today = date.today().isoformat()
    return [series(code.lower(), name, "Policy & funding rates", "Federal Reserve Board via FRED",
                   "https://fred.stlouisfed.org/series/" + code,
                   "Federal Reserve administered interest rate. Last available daily reading in each month.",
                   {row["observation_date"]: value for row in rows if row["observation_date"] <= today
                    and (value := numeric(row[code])) is not None},
                   aliases=(code, *aliases), aggregation="last") for code, name, aliases in specs]


def reverse_repo_operations():
    specs = (
        ("RRPTTLD", "Total Fed reverse repo operations", ("total RRP", "total reverse repo", "reverse repos total", "overnight and term reverse repos")),
        ("RRPONTSYD", "Overnight reverse repo operations (ON RRP)", ("ON RRP", "ONRRP", "reverse repo", "overnight RRP", "overnight reverse repo facility")),
        ("RRPTMTSYD", "Term reverse repo operations", ("term RRP", "term reverse repos", "term reverse repurchase agreements")),
    )
    rows = list(csv_rows(fetch("https://fred.stlouisfed.org/graph/fredgraph.csv?id=RRPTTLD,RRPONTSYD,RRPTMTSYD")))
    out = []
    for code, name, aliases in specs:
        values = {row["observation_date"]: value for row in rows
                  if (value := numeric(row[code])) is not None}
        note = " For term operations, months with no reported term award are blank." if code == "RRPTMTSYD" else ""
        out.append(series(code.lower(), name, "Fed balance sheet", "New York Fed · Open market operations via FRED",
                          "https://fred.stlouisfed.org/series/" + code,
                          "Monthly average of reported daily reverse repo operation awards, in billions of dollars." + note,
                          monthly_average(values), aliases=(code, *aliases), unit="usd_billions", horizon="$ billions"))
    return out


def cape_ratio():
    url = "https://datahub.io/core/s-and-p-500"
    rows = csv_rows(fetch("https://raw.githubusercontent.com/datasets/s-and-p-500/main/data/data.csv"))
    values = {row["Date"]: value for row in rows if (value := numeric(row["PE10"])) is not None and value > 0
              and row["Date"][:7] <= date.today().isoformat()[:7]}
    return [series("shiller_cape", "Shiller CAPE ratio", "Market valuation", "Robert J. Shiller via DataHub", url,
                   "U.S. stock price divided by the preceding 10-year average of inflation-adjusted earnings. The newest month can be provisional.",
                   values, aliases=("CAPE", "CAPE ratio", "Shiller PE", "Shiller PE ratio", "P/E10",
                                    "cyclically adjusted price earnings ratio", "S&P 500 CAPE"),
                   unit="ratio", horizon="Price / earnings", aggregation="last")]


def chicago_labor_indicators():
    url = "https://www.chicagofed.org/research/data/chicago-fed-labor-market-indicators/latest-release"
    workbook_url = "https://api.data.chicagofed.org/CFLMI/chi-labor-market-indicators.xlsx"
    workbook = load_workbook(BytesIO(fetch(workbook_url)), read_only=True, data_only=True)
    group = "Chicago Fed labor market indicators"
    editions = {"a": "advance", "f": "final", "r": "revised"}
    percentiles = (16, 25, 50, 75, 84)
    out = []

    def add(id, name, definition, values, aliases=(), unit="percent"):
        out.append(series(id, name, group, "Federal Reserve Bank of Chicago · Labor Market Indicators",
                          url, definition, values, aliases=aliases, unit=unit, minimum=1,
                          horizon="Percentage points" if unit == "pp" else "Percent"))

    def rows(name, title_row):
        entries = iter(workbook[name].iter_rows(min_row=title_row, values_only=True))
        header = next(entries)
        return [dict(zip(header, row)) for row in entries if isinstance(row[0], datetime)]

    try:
        rates = rows("1. Rates", 1)
        for id, field, name, aliases in (
            ("layoffs", "layoffs_other_seps", "Layoffs and other separations rate", ("Chicago Fed separation rate", "Chicago Fed layoffs rate", "Chicago Fed job separations")),
            ("hiring", "hiring_rate_uw", "Hiring rate for unemployed workers", ("Chicago Fed hiring rate", "Chicago Fed job finding rate", "Chicago Fed unemployment outflow rate")),
            ("fcr", "fcr", "Flow-consistent unemployment rate", ("Chicago Fed FCR", "flow consistent unemployment", "flow consistent unemployment rate")),
            ("cps_separations", "s", "CPS-derived job separation rate", ("Chicago Fed CPS separation rate",)),
            ("cps_hiring", "f", "CPS-derived job finding rate", ("Chicago Fed CPS job finding rate",)),
        ):
            add("cflmi_"+id, "Chicago Fed · "+name, name+" from the Chicago Fed Labor Market Indicators workbook.",
                {row["date"].date().isoformat(): numeric(row[field]) for row in rates}, aliases)

        forecasts = rows("2. Chicago Fed Real-Time UR", 2)
        for suffix, edition in editions.items():
            for percentile in percentiles:
                label = f"{percentile}th percentile"
                add(f"cflmi_ur_{edition}_{percentile}", f"{label} · Chicago Fed {edition} unemployment forecast",
                    f"The {label} of the Chicago Fed's {edition} real-time forecast for the U.S. unemployment rate.",
                    {row["date"].date().isoformat(): numeric(row[f"forecast{percentile}{suffix}"]) for row in forecasts},
                    (f"Chicago Fed {edition} UR {label}", f"Chicago Fed {edition} UR p{percentile}"))
        add("cflmi_official_u3", "BLS unemployment rate (unrounded) · Chicago Fed workbook",
            "Official civilian unemployment divided by the civilian labor force, before rounding.",
            {row["date"].date().isoformat(): numeric(row["official_u3"]) for row in forecasts},
            ("Chicago Fed workbook unrounded unemployment rate", "unrounded BLS unemployment rate"))

        contributions = rows("3. Real-Time UR Contributions", 2)
        for edition in editions.values():
            for field, label in (("hiring_rate_uw", "Hiring contribution"), ("layoffs_other_seps", "Separations contribution")):
                values = {row["date"].date().isoformat(): numeric(row[field]) for row in contributions
                          if row["release"] == edition}
                if any(value is not None for value in values.values()):
                    add(f"cflmi_{edition}_{field}_contribution", f"Chicago Fed {edition} UR forecast · {label}",
                        f"{label} to the median unemployment rate forecast in the {edition} release.", values,
                        (f"Chicago Fed {edition} {label}",), "pp")

        probabilities = {}
        probability_rows = iter(workbook["4. Real-Time UR Probs"].values)
        next(probability_rows)
        labels = next(probability_rows)
        for row in probability_rows:
            if not isinstance(row[0], datetime) or row[1] not in editions.values():
                continue
            period = row[0].date().isoformat()[:7]
            bins = [(label.replace("<=", "≤").replace(">=", "≥"), value)
                    for label, raw in zip(labels[2:], row[2:])
                    if label and (value := numeric(raw)) is not None]
            if not bins:
                continue
            if any(not 0 <= value <= 100 for _, value in bins) or abs(sum(value for _, value in bins)-100) > 1:
                raise ValueError(f"Chicago Fed probability bins do not sum to 100 for {period} {row[1]}")
            probabilities.setdefault(period, {})[row[1]] = bins
    finally:
        workbook.close()
    path = ROOT / "assets/chicago-fed-labor-probabilities.json"
    previous = json.loads(path.read_bytes()) if path.exists() else {}
    combined = {key: {**previous.get(key, {}), **probabilities.get(key, {})}
                for key in sorted(previous.keys() | probabilities.keys())}
    temporary = path.with_suffix(".tmp")
    temporary.write_bytes((json.dumps(combined, ensure_ascii=False, separators=(",", ":")) + "\n").encode())
    temporary.replace(path)
    return out


def detailed_trade_rows(archive, direction, basis, codes):
    with ZipFile(BytesIO(archive)) as bundle:
        filename, = (name for name in bundle.namelist()
                     if f"_{direction}_" in name and name.lower().endswith(".xlsx"))
        workbook = load_workbook(BytesIO(bundle.read(filename)), read_only=True, data_only=True)
        try:
            rows = workbook[f"{basis}, SA"].iter_rows(values_only=True, max_col=14)
            if next(rows)[0] != f"Monthly {direction} of Goods, {basis}, SA, in Millions of Dollars":
                raise ValueError("Unexpected BEA detailed trade workbook units")
            if next(rows) != ("Enduse Code", "Year", "Jan", "Feb", "Mar", "Apr", "May", "Jun",
                              "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"):
                raise ValueError("Unexpected BEA detailed trade workbook columns")
            values = {code: {} for code in codes}
            for code, year, *months in rows:
                code = str(code).strip()
                if code not in values:
                    continue
                for month, amount in enumerate(months, 1):
                    value = numeric(amount)
                    if value is None:
                        continue
                    stamp = month_end(f"{year:04d}-{month:02d}")
                    if stamp in values[code]:
                        raise ValueError(f"Duplicate BEA detailed trade observation for {code}")
                    values[code][stamp] = value
        finally:
            workbook.close()
    if not all(values.values()):
        raise ValueError("A required BEA end-use series is missing")
    return values


def trade_series():
    history = fetch(TRADE_ARCHIVE + "-Hist.zip")
    current = fetch(TRADE_ARCHIVE + ".zip")
    def combine(direction, basis, codes):
        old = detailed_trade_rows(history, direction, basis, codes)
        new = detailed_trade_rows(current, direction, basis, codes)
        return {code: old[code] | new[code] for code in codes}

    basket = combine("Imports", "Census-based", AI_IMPORT_CODES)
    imports = combine("Imports", "BP-based", ("MNMGLD",))["MNMGLD"]
    exports = combine("Exports", "BP-based", ("XNMGLD", "X111"))
    gold, oil = exports["XNMGLD"], exports["X111"]
    trade_url = "https://fred.stlouisfed.org/series/BOPGSTB"
    headline = {}
    for row in csv_rows(fetch("https://fred.stlouisfed.org/graph/fredgraph.csv?id=BOPGSTB")):
        amount = numeric(row["BOPGSTB"])
        if amount is not None:
            headline[month_end(row["observation_date"][:7])] = amount / 1000

    dates = set.intersection(*(set(values) for values in basket.values()))
    ai_sensitive = {day: sum(values[day] for values in basket.values()) / 1000 for day in dates}
    excluding_gold = {day: headline[day] - (gold[day] - imports[day]) / 1000
                      for day in headline.keys() & gold.keys() & imports.keys()}
    oil_baseline = oil[OIL_EXPORT_BASELINE]
    adjusted = {day: value - (max(0, oil[day] - oil_baseline) / 1000 if day > OIL_EXPORT_BASELINE else 0)
                for day, value in excluding_gold.items() if day <= OIL_EXPORT_BASELINE or day in oil}
    for name, records, latest in (
        ("AI-sensitive imports", ai_sensitive, max(max(values) for values in basket.values())),
        ("Trade balance excluding gold", excluding_gold, min(max(headline), max(gold), max(imports))),
        ("Trade balance excluding gold and excess oil exports", adjusted, min(max(excluding_gold), max(oil))),
    ):
        year, month = map(int, latest[:7].split("-"))
        if min(records, default="") != "1999-01-31" or max(records) != latest or len(records) != (year - 1999) * 12 + month:
            raise ValueError(f"Incomplete {name} history")

    common = dict(unit="usd_billions", horizon="$ billions", aggregation="sum")
    return [
        series("bopgstb", "U.S. trade balance", TRADE_GROUP, "BEA and Census Bureau via FRED", trade_url,
               "Monthly exports minus imports of goods and services on a balance of payments basis. Seasonally adjusted.",
               headline, aliases=("trade balance", "monthly trade balance", "trade deficit", "US trade deficit",
                                  "goods and services trade balance", "headline trade balance", "BOPGSTB"), **common),
        series("trade_balance_ex_gold", "U.S. trade balance excluding gold", TRADE_GROUP, "Chart Genie · BEA and Census Bureau", TRADE_DATA,
               "Monthly U.S. goods and services balance less net exports of nonmonetary gold on a balance of payments basis. "
               "Gold exports are subtracted and gold imports are added back. Seasonally adjusted.",
               excluding_gold, aliases=("trade balance excluding gold", "trade balance without gold", "trade deficit ex gold"), **common),
        series("trade_balance_ex_gold_oil", "U.S. trade balance excluding gold and excess oil exports", TRADE_GROUP,
               "Chart Genie · BEA and Census Bureau", TRADE_DATA,
               "Trade balance excluding nonmonetary gold, less the positive increase in seasonally adjusted petroleum exports "
               "(end-use code X111) above their February 2026 level from March 2026 onward.",
               adjusted, aliases=("trade balance excluding gold and oil", "trade balance excluding gold and oil export increase",
                                  "trade deficit excluding gold and excess oil exports"), **common),
        series("ai_sensitive_imports", "AI-sensitive imports", TRADE_GROUP, "Chart Genie · Census Bureau and BEA", TRADE_DATA,
               "Sum of seasonally adjusted monthly Census-basis imports of computers, computer accessories, semiconductors, "
               "telecommunications equipment, bauxite and aluminum, copper, nickel, tin, zinc, and other nonferrous metals. "
               "These end-use categories also serve buyers outside data centers.",
               ai_sensitive, aliases=("imports exposed to data centers", "AI-related imports", "data center imports",
                                      "AI-sensitive imports", "imports exposed to AI"), **common),
    ]


def proxy_funds_rate():
    book = load_workbook(BytesIO(fetch(SF_FED_PROXY_BOOK)), read_only=True, data_only=True)
    try:
        table = book["Monthly"].values
        if next(table) != ("Date", "Effective funds rate", "Proxy funds rate"):
            raise ValueError("Unexpected SF Fed monthly proxy funds rate columns")
        values = {}
        for stamp, _, proxy in table:
            if stamp is None and proxy is None:
                continue
            day = stamp.date() if isinstance(stamp, datetime) else date.fromisoformat(str(stamp))
            key = day.isoformat()
            value = numeric(proxy)
            if value is None or key != month_end(key[:7]) or key in values:
                raise ValueError("Invalid SF Fed proxy funds rate observation")
            values[key] = value
    finally:
        book.close()
    first, last = min(values), max(values)
    if first != "1976-06-30" or len(values) != (int(last[:4])-1976)*12+int(last[5:7])-5:
        raise ValueError("Incomplete SF Fed monthly proxy funds rate history")
    return [series("sf_fed_proxy_funds_rate", "SF Fed proxy funds rate", FINANCIAL_GROUPS[0],
                   "Federal Reserve Bank of San Francisco", SF_FED_PROXY,
                   "Published monthly estimate of the effective funds rate implied by prevailing financial conditions. "
                   "The estimate reflects monetary policy beyond changes to the policy rate, including "
                   "forward guidance and balance sheet operations.",
                   values, aliases=("proxy funds rate", "proxy rate", "SF Fed proxy rate", "SF Fed proxy federal funds rate",
                                    "proxy federal funds rate", "San Francisco Fed proxy rate", "San Francisco Fed proxy funds rate"))]


def funding_benchmarks():
    return federal_reserve_series((
        ("DPRIME", "Bank prime loan rate", "percent", "Percent", ("prime rate", "US prime rate", "bank prime")),
        ("DCPF3M", "90-day AA financial commercial paper rate", "percent", "Percent", ("90-day financial CP", "AA financial CP rate")),
        ("DCPN3M", "90-day AA nonfinancial commercial paper rate", "percent", "Percent", ("90-day nonfinancial CP", "AA nonfinancial CP rate")),
    ), 0, start="1950-01-01")


def exchange_rates():
    return federal_reserve_series((
        ("DTWEXBGS", "Nominal broad U.S. dollar index", "index_level", "Index (Jan. 2006 = 100)",
         ("dollar index", "broad dollar", "us dollar strength", "trade weighted dollar", "trade weighted exchange rate",
          "US trade weighted exchange rate", "trade weighted US exchange rate", "trade weighted US dollar",
          "nominal effective exchange rate", "NEER", "nominal trade weighted exchange rate")),
        ("RTWEXBGS", "Real broad U.S. dollar index", "index_level", "Index (Jan. 2006 = 100)",
         ("real trade weighted exchange rate", "real US trade weighted exchange rate", "real effective exchange rate", "REER",
          "real trade weighted dollar", "real broad dollar", "inflation adjusted trade weighted dollar")),
        ("DTWEXAFEGS", "Nominal dollar index · Advanced foreign economies", "index_level", "Index (Jan. 2006 = 100)",
         ("AFE dollar index", "trade weighted dollar advanced economies", "advanced economies dollar index")),
        ("RTWEXAFEGS", "Real dollar index · Advanced foreign economies", "index_level", "Index (Jan. 2006 = 100)", ("real AFE dollar index",)),
        ("DTWEXEMEGS", "Nominal dollar index · Emerging market economies", "index_level", "Index (Jan. 2006 = 100)",
         ("EME dollar index", "trade weighted dollar emerging markets", "emerging markets dollar index")),
        ("RTWEXEMEGS", "Real dollar index · Emerging market economies", "index_level", "Index (Jan. 2006 = 100)", ("real EME dollar index",)),
        ("DEXUSEU", "U.S. dollars per euro", "exchange_rate", "USD per EUR", ("eur usd", "euro dollar", "dollars per euro")),
        ("DEXJPUS", "Japanese yen per U.S. dollar", "exchange_rate", "JPY per USD", ("usd jpy", "dollar yen", "yen exchange rate")),
        ("DEXUSUK", "U.S. dollars per British pound", "exchange_rate", "USD per GBP", ("gbp usd", "pound dollar", "sterling exchange rate")),
        ("DEXCAUS", "Canadian dollars per U.S. dollar", "exchange_rate", "CAD per USD", ("usd cad", "dollar canada", "canadian dollar exchange rate")),
        ("DEXSZUS", "Swiss francs per U.S. dollar", "exchange_rate", "CHF per USD", ("usd chf", "dollar swiss franc", "swiss franc exchange rate")),
        ("DEXCHUS", "Chinese yuan per U.S. dollar", "exchange_rate", "CNY per USD", ("usd cny", "dollar yuan", "yuan exchange rate")),
    ), 9)


def fed_balance_sheet():
    return federal_reserve_series((
        ("WALCL", "Federal Reserve total assets", "usd_billions", "Billions of current dollars", ("fed balance sheet", "fed assets", "fed balance sheet size")),
        ("WRESBAL", "Reserve balances with Federal Reserve Banks", "usd_billions", "Billions of current dollars", ("bank reserves", "fed reserve balances", "reserve balances at the fed")),
        ("WSHOMCB", "Federal Reserve holdings of mortgage-backed securities", "usd_billions", "Billions of current dollars", ("fed mbs holdings", "fed mortgage holdings", "fed mortgage backed securities")),
        ("WSHOTSL", "Federal Reserve holdings of Treasury securities", "usd_billions", "Billions of current dollars", ("fed treasury holdings", "treasuries on fed balance sheet", "fed holdings of treasuries")),
        ("WLRRAL", "Total reverse repo liabilities · Fed balance sheet", "usd_billions", "Billions of current dollars",
         ("Fed reverse repo liabilities", "Fed balance sheet reverse repos", "total Fed reverse repos outstanding")),
    ), 10)


def quarter_end(period):
    year, quarter = period.split(":Q")
    return month_end(f"{year}-{int(quarter) * 3:02d}")


def household_wealth():
    source = "Federal Reserve Board · Financial Accounts of the United States"
    page = "https://www.federalreserve.gov/releases/z1/"
    specs = [
        ("FL152090005", "Household and nonprofit net worth", ("household wealth", "household net worth", "aggregate household wealth", "TNWBSHNO")),
        ("FL152000005", "Household and nonprofit total assets", ("household assets",)),
        ("FL154190005", "Household and nonprofit total liabilities", ("household liabilities",)),
        ("FL154090005", "Household and nonprofit financial assets", ("household financial assets",)),
        ("LM155035015", "Household owner-occupied real estate value", ("household housing wealth", "household real estate value")),
        ("FL155035065", "Household owners’ equity in real estate", ("household home equity", "home equity")),
        ("FL155035066", "Home equity as a share of household real estate value", ("home equity percentage",)),
        ("FL152090006", "Household and nonprofit net worth as a share of disposable income", ("wealth to income ratio", "household wealth as a percent of disposable income")),
    ]
    with ZipFile(BytesIO(fetch(page + "current/z1_csv_files.zip"))) as archive:
        rows = list(csv_rows(archive.read("csv/S1M_b.csv")))
    members = []
    for code, name, aliases in specs:
        percent = code in ("FL155035066", "FL152090006")
        values = {quarter_end(row["date"]): value if percent else value / 1000 for row in rows
                  if (value := numeric(row[code + ".Q"])) is not None}
        members.append(series(code.lower(), name, "Household wealth", source, page,
                              f"{name}. Financial Accounts table S1M.b, {code}.Q. End of quarter, not seasonally adjusted.",
                              values, aliases=(*aliases, code + ".Q"), unit="percent" if percent else "usd_billions",
                              horizon="Percent" if percent else "Billions of dollars", frequency="Quarterly", aggregation="last"))
    return members


def wealth_distribution():
    page = "https://www.federalreserve.gov/releases/z1/dataviz/dfa/"
    groups = {"TopPt1": "top 0.1%", "RemainingTop1": "next 0.9%", "Next9": "next 9%",
              "Next40": "middle 40%", "Bottom50": "bottom 50%"}
    members = []
    with ZipFile(BytesIO(fetch("https://www.federalreserve.gov/releases/z1/dataviz/download/zips/dfa.zip"))) as archive:
        levels = defaultdict(dict)
        for row in csv_rows(archive.read("dfa-networth-levels.csv")):
            levels[quarter_end(row["Date"])][row["Category"]] = float(row["Net worth"])
        shares = {(quarter_end(row["Date"]), row["Category"]): float(row["Net worth"])
                  for row in csv_rows(archive.read("dfa-networth-shares.csv"))}
    for key, label in {**groups, "Top1": "top 1%"}.items():
        amounts, percentages = {}, {}
        for day, values in levels.items():
            if values.keys() != groups.keys():
                raise ValueError(f"Incomplete wealth groups for {day}")
            if key == "Top1":
                amount = values["TopPt1"] + values["RemainingTop1"]
                share = 100 * amount / sum(values.values())
            else:
                amount, share = values[key], shares[day, key]
            amounts[day], percentages[day] = amount / 1000, share
        for measure, title, observations, unit, horizon, aliases in [
            ("level", "Household net worth held by the ", amounts, "usd_billions", "Billions of dollars",
             (label + " wealth", label + " net worth")),
            ("share", "Share of household wealth held by the ", percentages, "percent", "Percent",
             (label + " wealth share", "wealth share of the " + label))]:
            members.append(series("dfa_" + key.lower() + "_" + measure, title + label, "Wealth distribution",
                                  "Federal Reserve Board · Distributional Financial Accounts", page,
                                  title + label + " of households ranked by net worth. Quarterly DFA estimate." +
                                  (" Top 1% combines the top 0.1% and next 0.9% using published dollar levels." if key == "Top1" else ""),
                                  observations, unit=unit, horizon=horizon, aliases=aliases, frequency="Quarterly", aggregation="last"))
    return members


def budget():
    codes = {
        "1.8": ("federal_receipts", "Federal receipts", "Federal receipts", ("federal revenue", "government revenue", "tax receipts", "budget receipts")),
        "1.1": ("federal_individual_tax", "Individual income tax receipts", "Federal receipts", ("individual income taxes", "personal income taxes")),
        "1.2": ("federal_corporate_tax", "Corporate income tax receipts", "Federal receipts", ("corporate tax revenue", "corporation income taxes")),
        "1.3": ("federal_payroll_receipts", "Social insurance and retirement receipts", "Federal receipts", ("payroll tax receipts", "social insurance receipts")),
        "1.6": ("federal_tariffs", "Customs duties", "Federal receipts", ("tariff receipts", "tariff revenue", "import duties")),
        "2.20": ("federal_outlays", "Federal outlays", "Federal outlays", ("federal spending", "federal expenditures", "budget outlays")),
        "2.1": ("federal_defense_outlays", "National defense outlays", "Federal outlays", ("defense spending", "military spending")),
        "2.12": ("federal_medicare_outlays", "Medicare outlays", "Federal outlays", ("medicare spending",)),
        "2.14": ("federal_social_security_outlays", "Social Security outlays", "Federal outlays", ("social security spending",)),
        "2.18": ("federal_net_interest", "Federal net interest outlays", "Federal outlays", ("net interest", "interest cost", "interest on the national debt", "interest payments")),
    }
    amount = "current_month_rcpt_outly_amt"
    values = defaultdict(dict)
    payroll_components = ["1.3.1", "1.3.2", "1.3.3"]
    rows = (row for level in (2, 3) for row in fiscal_rows(
        "v1/accounting/mts/mts_table_9", ("record_date", "sequence_number_cd", amount), sequence_level_nbr=f"eq:{level}"))
    for row in rows:
        code = row["sequence_number_cd"]
        value = numeric(row[amount])
        if (code in codes or code in payroll_components) and value is not None:
            day = row["record_date"]
            if day in values[code]:
                raise ValueError(f"Duplicate Monthly Treasury Statement entry: {code}, {day}")
            values[code][day] = value / 1e9
    for day in set.intersection(*(set(values[code]) for code in payroll_components)):
        values["1.3"][day] = sum(values[code][day] for code in payroll_components)
    for day in values["1.8"].keys() & values["2.20"].keys():
        values["balance"][day] = values["1.8"][day] - values["2.20"][day]
    codes["balance"] = ("federal_budget_balance", "Federal budget balance", "Budget balance", ("budget balance", "federal surplus or deficit", "surplus"))
    values["deficit"] = {day: -value for day, value in values["balance"].items()}
    codes["deficit"] = ("federal_deficit", "Federal budget deficit", "Budget balance", ("deficit", "budget deficit", "federal deficit"))
    return [series(id, name, group, "U.S. Treasury · Monthly Treasury Statement", MTS_PAGE,
                   ("Receipts minus outlays. A surplus is positive." if code == "balance" else
                    "Outlays minus receipts. A deficit is positive." if code == "deficit" else
                    "Monthly Treasury Statement, Table 9. Current-month amount.") + " Billions of current dollars, not seasonally adjusted.",
                   values[code], aliases=aliases, unit="usd_billions", horizon="$ billions", aggregation="sum")
            for code, (id, name, group, aliases) in codes.items()]


def federal_debt():
    fields = ["record_date", "debt_held_public_amt", "intragov_hold_amt", "tot_pub_debt_out_amt"]
    rows = list(fiscal_rows("v2/accounting/od/debt_to_penny", fields))
    return [series(id, name, "Federal debt", "U.S. Treasury · Debt to the Penny", DEBT_PAGE,
                   "Outstanding Treasury debt in billions of current dollars. Uses the last available business day of each month.",
                   {row["record_date"]: float(row[field]) / 1e9 for row in rows if numeric(row[field]) is not None},
                   aliases=aliases, unit="usd_billions", horizon="$ billions", aggregation="last")
            for id, name, field, aliases in [
                ("federal_debt_public", "Federal debt held by the public", fields[1], ("public debt", "debt held by the public")),
                ("federal_debt_intragov", "Intragovernmental debt", fields[2], ("intragovernmental holdings", "intergovernmental debt", "debt not held by the public", "debt held by government accounts", "debt held by the government")),
                ("federal_debt_gross", "Gross federal debt", fields[3], ("national debt", "US debt", "federal debt", "total federal debt", "total public debt outstanding"))]]


def treasury_debt_composition():
    fields = ("debt_held_public_mil_amt", "intragov_hold_mil_amt", "total_mil_amt")
    records = defaultdict(dict)
    for row in fiscal_rows("v1/debt/mspd/mspd_table_1",
                           ("record_date", "security_type_desc", "security_class_desc", *fields)):
        kind, security = row["security_type_desc"], row["security_class_desc"]
        day = row["record_date"]
        if day in records[kind, security]:
            raise ValueError(f"Duplicate MSPD row for {day}: {kind}, {security}")
        amounts = tuple(numeric(row[field]) for field in fields)
        records[kind, security][day] = amounts

    shorthand = {
        "Bills": ("Treasury bills", "T-bills", "T bills"),
        "Notes": ("Treasury notes", "T-notes", "T notes"),
        "Bonds": ("Treasury bonds", "T-bonds", "T bonds"),
        "Treasury Inflation-Protected Securities": ("TIPS", "Treasury inflation protected securities"),
        "Floating Rate Notes": ("Treasury FRNs", "Treasury floating rate notes", "floating rate notes"),
        "United States Savings Securities": ("US savings bonds", "savings bonds"),
        "State and Local Government Series": ("SLGS",),
        "Total Marketable": ("marketable debt", "marketable treasury debt", "marketable treasury securities"),
        "Total Nonmarketable": ("nonmarketable debt", "nonmarketable treasury debt", "nonmarketable treasury securities"),
    }
    out = []
    for (kind, security), observations in sorted(records.items()):
        if security == "_" and kind not in ("Total Marketable", "Total Nonmarketable"):
            continue  # Debt to the Penny provides the aggregate public, intragovernmental, and gross series.
        label = security if security != "_" else kind.removeprefix("Total ") + " Treasury debt"
        names = shorthand.get(security, shorthand.get(kind, (label,) if label != "Other" else ("other nonmarketable debt",)))
        slug = re.sub(r"[^a-z0-9]+", "_", (kind if security == "_" else security).lower()).strip("_")
        if slug == "r_e_a_series":
            continue
        title = names[0] if security in ("Bills", "Notes", "Bonds") else label
        for index, (holder, suffixes) in enumerate((
            ("public", ("held by the public", "held by public", "public holdings", "publicly held")),
            ("intragov", ("not held by the public", "not held by public", "held by government accounts",
                          "held by government", "intragovernmental holdings", "intragovernmental")),
            ("total", ("", "outstanding", "total outstanding")),
        )):
            values = {day: amounts[index] / 1000 for day, amounts in observations.items()
                      if amounts[index] is not None}
            if not values:
                continue
            holder_label = {"public": "held by the public", "intragov": "intragovernmental holdings",
                            "total": "total outstanding"}[holder]
            aliases = [f"{name} {suffix}".strip() for name in names for suffix in suffixes]
            if holder != "total":
                aliases += [f"{suffix} {name}" for name in names for suffix in suffixes]
            out.append(series(f"treasury_debt_{slug}_{holder}", f"{title} · {holder_label}", "Federal debt",
                              "U.S. Treasury · Monthly Statement of the Public Debt", MSPD_PAGE,
                              f"{title}, {holder_label}, at month end. Billions of current dollars.",
                              values, aliases=aliases, unit="usd_billions", horizon="$ billions", aggregation="last"))
    return out


def historical_federal_debt():
    amount = "debt_outstanding_amt"
    observations = {row["record_date"]: float(row[amount]) / 1e9
                    for row in fiscal_rows("v2/accounting/od/debt_outstanding", ("record_date", amount))
                    if numeric(row[amount]) is not None}
    return [series("federal_debt_historical", "U.S. national debt · Annual history", "Federal debt",
                   "U.S. Treasury · Historical Debt Outstanding", DEBT_HISTORY_PAGE,
                   "Total U.S. debt outstanding from Treasury's annual historical table, in billions of current dollars. Reporting dates vary in the early history.",
                   observations, aliases=("historical national debt", "historical US debt", "annual national debt",
                                         "long history of US debt", "historical federal debt"),
                   unit="usd_billions", horizon="$ billions", frequency="Annual", aggregation="last")]


def federal_debt_limit():
    observations = {row["record_date"]: value / 1000 for row in fiscal_rows(
        "v1/accounting/dts/debt_subject_to_limit", ("record_date", "close_today_bal"),
        debt_catg="eq:Statutory Debt Limit") if (value := numeric(row["close_today_bal"])) is not None and value > 0}
    return [series("federal_debt_limit", "Statutory U.S. debt limit", "Federal debt",
                   "U.S. Treasury · Daily Treasury Statement", DEBT_LIMIT_PAGE,
                   "Statutory debt limit on the last available reporting day of each month, in billions of dollars. Months without a positive limit are omitted.",
                   observations, aliases=("debt ceiling", "US debt ceiling", "federal debt limit", "statutory debt limit"),
                   unit="usd_billions", horizon="$ billions", aggregation="last")]


def nominal_gdp():
    book = load_workbook(BytesIO(fetch(GDP_BOOK)), read_only=True, data_only=True)
    try:
        rows = list(book["T10105-Q"].iter_rows(max_row=9, values_only=True))
    finally:
        book.close()
    if rows[8][2] != "A191RC":
        raise ValueError("BEA nominal GDP row changed")
    return {f"{key[:4]}-{int(key[-1]) * 3:02d}": value / 1000 for key, value in zip(rows[7][3:], rows[8][3:])
            if isinstance(key, str) and len(key) == 6 and numeric(value) is not None}


def fiscal_ratios(gdp, members):
    if not gdp:
        raise ValueError("No BEA GDP found")
    quarters = sorted(gdp)
    values = dict((info["id"], obs) for info, obs in members)
    out = []
    for key, name, aliases in [
        ("federal_debt_public", "Debt held by the public / GDP", ("debt to GDP", "public debt to GDP", "debt to GDP ratio")),
        ("federal_deficit", "Federal deficit / GDP", ("deficit to GDP", "deficit as a percent of GDP", "deficit share of GDP")),
        ("federal_budget_balance", "Federal budget balance / GDP", ("budget balance to GDP", "surplus as a share of GDP")),
        ("federal_receipts", "Federal receipts / GDP", ("revenue to GDP", "federal revenue share of GDP")),
        ("federal_outlays", "Federal outlays / GDP", ("spending to GDP", "federal spending share of GDP")),
        ("federal_net_interest", "Federal net interest / GDP", ("interest to GDP", "net interest share of GDP"))]:
        observations = {}
        stock = key == "federal_debt_public"
        for i, quarter in enumerate(quarters[3:], 3):
            year, month = map(int, quarter.split("-"))
            end = year * 12 + month - 1
            months = [f"{j // 12:04d}-{j % 12 + 1:02d}" for j in range(end - 11, end + 1)]
            observations_needed = [values[key].get(quarter)] if stock else [values[key].get(m) for m in months]
            if None not in observations_needed:
                denominator = mean(gdp[q] for q in quarters[i - 3:i + 1])
                observations[quarter] = 100 * sum(observations_needed) / denominator
        out.append(series(key + "_gdp", name, "Share of GDP", "U.S. Treasury and BEA · Fiscal ratios", DEBT_PAGE if stock else MTS_PAGE,
                          ("Quarter-end debt held by the public" if stock else "Sum over the 12 months ending in the quarter") +
                          " divided by four-quarter average nominal GDP at an annual rate. Updated when both inputs are available.",
                          observations, aliases=aliases, horizon="% of GDP", frequency="Quarterly"))
    return out


def read_previous(prefix):
    path = ROOT / (prefix + "data.json")
    if not path.exists():
        return {}
    old = json.loads(path.read_text(encoding="utf-8"))
    return {s["id"]: ({k: v for k, v in s.items() if k != "rates"},
                      {day: val for day, val in zip(old["dates"], s["rates"]["reported"]) if val is not None})
            for s in old["series"]}


def safely(name, build, previous):
    existing = {key: pair for key, pair in previous.items() if pair[0].get("feed") == name}
    try:
        result = build()
        for info, values in result:
            old = existing.get(info["id"])
            if old and (info["through"] < old[0]["through"] or len(values) < 0.98 * len(old[1])):
                raise ValueError(f"History shrank for {info['id']}")
            info["feed"] = name
        if not existing.keys() <= {info["id"] for info, _ in result}:
            raise ValueError("Some indicators were missing from the refresh")
        return result
    except (OSError, ValueError, KeyError, IndexError, TypeError, BadZipFile) as error:
        if not existing:
            raise
        print(f"{name}: keeping last verified source observations ({error})", flush=True)
        return list(existing.values())


def write_catalog(prefix, groups, members):
    if prefix == "fiscal-":
        # MSPD publishes some holder/security combinations with no or negligible
        # balances. Evaluate the full history in billions before listing them.
        members = [(item, values) for item, values in members
                   if item.get("feed") != "debt_composition" or any(abs(value) >= 0.5 for value in values.values())]
    repeated = sorted(id for id, count in Counter(item["id"] for item, _ in members).items() if count > 1)
    if repeated:
        raise ValueError(f"{prefix} duplicate series IDs: {', '.join(repeated)}")
    present = {day for _, values in members for day in values}
    year, month = map(int, min(present).split("-"))
    last_y, last_m = map(int, max(present).split("-"))
    dates = [f"{n // 12:04d}-{n % 12 + 1:02d}" for n in range(year * 12 + month - 1, last_y * 12 + last_m)]
    releases = {item["id"]: dict(period=item["source_as_of"], date=item["source_release_date"],
                                 kind="Released", url=item["source_url"])
                for item, _ in members if item.get("source_release_date")}
    snapshot = dict(dates=dates,
                    groups=[[group, [item["id"] for item, _ in members if item["group"] == group], group] for group in groups],
                    series=[{**item, "rates": {"reported": [values.get(day) for day in dates]}} for item, values in members],
                    latest_month=dates[-1], series_releases=releases)
    data = (json.dumps(snapshot, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n").encode()
    manifest = (json.dumps(dict(version=sha256(data).hexdigest()[:16]), separators=(",", ":")) + "\n").encode()
    for suffix, content in [("data.json", data), ("manifest.json", manifest)]:
        path = ROOT / (prefix + suffix)
        if not path.exists() or path.read_bytes() != content:
            tmp = path.with_suffix(".tmp")
            tmp.write_bytes(content)
            tmp.replace(path)
    print(f"{prefix} {len(members)} series through {dates[-1]}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only", choices=("financial", "fiscal", "news"))
    args = parser.parse_args()
    with ThreadPoolExecutor(max_workers=8) as pool:
        if args.only != "fiscal":
            previous = read_previous("financial-")
            feeds = [("yields", lambda: treasury_yields({k: v for k, v in previous.items() if v[0].get("feed") == "yields"})),
                     ("policy", policy_rates), ("sf_fed_proxy", proxy_funds_rate),
                     ("funding_benchmarks", funding_benchmarks), ("credit", corporate_credit), ("conditions", financial_conditions),
                     ("consumer_credit", consumer_credit), ("commercial_bank_credit", commercial_bank_credit),
                     ("money_and_reserves", money_and_reserves), ("reserve_interest_rates", reserve_interest_rates),
                     ("reverse_repo_operations", reverse_repo_operations),
                     ("cape_ratio", cape_ratio),
                     ("chicago_labor", chicago_labor_indicators),
                     ("term", term_premium), ("chicago", chicago_conditions), ("stress", financial_stress),
                     ("mortgages", mortgage_rates), ("redfin_home_sales", redfin_home_sales),
                     ("involuntary_part_time", involuntary_part_time),
                     ("commodities", commodity_prices),
                     ("exchange", exchange_rates), ("fed_balance", fed_balance_sheet),
                     ("household_wealth", household_wealth), ("wealth_distribution", wealth_distribution), ("trade", trade_series)]
            additional = list(news_feeds(fetch, series, previous))
            if args.only == "news":
                names = {name for name, _ in additional}
                kept = [pair for pair in previous.values() if pair[0].get("feed") not in names]
                financial = [pool.submit(safely, name, fn, previous) for name, fn in additional]
            else:
                kept = []
                financial = [pool.submit(safely, name, fn, previous) for name, fn in feeds + additional]
        if args.only not in ("financial", "news"):
            fiscal_previous = read_previous("fiscal-")
            budget_future = pool.submit(safely, "budget", budget, fiscal_previous)
            debt_future = pool.submit(safely, "debt", federal_debt, fiscal_previous)
            composition_future = pool.submit(safely, "debt_composition", treasury_debt_composition, fiscal_previous)
            history_future = pool.submit(safely, "debt_history", historical_federal_debt, fiscal_previous)
            limit_future = pool.submit(safely, "debt_limit", federal_debt_limit, fiscal_previous)
            gdp = pool.submit(nominal_gdp)
        if args.only != "fiscal":
            write_catalog("financial-", FINANCIAL_GROUPS, kept + [item for future in financial for item in future.result()])
        if args.only not in ("financial", "news"):
            fiscal = budget_future.result() + debt_future.result() + composition_future.result()
            fiscal += history_future.result() + limit_future.result()
            fiscal += safely("ratios", lambda: fiscal_ratios(gdp.result(), fiscal), fiscal_previous)
            write_catalog("fiscal-", FISCAL_GROUPS, fiscal)


if __name__ == "__main__":
    main()
