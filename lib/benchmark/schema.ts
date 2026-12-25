import { z } from "zod";

export const BenchmarkSplitSchema = z.enum(["dev", "held_out"]);

export const BenchmarkArmIdSchema = z.enum([
  "A_original_keyword",
  "B_expanded_budget",
  "C_simple_keyword_expansion",
  "D_single_boolean_expansion",
  "E_blindspot_perspectives",
]);

export type BenchmarkArmId = z.infer<typeof BenchmarkArmIdSchema>;

export const ARM_DESCRIPTIONS: Record<
  BenchmarkArmId,
  { code: string; name: string; description: string }
> = {
  A_original_keyword: {
    code: "A",
    name: "Original keyword search",
    description: "Baseline query built from extracted question concepts at matched slot budget K.",
  },
  B_expanded_budget: {
    code: "B",
    name: "Original search (expanded budget)",
    description: "Same baseline wording at deeper retrieval budget (e.g., 2K or 3K) to control for scrolling depth alone.",
  },
  C_simple_keyword_expansion: {
    code: "C",
    name: "Simple keyword expansion",
    description: "Appends the single highest-priority synonym/keyword to the baseline query at matched budget K.",
  },
  D_single_boolean_expansion: {
    code: "D",
    name: "Single Boolean expansion",
    description: "Quoted multi-word OR-grouped Boolean query executed as a single OpenAlex search at budget K.",
  },
  E_blindspot_perspectives: {
    code: "E",
    name: "Blindspot terminology & perspectives",
    description: "Splits matched budget K evenly across baseline + controlled substitutions / perspectives.",
  },
};

export const BenchmarkTopicSchema = z.object({
  id: z.string().min(3),
  discipline: z.string().min(2),
  split: BenchmarkSplitSchema,
  pilot25: z.boolean(),
  question: z.string().min(10),
  referenceSetSource: z.string().nullable().default(null),
  knownRelevantIds: z.array(z.string()).default([]),
});

export type BenchmarkTopic = z.infer<typeof BenchmarkTopicSchema>;

export const BenchmarkTopicsFileSchema = z.object({
  version: z.string(),
  createdAt: z.string(),
  note: z.string(),
  topics: z.array(BenchmarkTopicSchema).min(1),
});

export const BenchmarkConfigSchema = z.object({
  stage: z.enum(["pilot_25", "initial_100", "scale_500", "extension_1000"]),
  title: z.string(),
  topicCount: z.number().int().positive(),
  matchedBudgetK: z.number().int().positive(),
  expandedBudgetMultiplier: z.number().positive(),
  arms: z.array(BenchmarkArmIdSchema).min(1),
  provider: z.literal("openalex"),
  allowAiPerspectives: z.boolean(),
  notes: z.string(),
  externalDatasetTarget: z.string().optional(),
});

export type BenchmarkConfig = z.infer<typeof BenchmarkConfigSchema>;

export interface RawBenchmarkRequest {
  topicId: string;
  arm: BenchmarkArmId;
  query: string;
  perPage: number;
  page: number;
  status: number;
  ok: boolean;
  latencyMs: number;
  retrievedAt: string;
  rateLimitRemaining: number | null;
  errorMessage?: string;
  results: Array<{
    id: string;
    doi: string | null;
    title: string;
    year: number | null;
  }>;
}

export interface LabelRecord {
  topicId: string;
  workId: string;
  label: "relevant" | "partial" | "scope_shift" | "irrelevant" | "ambiguous";
  source: "reference_set_human" | "ai_assisted_review";
  reviewerId: string;
  timestamp: string;
}

export interface BenchmarkTopicArmMetrics {
  topicId: string;
  discipline: string;
  split: "dev" | "held_out";
  arm: BenchmarkArmId;
  requestsMade: number;
  successfulRequests: number;
  failedRequests: number;
  failureRate: number;
  slotsBudget: number;
  slotsReturned: number;
  uniqueWorkIds: number;
  duplicateRate: number;
  outsideArmA: number;
  outsideArmB: number;
  armBAbsent: number;
  meanLatencyMs: number;
  nominalCostUsd: number;
  knownRelevantRetrieved: number | null;
  relativeRecall: number | null;
  reviewedPrecision: number | null;
  uniqueRelevantDiscoveries: number | null;
  scopeDriftRate: number | null;
}

export interface ConfidenceInterval {
  mean: number;
  ciLow: number;
  ciHigh: number;
  n: number;
  iterations: number;
}

export interface BenchmarkTopicPlan {
  topicId: string;
  question: string;
  aiProviderUsed: string;
  aiFallbackReason?: string;
  terminologyLatencyMs: number;
  baselineQuery: string;
  armQueries: Record<BenchmarkArmId, Array<{ query: string; perPage: number; page: number }>>;
  selectedSuggestions: Array<{
    originalTerm: string;
    suggestedTerm: string;
    category: string;
    perspectiveRole: string;
    changesScope: boolean;
    source: string;
  }>;
}

export interface BenchmarkRunArtifact {
  schemaVersion: "1.0.0";
  stage: string;
  status: "pending" | "partial" | "complete";
  isPreliminaryAuditOnly: boolean;
  createdAt: string;
  completedAt?: string;
  config: BenchmarkConfig;
  topicPlans?: Record<string, BenchmarkTopicPlan>;
  rawRequests: RawBenchmarkRequest[];
  labels: LabelRecord[];
  topicArmMetrics: BenchmarkTopicArmMetrics[];
  limitations: string[];
}

/**
 * Deterministic seeded PRNG (Mulberry32) for reproducible bootstrap CIs.
 */
function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Computes percentile bootstrap 95% confidence interval for the sample mean.
 * Returns null when n < 2 (avoids reporting bogus uncertainty intervals on 1 point).
 */
export function bootstrapMeanCI(
  values: number[],
  iterations = 1000,
  seed = 42
): ConfidenceInterval | null {
  const finite = values.filter((v) => Number.isFinite(v));
  const n = finite.length;
  if (n < 2) return null;

  const mean = finite.reduce((s, v) => s + v, 0) / n;
  const rng = mulberry32(seed);
  const samples: number[] = [];

  for (let i = 0; i < iterations; i++) {
    let sum = 0;
    for (let j = 0; j < n; j++) {
      sum += finite[Math.floor(rng() * n)];
    }
    samples.push(sum / n);
  }
  samples.sort((a, b) => a - b);

  return {
    mean: Number(mean.toFixed(4)),
    ciLow: Number(samples[Math.floor(0.025 * (iterations - 1))].toFixed(4)),
    ciHigh: Number(samples[Math.floor(0.975 * (iterations - 1))].toFixed(4)),
    n,
    iterations,
  };
}

/**
 * Pure deterministic per-(topic, arm) metric computation separating
 * human/reference-set truth from AI-assisted review judgments.
 */
export function computeTopicArmMetrics(
  topic: BenchmarkTopic,
  arm: BenchmarkArmId,
  armRequests: RawBenchmarkRequest[],
  armAIds: Set<string>,
  armBIds: Set<string>,
  labels: LabelRecord[]
): BenchmarkTopicArmMetrics {
  const requestsMade = armRequests.length;
  const successful = armRequests.filter((r) => r.ok);
  const failed = requestsMade - successful.length;

  const allReturnedIds = successful.flatMap((r) => r.results.map((x) => x.id));
  const uniqueIds = new Set(allReturnedIds);
  const slotsReturned = allReturnedIds.length;
  const slotsBudget = armRequests.reduce((s, r) => s + r.perPage, 0);

  const duplicateRate =
    slotsReturned === 0 ? 0 : (slotsReturned - uniqueIds.size) / slotsReturned;

  let outsideArmA = 0;
  let outsideArmB = 0;
  for (const id of uniqueIds) {
    if (!armAIds.has(id)) outsideArmA++;
    if (!armBIds.has(id)) outsideArmB++;
  }
  let armBAbsent = 0;
  for (const id of armBIds) {
    if (!uniqueIds.has(id)) armBAbsent++;
  }

  const meanLatencyMs =
    requestsMade === 0
      ? 0
      : armRequests.reduce((s, r) => s + r.latencyMs, 0) / requestsMade;

  // OpenAlex documented search price: $0.001 per search page (10 credits)
  const nominalCostUsd = successful.length * 0.001;

  // Reference-set recall (ONLY computed when independently labeled knownRelevantIds exist)
  const knownSet = new Set(topic.knownRelevantIds);
  const knownRelevantRetrieved =
    knownSet.size === 0
      ? null
      : [...uniqueIds].filter((id) => knownSet.has(id)).length;
  const relativeRecall =
    knownSet.size === 0 || knownRelevantRetrieved === null
      ? null
      : knownRelevantRetrieved / knownSet.size;

  // Reviewed precision & scope drift (ONLY computed when human/reference labels exist for this topic)
  const humanLabels = labels.filter(
    (l) => l.topicId === topic.id && l.source === "reference_set_human"
  );
  const labelMap = new Map(humanLabels.map((l) => [l.workId, l.label]));
  const labeledHits = [...uniqueIds].filter((id) => labelMap.has(id));
  const relevantHits = labeledHits.filter((id) => labelMap.get(id) === "relevant").length;
  const scopeShiftHits = labeledHits.filter((id) => labelMap.get(id) === "scope_shift").length;

  const reviewedPrecision =
    labeledHits.length === 0 ? null : relevantHits / labeledHits.length;
  const scopeDriftRate =
    labeledHits.length === 0 ? null : scopeShiftHits / labeledHits.length;
  const uniqueRelevantDiscoveries =
    labeledHits.length === 0
      ? null
      : [...uniqueIds].filter(
          (id) => !armBIds.has(id) && labelMap.get(id) === "relevant"
        ).length;

  return {
    topicId: topic.id,
    discipline: topic.discipline,
    split: topic.split,
    arm,
    requestsMade,
    successfulRequests: successful.length,
    failedRequests: failed,
    failureRate: requestsMade === 0 ? 0 : Number((failed / requestsMade).toFixed(4)),
    slotsBudget,
    slotsReturned,
    uniqueWorkIds: uniqueIds.size,
    duplicateRate: Number(duplicateRate.toFixed(4)),
    outsideArmA,
    outsideArmB,
    armBAbsent,
    meanLatencyMs: Number(meanLatencyMs.toFixed(1)),
    nominalCostUsd: Number(nominalCostUsd.toFixed(4)),
    knownRelevantRetrieved,
    relativeRecall: relativeRecall === null ? null : Number(relativeRecall.toFixed(4)),
    reviewedPrecision: reviewedPrecision === null ? null : Number(reviewedPrecision.toFixed(4)),
    uniqueRelevantDiscoveries,
    scopeDriftRate: scopeDriftRate === null ? null : Number(scopeDriftRate.toFixed(4)),
  };
}

/**
 * Estimates OpenAlex request & nominal credit requirements for a benchmark configuration.
 */
export function estimateBenchmarkCost(config: BenchmarkConfig): {
  totalRequests: number;
  nominalCostUsd: number;
  daysKeylessPool: number;
  daysFreeKey: number;
  feasibleInOneDayWithFreeKey: boolean;
} {
  // Approximate requests per topic across configured arms
  let reqsPerTopic = 0;
  for (const arm of config.arms) {
    if (arm === "E_blindspot_perspectives") {
      reqsPerTopic += 3; // baseline + 2 controlled perspectives at K/3 each
    } else {
      reqsPerTopic += 1; // single-page query up to 100 works
    }
  }
  const totalRequests = config.topicCount * reqsPerTopic;
  const nominalCostUsd = Number((totalRequests * 0.001).toFixed(3));
  return {
    totalRequests,
    nominalCostUsd,
    daysKeylessPool: Number((nominalCostUsd / 0.1).toFixed(2)),
    daysFreeKey: Number((nominalCostUsd / 1.0).toFixed(2)),
    feasibleInOneDayWithFreeKey: nominalCostUsd <= 1.0,
  };
}
