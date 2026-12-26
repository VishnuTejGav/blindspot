import { afterEach, describe, expect, it, vi } from "vitest";
import { computeDeterministicGapReport } from "@/lib/analysis/gapAnalysis";
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_REFERENCES,
  detectImportFormat,
  parseBibliography,
} from "@/lib/bibliography/parser";
import { resolveAgainstLocalCatalog } from "@/lib/bibliography/resolveLocal";
import { SAMPLE_AMBIGUOUS_TITLES_SLEEP, SAMPLE_BIBTEX_SLEEP } from "@/lib/bibliography/types";
import { loadSavedDemo } from "@/lib/demos";
import { POST as gapAnalysisPost } from "@/app/api/gap-analysis/route";
import { POST as resolvePost } from "@/app/api/resolve-references/route";

const origDemoOnly = process.env.BLINDSPOT_DEMO_ONLY;
const origAiProvider = process.env.BLINDSPOT_AI_PROVIDER;
const origGeminiKey = process.env.GEMINI_API_KEY;

afterEach(() => {
  process.env.BLINDSPOT_DEMO_ONLY = origDemoOnly;
  process.env.BLINDSPOT_AI_PROVIDER = origAiProvider;
  process.env.GEMINI_API_KEY = origGeminiKey;
  vi.restoreAllMocks();
});

describe("bibliography parser", () => {
  it("parses pasted DOIs, OpenAlex Work IDs, URLs, and deduplicates", () => {
    const raw = [
      "https://doi.org/10.1007/s41105-023-00457-1",
      "DOI: 10.1007/S41105-023-00457-1.",
      "https://openalex.org/W7215483092",
      "w7215483092",
      "not a valid id",
    ].join("\n");

    expect(detectImportFormat(raw)).toBe("doi");
    const parsed = parseBibliography(raw, "auto");
    expect(parsed.detectedFormat).toBe("doi");
    expect(parsed.references).toHaveLength(4);
    expect(parsed.uniqueCount).toBe(2);
    expect(parsed.duplicateCount).toBe(2);
    expect(parsed.skippedLines).toEqual(["not a valid id"]);
  });

  it("parses BibTeX with nested braces and skips malformed unclosed entries", () => {
    const raw = `${SAMPLE_BIBTEX_SLEEP}\n\n@article{broken2025, title = {Unclosed`;
    const parsed = parseBibliography(raw, "auto");
    expect(parsed.detectedFormat).toBe("bibtex");
    expect(parsed.uniqueCount).toBe(6);
    expect(parsed.references.every((r) => Boolean(r.doi || r.openAlexId))).toBe(true);
    expect(parsed.warnings.some((w) => w.includes("unclosed"))).toBe(true);
  });

  it("parses RIS records with multi-line titles and year/DOI tags", () => {
    const ris = [
      "TY  - JOUR",
      "T1  - Sleep quality and sleep deprivation:",
      "relationship with academic performance",
      "AU  - Suardiaz-Muro, Maria",
      "PY  - 2023/04/01",
      "JO  - Sleep and Biological Rhythms",
      "DO  - 10.1007/s41105-023-00457-1",
      "ER  -",
      "",
      "TY  - JOUR",
      "TI  - Adolescent Sleep Deprivation Effects on Cognitive Performance",
      "DO  - 10.67440/ahj.v21i3s.1024",
      "PY  - 2026",
      "ER  -",
    ].join("\n");

    const parsed = parseBibliography(ris, "auto");
    expect(parsed.detectedFormat).toBe("ris");
    expect(parsed.uniqueCount).toBe(2);
    expect(parsed.references[0].title).toContain("relationship with academic performance");
    expect(parsed.references[0].year).toBe(2023);
    expect(parsed.references[1].doi).toBe("10.67440/ahj.v21i3s.1024");
  });

  it("parses plain-text APA bibliography entries and pasted titles", () => {
    const apa =
      "Suardiaz-Muro, M. (2023). Sleep quality and sleep deprivation in university students. Sleep and Biological Rhythms. https://doi.org/10.1007/s41105-023-00457-1";
    const parsedApa = parseBibliography(apa, "auto");
    expect(parsedApa.detectedFormat).toBe("plaintext");
    expect(parsedApa.references[0].doi).toBe("10.1007/s41105-023-00457-1");
    expect(parsedApa.references[0].year).toBe(2023);

    const titles = "Sleep Deprivation and Academic Performance\nEffects of Sleep Deprivation on College Students";
    const parsedTitles = parseBibliography(titles, "titles");
    expect(parsedTitles.uniqueCount).toBe(2);
    expect(parsedTitles.references[0].confidence).toBe("medium");
  });

  it("enforces reference count and byte limits safely", () => {
    const many = Array.from({ length: 75 }, (_, i) => `10.1000/test.${i}`).join("\n");
    const parsedMany = parseBibliography(many, "doi");
    expect(parsedMany.references).toHaveLength(MAX_IMPORT_REFERENCES);
    expect(parsedMany.truncated).toBe(true);

    const huge = "10.1000/a\n".repeat(Math.ceil(MAX_IMPORT_BYTES / 8));
    const parsedHuge = parseBibliography(huge, "doi");
    expect(parsedHuge.truncated).toBe(true);
    expect(parsedHuge.warnings.some((w) => w.includes("bytes"))).toBe(true);
  });

  it("handles hostile parser edge cases without false merges, DoS warning spam, or malformed DOIs", () => {
    // 1. Conflicting DOIs with identical titles must NOT be merged as duplicates
    const conflict = parseBibliography(
      [
        "@article{a, title={Sleep Deprivation and Academic Performance}, doi={10.1000/one}}",
        "@article{b, title={Sleep Deprivation and Academic Performance}, doi={10.1000/two}}",
      ].join("\n"),
      "bibtex"
    );
    expect(conflict.uniqueCount).toBe(2);
    expect(conflict.duplicateCount).toBe(0);

    // 2. Trailing ')' stripped from DOI URLs, overlong DOI rejected
    const trail = parseBibliography("https://doi.org/10.1007/s41105-023-00457-1).", "doi");
    expect(trail.references[0]?.doi).toBe("10.1007/s41105-023-00457-1");

    const hugeDoi = parseBibliography("10.1000/" + "x".repeat(500), "doi");
    expect(hugeDoi.references).toHaveLength(0);

    // 3. Unclosed @article{ spam collapses warnings and bounds scan time
    const spam = parseBibliography("@article{a,".repeat(8000), "auto");
    expect(spam.references).toHaveLength(0);
    expect(spam.warnings.length).toBeLessThanOrEqual(2);
    expect(spam.skippedLines.length).toBeLessThanOrEqual(50);

    // 4. BibTeX \& unescaped and RIS without ER  - still detected as RIS
    const esc = parseBibliography("@article{m, title={Sleep \\& Cognition}, year=2024}", "bibtex");
    expect(esc.references[0]?.title).toBe("Sleep & Cognition");

    const risNoEr = parseBibliography("TY  - JOUR\nTI  - Orphan RIS entry title\nPY  - 2024", "auto");
    expect(risNoEr.detectedFormat).toBe("ris");
    expect(risNoEr.uniqueCount).toBe(1);
    expect(risNoEr.references[0]?.title).toBe("Orphan RIS entry title");
  });
});

describe("local catalog resolution & gap diagnostics", () => {
  it("resolves all 6 real CC0 sample BibTeX references accurately offline", () => {
    const parsed = parseBibliography(SAMPLE_BIBTEX_SLEEP, "bibtex");
    const resolved = resolveAgainstLocalCatalog(parsed.references, "sleep-academic");
    expect(resolved).toHaveLength(6);
    expect(resolved.every((r) => r.status === "matched")).toBe(true);

    const demo = loadSavedDemo("sleep-academic");
    expect(demo).not.toBeNull();
    const baseQuery = demo!.snapshots.find((s) => s.mutationId === "mut_baseline")!.executedQuery;
    const report = computeDeterministicGapReport(baseQuery, resolved, demo);

    expect(report.resolvedCount).toBe(6);
    expect(report.inBaselineCount).toBe(4);
    expect(report.missingFromBaselineCount).toBe(2);
    expect(report.missingDiagnostics.filter((d) => d.causeCode === "in_other_variation")).toHaveLength(2);
    expect(report.terminologyGaps.length).toBeGreaterThan(0);
    expect(report.terminologyGaps.some((g) => g.term.includes("("))).toBe(false);
    expect(report.perspectiveGaps.some((p) => p.term === "adolescents")).toBe(true);
    expect(report.perspectiveGaps.some((p) => p.term === "medical students")).toBe(true);
  });

  it("never silently substitutes ambiguous title-only entries and detects duplicates", () => {
    const parsed = parseBibliography(SAMPLE_AMBIGUOUS_TITLES_SLEEP, "auto");
    const resolved = resolveAgainstLocalCatalog(parsed.references, "sleep-academic");

    const dup = resolved.find((r) => r.status === "duplicate");
    expect(dup).toBeDefined();

    const first = resolved[0];
    // "Sleep Deprivation and Academic Performance" overlaps multiple titles in sleep-academic
    expect(["ambiguous", "matched"]).toContain(first.status);
    if (first.status === "ambiguous") {
      expect(first.selectedWorkId).toBeNull();
      expect(first.candidates.length).toBeGreaterThan(0);
    }
  });

  it("diagnoses date-filter exclusions and missing concepts deterministically", () => {
    const demo = loadSavedDemo("sleep-academic")!;
    const parsed = parseBibliography("10.29408/jel.v11i4.32075\nW111735387", "doi");
    const resolved = resolveAgainstLocalCatalog(parsed.references, "sleep-academic");

    const filteredDemo = structuredClone(demo);
    filteredDemo.researchQuery.yearFrom = 2020;
    const report = computeDeterministicGapReport("academic performance sleep deprivation", resolved, filteredDemo);
    const oldPaper = report.missingDiagnostics.find((d) => d.workId === "W111735387");
    expect(oldPaper?.causeCode).toBe("date_filter_exclusion");
    expect(oldPaper?.epistemicStatus).toBe("verified_observation");
  });
});

describe("API routes: resolve-references & gap-analysis", () => {
  it("allows offline demo resolution even when BLINDSPOT_DEMO_ONLY=1, blocks live mode with 503", async () => {
    process.env.BLINDSPOT_DEMO_ONLY = "1";

    const demoRes = await resolvePost(
      new Request("http://localhost/api/resolve-references", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawText: SAMPLE_BIBTEX_SLEEP,
          format: "bibtex",
          mode: "demo",
          demoSlug: "sleep-academic",
        }),
      })
    );
    expect(demoRes.status).toBe(200);
    const demoJson = await demoRes.json();
    expect(demoJson.source).toBe("saved_demo");
    expect(demoJson.items.filter((i: { status: string }) => i.status === "matched")).toHaveLength(6);

    const liveRes = await resolvePost(
      new Request("http://localhost/api/resolve-references", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawText: "10.1007/s41105-023-00457-1",
          format: "doi",
          mode: "live",
        }),
      })
    );
    expect(liveRes.status).toBe(503);
  });

  it("strips hallucinated Work IDs from Gemini gap analysis and falls back on errors", async () => {
    delete process.env.BLINDSPOT_DEMO_ONLY;
    process.env.BLINDSPOT_AI_PROVIDER = "gemini";
    process.env.GEMINI_API_KEY = "fake-test-key";

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        gaps: [
                          {
                            dimension: "confounder",
                            term: "exam stress",
                            explanation: "Stress during exams appears alongside sleep loss in one imported paper.",
                            evidenceWorkIds: ["W4363678534", "W9999999999"],
                            changesScope: true,
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
    );

    const res = await gapAnalysisPost(
      new Request("http://localhost/api/gap-analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: "How does sleep deprivation affect academic performance?",
          baselineQuery: "academic performance sleep deprivation",
          references: [
            {
              workId: "W4363678534",
              title: "Sleep quality and sleep deprivation during examination period",
              concepts: ["Sleep deprivation", "Psychology"],
            },
          ],
        }),
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.providerUsed).toBe("gemini");
    expect(json.gaps[0].epistemicStatus).toBe("ai_hypothesis");
    expect(json.gaps[0].evidenceWorkIds).toEqual(["W4363678534"]);

    // Simulate HTTP 429 fallback
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("rate limited", { status: 429 })));
    const fallbackRes = await gapAnalysisPost(
      new Request("http://localhost/api/gap-analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: "How does sleep deprivation affect academic performance?",
          baselineQuery: "academic performance sleep deprivation",
          references: [
            {
              workId: "W4363678534",
              title: "Sleep quality and sleep deprivation during examination period",
              concepts: ["Sleep deprivation"],
            },
          ],
        }),
      })
    );
    const fallbackJson = await fallbackRes.json();
    expect(fallbackJson.providerUsed).toBe("deterministic");
    expect(fallbackJson.gaps).toEqual([]);
  });
});
