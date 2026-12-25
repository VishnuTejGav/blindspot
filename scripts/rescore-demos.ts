import fs from "fs";
import path from "path";
import { scorePublicationsRelevance } from "../lib/ranking/bm25";
import { computeEvidenceComparison } from "../lib/metrics/comparison";
import { identifyBlindSpots, buildRecommendedStrategy } from "../lib/analysis/blindspots";
import { computeDeterministicLayout } from "../lib/layout/evidenceLayout";
import type { AnalysisResult } from "../lib/types";

for (const slug of ["sleep-academic", "social-media-mental-health", "ml-bearing-failures"]) {
  const file = path.join(process.cwd(), "fixtures", "demos", `${slug}.json`);
  const d = JSON.parse(fs.readFileSync(file, "utf8")) as AnalysisResult;
  const ranked = scorePublicationsRelevance(
    d.publications,
    d.researchQuery.question,
    d.researchQuery.concepts,
    d.mutations
  );
  const layoutMap = computeDeterministicLayout(
    ranked,
    d.mutations.map((m) => m.id),
    "mut_baseline"
  );
  const pubs = ranked.map((p) => {
    const pt = layoutMap.get(p.id);
    return {
      ...p,
      layout: pt ? { x: Math.round(pt.x * 10) / 10, y: Math.round(pt.y * 10) / 10 } : undefined,
    };
  });
  const comparison = computeEvidenceComparison(pubs, d.mutations, "mut_baseline");
  const blindSpots = identifyBlindSpots(pubs, d.mutations, comparison, "mut_baseline");
  const recommendedStrategy = buildRecommendedStrategy(
    d.researchQuery.baselineQuery,
    d.researchQuery.concepts,
    d.mutations,
    blindSpots
  );
  fs.writeFileSync(
    file,
    JSON.stringify({ ...d, publications: pubs, comparison, blindSpots, recommendedStrategy }, null, 2),
    "utf8"
  );
  console.log(slug, {
    baseline: comparison.baselineCount,
    totalDistinct: comparison.totalObservedDistinct,
    additional: comparison.additionalDistinctCount,
    relevantAdditional: comparison.additionalPotentiallyRelevantCount,
    shared: comparison.sharedCount,
    baselineOnly: comparison.baselineOnlyCount,
    blindSpots: blindSpots.length,
  });
}
