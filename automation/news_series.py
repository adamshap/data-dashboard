"""Public national series used by Chart Genie news requests."""
from collections import defaultdict
from contextlib import closing
from csv import DictReader
from datetime import date, datetime
from functools import partial
from io import BytesIO, StringIO
import json
from pathlib import Path
import re
from urllib.parse import urljoin
from urllib.request import Request

from openpyxl import load_workbook


FRED = "https://fred.stlouisfed.org/"
BLS_API = "https://api.bls.gov/publicAPI/v2/timeseries/data/"
NYFED_RSTAR = "https://www.newyorkfed.org/research/policy/rstar"
NYFED_BOOKS = "https://www.newyorkfed.org/medialibrary/media/research/economists/williams/data/"
SPF = "https://www.philadelphiafed.org/surveys-and-data/emp"
SPF_BOOK = ("https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/"
            "survey-of-professional-forecasters/data-files/files/Median_EMP_Ave_Chg.xlsx")
OUTDOOR = "https://www.bea.gov/data/special-topics/outdoor-recreation"
NOAA = "https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/ensostuff/ONI_v5.php"
NOAA_FILE = "https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt"
TRADE = "International trade"
ECONOMY = "Economy & industries"
LABOR = "Labor market"
PRICES = "Producer & trade prices"
POLICY = "Policy & funding rates"
NEWS_GROUPS = (ECONOMY, PRICES)


def date_key(value, frequency):
    month = value.month
    if frequency == "Quarterly":
        month = ((month - 1) // 3 + 1) * 3
    elif frequency == "Annual":
        month = 12
    return f"{value.year:04d}-{month:02d}"


def fred_history(fetch, pack, group, source, specs):
    result = []
    for key, code, title, frequency, unit, axis, definition, scale in specs:
        url = FRED + "series/" + code
        raw = fetch(FRED + "graph/fredgraph.csv?id=" + code)
        csv = DictReader(StringIO(raw.decode("utf-8-sig").replace("\r\r\n", "\n")))
        if csv.fieldnames != ["observation_date", code]:
            raise ValueError(f"{code}: FRED changed the download columns")
        records = {}
        for row in csv:
            if row[code] in ("", "."):
                continue
            stamp = date_key(date.fromisoformat(row["observation_date"]), frequency)
            if stamp in records:
                raise ValueError(f"{code}: duplicate {stamp}")
            records[stamp] = float(row[code]) * scale
        info, records = pack(key, title, group, source + " via FRED", url, definition, records,
                             unit=unit, horizon=axis, frequency=frequency)
        result.append(({**info, "code":code}, records))
        if unit=="price_index":
            changes = {month:100*(value/records[f"{int(month[:4])-1}{month[4:]}"]-1)
                       for month,value in records.items() if records.get(f"{int(month[:4])-1}{month[4:]}")}
            item, changes = pack(key+"_yoy", title+" · 12-month change", group, source+" via FRED", url,
                                 definition+" Percent change from 12 months earlier.", changes)
            result.append(({**item, "code":code}, changes))
    return result


FRED_FEEDS = (
    ("credit_delinquency", "Credit & financial conditions", "Federal Reserve Board", (
        ("credit_card_delinquency", "DRCCLACBS", "Credit card loan delinquency rate · Commercial banks",
         "Quarterly", "percent", "Percent of credit card loans",
         "Share of credit card loan balances at U.S. commercial banks that are past due 30 days or more or in nonaccrual status. Seasonally adjusted.", 1),
    )),
    ("national_profits", ECONOMY, "BEA", (
        ("corporate_profits", "A053RC1Q027SBEA", "Corporate profits from current production", "Quarterly", "usd_billions_saar", "Billions of current dollars, SAAR", "Profits before tax with inventory valuation and capital consumption adjustments. Seasonally adjusted annual rate.", 1),
        ("corporate_profits_after_tax", "CPATAX", "Corporate profits after tax", "Quarterly", "usd_billions_saar", "Billions of current dollars, SAAR", "After-tax profits with inventory valuation and capital consumption adjustments. Seasonally adjusted annual rate.", 1),
    )),
    ("international_transactions", TRADE, "BEA", (
        ("current_account", "IEABC", "U.S. current account balance", "Quarterly", "usd_billions", "Billions of current dollars", "U.S. trade in goods and services plus net primary and secondary income. Quarterly flow, seasonally adjusted.", .001),
        ("foreign_direct_investment", "IEAIDIN", "Foreign direct investment in the U.S.", "Quarterly", "usd_billions", "Billions of current dollars", "U.S. net incurrence of direct-investment liabilities. Quarterly financial-account transactions, not seasonally adjusted.", .001),
    )),
    ("trade_price_indexes", PRICES, "BLS", (
        ("import_fuel_prices", "IR10", "Import prices · Fuels and lubricants", "Monthly", "price_index", "Index (2000 = 100)", "Import prices for fuels and lubricants. Not seasonally adjusted.", 1),
        ("import_air_fares", "IV142", "Import prices · Air passenger fares", "Monthly", "price_index", "Index (2000 = 100)", "Prices for international passenger air services supplied by foreign carriers to U.S. residents. Not seasonally adjusted.", 1),
        ("export_prices", "IQ", "Export prices · All goods", "Monthly", "price_index", "Index (2000 = 100)", "BLS end-use export price index for all goods. Not seasonally adjusted.", 1),
        ("ppi_energy", "PPIFDE", "Producer prices · Final demand energy", "Monthly", "price_index", "Index (Nov. 2009 = 100)", "Prices received by U.S. producers for final demand energy. Not seasonally adjusted.", 1),
    )),
    ("household_inequality", ECONOMY, "Census Bureau", (
        ("household_income_gini", "GINIALLRH", "Household money income · Gini ratio", "Annual", "ratio", "Gini ratio (0–1)", "Census CPS ASEC household money income inequality, all households. A larger ratio means greater inequality.", 1),
    )),
    ("national_labor_share", LABOR, "BLS", (
        ("prs85006173", "PRS85006173", "Nonfarm business labor share", "Quarterly", "index_level", "Index (2017 = 100)", "Labor compensation as a share of nonfarm business output, expressed as an index with 2017 equal to 100. Seasonally adjusted.", 1),
    )),
    ("regional_hiring_expectations", LABOR, "Philadelphia Fed", (
        ("philly_fed_expected_hiring", "NEFINA156MNFRBPHI", "Philadelphia Fed manufacturers expecting higher employment", "Monthly", "percent", "Percent of respondents", "Share of Third District manufacturing survey respondents expecting employment to increase over the next six months. Not seasonally adjusted.", 1),
    )),
    ("weekly_earnings_race", LABOR, "BLS", tuple(
        ("weekly_earnings_" + key, code, "Median weekly earnings · " + label, "Quarterly",
         "usd_weekly", "Current dollars per week",
         "Median usual weekly earnings for full-time wage and salary workers age 16 or older. "
         "Not seasonally adjusted. Hispanic or Latino ethnicity can overlap racial groups.", 1)
        for key, code, label in [
            ("white", "LEU0252883600Q", "White"),
            ("black", "LEU0252884500Q", "Black or African American"),
            ("asian", "LEU0254468400Q", "Asian"),
            ("hispanic", "LEU0252885400Q", "Hispanic or Latino"),
        ]
    )),
)


BLS_FEEDS = (
    ("jobs_telework", "Current Population Survey", "https://www.bls.gov/cps/telework.htm", 2022, (
        ("telework_workers", "LNU0201B46A", "People who teleworked for pay", "Monthly", "thousands", "Thousands of people", "People at work who teleworked or worked at home for pay in the survey reference week. Not seasonally adjusted."),
        ("telework_share", "LNU0201B46B", "Share of people at work who teleworked", "Monthly", "percent", "Percent of people at work", "Share of people at work who teleworked or worked at home for pay. Not seasonally adjusted."),
        ("telework_all_hours", "LNU0201B54F", "Share of people at work who teleworked all hours", "Monthly", "percent", "Percent of people at work", "Share of people at work who teleworked all of their hours. Not seasonally adjusted."),
    )),
    ("employment_benefits", "National Compensation Survey", "https://www.bls.gov/ebs/", 2010, (
        ("paid_vacation_access", "NBU10500000000000033030", "Access to paid vacation", "Annual", "percent", "Percent of civilian workers", "Share of civilian workers with access to paid vacation."),
        ("paid_sick_leave_access", "NBU10700000000000033087", "Access to paid sick leave", "Annual", "percent", "Percent of civilian workers", "Share of civilian workers with access to paid sick leave."),
        ("paid_holidays_access", "NBU10600000000000033073", "Access to paid holidays", "Annual", "percent", "Percent of civilian workers", "Share of civilian workers with access to paid holidays."),
        ("retirement_plan_access", "NBU19000000000000028319", "Access to employer retirement benefits", "Annual", "percent", "Percent of civilian workers", "Share of civilian workers with access to employer retirement benefits."),
        ("retirement_plan_participation", "NBU19000000000000026320", "Participation in employer retirement benefits", "Annual", "percent", "Percent of civilian workers", "Share of civilian workers participating in employer retirement benefits."),
    )),
    ("private_gross_job_flows", "Business Employment Dynamics", "https://www.bls.gov/bdm/", 1992, (
        ("private_gross_job_gains", "BDS0000000000000000110001LQ5", "Private-sector gross job gains", "Quarterly", "thousands", "Thousands of jobs", "Jobs added at opening or expanding private establishments. Seasonally adjusted."),
        ("private_gross_job_losses", "BDS0000000000000000110004LQ5", "Private-sector gross job losses", "Quarterly", "thousands", "Thousands of jobs", "Jobs lost at closing or contracting private establishments. Seasonally adjusted."),
    )),
    ("oil_and_gas_wages", "Current Employment Statistics", "https://www.bls.gov/iag/tgs/iag211.htm", 2006, (
        ("oil_gas_hourly_pay", "CEU1021100003", "Average hourly pay · Oil and gas extraction", "Monthly", "usd_hourly", "Current dollars per hour", "Average hourly earnings of all employees in NAICS 211. Not seasonally adjusted."),
        ("oil_gas_production_pay", "CEU1021100008", "Average hourly pay · Oil and gas extraction production workers", "Monthly", "usd_hourly", "Current dollars per hour", "Average hourly earnings of production and nonsupervisory employees in NAICS 211. Not seasonally adjusted."),
    )),
)


def bls_history(fetch, pack, previous, name, release, url, base_year, specs):
    final_year = date.today().year
    start = max(base_year, final_year - 4) if all(key in previous for key, *_ in specs) else base_year
    histories = {key: {month: value for month, value in previous.get(key, ({}, {}))[1].items()
                        if int(month[:4]) < start} for key, *_ in specs}
    by_code = {spec[1]: spec for spec in specs}
    for first in range(start, final_year + 1, 10):
        body = json.dumps({"seriesid":list(by_code), "startyear":first, "endyear":min(first+9, final_year)}).encode()
        payload = json.loads(fetch(Request(BLS_API, data=body, headers={"Content-Type":"application/json"})))
        if payload["status"] != "REQUEST_SUCCEEDED":
            raise ValueError(f"BLS {name}: {payload.get('message')}")
        rows = payload["Results"]["series"]
        if set(by_code) != {row["seriesID"] for row in rows}:
            raise ValueError(f"BLS {name}: missing observations")
        for row in rows:
            key, _, _, frequency, *_ = by_code[row["seriesID"]]
            initial = {"Monthly":"M", "Quarterly":"Q", "Annual":"A"}[frequency]
            for point in row["data"]:
                period = point["period"]
                if not period.startswith(initial) or period=="M13":
                    continue
                month = int(period[1:]) * {"Monthly":1, "Quarterly":3, "Annual":12}[frequency]
                try:
                    value = float(point["value"])
                except ValueError:
                    continue
                histories[key][f"{point['year']}-{month:02d}"] = value
    return [({**info, "code":code}, observations)
            for key, code, title, frequency, unit, axis, definition in specs
            for info, observations in [pack(key, title, LABOR, "BLS · "+release, url, definition, histories[key],
                                            unit=unit, horizon=axis, frequency=frequency)]]


def workbook(fetch, url):
    return closing(load_workbook(BytesIO(fetch(url)), read_only=True, data_only=True))


def neutral_rates(fetch, pack, version, sheet, column):
    book = NYFED_BOOKS + version + "_current_estimates.xlsx"
    with workbook(fetch, book) as data:
        rows = data[sheet].values
        header = next(row for row in rows if row[0]=="Date")
        if header[column] != ("US" if version.startswith("Holston") else "rstar"):
            raise ValueError("New York Fed r-star column changed")
        records = {date_key(row[0], "Quarterly"):row[column] for row in rows
                   if isinstance(row[0], datetime) and isinstance(row[column], (int, float))}
    hlw = version.startswith("Holston")
    return [pack("rstar_ny_fed" if hlw else "rstar_ny_fed_lw",
                 "U.S. neutral real interest rate · "+("HLW" if hlw else "LW"), POLICY, "Federal Reserve Bank of New York",
                 NYFED_RSTAR, "One-sided estimate of the real neutral interest rate, using the latest data vintage. "
                 + ("Holston, Laubach and Williams model." if hlw else "Laubach and Williams model."),
                 records, frequency="Quarterly")]


def payroll_forecasts(fetch, pack):
    with workbook(fetch, SPF_BOOK) as data:
        rows = data["Median_Avechg"].values
        header = next(rows)
        if header[:7] != ("YEAR","QUARTER","DEMPA2","DEMPA3","DEMPA4","DEMPA5","DEMPA6"):
            raise ValueError("SPF payroll forecast columns changed")
        columns = defaultdict(dict)
        for year, quarter, *forecasts in rows:
            if not isinstance(year, (int,float)) or quarter not in (1,2,3,4):
                continue
            for index, value in enumerate(forecasts[:5]):
                if isinstance(value, (int,float)):
                    columns[index][f"{int(year)}-{int(quarter)*3:02d}"] = value
    specs = (("spf_payroll_current","current quarter",0), ("spf_payroll_next","next quarter",1),
             ("spf_payroll_two","two quarters ahead",2), ("spf_payroll_three","three quarters ahead",3),
             ("spf_payroll_four","four quarters ahead",4))
    return [pack(key, "Expected monthly payroll gains · "+target, LABOR, "Philadelphia Fed · Survey of Professional Forecasters",
                 SPF, "Median forecast of average monthly nonfarm payroll change at the stated horizon. "
                 "Observations are dated to the survey quarter.", columns[index], frequency="Quarterly",
                 unit="thousands", horizon="Thousands of jobs per month")
            for key,target,index in specs]


def outdoor_output(fetch, pack):
    html = fetch(OUTDOOR).decode("utf-8")
    links = re.findall(r'href="([^"]+-national\.xlsx)"', html)
    if len(set(links)) != 1:
        raise ValueError("BEA outdoor recreation national workbook link changed")
    specs = (
        ("outdoor_real_value","Outdoor recreation · Real value added","tbl1","Total outdoor recreation",.001,"real_billions","Billions of chained 2017 dollars"),
        ("outdoor_nominal_value","Outdoor recreation · Nominal value added","tbl2","Total outdoor recreation",.001,"usd_billions","Billions of current dollars"),
        ("outdoor_gdp_share","Outdoor recreation · Share of GDP","tbl3","Total outdoor recreation",1,"percent","Percent of GDP"),
        ("outdoor_boating_gdp_share","Boating and fishing · Share of GDP","tbl3","Boating and fishing",1,"percent","Percent of GDP"),
    )
    results = []
    with workbook(fetch, urljoin(OUTDOOR, links[0])) as data:
        for key, title, sheet, label, scale, unit, axis in specs:
            rows = iter(data[sheet].values)
            next(rows)
            next(rows)
            header = next(rows)
            values = next(row for row in rows if row[1]==label)
            records = {f"{year}-12":value*scale for year,value in zip(header, values)
                       if isinstance(year,int) and isinstance(value,(int,float))}
            results.append(pack(key, title, ECONOMY, "BEA · Outdoor Recreation Satellite Account",
                                OUTDOOR, "U.S. national outdoor recreation value added.", records,
                                frequency="Annual", unit=unit, horizon=axis))
    return results


def enso(fetch, pack):
    seasons = ("DJF","JFM","FMA","MAM","AMJ","MJJ","JJA","JAS","ASO","SON","OND","NDJ")
    header, *rows = fetch(NOAA_FILE).decode().strip().splitlines()
    if header.split() != ["SEAS","YR","TOTAL","ANOM"]:
        raise ValueError("NOAA ONI columns changed")
    records = {}
    for row in rows:
        season, year, _, anomaly = row.split()
        records[f"{year}-{seasons.index(season)+1:02d}"] = float(anomaly)
    return [pack("noaa_enso_oni","El Niño / La Niña · Oceanic Niño Index",ECONOMY,"NOAA · Climate Prediction Center",
                 NOAA,"Three-month sea-surface temperature anomaly in the Niño 3.4 region, dated to the center month. "
                 "Positive readings indicate warmer conditions.",records,unit="temperature",horizon="Degrees Celsius")]


def income_shares(fetch, pack):
    url = ("https://www2.census.gov/programs-surveys/cps/tables/time-series/"
           "historical-income-households/h02ar.xlsx")
    source = "https://www.census.gov/data/tables/time-series/demo/income-poverty/historical-income-households.html"
    histories = [dict() for _ in range(6)]
    with workbook(fetch, url) as data:
        rows = data["h02ar"].values
        header = next(row for row in rows if row[2]=="Lowest\nquintile")
        if header[7] != "Top 5\npercent":
            raise ValueError("Census household income share columns changed")
        for row in rows:
            year = re.match(r"^((?:19|20)\d{2})(?!\d)", str(row[0]))
            if year:
                for values, number in zip(histories, row[2:8]):
                    if isinstance(number,(int,float)):
                        values[year[1]+"-12"] = number
    names = ("Lowest fifth","Second fifth","Middle fifth","Fourth fifth","Highest fifth","Top 5 percent")
    return [pack("household_income_share_"+str(i+1),"Share of household income · "+name,ECONOMY,"U.S. Census Bureau · CPS ASEC",
                 source,"Share of aggregate household money income. Table H-2, all households.",values,
                 frequency="Annual",horizon="Percent of household money income")
            for i,(name,values) in enumerate(zip(names,histories,strict=True))]


def employee_income_share(fetch, pack):
    csv = DictReader(StringIO(fetch(FRED+"graph/fredgraph.csv?id=COE,NICUR").decode("utf-8-sig")))
    if set(csv.fieldnames) != {"observation_date","COE","NICUR"}:
        raise ValueError("BEA income and compensation columns changed")
    records = {date_key(date.fromisoformat(row["observation_date"]),"Quarterly"):100*float(row["COE"])/float(row["NICUR"])
               for row in csv if row["COE"] not in ("",".") and row["NICUR"] not in ("",".") and float(row["NICUR"])>0}
    return [pack("employee_share_national_income","Employee compensation as a share of national income",LABOR,
                 "BEA via FRED",FRED+"graph/?id=COE,NICUR","Employee compensation divided by national income. "
                 "Employee compensation includes wages and benefits. Proprietors’ labor income is outside employee compensation.",
                 records,frequency="Quarterly",horizon="Percent of national income")]


def archived_tables(pack):
    data = json.loads(Path(__file__).with_name("news_public_tables.json").read_bytes())
    results = []
    for table in data["histories"]:
        url, source, group, stamp, columns, observations = (
            table[k] for k in ("url","source","group","month","columns","observations"))
        for index,(key,title,unit,horizon,definition) in enumerate(columns):
            values = {f"{year}-{stamp}":entries[index] for year,*entries in observations}
            results.append(pack(key,title,group,source,url,definition,values,minimum=3,
                                unit=unit,horizon=horizon,frequency="Annual",published=table.get("released")))
    base = data["employment_projection"]
    for id, sector, *values in base["sectors"]:
        years = base["years"]
        records = {f"{year}-12":value for year,value in zip(years,values,strict=True)}
        key = "bls_projection_"+id
        item, values = pack(key,sector+" · "+str(years[-1])+" employment projection",LABOR,
                            "BLS · Employment Projections",base["url"],
                            f"BLS Table 2.1. The {years[0]} and {years[1]} values are historical. "
                            f"The {years[-1]} value is the published projection. Intermediate years have no projections.",
                            records,minimum=3,frequency="Annual",unit="thousands",horizon="Thousands of jobs",
                            published=base["released"])
        results.append(({**item, "projection_range":[min(records),max(records)], "projection_base":f"{years[1]}-12"}, values))
    return results


def feeds(fetch, pack, previous):
    yield from ((name,partial(fred_history,fetch,pack,group,agency,specs)) for name,group,agency,specs in FRED_FEEDS)
    yield from ((name,partial(bls_history,fetch,pack,previous,name,release,url,base,specs)) for name,release,url,base,specs in BLS_FEEDS)
    yield "neutral_hlw", partial(neutral_rates,fetch,pack,"Holston_Laubach_Williams","HLW Estimates",10)
    yield "neutral_lw", partial(neutral_rates,fetch,pack,"Laubach_Williams","data",2)
    yield "spf_payroll_forecasts", partial(payroll_forecasts,fetch,pack)
    yield "outdoor_recreation", partial(outdoor_output,fetch,pack)
    yield "enso_temperature", partial(enso,fetch,pack)
    yield "household_income_shares", partial(income_shares,fetch,pack)
    yield "employee_compensation_share", partial(employee_income_share,fetch,pack)
    yield "published_news_tables", partial(archived_tables,pack)
