import { normalizeTitle, tokenJaccard } from "@/lib/deduplication";
import { loadSavedDemo } from "@/lib/demos";
import { normalizeDoi } from "@/lib/providers/openalex";
import { tokenize } from "@/lib/query/parser";
import type { ParsedReference } from "@/lib/bibliography/parser";
import type { ResolvedCandidate, ResolvedReferenceItem } from "@/lib/bibliography/types";

function pubToCandidate(
  pub: {
    providerIds: string[];
    doi: string | null;
    title: string;
    year: number | null;
    authors: string[];
    venue: string | null;
    concepts: string[];
  },
  titleSimilarity: number,
  matchReason: string
): ResolvedCandidate {
  return {
    workId: pub.providerIds[0],
    doi: pub.doi,
    title: pub.title,
    year: pub.year,
    authors: pub.authors.slice(0, 6),
    venue: pub.venue,
    concepts: pub.concepts.slice(0, 6),
    titleSimilarity: Number(titleSimilarity.toFixed(3)),
    matchReason,
  };
}

/**
 * Resolves parsed references strictly against local saved CC0 OpenAlex demo metadata
 * (zero network requests; suitable for offline mode and BLINDSPOT_DEMO_ONLY=1).
 */
export function resolveAgainstLocalCatalog(
  refs: ParsedReference[],
  demoSlug = "sleep-academic"
): ResolvedReferenceItem[] {
  const demo = loadSavedDemo(demoSlug);
  const pool = demo?.publications ?? [];

  const byDoi = new Map<string, (typeof pool)[number]>();
  const byWorkId = new Map<string, (typeof pool)[number]>();
  for (const p of pool) {
    const d = normalizeDoi(p.doi);
    if (d) byDoi.set(d, p);
    for (const id of p.providerIds) byWorkId.set(id.toUpperCase(), p);
  }

  return refs.map((ref): ResolvedReferenceItem => {
    if (ref.duplicateOfLocalId) {
      return {
        localId: ref.localId,
        inputDoi: ref.doi,
        inputOpenAlexId: ref.openAlexId,
        inputTitle: ref.title,
        inputYear: ref.year,
        sourceFormat: ref.sourceFormat,
        status: "duplicate",
        selectedWorkId: null,
        matchMethod: "none",
        selected: null,
        candidates: [],
        duplicateOfLocalId: ref.duplicateOfLocalId,
        note: "Duplicate of an earlier imported reference.",
      };
    }

    if (ref.openAlexId && byWorkId.has(ref.openAlexId.toUpperCase())) {
      const hit = byWorkId.get(ref.openAlexId.toUpperCase())!;
      const cand = pubToCandidate(hit, 1, "Exact OpenAlex Work ID match in saved snapshot");
      return {
        localId: ref.localId,
        inputDoi: ref.doi,
        inputOpenAlexId: ref.openAlexId,
        inputTitle: ref.title,
        inputYear: ref.year,
        sourceFormat: ref.sourceFormat,
        status: "matched",
        selectedWorkId: cand.workId,
        matchMethod: "exact_openalex_id",
        selected: cand,
        candidates: [cand],
        note: "Verified exact OpenAlex ID match (offline saved catalog).",
      };
    }

    if (ref.doi && byDoi.has(ref.doi.toLowerCase())) {
      const hit = byDoi.get(ref.doi.toLowerCase())!;
      const cand = pubToCandidate(hit, 1, "Exact DOI match in saved snapshot");
      return {
        localId: ref.localId,
        inputDoi: ref.doi,
        inputOpenAlexId: ref.openAlexId,
        inputTitle: ref.title,
        inputYear: ref.year,
        sourceFormat: ref.sourceFormat,
        status: "matched",
        selectedWorkId: cand.workId,
        matchMethod: "exact_doi",
        selected: cand,
        candidates: [cand],
        note: "Verified exact DOI match (offline saved catalog).",
      };
    }

    if (ref.title) {
      const normIn = normalizeTitle(ref.title);
      const tokIn = tokenize(ref.title, true);
      const scored = pool
        .map((p) => {
          const exact = normalizeTitle(p.title) === normIn;
          const sim = exact ? 1 : tokenJaccard(tokIn, tokenize(p.title, true));
          const yearOk = ref.year === null || p.year === null || Math.abs(ref.year - p.year) <= 1;
          return { p, exact, sim, yearOk };
        })
        .filter((x) => x.exact || x.sim >= 0.45)
        .sort((a, b) => b.sim - a.sim)
        .slice(0, 3);

      if (scored.length === 1 && (scored[0].exact || scored[0].sim >= 0.9) && scored[0].yearOk) {
        const cand = pubToCandidate(scored[0].p, scored[0].sim, "Exact title + compatible year match");
        return {
          localId: ref.localId,
          inputDoi: ref.doi,
          inputOpenAlexId: ref.openAlexId,
          inputTitle: ref.title,
          inputYear: ref.year,
          sourceFormat: ref.sourceFormat,
          status: "matched",
          selectedWorkId: cand.workId,
          matchMethod: "exact_title_year",
          selected: cand,
          candidates: [cand],
          note: "Matched deterministically by title and year (offline saved catalog).",
        };
      }

      if (scored.length > 0) {
        return {
          localId: ref.localId,
          inputDoi: ref.doi,
          inputOpenAlexId: ref.openAlexId,
          inputTitle: ref.title,
          inputYear: ref.year,
          sourceFormat: ref.sourceFormat,
          status: "ambiguous",
          selectedWorkId: null,
          matchMethod: "none",
          selected: null,
          candidates: scored.map((s) =>
            pubToCandidate(
              s.p,
              s.sim,
              `Title similarity ${Math.round(s.sim * 100)}%${s.yearOk ? "" : " (year mismatch)"}`
            )
          ),
          note: "Multiple or partial title matches found — please confirm or skip. Blindspot never substitutes uncertain matches silently.",
        };
      }
    }

    return {
      localId: ref.localId,
      inputDoi: ref.doi,
      inputOpenAlexId: ref.openAlexId,
      inputTitle: ref.title,
      inputYear: ref.year,
      sourceFormat: ref.sourceFormat,
      status: "unmatched",
      selectedWorkId: null,
      matchMethod: "none",
      selected: null,
      candidates: [],
      note: "Not found in the offline saved catalog.",
    };
  });
}
