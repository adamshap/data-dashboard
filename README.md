# Inflation dashboard

A compact, static dashboard of official PCE and CPI inflation indicators and inflation expectations, hosted on GitHub Pages. No Haver connection, BEA API key, private data, or running personal computer is required.

## Data

BEA underlying-detail tables 2.3.4U and 2.4.4U provide official seasonally adjusted aggregate price indexes. All changes use index ratios and geometric compounding. Core goods and core services use the official aggregates, never subtraction of chain-type indexes. Core services excludes energy; food excludes restaurant meals. Housing excludes utilities.

Dallas Fed supplies rounded one-, six- and twelve-month annual inflation rates. Its monthly change is derived from the one-month annual rate; the unsupported three-month rate remains blank. Each source has its own reference month. Excel contains all rates, underlying BEA indexes and definitions; CSV contains all rates. The on-chart CSV contains the selected indicators and date range.

## Automatic updates

The official BEA iCalendar gates PCE downloads. Scheduled checks start at 8:31 a.m. Eastern on release days, then repeat every ten minutes through 9:21, and hourly at :31 thereafter. GitHub schedules are best effort and can start late. CPI and expectations have independent freshness checks described below. Dallas retries continue after BEA succeeds if Dallas is behind. Failures preserve validated data and appear as failed GitHub Actions runs; BEA can publish independently of Dallas. Enable workflow failure notifications in GitHub notification settings.

Full-history downloads incorporate revisions, including annual benchmarks. This dashboard does not estimate a model or freeze September vintages. Manual Actions runs can force a refresh if BEA corrects a release after the first successful download.

Public files are packaged explicitly; automation and scratch files are excluded. A version manifest and no-store requests refresh new data even in an already-open tab when it becomes visible again. GoatCounter analytics use the separate inflation-dashboard site and respect the shared skipgc browser exclusion; local previews are not tracked.

Run `pip install -r automation/requirements.txt`, `python automation/update_all.py --force`, and `python -m unittest discover -s automation/tests`. Serve the root directory with a static HTTP server to preview.

## CPI and median inflation

The PCE section of the series dropdown includes Cleveland Fed median PCE. The CPI section includes headline, core, median, 16% trimmed mean, sticky-price, flexible-price, core sticky-price and core flexible-price CPI. The grouped dropdown permits cross-family comparisons; the table shows only selected chart series. There are 46 inflation indicators (including the NY Fed model trend), 12 expectations measures and ISMI, 59 series in total.

Median PCE comes directly from Cleveland Fed full-history CSV (monthly percent changes and published year-over-year rates). Median/trimmed CPI CSV monthly changes are fractions, converted to percentages. Atlanta workbook monthly changes are also fractions; its published 1-, 3- and 12-month horizons are retained, and six-month rates compound its unrounded monthly observations. Derived rates require every month in the window; no missing-month interpolation is added.

Headline/core CPI-U indexes are published by BLS and downloaded from FRED (CPIAUCSL, CPILFESL, CPIAUCNS, CPILFENS). Annualized rates use seasonally adjusted indexes; 12-month rates use unadjusted indexes to match the usual BLS convention. The October 2025 gap in the BLS source is preserved, including dependent rate gaps. Cleveland Fed measures include that source's own October 2025 interpolation. These methods are explained under Sources and definitions.

The independent CPI check does not wait for BEA. On scheduled runs, sources are polled while any CPI measure is short of the preceding calendar month, including before release day; unavailable new months preserve the existing vintage without fabricating values. Once every source is current, CPI downloads stop until the next reference month or a forced run. Atlanta usually updates by 11 a.m. Eastern on CPI release days. BLS data on FRED may arrive later than the BLS release. Monthly and annual historical revisions are picked up by full-history downloads. BEA calendar outages do not prevent CPI updates. Each source failure retains its existing validated data while allowing other sources to publish.

Use update_all.py as the entry point: it combines independent sources before committing a complete snapshot. Direct update.py is the internal PCE stage and should not be scheduled alone. Cleveland Fed data and derived rates are attributed and shared under CC BY-SA 4.0, linked in the dashboard.

## SF Fed cyclical and acyclical core PCE

The official SF Fed workbook supplies inflation rates separately from contributions. Only the two inflation-rate series are included in the PCE section. Published one-month annualized and 12-month rates are retained. Monthly changes are recovered from the rounded annualized rates and labeled as derived; unsupported 3- and 6-month rates remain blank. Source definitions and workbook links appear on the dashboard and in the Excel export.

SF Fed freshness is checked against the latest due BEA reference month independently of BEA completion. If BEA is already current but SF Fed is behind, scheduled checks continue hourly, including the following day and subsequent days, without a one-day timeout or guessed release time. The previous SF Fed vintage remains visible with its own month until the source catches up. A source outage preserves both SF Fed histories and allows other validated sources to update.

## Supply- and demand-driven inflation

Six contribution series are read directly from the existing supply-demand dashboard's published supply_demand_ambiguous.csv: supply, demand and ambiguous, each for headline and core PCE. These are percentage-point contributions, not stand-alone inflation rates. Monthly and 12-month source values are retained; annualized one-month contributions multiply monthly contributions by 12, without compounding. Unsupported 3- and 6-month views remain blank. The picker groups these contributions separately; axis, table, tooltips, CSV and PNG identify their units.

The source dashboard already updates from BEA. This dashboard polls independently until all six source series reach the latest due BEA reference month, including after its own BEA indexes have updated. New source uploads are fetched with a changing hourly query to avoid stale Pages caches. Failed or regressed source downloads preserve the existing complete snapshot.

## Housing and services detail

PCE services excluding energy and housing is BEA's official IA001260 chain-type price index from Survey workbook Table 2.8.4. It is fetched independently until it matches the latest BEA reference month. All horizons use compounded index ratios, with the underlying index included in Excel. No subtraction of chain-type indexes or compounding of rounded headline rates is used.

CPI shelter, rent of primary residence, owners' equivalent rent of residences, core goods (commodities less food and energy), and services less energy use paired BLS seasonally adjusted and unadjusted indexes distributed by FRED. Monthly/annualized rates use SA indexes; year-over-year uses NSA indexes. FRED exports are fetched in batches of at most ten series and validated as a complete 14-index panel, preventing silent export truncation. Full histories incorporate revisions. Missing source observations remain blank.

The grouped picker contains 59 series. Search supports multiple words, group names and common aliases such as OER and supercore. A fixed picker header/footer keeps search, selection count, Reset and Done within reach. Selected chart labels have remove buttons; the table contains only selected series and disappears when none are selected. The chart, source colors, font and compact layout remain consistent across desktop and mobile.

Compact All, PCE, CPI and Expectations category buttons keep each family one tap away without scrolling through other groups. Search operates within the chosen category; Reset restores All and the default series. Share this chart is available at every viewport width, including iPad portrait and landscape. Mobile shows it beside the CSV download. It shares the same 2400 × 1400 PNG through the native file-sharing API when supported, downloads the PNG as a fallback, and treats cancellation as cancellation. Desktop retains Save chart PNG.

## Inflation expectations

Separate consumer-survey and market groups contain New York Fed SCE median one-, three- and five-year-ahead expectations; University of Michigan median one-year and five-to-ten-year expectations; and FRED Treasury five-year and ten-year breakevens and the five-year/five-year forward rate. NY Fed three- and five-year measures describe one-year inflation starting two and four years ahead, rather than averages over three or five years. Original public source histories and attribution appear in Sources and definitions and the Excel workbook.

Expectations are reported annual percentages. Selecting any expectation switches to Annual rates: expectations retain their quoted values, observed inflation uses its 12-month change, and contribution series retain percentage-point units. Monthly and annualized price-index transformations cannot be applied to forecasts. The selected table then shows annual rate, horizon and observation date. Removing the last expectation restores the previous inflation-rate view. Downloads follow the same rules.

Daily market quotes are averaged by calendar month to share the survey/inflation timeline. The latest month is partial, and its last available trading date is shown separately. Market compensation includes inflation risk and liquidity premiums and is not a pure expectation. Independent scheduled refreshes run approximately every six hours; a failed source preserves its previous history and is retried at the next scheduled check. Successful check timestamps are committed separately without republishing an unchanged site.


## Professional and business forecasts; model trend

The Expectations category separates consumer surveys, professional forecasts, business expectations and markets. SPF includes the published median CPI forecast over the next four quarters and annual-average CPI/PCE forecasts over the current and next nine calendar years. Quarterly observations are dated to the February/May/August/November survey month and labeled by survey quarter in the table; intervening months remain null in CSV, Excel and chart data. The chart connects observed quarterly points, with dots, without fabricating monthly observations. Forecast workbooks must agree on the latest quarter.

Atlanta Fed BIE uses the reported mean of expected own-firm unit-cost growth over the next 12 months (decimal fraction multiplied by 100). It is not aggregate consumer inflation or the survey median. NY Fed MCT belongs to PCE underlying measures. Its official chart's central estimate (column 3, between lower/upper bands in columns 2/4) is retained as a reported annual model trend, never converted into monthly or annualized index changes. Selecting MCT uses Annual rates, as forecasts do. Original sources, frequencies, horizons and MCT disclaimer are included in the UI and Excel. These sources share the independent six-hour refresh gate and failed-download retries; full histories retain revisions.

The page heading is Inflation dashboard. Exported/shared PNG titles name the selected series, with the rate and date range beneath them. Header and footer text wrap without truncation while retaining the 2400 × 1400 export size.


## ISMI and update coverage

Headline PCE ISMI uses the existing dashboard's published ism_data.csv baseline column ismi_headline_ar1_k3. It remains a share, never percent inflation or an annualized change. It always uses the separate right-hand ISMI (share) axis in both the page and PNG export, even when displayed alone. The left inflation axis is hidden for an ISMI-only chart. The CSV and Excel preserve the raw index and identify its units; the selected-value table reports shares alongside the selected inflation rate. It is organized under PCE / Inflation momentum.

ISMI is polled independently until it matches the latest due BEA month, with cache-busting downloads and hourly retries after the upstream dashboard's automatic BEA update. Every displayed series is covered by an updater; regression tests check complete 59-series coverage and that every CPI series can trigger a retry independently. The calendar gate and data runner share the same CPI freshness function. Failed sources preserve prior validated histories, and successful independent sources can still publish. Shared ISMI axis/rate tests run in the automatic workflow. The top name banner has been removed; the footer retains the homepage link.


## Recession shading and analytics

The optional Recessions checkbox is off by default. Subtle gray bands use monthly FRED USREC: from the month after the NBER peak through the trough month. The source refreshes with the independent six-hour sources; failed downloads retain prior dates and retry. Source coverage is explicit, so future unknown months are not inferred to be recessions or expansions. The same shading appears in PNG shares/downloads, and indicator values appear in full data exports and the chart CSV when shading is enabled.

GoatCounter stats: https://inflation-dashboard.goatcounter.com/ (private, existing account users). Production visits use one canonical / path and the Inflation dashboard title. Analytics do not load when skipgc=t in local storage, the same origin-wide preference used by the ISMI and supply/demand apps. Existing exclusions on adamshap.github.io therefore apply automatically. The local analytics-preferences.html page can set and verify this preference without tracking its own visit; it is per browser/device and survives IP changes. No credentials or IP addresses are stored in the repository.

The header summarizes PCE/CPI observation periods. Source dates lists each provider's observation month, survey quarter, or trading date, with its verified release/update date on a second line. Cleveland CPI and PCE have independent rows. Dates link to evidence on provider pages, official metadata APIs, or release documents. “Released” denotes publication; “Updated” denotes the provider's posting date; “FRED updated” explicitly denotes FRED's posting, not an inferred original release. The upstream ISMI and supply/demand rows use their dashboard update timestamps, not BEA's release timestamp.

`automation/source_releases.py` collects dates independently every six hours and whenever data periods change. Michigan's official preliminary/final results page must match the downloaded observation month before its corresponding calendar date is accepted. Future dates, stale source periods, generic SEO timestamps, HTTP Last-Modified and retrieval times are not used. Unavailable dates retry on the next scheduled run without blocking indicator publication. Previously verified dates survive outages only for the same data period; the frontend also checks that match. The full Excel includes a Source dates sheet. Date metadata does not alter indicator values.

## Producer/import prices and additional CPI components

The picker adds CPI excluding shelter, food and energy within CPI, plus a Producer & imports filter with separate Producer prices and Import prices groups. The latter includes headline final-demand PPI, final demand excluding food/energy/trade services, all-goods import prices and nonfuel import prices. The default remains headline/core PCE, 10Y; colors, chart dimensions and sharing behavior are unchanged.

CPI and PPI monthly/annualized changes use seasonally adjusted indexes; their 12-month changes use unadjusted indexes. Import prices are NSA at every horizon and exclude import duties; the chart, table, PNG and CSV identify NSA explicitly. Missing October 2025 observations and early quarterly import observations are never filled.

PPI and import prices poll independently of CPI/BEA, retry hourly while their reference month is pending, and refresh every six hours for revisions. Each has its own BLS release-date collector, with an explicitly labeled FRED posting-date fallback if the primary news release is unavailable. Previously verified release dates are retained for the same period. Excel includes separate PPI and Import price index sheets, seasonal-adjustment metadata, and Source dates. Tests cover SA/NSA transformations, missing observations, malformed/truncated downloads, independent freshness checks, release-period matching and all 59 displayed series.

## Link sharing image

Open Graph and Twitter large-card metadata use the approved Inflation Dashboard title/description and a 1200 × 630 PNG with a single blue headline-PCE year-over-year line. `automation/sharing_preview.py` renders the last ten years from the exact staged `data.json`, using the existing Source Sans font (a static TTF derived from the bundled WOFF2). No external requests or analytics run during rendering. Both deployment workflows regenerate the image, including automatic data-update deployments.

The public `preview.png` is a stable direct image link. Metadata points to an image filename hashed from its contents so new charts get a new URL. `preview-release.json` records the source data version, PCE observation month and image dimensions. Social networks may cache a previously shared URL; LinkedIn Post Inspector can request a new scrape. Tests check the PNG dimensions, populated blue curve, new-month/revision refresh, metadata/file consistency, and unchanged dashboard body.

## Context-specific rate menu and concise notes

The Rate select contains only the five inflation transformations for ordinary/mixed-ISMI selections, As reported for expectations/model trends, or ISMI share for ISMI alone. Options are rebuilt rather than hidden, avoiding native Safari pickers displaying irrelevant hidden options. Removing special series restores the prior inflation rate. Sources and definitions now uses brief grouped notes, a one-sentence ISMI description and collapsed Data credits; detailed series definitions and workbook documentation remain available.

## Responsive selected-values table

At phone widths (640px and below), the selected-series table shows only Indicator and the value at the active rate. Forecast/trend/ISMI rows retain horizon and observation date below the name, and values retain percent, percentage-point or share units. Wider layouts retain all rate columns and subtly highlight the active one. Crossing the breakpoint rebuilds the table; definition disclosures span the correct columns. The series selector and active date preset use stronger contrast from the existing palette. Rate changes preserve the active date preset. Chart rendering, dimensions, colors, PNG generation and image-only sharing remain unchanged.

## Desktop month-range picker

At widths above 640px, one date-range summary opens a compact year selector and month grid. Select a start month, then an end month; Apply commits the draft, while Cancel, Escape or clicking outside discards it. The selected range and endpoints are highlighted. Bounds follow the existing input/data bounds, including single-month ranges. Quick 1Y/2Y/5Y/10Y/20Y/All controls remain visible and update the range summary. The original From/To month inputs are deliberately retained on phones at Adam's request; switching to phone width closes the desktop picker. Popup positioning keeps it within the viewport, including short screens. The underlying start/end values still drive chart filtering, CSV/PNG and image-only sharing.

## Relevant phone table notes

Phone table notes describe only the displayed rate and series with available values. Year-over-year PCE uses one short sentence; seasonal-adjustment, contribution, forecast/trend and ISMI notes appear only when applicable. Missing-value guidance appears only for displayed missing values. The desktop table notes remain unchanged. `test_mobile_table_note.js` covers rate changes, mixed units, missing observations and absence of unrelated explanations.


### Broad prices and additional forecasts

The Broad economy dropdown group contains BEA NIPA Table 1.6.4 GDP (A191RG) and gross domestic purchases (B712RG) chain-type price indexes. Quarterly histories come from Section1All_xls.xlsx, dated to quarter-end months without monthly fill. Three- and six-month views use one- and two-quarter annualized changes; year-over-year uses four quarters. Monthly rates are unavailable. Publication dates come from the same workbook as the indexes.

SPF professional forecasts include published median next-quarter headline/core PCE inflation (PCE3/COREPCE3, annualized), dated to the survey month. These are not next-four-quarter forecasts or compounded averages of median forecasts. Both source workbooks must agree on the survey quarter. Model expectations add Cleveland Fed 1-, 5- and 10-year average annual CPI inflation estimates. Source fractions become percentages; model-output months and historical revisions are retained. The official page's last-updated date must match the model month.

All seven additions participate in the existing six-hour independent source and release-date checks, with failed downloads preserving validated data for the next retry. CSV, Excel and heat map use the same complete snapshot. The heat map retains its 2016–2019 pre-pandemic mean/sample SD and leaves quarterly gaps blank. The default headline/core PCE chart is unchanged.


## Real activity tab

`spending.html` reuses the Inflation Dashboard chart, controls, comparison, high-resolution PNG/image-only sharing, source dates and 2016–2019 heat map. The product remains named Inflation Dashboard. Top navigation links between Inflation and Real activity; default Inflation selections remain headline/core PCE. Real activity defaults to real consumer spending (PCE) alone, in bars. Selecting any quarterly series puts the chart, selected table, comparisons, CSV and PNG on a quarterly basis. PCE uses BEA published quarterly levels; other monthly series use complete-quarter average levels. No partial-quarter estimates are made. Selecting monthly series only restores monthly observations.

The 48 series are grouped as overview; households (real PCE, its major goods/services components, real retail, residential investment); businesses (nonresidential fixed investment, equipment, structures, intellectual property, industrial and manufacturing production); government (total, federal, defense, nondefense, state/local); foreign trade (exports/imports, goods/services); and sentiment (three Michigan indexes, three Philadelphia Fed regional manufacturing outlook indexes, and SF Fed news sentiment). Income measures are deliberately excluded at Adam's request. Production and sentiment are explicitly identified as distinct from spending; imports are domestic purchases from abroad, not foreign demand for U.S. output. Chained-dollar components are never added or subtracted to create aggregates.

`automation/spending.py` fetches BEA official real aggregates directly and production/real-retail data through FRED. The underlying BEA monthly PCE workbook starts in 2007; other histories retain their actual starts. Quarter-end quarterly observations are not interpolated into months. Growth uses exact index/level ratios; a one-quarter rate is annualized by raising the ratio to the fourth power, not by treating SAAR levels as monthly rates. RRSFS uses Census retail sales deflated by CPI-U, so missing October 2025 CPI leaves the October 2026 year-over-year comparison unavailable.

Michigan and Philadelphia Fed indexes retain published units. The business survey is explicitly regional (Third District manufacturing); its current activity, six-month general outlook and six-month capital expenditure outlook are net-percent diffusion indexes. News sentiment is the monthly mean of available daily SF Fed observations, without extra smoothing or missing-day interpolation. The latest partial month is labeled with the actual daily observation date. Attribution follows Buckman, Shapiro, Sudhof and Wilson (2020), based on Shapiro, Sudhof and Wilson (2020).

In the chart, sentiment uses a separate right-hand axis, standardized using each index's 2016–2019 monthly mean and sample standard deviation. The table, CSV/Excel and heat map retain published index levels. Sentiment is never annualized. Heat map colors use the same fixed pre-pandemic benchmark and mapping as Inflation; changing its growth rate leaves sentiment indexes unchanged. CSV exports identify published index units, while the Excel workbook also includes real input levels with explicit units and definitions.

`update-spending.yml` checks independently every hour at :36 Eastern, with additional release-morning retries at 8:46, 8:56, 9:06, 9:16 and 9:26. It does not wait for a BEA PCE release to update other sources. Each successful source is validated and published independently; an unavailable source preserves its last validated observations and is retried on the next scheduled run. Full downloads incorporate benchmark revisions. Publication dates come from the downloaded BEA workbook, dated provider releases/updates, or explicitly labeled FRED posting dates; retrieval time is never substituted. The workflow shares the existing data-update concurrency lock, commits the four spending artifacts, and calls the shared deployment workflow, which checks out current main so the newly committed snapshot is deployed. Both tabs use content-versioned manifests and assets. Analytics preserves the existing shared browser exclusion and records the new tab separately as `/spending`.

Validation: `python -m unittest discover -s automation/tests -p test_spending.py` and `node automation/tests/test_spending.js`, plus the existing shared chart, heat map, date picker, comparison, source notes, analytics and packaging checks.


At Adam's request, Businesses also includes seven manufacturing indicators in both published nominal and PPI-adjusted form: total shipments/new orders; durable shipments/new orders; durable orders excluding transportation; and core capital-goods shipments/new orders (nondefense excluding aircraft). Three published seasonally adjusted BLS price indexes are used: WPSFD49207 finished goods for total manufacturing, WPSFD4131 finished goods less foods/energy for durable goods, and WPSFD41312 private capital equipment for core capital goods. These are explicitly labeled estimated volume proxies because the PPI baskets do not exactly match Census product composition. No unofficial estimate is presented as an official Census real series. The raw nominal and price inputs are aligned by month with no forward filling; nominal data can advance before the derived real estimate. The source date for a derived estimate is the latest verified input posting date, labeled Inputs updated, with input periods/codes retained in the metadata. All fourteen new series also appear in the heat map with their own 2016–2019 growth benchmarks. Income remains excluded.

## Inflation Barometer

The inflation heat map includes a compact XGBoost barometer and expandable History chart. Both visuals sit under “Current Inflation Pressure,” with a centered desktop pair (dial beside a visible History chart) and a collapsible History chart below the dial on mobile. The dial shows the current percentage reading labeled “Model-implied 1-quarter-ahead inflation”; History tooltips show the same percentage measure on hover, tap, or keyboard navigation. Endpoint numbers, variable counts, and technical-check tables stay hidden. The model is trained on three-month-ahead headline PCE year-over-year inflation; it is an experimental forward-looking signal, not the current measured inflation rate. Heat map colors retain their separate 2016–2019 comparison.

`automation/barometer.py` uses the reviewed 200-tree XGBoost specification (learning rate 0.05, row subsampling 0.8, column subsampling 0.5, minimum child weight 10), current readings plus 12 monthly lags, expanding 1985+ training, minimum 36 observed training months, and training-only median imputation and standardization. Source-specific monthly publication delays precede the additional lags. Training outcomes must already be available (forecast origins at least four months earlier). Four depth/L2-penalty combinations are selected in January using three chronological validation folds, 18 months each, with a three-month gap; settings are retained within the year. Seed and initial settings are in `barometer-config.json` and `barometer-state.json`.

The frozen dial bounds are the minimum and maximum chronological XGBoost research predictions from January 2005–November 2026. Separate linear halves keep 2% exactly centered; future values beyond those endpoints are clipped. History uses the same mapping. The original history is a latest-vintage research backtest, not a true real-time-vintage history. Automatic runs append missed months and revise the latest reading as validated source data change; they do not silently rebuild the original historical study. Revised source data, approximate release delays, correlated indicators, and annual retuning remain limitations.

The existing inflation update workflow refreshes `barometer-quarter.json` after source collection, including when some sources are still pending. Public JSON contains normalized dial positions and percentage estimates for the History tooltips; full internal model state is excluded from the site package. Snapshot versions prevent an old barometer from appearing alongside newer heat map data. Failed model updates preserve the prior artifact and report a failed run; a version mismatch displays an updating message instead of an old reading. The next scheduled run retries.

The legacy internal `sd` field reports `(prediction − 2) / prediction_sd`, where `prediction_sd` is the sample standard deviation (ddof=1) of the frozen January 2005–November 2026 historical predictions. Zero means the 2% target; one unit is one historical-prediction SD. This scale is distinct from the individual-series pre-pandemic standardization in the heat map. The dial and history line positions keep the same piecewise mapping and frozen endpoints.

The historical `value` field retains percentage forecasts for older cached clients; the current UI uses that percentage field for both the dial and History. The `sd` field remains available for earlier clients and research.

The three-month horizon forecasts the year-over-year headline PCE inflation rate three months later, not a three-month annualized rate. The historical model and frozen bounds were rebuilt for that horizon. `forecast_horizon_months` configures target shifting, training-label availability, and inner-validation purging together. The previous one-year `barometer.json` is retained for older cached clients; current clients fetch `barometer-quarter.json` and verify its horizon.

XGBoost reference: Tianqi Chen and Carlos Guestrin (2016), [XGBoost: A Scalable Tree Boosting System](https://doi.org/10.1145/2939672.2939785). The production dependency is pinned to XGBoost 3.4.1. Model identifiers in configuration, historical state, and public output prevent mixing random-forest history with XGBoost readings.


## Labor market dashboard

`labor.html` is the third tab, sharing the existing chart, date controls, comparison, high-resolution PNG/share behavior, and responsive heat map. The default is unemployment and the job-openings rate over five years. The heat map opens to an overview; its category selector exposes every series without making the initial page excessively long. All three tabs use the same design and footer. GoatCounter records `/labor` in the existing Economic Data Dashboard site and respects the same `skipgc` exclusion.

`automation/labor.py` refreshes verified BLS, CBO and Department of Labor series through FRED, the Atlanta Fed Wage Growth Tracker workbook, ADP Pay Insights history, Indeed Hiring Lab posted wages, and Census QPC Table 3b labor shortages. The checked catalog retains provider titles, frequencies, seasonal adjustment and native units. Mixed-frequency FRED exports are ZIP archives of native-frequency CSVs; batches must contain every requested series. Quarterly observations stay at quarter ends. Monthly gaps are not interpolated. Weekly claims use monthly means (latest month may be partial). Revisions are downloaded across available source histories, including Census's 2016 onward published workbooks, on every refresh.

Wage, compensation, labor-cost and employment indexes/levels support compounded growth and a levels view. Already-published wage-growth rates, unemployment and participation rates, flows, counts, ratios and gaps retain their original units. Monthly employment changes are first differences in thousands. Real average earnings are explicitly labeled dashboard estimates (CPI-U for all employees, CPI-W for production/nonsupervisory workers). The vacancy/unemployment ratio matches the same month. The unemployment gap is the full-quarter mean unemployment rate minus CBO's noncyclical rate; incomplete quarters and projected CBO quarters are excluded. Household employment counts people, whereas payroll employment counts jobs.

When selected series have different units, the chart explicitly switches to 2016–2019 standard deviations for comparison; tables and CSV retain native units. When any quarterly series is selected, monthly levels are averaged over complete quarters; rates remain rates. Heat map growth choices transform wage/employment levels only. Published rates and labor levels are never compounded again. Red/blue mean above/below the pre-pandemic average, not automatically a stronger/weaker labor market. ADP and Indeed lack the full 2016–2019 reference history, so their values appear without benchmark colors. Missing values are left blank. Dates link to provider reports or explicitly labeled FRED posting dates; unavailable dates are not guessed. ADP's provider-dated history URL supplies its release date; Census uses a labeled page-update date. Indeed dates remain unavailable until verified.

`update-labor.yml` checks hourly at :15 Eastern and additionally at 8:31, 8:41, 8:51, 9:01, 9:11, 10:01 and 10:11 Eastern. It runs independently of BEA releases, retains validated data on source failures or regressions, retries on the next scheduled check, and reports failed sources through GitHub Actions. Successful partial-source updates can still publish. All four public data artifacts are built before replacement; a content-versioned manifest refreshes returning/open clients. The publication workflow builds a data-dependent labor link image automatically.

Sources: [BLS](https://www.bls.gov/), [CBO via FRED](https://fred.stlouisfed.org/series/NROU), [Atlanta Fed](https://www.atlantafed.org/research-and-data/data/wage-growth-tracker), [ADP Pay Insights](https://payinsights.adp.com/), [Indeed Hiring Lab](https://github.com/hiring-lab/indeed-wage-tracker), and [Census QPC](https://www.census.gov/programs-surveys/qpc/data/tables.html). ADP data are copyright ADP and used for noncommercial informational research; original provider definitions, attribution and source links are retained. This is a national dashboard, not an exhaustive state/local wage database.
