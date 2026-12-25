import fs from "node:fs";
import path from "node:path";
import { ValidationDashboard } from "@/components/dashboard/ValidationDashboard";
import { loadPreliminaryAuditReplay } from "@/lib/benchmark/auditReplay";
import { loadPilotSummaries } from "@/lib/benchmark/pilotSummary";
import { loadRound2Summary } from "@/lib/benchmark/round2Summary";
import {
  BenchmarkConfigSchema,
  BenchmarkTopicsFileSchema,
  estimateBenchmarkCost,
} from "@/lib/benchmark/schema";

export const dynamic = "force-dynamic";

export default function ValidationPage() {
  const topicsFile = BenchmarkTopicsFileSchema.parse(
    JSON.parse(fs.readFileSync(path.join(process.cwd(), "benchmark", "topics.json"), "utf8"))
  );

  const disciplineMap = new Map<string, { discipline: string; dev: number; heldOut: number; pilot25: number }>();
  for (const t of topicsFile.topics) {
    const prev = disciplineMap.get(t.discipline) ?? {
      discipline: t.discipline,
      dev: 0,
      heldOut: 0,
      pilot25: 0,
    };
    if (t.split === "dev") prev.dev++;
    else prev.heldOut++;
    if (t.pilot25) prev.pilot25++;
    disciplineMap.set(t.discipline, prev);
  }

  const stageFiles = [
    "pilot-25.json",
    "initial-100.json",
    "scale-500.json",
    "extension-1000.json",
  ];
  const stages = stageFiles.map((file) => {
    const config = BenchmarkConfigSchema.parse(
      JSON.parse(fs.readFileSync(path.join(process.cwd(), "benchmark", "configs", file), "utf8"))
    );
    const est = estimateBenchmarkCost(config);
    return {
      stage: config.stage,
      title: config.title,
      topicCount: config.topicCount,
      matchedBudgetK: config.matchedBudgetK,
      expandedBudgetMultiplier: config.expandedBudgetMultiplier,
      notes: config.notes,
      externalDatasetTarget: config.externalDatasetTarget,
      totalRequests: est.totalRequests,
      nominalCostUsd: est.nominalCostUsd,
      daysFreeKey: est.daysFreeKey,
      daysKeylessPool: est.daysKeylessPool,
      status: "pending" as const,
    };
  });

  const resultsDir = path.join(process.cwd(), "benchmark", "results");
  const completedArtifacts: Array<{ filename: string; stage: string; status: string; topicsRun: number }> = [];
  if (fs.existsSync(resultsDir)) {
    for (const f of fs.readdirSync(resultsDir).filter((x) => x.endsWith(".json"))) {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(resultsDir, f), "utf8"));
        completedArtifacts.push({
          filename: f,
          stage: parsed.stage ?? f,
          status: parsed.status ?? "partial",
          topicsRun: new Set((parsed.rawRequests ?? []).map((r: { topicId: string }) => r.topicId)).size,
        });
      } catch {
        // Ignore malformed
      }
    }
  }

  const preliminaryAuditReplay = loadPreliminaryAuditReplay();
  const pilotSummaries = loadPilotSummaries();
  const round2Summary = loadRound2Summary();

  return (
    <ValidationDashboard
      topicCount={topicsFile.topics.length}
      devCount={topicsFile.topics.filter((t) => t.split === "dev").length}
      heldOutCount={topicsFile.topics.filter((t) => t.split === "held_out").length}
      pilot25Count={topicsFile.topics.filter((t) => t.pilot25).length}
      disciplines={[...disciplineMap.values()]}
      stages={stages}
      completedArtifacts={completedArtifacts}
      round2Summary={round2Summary}
      pilotSummaries={pilotSummaries}
      preliminaryAuditReplay={preliminaryAuditReplay}
      exportPayload={{
        version: topicsFile.version,
        stages,
        round2Summary,
        pilotSummaries,
        topics: topicsFile.topics,
        preliminaryAuditReplay,
      }}
    />
  );
}
