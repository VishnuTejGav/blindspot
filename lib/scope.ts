const KNOWN_SCOPE_SHIFT_TERMS = new Set([
  "psychological distress",
  "university students",
  "sleep deficiency",
  "sleep restriction",
  "pattern recognition",
  "bearing fault diagnosis",
  "manufacturing",
  "artificial intelligence",
  "deep learning",
  "neural networks",
  "predictive maintenance",
  "grade point average",
  "educational attainment",
  "learning outcomes",
  "sleep quality",
  "circadian disruption",
  "screen time",
  "digital media use",
  "problematic social media use",
  "depressive symptoms",
  "anxiety symptoms",
  "psychological well-being",
  "working memory",
  "executive function",
  "mental fatigue",
  "creatine monohydrate",
  "phosphocreatine",
]);

export function knownScopeShift(term: string) {
  return KNOWN_SCOPE_SHIFT_TERMS.has(term.toLowerCase().trim());
}

/**
 * Structural scope check catching common broader/narrower pairs that models misclassify as equivalent.
 */
export function isLikelyScopeShiftPair(originalTerm: string, suggestedTerm: string): boolean {
  const o = originalTerm.toLowerCase().trim();
  const s = suggestedTerm.toLowerCase().trim();
  if (knownScopeShift(s)) return true;
  if (o === "machine learning" && (s === "artificial intelligence" || s === "deep learning")) return true;
  if (o === "sleep deprivation" && (s.includes("quality") || s.includes("restriction") || s.includes("deficiency") || s.includes("circadian"))) return true;
  if (o === "social media" && (s.includes("digital media") || s.includes("screen time") || s.includes("internet"))) return true;
  return false;
}
