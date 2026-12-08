"""Build lazily loaded CBO and OMB projection vintages for Chart Genie."""
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from gzip import compress
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from urllib.error import HTTPError

from openpyxl import load_workbook
from pypdf import PdfReader
import xlrd

from financial_fiscal import ROOT, csv_rows, fetch, numeric

CBO = "https://raw.githubusercontent.com/US-CBO/cbo-data/main/"
OMB_ARCHIVE = "https://obamawhitehouse.archives.gov/sites/default/files/omb/budget/fy2017/assets/historicadministrationforecasts.xls"
GOVINFO = "https://www.govinfo.gov"
OMB_SOURCES = ("Budget authority", "Outlays", "Receipts")


def month(period):
    value = str(period).strip()
    quarter = re.fullmatch(r"(\d{4})[qQ]([1-4])", value)
    if quarter:
        return f"{quarter[1]}-{int(quarter[2]) * 3:02d}", "Quarterly"
    year = re.fullmatch(r"(FY|CY)?(\d{4})(?:\.0)?", value)
    if year:
        return year[2] + ("-09" if year[1] == "FY" else "-12"), "Annual"
    raise ValueError(f"Unexpected projection period: {period!r}")


def record(key, name, unit, dates, source, url, frequency="Annual", basis="Calendar year", aliases=()):
    dates = [[date, value] for date, value in sorted(dates.items()) if value is not None]
    if not dates:
        return None
    return dict(key=key, name=name, unit=unit, dates=dates, source=source, url=url,
                frequency=frequency, basis=basis, aliases=list(aliases))


def cbo_file(d, schema, file, read):
    raw = list(csv_rows(read(CBO + file["downloadURL"])))
    vintage = file["vintage"]
    year = int(vintage[:4])
    category = file["file_type"]
    source = "CBO · " + d["title"]
    url = d.get("landingPage") or schema["source_url"]
    members = defaultdict(dict)
    metadata = {}
    if d["identifier"] == "demographic":
        domain = schema["domains"][category]
        for row in raw:
            day, _ = month(row["year"])
            if int(day[:4]) < year:
                continue
            for measure, unit in domain["units"].items():
                column = "people" if measure == "number_of_people" and "people" in row else measure
                dimensions = tuple((name, value) for name, value in row.items()
                                   if name not in ("year", column) and name not in domain["units"])
                label = ", ".join(f"{name.replace('_', ' ')} {value}" for name, value in dimensions)
                code = json.dumps([category, measure, dimensions], separators=(",", ":"))
                members[code][day] = numeric(row[column])
                metadata[code] = (f"{domain['description'].split(' by ')[0]} · {label}", unit, "Annual", "Calendar year", ())
    elif category == "lfp_rates":
        for row in raw:
            day, _ = month(row["year"])
            if int(day[:4]) < year:
                continue
            code = "lfp_" + row["sex"] + "_" + row["age_group"]
            members[code][day] = numeric(row["lfp_rate"])
            metadata[code] = (f"Labor force participation · {row['sex']} · {row['age_group']}",
                              "Percent", "Annual", "Calendar year", ())
    elif d["identifier"] == "spending_detail":
        for row in raw:
            day, _ = month(row["date"])
            if int(day[:4]) < year:
                continue
            for field in ("budget_authority", "outlays"):
                code = field + "_" + row["tin"]
                title = f"{field.replace('_', ' ').capitalize()} · {row['title']} · {row['agency']}"
                value = numeric(row[field])
                if value is not None:
                    members[code][day] = members[code].get(day, 0) + value / 1000
                metadata[code] = (title, "Billions of dollars", "Annual", "Fiscal year", (row["tin"],))
    else:
        fields = {key: value for name, block in schema.items()
                  if (name == "fields" or name.endswith("_fields")) and isinstance(block, dict)
                  for key, value in block.items() if isinstance(value, dict)}
        for row in raw:
            day, frequency = month(row["date"])
            fiscal = row["date"].startswith("FY") or category in ("fiscal", "annual_fy")
            if fiscal and frequency == "Annual":
                day = day[:4] + "-09"
            status = row.get("estimate_type")
            if status == "actual" or (not status and (int(day[:4]) < year or
                                                       frequency == "Quarterly" and day < vintage)):
                continue
            key = row["variable"]
            field = fields.get(key, {})
            code = category + "_" + key
            basis = "Fiscal year" if fiscal else "Calendar year"
            members[code][day] = numeric(row["value"])
            metadata[code] = (field.get("description") or key.replace("_", " ").capitalize(),
                              field.get("unit") or "Published units", frequency, basis, (key,))
    out = []
    for code, values in members.items():
        name, unit, frequency, basis, aliases = metadata[code]
        item = record(d["identifier"] + "_" + code, name, unit, values, source, url, frequency, basis, aliases)
        if item:
            out.append(item)
    return "cbo-" + vintage, out


def workbook_rows(raw):
    if raw.startswith(b"PK"):
        workbook = load_workbook(BytesIO(raw), read_only=True, data_only=True)
        try:
            yield from workbook.active.values
        finally:
            workbook.close()
    elif raw.startswith(bytes.fromhex("D0CF11E0")):
        sheet = xlrd.open_workbook(file_contents=raw).sheet_by_index(0)
        for index in range(sheet.nrows):
            yield sheet.row_values(index)


def omb_accounts(year, number, read):
    pkg = f"BUDGET-{year}-DB"
    base = f"{GOVINFO}/content/pkg/{pkg}/xls/{pkg}-{number}."
    for suffix in ("xlsx", "xls"):
        rows = workbook_rows(read(base + suffix, optional=True))
        header = next(rows, None)
        if header:
            break
    else:
        return f"omb-{year}", []
    positions = {str(label).strip().lower(): index for index, label in enumerate(header)}
    year_columns = [(index, int(float(label))) for index, label in enumerate(header)
                    if re.fullmatch(r"(?:19|20)\d{2}(?:\.0)?", str(label)) and int(float(label)) >= year - 1]
    if not year_columns or "account name" not in positions:
        print(f"Skipping legacy OMB workbook without usable year or account headers: {pkg}-{number}", flush=True)
        return f"omb-{year}", []
    group = OMB_SOURCES[number - 1]
    values = defaultdict(dict)
    for row in rows:
        def col(name):
            index = positions.get(name, len(row))
            return str(row[index] or "").strip() if index < len(row) else ""
        account, code = col("account name"), col("account code")
        agency = col("agency name") or col("source category name")
        if not account or not agency:
            continue
        key = (account, code, agency)
        for index, period in year_columns:
            value = numeric(row[index]) if index < len(row) else None
            if value is not None:
                day = f"{period}-09"
                values[key][day] = values[key].get(day, 0) + value / 1e6
    url = f"{GOVINFO}/app/details/{pkg}/{pkg}-{number}"
    out = [record(f"account_{number}_{account}_{code}_{agency}", f"{group} · {account} · {agency}",
                  "Billions of dollars", observations, "OMB · Public Budget Database", url,
                  basis="Fiscal year", aliases=(code,) if code else ())
           for (account, code, agency), observations in values.items() if any(observations.values())]
    return f"omb-{year}", out


def omb_historical_economics(read):
    book = xlrd.open_workbook(file_contents=read(OMB_ARCHIVE))
    for sheet in book.sheets()[1:]:
        title = str(sheet.cell_value(0, 0))
        fy = re.search(r"FY\s*(19\d{2}|20\d{2})", title, re.I)
        if not fy:
            continue
        year = int(fy[1])
        date_columns = []
        previous = ""
        items = []
        for row in sheet.get_rows():
            values = [cell.value for cell in row]
            label = re.sub(r"\.{2,}", "", str(values[0])).strip()
            if re.search(r"calendar year", label, re.I):
                date_columns = [(index, int(value)) for index, value in enumerate(values[1:], 1)
                                if isinstance(value, (int, float)) and year - 1 <= value <= year + 12]
                continue
            if not date_columns or not label or "source:" in label.lower():
                continue
            data = {f"{period}-12": numeric(values[i]) for i, period in date_columns}
            if not any(value is not None for value in data.values()):
                continue
            is_change = bool(re.match(r"%|percent change", label, re.I))
            name = previous + " · " + label if is_change and previous else label
            if not is_change:
                previous = label
            unit = "Percent" if re.search(r"%|percent|interest rate", name, re.I) else "Published units"
            item = record(f"macro_{sheet.name}_{len(items)}", name, unit, data,
                          "OMB · Historical economic assumptions", OMB_ARCHIVE)
            if item:
                items.append(item)
        if items:
            yield f"omb-{year}", items


def omb_summary(year, read):
    pkg = f"BUDGET-{year}-BUD"
    url = f"{GOVINFO}/content/pkg/{pkg}/pdf/{pkg}.pdf"
    pdf = PdfReader(BytesIO(read(url)))
    value_pattern = r"[−–-]?\d[\d,]*(?:\.\d+)?|\*"
    items = []
    for page in reversed(pdf.pages):
        body = page.extract_text()
        if "gross domestic product (gdp):" not in body.lower() or "economic assumptions" not in re.sub(r"e\s+conomic", "economic", body, flags=re.I).lower():
            continue
        split = re.split(r"Gross Domestic Product \(GDP\):", body, maxsplit=1, flags=re.I)
        if len(split) != 2:
            continue
        columns = [int(value) for value in re.findall(r"\b20\d{2}\b", split[0])][-13:]
        if not columns or columns != list(range(columns[0], columns[-1] + 1)):
            continue
        if not re.search(r"Nominal level.*?91-day Treasury bills.*?Unemployment rate", split[1], re.S | re.I):
            continue
        labels = ("Nominal GDP level, billions of dollars", "Nominal GDP growth, year/year",
                  "Real GDP growth, year/year", "Real GDP growth, Q4/Q4",
                  "GDP price index growth, year/year", "CPI inflation, year/year",
                  "91-day Treasury bill rate", "10-year Treasury note rate", "Civilian unemployment rate")
        table = re.split(r"\bNote:", split[1], maxsplit=1)[0]
        # GovInfo has used both row-major and column-major text order in its PDF tables.
        row_values = [re.findall(value_pattern, part.strip()) for part in re.findall(
            r"\.{2,}\s*((?:" + value_pattern + r")[^\n]*)", table)
            if len(re.findall(value_pattern, part.strip())) == len(columns)]
        if len(row_values) != len(labels):
            raw = [match.group() for row in table.rsplit("...", 1)[-1].splitlines()
                   if (match := re.fullmatch(value_pattern, row.strip()))]
            if len(raw) != len(columns) * len(labels):
                continue
            row_values = [raw[i::len(labels)] for i in range(len(labels))]
        for i, (label, values) in enumerate(zip(labels, row_values)):
            data = {f"{period}-12": numeric(value.replace(",", "").replace("−", "-").replace("–", "-"))
                    for period, value in zip(columns[1:], values[1:])}
            unit = "Billions of dollars" if "billions" in label.lower() else "Percent"
            items.append(record(f"summary_macro_{i}", label, unit, data, "OMB · Economic assumptions", url))
        break
    for page in reversed(pdf.pages):
        body = page.extract_text()
        split = re.split(r"Budget totals in billions of dollars:", body, maxsplit=1, flags=re.I)
        if len(split) != 2:
            continue
        years = re.search(r"(?:(?:19|20)\d{2} ){5,}(?:19|20)\d{2}", split[0])
        if not years:
            continue
        columns = [int(period) for period in years[0].split()]
        lines = re.split(r"Budget totals as a percent of GDP:", split[1], maxsplit=1, flags=re.I)
        for index, section in enumerate(lines):
            unit = "Billions of dollars" if index == 0 else "% of GDP"
            for label, values in re.findall(r"^\s*([A-Za-z][^\n]*?)\s*\.{3,}\s*([^\n]+)", section, re.M):
                label = re.sub(r"\s+\d+$", "", label.strip())
                if not re.match(r"^(?:receipts|outlays|deficit|debt held by the public|gross domestic product)\b", label, re.I):
                    continue
                numbers = re.findall(value_pattern, values)
                if len(numbers) < len(columns):
                    continue
                data = {f"{period}-09": numeric(value.replace(",", "").replace("−", "-").replace("–", "-"))
                        for period, value in zip(columns, numbers) if period >= year-1}
                key = "summary_budget_" + label.lower() + "_" + str(index)
                if not any(item and item["key"]==key for item in items):
                    items.append(record(key, label, unit, data, "OMB · President’s Budget totals", url, basis="Fiscal year"))
        break
    return f"omb-{year}", [item for item in items if item]


def omb_borrowing_tables(read):
    url = "https://www.whitehouse.gov/wp-content/uploads/2026/04/ap_11_tables_fy2027.xlsx"
    workbook = load_workbook(BytesIO(read(url)), read_only=True, data_only=True)
    items = []
    # The Government accounts table publishes year-end holdings for FY2027 only.
    tables = (
        ("11-2", 6, "Borrowing from the public", 1, ((2, 2026), (3, 2027))),
        ("11-3", 5, "Agency debt, end of year", 1000, ((4, 2026), (6, 2027))),
        ("11-3", 5, "Agency borrowing or repayment", 1000, ((3, 2026), (5, 2027))),
        ("11-5", 6, "Investment in government account securities", 1000, ((2, 2026), (3, 2027))),
        ("11-5", 6, "Debt held by government accounts", 1000, ((4, 2027),)),
    )
    try:
        for sheet, start, topic, divisor, columns in tables:
            worksheet = workbook[sheet]
            worksheet.reset_dimensions()
            for index, row in enumerate(worksheet.iter_rows(min_row=start, max_col=7, values_only=True), start):
                if not isinstance(row[0], str) or "..." not in row[0]:
                    continue
                label = re.sub(r"/\d+$", "", row[0].split("...", 1)[0].strip())
                data = {f"{year}-09": value/divisor for column, year in columns
                        if (value := numeric(row[column])) is not None}
                item = record(f"borrowing_{sheet}_{topic}_{index}", topic+" · "+label, "Billions of dollars",
                              data, "OMB · Federal Borrowing and Debt", url, basis="Fiscal year")
                if item:
                    items.append(item)
    finally:
        workbook.close()
    return "omb-2027", items


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--latest-omb", type=int, default=2027)
    parser.add_argument("--first-omb-db", type=int, default=1996)
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)

    def read(url, optional=False):
        target = args.cache / sha256(url.encode()).hexdigest()
        if target.exists():
            return target.read_bytes()
        try:
            raw = fetch(url)
        except HTTPError as error:
            if optional and error.code in (403, 404):
                return b""
            raise
        target.write_bytes(raw)
        return raw

    result = defaultdict(list)
    catalog = json.loads(read(CBO + "catalog.json"))
    with ThreadPoolExecutor(max_workers=12) as pool:
        jobs = []
        for dataset in catalog["datasets"]:
            if dataset["identifier"] == "historical_budget":
                continue
            schema = json.loads(read(CBO + dataset["schema_path"]))
            jobs.extend(pool.submit(cbo_file, dataset, schema, file, read) for file in dataset["distribution"])
        jobs.extend(pool.submit(omb_accounts, year, number, read)
                    for year in range(args.first_omb_db, args.latest_omb + 1) for number in (1, 2, 3))
        jobs.extend(pool.submit(omb_summary, year, read) for year in range(2018, args.latest_omb + 1))
        jobs.append(pool.submit(omb_borrowing_tables, read))
        for key, items in omb_historical_economics(read):
            result[key].extend(items)
        for job in jobs:
            key, items = job.result()
            result[key].extend(items)

    output = ROOT / "projection-data"
    output.mkdir(exist_ok=True)
    index = {}
    for vintage, members in sorted(result.items()):
        unique = {}
        for item in members:
            key = sha256(item["key"].encode()).hexdigest()[:16]
            unique[key] = {**item, "code": item["key"], "key": key}
        if not unique:
            continue
        raw = json.dumps(list(unique.values()), ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        filename = vintage + ".json.gz"
        (output / filename).write_bytes(compress(raw, mtime=0))
        index[vintage] = {"file": filename, "count": len(unique), "version": sha256(raw).hexdigest()[:16]}
        print(vintage, len(unique), flush=True)
    (output / "index.json").write_text(json.dumps(index, separators=(",", ":")) + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
