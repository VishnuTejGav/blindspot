import { tokenize } from "@/lib/query/parser";
import type { Publication, RelevanceAssessment, ResearchConcept, SearchMutation } from "@/lib/types";

export const RELEVANCE_THRESHOLD = 0.55;

/**
 * Transparent, reproducible BM25 + concept coverage + title-boost relevance scorer.
 * Clearly discloses that lexical relevance does NOT imply scientific quality or validity.
 */
export function scorePublicationsRelevance(
  publications: Publication[],
  question: string,
  concepts: ResearchConcept[],
  mutations: SearchMutation[]
): Publication[] {
  if (publications.length === 0) return publications;

  const queryTokens = Array.from(new Set(tokenize(question, true)));
  const altTermsSet = new Set<string>();
  for (const m of mutations) {
    for (const term of m.addedTerms) {
      for (const tok of tokenize(term, true)) {
        if (!queryTokens.includes(tok)) {
          altTermsSet.add(tok);
        }
      }
    }
  }

  const N = publications.length;
  const k1 = 1.5;
  const b = 0.75;

  // Build tokenized document representations
  const docs = publications.map((pub) => {
    const titleTokens = tokenize(pub.title, true);
    const abstractTokens = tokenize(pub.abstract ?? "", true);
    const conceptTokens = tokenize(pub.concepts.join(" "), true);
    // Weight title higher via controlled field duplication (2x)
    const combined = [...titleTokens, ...titleTokens, ...abstractTokens, ...conceptTokens];
    const tf = new Map<string, number>();
    for (const t of combined) {
      tf.set(t, (tf.get(t) ?? 0) + 1);
    }
    return {
      pub,
      titleText: pub.title.toLowerCase(),
      abstractText: (pub.abstract ?? "").toLowerCase(),
      titleTokens: new Set(titleTokens),
      allTokens: tf,
      length: combined.length,
    };
  });

  const avgdl = docs.reduce((sum, d) => sum + d.length, 0) / Math.max(1, N);

  // Document frequencies for BM25 IDF
  const df = new Map<string, number>();
  for (const token of queryTokens) {
    let count = 0;
    for (const d of docs) {
      if (d.allTokens.has(token)) count++;
    }
    df.set(token, count);
  }

  const rawScores = docs.map((d) => {
    let bm25 = 0;
    const matchedTerms: string[] = [];
    let titleMatchCount = 0;

    for (const token of queryTokens) {
      const freq = d.allTokens.get(token) ?? 0;
      if (freq > 0) {
        matchedTerms.push(token);
        if (d.titleTokens.has(token)) titleMatchCount++;
        const docFreq = df.get(token) ?? 0;
        const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
        const denom = freq + k1 * (1 - b + (b * d.length) / Math.max(1, avgdl));
        bm25 += idf * ((freq * (k1 + 1)) / denom);
      }
    }

    // Concept-level match (checks exact multi-word phrase or >=50% tokens)
    let conceptHits = 0;
    for (const concept of concepts) {
      const norm = concept.normalized;
      if (d.titleText.includes(norm) || d.abstractText.includes(norm)) {
        conceptHits += 1;
      } else {
        const cTokens = tokenize(norm, true);
        if (cTokens.length > 0) {
          const hits = cTokens.filter((t) => d.allTokens.has(t)).length;
          conceptHits += hits / cTokens.length >= 0.5 ? 0.55 : 0;
        }
      }
    }
    const conceptCoverage = concepts.length === 0 ? 0 : Math.min(1, conceptHits / concepts.length);

    const matchedAlternativeTerms: string[] = [];
    for (const alt of altTermsSet) {
      if (d.allTokens.has(alt)) {
        matchedAlternativeTerms.push(alt);
      }
    }

    return {
      d,
      bm25,
      conceptCoverage,
      titleMatchCount,
      matchedTerms,
      matchedAlternativeTerms: matchedAlternativeTerms.slice(0, 8),
    };
  });

  const maxBm25 = Math.max(0.001, ...rawScores.map((r) => r.bm25));

  return rawScores.map(({ d, bm25, conceptCoverage, titleMatchCount, matchedTerms, matchedAlternativeTerms }) => {
    const bm25Norm = Math.min(1, bm25 / maxBm25);
    const titleRatio = queryTokens.length === 0 ? 0 : titleMatchCount / queryTokens.length;
    const altBoost = Math.min(0.10, matchedAlternativeTerms.length * 0.025);

    // Weighted linear combination anchored to deterministic components
    const score = Math.min(
      1,
      Math.max(0, Number((0.46 * bm25Norm + 0.30 * conceptCoverage + 0.14 * titleRatio + altBoost).toFixed(4)))
    );

    const excerpt = buildHighlightExcerpt(
      d.pub.abstract,
      d.pub.title,
      [...matchedTerms, ...matchedAlternativeTerms]
    );

    const assessment: RelevanceAssessment = {
      score,
      bm25Raw: Number(bm25.toFixed(4)),
      conceptCoverage: Number(conceptCoverage.toFixed(4)),
      titleMatchCount,
      matchedTerms,
      matchedAlternativeTerms,
      excerpt,
      isPotentiallyRelevant: score >= RELEVANCE_THRESHOLD,
      thresholdUsed: RELEVANCE_THRESHOLD,
      method: "bm25_concept_v1",
      note: "Estimated lexical relevance to your query using BM25 + concept overlap. Does not assess study quality, rigor, or validity.",
    };

    return {
      ...d.pub,
      relevance: assessment,
    };
  });
}

function buildHighlightExcerpt(
  abstract: string | null,
  title: string,
  terms: string[]
): string {
  const text = abstract && abstract.length > 0 ? abstract : title;
  if (!text) return "";
  if (text.length <= 210) return text;

  const lower = text.toLowerCase();
  let bestPos = 0;
  for (const term of terms) {
    const pos = lower.indexOf(term.toLowerCase());
    if (pos !== -1) {
      bestPos = Math.max(0, pos - 60);
      break;
    }
  }
  const slice = text.slice(bestPos, bestPos + 210).trim();
  return `${bestPos > 0 ? "…" : ""}${slice}${bestPos + 210 < text.length ? "…" : ""}`;
}
