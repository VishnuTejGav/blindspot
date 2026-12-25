import type {
  EvidenceComparison,
  PairwiseComparisonMetrics,
  PerMutationContribution,
  Publication,
  SearchMutation,
} from "@/lib/types";

/**
 * Exact, empty-set-safe comparison between baseline set B and variation set V.
 * Formulas:
 *   - New: V \ B
 *   - Lost: B \ V
 *   - Jaccard: |B ∩ V| / |B ∪ V|
 *   - Baseline retention: |B ∩ V| / |B|
 *   - Relative retrieval gain: |V \ B| / |B|
 *   - Observed pool coverage: |activeSet| / |totalPool|
 */
export function computePairwiseMetrics(
  baselineIds: Set<string>,
  variationIds: Set<string>,
  totalPoolSize?: number
): PairwiseComparisonMetrics {
  let intersectionCount = 0;
  let newCount = 0;
  let lostCount = 0;

  for (const id of baselineIds) {
    if (variationIds.has(id)) {
      intersectionCount++;
    } else {
      lostCount++;
    }
  }

  for (const id of variationIds) {
    if (!baselineIds.has(id)) {
      newCount++;
    }
  }

  const unionCount = baselineIds.size + variationIds.size - intersectionCount;
  const poolSize = totalPoolSize ?? unionCount;

  return {
    baselineCount: baselineIds.size,
    variationCount: variationIds.size,
    intersectionCount,
    unionCount,
    newCount,
    lostCount,
    jaccardSimilarity: unionCount === 0 ? null : intersectionCount / unionCount,
    baselineRetention: baselineIds.size === 0 ? null : intersectionCount / baselineIds.size,
    relativeRetrievalGain: baselineIds.size === 0 ? null : newCount / baselineIds.size,
    observedPoolCoverage: poolSize === 0 ? null : variationIds.size / poolSize,
  };
}

/**
 * Computes full pool-wide and per-mutation evidence comparison metrics.
 */
export function computeEvidenceComparison(
  publications: Publication[],
  mutations: SearchMutation[],
  baselineMutationId: string,
  activeMutationIds?: Set<string>
): EvidenceComparison {
  const effectiveActiveIds =
    activeMutationIds ?? new Set(mutations.map((m) => m.id));

  const baselineIds = new Set<string>();
  const mutationToPubIds = new Map<string, Set<string>>();
  for (const m of mutations) {
    mutationToPubIds.set(m.id, new Set());
  }

  let sharedCount = 0;
  let baselineOnlyCount = 0;
  let multiVariationCount = 0;
  let additionalDistinctCount = 0;
  let additionalPotentiallyRelevantCount = 0;
  const activeSet = new Set<string>();

  for (const pub of publications) {
    const retrievedSet = new Set(pub.retrievedBy);
    for (const mutId of retrievedSet) {
      mutationToPubIds.get(mutId)?.add(pub.id);
    }

    const inBase = retrievedSet.has(baselineMutationId);
    if (inBase) {
      baselineIds.add(pub.id);
    }

    const activeMatches = pub.retrievedBy.filter((id) => effectiveActiveIds.has(id));
    if (activeMatches.length > 0) {
      activeSet.add(pub.id);
    }

    if (retrievedSet.size >= 2) {
      multiVariationCount++;
    }

    const inAnyVariation = pub.retrievedBy.some((id) => id !== baselineMutationId);
    if (inBase && inAnyVariation) {
      sharedCount++;
    } else if (inBase && !inAnyVariation) {
      baselineOnlyCount++;
    } else {
      additionalDistinctCount++;
      if (pub.relevance.isPotentiallyRelevant) {
        additionalPotentiallyRelevantCount++;
      }
    }
  }

  const totalObservedDistinct = publications.length;

  const perMutation: PerMutationContribution[] = mutations.map((m) => {
    const ids = mutationToPubIds.get(m.id) ?? new Set<string>();
    const pairwise = computePairwiseMetrics(baselineIds, ids, totalObservedDistinct);

    // Count publications exclusively retrieved by THIS mutation (not baseline and not any other mutation)
    let exclusiveCount = 0;
    let potentiallyRelevantNewCount = 0;
    for (const pub of publications) {
      if (!ids.has(pub.id)) continue;
      if (m.id !== baselineMutationId && !baselineIds.has(pub.id)) {
        if (pub.relevance.isPotentiallyRelevant) {
          potentiallyRelevantNewCount++;
        }
        if (pub.retrievedBy.length === 1) {
          exclusiveCount++;
        }
      } else if (m.id === baselineMutationId && pub.retrievedBy.length === 1) {
        exclusiveCount++;
      }
    }

    return {
      mutationId: m.id,
      label: m.label,
      shortLabel: m.shortLabel,
      type: m.type,
      retrievedCount: ids.size,
      newVsBaselineCount: m.id === baselineMutationId ? 0 : pairwise.newCount,
      lostVsBaselineCount: m.id === baselineMutationId ? 0 : pairwise.lostCount,
      exclusiveCount,
      potentiallyRelevantNewCount,
      jaccardVsBaseline: pairwise.jaccardSimilarity,
      baselineRetention: pairwise.baselineRetention,
      relativeRetrievalGain: pairwise.relativeRetrievalGain,
      changesScope: m.changesScope,
    };
  });

  return {
    totalObservedDistinct,
    baselineCount: baselineIds.size,
    activeCount: activeSet.size,
    additionalDistinctCount,
    additionalPotentiallyRelevantCount,
    sharedCount,
    baselineOnlyCount,
    multiVariationCount,
    activePoolCoverage: totalObservedDistinct === 0 ? null : activeSet.size / totalObservedDistinct,
    baselinePoolCoverage: totalObservedDistinct === 0 ? null : baselineIds.size / totalObservedDistinct,
    perMutation,
  };
}

/**
 * Classifies each publication's visual status for the Evidence Map based on active toggles
 * (or two-variation comparison mode).
 */
export type NodeVisualStatus = "baseline_only" | "new" | "lost" | "shared";

export function classifyPublicationStatus(
  pub: Publication,
  baselineMutationId: string,
  activeMutationIds: Set<string>,
  compareTargetId?: string | null
): NodeVisualStatus | null {
  // Compare two specific variations mode (B vs V)
  if (compareTargetId && compareTargetId !== baselineMutationId) {
    const inBase = pub.retrievedBy.includes(baselineMutationId);
    const inTarget = pub.retrievedBy.includes(compareTargetId);
    if (inBase && inTarget) return "shared";
    if (inBase && !inTarget) return "lost";
    if (!inBase && inTarget) return "new";
    return null;
  }

  // Standard interactive stress-test toggle mode
  const inBase = pub.retrievedBy.includes(baselineMutationId);
  const inActive = pub.retrievedBy.some((id) => activeMutationIds.has(id));
  const inActiveVariation = pub.retrievedBy.some(
    (id) => id !== baselineMutationId && activeMutationIds.has(id)
  );

  if (!inActive) return "lost";
  if (inBase && inActiveVariation) return "shared";
  if (inBase && !inActiveVariation) return "baseline_only";
  return "new";
}
