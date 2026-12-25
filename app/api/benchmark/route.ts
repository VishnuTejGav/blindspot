import fs from "node:fs";
import path from "node:path";
import { loadPreliminaryAuditReplay } from "@/lib/benchmark/auditReplay";
import { loadPilotSummaries } from "@/lib/benchmark/pilotSummary";
import { loadRound2Summary } from "@/lib/benchmark/round2Summary";
import {
  BenchmarkConfigSchema,
  BenchmarkTopicsFileSchema,
  estimateBenchmarkCost,
} from "@/lib/benchmark/schema";

export const runtime = "nodejs";

export async function GET() {
  const topicsPath = path.join(process.cwd(), "benchmark", "topics.json");
  const topicsFile = BenchmarkTopicsFileSchema.parse(
    JSON.parse(fs.readFileSync(topicsPath, "utf8"))
  );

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
    return {
      config,
      costEstimate: estimateBenchmarkCost(config),
      status: "pending" as const,
    };
  });

  // Load any completed benchmark artifacts from benchmark/results/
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
        // Ignore malformed local files
      }
    }
  }

  return Response.json({
    topicCount: topicsFile.topics.length,
    devCount: topicsFile.topics.filter((t) => t.split === "dev").length,
    heldOutCount: topicsFile.topics.filter((t) => t.split === "held_out").length,
    pilot25Count: topicsFile.topics.filter((t) => t.pilot25).length,
    stages,
    completedArtifacts,
    round2Summary: loadRound2Summary(),
    pilotSummaries: loadPilotSummaries(),
    preliminaryAuditReplay: loadPreliminaryAuditReplay(),
    topics: topicsFile.topics.map((t) => ({
      id: t.id,
      discipline: t.discipline,
      split: t.split,
      pilot25: t.pilot25,
      question: t.question,
      hasReferenceLabels: t.knownRelevantIds.length > 0,
    })),
  });
}
