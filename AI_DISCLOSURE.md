# AI disclosure

Google Antigravity/Gemini and OpenAI Codex assisted design, implementation, tests, experimental planning, analysis and documentation. Codex supplied exploratory title judgments in earlier work. Published review inclusions supply the reference labels in Round 2 and the stress pilot. No independent human panel has reviewed the new search edits.

## Runtime

The default question path uses rules and concept mining. With server configuration and user opt-in, Gemini receives the question and extracted concepts. Schema-checked suggestions may propose synonyms or different populations, confounders and other perspectives. Scope classification is fallible. Failed or invalid model responses trigger deterministic fallback. Explicit OpenAlex strategies skip the model. The identifier field is separate from the question and checked locally.

OpenAlex supplies records. Code merges works, computes set differences, checks identifiers and sorts records with a lexical heuristic. The model does not judge paper quality or calculate search completeness. The three saved demonstrations use deterministic suggestions.

## Observed behavior

A recorded authenticated browser run completed in 12.1 seconds. OpenAlex returned twenty records each for the baseline and six Gemini variations. A prior population suggestion replaced an outcome. The corrected sample retained both concepts when adding medical students. A successful sample cannot validate all suggestion types.

The repair and depth tests use OpenAlex independently of Gemini. Model interpretations are labeled as hypotheses. The final development pass verified new provider interactions using controlled responses and used the existing authenticated capture for the Gemini example.

The [audit](ROUND_2_INDEPENDENT_AUDIT.md) includes two fallback topics in Round 2. The [stress pilot](SEARCH_STRESS_TEST_RESULTS.md) used no live AI calls for retrieval or warning decisions. Other provider adapters remain inactive.

## Bibliography audit

Saved examples resolve against bundled metadata. Live resolution can send identifiers or titles to OpenAlex. The optional Gemini gap route receives the question, baseline query, work IDs, catalog titles and concepts. Its proposed perspectives are hypotheses. Review exported records and questions before sharing. The saved demonstration works without credentials.
