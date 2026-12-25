import { generateTerminologySuggestions } from "@/lib/ai/terminology";
import { buildRecommendedStrategy, identifyBlindSpots } from "@/lib/analysis/blindspots";
import { deduplicatePublications } from "@/lib/deduplication";
import { computeDeterministicLayout } from "@/lib/layout/evidenceLayout";
import { computeEvidenceComparison } from "@/lib/metrics/comparison";
import { generateSearchMutations } from "@/lib/mutations/engine";
import { runWithConcurrency, searchOpenAlex } from "@/lib/providers/openalex";
import {
  buildBaselineQuery,
  extractConcepts,
  formatBooleanDisplayQuery,
  sanitizeUserQuestion,
  stableId,
} from "@/lib/query/parser";
import { scorePublicationsRelevance } from "@/lib/ranking/bm25";
import {
  SOFTWARE_VERSION,
  type AnalysisResult,
  type PipelineStageEvent,
  type RawPublication,
  type ResearchQuery,
  type RetrievalSnapshot,
} from "@/lib/types";

export interface RunAnalysisOptions {
  question: string;
  strategies?: string[];
  allowAI?: boolean;
  resultsPerQuery?: number;
  maxVariations?: number;
  yearFrom?: number;
  yearTo?: number;
  signal?: AbortSignal;
  skipCache?: boolean;
  onStage?: (event: PipelineStageEvent) => void;
}

export async function runResearchAnalysis(options: RunAnalysisOptions): Promise<AnalysisResult> {
  const startedAt = Date.now();
  const createdAt = new Date().toISOString();
  const emit = options.onStage ?? (() => {});
  const question = sanitizeUserQuestion(options.question);
  const resultsPerQuery = Math.min(40, Math.max(10, options.resultsPerQuery ?? 20));
  const maxVariations = Math.min(8, Math.max(3, options.maxVariations ?? 6));

  if (question.length < 4) {
    throw new Error("Please enter a research question of at least 4 characters.");
  }

  // Stage 1: Parse research question & extract concepts
  emit({
    stage: "parsing",
    status: "active",
    message: "Understanding research question and extracting core concepts",
    timestamp: new Date().toISOString(),
  });

  const concepts = extractConcepts(question).sort((a,b)=>b.importance-a.importance).slice(0,6);
  const baselineQuery = options.strategies ? question : buildBaselineQuery(concepts, question);
  const queryId = stableId("q", `${question}:${resultsPerQuery}:${options.yearFrom ?? ""}:${options.yearTo ?? ""}`);

  const researchQuery: ResearchQuery = {
    id: queryId,
    question,
    baselineQuery,
    exactStrategy: Boolean(options.strategies),
    booleanDisplayQuery: options.strategies ? question : formatBooleanDisplayQuery(
      (concepts.length > 0 ? concepts.slice(0, 6).map((c) => [c.term]) : [[baselineQuery]])
    ),
    concepts,
    provider: "openalex",
    resultsPerQuery,
    yearFrom: options.yearFrom,
    yearTo: options.yearTo,
    createdAt,
  };

  emit({
    stage: "parsing",
    status: "done",
    message: `Identified ${concepts.length} concept${concepts.length === 1 ? "" : "s"} for baseline search`,
    timestamp: new Date().toISOString(),
  });

  // Stage 2: Retrieve baseline academic publications from OpenAlex
  emit({
    stage: "baseline",
    status: "active",
    message: `Retrieving baseline evidence from OpenAlex ("${baselineQuery}")`,
    timestamp: new Date().toISOString(),
  });

  const baselineRes = await searchOpenAlex({
    mutationId: "mut_baseline",
    query: baselineQuery,
    perPage: resultsPerQuery,
    yearFrom: options.yearFrom,
    yearTo: options.yearTo,
    signal: options.signal,
    skipCache: options.skipCache,
  });

  const partialFailures: string[] = [];
  if (baselineRes.snapshot.status === "error") {
    throw new Error(baselineRes.snapshot.errorMessage ?? "Baseline unavailable. Try a saved example.");
  }

  emit({
    stage: "baseline",
    status: "done",
    message: `Retrieved ${baselineRes.publications.length} baseline publications`,
    timestamp: new Date().toISOString(),
  });

  // Stage 3: Identify alternative academic terminology
  emit({
    stage: "terminology",
    status: "active",
    message: "Identifying alternative academic terminology and corpus concepts",
    timestamp: new Date().toISOString(),
  });

  const terminologyOutput = options.strategies
    ? { suggestions: [], providerUsed: "deterministic" as const, fallbackReason: undefined }
    : await generateTerminologySuggestions(
    question,
    concepts,
    baselineRes.publications,
    options.allowAI
  );

  const planned = generateSearchMutations(
    queryId,
    baselineQuery,
    concepts,
    terminologyOutput.suggestions,
    maxVariations
  );

  if (options.strategies) {
    planned.splice(1);
    planned[0].booleanDisplayQuery = baselineQuery;
    planned[0].source = "user";
    planned[0].explanation = "Original OpenAlex strategy supplied by you.";
    options.strategies.forEach((query,i) => planned.push({
      id: stableId("mut", query), type: "custom_term", source: "user",
      label: query, shortLabel: "Edit " + (i+1), executedQuery: query, booleanDisplayQuery: query,
      changesScope: true, addedTerms: [], removedTerms: [], parentQueryId: queryId,
      explanation: "User-supplied strategy. Check operator grouping, constraints and scope."
    }));
  }
  const nonBaselineMutations = planned.filter((m) => m.id !== "mut_baseline");

  emit({
    stage: "terminology",
    status: "done",
    message: `Prepared ${nonBaselineMutations.length} controlled search variation${nonBaselineMutations.length === 1 ? "" : "s"}`,
    timestamp: new Date().toISOString(),
  });

  // Stage 4: Execute controlled search variations with bounded concurrency
  emit({
    stage: "mutations",
    status: "active",
    message: `Testing ${nonBaselineMutations.length} search variations against OpenAlex`,
    timestamp: new Date().toISOString(),
    detail: { completed: 0, total: nonBaselineMutations.length },
  });

  let completedVariations = 0;
  const variationResults = await runWithConcurrency(
    nonBaselineMutations,
    2, // polite bounded concurrency
    async (mutation) => {
      const res = await searchOpenAlex({
        mutationId: mutation.id,
        query: mutation.executedQuery,
        perPage: resultsPerQuery,
        yearFrom: options.yearFrom,
        yearTo: options.yearTo,
        signal: options.signal,
        skipCache: options.skipCache,
      });
      completedVariations++;
      emit({
        stage: "mutations",
        status: "active",
        message: `Tested ${completedVariations} of ${nonBaselineMutations.length} variations`,
        timestamp: new Date().toISOString(),
        detail: { completed: completedVariations, total: nonBaselineMutations.length },
      });
      return res;
    }
  );

  const snapshots: RetrievalSnapshot[] = [baselineRes.snapshot];
  const allRawPublications: RawPublication[] = [...baselineRes.publications];

  for (const res of variationResults) {
    snapshots.push(res.snapshot);
    allRawPublications.push(...res.publications);
    if (res.snapshot.status === "error") {
      partialFailures.push(
        `Variation "${res.snapshot.executedQuery}" failed: ${res.snapshot.errorMessage}`
      );
    }
  }

  emit({
    stage: "mutations",
    status: "done",
    message: `Completed ${nonBaselineMutations.length} variations (${allRawPublications.length} raw records collected)`,
    timestamp: new Date().toISOString(),
    detail: { completed: nonBaselineMutations.length, total: nonBaselineMutations.length },
  });

  // Failed requests have unknown membership. Keep snapshots without comparing them as empty sets.
  const mutations = planned.filter(m => snapshots.some(s => s.mutationId === m.id && s.status !== "error"));
  // Stage 5: Deduplicate publications while preserving full provenance
  emit({
    stage: "deduplicating",
    status: "active",
    message: "Deduplicating publications across variations by DOI, provider ID, and title",
    timestamp: new Date().toISOString(),
  });

  const deduplicated = deduplicatePublications(allRawPublications, "mut_baseline");

  emit({
    stage: "deduplicating",
    status: "done",
    message: `Merged ${allRawPublications.length} raw records into ${deduplicated.length} distinct publications`,
    timestamp: new Date().toISOString(),
  });

  // Stage 6: Rank estimated relevance (BM25 + concept overlap)
  emit({
    stage: "ranking",
    status: "active",
    message: "Scoring estimated lexical relevance (BM25 + concept coverage)",
    timestamp: new Date().toISOString(),
  });

  const ranked = scorePublicationsRelevance(deduplicated, question, concepts, mutations);

  // Compute deterministic layout positions for stable interactive map rendering
  const layoutMap = computeDeterministicLayout(
    ranked,
    mutations.map((m) => m.id),
    "mut_baseline"
  );
  const publicationsWithLayout = ranked.map((pub) => ({
    ...pub,
    layout: layoutMap.get(pub.id)
      ? { x: Math.round(layoutMap.get(pub.id)!.x * 10) / 10, y: Math.round(layoutMap.get(pub.id)!.y * 10) / 10 }
      : undefined,
  }));

  emit({
    stage: "ranking",
    status: "done",
    message: "Ranked observed publications by estimated relevance",
    timestamp: new Date().toISOString(),
  });

  // Stage 7: Compare sets & identify blind spots
  emit({
    stage: "comparing",
    status: "active",
    message: "Computing set differences, overlap metrics, and terminology blind spots",
    timestamp: new Date().toISOString(),
  });

  const comparison = computeEvidenceComparison(publicationsWithLayout, mutations, "mut_baseline");
  const blindSpots = identifyBlindSpots(publicationsWithLayout, mutations, comparison, "mut_baseline");
  const recommendedStrategy = buildRecommendedStrategy(
    baselineQuery,
    options.strategies ? [] : concepts,
    mutations,
    blindSpots
  );

  const lastKnownRemaining = [...snapshots]
    .reverse()
    .find((s) => typeof s.rateLimitRemaining === "number")?.rateLimitRemaining;

  const rateLimitNote =
    typeof lastKnownRemaining === "number" && lastKnownRemaining < 100
      ? `OpenAlex reports limited remaining capacity.`
      : undefined;

  emit({
    stage: "complete",
    status: "done",
    message: `Analysis complete — ${comparison.additionalDistinctCount} additional distinct publications observed`,
    timestamp: new Date().toISOString(),
  });

  return {
    id: stableId("anl", `${queryId}:${Date.now()}`),
    softwareVersion: SOFTWARE_VERSION,
    isSavedDemo: false,
    researchQuery,
    terminologySuggestions: terminologyOutput.suggestions,
    mutations,
    snapshots,
    publications: publicationsWithLayout,
    comparison,
    blindSpots,
    recommendedStrategy,
    warnings: {
      partialFailures,
      rateLimitNote,
      aiProviderUsed: terminologyOutput.providerUsed,
      aiFallbackReason: terminologyOutput.fallbackReason,
    },
    limitations: [
      `Each OpenAlex query retrieved at most the top ${resultsPerQuery} ranked results, not the exhaustive literature universe.`,
      "Metrics measure differences within the observed pool of tested queries and do not claim total literature completeness.",
      "Estimated relevance uses deterministic BM25 + concept overlap; it does not evaluate scientific quality, bias, or replication status.",
      "Scope-changing terminology variations may retrieve tangentially related work and should be reviewed individually.",
    ],
    createdAt,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
  };
}
