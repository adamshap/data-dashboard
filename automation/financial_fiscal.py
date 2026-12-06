"""Refresh Chart Genie's monthly financial and fiscal histories from publishers."""
import argparse
import csv
from calendar import monthrange
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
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

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
TREASURY = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates"
FISCAL_API = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/"
MTS_PAGE = "https://fiscaldata.treasury.gov/datasets/monthly-treasury-statement/"
DEBT_PAGE = "https://fiscaldata.treasury.gov/datasets/debt-to-the-penny/"
NYFED = "https://www.newyorkfed.org/markets/reference-rates"
NYFED_API = "https://markets.newyorkfed.org/api/rates/"
FED_RESEARCH = "https://www.federalreserve.gov/econres/economic-research-data.htm"
MORTGAGE = "https://www.freddiemac.com/pmms"
BEA = "https://www.bea.gov/data/gdp/gross-domestic-product"
GDP_BOOK = "https://apps.bea.gov/national/Release/XLS/Survey/Section1All_xls.xlsx"

FINANCIAL_GROUPS = ("Policy & funding rates", "Treasury yields", "Yield curve spreads",
                    "Credit & financial conditions", "Mortgage rates", "Stock funds",
                    "Energy commodities", "Metals", "Agricultural commodities", "Dollar & exchange rates", "Fed balance sheet", "Commodity indexes")
FISCAL_GROUPS = ("Budget balance", "Federal receipts", "Federal outlays", "Federal debt", "Share of GDP")


def fetch(url):
    for attempt in range(3):
        try:
            request = url if url.startswith("https://fred.stlouisfed.org/") else Request(url, headers={"User-Agent": "Mozilla/5.0"})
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
           horizon="Percent", aggregation="mean", frequency="Monthly", published=None):
    records = {str(day): round(value, 7) for day, value in records.items() if value is not None}
    if len(records) < 8:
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


def yield_file(kind, year):
    url = f"{TREASURY}/daily-treasury-rates.csv/{year}/all?" + urlencode(
        {"type": kind, "field_tdr_date_value": year, "_format": "csv"})
    rows = csv_rows(fetch(url))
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


def stock_funds():
    official = "https://www.tsp.gov/data/fund-price-history.csv"
    mirror = "https://www.tspfolio.com/media/md/prices/tsp-share-prices.csv"
    try:
        rows = list(csv_rows(fetch(official)))
        if not rows or "C Fund" not in rows[0] or "S Fund" not in rows[0]:
            raise ValueError("Unrecognized TSP share price file")
        source_url = official
    except (OSError, ValueError):
        rows = list(csv_rows(fetch(mirror)))
        source_url = mirror

    def observation_date(text):
        return (datetime.strptime(text, "%m/%d/%Y").date() if "/" in text else date.fromisoformat(text)).isoformat()

    return [series(id, name, "Stock funds", "Thrift Savings Plan (Federal Retirement Thrift Investment Board)",
                   source_url,
                   "Last published share price each month; the latest month may be partial. " + detail +
                   (" Source file mirrored by TSPfolio." if source_url == mirror else ""),
                   {observation_date(row["Date"]): numeric(row[column]) for row in rows},
                   aliases=aliases, unit="usd_share", horizon="Dollars per share", aggregation="last")
            for id, column, name, detail, aliases in [
                ("tsp_c_fund", "C Fund", "S&P 500 tracker (TSP C Fund)",
                 "Month-end fund share price in dollars. The C Fund tracks the S&P 500 and reinvests dividends. Official S&P 500 price index levels are quoted in index points.",
                 ("stock market", "stocks", "stock prices", "US stock market", "large company stocks", "large cap stocks",
                  "S&P 500", "S&P", "SP500", "S and P 500", "S&P 500 tracker", "U.S. large-cap stocks (TSP C Fund)", "TSP C Fund", "stock market performance", "US stocks", "large cap stock prices")),
                ("tsp_s_fund", "S Fund", "U.S. smaller-company stocks (TSP S Fund)",
                 "Share price of the TSP fund that tracks U.S. companies outside the large-cap benchmark.",
                 ("smaller company stocks", "small company stocks", "small stocks", "TSP S Fund", "small cap stocks"))]]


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


def nport_rows(table, where):
    # The public mirror retains SEC class identifiers, filing dates and accession numbers.
    query = {"dataset": "trader298/sec-nport", "config": table, "split": "train",
             "where": where, "length": 100}
    offset = 0
    while True:
        query["offset"] = offset
        result = json.loads(fetch("https://datasets-server.huggingface.co/filter?" + urlencode(query)))
        rows = result["rows"]
        yield from (entry["row"] for entry in rows)
        offset += len(rows)
        if offset >= result["num_rows_total"]:
            return
        if not rows:
            raise ValueError("Incomplete SEC return table")


def filed_nasdaq_trackers():
    funds = {
        "C000016527": ("oneq", "Nasdaq Composite", "Fidelity", "S000006011"),
        "C000221604": ("qqqm", "Nasdaq-100", "Invesco", "S000069448"),
    }
    returns = list(nport_rows("MONTHLY_TOTAL_RETURN", " OR ".join(
        f"\"CLASS_ID\" = '{key}'" for key in funds)))
    accessions = sorted({row["ACCESSION_NUMBER"] for row in returns})
    filings = {}
    for i in range(0, len(accessions), 12):
        where = " OR ".join(f"\"ACCESSION_NUMBER\" = '{key}'" for key in accessions[i:i+12])
        filings.update((row["ACCESSION_NUMBER"], row) for row in nport_rows("SUBMISSION", where))
    output = []
    for share_class, (ticker, benchmark, issuer, series_id) in funds.items():
        months = {}
        for row in returns:
            if row["CLASS_ID"] != share_class:
                continue
            filing = filings[row["ACCESSION_NUMBER"]]
            report = date.fromisoformat(filing["REPORT_DATE"])
            end = report.year * 12 + report.month - 1
            priority = (filing["FILING_DATE"], row["ACCESSION_NUMBER"])
            for offset in range(3):
                value = numeric(row[f"MONTHLY_TOTAL_RETURN{offset+1}"])
                month = end-2+offset
                if value is not None and (month not in months or priority > months[month][0]):
                    months[month] = (priority, value)
        if len(months) < 8 or len(months) != max(months)-min(months)+1:
            raise ValueError(f"Incomplete monthly return history for {ticker}")
        def iso_month(month):
            return f"{month//12:04d}-{month%12+1:02d}"
        base = iso_month(min(months)-1)
        wealth = 100.
        history = {base: wealth}
        for month, (_, ret) in sorted(months.items()):
            if ret <= -100:
                raise ValueError(f"Invalid fund return for {ticker}")
            wealth *= 1 + ret/100
            history[iso_month(month)] = wealth
        name = f"{benchmark} tracker ({ticker.upper()}, total return)"
        output.append(series(ticker+"_total_return", name, "Stock funds", issuer+" · SEC Form N-PORT",
            "https://www.sec.gov/edgar/search/#/q="+series_id,
            f"Growth of $100 from {base}, compounded from the fund's filed monthly total returns. "
            "Includes reinvested distributions. Updated when public SEC filing data reach the quarterly "
            "trader298/sec-nport mirror. The last observation may lag the market by several months.",
            history, aliases=(ticker, benchmark+" tracker", benchmark+" fund", ticker+" total return")
                + (("Nasdaq tracker",) if ticker=="oneq" else ()),
            unit="index_level", horizon="Index ("+base+" = 100)", aggregation="last",
            published=months[max(months)][0][0]))
    return output


FIDELITY_PRICES = "https://institutional.fidelity.com/app/funds/"
INVESCO_PERFORMANCE = ("https://dng-api.invesco.com/cache/v1/accounts/en_US/shareclasses/"
                      "46138G649/performance/rolling?idType=cusip&variationType=10Y&productType=ETF")


def fidelity_growth(anchor):
    def query(endpoint, **params):
        url = FIDELITY_PRICES + endpoint + "?" + urlencode(dict(fundNo="1283", **params))
        with urlopen(Request(url, data=b""), timeout=30) as response:
            raw = response.read().decode().strip()
        return json.loads(raw.removeprefix("<![CDATA[").removesuffix("]]>"))

    today = date.today()
    prices = query("historicalFundPricing", startDate=date.fromisoformat(anchor+"-01").strftime("%m/%d/%Y"),
                   endDate=today.strftime("%m/%d/%Y"))
    distributions = query("fundHistoricalDistributions")
    if prices["fundInfo"]["tradingSymbol"] != "ONEQ" or distributions["tradingSymbol"] != "ONEQ":
        raise ValueError("Unexpected Fidelity fund")
    nav = {row["date"]: float(row["nav"]) for row in prices["prices"] if row.get("nav")}
    last_day = max(nav)
    reinvest = defaultdict(lambda: 1.)
    for row in distributions["distributions"]:
        parts = row["exDate"].split()
        day = datetime.strptime(" ".join([parts[1], parts[2], parts[-1]]), "%b %d %Y").date().isoformat()
        if anchor < day[:7] and day <= last_day:
            if day not in nav:
                raise ValueError("Missing Fidelity NAV on distribution date")
            reinvest[day] *= 1 + float(row["totalGain"]) / float(row["displayReinvestNav"])
    shares = 1.
    levels = {}
    for day in sorted(nav):
        shares *= reinvest[day]
        # A later trading month confirms the prior month's last trading day.
        if day[:7] < last_day[:7] or day == month_end(day[:7]) < today.isoformat():
            levels[day[:7]] = nav[day] * shares
    return levels


def invesco_growth():
    payload = json.loads(fetch(INVESCO_PERFORMANCE))
    if payload["cusip"] != "46138G649" or payload["performanceName"] != "growthOf10K":
        raise ValueError("Unexpected Invesco fund performance")
    fund, = [line for line in payload["lineChartData"] if line["type"] == "Shareclass"]
    return {row["date"][:7]: row["value"] for row in fund["data"]
            if row["date"] == month_end(row["date"][:7]) and row["date"] <= payload["effectiveDate"]}


def nasdaq_trackers(previous=None):
    previous = previous or {}
    try:
        filed = filed_nasdaq_trackers()
    except (OSError, ValueError, KeyError) as error:
        print(f"Nasdaq filing feed unavailable ({error}); using archived filing history", flush=True)
        filed = []
        for key in ("oneq_total_return", "qqqm_total_return"):
            if key not in previous:
                raise
            info, values = previous[key]
            cutoff = info.get("filed_through", info["through"])
            filed.append((info, {month: value for month, value in values.items() if month <= cutoff}))
    result = []
    for info, history in filed:
        key = info["id"]
        anchor = max(history)
        try:
            if key == "oneq_total_return":
                levels = fidelity_growth(anchor)
                source = "Fidelity"
                url = FIDELITY_PRICES + "hpdy?pos=t"
                method = "Fidelity month-end net asset values with distributions reinvested at Fidelity's published reinvestment NAV."
            else:
                levels = invesco_growth()
                source = "Invesco"
                url = "https://www.invesco.com/us/en/financial-products/etfs/invesco-nasdaq-100-etf.html"
                method = "Invesco's monthly growth of $10,000 at fund NAV, including reinvested distributions."
            updated = history.copy()
            for month in sorted(m for m in levels if m > anchor):
                year, number = map(int, max(updated).split("-"))
                if month != f"{year + number//12:04d}-{number%12+1:02d}" or not levels[month] > 0:
                    raise ValueError(f"Incomplete {source} return history")
                updated[month] = round(history[anchor] * levels[month] / levels[anchor], 7)
            if max(updated) > anchor:
                info = dict(info, source=source+" · SEC Form N-PORT", source_url=url,
                            definition=f"Growth of $100 from {min(history)}, including reinvested distributions. "
                                       f"SEC-filed monthly fund returns through {anchor}. Subsequent months use " + method,
                            through=max(updated), source_as_of=max(updated), filed_through=anchor)
                info.pop("source_release_date", None)
                history = updated
        except (OSError, ValueError, KeyError, ZeroDivisionError) as error:
            print(f"{key}: issuer update unavailable ({error})", flush=True)
        if key in previous and max(previous[key][1]) > max(history):
            result.append(previous[key])
        else:
            result.append((info, history))
    return result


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


def funding_benchmarks():
    return federal_reserve_series((
        ("DPRIME", "Bank prime loan rate", "percent", "Percent", ("prime rate", "US prime rate", "bank prime")),
        ("IORB", "Interest rate on reserve balances", "percent", "Percent", ("IORB rate", "interest on reserve balances")),
        ("DCPF3M", "90-day AA financial commercial paper rate", "percent", "Percent", ("90-day financial CP", "AA financial CP rate")),
        ("DCPN3M", "90-day AA nonfinancial commercial paper rate", "percent", "Percent", ("90-day nonfinancial CP", "AA nonfinancial CP rate")),
    ), 0, start="1950-01-01")


def exchange_rates():
    return federal_reserve_series((
        ("DTWEXBGS", "Nominal broad U.S. dollar index", "index_level", "Index (Jan. 2006 = 100)", ("dollar index", "broad dollar", "us dollar strength", "trade weighted dollar")),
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
    ), 10)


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
                ("federal_debt_intragov", "Intragovernmental debt", fields[2], ("intragovernmental holdings", "intergovernmental debt")),
                ("federal_debt_gross", "Gross federal debt", fields[3], ("national debt", "federal debt", "total federal debt", "total public debt outstanding"))]]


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
    except (OSError, ValueError, KeyError, IndexError, TypeError) as error:
        if not existing:
            raise
        print(f"{name}: keeping last verified source observations ({error})", flush=True)
        return list(existing.values())


def write_catalog(prefix, groups, members):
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


def refresh_daily_nasdaq():
    path = ROOT / "assets" / "nasdaq-daily.json"
    today = date.today()
    prices = {}
    try:
        for ticker in ("ONEQ", "QQQM"):
            query = urlencode(dict(assetclass="etf", fromdate=today-timedelta(days=75), todate=today, limit=100))
            data = json.loads(fetch(f"https://api.nasdaq.com/api/quote/{ticker}/historical?{query}"))["data"]
            if not data or data["symbol"] != ticker:
                raise ValueError(f"Unexpected historical quote response for {ticker}")
            closes = {}
            for row in data["tradesTable"]["rows"]:
                day = datetime.strptime(row["date"], "%m/%d/%Y").date().isoformat()
                price = numeric(row["close"].lstrip("$").replace(",", ""))
                if price is None or price <= 0 or day in closes or day > today.isoformat():
                    raise ValueError(f"Invalid daily close for {ticker} on {day}")
                closes[day] = price
            if not closes or len(closes) != int(data["totalRecords"]):
                raise ValueError(f"Incomplete daily history for {ticker}")
            prices[ticker] = closes
        dates = sorted(prices["ONEQ"])
        if prices["ONEQ"].keys() != prices["QQQM"].keys():
            raise ValueError("Nasdaq tracker trading dates differ")
        first = next(i for i, day in enumerate(dates) if day[:7] == dates[-1][:7])
        if first == 0:
            raise ValueError("Missing previous month-end baseline")
        rows = [[day, prices["ONEQ"][day], prices["QQQM"][day]] for day in dates[first-1:]]
        if path.exists():
            previous = json.loads(path.read_bytes())
            old_dates = {row[0] for row in previous if row[0] >= rows[0][0]}
            if not old_dates <= {row[0] for row in rows}:
                raise ValueError("Daily history lost a published trading date")
    except (OSError, ValueError, KeyError, TypeError) as error:
        if not path.exists():
            raise
        print(f"Keeping previous Nasdaq daily closes ({error})", flush=True)
        return
    content = (json.dumps(rows, separators=(",", ":")) + "\n").encode()
    if not path.exists() or path.read_bytes() != content:
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(content)
        tmp.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only", choices=("financial", "fiscal"))
    args = parser.parse_args()
    with ThreadPoolExecutor(max_workers=8) as pool:
        if args.only != "fiscal":
            daily = pool.submit(refresh_daily_nasdaq)
            previous = read_previous("financial-")
            feeds = [("yields", lambda: treasury_yields({k: v for k, v in previous.items() if v[0].get("feed") == "yields"})),
                     ("policy", policy_rates), ("funding_benchmarks", funding_benchmarks), ("credit", corporate_credit), ("conditions", financial_conditions),
                     ("term", term_premium), ("chicago", chicago_conditions), ("stress", financial_stress),
                     ("mortgages", mortgage_rates), ("stocks", stock_funds), ("nasdaq_trackers", lambda: nasdaq_trackers(previous)), ("commodities", commodity_prices),
                     ("exchange", exchange_rates), ("fed_balance", fed_balance_sheet)]
            financial = [pool.submit(safely, name, fn, previous) for name, fn in feeds]
        if args.only != "financial":
            fiscal_previous = read_previous("fiscal-")
            budget_future = pool.submit(safely, "budget", budget, fiscal_previous)
            debt_future = pool.submit(safely, "debt", federal_debt, fiscal_previous)
            gdp = pool.submit(nominal_gdp)
        if args.only != "fiscal":
            daily.result()
            write_catalog("financial-", FINANCIAL_GROUPS, [item for future in financial for item in future.result()])
        if args.only != "financial":
            fiscal = budget_future.result() + debt_future.result()
            fiscal += safely("ratios", lambda: fiscal_ratios(gdp.result(), fiscal), fiscal_previous)
            write_catalog("fiscal-", FISCAL_GROUPS, fiscal)


if __name__ == "__main__":
    main()
