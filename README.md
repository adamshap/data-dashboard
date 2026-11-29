# PCE inflation dashboard

A compact, static dashboard of official PCE inflation indicators, hosted on GitHub Pages. No Haver connection, BEA API key, private data, or running personal computer is required.

## Data

BEA underlying-detail tables 2.3.4U and 2.4.4U provide official seasonally adjusted aggregate price indexes. All changes use index ratios and geometric compounding. Core goods and core services use the official aggregates, never subtraction of chain-type indexes. Core services excludes energy; food excludes restaurant meals. Housing excludes utilities.

Dallas Fed supplies rounded one-, six- and twelve-month annual inflation rates. Its monthly change is derived from the one-month annual rate; the unsupported three-month rate remains blank. Each source has its own reference month. Excel contains all rates, underlying BEA indexes and definitions; CSV contains all rates. The on-chart CSV contains the selected indicators and date range.

## Automatic updates

The official BEA iCalendar gates downloads. Scheduled checks start at 8:31 a.m. Eastern on release days, then repeat every ten minutes through 9:21, and hourly at :31 thereafter. GitHub schedules are best effort and can start late. Outside a pending release, no data downloads occur. Dallas retries continue after BEA succeeds if Dallas is behind. Failures preserve validated data and appear as failed GitHub Actions runs; BEA can publish independently of Dallas. Enable workflow failure notifications in GitHub notification settings.

Full-history downloads incorporate revisions, including annual benchmarks. This dashboard does not estimate a model or freeze September vintages. Manual Actions runs can force a refresh if BEA corrects a release after the first successful download.

Public files are packaged explicitly; automation and scratch files are excluded. A version manifest and no-store requests refresh new data even in an already-open tab when it becomes visible again. No visitor analytics are installed.

Run `pip install -r automation/requirements.txt`, `python automation/update.py --force`, and `python -m unittest discover -s automation/tests`. Serve the root directory with a static HTTP server to preview.
