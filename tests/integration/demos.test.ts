import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { computeEvidenceComparison } from "@/lib/metrics/comparison";
import type { AnalysisResult } from "@/lib/types";

describe("Saved real OpenAlex demonstration snapshots", () => {
  const slugs = ["sleep-academic", "social-media-mental-health", "ml-bearing-failures"];

  for (const slug of slugs) {
    it(`independently verifies metrics & provenance in ${slug}.json`, () => {
      const file = path.join(process.cwd(), "fixtures", "demos", `${slug}.json`);
      expect(fs.existsSync(file)).toBe(true);
      const data = JSON.parse(fs.readFileSync(file, "utf8")) as AnalysisResult;

      expect(data.isSavedDemo).toBe(true);
      expect(data.publications.length).toBeGreaterThan(25);
      expect(data.comparison.baselineCount).toBe(20);
      expect(data.comparison.additionalDistinctCount).toBeGreaterThan(0);

      // Independently recompute pool metrics and assert exact agreement
      const recomputed = computeEvidenceComparison(data.publications, data.mutations, "mut_baseline");
      expect(recomputed.totalObservedDistinct).toBe(data.comparison.totalObservedDistinct);
      expect(recomputed.baselineCount).toBe(data.comparison.baselineCount);
      expect(recomputed.additionalDistinctCount).toBe(data.comparison.additionalDistinctCount);
      expect(recomputed.sharedCount).toBe(data.comparison.sharedCount);
      expect(recomputed.baselineOnlyCount).toBe(data.comparison.baselineOnlyCount);
      expect(recomputed.additionalPotentiallyRelevantCount).toBe(
        data.comparison.additionalPotentiallyRelevantCount
      );

      // Check invariant: baselineOnly + shared + additionalDistinct === totalObservedDistinct
      expect(
        recomputed.baselineOnlyCount +
          recomputed.sharedCount +
          recomputed.additionalDistinctCount
      ).toBe(recomputed.totalObservedDistinct);

      // Every publication has valid provider ID and provenance trace
      for (const pub of data.publications) {
        expect(pub.providerIds.length).toBeGreaterThan(0);
        expect(pub.provenance.length).toBeGreaterThan(0);
        expect(pub.title.length).toBeGreaterThan(2);
      }
    });
  }
});
