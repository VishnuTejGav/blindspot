/**
 * Round 2 Frozen 8-Arm Scientific Benchmark Runner
 * Evaluates all 8 strategies on verified MIT-licensed human-labeled systematic reviews
 * (benchmark/ground-truth/sysrev-ground-truth.json, n=34, 983/984 PMIDs resolved to OpenAlex).
 *
 * Usage:
 *   npx tsx scripts/round2-benchmark.ts --dry-run
 *   npx tsx scripts/round2-benchmark.ts --resume
 *   npx tsx scripts/round2-benchmark.ts --replay=benchmark/results/round2-sysrev34-k60.json
 */
import fs from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { generateDeterministicSuggestions, generateTerminologySuggestions } from "../lib/ai/terminology";
import { bootstrapMeanCI, type ConfidenceInterval } from "../lib/benchmark/schema";
import {
  buildBaselineQuery,
  buildRound1BaselineQuery,
  extractConcepts,
  formatBooleanDisplayQuery,
  formatOpenAlexSearchQuery,
} from "../lib/query/parser";
import type { ResearchConcept, TerminologySuggestion } from "../lib/types";

export type Round2ArmId =
  | "1_full_question"
  | "2_extracted_keywords"
  | "3_deeper_original"
  | "4_deterministic_expansion"
  | "5_boolean_expansion"
  | "6_single_ai_expansion"
  | "7_blindspot_r1"
  | "8_blindspot_r2";

const ARMS: Round2ArmId[] = [
  "1_full_question",
  "2_extracted_keywords",
  "3_deeper_original",
  "4_deterministic_expansion",
  "5_boolean_expansion",
  "6_single_ai_expansion",
  "7_blindspot_r1",
  "8_blindspot_r2",
];

interface GroundTruthTopic {
  id: string;
  question: string;
  dateFromIso: string | null;
  dateToIso: string | null;
  originalIncludedCount: number;
  resolvedIncludedCount: number;
  includedOpenAlexIds: string[];
}

interface RawReq {
  topicId: string;
  arm: Round2ArmId;
  query: string;
  dateToIso: string | null;
  perPage: number;
  status: number;
  ok: boolean;
  latencyMs: number;
  retrievedAt: string;
  rateLimitRemaining: number | null;
  errorMessage?: string;
  results: Array<{ id: string; doi: string | null; title: string; year: number | null }>;
}

interface TopicPlanR2 {
  topicId: string;
  question: string;
  dateToIso: string | null;
  aiProviderUsed: string;
  aiFallbackReason?: string;
  terminologyLatencyMs: number;
  r1Baseline: string;
  r2Baseline: string;
  aiSuggestions: Array<{
    originalTerm: string;
    suggestedTerm: string;
    category: string;
    perspectiveRole: string;
    changesScope: boolean;
    source: string;
  }>;
  armQueries: Record<Round2ArmId, Array<{ query: string; perPage: number }>>;
}

interface TopicArmMetricR2 {
  topicId: string;
  arm: Round2ArmId;
  slotBudget: number;
  requestsMade: number;
  failedRequests: number;
  slotsReturned: number;
  uniqueIds: number;
  duplicateRate: number;
  includedTotal: number;
  hits: number;
  recall: number;
  precisionLowerBound: number;
  f1: number;
  precisionAt10: number;
  recallAt10: number;
  recallAt20: number;
  recallAt60: number;
  relevantPer60Screened: number;
  relevantOutsideArm2: number;
  relevantOutsideArm3: number;
  relevantLostVsArm2: number;
  relevantLostVsArm3: number;
  jaccardVsArm2: number;
  jaccardVsArm3: number;
  meanLatencyMs: number;
  nominalCostUsd: number;
  costPerRelevantUsd: number | null;
}

interface Round2Artifact {
  schemaVersion: "2.0.0";
  protocolDoc: "BENCHMARK_PROTOCOL.md";
  dataset: "ielab/sysrev-seed-collection";
  license: "MIT";
  model: string;
  budgetK: number;
  depthControlK: number;
  status: "partial" | "complete";
  createdAt: string;
  completedAt?: string;
  topicPlans: Record<string, TopicPlanR2>;
  rawRequests: RawReq[];
  topicArmMetrics: TopicArmMetricR2[];
}

function loadEnvLocal() {
  const p = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(p)) return;
  for (const l of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
    const t = l.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}

function argVal(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

/** Legacy Round 1 query formatter (preserves token repetition intentionally to compare R1 vs R2 honestly). */
function legacyR1Format(terms: string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of terms) {
    const clean = t.replace(/[()"|]/g, " ").replace(/\s+/g, " ").trim();
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
  }
  return out.join(" ");
}

function legacyR1Concepts(question: string): ResearchConcept[] {
  const r1Stops = new Set([
    "a","an","and","are","as","at","be","by","can","did","do","does","for","from","has","have","how",
    "in","is","it","of","on","or","that","the","their","this","to","was","were","what","which","with",
    "affect","affects","effect","effects","impact","improve","relationship","between","study","studies","versus","vs",
  ]);
  const words = question.toLowerCase().replace(/[^a-z0-9\s\-]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !r1Stops.has(w));
  const seen = new Set<string>();
  const out: ResearchConcept[] = [];
  for (const w of words) {
    if (seen.has(w)) continue;
    seen.add(w);
    out.push({ id: `r1_${w}`, term: w, normalized: w, kind: "keyword", importance: 0.72 });
  }
  return out.slice(0, 4);
}

function splitSlotsExact(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  const rem = total % n;
  return Array.from({ length: n }, (_, i) => base + (i < rem ? 1 : 0));
}

function buildRound2ArmQueries(
  topic: GroundTruthTopic,
  r2Concepts: ResearchConcept[],
  r2Baseline: string,
  r1Concepts: ResearchConcept[],
  r1Baseline: string,
  aiSuggestions: TerminologySuggestion[],
  detSuggestions: TerminologySuggestion[],
  budgetK: number,
  depthK: number
): Record<Round2ArmId, Array<{ query: string; perPage: number }>> {
  const baseTerms = r2Concepts.sort((a, b) => b.importance - a.importance).slice(0, 6).map((c) => c.term);
  const vocabAi = aiSuggestions.filter((s) => s.perspectiveRole === "vocabulary" || !s.changesScope);
  const scopeAi = aiSuggestions.filter((s) => s.perspectiveRole !== "vocabulary" && s.changesScope);

  // Arm 4: deterministic non-AI expansion
  const topDet = detSuggestions[0]?.suggestedTerm;
  const arm4Query = topDet ? formatOpenAlexSearchQuery([...baseTerms, topDet]) : r2Baseline;

  // Arm 5: conventional quoted Boolean expansion matching each alt ONLY to its own originalTerm
  const dAlts = (vocabAi.length > 0 ? vocabAi : aiSuggestions).slice(0, 2);
  const boolGroups = baseTerms.map((term) => {
    const matches = dAlts.filter((s) => s.originalTerm.toLowerCase() === term.toLowerCase()).map((s) => s.suggestedTerm);
    return [term, ...matches];
  });
  const arm5Query = formatBooleanDisplayQuery(boolGroups);

  // Arm 6: single-query AI expansion (top vocab synonym appended)
  const topAiVocab = (vocabAi[0] ?? aiSuggestions[0])?.suggestedTerm;
  const arm6Query = topAiVocab ? formatOpenAlexSearchQuery([...baseTerms, topAiVocab]) : r2Baseline;

  // Arm 7: legacy Round 1 Blindspot (4-term baseline + un-deduped single-word replacement + 1 addition, 3x20)
  const r1Queries: string[] = [r1Baseline];
  const r1BaseWords = r1Concepts.map((c) => c.term);
  for (const s of [...vocabAi.slice(0, 1), ...scopeAi.slice(0, 1), ...aiSuggestions]) {
    if (r1Queries.length >= 3) break;
    const isSub = ["synonym", "academic", "acronym_expansion", "spelling", "broader", "narrower"].includes(s.category);
    const terms = isSub
      ? r1BaseWords.map((t) => (t.toLowerCase() === s.originalTerm.toLowerCase() ? s.suggestedTerm : t))
      : [...r1BaseWords, s.suggestedTerm];
    const q = legacyR1Format(terms);
    if (q && !r1Queries.some((x) => x.toLowerCase() === q.toLowerCase())) r1Queries.push(q);
  }
  const r1Slots = splitSlotsExact(budgetK, r1Queries.length);

  // Arm 8: optimized Round 2 Blindspot (6 verb-stripped concepts + deduped phrase replacement + 1 diverse perspective, 3x20)
  const r2Queries: string[] = [r2Baseline];
  const usedSug = new Set<string>();
  for (const s of [...vocabAi.slice(0, 1), ...scopeAi.slice(0, 1), ...aiSuggestions]) {
    if (r2Queries.length >= 3) break;
    if (usedSug.has(s.id)) continue;
    const isSub = ["synonym", "academic", "acronym_expansion", "spelling", "broader", "narrower"].includes(s.category);
    const repWords = new Set(s.suggestedTerm.toLowerCase().split(/\s+/).filter((w) => w.length >= 3));
    const terms = isSub
      ? baseTerms.flatMap((t) => {
          if (t.toLowerCase() === s.originalTerm.toLowerCase()) return [s.suggestedTerm];
          if (!t.includes(" ") && repWords.has(t.toLowerCase())) return [];
          return [t];
        })
      : [...baseTerms, s.suggestedTerm];
    const q = formatOpenAlexSearchQuery(terms);
    if (q && !r2Queries.some((x) => x.toLowerCase() === q.toLowerCase())) {
      r2Queries.push(q);
      usedSug.add(s.id);
    }
  }
  const r2Slots = splitSlotsExact(budgetK, r2Queries.length);

  return {
    "1_full_question": [{ query: topic.question, perPage: budgetK }],
    "2_extracted_keywords": [{ query: r2Baseline, perPage: budgetK }],
    "3_deeper_original": [{ query: r2Baseline, perPage: depthK }],
    "4_deterministic_expansion": [{ query: arm4Query, perPage: budgetK }],
    "5_boolean_expansion": [{ query: arm5Query, perPage: budgetK }],
    "6_single_ai_expansion": [{ query: arm6Query, perPage: budgetK }],
    "7_blindspot_r1": r1Queries.map((query, i) => ({ query, perPage: r1Slots[i] })),
    "8_blindspot_r2": r2Queries.map((query, i) => ({ query, perPage: r2Slots[i] })),
  };
}

/** Round-robin interleave across multiple query rankings so @10/@20/@60 are fair. */
function interleaveUnique(armReqs: RawReq[]): string[] {
  const lists = armReqs.filter((r) => r.ok).map((r) => r.results.map((x) => x.id));
  const out: string[] = [];
  const seen = new Set<string>();
  const maxLen = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < maxLen; i++) {
    for (const list of lists) {
      if (i < list.length && !seen.has(list[i])) {
        seen.add(list[i]);
        out.push(list[i]);
      }
    }
  }
  return out;
}

/** Normal-approximation two-sided paired Wilcoxon signed-rank p-value. */
function wilcoxonSignedRankP(diffs: number[]): number | null {
  const nz = diffs.filter((d) => Math.abs(d) > 1e-12);
  const n = nz.length;
  if (n < 6) return null;
  const ranked = nz
    .map((d) => ({ abs: Math.abs(d), sign: Math.sign(d) }))
    .sort((a, b) => a.abs - b.abs);

  let wPlus = 0;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j < n && ranked[j].abs === ranked[i].abs) j++;
    const avgRank = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) {
      if (ranked[k].sign > 0) wPlus += avgRank;
    }
    i = j;
  }
  const mu = (n * (n + 1)) / 4;
  const sigma = Math.sqrt((n * (n + 1) * (2 * n + 1)) / 24);
  if (sigma === 0) return 1;
  const z = Math.abs(wPlus - mu) / sigma;
  // erfc approximation for two-sided normal tail
  const t = 1 / (1 + 0.3275911 * (z / Math.SQRT2));
  const erf =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-(z * z) / 2));
  return Number(Math.min(1, Math.max(0, 1 - erf)).toFixed(4));
}

function computeAllMetrics(
  topics: GroundTruthTopic[],
  rawRequests: RawReq[]
): TopicArmMetricR2[] {
  const out: TopicArmMetricR2[] = [];

  for (const topic of topics) {
    const tReqs = rawRequests.filter((r) => r.topicId === topic.id);
    if (tReqs.length === 0) continue;

    const gtSet = new Set(topic.includedOpenAlexIds);
    const getIds = (arm: Round2ArmId) => new Set(interleaveUnique(tReqs.filter((r) => r.arm === arm)));
    const arm2Set = getIds("2_extracted_keywords");
    const arm3Set = getIds("3_deeper_original");

    for (const arm of ARMS) {
      const aReqs = tReqs.filter((r) => r.arm === arm);
      if (aReqs.length === 0) continue;
      const okReqs = aReqs.filter((r) => r.ok);
      const allReturned = okReqs.flatMap((r) => r.results.map((x) => x.id));
      const rankedUnique = interleaveUnique(aReqs);
      const uniqSet = new Set(rankedUnique);

      const hitsAt = (k: number) => rankedUnique.slice(0, k).filter((id) => gtSet.has(id)).length;
      const hits = rankedUnique.filter((id) => gtSet.has(id)).length;
      const recall = gtSet.size === 0 ? 0 : hits / gtSet.size;
      const precision = uniqSet.size === 0 ? 0 : hits / uniqSet.size;
      const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);

      const inter2 = [...uniqSet].filter((id) => arm2Set.has(id)).length;
      const union2 = new Set([...uniqSet, ...arm2Set]).size;
      const inter3 = [...uniqSet].filter((id) => arm3Set.has(id)).length;
      const union3 = new Set([...uniqSet, ...arm3Set]).size;

      const relOut2 = [...uniqSet].filter((id) => gtSet.has(id) && !arm2Set.has(id)).length;
      const relOut3 = [...uniqSet].filter((id) => gtSet.has(id) && !arm3Set.has(id)).length;
      const relLost2 = [...arm2Set].filter((id) => gtSet.has(id) && !uniqSet.has(id)).length;
      const relLost3 = [...arm3Set].filter((id) => gtSet.has(id) && !uniqSet.has(id)).length;

      const nominalCostUsd = okReqs.length * 0.001;
      const slotBudget = aReqs.reduce((s, r) => s + r.perPage, 0);

      out.push({
        topicId: topic.id,
        arm,
        slotBudget,
        requestsMade: aReqs.length,
        failedRequests: aReqs.length - okReqs.length,
        slotsReturned: allReturned.length,
        uniqueIds: uniqSet.size,
        duplicateRate: allReturned.length === 0 ? 0 : Number(((allReturned.length - uniqSet.size) / allReturned.length).toFixed(4)),
        includedTotal: gtSet.size,
        hits,
        recall: Number(recall.toFixed(4)),
        precisionLowerBound: Number(precision.toFixed(4)),
        f1: Number(f1.toFixed(4)),
        precisionAt10: Number((hitsAt(10) / Math.min(10, Math.max(1, rankedUnique.length))).toFixed(4)),
        recallAt10: Number((hitsAt(10) / Math.max(1, gtSet.size)).toFixed(4)),
        recallAt20: Number((hitsAt(20) / Math.max(1, gtSet.size)).toFixed(4)),
        recallAt60: Number((hitsAt(60) / Math.max(1, gtSet.size)).toFixed(4)),
        relevantPer60Screened: Number((uniqSet.size === 0 ? 0 : (hits / uniqSet.size) * 60).toFixed(3)),
        relevantOutsideArm2: relOut2,
        relevantOutsideArm3: relOut3,
        relevantLostVsArm2: relLost2,
        relevantLostVsArm3: relLost3,
        jaccardVsArm2: Number((union2 === 0 ? 0 : inter2 / union2).toFixed(4)),
        jaccardVsArm3: Number((union3 === 0 ? 0 : inter3 / union3).toFixed(4)),
        meanLatencyMs: Number((aReqs.reduce((s, r) => s + r.latencyMs, 0) / aReqs.length).toFixed(1)),
        nominalCostUsd: Number(nominalCostUsd.toFixed(4)),
        costPerRelevantUsd: hits === 0 ? null : Number((nominalCostUsd / hits).toFixed(5)),
      });
    }
  }
  return out;
}

function printSummary(metrics: TopicArmMetricR2[], topicPlans: Record<string, TopicPlanR2>) {
  const plans = Object.values(topicPlans);
  const geminiOk = plans.filter((p) => p.aiProviderUsed === "gemini").length;
  console.log(`\n=== ROUND 2 SUMMARY (n=${plans.length} real sysrev topics | Gemini OK=${geminiOk}/${plans.length}) ===`);

  const fmtCI = (ci: ConfidenceInterval | null, pct = false) =>
    ci
      ? pct
        ? `${(ci.mean * 100).toFixed(1)}% [${(ci.ciLow * 100).toFixed(1)}, ${(ci.ciHigh * 100).toFixed(1)}]`
        : `${ci.mean.toFixed(2)} [${ci.ciLow.toFixed(2)}, ${ci.ciHigh.toFixed(2)}]`
      : "—";

  for (const arm of ARMS) {
    const ms = metrics.filter((m) => m.arm === arm);
    if (ms.length === 0) continue;
    const reqs = ms.reduce((s, m) => s + m.requestsMade, 0);
    const fails = ms.reduce((s, m) => s + m.failedRequests, 0);
    const cost = ms.reduce((s, m) => s + m.nominalCostUsd, 0);
    const totalHits = ms.reduce((s, m) => s + m.hits, 0);
    console.log(
      `${arm.padEnd(26)} | bud=${ms[0].slotBudget} req=${reqs} fail=${fails} cost=$${cost.toFixed(3)} hits=${totalHits} | R=${fmtCI(bootstrapMeanCI(ms.map((m) => m.recall)), true)} | P=${fmtCI(bootstrapMeanCI(ms.map((m) => m.precisionLowerBound)), true)} | F1=${fmtCI(bootstrapMeanCI(ms.map((m) => m.f1)), false)} | dup=${fmtCI(bootstrapMeanCI(ms.map((m) => m.duplicateRate)), true)}`
    );
  }

  console.log("\n=== PAIRED COMPARISONS (Arm 8_blindspot_r2 MINUS Baseline Arm X, topic-level) ===");
  const r2Map = new Map(metrics.filter((m) => m.arm === "8_blindspot_r2").map((m) => [m.topicId, m]));
  for (const arm of ARMS.filter((a) => a !== "8_blindspot_r2")) {
    const xMap = new Map(metrics.filter((m) => m.arm === arm).map((m) => [m.topicId, m]));
    const diffs = [...r2Map.entries()]
      .filter(([tid]) => xMap.has(tid))
      .map(([tid, r2]) => r2.recall - xMap.get(tid)!.recall);
    const ci = bootstrapMeanCI(diffs);
    const p = wilcoxonSignedRankP(diffs);
    const wins = diffs.filter((d) => d > 1e-9).length;
    const losses = diffs.filter((d) => d < -1e-9).length;
    const ties = diffs.length - wins - losses;
    console.log(
      `8_r2 - ${arm.padEnd(25)}: ΔR=${fmtCI(ci, true)} | W/L/T=${wins}/${losses}/${ties} | Wilcoxon p=${p ?? "n/a"}`
    );
  }
}

async function fetchPage(
  topicId: string,
  arm: Round2ArmId,
  query: string,
  perPage: number,
  dateToIso: string | null
): Promise<RawReq> {
  const params = new URLSearchParams({
    search: query,
    "per-page": String(Math.min(100, perPage)),
    select: "id,doi,title,publication_year",
  });
  if (dateToIso) {
    params.set("filter", `to_publication_date:${dateToIso}`);
  }
  const key = process.env.OPENALEX_API_KEY?.trim();
  if (key) params.set("api_key", key);

  const started = Date.now();
  try {
    const res = await fetch(`https://api.openalex.org/works?${params.toString()}`, {
      headers: { "User-Agent": `BlindspotRound2/1.0 (${process.env.OPENALEX_EMAIL ?? "research"})` },
      signal: AbortSignal.timeout(15000),
    });
    const rlRaw = res.headers.get("x-ratelimit-remaining");
    const rl = rlRaw ? Number(rlRaw) : null;
    if (!res.ok) {
      return {
        topicId, arm, query, dateToIso, perPage, status: res.status, ok: false,
        latencyMs: Date.now() - started, retrievedAt: new Date().toISOString(),
        rateLimitRemaining: Number.isFinite(rl) ? rl : null, errorMessage: `HTTP ${res.status}`, results: [],
      };
    }
    const json = (await res.json()) as {
      results?: Array<{ id: string; doi?: string | null; title?: string | null; publication_year?: number | null }>;
    };
    return {
      topicId, arm, query, dateToIso, perPage, status: res.status, ok: true,
      latencyMs: Date.now() - started, retrievedAt: new Date().toISOString(),
      rateLimitRemaining: Number.isFinite(rl) ? rl : null,
      results: (json.results ?? []).map((w) => ({
        id: w.id, doi: w.doi ?? null, title: w.title ?? "", year: w.publication_year ?? null,
      })),
    };
  } catch (err) {
    return {
      topicId, arm, query, dateToIso, perPage, status: 0, ok: false,
      latencyMs: Date.now() - started, retrievedAt: new Date().toISOString(),
      rateLimitRemaining: null, errorMessage: err instanceof Error ? err.message : "Network error", results: [],
    };
  }
}

async function main() {
  loadEnvLocal();
  const gtPath = path.join(process.cwd(), "benchmark", "ground-truth", "sysrev-ground-truth.json");
  const gt = JSON.parse(fs.readFileSync(gtPath, "utf8")) as { topics: GroundTruthTopic[] };

  const replayFile = argVal("replay");
  if (replayFile) {
    const art = JSON.parse(fs.readFileSync(replayFile, "utf8")) as Round2Artifact;
    art.topicArmMetrics = computeAllMetrics(gt.topics, art.rawRequests);
    // Historical replay must be read-only.
    printSummary(art.topicArmMetrics, art.topicPlans);
    return;
  }

  const budgetK = Number(argVal("budget") ?? 60);
  const depthK = Math.min(100, Number(argVal("depth") ?? 100));
  const limitTopics = Number(argVal("limit") ?? gt.topics.length);
  const topics = gt.topics.slice(0, limitTopics);

  console.log("=== Round 2 Plan ===");
  console.log({
    dataset: "ielab/sysrev-seed-collection (MIT)",
    topics: topics.length,
    arms: ARMS.length,
    budgetK,
    depthControlK: depthK,
    estOpenAlexRequests: topics.length * 12,
    estNominalCostUsd: `$${(topics.length * 12 * 0.001).toFixed(3)}`,
    openAlexKey: Boolean(process.env.OPENALEX_API_KEY),
    geminiKey: Boolean(process.env.GEMINI_API_KEY),
    geminiModel: process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite",
  });
  if (hasFlag("dry-run")) return;

  const outDir = path.join(process.cwd(), "benchmark", "results");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `round2-sysrev${topics.length}-k${budgetK}.json`);

  const art: Round2Artifact =
    hasFlag("resume") && fs.existsSync(outPath)
      ? (JSON.parse(fs.readFileSync(outPath, "utf8")) as Round2Artifact)
      : {
          schemaVersion: "2.0.0",
          protocolDoc: "BENCHMARK_PROTOCOL.md",
          dataset: "ielab/sysrev-seed-collection",
          license: "MIT",
          model: process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite",
          budgetK,
          depthControlK: depthK,
          status: "partial",
          createdAt: new Date().toISOString(),
          topicPlans: {},
          rawRequests: [],
          topicArmMetrics: [],
        };

  for (const topic of topics) {
    let plan = art.topicPlans[topic.id];
    if (!plan) {
      const r2Concepts = extractConcepts(topic.question);
      const r2Baseline = buildBaselineQuery(r2Concepts, topic.question);
      const r1Concepts = legacyR1Concepts(topic.question);
      const r1Baseline = buildRound1BaselineQuery(r1Concepts, topic.question);
      const detSuggestions = generateDeterministicSuggestions(r2Concepts, []);

      const t0 = Date.now();
      const aiOut = await generateTerminologySuggestions(topic.question, r2Concepts, []);
      const termMs = Date.now() - t0;

      const armQueries = buildRound2ArmQueries(
        topic,
        r2Concepts,
        r2Baseline,
        r1Concepts,
        r1Baseline,
        aiOut.suggestions,
        detSuggestions,
        budgetK,
        depthK
      );

      plan = {
        topicId: topic.id,
        question: topic.question,
        dateToIso: topic.dateToIso,
        aiProviderUsed: aiOut.providerUsed,
        aiFallbackReason: aiOut.fallbackReason,
        terminologyLatencyMs: termMs,
        r1Baseline,
        r2Baseline,
        aiSuggestions: aiOut.suggestions.slice(0, 8).map((s) => ({
          originalTerm: s.originalTerm,
          suggestedTerm: s.suggestedTerm,
          category: s.category,
          perspectiveRole: s.perspectiveRole ?? "vocabulary",
          changesScope: s.changesScope,
          source: s.source,
        })),
        armQueries,
      };
      art.topicPlans[topic.id] = plan;
      console.log(`[PLAN ${topic.id}] ai=${plan.aiProviderUsed} ${termMs}ms dateTo=${topic.dateToIso} gt=${topic.includedOpenAlexIds.length}`);
      fs.writeFileSync(outPath, JSON.stringify(art, null, 2), "utf8");
      await wait(650);
    }

    for (const arm of ARMS) {
      for (const spec of plan.armQueries[arm]) {
        const hit = art.rawRequests.find(
          (r) => r.topicId === topic.id && r.arm === arm && r.query === spec.query && r.perPage === spec.perPage && r.ok
        );
        if (hit) continue;

        let rec = await fetchPage(topic.id, arm, spec.query, spec.perPage, topic.dateToIso);
        if (rec.status === 429) {
          console.warn(`[429 transient] waiting 4s before single retry on ${topic.id} ${arm}...`);
          await wait(4000);
          rec = await fetchPage(topic.id, arm, spec.query, spec.perPage, topic.dateToIso);
        }
        art.rawRequests.push(rec);
        fs.writeFileSync(outPath, JSON.stringify(art, null, 2), "utf8");
        if (rec.status === 429) {
          console.warn(`[429] Checkpoint saved at ${topic.id} ${arm}. Re-run with --resume.`);
          art.topicArmMetrics = computeAllMetrics(topics, art.rawRequests);
          fs.writeFileSync(outPath, JSON.stringify(art, null, 2), "utf8");
          printSummary(art.topicArmMetrics, art.topicPlans);
          return;
        }
        await wait(650);
      }
    }
    console.log(`  [${topic.id}] done (rem=${art.rawRequests[art.rawRequests.length - 1]?.rateLimitRemaining ?? "?"})`);
  }

  art.status = "complete";
  art.completedAt = new Date().toISOString();
  art.topicArmMetrics = computeAllMetrics(topics, art.rawRequests);
  fs.writeFileSync(outPath, JSON.stringify(art, null, 2), "utf8");
  console.log(`\nSaved complete Round 2 benchmark to ${outPath}`);
  printSummary(art.topicArmMetrics, art.topicPlans);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
