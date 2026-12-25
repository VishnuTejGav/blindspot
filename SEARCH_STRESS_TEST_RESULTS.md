# Search stress test v1 | an observed loss is a reason to inspect

[Protocol](SEARCH_STRESS_TEST_PROTOCOL.md) frozen at 1019a20 before collecting pilot results. [Queries and ordered responses](benchmark/stress/requests.json) · [splits, losses, gains, decisions](benchmark/stress/scores.json). Replay locally with `python -B scripts/stress-score.py` after the independent audit. The Vitest integration suite checks all 96 visible-ID decisions against the app logic. The collector uses the configured OpenAlex key and resumes completed pages. It is unnecessary for offline replay.

## What happened

Twelve medical reviews, 231 eligible topic–reference pairs, 81 visible and 150 withheld. The top 50 baseline matched **5 visible examples across just four reviews** and 7 withheld references. No visible baseline example could disappear on the other eight topics. A missing seed is a useful description of a specific change. It is a weak proxy for what happened to other papers.

|Edit vs original|Withheld matches /150|Net harmful topics /12|Any withheld loss|True warnings|False warnings|
|---|---:|---:|---:|---:|---:|
|Repeat|7|0|0|0|0|
|Swap AND order|7|0|0|0|0|
|Alternate term|3|4|6|1|3|
|Remove concept|2|5|5|1|0|
|Add trial constraint|4|4|5|2|2|
|Narrower term|6|3|5|1|3|
|Compound Boolean|8|2|3|0|2|
|Keyword expansion|10|3|5|1|3|

Two reversed-operand controls changed the ID set without reducing withheld hits. “Harmful” means net loss of withheld matches at this cap. An edited strategy may still be appropriate for a changed question. False warnings refer to that proxy outcome even when the named seed truly left. All six true warnings came from just two reviews (27 and 44).

|Warning rule|Detected /21|False positives /75|Recovered / sacrificed by reverting|Withheld hits after /1200|
|---|---:|---:|---:|---:|
|Paired seed disappearance, same as app|6 (28.6%)|13 (17.3%)|13 / 7|53|
|Any supplied seed absent|21 (100%)|75 (100%)|33 / 24|56|
|Any change in result set|21 (100%)|53 (70.7%)|33 / 24|56|
|Edit-class rule, omission/narrowing/restriction|12 (57.1%)|24 (32.0%)|17 / 8|56|

The repeated denominator is 150 withheld pairs × eight edits. The original has 56/1200 (4.67%). Variants before correction had 47/1200 (3.92%). Reverting only on visible loss produced 53/1200 (4.42%). Reversion was simulated with observed pages. Recovery counts repeat identities across comparisons. The class rule has privileged knowledge of the designed edit. No rule dominates both sensitivity and false alarms. The app is exactly the simple paired ID check. No visual or AI advantage was measured. No independent causal diagnosis labels exist. Reported explanations describe literal differences or hypotheses. They were not scored as causal facts.

## Costs, failure handling and interpretation

108/108 one-page searches succeeded. Nominal search consumption $0.108 plus 14 shared identifier batches ($0.0014 at list rates). No model calls for evaluation. Median search 360.5 ms, summed request time 44.282 s excluding pacing. Original lists contained 600 records, edits 4,583 within-list unique records. Deduplicating across all strategies within each topic leaves 2,945 topic–work records. This is potential screening volume, not measured reading time.

All contrasts within a review share one baseline, and topics overlap clinically. Tiny counts and only four visible-positive topics prohibit confident efficacy claims. The protocol explicitly tests reference generalization within familiar topics, not generalization to new reviews. Search phrases were selected by the assistant from titles. Lexical replacements may change scope. This benchmark uses 50 results and historical filters. The interactive default uses 20 and current records. Do not extrapolate these rates to users.

Next test the workflow against a side-by-side list on new topics with user-nominated examples, preregistered enrichment and a separate unselected stratum. Keep withheld eligibility blind. Measure correct identification, time, inappropriate corrections and retained withheld hits. Do not enlarge the present study to 100, 500 or 1,000 questions.
