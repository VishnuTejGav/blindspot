import { formatBooleanDisplayQuery, stableId } from "@/lib/query/parser";
import type {
  BlindSpotFinding,
  EvidenceComparison,
  Publication,
  RecommendedStrategy,
  ResearchConcept,
  SearchMutation,
} from "@/lib/types";

/**
 * Identifies the most impactful terminology blind spots from measured set differences.
 * Separates observed retrieval counts from interpretive explanations.
 */
export function identifyBlindSpots(
  publications: Publication[],
  mutations: SearchMutation[],
  comparison: EvidenceComparison,
  baselineMutationId: string
): BlindSpotFinding[] {
  const findings: BlindSpotFinding[] = [];

  for (const contrib of comparison.perMutation) {
    if (contrib.mutationId === baselineMutationId) continue;
    const mutation = mutations.find((m) => m.id === contrib.mutationId);
    if (!mutation) continue;
    if (contrib.newVsBaselineCount === 0) continue;

    const associatedPaperIds = publications
      .filter(
        (p) =>
          p.retrievedBy.includes(mutation.id) &&
          !p.retrievedBy.includes(baselineMutationId)
      )
      .sort((a, b) => b.relevance.score - a.relevance.score)
      .map((p) => p.id);

    const term =
      mutation.addedTerms[0] ??
      (mutation.removedTerms[0] ? `without "${mutation.removedTerms[0]}"` : mutation.shortLabel);

    const observedFinding =
      contrib.exclusiveCount > 0
        ? `Retrieved ${contrib.newVsBaselineCount} papers absent from your baseline search (${contrib.exclusiveCount} exclusively found by this variation; ${contrib.potentiallyRelevantNewCount} scored at least 55/100 lexically).`
        : `Retrieved ${contrib.newVsBaselineCount} papers absent from your baseline search (all also overlapped with at least one other variation; ${contrib.potentiallyRelevantNewCount} scored at least 55/100 lexically).`;

    const scopeNote = mutation.changesScope
      ? " Note: this variation may alter research scope, so review individual abstracts before adopting it."
      : " Check whether the terms are equivalent for your question.";

    findings.push({
      id: stableId("bs", mutation.id),
      mutationId: mutation.id,
      term,
      originalTerm: mutation.originalTerm,
      category: mutation.type,
      additionalUniqueCount: contrib.exclusiveCount,
      additionalVsBaselineCount: contrib.newVsBaselineCount,
      potentiallyRelevantCount: contrib.potentiallyRelevantNewCount,
      changesScope: mutation.changesScope,
      observedFinding,
      interpretation: `${mutation.explanation}${scopeNote}`,
      paperIds: associatedPaperIds,
    });
  }

  return findings.sort((a, b) => {
    if (b.potentiallyRelevantCount !== a.potentiallyRelevantCount) {
      return b.potentiallyRelevantCount - a.potentiallyRelevantCount;
    }
    return b.additionalVsBaselineCount - a.additionalVsBaselineCount;
  });
}

/**
 * Generates an improved search strategy (both OpenAlex and Boolean/database formats)
 * using the top measured variations that surfaced additional potentially relevant papers.
 * Explicitly marks `verifiedByExecution: false` until the user executes the combined query.
 */
export function buildRecommendedStrategy(
  originalQuery: string,
  concepts: ResearchConcept[],
  mutations: SearchMutation[],
  blindSpots: BlindSpotFinding[]
): RecommendedStrategy {
  const promising = blindSpots
    .filter((b) => b.additionalVsBaselineCount > 0 && !b.changesScope)
    .slice(0, 3);


  const addedTerms: RecommendedStrategy["addedTerms"] = [];
  const groupedTerms = concepts.slice(0, 6).map((c) => [c.term]);


  for (const bs of promising) {
    const mutation = mutations.find((m) => m.id === bs.mutationId);
    if (!mutation) continue;
    for (const term of mutation.addedTerms) {
      if (addedTerms.some((a) => a.term.toLowerCase() === term.toLowerCase())) continue;
      addedTerms.push({
        term,
        reason: `Surfaced ${bs.additionalVsBaselineCount} papers missed by baseline (${bs.potentiallyRelevantCount} scored at least 55/100 lexically).`,
        mutationId: mutation.id,
        changesScope: mutation.changesScope,
      });


      // Place into original concept group if it replaced a known term
      if (mutation.originalTerm) {
        const idx = concepts.findIndex(
          (c) => c.normalized === mutation.originalTerm?.toLowerCase()
        );
        if (idx >= 0 && idx < groupedTerms.length) {
          groupedTerms[idx].push(term);
          continue;
        }
      }
      groupedTerms.push([term]);
    }
  }

  const recommendedBooleanQuery =
    groupedTerms.length > 0
      ? formatBooleanDisplayQuery(groupedTerms)
      : originalQuery;

  const recommendedOpenAlexQuery = addedTerms.length ? recommendedBooleanQuery : originalQuery;

  const explanation =
    addedTerms.length > 0
      ? `Combines your original core concepts with ${addedTerms.length} terminology variant${addedTerms.length === 1 ? "" : "s"} that yielded newly observed literature. Use the Boolean form in PubMed/Scopus/IEEE Xplore, or click "Test combined query" to test the OpenAlex version directly.`
      : "Your baseline variations did not identify additional terminology upgrades beyond the original query.";

  return {
    originalQuery,
    recommendedOpenAlexQuery,
    recommendedBooleanQuery,
    addedTerms,
    removedTerms: [],
    explanation,
    verifiedByExecution: false,
    verificationNote: !addedTerms.length ? "No distinct combination to test. Try a custom term." :
      "Suggested combination has not yet been executed as a single query. Click 'Test combined query' to measure its actual retrieval set against your baseline.",
  };
}
