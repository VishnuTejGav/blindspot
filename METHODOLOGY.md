# Methodology & Mathematical Definitions

Blindspot measures differences between recorded OpenAlex result lists. A reviewer decides whether those differences matter. The interactive workflow, Round 2 benchmark and stress pilot have different caps and query plans.

## 1. Retrieval and edits

In question mode the baseline uses up to six ranked concepts. The default runs up to six alternatives from dictionary rules, corpus concepts and optional Gemini suggestions. Gemini needs server configuration and explicit user opt-in. Adding a restriction can change both retrieval and the question. The explanation and scope flag are hypotheses to check.

OpenAlex strategy mode uses the outer-trimmed baseline and one to six distinct complete expressions. No translation, AI generation or automatic Boolean repair occurs. OpenAlex interprets the expressions. Different versions may change several terms at once.

The live pipeline requests 20 results per query by default (API range 10–40). It runs up to two variants concurrently. The OpenAlex client defaults to 7.5 seconds per request with zero retries and reuses cached pages. A failed baseline stops the run. Failed edits are omitted from paired checks. Successful empty lists remain observations. Rankings can change over time. Saved demos omit abstracts while preserving previously computed scores.

## 2. Known-paper check

Use one DOI or OpenAlex work ID per paper. Matching ignores identifier case and recognizes standard DOI and OpenAlex URL prefixes. Repeated identical IDs collapse. Two different identifiers for one work may count twice. No network resolution is attempted for this field. Live snapshots preserve provider rank and ID before merging. Historical snapshots use unambiguous provenance only. An incomplete rank warning means some apparent absences may be unresolved.

|Original match|Edit match|Display|
|---|---|---|
|Yes|No|Left|
|Yes|Yes|Stayed|
|No|Yes|Entered|
|No|No|Neither|

The panel shows the first matching rank. JSON includes all matched ranks, comparisons, queries, snapshots, limitations and advice. The local ID list is excluded from saved configurations. Added and removed tokens are case-sensitive set differences with quoted phrases retained. Review order, repeated words and Boolean grouping manually. A lost example prompts review. Lack of a warning gives no assurance. Check versions, database coverage and ranking depth before interpreting an absence.

## Follow-up verification

Restoring the original wording is a proposed first correction. Live users can edit it before testing. The two queries use the same depth and date filters. Two successful pages are required. A saved correction reverses the direction of the recorded comparison and reports both gains and losses. The result displays source and timestamp. Cached pages may have been collected at different times.

The depth check keeps the expression and filters fixed. It compares the original limit with twice that limit, capped at 50. A newly observed ID below the smaller cutoff supports a depth explanation when the leading ranks agree and are complete. If the leading ranks differ, the experiment cannot isolate depth. A DOI gap in the known record is an observed metadata limitation. It cannot establish why the search missed a work. Query wording, population and scope interpretations are labeled by source. Follow-up row counts use provider IDs before the Evidence Map merge.

Corrections, undo actions and failed tests are recorded in the JSON audit. Identifier checks remain local. No held-out outcome or predictor is changed by this workflow.

## 3. Four-Stage Deduplication (`lib/deduplication/index.ts`)

Records collected across mutations are merged conservatively while preserving full retrieval provenance (`retrievedBy`, `provenance[]`, `providerIds[]`):

1. **Normalized DOI exact match** (`https://doi.org/`, `doi:`, trailing punctuation stripped, lowercased).
2. **Stable provider identifier** (`provider:providerId`, e.g., `openalex:W4363678534`).
3. **Exact normalized title** (≥ 24 chars) with matching first author and known compatible publication year (`|Δyear| ≤ 1`) and **no conflicting DOIs**.
4. **Conservative fuzzy title match** (≥ 5 non-stopword tokens, Jaccard similarity ≥ `0.90`, `|Δyear| ≤ 1`, matching first-author surname required, and **no conflicting DOIs**).

## 4. Exact Set-Comparison Metrics (`lib/metrics/comparison.ts`)

Let $B$ be the baseline result set and $V$ be a variation result set, and let $P = \bigcup_i R_i$ be the union of all distinct publications observed across tested queries:

- **Newly observed:** $V \setminus B$
- **Lost relative to baseline:** $B \setminus V$
- **Jaccard similarity:** $\frac{|B \cap V|}{|B \cup V|}$ (`null` if $|B \cup V| = 0$)
- **Baseline retention:** $\frac{|B \cap V|}{|B|}$ (`null` if $|B| = 0$)
- **Relative retrieval gain:** $\frac{|V \setminus B|}{|B|}$ (`null` if $|B| = 0$)
- **Observed pool coverage:** $\frac{|\text{Active}|}{|P|}$ (`null` if $|P| = 0$)
- **Exclusive contribution:** Publications retrieved **only** by mutation $m$ and absent from both baseline and every other variation.

## 5. Estimated Lexical Relevance (`lib/ranking/bm25.ts`)

Blindspot ranks publications using transparent BM25 (`k1 = 1.5`, `b = 0.75`) with 2× title weighting plus concept coverage and bounded alternative-term bonus:

$$\text{score} = \text{clamp}_{[0,1]}\!\left(0.46 \cdot \widehat{\text{BM25}} + 0.30 \cdot \text{conceptCoverage} + 0.14 \cdot \text{titleMatchRatio} + \min(0.10,\; 0.025 \cdot |\text{altMatches}|)\right)$$

- Unvalidated lexical sorting heuristic: `score ≥ 0.55` (chosen after inspecting these same demos, with no held-out validation). See the [matched-budget capture](audit/budget-run.json) for a separate retrieval comparison.
- **Important limitation:** Lexical relevance measures term alignment with the user's question. It **does not** assess methodology rigor, sample size, bias, replication status, or scientific correctness.

## 6. Deterministic Evidence Map Layout (`lib/layout/evidenceLayout.ts`)

Node coordinates are deterministic (FNV-1a hash seeded jitter + cluster sector angles + fixed 18-pass collision relaxation):

- Inner ring: baseline-only publications (`#2563EB` circles).
- Mid ring: shared publications (`#8B5CF6` rounded squares).
- Outer sectors: newly discovered publications (`#10B981` diamonds), clustered around the primary mutation that surfaced them.
- Inactive/excluded nodes remain in place as dashed amber rings (`#F59E0B`) so users can track individual papers when toggling terminology.
- No citation edges are drawn because citation-graph edges are not retrieved in MVP mode.

## 7. Evidence and limits

- Single provider in v1.0 (OpenAlex); database coverage varies by discipline.
- OpenAlex `search` performs relevance-ranked full-text/title/abstract matching rather than exact PubMed MeSH/field-tag Boolean execution.
- Formatted Boolean suggestions for other databases are untested there. Treat them as drafts.
- Review inclusion matches supply a reference-based yield. Unjudged results may also be relevant. Independent precision and time spent screening remain unknown.
- The [Round 2 replay](ROUND_2_INDEPENDENT_AUDIT.md) reports macro and micro recall, raw slots, unique records, costs and exact paired inference. Its benchmark merges by OpenAlex ID and interleaves ranks across searches.
- The [frozen pilot](SEARCH_STRESS_TEST_PROTOCOL.md) compares top-50 lists within publication windows, separating visible references from [withheld outcomes](SEARCH_STRESS_TEST_RESULTS.md). Only the paired ID rule is shared with the app. The full interface has no measured advantage over a table.
