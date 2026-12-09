"""Read the latest University of Michigan release while its history CSVs catch up."""
from datetime import date
import re

import pandas as pd

from source_releases import MONTH_PATTERN, period_in, text

MICHIGAN_HOME = "https://www.sca.isr.umich.edu/"
HEADING = re.compile(r"(Final|Preliminary) Results for (" + MONTH_PATTERN + r"\s+\d{4})", re.I)
INDEX_ROWS = {
    "consumer_sentiment": "Index of Consumer Sentiment",
    "consumer_conditions": "Current Economic Conditions",
    "consumer_expectations": "Index of Consumer Expectations",
}
INFLATION_ROWS = {
    "exp_mich_1": r"(?:year[- ]ahead|short[- ]run) inflation expectations",
    "exp_mich_5_10": r"long[- ]run inflation expectations",
}


def current_estimate(body, label):
    sentences = re.finditer(r"\b" + label + r"\s+((?:rose|fell|increased|decreased|ticked|moved|eased|"
                            r"declined|edged|climbed|jumped|dipped|held|remained|were|was|stand|stood|"
                            r"reached|registered|came|stayed|are|is)\b[^!?]*?)(?:\.(?!\d)|[!?]|$)", body, re.I)
    for sentence in sentences:
        tail = sentence[1]
        # The current reading follows "to" in a comparison. A bare prior
        # reading or a change measured in percentage points is insufficient.
        reading = re.search(r"\b(?:to|at|was|were|is|are|of)\s+(-?\d+(?:\.\d+)?)\s*%", tail, re.I)
        if reading and (not re.search(r"\bfrom\b", tail, re.I) or
                        re.match(r"to\b", reading[0], re.I)):
            value = float(reading[1])
            if -10 < value < 50:
                return value
    raise ValueError("Michigan release is missing a labeled current inflation estimate")


def with_latest_release(values, key, raw):
    if raw is None:
        return values, {}
    html = raw.decode("utf-8", errors="replace")
    body = text(html)
    heading = HEADING.search(body)
    if not heading:
        raise ValueError("Michigan release heading is missing")
    period = pd.Period(period_in(heading[2]), freq="M")
    if period > pd.Period(date.today(), freq="M"):
        raise ValueError("Michigan release month is in the future")
    if period <= values.index[-1]:
        return values, {}
    if period != values.index[-1] + 1:
        raise ValueError("Michigan release does not follow the latest CSV observation")

    if key in INDEX_ROWS:
        table = re.search(r'<table\b[^>]*\bid=["\']front_table["\'][^>]*>(.*?)</table>', html, re.I | re.S)
        reading = table and re.search(
            r"\b" + INDEX_ROWS[key] + r"\s+(\d+(?:\.\d+)?)\b", text(table[1]), re.I)
        if not reading or not 0 < float(reading[1]) < 200:
            raise ValueError(f"Michigan release is missing the latest {INDEX_ROWS[key]} reading")
        value = float(reading[1])
    else:
        value = current_estimate(body, INFLATION_ROWS[key])
    return pd.concat([values, pd.Series([value], index=pd.PeriodIndex([period]))]), {
        "source_url": MICHIGAN_HOME, "source_edition": heading[1].lower(),
    }
