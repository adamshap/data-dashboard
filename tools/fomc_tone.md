# Hawk–dove tone of FOMC minutes and Chair press conferences

The [FOMC calendar](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm) links to the minutes. The [Board’s monetary policy feed](https://www.federalreserve.gov/feeds/press_monetary.xml) provides a second way to find newly published minutes before the calendar updates. Each row in `assets/fomc-tone.json` records the meeting end date, publication date, minutes URL, counts and all matched term and modifier combinations. Use the publication date on the chart. The archived series starts with the February 1993 meeting.

## Scoring

Apply the dictionary of Mikael Apel, Marianna Blix Grimaldi and Isaiah Hull, [How Much Information Do Monetary Policy Committees Disclose? Evidence from the FOMC’s Minutes and Transcripts](https://doi.org/10.1111/jmcb.12885). We use [Riksbank Working Paper 381](https://www.riksbank.se/globalassets/media/rapporter/working-papers/2019/no.-381--how-much-information-do-monetary-policy-committees-disclose-evidence-from-the-fomcs-minutes-and-transcripts.pdf), section 2.1 and appendix Tables 4–6. This series independently applies the dictionary to the policymakers’ discussion in each document. Standalone staff briefings and final votes are excluded. Older minutes can combine discussion with decisions.

For each term in `fomc_dictionary.json`, the first list contains hawkish modifiers and the second dovish modifiers. Match a noun and a modifier in the same sentence in either order with at most seven intervening words. Match the longest noun first and count each qualifying pair. Preserve Table 5 as printed, including the consumer spending modifier `soft*` on both sides and `weak*` on the hawkish side. The sign on each stored count identifies its side. A sentence can have multiple matches. Proximity can give false positives, especially with negations.

For H hawkish and D dovish matches, the score is 100 × (H − D) / (H + D). That centers equation (1) at zero and scales it to ±100. A score of +60 means 80% of matches were hawkish. The score measures language, without using prices, market expectations, votes or AI judgments. The first 272 releases were verified against the research history using all 6,738 matches.

## Chair press conferences

The source selector opens a separate series from the [Fed’s press conferences](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm), beginning with [April 27, 2011](https://www.federalreserve.gov/mediacenter/files/FOMCpresconf20110427.pdf). Points use the conference date. The source link for each point opens the transcript PDF. The two histories have different frequencies and cover different speakers. Do not interpret the difference as a policy surprise.

The conference series is an application of the same published dictionary. For each PDF, check the date, header and page numbering. Strip headers and footers, repair known split or misspelled Chair labels, and split on speaker labels at the start of a paragraph. Keep the Chair’s opening remarks and responses. Drop questions and all other speakers, including moderators. Run the sentence matcher separately on each turn and sum counts over the whole conference before computing the balance. A small number of matches can produce a large change. The stored data contain dates, Chair names, URLs and match counts. The initial 97 PDFs yielded 3,472 matches through December 9, 2026.

Run `python -m pip install lxml==6.1.1 pypdf==6.14.2` and `python tools/update_fomc_press.py` to check for new transcripts. To reproduce all scores from the Board’s archive, run `python tools/update_fomc_press.py --rebuild`. The Board may revise past PDFs. The scheduled update preserves final vintages and rechecks preliminary transcripts. The original PDFs stay on the Board’s website.

## AI Generated

Apel et al. is the default measure for both sources. For minutes, the Measure menu also offers an archived average of six AI ratings. Two panels of three readers from the same model family each read the same five selected sentences per release. Selection favored discussion of future policy, timing and alternative actions. The readers assessed the policy outlook from just after the decision through the coming meetings to about a year ahead. They did not see subsequent decisions or market reactions.

Each reader gave one rating per release. An explicit, broadly supported path of tightening scores +2 and a hawkish lean scores +1. A dovish lean scores −1 and a broadly supported easing path scores −2. Mixed views or no clear direction score 0. The action taken at the meeting alone earns no points. Readers gave priority to the expected rate path, using asset purchases or runoff when rate guidance was unclear.

To reproduce a point, add the six integer ratings in the CSV or the `votes` array in [the archive](../assets/fomc-readers.json) and divide by six. Zero can reflect either agreement on neutral or offsetting views. The judgments depend on the chosen excerpts and can vary across readings. The 272 releases through December 30, 2026 are fixed. Extending this measure requires six new ratings per release. Only the dictionary series update automatically.

## Chair changes

Both charts start with bars and mark the [Board’s official Chair start dates](https://www.federalreserve.gov/aboutthefed/bios/board/boardmembership.htm) within the visible range. Use Options to switch to a line or hide Chair changes. These dates are maintained in the `chairs` list in `assets/fomc-tone.mjs`. Add a new start date when the Board records a change of Chair. The lines use calendar time and never add observations to the score, chart hover targets or CSV. Minutes tooltips identify the Chair at the meeting even when the minutes came out after a transition.

## Updates

The weekday release clock dispatches `update-fomc-tone.yml` at 2 pm New York time. Scheduled checks at 9:23 am, 2:09 pm, 2:34 pm, 3:39 pm, 4:23 pm and 7:23 pm pick up late or missed postings. A conference appears only after the Board posts a readable transcript. Each reader validates its full update before replacing the previous snapshot. If one source fails, the other can still publish and the workflow reports the failed reader. A change triggers the standard protected publication and browser checks. GitHub runner and publication latency can delay the public update.

Run `python -m pip install lxml==6.1.1`, `python tools/test_fomc_tone.py`, `python tools/update_fomc_tone.py` and `node automation/tests/test_fomc_tone.mjs` from the repository root. To audit a historical row with its original HTML bytes, call `observation(meeting, release, source, raw, load())` from `tools.update_fomc_tone`. The linked historical sources may change. The updater preserves previously recorded vintages.
