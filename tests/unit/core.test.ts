import { describe, expect, it } from "vitest";
import {
  buildBaselineQuery,
  extractConcepts,
  formatBooleanDisplayQuery,
  formatOpenAlexSearchQuery,
  sanitizeUserQuestion,
} from "@/lib/query/parser";
import { generateDeterministicSuggestions } from "@/lib/ai/terminology";
import { buildCustomTermMutation, generateSearchMutations } from "@/lib/mutations/engine";
import { extractOpenAlexShortId, normalizeDoi, reconstructAbstract } from "@/lib/providers/openalex";
import { deduplicatePublications, normalizeTitle, tokenJaccard } from "@/lib/deduplication";
import {
  classifyPublicationStatus,
  computeEvidenceComparison,
  computePairwiseMetrics,
} from "@/lib/metrics/comparison";
import { scorePublicationsRelevance } from "@/lib/ranking/bm25";
import { exportAsBibtex, exportAsCsv, exportAsJson, buildResearchReport } from "@/lib/export";
import type { RawPublication } from "@/lib/types";

function makeRaw(overrides: Partial<RawPublication> & { providerId: string; title: string; mutationId: string }): RawPublication {
  return {
    provider: "openalex",
    doi: null,
    authors: ["Jane Doe"],
    year: 2024,
    venue: "Journal of Testing",
    abstract: "Sleep deprivation impairs academic performance in college students.",
    citationCount: 12,
    url: `https://openalex.org/${overrides.providerId}`,
    openAccess: { isOa: true, status: "gold", oaUrl: null },
    concepts: ["Sleep deprivation", "Academic achievement"],
    retrievalTimestamp: "2026-12-24T18:00:00.000Z",
    queryRank: 1,
    executedQuery: "sleep deprivation academic performance",
    ...overrides,
  };
}

describe("Query parser & formatting", () => {
  it("extracts multi-word phrases and acronyms cleanly", () => {
    const concepts = extractConcepts("How does sleep deprivation affect GPA and academic performance?");
    const norms = concepts.map((c) => c.normalized);
    expect(norms).toContain("sleep deprivation");
    expect(norms).toContain("academic performance");
    expect(norms).toContain("gpa");
  });

  it("handles empty/short questions and control chars safely", () => {
    expect(sanitizeUserQuestion("  sleep\u0000\n deprivation   ")).toBe("sleep deprivation");
    const concepts = extractConcepts("ai in schools");
    expect(concepts.length).toBeGreaterThan(0);
  });

  it("formats OpenAlex and Boolean display queries deduplicating terms", () => {
    expect(formatOpenAlexSearchQuery(["sleep deprivation", "Sleep Deprivation", "academic (grades)"])).toBe(
      "sleep deprivation academic grades"
    );
    expect(
      formatBooleanDisplayQuery([
        ["sleep deprivation", "insufficient sleep"],
        ["academic performance"],
      ])
    ).toBe('("sleep deprivation" OR "insufficient sleep") AND "academic performance"');
    const q = buildBaselineQuery(extractConcepts("Does creatine supplementation improve cognitive performance?"), "fallback");
    expect(q).toContain("creatine supplementation");
    expect(q).toContain("cognitive performance");
  });
});

describe("OpenAlex helpers", () => {
  it("reconstructs abstracts from inverted index and ignores null/empty", () => {
    expect(reconstructAbstract(null)).toBeNull();
    expect(reconstructAbstract({})).toBeNull();
    expect(
      reconstructAbstract({
        Sleep: [0],
        impairs: [1],
        memory: [2],
        and: [3],
        sleep: [4],
        quality: [5],
      })
    ).toBe("Sleep impairs memory and sleep quality");
  });

  it("normalizes DOIs and extracts short OpenAlex IDs", () => {
    expect(normalizeDoi("https://doi.org/10.1000/XYZ123.")).toBe("10.1000/xyz123");
    expect(normalizeDoi("doi: 10.1000/ABC")).toBe("10.1000/abc");
    expect(normalizeDoi(null)).toBeNull();
    expect(extractOpenAlexShortId("https://openalex.org/W4363678534")).toBe("W4363678534");
  });
});

describe("Terminology & Mutation Engine", () => {
  it("generates controlled single-variable mutations without duplicates", () => {
    const concepts = extractConcepts("How does sleep deprivation affect academic performance?");
    const suggestions = generateDeterministicSuggestions(concepts, []);
    expect(suggestions.length).toBeGreaterThanOrEqual(4);
    expect(suggestions.some((s) => s.suggestedTerm === "insufficient sleep" && !s.changesScope)).toBe(true);

    const baseline = buildBaselineQuery(concepts, "sleep deprivation academic performance");
    const mutations = generateSearchMutations("q_1", baseline, concepts, suggestions, 6);
    expect(mutations[0].id).toBe("mut_baseline");
    expect(mutations.length).toBeLessThanOrEqual(7);
    const uniqueQueries = new Set(mutations.map((m) => m.executedQuery.toLowerCase()));
    expect(uniqueQueries.size).toBe(mutations.length);
  });

  it("supports acronym expansion and spelling variants", () => {
    const concepts = extractConcepts("Does AI improve behavioral health?");
    const suggestions = generateDeterministicSuggestions(concepts, []);
    expect(suggestions.some((s) => s.category === "acronym_expansion" && s.suggestedTerm === "artificial intelligence")).toBe(true);
    expect(suggestions.some((s) => s.category === "spelling" && s.suggestedTerm === "behavioural")).toBe(true);
  });

  it("builds valid custom term mutations", () => {
    const concepts = extractConcepts("How does sleep deprivation affect academic performance?");
    const mut = buildCustomTermMutation("q_1", concepts, "circadian disruption");
    expect(mut.type).toBe("custom_term");
    expect(mut.executedQuery).toContain("circadian disruption");
    expect(mut.source).toBe("user");
  });
});

describe("Deduplication & Provenance", () => {
  it("merges records sharing normalized DOI while preserving all provenance", () => {
    const raw: RawPublication[] = [
      makeRaw({ providerId: "W1", doi: "https://doi.org/10.1007/s123", title: "Sleep Study A", mutationId: "mut_baseline", abstract: null }),
      makeRaw({ providerId: "W2", doi: "10.1007/S123", title: "Sleep Study A", mutationId: "mut_alt", abstract: "Full abstract restored." }),
    ];
    const deduped = deduplicatePublications(raw, "mut_baseline");
    expect(deduped).toHaveLength(1);
    expect(deduped[0].inBaseline).toBe(true);
    expect(deduped[0].retrievedBy).toEqual(["mut_baseline", "mut_alt"]);
    expect(deduped[0].provenance).toHaveLength(2);
    expect(deduped[0].abstract).toBe("Full abstract restored.");
    expect(deduped[0].dedupeMethod).toBe("doi");
  });

  it("does NOT merge papers with distinct DOIs even with similar titles", () => {
    const raw: RawPublication[] = [
      makeRaw({
        providerId: "W10",
        doi: "10.1000/one",
        title: "Sleep deprivation and academic performance in university students",
        mutationId: "mut_baseline",
      }),
      makeRaw({
        providerId: "W11",
        doi: "10.1000/two",
        title: "Sleep deprivation and academic performance in university students",
        mutationId: "mut_alt",
      }),
    ];
    const deduped = deduplicatePublications(raw, "mut_baseline");
    expect(deduped).toHaveLength(2);
  });

  it("merges exact normalized titles with adjacent years when DOIs are missing", () => {
    expect(normalizeTitle("The Sleep Deprivation Study!")).toBe("sleep deprivation study");
    expect(tokenJaccard(["a", "b", "c"], ["a", "b", "d"])).toBeCloseTo(0.5, 5);
    const raw: RawPublication[] = [
      makeRaw({
        providerId: "W20",
        doi: null,
        year: 2023,
        title: "Sleep Deprivation and Cognitive Performance in Undergraduates",
        mutationId: "mut_baseline",
      }),
      makeRaw({
        providerId: "W21",
        doi: null,
        year: 2024,
        title: "Sleep deprivation and cognitive performance in undergraduates.",
        mutationId: "mut_alt",
      }),
    ];
    const deduped = deduplicatePublications(raw, "mut_baseline");
    expect(deduped).toHaveLength(1);
    expect(deduped[0].dedupeMethod).toBe("normalized_title");
  });
});

describe("Evidence Comparison Metrics", () => {
  it("computes exact set formulas including empty-set and zero-denominator guards", () => {
    const empty = computePairwiseMetrics(new Set(), new Set());
    expect(empty.jaccardSimilarity).toBeNull();
    expect(empty.baselineRetention).toBeNull();
    expect(empty.relativeRetrievalGain).toBeNull();
    expect(empty.observedPoolCoverage).toBeNull();

    const B = new Set(["a", "b", "c", "d"]);
    const V = new Set(["c", "d", "e", "f", "g"]);
    const metrics = computePairwiseMetrics(B, V, 10);
    expect(metrics.intersectionCount).toBe(2);
    expect(metrics.unionCount).toBe(7);
    expect(metrics.newCount).toBe(3);
    expect(metrics.lostCount).toBe(2);
    expect(metrics.jaccardSimilarity).toBeCloseTo(2 / 7, 6);
    expect(metrics.baselineRetention).toBeCloseTo(0.5, 6);
    expect(metrics.relativeRetrievalGain).toBeCloseTo(0.75, 6);
    expect(metrics.observedPoolCoverage).toBeCloseTo(0.5, 6);
  });

  it("classifies node visual statuses accurately across toggles and comparisons", () => {
    const pubs = deduplicatePublications(
      [
        makeRaw({ providerId: "W1", title: "Baseline only paper", mutationId: "mut_baseline" }),
        makeRaw({ providerId: "W2", title: "Shared paper", mutationId: "mut_baseline" }),
        makeRaw({ providerId: "W2", title: "Shared paper", mutationId: "mut_v1" }),
        makeRaw({ providerId: "W3", title: "New exclusive paper", mutationId: "mut_v1" }),
      ],
      "mut_baseline"
    );

    expect(classifyPublicationStatus(pubs[0], "mut_baseline", new Set(["mut_baseline", "mut_v1"]))).toBe("baseline_only");
    expect(classifyPublicationStatus(pubs[1], "mut_baseline", new Set(["mut_baseline", "mut_v1"]))).toBe("shared");
    expect(classifyPublicationStatus(pubs[2], "mut_baseline", new Set(["mut_baseline", "mut_v1"]))).toBe("new");

    expect(classifyPublicationStatus(pubs[2], "mut_baseline", new Set(), "other")).toBeNull();
    // Disable mut_v1 -> W3 becomes lost, W2 becomes baseline_only
    expect(classifyPublicationStatus(pubs[2], "mut_baseline", new Set(["mut_baseline"]))).toBe("lost");
    expect(classifyPublicationStatus(pubs[1], "mut_baseline", new Set(["mut_baseline"]))).toBe("baseline_only");

    // Two-variation compare (baseline vs mut_v1): W1 absent (lost), W2 shared, W3 new
    expect(classifyPublicationStatus(pubs[0], "mut_baseline", new Set(["mut_baseline"]), "mut_v1")).toBe("lost");
    expect(classifyPublicationStatus(pubs[1], "mut_baseline", new Set(["mut_baseline"]), "mut_v1")).toBe("shared");
    expect(classifyPublicationStatus(pubs[2], "mut_baseline", new Set(["mut_baseline"]), "mut_v1")).toBe("new");
  });

  it("scores BM25 relevance deterministically and handles missing abstracts", () => {
    const concepts = extractConcepts("sleep deprivation academic performance");
    const pubs = deduplicatePublications(
      [
        makeRaw({ providerId: "W1", title: "Sleep Deprivation and Academic Performance", abstract: "Sleep deprivation lowers academic performance GPA.", mutationId: "mut_baseline" }),
        makeRaw({ providerId: "W2", title: "Bridge Corrosion in Saltwater", abstract: null, mutationId: "mut_v1" }),
      ],
      "mut_baseline"
    );
    const ranked = scorePublicationsRelevance(pubs, "sleep deprivation academic performance", concepts, []);
    expect(ranked[0].relevance.score).toBeGreaterThan(ranked[1].relevance.score);
    expect(ranked[1].relevance.excerpt).toBe("Bridge Corrosion in Saltwater");
  });

  it("exports valid CSV, JSON, and BibTeX", () => {
    const concepts = extractConcepts("sleep deprivation academic performance");
    const mutations = [
      {
        id: "mut_baseline",
        label: "Baseline",
        shortLabel: "Baseline",
        type: "baseline" as const,
        parentQueryId: "q_1",
        executedQuery: "sleep deprivation academic performance",
        booleanDisplayQuery: '"sleep deprivation" AND "academic performance"',
        addedTerms: [],
        removedTerms: [],
        changesScope: false,
        explanation: "Baseline",
        source: "dictionary" as const,
      },
    ];
    const pubs = scorePublicationsRelevance(
      deduplicatePublications([makeRaw({ providerId: "W99", title: 'Sleep, "Quotes", and Grades', mutationId: "mut_baseline" })], "mut_baseline"),
      "sleep deprivation academic performance",
      concepts,
      mutations
    );
    const comparison = computeEvidenceComparison(pubs, mutations, "mut_baseline");
    const analysis = {
      id: "anl_test",
      softwareVersion: "1.0.0",
      isSavedDemo: false,
      researchQuery: {
        id: "q_1",
        question: "Sleep deprivation?",
        baselineQuery: "sleep deprivation academic performance",
        booleanDisplayQuery: '"sleep deprivation"',
        concepts,
        provider: "openalex" as const,
        resultsPerQuery: 20,
        createdAt: "2026-12-24T18:00:00.000Z",
      },
      terminologySuggestions: [],
      mutations,
      snapshots: [],
      publications: pubs,
      comparison,
      blindSpots: [],
      recommendedStrategy: {
        originalQuery: "sleep deprivation",
        recommendedOpenAlexQuery: "sleep deprivation",
        recommendedBooleanQuery: '"sleep deprivation"',
        addedTerms: [],
        removedTerms: [],
        explanation: "test",
        verifiedByExecution: false,
        verificationNote: "test",
      },
      warnings: { partialFailures: [], aiProviderUsed: "deterministic" as const },
      limitations: ["Top 20 only"],
      createdAt: "2026-12-24T18:00:00.000Z",
      completedAt: "2026-12-24T18:00:01.000Z",
      durationMs: 1000,
    };

    const csv = exportAsCsv(analysis, { [pubs[0].id]: "relevant" });
    expect(csv).toContain('"Sleep, ""Quotes"", and Grades"');
    expect(csv).toContain("relevant");

    const json = exportAsJson(buildResearchReport(analysis, ["mut_baseline"], {}));
    const parsed = JSON.parse(json);
    expect(parsed.methodologySummary.comparisonFormulas.jaccardSimilarity).toBeDefined();

    const bib = exportAsBibtex(pubs);
    expect(bib).toContain("@article{");
    expect(bib).toContain("OpenAlex (W99)");
  });
});
it("keeps distinct authors and unknown years separate, preserving same-query ranks for matching versions",()=>{
  const row={providerId:"W1",title:"Extended analysis of performance in student populations",mutationId:"mut_baseline"};
  const a=makeRaw(row);
  const b=makeRaw({...row,providerId:"W2",queryRank:2});
  expect(deduplicatePublications([a,{...b,authors:["Different Writer"]}],"mut_baseline")).toHaveLength(2);
  expect(deduplicatePublications([a,{...b,year:null}],"mut_baseline")).toHaveLength(2);
  const [merged]=deduplicatePublications([a,b],"mut_baseline");
  expect(merged.retrievedBy).toHaveLength(1);
  expect(merged.provenance.map(v=>[v.providerId,v.rank])).toEqual([["W1",1],["W2",2]]);
});
