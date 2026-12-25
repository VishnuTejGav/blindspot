# Stress test v1 | freeze before scoring

Exploratory within-topic pilot. Twelve reviews chosen for two expressible concepts from titles, before new queries, without selecting on reference hits. Related pregnancy reviews limit independence. Prior Round 2 used these topics. This is a reference split, never an unseen-topic test.

Use benchmark/stress/topics.json rows [review number, A, B, alternative A, narrower A, alternative B]. For each topic restrict OpenAlex works by the collection's Date_from through Date_to inclusive. Default search order, first 50 work IDs, same select fields, one page per arm. Archive response IDs and metadata, elapsed time, query, dates, HTTP status. No AI. No replacement topics. Allow one retry per failed call, log attempts. Failures excluded pairwise, successful empty results retained.

Eligible set is the original mapped IDs with independently refreshed OpenAlex PMID and publication date confirming the review window. Exclude any unconfirmed records explicitly. Within each topic sort IDs by ascending SHA256 of "stress-v1|" plus full OpenAlex URL. First ceil(n/3) are visible examples. Others are withheld for scoring only. Neither set supplies query words. At least one in each partition required. No threshold tuning.

Baseline is quoted A AND quoted B. Compare eight paired variants
1. Identical repeat (negative control).
2. Reverse the AND operands (intended harmless).
3. Alternative A AND B (candidate terminology change).
4. A alone (omit B).
5. A AND B AND "randomized controlled trial" (restriction).
6. Narrower A AND B.
7. (A OR alternative A) AND (B OR alternative B) (compound Boolean expansion).
8. A B alternative A without quotes or operators (keyword expansion).

Quote every concept except in 8. Do not infer harm from variant type. Harm for this test means a net decrease of at least one withheld hit versus baseline. Report any withheld loss separately. The auditor warns on any visible baseline seed disappearing, even if replaced. Compare with direct seed absence (any seed absent in variant), any ID set difference and deterministic syntax warning for omission, narrowing or added restriction (arms 4–6, supplied edit class, optimistic). The paired seed-loss check itself is the simplest equivalent algorithm. No seed observed means no warning and no positive assurance. Report that coverage. Proposed correction on warning is revert to baseline. Report recovered and sacrificed withheld identities, before/after hit counts and recall, detection = warned harmful / harmful, false-positive rate = warned nonharmful / nonharmful. Undefined rates stay undefined. Evaluate baseline and expansion controls at the same cap. Report comparisons by class, topic totals, unique screening volume, nominal $0.001 per successful search and timing. Repeated contrasts are dependent. No pooled inference or confidence claims. Verify observed rank changes, not causal explanations, for which no independent labels exist.
