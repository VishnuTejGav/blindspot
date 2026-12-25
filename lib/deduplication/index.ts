import { normalizeDoi } from "@/lib/providers/openalex";
import { normalizeText, stableId, tokenize } from "@/lib/query/parser";
import type { Publication, PublicationProvenance, RawPublication } from "@/lib/types";

/**
 * Conservative title normalization for duplicate checks.
 */
export function normalizeTitle(title: string): string {
  return normalizeText(title)
    .replace(/\b(the|a|an)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenJaccard(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function yearsCompatible(yearA: number | null, yearB: number | null): boolean {
  if (yearA === null || yearB === null) return false;
  // Allow +/-1 year for preprint/published overlap only when titles match strongly
  return Math.abs(yearA - yearB) <= 1;
}

function mergePublicationMetadata(existing: Publication, incoming: RawPublication, method: Publication["dedupeMethod"]): void {
  if (!existing.providerIds.includes(incoming.providerId)) {
    existing.providerIds.push(incoming.providerId);
  }
  if (!existing.retrievedBy.includes(incoming.mutationId)) {
    existing.retrievedBy.push(incoming.mutationId);
  }
  const alreadyHasProv = existing.provenance.some(
    (p) => p.mutationId === incoming.mutationId && p.provider === incoming.provider && p.providerId === incoming.providerId && p.rank === incoming.queryRank
  );
  if (!alreadyHasProv) {
    existing.provenance.push({
      mutationId: incoming.mutationId,
      provider: incoming.provider,
      executedQuery: incoming.executedQuery,
      providerId: incoming.providerId,
      rank: incoming.queryRank,
      retrievedAt: incoming.retrievalTimestamp,
    });
  }

  // Fill missing metadata conservatively
  if (!existing.doi && incoming.doi) existing.doi = normalizeDoi(incoming.doi);
  if (!existing.abstract && incoming.abstract) existing.abstract = incoming.abstract;
  if (!existing.venue && incoming.venue) existing.venue = incoming.venue;
  if (existing.authors.length === 0 && incoming.authors.length > 0) existing.authors = incoming.authors;
  if (existing.year === null && incoming.year !== null) existing.year = incoming.year;
  if ((existing.citationCount ?? -1) < (incoming.citationCount ?? -1)) {
    existing.citationCount = incoming.citationCount;
  }
  if (!existing.openAccess.isOa && incoming.openAccess.isOa) {
    existing.openAccess = incoming.openAccess;
  }
  if (existing.dedupeMethod === "canonical") {
    existing.dedupeMethod = method;
  }
}

/**
 * Deduplicates raw publications across multiple search variations using a
 * deterministic 4-stage pipeline that preserves complete provenance:
 *   1. Normalized DOI
 *   2. Stable provider identifier (e.g., OpenAlex W-ID)
 *   3. Exact normalized title + compatible publication year
 *   4. Conservative fuzzy title token Jaccard >= 0.90 + same/adjacent year + shared first author
 */
export function deduplicatePublications(
  rawPublications: RawPublication[],
  baselineMutationId: string
): Publication[] {
  const canonical: Publication[] = [];
  const doiIndex = new Map<string, Publication>();
  const providerIdIndex = new Map<string, Publication>();
  const normTitleIndex = new Map<string, Publication[]>();

  const defaultRelevance = {
    score: 0,
    bm25Raw: 0,
    conceptCoverage: 0,
    titleMatchCount: 0,
    matchedTerms: [] as string[],
    matchedAlternativeTerms: [] as string[],
    excerpt: "",
    isPotentiallyRelevant: false,
    thresholdUsed: 0.55,
    method: "bm25_concept_v1" as const,
    note: "Estimated lexical relevance only; does not establish scientific quality or credibility.",
  };

  for (const raw of rawPublications) {
    const cleanDoi = normalizeDoi(raw.doi);
    const normTitle = normalizeTitle(raw.title);
    const titleTokens = tokenize(raw.title, true);

    let matched: Publication | null = null;
    let method: Publication["dedupeMethod"] = "canonical";

    // Stage 1: Normalized DOI
    if (cleanDoi && doiIndex.has(cleanDoi)) {
      matched = doiIndex.get(cleanDoi)!;
      method = "doi";
    }

    // Stage 2: Stable provider ID
    if (!matched && providerIdIndex.has(`${raw.provider}:${raw.providerId}`)) {
      matched = providerIdIndex.get(`${raw.provider}:${raw.providerId}`)!;
      method = "provider_id";
    }

    // Stage 3: Exact normalized title + compatible year (skip very short titles and distinct DOIs)
    if (!matched && normTitle.length >= 24 && normTitleIndex.has(normTitle)) {
      const candidates = normTitleIndex.get(normTitle)!;
      const candidate = candidates.find(
        (c) => !!raw.authors[0] && raw.authors[0].toLowerCase() === c.authors[0]?.toLowerCase() && yearsCompatible(c.year, raw.year) && !(cleanDoi && c.doi && cleanDoi !== c.doi)
      );
      if (candidate) {
        matched = candidate;
        method = "normalized_title";
      }
    }

    // Stage 4: Conservative fuzzy title matching (requires same/adjacent year AND >=0.90 Jaccard
    // AND matching first author surname if both have authors, preventing preprint/part-II collisions)
    if (!matched && titleTokens.length >= 5) {
      const incomingFirstAuthor = raw.authors[0]?.toLowerCase().split(/\s+/).pop() ?? "";
      for (const candidate of canonical) {
        if (!yearsCompatible(candidate.year, raw.year)) continue;
        // Avoid merging if both have distinct DOIs
        if (cleanDoi && candidate.doi && cleanDoi !== candidate.doi) continue;
        const candTokens = tokenize(candidate.title, true);
        if (candTokens.length < 5) continue;
        if (tokenJaccard(titleTokens, candTokens) >= 0.90) {
          const candFirstAuthor = candidate.authors[0]?.toLowerCase().split(/\s+/).pop() ?? "";
          if (!incomingFirstAuthor || !candFirstAuthor || incomingFirstAuthor !== candFirstAuthor) {
            continue;
          }
          matched = candidate;
          method = "fuzzy_title";
          break;
        }
      }
    }

    if (matched) {
      mergePublicationMetadata(matched, raw, method);
      if (cleanDoi && !doiIndex.has(cleanDoi)) doiIndex.set(cleanDoi, matched);
      if (!providerIdIndex.has(`${raw.provider}:${raw.providerId}`)) {
        providerIdIndex.set(`${raw.provider}:${raw.providerId}`, matched);
      }
      if (raw.mutationId === baselineMutationId) {
        matched.inBaseline = true;
      }
      continue;
    }

    const prov: PublicationProvenance = {
      mutationId: raw.mutationId,
      provider: raw.provider,
      executedQuery: raw.executedQuery,
      providerId: raw.providerId,
      rank: raw.queryRank,
      retrievedAt: raw.retrievalTimestamp,
    };

    const pub: Publication = {
      id: cleanDoi ? stableId("pub", `doi:${cleanDoi}`) : stableId("pub", `${raw.provider}:${raw.providerId}`),
      provider: raw.provider,
      providerIds: [raw.providerId],
      doi: cleanDoi,
      title: raw.title,
      authors: [...raw.authors],
      year: raw.year,
      venue: raw.venue,
      abstract: raw.abstract,
      citationCount: raw.citationCount,
      url: raw.url,
      openAccess: { ...raw.openAccess },
      concepts: [...raw.concepts],
      retrievedBy: [raw.mutationId],
      provenance: [prov],
      dedupeMethod: "canonical",
      inBaseline: raw.mutationId === baselineMutationId,
      relevance: { ...defaultRelevance },
    };

    canonical.push(pub);
    if (cleanDoi) doiIndex.set(cleanDoi, pub);
    providerIdIndex.set(`${raw.provider}:${raw.providerId}`, pub);
    if (normTitle.length >= 24) {
      const list = normTitleIndex.get(normTitle) ?? [];
      list.push(pub);
      normTitleIndex.set(normTitle, list);
    }
  }

  return canonical;
}
