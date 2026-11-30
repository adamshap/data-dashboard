# Inflation dashboard

A compact, static dashboard of official PCE and CPI inflation indicators, hosted on GitHub Pages. No Haver connection, BEA API key, private data, or running personal computer is required.

## Data

BEA underlying-detail tables 2.3.4U and 2.4.4U provide official seasonally adjusted aggregate price indexes. All changes use index ratios and geometric compounding. Core goods and core services use the official aggregates, never subtraction of chain-type indexes. Core services excludes energy; food excludes restaurant meals. Housing excludes utilities.

Dallas Fed supplies rounded one-, six- and twelve-month annual inflation rates. Its monthly change is derived from the one-month annual rate; the unsupported three-month rate remains blank. Each source has its own reference month. Excel contains all rates, underlying BEA indexes and definitions; CSV contains all rates. The on-chart CSV contains the selected indicators and date range.

## Automatic updates

The official BEA iCalendar gates downloads. Scheduled checks start at 8:31 a.m. Eastern on release days, then repeat every ten minutes through 9:21, and hourly at :31 thereafter. GitHub schedules are best effort and can start late. Outside a pending release, no data downloads occur. Dallas retries continue after BEA succeeds if Dallas is behind. Failures preserve validated data and appear as failed GitHub Actions runs; BEA can publish independently of Dallas. Enable workflow failure notifications in GitHub notification settings.

Full-history downloads incorporate revisions, including annual benchmarks. This dashboard does not estimate a model or freeze September vintages. Manual Actions runs can force a refresh if BEA corrects a release after the first successful download.

Public files are packaged explicitly; automation and scratch files are excluded. A version manifest and no-store requests refresh new data even in an already-open tab when it becomes visible again. No visitor analytics are installed.

Run `pip install -r automation/requirements.txt`, `python automation/update_all.py --force`, and `python -m unittest discover -s automation/tests`. Serve the root directory with a static HTTP server to preview.

## CPI and median inflation

The PCE tab includes Cleveland Fed median PCE. The CPI tab includes headline, core, median, 16% trimmed mean, sticky-price, flexible-price, core sticky-price and core flexible-price CPI. All permits cross-family comparisons. There are 24 indicators in total.

Median PCE comes directly from Cleveland Fed full-history CSV (monthly percent changes and published year-over-year rates). Median/trimmed CPI CSV monthly changes are fractions, converted to percentages. Atlanta workbook monthly changes are also fractions; its published 1-, 3- and 12-month horizons are retained, and six-month rates compound its unrounded monthly observations. Derived rates require every month in the window; no missing-month interpolation is added.

Headline/core CPI-U indexes are published by BLS and downloaded from FRED (CPIAUCSL, CPILFESL, CPIAUCNS, CPILFENS). Annualized rates use seasonally adjusted indexes; 12-month rates use unadjusted indexes to match the usual BLS convention. The October 2025 gap in the BLS source is preserved, including dependent rate gaps. Cleveland Fed measures include that source's own October 2025 interpolation. These methods are explained under Sources and definitions.

The independent CPI check does not wait for BEA. On scheduled runs, sources are polled while any CPI measure is short of the preceding calendar month, including before release day; unavailable new months preserve the existing vintage without fabricating values. Once every source is current, CPI downloads stop until the next reference month or a forced run. Atlanta usually updates by 11 a.m. Eastern on CPI release days. BLS data on FRED may arrive later than the BLS release. Monthly and annual historical revisions are picked up by full-history downloads. BEA calendar outages do not prevent CPI updates. Each source failure retains its existing validated data while allowing other sources to publish.

Use update_all.py as the entry point: it combines independent sources before committing a complete snapshot. Direct update.py is the internal PCE stage and should not be scheduled alone. Cleveland Fed data and derived rates are attributed and shared under CC BY-SA 4.0, linked in the dashboard.
