import { describe, expect, it } from "vitest";
import {
  buildBaselineQuery,
  extractConcepts,
  formatOpenAlexSearchQuery,
} from "@/lib/query/parser";
import { isLikelyScopeShiftPair, knownScopeShift } from "@/lib/scope";
import { generateSearchMutations } from "@/lib/mutations/engine";
import type { TerminologySuggestion } from "@/lib/types";

describe("Round 2 Phase 1 regression tests", () => {
  it("strips generic action verbs so domain nouns are never displaced from baseline", () => {
    const q1 = "Does physical exercise increase hippocampal neurogenesis in aging mammals?";
    const c1 = extractConcepts(q1);
    const base1 = buildBaselineQuery(c1, q1);
    expect(base1).not.toMatch(/\bincrease\b/);
    expect(base1).toContain("neurogenesis");
    expect(base1).toContain("hippocampal");

    const q2 = "Does carbon pricing reduce industrial greenhouse gas emissions effectively?";
    const c2 = extractConcepts(q2);
    const base2 = buildBaselineQuery(c2, q2);
    expect(base2).not.toMatch(/\breduce\b/);
    expect(base2).not.toMatch(/\beffectively\b/);
    expect(base2).toContain("greenhouse");
    expect(base2).toContain("emissions");
  });

  it("never emits duplicate tokens when replacing a concept with an overlapping multi-word phrase", () => {
    const formatted = formatOpenAlexSearchQuery(["carbon", "carbon tax", "industrial", "emissions"]);
    expect(formatted).toBe("carbon tax industrial emissions");

    const formatted2 = formatOpenAlexSearchQuery(["automatic", "voter", "voter enrollment", "participation"]);
    expect(formatted2).toBe("automatic voter enrollment participation");

    const concepts = extractConcepts("Does carbon pricing reduce industrial greenhouse gas emissions?");
    const sug: TerminologySuggestion = {
      id: "sug_test",
      originalTerm: "pricing",
      suggestedTerm: "carbon tax",
      category: "synonym",
      perspectiveRole: "vocabulary",
      explanation: "Common synonym",
      source: "gemini",
      changesScope: false,
      confidence: 0.9,
      accepted: true,
    };
    const muts = generateSearchMutations("q_test", buildBaselineQuery(concepts, "test"), concepts, [sug], 3);
    const sub = muts.find((m) => m.addedTerms.includes("carbon tax"));
    expect(sub).toBeDefined();
    expect(sub!.executedQuery).not.toMatch(/\bcarbon\s+carbon\b/i);
  });

  it("flags broader/narrower concepts as scope shifts even if a model mislabels them equivalent", () => {
    expect(knownScopeShift("artificial intelligence")).toBe(true);
    expect(knownScopeShift("deep learning")).toBe(true);
    expect(isLikelyScopeShiftPair("machine learning", "artificial intelligence")).toBe(true);
    expect(isLikelyScopeShiftPair("sleep deprivation", "sleep quality")).toBe(true);
    expect(isLikelyScopeShiftPair("social media", "screen time")).toBe(true);
    expect(isLikelyScopeShiftPair("academic performance", "academic achievement")).toBe(false);
  });

  it("preserves systematic review domain concepts while removing review meta-words", () => {
    const q = "Prevalence of Differentiated Thyroid Cancer in Autopsy Studies Over Six Decades: A Meta-Analysis";
    const base = buildBaselineQuery(extractConcepts(q), q);
    expect(base.toLowerCase()).toContain("thyroid");
    expect(base.toLowerCase()).toContain("cancer");
    expect(base.toLowerCase()).toContain("autopsy");
    expect(base.toLowerCase()).not.toContain("meta-analysis");
    expect(base.toLowerCase()).not.toContain("studies");
  });
});
