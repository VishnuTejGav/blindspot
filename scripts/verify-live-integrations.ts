/**
 * End-to-end live integration verifier for OpenAlex + Gemini API.
 * Reads optional .env.local without ever printing secret values.
 *
 * Usage:
 *   npx tsx scripts/verify-live-integrations.ts
 */
import fs from "node:fs";
import path from "node:path";
import { runResearchAnalysis } from "../lib/analysis/pipeline";

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) {
    console.log("INFO: No .env.local file found. Checking existing process.env only.");
    return;
  }
  const content = fs.readFileSync(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

async function main() {
  loadEnvLocal();

  const hasOpenAlexKey = Boolean(process.env.OPENALEX_API_KEY?.trim());
  const aiProvider = (process.env.BLINDSPOT_AI_PROVIDER ?? "deterministic").toLowerCase();
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  const geminiModel = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

  console.log("=== Configuration Flags (no secrets printed) ===");
  console.log({
    openAlexKeyConfigured: hasOpenAlexKey,
    aiProviderConfigured: aiProvider,
    geminiKeyConfigured: hasGeminiKey,
    geminiModel,
  });

  if (aiProvider === "gemini" && !hasGeminiKey) {
    console.warn("WARNING: BLINDSPOT_AI_PROVIDER=gemini but GEMINI_API_KEY is empty. Expect deterministic fallback.");
  }

  const question = process.argv[2] || "How does sleep deprivation affect academic performance?";
  console.log(`\nRunning end-to-end live pipeline for: "${question}"...`);
  const start = Date.now();
  const result = await runResearchAnalysis({
    question,
    resultsPerQuery: 10,
    maxVariations: 4,
    skipCache: true,
  });
  const elapsed = Date.now() - start;

  console.log("\n=== Result Summary ===");
  console.log({
    elapsedMs: elapsed,
    aiProviderUsed: result.warnings.aiProviderUsed,
    aiFallbackReason: result.warnings.aiFallbackReason ?? null,
    partialFailures: result.warnings.partialFailures,
    rateLimitRemaining:
      [...result.snapshots].reverse().find((s) => typeof s.rateLimitRemaining === "number")
        ?.rateLimitRemaining ?? null,
    baselineCount: result.comparison.baselineCount,
    totalDistinct: result.comparison.totalObservedDistinct,
    variationsExecuted: result.mutations.filter((m) => m.id !== "mut_baseline").map((m) => ({
      shortLabel: m.shortLabel,
      source: m.source,
      perspectiveRole: m.perspectiveRole ?? "unspecified",
      changesScope: m.changesScope,
      executedQuery: m.executedQuery,
      returned: result.comparison.perMutation.find((c) => c.mutationId === m.id)?.retrievedCount ?? 0,
    })),
  });

  if (result.warnings.aiProviderUsed !== "gemini" && aiProvider === "gemini") {
    console.error("\nFAIL: Gemini was requested but fallback ran instead.");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Integration check failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
