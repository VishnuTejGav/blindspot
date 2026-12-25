import fs from "node:fs";
import path from "node:path";
import { bootstrapMeanCI, type ConfidenceInterval } from "@/lib/benchmark/schema";

export interface Round2ArmSummaryRow {
  arm: string;
  code: string;
  label: string;
  budget: number;
  requests: number;
  failures: number;
  costUsd: number;
  totalHits: number;
  micro: number;
  costPerRelUsd: number | null;
  recall: ConfidenceInterval;
  precisionLowerBound: ConfidenceInterval | null;
  f1: ConfidenceInterval | null;
  pAt10: number;
  rAt10: number;
  rAt20: number;
  relPer60Screened: number;
  relOut2: number;
  relLost2: number;
  dupRate: ConfidenceInterval | null;
  meanLatencyMs: number;
}

export interface Round2PairedRow {
  againstArm: string;
  label: string;
  deltaRecall: ConfidenceInterval | null;
  wins: number;
  losses: number;
  ties: number;
  wilcoxonP: number;
  holm: number;
}

export interface Round2DashboardSummary {
  topicCount: number;
  dataset: string;
  license: string;
  model: string;
  geminiOk: number;
  geminiFallbacks: number;
  totalIncludedResolved: number;
  rows: Round2ArmSummaryRow[];
  pairedVsR2: Round2PairedRow[];
}

const R2_LABELS: Record<string, { code: string; label: string }> = {
  "1_full_question": { code: "1", label: "Review title" },
  "2_extracted_keywords": { code: "2", label: "Extracted kw (R2)" },
  "3_deeper_original": { code: "3", label: "Deeper orig. (100)" },
  "4_deterministic_expansion": { code: "4", label: "Deterministic (no AI)" },
  "5_boolean_expansion": { code: "5", label: "Boolean strategy" },
  "6_single_ai_expansion": { code: "6", label: "Single-query AI" },
  "7_blindspot_r1": { code: "7", label: "Legacy proxy" },
  "8_blindspot_r2": { code: "8", label: "Blindspot R2" },
};

export function loadRound2Summary(): Round2DashboardSummary | null {
  const filePath = path.join(process.cwd(), "benchmark", "results", "round2-sysrev34-k60.json");
  if (!fs.existsSync(filePath)) return null;
  try {
    const art = JSON.parse(fs.readFileSync(filePath, "utf8")) as {
      dataset: string;
      license: string;
      model: string;
      topicPlans: Record<string, { aiProviderUsed: string }>;
      topicArmMetrics: Array<{
        topicId: string;
        arm: string;
        slotBudget: number;
        requestsMade: number;
        failedRequests: number;
        includedTotal: number;
        hits: number;
        recall: number;
        precisionLowerBound: number;
        f1: number;
        precisionAt10: number;
        recallAt10: number;
        recallAt20: number;
        relevantPer60Screened: number;
        relevantOutsideArm2: number;
        relevantLostVsArm2: number;
        duplicateRate: number;
        meanLatencyMs: number;
        nominalCostUsd: number;
      }>;
    };

    const audit = JSON.parse(fs.readFileSync(path.join(process.cwd(),"benchmark/stress/audit.json"),"utf8")) as {
      rows: {micro:number; macro:number[];hits:number}[];
      tests: {exact:number;holm:number;delta:number[]}[];
    };
    const interval = ([mean,ciLow,ciHigh]:number[]) => ({mean,ciLow,ciHigh,n:34,iterations:10000});
    const plans = Object.values(art.topicPlans ?? {});
    const geminiOk = plans.filter((p) => p.aiProviderUsed === "gemini").length;
    const armOrder = Object.keys(R2_LABELS);

    const rows: Round2ArmSummaryRow[] = armOrder
      .map((arm) => {
        const ms = art.topicArmMetrics.filter((m) => m.arm === arm);
        if (ms.length === 0) return null;
        const totalHits = ms.reduce((s, m) => s + m.hits, 0);
        const totalCost = ms.reduce((s, m) => s + m.nominalCostUsd, 0);
        const avg = (fn: (m: (typeof ms)[number]) => number) =>
          ms.reduce((s, m) => s + fn(m), 0) / ms.length;
        return {
          arm,
          code: R2_LABELS[arm].code,
          label: R2_LABELS[arm].label,
          budget: ms[0].slotBudget,
          requests: ms.reduce((s, m) => s + m.requestsMade, 0),
          failures: ms.reduce((s, m) => s + m.failedRequests, 0),
          costUsd: Number(totalCost.toFixed(3)),
          totalHits,
          micro:audit.rows[Number(arm[0])-1].micro,
          costPerRelUsd: totalHits === 0 ? null : Number((totalCost / totalHits).toFixed(4)),
          recall: interval(audit.rows[Number(arm[0])-1].macro),
          precisionLowerBound: bootstrapMeanCI(ms.map((m) => m.precisionLowerBound)),
          f1: bootstrapMeanCI(ms.map((m) => m.f1)),
          pAt10: Number(avg((m) => m.precisionAt10).toFixed(4)),
          rAt10: Number(avg((m) => m.recallAt10).toFixed(4)),
          rAt20: Number(avg((m) => m.recallAt20).toFixed(4)),
          relPer60Screened: Number(avg((m) => m.relevantPer60Screened).toFixed(2)),
          relOut2: ms.reduce((s, m) => s + m.relevantOutsideArm2, 0),
          relLost2: ms.reduce((s, m) => s + m.relevantLostVsArm2, 0),
          dupRate: bootstrapMeanCI(ms.map((m) => m.duplicateRate)),
          meanLatencyMs: Math.round(avg((m) => m.meanLatencyMs)),
        };
      })
      .filter((x): x is Round2ArmSummaryRow => x !== null);

    const r2Map = new Map(
      art.topicArmMetrics.filter((m) => m.arm === "8_blindspot_r2").map((m) => [m.topicId, m])
    );
    const pairedVsR2: Round2PairedRow[] = armOrder
      .filter((a) => a !== "8_blindspot_r2")
      .map((arm) => {
        const xMap = new Map(
          art.topicArmMetrics.filter((m) => m.arm === arm).map((m) => [m.topicId, m])
        );
        const diffs = [...r2Map.entries()]
          .filter(([tid]) => xMap.has(tid))
          .map(([tid, r2]) => r2.recall - xMap.get(tid)!.recall);
        return {
          againstArm: arm,
          label: R2_LABELS[arm].label,
          deltaRecall: interval(audit.tests[Number(arm[0])-1].delta),
          wins: diffs.filter((d) => d > 1e-9).length,
          losses: diffs.filter((d) => d < -1e-9).length,
          ties: diffs.filter((d) => Math.abs(d) <= 1e-9).length,
          wilcoxonP: audit.tests[Number(arm[0])-1].exact,
          holm: audit.tests[Number(arm[0])-1].holm,
        };
      });

    const totalIncludedResolved = art.topicArmMetrics
      .filter((m) => m.arm === "2_extracted_keywords")
      .reduce((s, m) => s + m.includedTotal, 0);

    return {
      topicCount: plans.length,
      dataset: art.dataset,
      license: art.license,
      model: art.model,
      geminiOk,
      geminiFallbacks: plans.length - geminiOk,
      totalIncludedResolved,
      rows,
      pairedVsR2,
    };
  } catch {
    return null;
  }
}
