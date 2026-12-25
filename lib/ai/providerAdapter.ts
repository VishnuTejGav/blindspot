import type { ResearchConcept, TerminologySuggestion } from "@/lib/types";

export type ModelFamilyId =
  | "deterministic"
  | "gemini"
  | "openai"
  | "anthropic"
  | "xai"
  | "local";

export interface TerminologyProviderRequest {
  question: string;
  concepts: ResearchConcept[];
  maxSuggestions?: number;
  temperature?: number;
}

export interface TerminologyProviderResult {
  providerId: ModelFamilyId;
  modelId: string;
  suggestions: TerminologySuggestion[];
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
  fallbackUsed: boolean;
  fallbackReason?: string;
}

/**
 * Provider-independent contract for multi-model search terminology benchmarking.
 * See MULTI_MODEL_BENCHMARK_PLAN.md for fairness controls and baseline caching rules.
 */
export interface TerminologyProviderAdapter {
  readonly providerId: ModelFamilyId;
  readonly modelId: string;
  isConfigured(): boolean;
  generate(req: TerminologyProviderRequest): Promise<TerminologyProviderResult>;
}
