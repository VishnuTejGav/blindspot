/**
 * Reproducible matched-budget benchmark runner for Blindspot.
 *
 * Examples:
 *   npx tsx scripts/benchmark.ts --stage=pilot --dry-run
 *   npx tsx scripts/benchmark.ts --stage=pilot --split=dev --budget=60 --resume
 *   npx tsx scripts/benchmark.ts --stage=pilot --split=held_out --budget=60 --resume
 *   npx tsx scripts/benchmark.ts --replay=benchmark/results/pilot_25-dev-k60.json
 */
import fs from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { generateTerminologySuggestions } from "../lib/ai/terminology";
import {
  bootstrapMeanCI,
  computeTopicArmMetrics,
  estimateBenchmarkCost,
  BenchmarkConfigSchema,
  BenchmarkTopicsFileSchema,
  type BenchmarkArmId,
  type BenchmarkConfig,
  type BenchmarkRunArtifact,
  type BenchmarkTopic,
  type BenchmarkTopicArmMetrics,
  type BenchmarkTopicPlan,
  type RawBenchmarkRequest,
} from "../lib/benchmark/schema";
import {
  buildBaselineQuery,
  extractConcepts,
  formatBooleanDisplayQuery,
  formatOpenAlexSearchQuery,
} from "../lib/query/parser";

function argVal(name: string): string | undefined {
  const pref = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(pref));
  return hit ? hit.slice(pref.length) : undefined;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}

function stageConfigPath(stage: string): string {
  switch (stage) {
    case "100":
    case "initial_100":
      return "benchmark/configs/initial-100.json";
    case "500":
    case "scale_500":
      return "benchmark/configs/scale-500.json";
    case "1000":
    case "extension_1000":
      return "benchmark/configs/extension-1000.json";
    case "pilot":
    case "pilot_25":
    default:
      return "benchmark/configs/pilot-25.json";
  }
}

/**
 * Distributes `total` integer slots evenly across `n` buckets so sum(buckets) === total.
 */
function splitSlotsExact(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  const rem = total % n;
  return Array.from({ length: n }, (_, i) => base + (i < rem ? 1 : 0));
}

async function buildOrLoadTopicPlan(
  topic: BenchmarkTopic,
  budgetK: number,
  expandedMultiplier: number,
  allowAi: boolean,
  existingPlan?: BenchmarkTopicPlan
): Promise<BenchmarkTopicPlan> {
  if (existingPlan) return existingPlan;

  const concepts = extractConcepts(topic.question);
  const baseline = buildBaselineQuery(concepts, topic.question);
  const baseTerms = concepts.slice(0, 4).map((c) => c.term);

  // Temporarily enforce deterministic mode if allowAi is false
  const prevProvider = process.env.BLINDSPOT_AI_PROVIDER;
  if (!allowAi) {
    process.env.BLINDSPOT_AI_PROVIDER = "deterministic";
  }

  const termStart = Date.now();
  const termOutput = await generateTerminologySuggestions(topic.question, concepts, []);
  const terminologyLatencyMs = Date.now() - termStart;

  if (!allowAi) {
    if (prevProvider === undefined) delete process.env.BLINDSPOT_AI_PROVIDER;
    else process.env.BLINDSPOT_AI_PROVIDER = prevProvider;
  }

  const suggestions = termOutput.suggestions;

  // Prefer meaning-preserving vocabulary suggestion for C and D
  const vocabSuggestions = suggestions.filter(
    (s) => s.perspectiveRole === "vocabulary" || !s.changesScope
  );
  const scopeSuggestions = suggestions.filter(
    (s) => s.perspectiveRole !== "vocabulary" && s.changesScope
  );

  // C: append single top synonym/alternative keyword at matched budget K
  const topAlt = (vocabSuggestions[0] ?? suggestions[0])?.suggestedTerm;
  const armCQuery = topAlt ? formatOpenAlexSearchQuery([...baseTerms, topAlt]) : baseline;

  // D: quoted multi-word Boolean OR-grouped expansion placing each alternative ONLY in its matching originalTerm group
  const dAlts = (vocabSuggestions.length > 0 ? vocabSuggestions : suggestions).slice(0, 2);
  const groups = (baseTerms.length > 0 ? baseTerms : [baseline]).map((term) => {
    const matchingAlts = dAlts
      .filter((s) => s.originalTerm.toLowerCase() === term.toLowerCase())
      .map((s) => s.suggestedTerm);
    return [term, ...matchingAlts];
  });
  const armDQuery = formatBooleanDisplayQuery(groups);

  // E: Blindspot split budget K EXACTLY across baseline + 1 best vocabulary variation + 1 best perspective variation
  const armEQueries: string[] = [baseline];
  const candidatePool = [
    ...(vocabSuggestions.slice(0, 1)),
    ...(scopeSuggestions.slice(0, 1)),
    ...suggestions,
  ];
  const usedSugIds = new Set<string>();

  for (const s of candidatePool) {
    if (armEQueries.length >= 3) break;
    if (usedSugIds.has(s.id)) continue;
    const isSub = [
      "synonym",
      "academic",
      "acronym_expansion",
      "spelling",
      "broader",
      "narrower",
    ].includes(s.category);
    const terms = isSub
      ? baseTerms.map((t) => (t.toLowerCase() === s.originalTerm.toLowerCase() ? s.suggestedTerm : t))
      : [...baseTerms, s.suggestedTerm];
    const q = formatOpenAlexSearchQuery(terms);
    if (q && !armEQueries.some((prev) => prev.toLowerCase() === q.toLowerCase())) {
      armEQueries.push(q);
      usedSugIds.add(s.id);
    }
  }

  const exactSlices = splitSlotsExact(budgetK, armEQueries.length);
  const armEReqs = armEQueries.map((query, i) => ({
    query,
    perPage: exactSlices[i],
    page: 1,
  }));

  const expandedSlots = Math.min(100, Math.round(budgetK * expandedMultiplier));

  const armQueries: Record<BenchmarkArmId, Array<{ query: string; perPage: number; page: number }>> = {
    A_original_keyword: [{ query: baseline, perPage: budgetK, page: 1 }],
    B_expanded_budget: [{ query: baseline, perPage: expandedSlots, page: 1 }],
    C_simple_keyword_expansion: [{ query: armCQuery, perPage: budgetK, page: 1 }],
    D_single_boolean_expansion: [{ query: armDQuery, perPage: budgetK, page: 1 }],
    E_blindspot_perspectives: armEReqs,
  };

  // Explicit budget-matching assertions
  const sum = (arr: Array<{ perPage: number }>) => arr.reduce((s, r) => s + r.perPage, 0);
  if (
    sum(armQueries.A_original_keyword) !== budgetK ||
    sum(armQueries.C_simple_keyword_expansion) !== budgetK ||
    sum(armQueries.D_single_boolean_expansion) !== budgetK ||
    sum(armQueries.E_blindspot_perspectives) !== budgetK
  ) {
    throw new Error(`Budget mismatch detected for topic ${topic.id}`);
  }

  return {
    topicId: topic.id,
    question: topic.question,
    aiProviderUsed: termOutput.providerUsed,
    aiFallbackReason: termOutput.fallbackReason,
    terminologyLatencyMs,
    baselineQuery: baseline,
    armQueries,
    selectedSuggestions: suggestions.slice(0, 8).map((s) => ({
      originalTerm: s.originalTerm,
      suggestedTerm: s.suggestedTerm,
      category: s.category,
      perspectiveRole: s.perspectiveRole ?? "vocabulary",
      changesScope: s.changesScope,
      source: s.source,
    })),
  };
}

async function fetchOpenAlexPage(
  topicId: string,
  arm: BenchmarkArmId,
  query: string,
  perPage: number,
  page: number
): Promise<RawBenchmarkRequest> {
  const params = new URLSearchParams({
    search: query,
    "per-page": String(Math.min(100, perPage)),
    page: String(page),
    select: "id,doi,title,publication_year",
  });
  const apiKey = process.env.OPENALEX_API_KEY?.trim();
  if (apiKey) params.set("api_key", apiKey);

  const email = process.env.OPENALEX_EMAIL?.trim();
  const userAgent = email
    ? `BlindspotBenchmark/1.0 (mailto:${email})`
    : "BlindspotBenchmark/1.0";

  const started = Date.now();
  try {
    const res = await fetch(`https://api.openalex.org/works?${params.toString()}`, {
      headers: { "User-Agent": userAgent },
      signal: AbortSignal.timeout(15000),
    });
    const rlRaw = res.headers.get("x-ratelimit-remaining");
    const rl = rlRaw ? Number(rlRaw) : null;
    if (!res.ok) {
      return {
        topicId,
        arm,
        query,
        perPage,
        page,
        status: res.status,
        ok: false,
        latencyMs: Date.now() - started,
        retrievedAt: new Date().toISOString(),
        rateLimitRemaining: Number.isFinite(rl) ? rl : null,
        errorMessage: `HTTP ${res.status}`,
        results: [],
      };
    }
    const json = (await res.json()) as {
      results?: Array<{
        id: string;
        doi?: string | null;
        title?: string | null;
        publication_year?: number | null;
      }>;
    };
    return {
      topicId,
      arm,
      query,
      perPage,
      page,
      status: res.status,
      ok: true,
      latencyMs: Date.now() - started,
      retrievedAt: new Date().toISOString(),
      rateLimitRemaining: Number.isFinite(rl) ? rl : null,
      results: (json.results ?? []).map((w) => ({
        id: w.id,
        doi: w.doi ?? null,
        title: w.title ?? "",
        year: w.publication_year ?? null,
      })),
    };
  } catch (err) {
    return {
      topicId,
      arm,
      query,
      perPage,
      page,
      status: 0,
      ok: false,
      latencyMs: Date.now() - started,
      retrievedAt: new Date().toISOString(),
      rateLimitRemaining: null,
      errorMessage: err instanceof Error ? err.message : "Network error",
      results: [],
    };
  }
}

function summarizeMetrics(metrics: BenchmarkTopicArmMetrics[], arms: BenchmarkArmId[]) {
  console.log("\n=== Per-Arm Aggregate Summary (mean + 95% bootstrap CI where n>=2) ===");
  for (const arm of arms) {
    const rows = metrics.filter((m) => m.arm === arm);
    if (rows.length === 0) continue;
    const budgets = [...new Set(rows.map((r) => r.slotsBudget))];
    const totalReqs = rows.reduce((s, r) => s + r.requestsMade, 0);
    const totalFails = rows.reduce((s, r) => s + r.failedRequests, 0);
    const totalCost = rows.reduce((s, r) => s + r.nominalCostUsd, 0);
    console.log(`\nArm: ${arm} (n=${rows.length}, slotBudget=${budgets.join("/")}, reqs=${totalReqs}, fails=${totalFails}, cost=$${totalCost.toFixed(3)})`);
    console.log("  uniqueWorkIds:", bootstrapMeanCI(rows.map((r) => r.uniqueWorkIds)));
    console.log("  duplicateRate:", bootstrapMeanCI(rows.map((r) => r.duplicateRate)));
    console.log("  outsideArmA:", bootstrapMeanCI(rows.map((r) => r.outsideArmA)));
    console.log("  outsideArmB:", bootstrapMeanCI(rows.map((r) => r.outsideArmB)));
    console.log("  armBAbsent:", bootstrapMeanCI(rows.map((r) => r.armBAbsent)));
    console.log("  meanLatencyMs:", bootstrapMeanCI(rows.map((r) => r.meanLatencyMs)));
    const recalls = rows.map((r) => r.relativeRecall).filter((x): x is number => x !== null);
    console.log(
      "  relativeRecall (human ref):",
      recalls.length >= 2 ? bootstrapMeanCI(recalls) : "PENDING (no ground-truth labels)"
    );
  }
}

function recomputeArtifactMetrics(
  artifact: BenchmarkRunArtifact,
  topics: BenchmarkTopic[]
): BenchmarkRunArtifact {
  const topicArmMetrics: BenchmarkTopicArmMetrics[] = [];

  for (const topic of topics) {
    const reqsForTopic = artifact.rawRequests.filter((r) => r.topicId === topic.id);
    if (reqsForTopic.length === 0) continue;

    const getUniqueSet = (arm: BenchmarkArmId) => {
      const s = new Set<string>();
      for (const r of reqsForTopic.filter((x) => x.arm === arm && x.ok)) {
        for (const item of r.results) s.add(item.id);
      }
      return s;
    };

    const armAIds = getUniqueSet("A_original_keyword");
    const armBIds = getUniqueSet("B_expanded_budget");

    for (const arm of artifact.config.arms) {
      const armReqs = reqsForTopic.filter((r) => r.arm === arm);
      if (armReqs.length === 0) continue;
      topicArmMetrics.push(
        computeTopicArmMetrics(topic, arm, armReqs, armAIds, armBIds, artifact.labels)
      );
    }
  }

  return {
    ...artifact,
    topicArmMetrics,
  };
}

async function main() {
  loadEnvLocal();

  const replayPath = argVal("replay");
  const topicsFile = BenchmarkTopicsFileSchema.parse(
    JSON.parse(fs.readFileSync(path.join(process.cwd(), "benchmark", "topics.json"), "utf8"))
  );

  if (replayPath) {
    const artifact = JSON.parse(fs.readFileSync(replayPath, "utf8")) as BenchmarkRunArtifact;
    const recomputed = recomputeArtifactMetrics(artifact, topicsFile.topics);
    // Preserve the recorded pilot artifact during replay.
    console.log(`Replayed ${replayPath} strictly offline.`);
    summarizeMetrics(recomputed.topicArmMetrics, recomputed.config.arms);
    return;
  }

  const stageArg = argVal("stage") ?? "pilot";
  const splitArg = argVal("split") ?? "all";
  const configPath = path.join(process.cwd(), stageConfigPath(stageArg));
  const rawConfig = BenchmarkConfigSchema.parse(JSON.parse(fs.readFileSync(configPath, "utf8")));
  const budgetOverride = argVal("budget");
  const config: BenchmarkConfig = budgetOverride
    ? { ...rawConfig, matchedBudgetK: Math.min(100, Math.max(15, Number(budgetOverride))) }
    : rawConfig;

  let selectedTopics = topicsFile.topics;
  if (config.stage === "pilot_25") {
    selectedTopics = selectedTopics.filter((t) => t.pilot25);
  }
  if (splitArg === "dev" || splitArg === "held_out") {
    selectedTopics = selectedTopics.filter((t) => t.split === splitArg);
  }

  const cost = estimateBenchmarkCost({ ...config, topicCount: selectedTopics.length });
  const targetCost = estimateBenchmarkCost(config);
  const expandedSlots = Math.min(100, Math.round(config.matchedBudgetK * config.expandedBudgetMultiplier));

  console.log("=== Benchmark Plan ===");
  console.log({
    stage: config.stage,
    split: splitArg,
    configuredTopicCount: config.topicCount,
    availableLocalTopics: selectedTopics.length,
    matchedBudgetK: config.matchedBudgetK,
    expandedBudgetArmB: expandedSlots,
    allowAiPerspectives: config.allowAiPerspectives,
    aiProviderEnv: process.env.BLINDSPOT_AI_PROVIDER ?? "deterministic",
    geminiModel: process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite",
    openAlexKeyConfigured: Boolean(process.env.OPENALEX_API_KEY?.trim()),
    geminiKeyConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    estimatedRequestsLocal: cost.totalRequests,
    nominalCostLocalUsd: `$${cost.nominalCostUsd}`,
    estimatedRequestsFullStage: targetCost.totalRequests,
    nominalCostFullStageUsd: `$${targetCost.nominalCostUsd}`,
    daysOnFreeKey: targetCost.daysFreeKey,
  });

  if (hasFlag("dry-run")) {
    console.log("\nDry run complete — zero API requests sent.");
    return;
  }

  const outDir = path.join(process.cwd(), "benchmark", "results");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `${config.stage}-${splitArg}-k${config.matchedBudgetK}.json`);

  let artifact: BenchmarkRunArtifact =
    hasFlag("resume") && fs.existsSync(outFile)
      ? (JSON.parse(fs.readFileSync(outFile, "utf8")) as BenchmarkRunArtifact)
      : {
          schemaVersion: "1.0.0",
          stage: config.stage,
          status: "partial",
          isPreliminaryAuditOnly: false,
          createdAt: new Date().toISOString(),
          config,
          topicPlans: {},
          rawRequests: [],
          labels: [],
          topicArmMetrics: [],
          limitations: [
            "OpenAlex search returns ranked top-K results; unique counts do not prove improved recall without independently labeled reference sets.",
            "Arms A, C, D, and E are matched at exactly K=60 slots. Arm B uses 100 slots (1.67x K, OpenAlex single-page maximum).",
            "Do not tune terminology rules or BM25 thresholds on held_out topics.",
          ],
        };

  if (!artifact.topicPlans) artifact.topicPlans = {};

  const pauseMs = Number(argVal("pause-ms") ?? (process.env.OPENALEX_API_KEY ? 250 : 1200));
  const aiPauseMs = Number(argVal("ai-pause-ms") ?? 800);

  for (const topic of selectedTopics) {
    const hadPlan = Boolean(artifact.topicPlans[topic.id]);
    const plan = await buildOrLoadTopicPlan(
      topic,
      config.matchedBudgetK,
      config.expandedBudgetMultiplier,
      config.allowAiPerspectives,
      artifact.topicPlans[topic.id]
    );
    artifact.topicPlans[topic.id] = plan;
    if (!hadPlan) {
      console.log(
        `[PLAN ${topic.id}] split=${topic.split} ai=${plan.aiProviderUsed}${plan.aiFallbackReason ? " (FALLBACK)" : ""} termMs=${plan.terminologyLatencyMs} E_queries=${plan.armQueries.E_blindspot_perspectives.length} E_slots=${plan.armQueries.E_blindspot_perspectives.reduce((s, r) => s + r.perPage, 0)}`
      );
      fs.writeFileSync(outFile, JSON.stringify(artifact, null, 2), "utf8");
      if (config.allowAiPerspectives) await wait(aiPauseMs);
    }

    for (const arm of config.arms) {
      for (const reqSpec of plan.armQueries[arm]) {
        const alreadyOk = artifact.rawRequests.find(
          (r) =>
            r.topicId === topic.id &&
            r.arm === arm &&
            r.query === reqSpec.query &&
            r.perPage === reqSpec.perPage &&
            r.page === reqSpec.page &&
            r.ok
        );
        if (alreadyOk) continue;

        const rec = await fetchOpenAlexPage(
          topic.id,
          arm,
          reqSpec.query,
          reqSpec.perPage,
          reqSpec.page
        );
        artifact.rawRequests.push(rec);
        console.log(
          `[${topic.id}] ${arm} k=${reqSpec.perPage} status=${rec.status} got=${rec.results.length} ${rec.latencyMs}ms rem=${rec.rateLimitRemaining ?? "?"}`
        );

        fs.writeFileSync(outFile, JSON.stringify(artifact, null, 2), "utf8");

        if (rec.status === 429) {
          console.warn("Rate limit (HTTP 429) hit — checkpointing and stopping safely. Re-run with --resume.");
          artifact = recomputeArtifactMetrics(artifact, selectedTopics);
          fs.writeFileSync(outFile, JSON.stringify(artifact, null, 2), "utf8");
          summarizeMetrics(artifact.topicArmMetrics, config.arms);
          return;
        }
        await wait(pauseMs);
      }
    }
  }

  artifact.status = "complete";
  artifact.completedAt = new Date().toISOString();
  artifact = recomputeArtifactMetrics(artifact, selectedTopics);
  fs.writeFileSync(outFile, JSON.stringify(artifact, null, 2), "utf8");
  console.log(`\nSaved complete benchmark artifact to ${outFile}`);
  summarizeMetrics(artifact.topicArmMetrics, config.arms);
}

main().catch((err) => {
  console.error("Benchmark error:", err);
  process.exit(1);
});
