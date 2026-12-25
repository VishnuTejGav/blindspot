import { formatBooleanDisplayQuery, formatOpenAlexSearchQuery, stableId } from "@/lib/query/parser";
import type {
  MutationType,
  ResearchConcept,
  SearchMutation,
  TerminologyCategory,
  TerminologySuggestion,
} from "@/lib/types";

function mapCategoryToMutationType(category: TerminologyCategory): MutationType {
  switch (category) {
    case "synonym":
      return "synonym_substitution";
    case "academic":
      return "academic_substitution";
    case "acronym_expansion":
      return "acronym_expansion";
    case "spelling":
      return "spelling_variant";
    case "broader":
      return "broader_concept";
    case "narrower":
      return "narrower_concept";
    case "related_disciplinary":
    case "observed_in_corpus":
    default:
      return "synonym_addition";
  }
}

function replaceConceptTerms(
  concepts: ResearchConcept[],
  originalTerm: string,
  replacementTerm: string
): { terms: string[]; replaced: boolean } {
  const target = originalTerm.toLowerCase().trim();
  const repWords = new Set(replacementTerm.toLowerCase().split(/\s+/).filter((w) => w.length >= 3));
  let replaced = false;
  const terms: string[] = [];

  for (const c of concepts) {
    if (!replaced && c.normalized === target) {
      replaced = true;
      terms.push(replacementTerm);
      continue;
    }
    // Round 2 fix: if a neighboring single-word concept is already absorbed inside the replacement phrase
    // (e.g., replacing "pricing" with "carbon tax" next to "carbon"), omit the redundant duplicate token.
    if (!c.normalized.includes(" ") && repWords.has(c.normalized)) {
      continue;
    }
    terms.push(c.term);
  }
  return { terms, replaced };
}

/**
 * Generates controlled, single-variable search mutations from the baseline query.
 * Caps the batch size (default 6 variations + 1 baseline = 7 queries total)
 * to prevent combinatorial explosion and respect academic API rate limits.
 */
export function generateSearchMutations(
  parentQueryId: string,
  baselineQuery: string,
  concepts: ResearchConcept[],
  suggestions: TerminologySuggestion[],
  maxVariations = 6
): SearchMutation[] {
  const baselineId = "mut_baseline";
  const baseTerms = concepts.slice(0, 6).map((c) => c.term);
  const effectiveBaseTerms = baseTerms.length > 0 ? baseTerms : [baselineQuery];

  const mutations: SearchMutation[] = [
    {
      id: baselineId,
      label: `Baseline: "${baselineQuery}"`,
      shortLabel: "Baseline query",
      type: "baseline",
      parentQueryId,
      executedQuery: baselineQuery,
      booleanDisplayQuery: formatBooleanDisplayQuery(effectiveBaseTerms.map((t) => [t])),
      addedTerms: [],
      removedTerms: [],
      changesScope: false,
      explanation: "Original baseline search built directly from your research question concepts.",
      source: "dictionary",
    },
  ];

  const seenQueries = new Set<string>([baselineQuery.toLowerCase().trim()]);

  const tryPush = (mut: SearchMutation): boolean => {
    const key = mut.executedQuery.toLowerCase().trim();
    if (!key || seenQueries.has(key)) return false;
    seenQueries.add(key);
    mutations.push(mut);
    return true;
  };

  // 1. Controlled single-variable substitutions / additions from terminology suggestions
  for (const sug of suggestions) {
    if (mutations.length - 1 >= maxVariations) break;
    if (!sug.accepted) continue;

    // A population or confounder is an added constraint, even when the model
    // calls it a narrower term for the original outcome.
    const perspective = sug.source === "gemini" && sug.perspectiveRole && sug.perspectiveRole !== "vocabulary";
    const mutationType = perspective ? "synonym_addition" : mapCategoryToMutationType(sug.category);
    const shouldSubstitute = !perspective && (
      sug.category === "synonym" ||
      sug.category === "academic" ||
      sug.category === "acronym_expansion" ||
      sug.category === "spelling" ||
      sug.category === "broader" ||
      sug.category === "narrower");

    let terms: string[] = [];
    let removedTerms: string[] = [];

    if (shouldSubstitute) {
      const sub = replaceConceptTerms(concepts.slice(0, 6), sug.originalTerm, sug.suggestedTerm);
      if (sub.replaced) {
        terms = sub.terms;
        removedTerms = [sug.originalTerm];
      } else {
        continue;
      }
    } else {
      // Keep all baseline concepts + discovered/related term for controlled expansion
      terms = [...effectiveBaseTerms, sug.suggestedTerm];
    }

    const executedQuery = formatOpenAlexSearchQuery(terms);
    const shortAction = shouldSubstitute ? `${sug.suggestedTerm}` : `+ ${sug.suggestedTerm}`;
    const label = shouldSubstitute
      ? `Replace "${sug.originalTerm}" → "${sug.suggestedTerm}"`
      : `Explore "${sug.suggestedTerm}"`;

    tryPush({
      id: stableId("mut", `${mutationType}:${executedQuery}`),
      label,
      shortLabel: shortAction,
      type: mutationType,
      perspectiveRole: sug.perspectiveRole,
      parentQueryId,
      executedQuery,
      booleanDisplayQuery: formatBooleanDisplayQuery(terms.map((t) => [t])),
      originalTerm: sug.originalTerm,
      addedTerms: [sug.suggestedTerm],
      removedTerms,
      changesScope: sug.changesScope || !shouldSubstitute || ["broader", "narrower"].includes(sug.category),
      explanation: sug.explanation,
      source: sug.source,
      suggestionId: sug.id,
    });
  }

  // 2. If fewer than 4 variations exist (e.g., niche topic), add a controlled term-removal broadening test
  if (mutations.length - 1 < Math.min(4, maxVariations) && effectiveBaseTerms.length >= 3) {
    const dropped = effectiveBaseTerms[effectiveBaseTerms.length - 1];
    const reduced = effectiveBaseTerms.slice(0, effectiveBaseTerms.length - 1);
    const executedQuery = formatOpenAlexSearchQuery(reduced);
    tryPush({
      id: stableId("mut", `remove:${executedQuery}`),
      label: `Remove constraint "${dropped}"`,
      shortLabel: `− ${dropped}`,
      type: "term_removal",
      parentQueryId,
      executedQuery,
      booleanDisplayQuery: formatBooleanDisplayQuery(reduced.map((t) => [t])),
      originalTerm: dropped,
      addedTerms: [],
      removedTerms: [dropped],
      changesScope: true,
      explanation: `Tests whether requiring "${dropped}" in the initial search filtered out relevant papers using different phrasing.`,
      source: "corpus_mining",
    });
  }

  return mutations;
}

/**
 * Builds a single user-requested custom term mutation to execute live against OpenAlex.
 */
export function buildCustomTermMutation(
  parentQueryId: string,
  concepts: ResearchConcept[],
  customTerm: string,
  replaceTerm?: string
): SearchMutation {
  const cleanCustom = customTerm.trim();
  const baseTerms = concepts.slice(0, 6).map((c) => c.term);
  let terms: string[];
  let removedTerms: string[] = [];

  if (replaceTerm) {
    const sub = replaceConceptTerms(concepts.slice(0, 6), replaceTerm, cleanCustom);
    terms = sub.replaced ? sub.terms : [...baseTerms, cleanCustom];
    removedTerms = sub.replaced ? [replaceTerm] : [];
  } else {
    terms = [...baseTerms, cleanCustom];
  }

  const executedQuery = formatOpenAlexSearchQuery(terms);
  return {
    id: stableId("mut", `custom:${executedQuery}:${Date.now()}`),
    label: replaceTerm ? `Replace "${replaceTerm}" → "${cleanCustom}"` : `Custom: "${cleanCustom}"`,
    shortLabel: cleanCustom,
    type: "custom_term",
    parentQueryId,
    executedQuery,
    booleanDisplayQuery: formatBooleanDisplayQuery(terms.map((t) => [t])),
    originalTerm: replaceTerm,
    addedTerms: [cleanCustom],
    removedTerms,
    changesScope: true,
    explanation: `User-added custom terminology test: "${cleanCustom}".`,
    source: "user",
  };
}
