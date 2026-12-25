import crypto from "crypto";
import type { ResearchConcept } from "@/lib/types";

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "by", "can", "could",
  "did", "do", "does", "doing", "during", "each", "for", "from", "had", "has", "have",
  "having", "how", "if", "in", "into", "is", "it", "its", "may", "might", "more", "most",
  "must", "not", "of", "on", "or", "other", "our", "out", "over", "should", "so", "some",
  "such", "than", "that", "the", "their", "them", "then", "there", "these", "they", "this",
  "those", "through", "to", "under", "up", "use", "used", "using", "very", "was", "we",
  "were", "what", "when", "where", "which", "while", "who", "whom", "why", "will", "with",
  "would", "you", "your", "affect", "affects", "effect", "effects", "impact", "impacts",
  "improve", "improves", "influence", "influences", "relationship", "between", "cause",
  "causes", "associated", "linked", "predict", "predicts", "help", "helps", "lead", "leads",
  "among", "within", "without", "study", "studies", "research", "evidence", "paper", "papers",
  "versus", "vs", "about", "against", "after", "before", "role", "play", "plays",
  // Round 2 fix: question action verbs & review meta-words that displace domain terms
  "increase", "increases", "increased", "increasing",
  "decrease", "decreases", "decreased", "decreasing",
  "reduce", "reduces", "reduced", "reducing",
  "lower", "lowers", "lowered", "raise", "raises", "raised",
  "alter", "alters", "altered", "change", "changes", "changed",
  "prevent", "prevents", "prevented", "preventing",
  "treat", "treats", "treating", "treatment", "compare", "compared", "comparing",
  "perform", "performs", "performed", "determine", "examine", "evaluate", "assess",
  "effectively", "effective", "effectiveness", "efficacy", "beyond", "whether",
  "systematic", "review", "meta-analysis", "meta", "scoping", "literature",
  "randomized", "randomised", "controlled", "trial", "trials", "cohort", "cross-sectional",
  "patients", "patient", "people", "persons", "based", "using", "different", "possible",
  "new", "over", "six", "two", "three", "years", "decades", "rate", "rates", "level", "levels",
]);

/**
 * Multi-word academic phrases detected verbatim before falling back to single tokens.
 */
const KNOWN_PHRASES = [
  "sleep deprivation",
  "sleep restriction",
  "sleep quality",
  "sleep duration",
  "insufficient sleep",
  "circadian rhythm",
  "academic performance",
  "academic achievement",
  "grade point average",
  "cognitive performance",
  "cognitive function",
  "working memory",
  "executive function",
  "creatine supplementation",
  "social media",
  "mental health",
  "depressive symptoms",
  "psychological distress",
  "well-being",
  "machine learning",
  "deep learning",
  "neural network",
  "bearing failure",
  "bearing failures",
  "fault diagnosis",
  "predictive maintenance",
  "anomaly detection",
  "remote learning",
  "online learning",
  "distance education",
  "student engagement",
  "learning outcomes",
  "college students",
  "university students",
  "higher education",
  "climate change",
  "carbon capture",
  "renewable energy",
  "microplastics",
  "antibiotic resistance",
  "antimicrobial resistance",
  "blood pressure",
  "cardiovascular disease",
  "public health",
  "large language models",
  "artificial intelligence",
  "natural language processing",
  "computer vision",
  "software engineering",
  "supply chain",
  "air quality",
  "urban heat",
  "food insecurity",
  "financial literacy",
  "attention deficit",
  "physical activity",
  "gut microbiome",
  "sleep hygiene",
  "screen time",
  "cybersecurity",
  "data privacy",
  "algorithmic bias",
  "quantum computing",
  "solar energy",
  "battery storage",
  "electric vehicles",
  "autonomous vehicles",
  "industrial equipment",
  "rotating machinery",
  "vibration analysis",
  "condition monitoring",
];

export function stableId(prefix: string, input: string): string {
  const hash = crypto.createHash("sha256").update(input.trim().toLowerCase()).digest("hex").slice(0, 10);
  return `${prefix}_${hash}`;
}

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[^a-z0-9\s\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenize(text: string, removeStopwords = true): string[] {
  const norm = normalizeText(text);
  if (!norm) return [];
  return norm
    .split(/\s+/)
    .map((t) => t.replace(/^-+|-+$/g, ""))
    .filter((t) => t.length >= 2 && (!removeStopwords || !STOPWORDS.has(t)));
}

export function sanitizeUserQuestion(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

/**
 * Extracts structured academic concepts (phrases, acronyms, significant tokens)
 * deterministically from a natural-language research question.
 */
export function extractConcepts(question: string): ResearchConcept[] {
  const cleaned = sanitizeUserQuestion(question);
  const lower = cleaned.toLowerCase();
  const concepts: ResearchConcept[] = [];
  const usedSpans: Array<[number, number]> = [];

  const overlaps = (start: number, end: number) =>
    usedSpans.some(([s, e]) => Math.max(s, start) < Math.min(e, end));

  // 1. Detect longest known multi-word phrases first
  const sortedPhrases = [...KNOWN_PHRASES].sort((a, b) => b.length - a.length);
  for (const phrase of sortedPhrases) {
    const idx = lower.indexOf(phrase);
    if (idx === -1) continue;
    const end = idx + phrase.length;
    const beforeOk = idx === 0 || !/[a-z0-9]/.test(lower[idx - 1]);
    const afterOk = end === lower.length || !/[a-z0-9]/.test(lower[end]);
    if (beforeOk && afterOk && !overlaps(idx, end)) {
      usedSpans.push([idx, end]);
      const originalSlice = cleaned.slice(idx, end);
      concepts.push({
        id: stableId("c", phrase),
        term: originalSlice.toLowerCase(),
        normalized: phrase,
        kind: "phrase",
        importance: 1.0,
      });
    }
  }

  // 2. Detect uppercase acronyms (2-6 chars) in non-covered spans
  const acronymRegex = /\b([A-Z]{2,6})\b/g;
  let match: RegExpExecArray | null;
  while ((match = acronymRegex.exec(cleaned)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (!overlaps(start, end) && !STOPWORDS.has(match[0].toLowerCase())) {
      usedSpans.push([start, end]);
      concepts.push({
        id: stableId("c", match[0].toLowerCase()),
        term: match[0],
        normalized: match[0].toLowerCase(),
        kind: "acronym",
        importance: 0.9,
      });
    }
  }

  // 3. Remaining non-stopword tokens (preserve order)
  const tokenRegex = /[A-Za-z0-9][A-Za-z0-9\-']*/g;
  const seen = new Set(concepts.map((c) => c.normalized));
  while ((match = tokenRegex.exec(cleaned)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (overlaps(start, end)) continue;
    const token = match[0].toLowerCase().replace(/^'+|'+$/g, "");
    if (token.length < 3 || STOPWORDS.has(token) || seen.has(token)) continue;
    seen.add(token);
    concepts.push({
      id: stableId("c", token),
      term: token,
      normalized: token,
      kind: "keyword",
      importance: 0.72,
    });
  }

  // If question had very few extracted concepts, keep non-trivial raw words
  if (concepts.length === 0) {
    for (const tok of tokenize(cleaned, false).slice(0, 5)) {
      if (seen.has(tok)) continue;
      seen.add(tok);
      concepts.push({
        id: stableId("c", tok),
        term: tok,
        normalized: tok,
        kind: "keyword",
        importance: 0.6,
      });
    }
  }

  return concepts.slice(0, 8);
}

/**
 * Formats an OpenAlex `search` query string while removing duplicate/overlapping tokens
 * (e.g. prevents "carbon carbon tax" or "automatic voter voter enrollment").
 */
export function formatOpenAlexSearchQuery(terms: string[]): string {
  const cleaned = terms
    .map((t) => sanitizeUserQuestion(t).replace(/[()"|?:[\]]/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);

  // Preserve phrase order while dropping tokens already emitted immediately or verbatim
  const emittedTokens: string[] = [];
  const seenExact = new Set<string>();
  const finalWords: string[] = [];

  for (const term of cleaned) {
    const key = term.toLowerCase();
    if (seenExact.has(key)) continue;
    seenExact.add(key);

    const words = term.split(/\s+/).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const wLow = w.toLowerCase();
      // Drop immediate repeat ("voter voter") or repeat of any already-emitted token in phrase
      const prevLow = emittedTokens[emittedTokens.length - 1];
      if (wLow === prevLow) continue;
      if (emittedTokens.includes(wLow)) continue;
      emittedTokens.push(wLow);
      finalWords.push(w);
    }
  }
  return finalWords.join(" ");
}

/**
 * Formats a human-readable, database-style Boolean query string (e.g., for PubMed/Scopus display).
 */
export function formatBooleanDisplayQuery(groups: string[][]): string {
  const nonEmpty = groups
    .map((group) => {
      const seen = new Set<string>();
      const uniq = group
        .map((t) => t.trim())
        .filter((t) => {
          const k = t.toLowerCase();
          if (!t || seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .map((t) => (t.includes(" ") ? `"${t}"` : t));
      if (uniq.length === 0) return "";
      if (uniq.length === 1) return uniq[0];
      return `(${uniq.join(" OR ")})`;
    })
    .filter(Boolean);
  return nonEmpty.join(" AND ");
}

/**
 * Builds the baseline OpenAlex query from extracted concepts.
 * Round 2: Keeps up to 6 high-signal concepts (phrases + acronyms + core domain nouns)
 * so critical constructs at the end of a question are not truncated.
 */
export function buildBaselineQuery(concepts: ResearchConcept[], fallbackQuestion: string): string {
  if (concepts.length === 0) {
    return sanitizeUserQuestion(fallbackQuestion);
  }
  const ordered = [...concepts]
    .sort((a, b) => b.importance - a.importance)
    .slice(0, 6)
    .map((c) => c.term);
  return formatOpenAlexSearchQuery(ordered);
}

/**
 * Legacy Round 1 baseline builder kept strictly for reproducible Round 1 vs Round 2 comparison.
 */
export function buildRound1BaselineQuery(concepts: ResearchConcept[], fallbackQuestion: string): string {
  if (concepts.length === 0) {
    return sanitizeUserQuestion(fallbackQuestion);
  }
  const ordered = [...concepts].slice(0, 4).map((c) => c.term);
  return formatOpenAlexSearchQuery(ordered);
}
