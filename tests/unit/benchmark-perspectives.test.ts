import { describe, expect, it } from "vitest";
import { loadPreliminaryAuditReplay } from "@/lib/benchmark/auditReplay";
import {
  bootstrapMeanCI,
  computeTopicArmMetrics,
  estimateBenchmarkCost,
  type BenchmarkConfig,
  type BenchmarkTopic,
  type LabelRecord,
  type RawBenchmarkRequest,
} from "@/lib/benchmark/schema";
import { generateDeterministicSuggestions } from "@/lib/ai/terminology";
import { extractConcepts } from "@/lib/query/parser";

const sampleTopic: BenchmarkTopic = {
  id: "edu-01",
  discipline: "Education",
  split: "dev",
  pilot25: true,
  question: "How does sleep deprivation affect academic performance?",
  referenceSetSource: "test-ref",
  knownRelevantIds: ["W1", "W2", "W3", "W4"],
};

describe("Benchmark statistics & label integrity", () => {
  it("computes deterministic seeded bootstrap 95% CIs and returns null when n < 2", () => {
    expect(bootstrapMeanCI([])).toBeNull();
    expect(bootstrapMeanCI([5])).toBeNull();

    const a = bootstrapMeanCI([10, 20, 30, 40, 50], 500, 123);
    const b = bootstrapMeanCI([10, 20, 30, 40, 50], 500, 123);
    expect(a).toEqual(b);
    expect(a!.mean).toBe(30);
    expect(a!.ciLow).toBeLessThanOrEqual(a!.mean);
    expect(a!.ciHigh).toBeGreaterThanOrEqual(a!.mean);
  });

  it("separates human ground-truth labels from AI-assisted review labels", () => {
    const reqs: RawBenchmarkRequest[] = [
      {
        topicId: "edu-01",
        arm: "E_blindspot_perspectives",
        query: "sleep deprivation",
        perPage: 20,
        page: 1,
        status: 200,
        ok: true,
        latencyMs: 250,
        retrievedAt: "2026-12-24T00:00:00.000Z",
        rateLimitRemaining: 500,
        results: [
          { id: "W1", doi: null, title: "A", year: 2024 },
          { id: "W2", doi: null, title: "B", year: 2024 },
          { id: "W5", doi: null, title: "C", year: 2024 },
          { id: "W1", doi: null, title: "A dup", year: 2024 },
        ],
      },
    ];

    const labels: LabelRecord[] = [
      { topicId: "edu-01", workId: "W1", label: "relevant", source: "reference_set_human", reviewerId: "h1", timestamp: "2026-12-24T00:00:00.000Z" },
      { topicId: "edu-01", workId: "W5", label: "scope_shift", source: "reference_set_human", reviewerId: "h1", timestamp: "2026-12-24T00:00:00.000Z" },
      // AI-assisted label MUST NOT pollute human reviewedPrecision or scopeDriftRate
      { topicId: "edu-01", workId: "W2", label: "relevant", source: "ai_assisted_review", reviewerId: "ai1", timestamp: "2026-12-24T00:00:00.000Z" },
    ];

    const metrics = computeTopicArmMetrics(
      sampleTopic,
      "E_blindspot_perspectives",
      reqs,
      new Set(["W1"]),
      new Set(["W1", "W2"]),
      labels
    );

    expect(metrics.uniqueWorkIds).toBe(3);
    expect(metrics.duplicateRate).toBeCloseTo(0.25, 4);
    expect(metrics.outsideArmA).toBe(2);
    expect(metrics.outsideArmB).toBe(1);
    expect(metrics.knownRelevantRetrieved).toBe(2);
    expect(metrics.relativeRecall).toBeCloseTo(0.5, 4);
    // Only W1 (relevant) and W5 (scope_shift) are human-labeled hits -> 1/2 = 0.5
    expect(metrics.reviewedPrecision).toBeCloseTo(0.5, 4);
    expect(metrics.scopeDriftRate).toBeCloseTo(0.5, 4);
    expect(metrics.uniqueRelevantDiscoveries).toBe(0);
  });

  it("estimates benchmark OpenAlex request counts and nominal credit costs accurately", () => {
    const cfg: BenchmarkConfig = {
      stage: "pilot_25",
      title: "Pilot",
      topicCount: 25,
      matchedBudgetK: 60,
      expandedBudgetMultiplier: 2,
      arms: [
        "A_original_keyword",
        "B_expanded_budget",
        "C_simple_keyword_expansion",
        "D_single_boolean_expansion",
        "E_blindspot_perspectives",
      ],
      provider: "openalex",
      allowAiPerspectives: false,
      notes: "test",
    };
    const est = estimateBenchmarkCost(cfg);
    expect(est.totalRequests).toBe(175);
    expect(est.nominalCostUsd).toBe(0.175);
    expect(est.feasibleInOneDayWithFreeKey).toBe(true);
  });

  it("replays Astra's real single-question matched-budget audit capture cleanly", () => {
    const replay = loadPreliminaryAuditReplay();
    expect(replay).not.toBeNull();
    expect(replay!.rows).toHaveLength(6);
    const mixed = replay!.rows.find((r) => r.arm === "mixed")!;
    expect(mixed.slots).toBe(60);
    expect(mixed.uniqueIds).toBe(49);
    expect(mixed.outsideDeep60).toBe(27);
    expect(mixed.deep60Absent).toBe(38);
  });
});

describe("Deterministic research perspectives", () => {
  it("surfaces scope-shifted perspectives (confounder, competing hypothesis, alt explanation) with explicit source", () => {
    const concepts = extractConcepts("How does sleep deprivation affect academic performance?");
    const suggestions = generateDeterministicSuggestions(concepts, []);
    const roles = new Set(suggestions.map((s) => s.perspectiveRole));
    expect(roles.has("vocabulary")).toBe(true);
    expect(suggestions.every((s) => s.source !== "gemini")).toBe(true);
    expect(
      suggestions
        .filter((s) => s.perspectiveRole !== "vocabulary")
        .every((s) => s.changesScope)
    ).toBe(true);
  });
});
