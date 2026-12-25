# Round 2 independent audit

Review of 763f969 on December 24 MST / 25 UTC, 2026. **The counts reproduce. The efficiency, equivalence and causal claims need qualification.** This supersedes interpretations in ROUND_2_REPORT, DATASET_PROVENANCE and the historic protocol. The original JSON is intact.

## Replay

Run `python -B scripts/independent.py` from the repository root. The [independent implementation](scripts/independent.py) reads the source JSONL, ground truth, raw pages, plans and refreshed identifier metadata. It reselects topics, verifies date conversion, compares successful query lists with plans, interleaves ranked IDs by page position then query order, and retains first occurrences. It computes every saved numeric field independently, then asserts agreement to the original rounding. All 272 topic-arm rows passed. [Audit output](benchmark/stress/audit.json) includes raw ratios, costs, latency, overlap, Jaccard, F1, recall at 10/20/60, precision proxy, and paired results. Earlier pilot files had 35 and 140 successful requests. Their 125 topic-arm unique counts, returned slots and differences against A/B replayed. They lack independent relevance labels.

|Arm|Matched pairs|Macro % [95% interval]|Micro %|Top 20 hits|Unique / returned|Successful pages|Nominal $/hit|
|---|---:|---:|---:|---:|---:|---:|---:|
|1 Review title|4|1.38 [0.27,2.78]|0.41|4|1707 / 1707|34|.00850|
|2 Keywords|35|5.63 [3.15,8.41]|3.56|22|1980 / 1980|34|.00097|
|3 Keywords at 100|38|5.98 [3.48,8.74]|3.87|22|3207 / 3207|34|.00089|
|4 Rule expansion|37|6.27 [3.52,9.30]|3.76|23|1980 / 1980|34|.00092|
|5 Boolean|35|5.75 [3.17,8.57]|3.56|19|1980 / 1980|34|.00097|
|6 AI append|37|6.46 [3.49,9.83]|3.76|27|1810 / 1810|34|.00092|
|7 Legacy simulation|16|3.25 [1.58,5.13]|1.63|9|1834 / 1963|97|.00606|
|8 Multi-query R2|31|5.85 [3.32,8.64]|3.15|16|1645 / 1955|98|.00316|

Macro averages 34 topic recalls. Micro divides all matched topic–work pairs by 983. A small review has greater influence per hit on macro recall. Top 20 uses at most 20 available unique records per review, without padding or replenishment. Round 2 loses on this observed screen cap to both 4 and 6. The 1.11 vs 1.09 per 60 comparison scales each topic's match fraction by 60. It extrapolates despite underfilled lists. No human time was measured. Arm 8 mean overlap is 15.71%, pooled repeats 310/1955 = 15.86%. Empty lists were coded as zero precision/duplicates in historical means. P@10 divides by available records up to ten. These are inclusion-match fractions, lower bounds on relevance only if each historical positive counts as relevant. F1 inherits the same limitation.

## Eligibility and possible leakage

The [collection](https://github.com/ielab/sysrev-seed-collection) matched the upstream JSONL after parsing all 40 rows. Trimmed lowercase title deduplication, keeping the largest inclusion set, produced 35, of which 34 had at least four inclusions. Different searches for one title can have different cutoffs. Largest-set selection is outcome-informed. There were 984 original pairs, 978 distinct PMIDs, 983 mapped pairs, **977 distinct resolved PMIDs and works**. The [MIT notice](benchmark/external/LICENSE) is now included. The source describes included studies and search restrictions. No independent reproduction of full-text screening or rights to third-party texts is implied.

All 977 current IDs matched the expected PMID in [metadata](benchmark/stress/requests.json). The recorded conversion of dates agrees with source strings. Only Date_to was applied. Eighteen logged pages contain a pre-1946 work. The mapped denominator includes 24 post-cutoff pairs. Restricting reference pairs to both dates leaves **959**, no matched pairs removed. Arm 8 becomes 31/959 = 3.23% micro and 5.96% macro. This sensitivity check cannot recreate rankings with the lower filter applied. Dates are current catalog values. No historical index snapshot or proof of availability at the cutoff exists.

The query is a published review title. Five title searches returned the matching review title itself. Retrospective terminology, related reviews, six repeated memberships and possible model familiarity limit independence. No explicit labels were passed to the planner. Protocol, code and results landed in the same commit, so the asserted pre-run freeze cannot be verified through Git. The legacy arm uses a different synthetic parser and shared modern suggestions. It is not an execution of the historic product. The earlier pilot used other topics. The gain cannot be attributed to a particular fix.

## Comparability

31/34 rule searches exactly repeated extracted keywords. Only three changed. This is weak evidence for adopting expansion by default. Two Boolean plans lacked OR. Two Gemini fallbacks (39, 3) used a single 60-slot R2 page. Arm 7 used 31 triples, one pair of 30 and two single pages. Arm 8 used 32 triples and two singles. Restricting to the 32 Gemini topics gives 30 vs 15 legacy and 36 each in arms 4 and 6. One Arm 4 HTTP 429 on topic 102 was followed by success. The historical 120 requested slots there count retry attempts, not the planned 60. There are 400 logged records, 399 successful. The collector overwrote an initial 429 on retry, so exact network volume and elapsed retry cost are unknown. The nominal rate uses [OpenAlex page pricing](https://help.openalex.org/api/llm-quick-reference/), excluding model, metadata and user time. Mean request latency is not workflow duration.

Low recovery is consistent with sparse top ranks, broad review questions, excessive constraints, missing synonyms, default OpenAlex ranking and incomplete metadata. Arm 8 had hits on only 14 reviews. Increasing 60 to 100 added just three matches. Dropping 24 ineligible pairs barely changes recall. None isolates the cause. A title paste is a weak novice control. The original expert strategies included in the collection, field restrictions, controlled vocabulary, citation chasing and multi-database screening were never reproduced. No claim against competent librarian searches follows.

## Inference

The historic 1,000-resample seeded percentile implementation and uncorrected normal signed-rank values reproduce using the read-only legacy replay. It rounds recall before differencing, omits tie variance correction, and does not output the promised sign test. With only 6–11 nonzero contrasts, use exact fractions and enumerate all sign assignments conditional on nonzero absolute midranks. Two-sided p counts absolute signed sums at least as extreme as observed. Holm controls seven signed-rank comparisons. The sign test is descriptive. Updated percentile intervals use 10,000 paired topic resamples, seed 42. Dependence across reviews and a convenience sample limit generalization.

|8 minus|Mean change in points [95%]|Win/loss/tie|Sign p|Exact signed-rank p|Holm|
|---|---|---|---:|---:|---:|
|1|+4.47 [2.23,7.00]|11/0/23|.0010|.0010|.0068|
|2|+0.22 [−1.36,2.33]|2/5/27|.4531|.8125|1|
|3|−0.13 [−1.49,1.46]|2/5/27|.4531|.8125|1|
|4|−0.42 [−2.10,1.69]|1/6/27|.1250|.2969|1|
|5|+0.10 [−1.56,2.15]|3/5/26|.7266|.7109|1|
|6|−0.61 [−1.71,0.49]|1/5/28|.2188|.3438|1|
|7|+2.60 [0.15,5.41]|8/2/24|.1094|.0645|.3867|

The unadjusted percentile interval for the mean and the exact signed-rank test target different statistics. The interval's lower endpoint near zero varies with resampling. Sparse contrasts make power weak. With six discordances even six aligned signs give two-sided p=.03125, above the first Holm cutoff. No equivalence margin was set. The 15 extra matches are worth investigating. Only the comparison with pasted titles survives adjustment. No evidence here establishes discovery superiority, commercial demand or the value of issuing warnings.
