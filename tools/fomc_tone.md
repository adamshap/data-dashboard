# Hawk–dove tone of FOMC minutes and statements

The [FOMC calendar](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm) links to the minutes. The [Board’s monetary policy feed](https://www.federalreserve.gov/feeds/press_monetary.xml) provides a second way to find newly published minutes before the calendar updates. Each row in `assets/fomc-tone.json` records the meeting end date, publication date, minutes URL, counts and all matched term and modifier combinations. Use the publication date on the chart. The archived series starts with the February 1993 meeting.

## Policy statements

The Minutes / Statements switch defaults to Minutes. `assets/fomc-statements.json` stores the same fields for the Board’s policy statements. The initial series contains 244 releases from February 4, 1994 through December 9, 2026. It uses the [historical meeting archives](https://www.federalreserve.gov/monetarypolicy/fomc_historical.htm) and the current calendar. Some earlier meetings have no statement. Changing documents keeps the selected meeting when available. Otherwise the chart identifies the preceding meeting in range, or the earliest available meeting.

Use the policy text up to the roll call, excluding the introductory vote count, dissent explanations, implementation notes, staff contacts and navigation. For October 8, 2008, use the U.S. decision following the joint announcement. Exclude the operational or technical releases of August 10, 2007, March 11, 2008, May 9, 2010 and October 11, 2019. Do not include separate statements of longer-run goals.

The chart uses publication dates. The CSV also preserves the meeting date, including the four releases published the following day (August 17, 2007, January 22 and October 8, 2008, and March 3, 2020). New regular policy statements use the release date as the meeting date. Check that assumption against the meeting record for any future unscheduled release.

## Scoring

Apply the dictionary of Mikael Apel, Marianna Blix Grimaldi and Isaiah Hull, [How Much Information Do Monetary Policy Committees Disclose? Evidence from the FOMC’s Minutes and Transcripts](https://doi.org/10.1111/jmcb.12885). We use [Riksbank Working Paper 381](https://www.riksbank.se/globalassets/media/rapporter/working-papers/2019/no.-381--how-much-information-do-monetary-policy-committees-disclose-evidence-from-the-fomcs-minutes-and-transcripts.pdf), section 2.1 and appendix Tables 4–6. Both series apply the same dictionary and scoring code. For minutes, use the policymakers’ discussion. Standalone staff briefings and final votes are excluded. Older minutes can combine discussion with decisions.

For each term in `fomc_dictionary.json`, the first list contains hawkish modifiers and the second dovish modifiers. Match a noun and a modifier in the same sentence in either order with at most seven intervening words. Match the longest noun first and count each qualifying pair. Preserve Table 5 as printed, including the consumer spending modifier `soft*` on both sides and `weak*` on the hawkish side. The sign on each stored count identifies its side. A sentence can have multiple matches. Proximity can give false positives, especially with negations.

For H hawkish and D dovish matches, the score is 100 × (H − D) / (H + D). That centers equation (1) at zero and scales it to ±100. A score of +60 means 80% of matches were hawkish. The score measures language, without using prices, market expectations, votes or AI judgments. The first 272 minutes releases were verified against the research history using all 6,738 matches.

Short statements can reach ±100 on very few matches. The first 244 statements contain 689 hawkish and 658 dovish matches. The 32 statements without matches are selectable and retain a source link, with a gap on the chart and a blank CSV score. Zero requires equal positive counts on each side.

## Updates

For minutes, the weekday release clock dispatches `update-fomc-tone.yml` at 2 pm New York time. Independent scheduled checks at 9:23 am, 2:09 pm, 2:34 pm, 4:23 pm and 7:23 pm pick up late or missed postings. A change to the minutes triggers the standard protected publication and browser checks. GitHub runner and publication latency can delay the public update.

Statements have a separate manual updater. Run `python tools/update_fomc_statements.py` after a policy announcement, review the new rows in `assets/fomc-statements.json` against the linked releases and include them in the next publication. The scheduled minutes workflow does not refresh statements.

Both readers confirm their latest stored release, read new releases in order and validate new documents before writing. If parsing or validation fails, the last good snapshot stays in place. Run the following from the repository root to check and refresh both histories.

```sh
python -m pip install lxml==6.1.1
python tools/test_fomc_tone.py
python tools/update_fomc_tone.py
python tools/update_fomc_statements.py
node automation/tests/test_fomc_tone.mjs
```

To audit a row using its original HTML bytes, import `update_fomc_tone` and `update_fomc_statements` from the tools directory. Call the corresponding module’s `observation(meeting, release, source, raw, update_fomc_tone.load())`. The linked historical sources may change. The updaters preserve previously recorded vintages.
