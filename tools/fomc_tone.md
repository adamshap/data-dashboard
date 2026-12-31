# Hawk–dove tone of FOMC minutes

The [FOMC calendar](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm) links to the minutes. The [Board’s monetary policy feed](https://www.federalreserve.gov/feeds/press_monetary.xml) provides a second way to find newly published minutes before the calendar updates. Each row in `assets/fomc-tone.json` records the meeting end date, publication date, minutes URL, counts and all matched term and modifier combinations. Use the publication date on the chart. The archived series starts with the February 1993 meeting.

## Scoring

Apply the dictionary of Mikael Apel, Marianna Blix Grimaldi and Isaiah Hull, [How Much Information Do Monetary Policy Committees Disclose? Evidence from the FOMC’s Minutes and Transcripts](https://doi.org/10.1111/jmcb.12885). We use [Riksbank Working Paper 381](https://www.riksbank.se/globalassets/media/rapporter/working-papers/2019/no.-381--how-much-information-do-monetary-policy-committees-disclose-evidence-from-the-fomcs-minutes-and-transcripts.pdf), section 2.1 and appendix Tables 4–6. This series independently applies the dictionary to the policymakers’ discussion in each document. Standalone staff briefings and final votes are excluded. Older minutes can combine discussion with decisions.

For each term in `fomc_dictionary.json`, the first list contains hawkish modifiers and the second dovish modifiers. Match a noun and a modifier in the same sentence in either order with at most seven intervening words. Match the longest noun first and count each qualifying pair. Preserve Table 5 as printed, including the consumer spending modifier `soft*` on both sides and `weak*` on the hawkish side. The sign on each stored count identifies its side. A sentence can have multiple matches. Proximity can give false positives, especially with negations.

For H hawkish and D dovish matches, the score is 100 × (H − D) / (H + D). That centers equation (1) at zero and scales it to ±100. A score of +60 means 80% of matches were hawkish. The score measures language, without using prices, market expectations, votes or AI judgments. The first 272 releases were verified against the research history using all 6,738 matches.

## Updates

The weekday release clock dispatches `update-fomc-tone.yml` at 2 pm New York time. Independent scheduled checks at 9:23 am, 2:09 pm, 2:34 pm, 4:23 pm and 7:23 pm pick up late or missed postings. The updater rechecks the last stored release, reads missing meetings in order and validates all new documents before writing. If parsing or validation fails the last good snapshot stays in place. A change triggers the standard protected publication and browser checks. GitHub runner and publication latency can delay the public update.

Run `python -m pip install lxml==6.1.1`, `python tools/test_fomc_tone.py`, `python tools/update_fomc_tone.py` and `node automation/tests/test_fomc_tone.mjs` from the repository root. To audit a historical row with its original HTML bytes, call `observation(meeting, release, source, raw, load())` from `tools.update_fomc_tone`. The linked historical sources may change. The updater preserves previously recorded vintages.
