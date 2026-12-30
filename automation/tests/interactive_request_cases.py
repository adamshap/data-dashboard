"""Labeled natural-language requests for the Chart Genie interactive menu.
The fixture is independent of the dashboard's matching code. Each family has
one expected destination, assigned before a request is sent to the page.
"""
from itertools import product
from random import Random

def words(text):
    return text.split('|')

# Twenty distinct ways to ask about a subject. No IDs, punctuation variants
# or spelling noise for uniqueness.
LEADS = words("|show me |graph |plot |chart |tell me about |explain |how do I visualize |can you break down |help me understand |let me explore |what can you show me about |is there a chart for |where can I find |I want to compare |can I look at |what does the data say about |do you have a graph of |give me an overview of |could you walk me through ")
HISTORY = words("| over time| in the US| in the latest data| this year| last year| this month| last month| for the past year| for the last two years| over the last decade| since 2020| since the pandemic| before and after COVID| going back to 2019| over the past five years| relative to last year| compared with 2022| during the recovery| in recent months")
SNAPSHOT = words("| in the US| in the latest data| today| right now| at the moment| in this release| in a chart| for the current outlook| for the latest release| in more detail| at a glance| with the latest numbers| as of this month| using the most recent estimates| in one view| in a graph| as a comparison| for the US economy| using the newest data")
PRICES=words("inflation|consumer inflation|price growth|consumer price inflation|CPI|PCE|CPI inflation|PCE inflation|headline CPI|headline PCE|core CPI|core PCE|US inflation|the inflation rate|consumer prices|the cost of living")
REGIONS=words("|US |American |domestic |national ")
def cross(*pieces):
    return [' '.join(''.join(terms).split()) for terms in product(*pieces)]

def families():
    inflation = cross(words("contributions to |the drivers of |the components of |the makeup of |the breakdown of |what is driving |the main sources of |the categories behind |the biggest contributors to |the details behind |the parts of |the composition of |the sources of |the decomposition of |the items pushing up |the categories driving "),PRICES,
        words("| by category| by component| by spending category| broken down by sector"))
    inflation += cross(PRICES,words(" contributions| drivers| components| broken down by category| by category| breakdown| decomposition| by spending category| split by component| split into categories"))
    yield "inflation",inflation,HISTORY
    waterfall = cross(words("what changed in |what moved |the change in |the shifts in |the acceleration in |the slowdown in |the pickup in |what pushed up |what brought down |the jump in |the fall in |what explains the change in |the drop in |the drivers of the change in |what caused the rise in "),PRICES,
        words(" by category| by component| in a waterfall chart| broken out by category| split by category"))
    waterfall += cross(PRICES,words(" change by category| waterfall| waterfall chart| changes by sector| acceleration by component| deceleration by category"))
    yield "waterfall",waterfall,HISTORY
    bands=cross(words("the breadth of |the diffusion of |the spread of |the pervasiveness of |the prevalence of |the scope of |the distribution of |the extent of |the breadth measures for "),PRICES,
        words("| across items| across categories| across price categories| by inflation bucket| by inflation band| across components"))
    bands += cross(words("the share of |the fraction of |the percentage of |the number of "),words("CPI items|PCE items|prices|categories|CPI categories|PCE categories|price categories"),
        words(" going up| rising| declining| falling| above 2%| above 3%| above 4%| below 2%| below zero| with rising prices| with falling prices"))
    yield "inflation-bands",bands,HISTORY
    custom=cross(PRICES,words(" without | excluding | ex | minus | less | stripping out | net of | leaving out "),
        words("shelter|rent|energy|gasoline|food|used cars|health care|housing|airfares|gas prices|groceries|oil-sensitive items|the most volatile items|the top 10% most volatile categories|food and energy|car insurance|gas and rent"))
    custom+=cross(words("a custom |a personalized |a modified "),words("CPI basket|PCE basket|inflation basket|price basket|inflation index"))
    yield "custom-inflation",custom,HISTORY
    trend=cross(PRICES,words(" across | over | at | measured over | for | using | by "),
        words("different horizons|multiple horizons|different time horizons|short and long horizons|different periods|different time frames|several windows|one, three and six months|3, 6 and 12 months|1m, 3m and 12m|multiple time periods|different annualization windows|different lookback periods"))
    trend+=cross(words("the underlying trend in |the momentum of |the trend in |short-term momentum in "),PRICES)
    yield "trend",trend,HISTORY
    timing=cross(words("12-month |year-over-year |annual |trailing 12-month |last year's |"),PRICES,
        words(" by quarter| by 3-month period| split into quarters| in three-month chunks| in quarterly blocks| in four quarters| by three-month interval| broken into 3-month segments| split into 3-month windows| by quarterly contribution| by 3 month block"))
    yield "inflation-timing",timing,HISTORY
    cycle=cross(words("cyclical and acyclical |cyclical vs acyclical |cyclical versus noncyclical |cyclical |acyclical |noncyclical |cycle-sensitive |economically sensitive |cyclically sensitive |business cycle sensitive |cyclical vs non-cyclical |cyclical versus acyclical "),
        words("inflation|PCE|PCE inflation|core PCE inflation|core inflation|price growth|prices|PCE prices|inflation components|parts of inflation|inflation categories|components of PCE"),
        words("| by category| in the PCE index| for core PCE| based on the business cycle"))
    yield "cyclical-pce",cycle,HISTORY
    expectations=cross(words("consumer |household |market |business |survey |short-run |long-run |long-term |near-term |one-year |five-year |10-year |professional |US |"),
        words("inflation expectations|expectations for inflation|expected inflation|inflation beliefs|expectations about price growth|expectations for price increases|price expectations|inflation expectations by horizon|views on future inflation|inflation expectations across horizons|inflation expectations by source|expectations of inflation"),
        words("| by horizon| across surveys| across sources"))
    expectations+=cross(words("what consumers |what people |what households |what businesses |what markets |what investors |what firms "),words("expect |think |believe |anticipate |predict "),words("inflation is going|prices will do|inflation will be|will happen to prices|prices are headed"))
    yield "expectations",expectations,HISTORY
    flows=cross(words("flows |transitions |worker flows |worker transitions |worker movements |movement of people |monthly flows |labor market flows |labor force flows |job flows |movement of workers |the transition rate "),
        words("from employment to unemployment|from unemployment to employment|into jobs|into employment|into unemployment|out of employment|out of unemployment|into the labor force|out of the labor force|between jobs and unemployment|from employment to nonparticipation|from unemployment to nonparticipation|from nonparticipation to employment|between labor market states|between employment and unemployment"),
        words("| in counts| in levels| as rates| in percent| for workers"))
    flows+=cross(REGIONS,words("job finding rates|job separation rates|worker flows|job market flows|labor market transitions|labor force transitions|job transitions|employment flows"))
    yield "job-flows",flows,HISTORY
    groups=cross(words("US |the |national |"),words("labor market outcomes|employment-to-population ratio|employment population ratio|employment rates|jobless rates|unemployment|unemployment rates|labor force participation|participation rates|LFPR|labor market indicators|EPOP|labor force participation rates|employment outcomes"),
        words(" by | split by | broken down by | grouped by | disaggregated by | across "),words("age|age group|sex|gender|race|ethnicity|race and ethnicity|education|educational attainment|demographic group|demographics"))
    groups+=cross(words("civilian population|civilian noninstitutional population|USCPTOT|CNP16OV"),words(" by age| by sex| by gender| by race| by ethnicity"))
    yield "labor-outcomes",groups,HISTORY
    curve=cross(words("the |the latest |the US |the nominal |the current |the recent |historical |today's "),
        words("Treasury yield curve|Treasury curve|Treasury yields|Treasury rates|Treasury term structure|government bond yield curve|Treasury interest rates|yield curve|term structure of interest rates|term structure of Treasury rates|Treasury bond yields|US government yields"),
        words("| across maturities| by maturity| by tenor| for different maturities| from bills to bonds| from short to long maturities| across tenors"))
    yield "path",curve,HISTORY
    oil=cross(words("the |the latest |the current |today's |recent |monthly |historical |"),
        words("Brent|Brent crude|WTI|crude oil|oil|WTI crude|Brent crude oil|WTI crude oil"),
        words(" futures curve| forward curve| futures prices| futures strip| forward prices| forward contracts| futures term structure| futures by maturity| futures by delivery month| futures outlook| futures contracts| price curve| curve"))
    yield "oil",oil,SNAPSHOT
    gdp=cross(words("contributions to |what drives |the drivers of |the breakdown of |the components of |the decomposition of |the main sources of |the spending contributions to |the parts of |what is behind |the contributors to "),
        words("GDP|GDP growth|real GDP growth|US GDP|economic growth|real GDP|quarterly GDP growth|US economic growth|gross domestic product growth"),
        words("| by component| by sector| by spending category| by expenditure"))
    yield "gdp",gdp,HISTORY
    outlook=cross(words("the |the latest |the current |the quarterly |the annual |the professional |survey |US |"),
        words("CPI and PCE|CPI vs PCE|CPI inflation|PCE inflation|CPI|PCE|consumer inflation|inflation"),
        words(" forecasts| projections| predictions| forecasts from the SPF| with forecasts| with projections| forecasts by horizon| outlook from forecasters| forecasts from economists"))
    yield "forecast",outlook,SNAPSHOT
    histogram=cross(words("the |the latest |the current |the Chicago Fed |the final |the preliminary |the monthly |US "),
        words("unemployment forecast|unemployment rate forecast|unemployment projection|unemployment rate projection|jobless rate forecast|unemployment outlook"),
        words(" histogram| distribution| probabilities| ranges| uncertainty| odds| probability distribution| by probability"))
    yield "histogram",histogram,SNAPSHOT
    budget=cross(words("the |the latest |the current |the annual |long-run |"),
        words("CBO and OMB|OMB and CBO|CBO vs OMB|OMB vs CBO|CBO versus OMB|CBO|OMB"),
        words(" GDP projections| GDP growth projections| real GDP forecasts| forecasts for GDP| forecasts for economic growth| economic growth outlook| GDP outlook| projections for real GDP growth| growth forecasts| projections of GDP"))
    yield "budget",budget,SNAPSHOT
    imports=cross(words("AI-sensitive imports|AI related imports|AI imports|US imports linked to AI|imports related to AI|artificial intelligence imports|imports of AI equipment|imports for AI|AI hardware imports|AI-linked imports|imports associated with artificial intelligence|AI equipment imports"),
        words("| in dollars| in value terms| as a time series| by month| in dollar terms| in nominal terms| in the United States"),
        words("| on a chart| in a line chart| on a graph| in a comparison chart| on a time series chart"))
    yield "imports",imports,HISTORY

def blocks():
    rng = Random(52793)
    seen = set()
    assert len(LEADS)==len(SNAPSHOT)==len(HISTORY)==20
    for index,(key,options,tails) in enumerate(families()):
        options = sorted(set(options))
        rng.shuffle(options)
        # Give the two requested topics additional coverage. The 12 interactive
        # charts have 5,000 subjects. Featured charts add another 800.
        count = 500 if key in ("labor-outcomes", "expectations") else 400 if index < 12 else 160
        for stem in options:
            normalized=stem.lower().replace('-', ' ')
            if normalized in seen or len(stem)>170 or normalized.count('by horizon')>1: continue
            seen.add(normalized)
            yield key,stem,tails
            count-=1
            if not count: break
        assert not count,(key,count)
