# Hawk–dove tone of FOMC minutes, statements and Chair press conferences

The [FOMC calendar](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm) links to the minutes. The [Board’s monetary policy feed](https://www.federalreserve.gov/feeds/press_monetary.xml) provides a second way to find newly published minutes before the calendar updates. Each row in `assets/fomc-tone.json` records the meeting end date, publication date, minutes URL, counts and all matched term and modifier combinations. Use the publication date on the chart. The archived series starts with the February 1993 meeting.

## Scoring

Apply the dictionary of Mikael Apel, Marianna Blix Grimaldi and Isaiah Hull, [How Much Information Do Monetary Policy Committees Disclose? Evidence from the FOMC’s Minutes and Transcripts](https://doi.org/10.1111/jmcb.12885). We use [Riksbank Working Paper 381](https://www.riksbank.se/globalassets/media/rapporter/working-papers/2019/no.-381--how-much-information-do-monetary-policy-committees-disclose-evidence-from-the-fomcs-minutes-and-transcripts.pdf), section 2.1 and appendix Tables 4–6. This series independently applies the dictionary to the policymakers’ discussion in each document. Standalone staff briefings and final votes are excluded. Older minutes can combine discussion with decisions.

For each term in `fomc_dictionary.json`, the first list contains hawkish modifiers and the second dovish modifiers. Match a noun and a modifier in the same sentence in either order with at most seven intervening words. Match the longest noun first and count each qualifying pair. Preserve Table 5 as printed, including the consumer spending modifier `soft*` on both sides and `weak*` on the hawkish side. The sign on each stored count identifies its side. A sentence can have multiple matches. Proximity can give false positives, especially with negations.

For H hawkish and D dovish matches, the score is 100 × (H − D) / (H + D). That centers equation (1) at zero and scales it to ±100. A score of +60 means 80% of matches were hawkish. The score measures language, without using prices, market expectations, votes or AI judgments. The first 272 releases were verified against the research history using all 6,738 matches.

## Statements

The [Board calendar](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm) and monetary policy feed identify releases, including unscheduled statements. The series starts in January 2006 and uses the published statement date. We check the title and date, remove the release header and stop before voting records, implementation notes and press contacts. Strategy documents and the October 2019 implementation-only notice are excluded. The Board’s June 28, 2007 statement has 20070618 in its file name. Its printed date determines its position.

Run `python tools/update_fomc_statements.py --rebuild` to read the archive. Seven of the first 176 statements have no matches in the Apel dictionary. These have blank scores in the chart and CSV. The AI model can still score the text.

## Chair press conferences

The source selector opens a separate series from the [Fed’s press conferences](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm), beginning with [April 27, 2011](https://www.federalreserve.gov/mediacenter/files/FOMCpresconf20110427.pdf). Points use the conference date. The source link for each point opens the transcript PDF. The two histories have different frequencies and cover different speakers. Do not interpret the difference as a policy surprise.

The conference series is an application of the same published dictionary. For each PDF, check the date, header and page numbering. Strip headers and footers, repair known split or misspelled Chair labels, and split on speaker labels at the start of a paragraph. Keep the Chair’s opening remarks and responses. Drop questions and all other speakers, including moderators. Run the sentence matcher separately on each turn and sum counts over the whole conference before computing the balance. A small number of matches can produce a large change. The stored data contain dates, Chair names, URLs and match counts. The initial 97 PDFs yielded 3,472 matches through December 9, 2026.

Run `python -m pip install lxml==6.1.1 pypdf==6.14.2` and `python tools/update_fomc_press.py` to check for new transcripts. To reproduce all scores from the Board’s archive, run `python tools/update_fomc_press.py --rebuild`. The Board may revise past PDFs. The scheduled update preserves final vintages and rechecks preliminary transcripts. A failed preliminary download keeps its last verified reading while the reader checks other conferences. The original PDFs stay on the Board’s website.

## Speeches

**Speeches** combines published remarks by Board members and Reserve Bank presidents. The [Board index](https://www.federalreserve.gov/json/ne-speeches.json) and the 12 Reserve Banks’ own archives supply the documents. Each chart entry links to its source. The [collector](update_fed_speeches.py) lists each archive and the [reader](fed_speeches.py) contains the HTML and PDF extraction rules. Historical coverage varies. Speakers and the years for which full texts are available differ across banks. A calendar entry, event description or video alone does not earn a score.

The initial collection used the available institutional indexes and sitemaps, including the [Philadelphia Fed’s Plosser archive](https://www.philadelphiafed.org/the-economy/monetary-policy/speech-archive-president-plosser) and archived president pages. It keeps English texts of at least 150 words. The [dictionary data](../assets/fomc-speeches.json) store the date, speaker, institution, title, source and full-text match counts. Apply the same Apel et al. formula as for the minutes. No matches leave the score blank. A hollow marker on the bar chart identifies such a speech. Speeches are arranged by date with equal spacing. Where several share a date the order is by speaker and source URL, without assuming an intraday sequence.

The San Francisco Fed publishes additional transcripts in [Events](https://www.frbsf.org/news-and-media/events/). The collector also checks Atlanta conference sessions and St. Louis Q&As. In a transcript, only the named president’s turns enter either measure. An intervening speaker ends the turn. Prepared remarks take precedence over an event transcript for the same speaker and date, even when the prepared text appears later. Reviewed guest appearances link to the publisher, including the [September 30, 2026 Minneapolis Fed appearance](https://www.minneapolisfed.org/speeches/2026/neel-kashkari-qa-at-the-council-on-foreign-relations) transcribed by the [Council on Foreign Relations](https://www.cfr.org/event/c-peter-mccolough-series-on-international-economics-with-neel-kashkari). Third-party conference archives are not systematically covered.

### AI Generated for speeches

The model was trained on minutes. Many public appearances give no guidance about future policy. The chart first looks for an attributable policy view. A hollow dot means **No clear signal**. It has no numeric value. An explicit preference for holding policy steady receives zero. These speech rules do not affect the other three sources or the Apel dictionary.

1. In [the Python rules](fomc_features.py), `speech_view` screens sentences of 35–650 characters for an outlook or recommendation involving the policy rate, policy stance or balance sheet. It rejects questions, negations, reported expectations and many historical and hypothetical examples. A description of how policy tools work is insufficient. Consumer loan APRs, easing price pressures, attributed views of others and retrospective accounts of earlier decisions can also create misleading matches. The speech rules screen for these patterns.
2. Keep up to five distinct qualifying sentences, prioritizing direct statements over conditional ones, then earlier sentences. Restore document order. With no qualifying sentence, save up to five context quotes for inspection and withhold the score.
3. Use the strongest available evidence, giving rate guidance priority over balance sheet guidance of equal strength. If the strongest views conflict, leave the score blank. Otherwise, feature the shortest supporting quote. Direct rate guidance enters the regression at +2 for tightening or −2 for easing. Balance sheet guidance uses ±1.5. Conditional views receive half weight.
4. Apply the minutes model below to the [saved quotes](../assets/fomc-ai-speeches.json). Suppress a directional result if the regression and the identified view disagree in sign. An explicit hold overrides the regression with zero. Blank readings have blank contributions. The ZIP verifies the result from each record’s quotes. The original full texts remain with their publishers.

The screen favors precision and can miss indirect views. Speech scores have no separate accuracy estimate. Speakers with more scored appearances may simply discuss policy more often.

The next listed speaker comes from the [Board calendar](https://www.federalreserve.gov/newsevents/calendar.htm) and dated upcoming appearances in regional speech archives. It can include a discussion or Q&A. Times are Eastern. The chart removes timed appearances when they start and removes entries without a start time at the start of the listed day. The calendar is incomplete when banks have yet to announce an event or post it only outside these feeds. A speaker or schedule change can take time to reach the site.

## AI Generated

Apel et al. is the default for all four sources. AI Generated estimates the policy outlook from −2 (strongly dovish) to +2 (strongly hawkish). A ridge regression learns from the average scores of six AI readers of FOMC minutes. It uses only the chosen document when scoring a release. No market response, subsequent policy decision or other document from the meeting is an input.

### Replicate the scores

From a checkout of this repository, run the following commands with Python 3.13. After installing the dependencies, replication works offline without a model account or API key.

```sh
python -m pip install numpy==2.4.6 lxml==6.1.1
python tools/fomc_ai.py
python tools/test_fomc_ai.py
python tools/fomc_ai.py --weights 2026 > weights-2026.csv
python tools/fomc_ai.py --weights full > weights-future.csv
```

The [replication script](fomc_ai.py) refits each model and checks every published score and component. Inputs include the [original ratings](../assets/fomc-readers.json) and the exact excerpts alongside the results for [minutes](../assets/fomc-ai-minutes.json), [statements](../assets/fomc-ai-statement.json) and [press conferences](../assets/fomc-ai-press.json). Each observation includes a link to the official document. **Score & quotes** labels the original Fed passages separately from the model’s explanation. When guidance points in the same direction as the score and accounts for at least half its magnitude, the panel highlights a quote with the strongest signal. Ties favor shorter quotes. Questions and sentences with conflicting signals are excluded from highlights. If the only directional reference is a rejected move, the panel can highlight that instead. The other quotes remain available. Highlighting never changes the score. CSV exports include the three signed contributions. The two optional commands show how to export the coefficients of a historical model or the model used for new releases.

### Calculation

1. The [sentence selector](fomc_features.py) ranks sentences of 35 to 650 characters by discussion of future policy, rates, asset purchases, timing, breadth of support and alternatives. It penalizes references to markets, staff and technical operations. It retains up to five unique sentences in their original order, using the same five as the original panels for minutes. Conference excerpts include only the Chair’s words.
2. Count lowercase English words and adjacent word pairs within each sentence. Keep terms appearing in at least three training documents and at most 80% of them. Multiply log(1 + count) by log((1 + training sample size) / (1 + document frequency)). Scale this vector to unit length.
3. The guidance rules recognize tightening and easing language, with discounts for conditional views and limited support. Take twice the difference between the strongest tightening and easing signals for rates. With no rate signal, take 1.5 times that difference for asset policy. An absence of both signals gives zero for this feature. A move explicitly rejected as the base case contributes zero in either direction to guidance. A timing condition such as “not until” retains the threshold rule. The word features still use the full text, so a zero guidance contribution can coexist with a nonzero score.
4. Fit ridge regression against the six-reader means. The design matrix X contains the normalized word features, the guidance feature and a constant. The coefficient vector is Xᵀ(XXᵀ + I)⁻¹y. The unit penalty applies to every coefficient. Add the contributions of words, guidance and the intercept, each rounded to six decimals. Bound the sum to [−2, +2].
5. For the historical comparison, leave out every training example from the document’s meeting year across all four sources. Subsequent documents use all 272 training meetings through December 9, 2026. The panel stays fixed. New releases never change an older reading.

The correlation with the six-reader mean was 0.716 across the 272 held-out minutes. This is a retrospective agreement check. Training for older meetings includes later years. Model design used the historical panel. This exercise does not establish forecasting accuracy or independent validation on statements or press conferences.

### Training ratings

Two panels of three readers from the same model family each read the same five selected sentences per release. Selection favored discussion of future policy, timing and alternative actions. The readers assessed the policy outlook from just after the decision through the coming meetings to about a year ahead. They did not see subsequent decisions or market reactions.

Each reader gave one rating per release. An explicit, broadly supported path of tightening scores +2 and a hawkish lean scores +1. A dovish lean scores −1 and a broadly supported easing path scores −2. Mixed views or no clear direction score 0. The action taken at the meeting alone earns no points. Readers gave priority to the expected rate path, using asset purchases or runoff when rate guidance was unclear.

To reproduce a training target, add the six integer ratings in the `votes` array in [the training data](../assets/fomc-readers.json) and divide by six. Zero can reflect either agreement on neutral or offsetting views. The judgments depend on the chosen excerpts and can vary across readings. The 272 releases through December 30, 2026 are fixed. Replaying the arithmetic reproduces the saved judgments. New AI reading sessions could produce different judgments.

## Chair changes

All four sources start with bars and mark the [Board’s official Chair start dates](https://www.federalreserve.gov/aboutthefed/bios/board/boardmembership.htm) within the visible range. Use Options to switch to a line or hide Chair changes. These dates are maintained in the `chairs` list in `assets/fomc-tone.mjs`. Add a new start date when the Board records a change of Chair. The lines use calendar time and never add observations to the score, chart hover targets or CSV. Minutes tooltips identify the Chair at the meeting even when the minutes came out after a transition.

## Updates

The speech workflow uses curl for the Kansas City, Chicago and St. Louis archives and checks for new documents and scheduled speakers every half hour from 7 am through 8 pm Eastern on weekdays, with additional overnight and weekend checks. It stores verified updates independently of the meeting workflow.

The weekday release clock dispatches `update-fomc-tone.yml` at 2 pm New York time. Weekday checks at 2:03, 2:09, 2:19, 2:34 and 2:49 pm, every 15 minutes from 3:09 to 3:54 pm and at 53 minutes past the hour from 4:53 to 8:53 pm follow the main window. Additional checks run every day at 9:23 am, 11:23 am, 1:23 pm, 4:23 pm, 5:23 pm, 7:23 pm and 9:23 pm New York time. A conference appears only after the Board posts a readable transcript. The workflow runs the three Fed adapters and then runs `python tools/fomc_ai.py --refresh`. This reads newly available texts, confirms the document against its dictionary record and recomputes the AI scores. It retries missing readings and checks preliminary transcripts again. The scheduled readers stage candidate histories in the runner’s temporary directory. The AI step pairs each new reading with its checked dictionary record before publication. New AI records include a SHA-256 fingerprint of that record. An unavailable revision keeps its previously verified pair. A new release without usable evidence stays pending until the next run. Minutes advance only in complete batches. In a local checkout, run the readers and then the AI refresh before checking the paired histories. If one source fails, the others can still publish and the workflow reports the failure. A change triggers the standard protected publication and browser checks. GitHub runner and publication latency can delay the public update.

Run `python -m pip install lxml==6.1.1`, `python tools/test_fomc_tone.py`, `python tools/update_fomc_tone.py` and `node automation/tests/test_fomc_tone.mjs` from the repository root. To audit a historical row with its original HTML bytes, call `observation(meeting, release, source, raw, load())` from `tools.update_fomc_tone`. The linked historical sources may change. The updater preserves previously recorded vintages.
