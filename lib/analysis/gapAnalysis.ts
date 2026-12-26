/**
 * Evidence-backed terminology gap analysis, perspective gap analysis,
 * and missing-paper diagnostics.
 *
 * Explicitly separates:
 *   - verified_observation
 *   - deterministic_calculation
 *   - experimentally_supported
 *   - ai_hypothesis
 *   - insufficient_evidence
 */
import type { ResolvedReferenceItem } from "@/lib/bibliography/types";
import { extractConcepts, tokenize } from "@/lib/query/parser";
import type { AnalysisResult, RetrievalSnapshot } from "@/lib/types";
import { ranking } from "@/lib/analysis/stress";

export type EpistemicStatus =
  | "verified_observation"
  | "deterministic_calculation"
  | "experimentally_supported"
  | "ai_hypothesis"
  | "insufficient_evidence";

export interface TerminologyGap {
  id: string;
  term: string;
  documentCount: number;
  totalResolved: number;
  evidenceWorkIds: string[];
  suggestedQuery: string;
  epistemicStatus: EpistemicStatus;
  explanation: string;
  changesScope: boolean;
}

export interface PerspectiveGap {
  id: string;
  dimension: "methodology" | "population" | "measurement" | "disciplinary" | "confounder";
  term: string;
  epistemicStatus: EpistemicStatus;
  source: "deterministic" | "gemini";
  explanation: string;
  evidenceWorkIds: string[];
  suggestedQuery: string;
  changesScope: boolean;
}

export type MissingCauseCode =
  | "in_other_variation"
  | "missing_query_concept"
  | "date_filter_exclusion"
  | "unindexed_or_unmatched"
  | "possible_ranking_displacement";

export interface MissingPaperDiagnostic {
  localId: string;
  workId: string | null;
  doi: string | null;
  title: string;
  year: number | null;
  baselineRank: number | null;
  otherVariationHits: Array<{ mutationId: string; label: string; rank: number }>;
  causeCode: MissingCauseCode;
  epistemicStatus: EpistemicStatus;
  summary: string;
  suggestedAction: string;
  missingTokens: string[];
}

export interface BibliographyGapReport {
  baselineQuery: string;
  resolvedCount: number;
  inBaselineCount: number;
  missingFromBaselineCount: number;
  terminologyGaps: TerminologyGap[];
  perspectiveGaps: PerspectiveGap[];
  missingDiagnostics: MissingPaperDiagnostic[];
  disclosures: string[];
}

const GENERIC_CONCEPTS = new Set([
  "psychology", "medicine", "science", "engineering", "biology", "physics", "chemistry",
  "mathematics", "education", "sociology", "economics", "computer science", "human",
  "health", "clinical", "article", "study", "studies", "research", "analysis", "results",
  "students", "student", "university", "college", "school", "effect", "effects", "impact",
  "relationship", "performance", "level", "levels", "factor", "factors", "review",
  "period", "quality", "evidence", "outcome", "outcomes", "association", "sample",
  "data", "method", "methods", "paper", "papers", "group", "groups", "model", "models",
  "score", "scores", "rate", "rates", "role", "time", "among", "during", "between",
]);

function normalizeWordSet(text: string): Set<string> {
  return new Set(tokenize(text, true));
}

/**
 * Deterministic gap analysis grounded strictly in resolved OpenAlex catalog metadata
 * (titles + OpenAlex concept tags) compared against the active baseline search.
 */
export function computeDeterministicGapReport(
  baselineQuery: string,
  resolvedItems: ResolvedReferenceItem[],
  analysis: AnalysisResult | null,
  baselineSnapshot?: RetrievalSnapshot | null
): BibliographyGapReport {
  const matched = resolvedItems.filter(
    (r) => r.status === "matched" && r.selected && r.selectedWorkId
  );

  const baselineTokens = normalizeWordSet(baselineQuery);
  const baselineConcepts = extractConcepts(baselineQuery);
  const coreTerms = baselineConcepts.map((c) => c.term);

  // Locate baseline ranked hits if an analysis exists
  const baseSnap =
    baselineSnapshot ??
    analysis?.snapshots.find(
      (s) => s.mutationId === "mut_baseline" && (s.status === "ok" || s.status === "cached")
    ) ??
    null;
  const baseHits = analysis && baseSnap ? ranking(analysis, baseSnap) : [];

  const otherSnaps =
    analysis?.snapshots.filter(
      (s) => s.mutationId !== "mut_baseline" && (s.status === "ok" || s.status === "cached")
    ) ?? [];

  // 1. Terminology gaps: terms appearing in resolved imported titles/concepts that are ABSENT from baseline query
  const termToWorks = new Map<string, Set<string>>();
  for (const item of matched) {
    const sel = item.selected!;
    const candidates = [
      ...sel.concepts.map((c) => c.toLowerCase().trim()),
      ...tokenize(sel.title, true).filter((t) => t.length >= 5),
    ];
    for (const rawTerm of candidates) {
      if (rawTerm.length < 4 || GENERIC_CONCEPTS.has(rawTerm)) continue;
      // Exclude noisy OpenAlex parenthetical disambiguation tags (e.g., "sleep (system call)", "stress (linguistics)")
      if (/\([^)]+\)/.test(rawTerm)) continue;
      const tWords = tokenize(rawTerm, true);
      if (tWords.length === 0 || tWords.every((w) => baselineTokens.has(w))) continue;
      if (tWords.length === 1 && baselineTokens.has(tWords[0])) continue;
      const set = termToWorks.get(rawTerm) ?? new Set<string>();
      set.add(sel.workId);
      termToWorks.set(rawTerm, set);
    }
  }

  const terminologyGaps: TerminologyGap[] = [...termToWorks.entries()]
    .filter(([, workSet]) => workSet.size >= Math.min(2, Math.max(1, matched.length)))
    .sort((a, b) => {
      if (b[1].size !== a[1].size) return b[1].size - a[1].size;
      // Prefer multi-word academic concepts slightly on ties
      const aPhrase = a[0].includes(" ") ? 1 : 0;
      const bPhrase = b[0].includes(" ") ? 1 : 0;
      return bPhrase - aPhrase;
    })
    .slice(0, 8)
    .map(([term, workSet]) => ({
      id: `tgap_${term.replace(/[^a-z0-9]+/g, "_")}`,
      term,
      documentCount: workSet.size,
      totalResolved: matched.length,
      evidenceWorkIds: [...workSet],
      suggestedQuery: [...coreTerms.slice(0, 4), term].join(" "),
      epistemicStatus: "deterministic_calculation",
      explanation: `Appears in titles or OpenAlex concepts of ${workSet.size} of ${matched.length} resolved imported references, but is absent from your current query.`,
      changesScope: true,
    }));

  // 2. Deterministic perspective gaps (grounded in observed population/method keywords in imported works)
  const perspectivePatterns: Array<{
    dimension: PerspectiveGap["dimension"];
    term: string;
    regex: RegExp;
    explanation: string;
  }> = [
    {
      dimension: "population",
      term: "adolescents",
      regex: /\b(adolescent|adolescents|high school|teenager|teenagers|youth)\b/i,
      explanation: "Some imported papers study adolescents rather than college/university samples — check whether your query should specify or broaden the population.",
    },
    {
      dimension: "population",
      term: "medical students",
      regex: /\b(medical student|medical students|nursing student|nursing students)\b/i,
      explanation: "Health-professions cohorts appear in your bibliography; results may not generalize identically across general undergraduates.",
    },
    {
      dimension: "methodology",
      term: "longitudinal",
      regex: /\b(longitudinal|cohort|prospective|follow-up)\b/i,
      explanation: "Observational cross-sectional surveys often dominate top search results; adding longitudinal phrasing checks temporal designs.",
    },
    {
      dimension: "confounder",
      term: "stress",
      regex: /\b(stress|anxiety|depression|burnout|distress)\b/i,
      explanation: "Psychological stress/distress co-occurs in your bibliography titles and may act as a confounder or competing explanation.",
    },
    {
      dimension: "measurement",
      term: "cognitive performance",
      regex: /\b(cognitive|memory|attention|executive function|gpa|grade point)\b/i,
      explanation: "Your bibliography uses specific cognitive/outcome measures beyond your baseline phrasing.",
    },
    {
      dimension: "disciplinary",
      term: "systematic review",
      regex: /\b(systematic review|meta-analysis|scoping review)\b/i,
      explanation: "Synthesis studies appear in your bibliography; checking review terminology can help locate existing evidence summaries.",
    },
  ];

  const perspectiveGaps: PerspectiveGap[] = [];
  for (const pat of perspectivePatterns) {
    if (baselineQuery.toLowerCase().includes(pat.term)) continue;
    const hitIds = matched
      .filter((m) => pat.regex.test(m.selected!.title) || m.selected!.concepts.some((c) => pat.regex.test(c)))
      .map((m) => m.selected!.workId);
    if (hitIds.length === 0) continue;
    perspectiveGaps.push({
      id: `pgap_${pat.dimension}_${pat.term.replace(/\s+/g, "_")}`,
      dimension: pat.dimension,
      term: pat.term,
      epistemicStatus: "verified_observation",
      source: "deterministic",
      explanation: `${pat.explanation} Observed in ${hitIds.length} imported reference(s).`,
      evidenceWorkIds: hitIds,
      suggestedQuery: [...coreTerms.slice(0, 4), pat.term].join(" "),
      changesScope: true,
    });
  }

  // 3. Missing-paper diagnostics
  const missingDiagnostics: MissingPaperDiagnostic[] = [];
  let inBaselineCount = 0;

  for (const item of resolvedItems) {
    if (item.status === "duplicate") continue;

    if (item.status !== "matched" || !item.selected) {
      missingDiagnostics.push({
        localId: item.localId,
        workId: item.selectedWorkId,
        doi: item.inputDoi,
        title: item.inputTitle ?? item.inputDoi ?? item.inputOpenAlexId ?? "Untitled reference",
        year: item.inputYear,
        baselineRank: null,
        otherVariationHits: [],
        causeCode: "unindexed_or_unmatched",
        epistemicStatus: "insufficient_evidence",
        summary:
          item.status === "ambiguous"
            ? "Match is ambiguous — confirm the correct OpenAlex record before diagnosing search presence."
            : "Could not resolve this reference cleanly to an OpenAlex work ID.",
        suggestedAction:
          item.status === "ambiguous"
            ? "Review candidates below and confirm or skip."
            : "Verify the DOI/title spelling or check if the publication is indexed outside OpenAlex (e.g., Paywalled book/thesis).",
        missingTokens: [],
      });
      continue;
    }

    const sel = item.selected;
    const baseHit = baseHits.find(
      (h) =>
        h.work.toUpperCase() === sel.workId.toUpperCase() ||
        (sel.doi && h.doi?.toLowerCase() === sel.doi.toLowerCase())
    );

    if (baseHit) {
      inBaselineCount++;
      continue;
    }

    // Check presence across tested variations
    const otherVariationHits: MissingPaperDiagnostic["otherVariationHits"] = [];
    if (analysis) {
      for (const snap of otherSnaps) {
        const hit = ranking(analysis, snap).find(
          (h) =>
            h.work.toUpperCase() === sel.workId.toUpperCase() ||
            (sel.doi && h.doi?.toLowerCase() === sel.doi.toLowerCase())
        );
        if (hit) {
          const mut = analysis.mutations.find((m) => m.id === snap.mutationId);
          otherVariationHits.push({
            mutationId: snap.mutationId,
            label: mut?.shortLabel ?? snap.executedQuery,
            rank: hit.rank,
          });
        }
      }
    }

    // Check active year filter
    const yf = analysis?.researchQuery.yearFrom;
    const yt = analysis?.researchQuery.yearTo;
    const outOfDateRange =
      sel.year !== null && ((yf !== undefined && sel.year < yf) || (yt !== undefined && sel.year > yt));

    // Check which baseline query tokens are absent from the paper title + concepts
    const paperTextTokens = normalizeWordSet(`${sel.title} ${sel.concepts.join(" ")}`);
    const missingTokens = [...baselineTokens].filter((t) => t.length >= 3 && !paperTextTokens.has(t));

    if (outOfDateRange) {
      missingDiagnostics.push({
        localId: item.localId,
        workId: sel.workId,
        doi: sel.doi,
        title: sel.title,
        year: sel.year,
        baselineRank: null,
        otherVariationHits,
        causeCode: "date_filter_exclusion",
        epistemicStatus: "verified_observation",
        summary: `Publication year (${sel.year}) falls outside the active filter (${yf ?? "any"}–${yt ?? "any"}).`,
        suggestedAction: "Widen the publication year range to include this study.",
        missingTokens,
      });
    } else if (otherVariationHits.length > 0) {
      missingDiagnostics.push({
        localId: item.localId,
        workId: sel.workId,
        doi: sel.doi,
        title: sel.title,
        year: sel.year,
        baselineRank: null,
        otherVariationHits,
        causeCode: "in_other_variation",
        epistemicStatus: "verified_observation",
        summary: `Absent from baseline top ${analysis?.researchQuery.resultsPerQuery ?? 20}, but verified at rank #${otherVariationHits[0].rank} in "${otherVariationHits[0].label}".`,
        suggestedAction: `Inspect "${otherVariationHits[0].label}" on the Evidence Map or test a revised query incorporating its phrasing.`,
        missingTokens,
      });
    } else if (missingTokens.length > 0) {
      missingDiagnostics.push({
        localId: item.localId,
        workId: sel.workId,
        doi: sel.doi,
        title: sel.title,
        year: sel.year,
        baselineRank: null,
        otherVariationHits: [],
        causeCode: "missing_query_concept",
        epistemicStatus: "deterministic_calculation",
        summary: `Title and OpenAlex concepts omit baseline token(s): ${missingTokens.join(", ")}. Possible vocabulary mismatch or scope difference.`,
        suggestedAction: "Check terminology gaps above or test an alternate synonym / broader query.",
        missingTokens,
      });
    } else {
      missingDiagnostics.push({
        localId: item.localId,
        workId: sel.workId,
        doi: sel.doi,
        title: sel.title,
        year: sel.year,
        baselineRank: null,
        otherVariationHits: [],
        causeCode: "possible_ranking_displacement",
        epistemicStatus: "insufficient_evidence",
        summary:
          "All baseline query tokens appear in the title/concepts, yet it was outside the baseline top results. Likely ranked lower — run a deeper-window check to verify.",
        suggestedAction: "Use 'Check top 40' in live mode to test whether it appears below rank 20.",
        missingTokens: [],
      });
    }
  }

  return {
    baselineQuery,
    resolvedCount: matched.length,
    inBaselineCount,
    missingFromBaselineCount: Math.max(0, matched.length - inBaselineCount),
    terminologyGaps,
    perspectiveGaps,
    missingDiagnostics,
    disclosures: [
      "Deterministic gap counts derive strictly from resolved OpenAlex catalog titles and concept tags (no third-party abstracts sent to AI).",
      "Recovering imported references measures consistency with your supplied list — it does NOT prove broader completeness across the literature.",
      "Optional AI hypotheses are labeled explicitly and never fabricate citations or scientific conclusions.",
    ],
  };
}
