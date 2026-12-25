import fs from "node:fs";
import path from "node:path";
import {
  bootstrapMeanCI,
  type BenchmarkArmId,
  type BenchmarkRunArtifact,
  type ConfidenceInterval,
} from "@/lib/benchmark/schema";

export interface PilotArmSummaryRow {
  arm: BenchmarkArmId;
  code: string;
  label: string;
  budget: number;
  requests: number;
  failures: number;
  costUsd: number;
  uniqueWorkIds: ConfidenceInterval | null;
  duplicateRate: ConfidenceInterval | null;
  outsideArmA: ConfidenceInterval | null;
  outsideArmB: ConfidenceInterval | null;
  armBAbsent: ConfidenceInterval | null;
  meanLatencyMs: ConfidenceInterval | null;
  jaccardVsA: number;
  jaccardVsB: number;
  retentionOfB: number;
}

export interface PilotSplitSummary {
  filename: string;
  split: "dev" | "held_out";
  status: string;
  topicCount: number;
  geminiOk: number;
  fallbacks: number;
  totalOpenAlexRequests: number;
  openAlexFailures: number;
  totalCostUsd: number;
  geminiMedianLatencyMs: number;
  rows: PilotArmSummaryRow[];
  note: string;
}

const ARM_LABELS: Record<BenchmarkArmId, { code: string; label: string }> = {
  A_original_keyword: { code: "A", label: "Original keyword" },
  B_expanded_budget: { code: "B", label: "Expanded depth (100)" },
  C_simple_keyword_expansion: { code: "C", label: "Simple keyword exp." },
  D_single_boolean_expansion: { code: "D", label: "Single Boolean OR" },
  E_blindspot_perspectives: { code: "E", label: "Blindspot (3×20)" },
};

function summarizeArtifact(filename: string, split: "dev" | "held_out", note: string): PilotSplitSummary | null {
  const filePath = path.join(process.cwd(), "benchmark", "results", filename);
  if (!fs.existsSync(filePath)) return null;

  try {
    const art = JSON.parse(fs.readFileSync(filePath, "utf8")) as BenchmarkRunArtifact;
    const plans = Object.values(art.topicPlans ?? {});
    const geminiOk = plans.filter((p) => p.aiProviderUsed === "gemini").length;
    const latSorted = plans.map((p) => p.terminologyLatencyMs).sort((a, b) => a - b);
    const geminiMedianLatencyMs =
      latSorted.length > 0 ? latSorted[Math.floor(latSorted.length / 2)] : 0;

    const reqs = art.rawRequests;
    const openAlexFailures = reqs.filter((r) => !r.ok).length;
    const totalCostUsd = Number((reqs.filter((r) => r.ok).length * 0.001).toFixed(3));

    const rows: PilotArmSummaryRow[] = art.config.arms.map((arm) => {
      const ms = art.topicArmMetrics.filter((m) => m.arm === arm);
      const topicIds = [...new Set(ms.map((m) => m.topicId))];
      let jA = 0;
      let jB = 0;
      let retB = 0;

      for (const tid of topicIds) {
        const getSet = (a: BenchmarkArmId) =>
          new Set(
            reqs
              .filter((r) => r.topicId === tid && r.arm === a && r.ok)
              .flatMap((r) => r.results.map((x) => x.id))
          );
        const sA = getSet("A_original_keyword");
        const sB = getSet("B_expanded_budget");
        const sX = getSet(arm);
        const interA = [...sX].filter((x) => sA.has(x)).length;
        const unionA = new Set([...sX, ...sA]).size;
        const interB = [...sX].filter((x) => sB.has(x)).length;
        const unionB = new Set([...sX, ...sB]).size;
        jA += unionA > 0 ? interA / unionA : 0;
        jB += unionB > 0 ? interB / unionB : 0;
        retB += sB.size > 0 ? interB / sB.size : 0;
      }

      const n = Math.max(1, topicIds.length);
      return {
        arm,
        code: ARM_LABELS[arm].code,
        label: ARM_LABELS[arm].label,
        budget: ms[0]?.slotsBudget ?? 0,
        requests: ms.reduce((s, m) => s + m.requestsMade, 0),
        failures: ms.reduce((s, m) => s + m.failedRequests, 0),
        costUsd: Number(ms.reduce((s, m) => s + m.nominalCostUsd, 0).toFixed(3)),
        uniqueWorkIds: bootstrapMeanCI(ms.map((m) => m.uniqueWorkIds)),
        duplicateRate: bootstrapMeanCI(ms.map((m) => m.duplicateRate)),
        outsideArmA: bootstrapMeanCI(ms.map((m) => m.outsideArmA)),
        outsideArmB: bootstrapMeanCI(ms.map((m) => m.outsideArmB)),
        armBAbsent: bootstrapMeanCI(ms.map((m) => m.armBAbsent)),
        meanLatencyMs: bootstrapMeanCI(ms.map((m) => m.meanLatencyMs)),
        jaccardVsA: Number((jA / n).toFixed(3)),
        jaccardVsB: Number((jB / n).toFixed(3)),
        retentionOfB: Number((retB / n).toFixed(3)),
      };
    });

    return {
      filename,
      split,
      status: art.status,
      topicCount: plans.length,
      geminiOk,
      fallbacks: plans.length - geminiOk,
      totalOpenAlexRequests: reqs.length,
      openAlexFailures,
      totalCostUsd,
      geminiMedianLatencyMs,
      rows,
      note,
    };
  } catch {
    return null;
  }
}

export function loadPilotSummaries(): {
  heldOut: PilotSplitSummary | null;
  dev: PilotSplitSummary | null;
} {
  return {
    heldOut: summarizeArtifact(
      "pilot_25-held_out-k60.json",
      "held_out",
      "Frozen 20-topic held-out evaluation across 10 disciplines. Live Gemini 3.5 Flash-Lite + OpenAlex free key. No tuning performed on held_out."
    ),
    dev: summarizeArtifact(
      "pilot_25-dev-k60.json",
      "dev",
      "5-topic dev split executed prior to fixing Arm D concept-group placement. Kept unmodified for transparency."
    ),
  };
}
