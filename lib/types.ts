/**
 * Core typed interfaces for Blindspot.
 * All scientific calculation modules share these provider-independent schemas.
 */

export const SOFTWARE_VERSION = "1.0.0";

export type ProviderId = "openalex";

export type TerminologyCategory =
  | "synonym"
  | "academic"
  | "related_disciplinary"
  | "acronym_expansion"
  | "spelling"
  | "broader"
  | "narrower"
  | "observed_in_corpus";

export type TerminologySource =
  | "dictionary"
  | "corpus_mining"
  | "acronym"
  | "spelling_rule"
  | "gemini"
  | "openai"
  | "anthropic"
  | "user";

export type PerspectiveRole =
  | "vocabulary"
  | "competing_hypothesis"
  | "confounder"
  | "alternative_explanation"
  | "population"
  | "interdisciplinary";

export type MutationType =
  | "baseline"
  | "synonym_substitution"
  | "synonym_addition"
  | "academic_substitution"
  | "acronym_expansion"
  | "spelling_variant"
  | "broader_concept"
  | "narrower_concept"
  | "term_removal"
  | "date_restriction"
  | "custom_term";

export interface ResearchQuery {
  exactStrategy?: boolean;
  id: string;
  question: string;
  baselineQuery: string;
  booleanDisplayQuery: string;
  concepts: ResearchConcept[];
  provider: ProviderId;
  resultsPerQuery: number;
  yearFrom?: number;
  yearTo?: number;
  createdAt: string;
}

export interface ResearchConcept {
  id: string;
  term: string;
  normalized: string;
  kind: "phrase" | "keyword" | "acronym";
  importance: number; // deterministic weight in [0, 1]
}

export interface TerminologySuggestion {
  id: string;
  originalTerm: string;
  suggestedTerm: string;
  category: TerminologyCategory;
  perspectiveRole?: PerspectiveRole;
  explanation: string;
  source: TerminologySource;
  changesScope: boolean;
  confidence: number; // deterministic heuristic score in [0, 1]
  accepted: boolean;
}

export interface SearchMutation {
  id: string;
  label: string;
  shortLabel: string;
  type: MutationType;
  perspectiveRole?: PerspectiveRole;
  parentQueryId: string;
  executedQuery: string;
  booleanDisplayQuery: string;
  originalTerm?: string;
  addedTerms: string[];
  removedTerms: string[];
  changesScope: boolean;
  explanation: string;
  source: TerminologySource;
  suggestionId?: string;
  yearFrom?: number;
  yearTo?: number;
}

export interface RawPublication {
  provider: ProviderId;
  providerId: string; // e.g., OpenAlex work ID "W4363678534"
  doi: string | null;
  title: string;
  authors: string[];
  year: number | null;
  venue: string | null;
  abstract: string | null;
  citationCount: number | null;
  url: string | null;
  openAccess: {
    isOa: boolean;
    status: string | null;
    oaUrl: string | null;
  };
  concepts: string[];
  retrievalTimestamp: string;
  queryRank: number;
  mutationId: string;
  executedQuery: string;
}

export interface PublicationProvenance {
  providerId?: string;
  mutationId: string;
  provider: ProviderId;
  executedQuery: string;
  rank: number;
  retrievedAt: string;
}

export interface Publication {
  id: string; // canonical deduplicated ID
  provider: ProviderId;
  providerIds: string[];
  doi: string | null;
  title: string;
  authors: string[];
  year: number | null;
  venue: string | null;
  abstract: string | null;
  citationCount: number | null;
  url: string | null;
  openAccess: {
    isOa: boolean;
    status: string | null;
    oaUrl: string | null;
  };
  concepts: string[];
  retrievedBy: string[]; // mutation IDs
  provenance: PublicationProvenance[];
  dedupeMethod: "canonical" | "doi" | "provider_id" | "normalized_title" | "fuzzy_title";
  inBaseline: boolean;
  relevance: RelevanceAssessment;
  layout?: {
    x: number;
    y: number;
  };
}

export interface RetrievalSnapshot {
  rankedIds?: {work: string; doi: string | null; rank: number}[];
  mutationId: string;
  provider: ProviderId;
  executedQuery: string;
  totalEstimatedMatches: number | null;
  returnedCount: number;
  status: "ok" | "partial" | "error" | "cached";
  errorMessage?: string;
  retrievedAt: string;
  durationMs: number;
  fromCache: boolean;
  rateLimitRemaining?: number | null;
  rateLimitLimit?: number | null;
}

export interface RelevanceAssessment {
  score: number; // raw normalized BM25 + concept coverage in [0, 1]
  bm25Raw: number;
  conceptCoverage: number; // fraction of core baseline concepts matched
  titleMatchCount: number;
  matchedTerms: string[];
  matchedAlternativeTerms: string[];
  excerpt: string;
  isPotentiallyRelevant: boolean; // score >= threshold
  thresholdUsed: number;
  method: "bm25_concept_v1";
  note: string;
}

export interface PairwiseComparisonMetrics {
  baselineCount: number;
  variationCount: number;
  intersectionCount: number;
  unionCount: number;
  newCount: number; // |V \ B|
  lostCount: number; // |B \ V|
  jaccardSimilarity: number | null; // null when union == 0
  baselineRetention: number | null; // null when baseline == 0
  relativeRetrievalGain: number | null; // null when baseline == 0
  observedPoolCoverage: number | null; // |active| / |totalPool|
}

export interface PerMutationContribution {
  mutationId: string;
  label: string;
  shortLabel: string;
  type: MutationType;
  retrievedCount: number;
  newVsBaselineCount: number;
  lostVsBaselineCount: number;
  exclusiveCount: number; // retrieved ONLY by this non-baseline mutation
  potentiallyRelevantNewCount: number;
  jaccardVsBaseline: number | null;
  baselineRetention: number | null;
  relativeRetrievalGain: number | null;
  changesScope: boolean;
}

export interface EvidenceComparison {
  totalObservedDistinct: number;
  baselineCount: number;
  activeCount: number;
  additionalDistinctCount: number; // |Pool \ B|
  additionalPotentiallyRelevantCount: number;
  sharedCount: number; // retrieved by baseline AND >=1 variation
  baselineOnlyCount: number; // retrieved ONLY by baseline
  multiVariationCount: number; // retrieved by >=2 mutations
  activePoolCoverage: number | null;
  baselinePoolCoverage: number | null;
  perMutation: PerMutationContribution[];
}

export interface BlindSpotFinding {
  id: string;
  mutationId: string;
  term: string;
  originalTerm?: string;
  category: MutationType;
  additionalUniqueCount: number; // exclusively discovered by this variation
  additionalVsBaselineCount: number;
  potentiallyRelevantCount: number;
  changesScope: boolean;
  observedFinding: string;
  interpretation: string;
  paperIds: string[];
}

export interface RecommendedStrategy {
  originalQuery: string;
  recommendedOpenAlexQuery: string;
  recommendedBooleanQuery: string;
  addedTerms: Array<{ term: string; reason: string; mutationId: string; changesScope: boolean }>;
  removedTerms: Array<{ term: string; reason: string }>;
  explanation: string;
  verifiedByExecution: boolean;
  verificationNote: string;
}

export interface PipelineStageEvent {
  stage:
    | "parsing"
    | "baseline"
    | "terminology"
    | "mutations"
    | "deduplicating"
    | "comparing"
    | "ranking"
    | "complete"
    | "error";
  status: "active" | "done" | "error";
  message: string;
  timestamp: string;
  detail?: {
    completed?: number;
    total?: number;
  };
}

export interface AnalysisWarnings {
  partialFailures: string[];
  rateLimitNote?: string;
  aiProviderUsed: TerminologySource | "deterministic";
  aiFallbackReason?: string;
}

export interface AnalysisResult {
  id: string;
  softwareVersion: string;
  isSavedDemo: boolean;
  demoLabel?: string;
  demoSlug?: string;
  researchQuery: ResearchQuery;
  terminologySuggestions: TerminologySuggestion[];
  mutations: SearchMutation[];
  snapshots: RetrievalSnapshot[];
  publications: Publication[];
  comparison: EvidenceComparison;
  blindSpots: BlindSpotFinding[];
  recommendedStrategy: RecommendedStrategy;
  warnings: AnalysisWarnings;
  limitations: string[];
  createdAt: string;
  completedAt: string;
  durationMs: number;
}

export interface ResearchReport {
  auditHistory?: import("./analysis/follow-up").AuditAction[];
  knownPaperAudit?: ReturnType<typeof import("./analysis/stress").stressReport>;
  generatedAt: string;
  softwareVersion: string;
  analysis: AnalysisResult;
  activeMutationIds: string[];
  userRelevanceFeedback: Record<string, "relevant" | "irrelevant">;
  methodologySummary: {
    deduplicationStages: string[];
    relevanceMethod: string;
    relevanceThreshold: number;
    comparisonFormulas: Record<string, string>;
  };
}

export interface SavedSnapshotEntry {
  id: string;
  title: string;
  question: string;
  createdAt: string;
  isSavedDemo: boolean;
  totalDistinct: number;
  baselineCount: number;
  additionalCount: number;
  activeMutationIds: string[];
  result: AnalysisResult;
}
