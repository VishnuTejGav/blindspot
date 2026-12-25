import { inferPerspectiveRole } from "@/lib/ai/terminology";
import { buildRecommendedStrategy, identifyBlindSpots } from "@/lib/analysis/blindspots";
import { knownScopeShift } from "@/lib/scope";
import fs from "fs";
import path from "path";
import type { AnalysisResult } from "@/lib/types";
import { EXAMPLE_QUESTIONS } from "@/lib/examples";

const DEMO_DIR = path.join(process.cwd(), "fixtures", "demos");

export function loadSavedDemo(slug: string): AnalysisResult | null {
  if (!/^[a-z0-9\-]+$/.test(slug)) return null;
  const filePath = path.join(DEMO_DIR, `${slug}.json`);
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const result = JSON.parse(raw) as AnalysisResult;
    // Display bibliographic data only. Original text stays in the private source archive.
    for (const p of result.publications) {
      p.abstract = null;
      p.relevance.excerpt = p.title;
    }
    result.limitations.push("Saved scores used the original metadata. Abstracts are omitted from this copy.");
    // Keep the historical retrieval intact while applying current interpretation rules.
    if (slug === "social-media-mental-health") result.limitations.push("Two OpenAlex IDs share a title in the anxiety symptoms search. One original rank is unavailable.");
    for (const s of result.terminologySuggestions) {
      s.perspectiveRole = inferPerspectiveRole(s.category, s.perspectiveRole);
      if (knownScopeShift(s.suggestedTerm)) s.changesScope = true;
    }
    for (const m of result.mutations) {
      if (knownScopeShift(m.shortLabel)) m.changesScope = true;
      const linked = result.terminologySuggestions.find((s) => s.id === m.suggestionId);
      if (linked) m.perspectiveRole = linked.perspectiveRole;
    }
    for (const c of result.comparison.perMutation) c.changesScope = result.mutations.find(m => m.id === c.mutationId)?.changesScope ?? true;
    result.blindSpots = identifyBlindSpots(result.publications, result.mutations, result.comparison, "mut_baseline");
    result.recommendedStrategy = buildRecommendedStrategy(result.researchQuery.baselineQuery, result.researchQuery.concepts, result.mutations, result.blindSpots);
    return result;
  } catch {
    return null;
  }
}

export function getAvailableDemosSummary() {
  return EXAMPLE_QUESTIONS.filter((e) => e.hasSavedDemo)
    .map((e) => {
      const data = loadSavedDemo(e.slug);
      if (!data) return null;
      return {
        slug: e.slug,
        question: e.question,
        discipline: e.discipline,
        shortLabel: e.shortLabel,
        baselineCount: data.comparison.baselineCount,
        totalObservedDistinct: data.comparison.totalObservedDistinct,
        additionalDistinctCount: data.comparison.additionalDistinctCount,
        additionalPotentiallyRelevantCount: data.comparison.additionalPotentiallyRelevantCount,
        variationsTested: data.mutations.filter((m) => m.id !== "mut_baseline").length,
        createdAt: data.createdAt,
      };
    })
    .filter((d): d is NonNullable<typeof d> => d !== null);
}
