"use client";

import React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Database,
  Download,
  FlaskConical,
  Info,
  Scale,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BlindspotLogo } from "@/components/BlindspotLogo";
import type { PreliminaryAuditReplay } from "@/lib/benchmark/auditReplay";
import type { PilotSplitSummary } from "@/lib/benchmark/pilotSummary";
import type { Round2DashboardSummary } from "@/lib/benchmark/round2Summary";
import { triggerBrowserDownload } from "@/lib/export";

interface StageInfo {
  stage: string;
  title: string;
  topicCount: number;
  matchedBudgetK: number;
  expandedBudgetMultiplier: number;
  notes: string;
  externalDatasetTarget?: string;
  totalRequests: number;
  nominalCostUsd: number;
  daysFreeKey: number;
  daysKeylessPool: number;
  status: "pending" | "partial" | "complete";
}

interface DisciplineRow {
  discipline: string;
  dev: number;
  heldOut: number;
  pilot25: number;
}

interface ValidationDashboardProps {
  topicCount: number;
  devCount: number;
  heldOutCount: number;
  pilot25Count: number;
  disciplines: DisciplineRow[];
  stages: StageInfo[];
  completedArtifacts: Array<{ filename: string; stage: string; status: string; topicsRun: number }>;
  round2Summary: Round2DashboardSummary | null;
  pilotSummaries: { heldOut: PilotSplitSummary | null; dev: PilotSplitSummary | null };
  preliminaryAuditReplay: PreliminaryAuditReplay | null;
  exportPayload: unknown;
}

const ARM_LIST = [
  { code: "A", name: "Original keyword search", budget: "K", role: "Baseline wording" },
  { code: "B", name: "Original search (expanded budget)", budget: "2K", role: "Depth/scrolling control" },
  { code: "C", name: "Simple keyword expansion", budget: "K", role: "Append top synonym" },
  { code: "D", name: "Single Boolean OR expansion", budget: "K", role: "Quoted OR groups in 1 call" },
  { code: "E", name: "Blindspot perspectives", budget: "K (3×K/3)", role: "Split budget across controlled variations" },
];

export function ValidationDashboard({
  topicCount,
  devCount,
  heldOutCount,
  pilot25Count,
  disciplines,
  stages,
  round2Summary,
  pilotSummaries,
  preliminaryAuditReplay,
  exportPayload,
}: ValidationDashboardProps) {
  const heldOut = pilotSummaries.heldOut;
  const chartData =
    heldOut?.rows
      .filter((r) => r.code !== "B")
      .map((r) => ({
        arm: `${r.code}: ${r.label}`,
        "Unique IDs": r.uniqueWorkIds?.mean ?? 0,
        "Outside B (100)": r.outsideArmB?.mean ?? 0,
        "Missed from B (100)": r.armBAbsent?.mean ?? 0,
      })) ?? [];

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/" className="hover:opacity-90 transition-opacity" aria-label="Blindspot home">
            <BlindspotLogo size={28} />
          </Link>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                triggerBrowserDownload(
                  JSON.stringify(exportPayload, null, 2),
                  "blindspot-validation-protocol.json",
                  "application/json"
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
            >
              <Download className="h-3.5 w-3.5 text-slate-500" />
              Export protocol JSON
            </button>
            <Link
              href="/"
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to app
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 space-y-6">
        {/* Header */}
        <section>
          <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-[11px] font-semibold text-amber-800">
            <Clock className="h-3.5 w-3.5" />
            {round2Summary
              ? `Round 2 human-labeled eval complete (n=${round2Summary.topicCount}, ${round2Summary.totalIncludedResolved} review–work pairs)`
              : heldOut
                ? "25-question live pilot complete · Human relevance labels pending"
                : "Multi-topic benchmark pending · No fabricated metrics displayed"}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
            Validation &amp; Benchmark Dashboard
          </h1>
          <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-slate-600">
            {round2Summary
              ? "Round 2 matched 31 reference pairs. Deterministic and single-query AI expansion each matched 37. Precision on independently judged results and usability remain open questions."
              : "Recorded search experiments and the prepared benchmark protocol."}
          </p>
        </section>

        {/* Corpus Summary Cards */}
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4 sm:gap-4">
          <StatCard label="Prepared questions" value={topicCount} sub="Across 10 academic disciplines" accent="text-slate-900" />
          <StatCard label="Development split" value={devCount} sub="2 per discipline (tuning allowed)" accent="text-blue-600" />
          <StatCard label="Held-out split" value={heldOutCount} sub="8 per discipline (frozen eval)" accent="text-violet-600" />
          <StatCard label="Pilot subset" value={pilot25Count} sub="5 dev + 20 held-out (ready)" accent="text-emerald-600" />
        </section>

        {/* Pending Metrics Banner (Explicit scientific honesty) */}
        <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div className="space-y-1 text-xs leading-relaxed text-amber-950">
              <p className="font-semibold text-sm">
                {round2Summary
                  ? "Medical systematic-review ground truth measured — multi-domain human labels still pending"
                  : "Human-validated relevance metrics remain pending"}
              </p>
              <p>
                Round 2 below uses <strong>real human-screened included studies</strong> from{" "}
                <code>ielab/sysrev-seed-collection</code> (MIT, 34 reviews, 983/984 topic–reference pairs
                resolved). Non-medical domains (CS, engineering, economics, education, psychology)
                and full dual-reviewer screening of unjudged works remain <code>PENDING</code>.
              </p>
            </div>
          </div>
        </section>

        {/* REAL ROUND 2 HUMAN-LABELED BENCHMARK (n=34 sysrev-seed-collection) */}
        {round2Summary && (
          <section className="rounded-2xl border border-blue-200 bg-white p-4 shadow-sm sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">
                    Round 2 Human-Labeled Benchmark — {round2Summary.dataset} (n = {round2Summary.topicCount})
                  </h2>
                  <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                    {round2Summary.totalIncludedResolved} resolved topic–reference pairs · {round2Summary.license}
                  </span>
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                    Gemini {round2Summary.geminiOk}/{round2Summary.topicCount} OK ({round2Summary.geminiFallbacks} fallback)
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  Historical inclusion lists. Macro recall weights reviews equally, micro weights each of 983 pairs equally.
                  A date recheck found 24 post-cutoff pairs. Precision columns count known matches only. Yield extrapolates to 60 unique records.
                  Cost covers successful OpenAlex pages only. CIs resample topics.
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2 pr-3">Strategy</th>
                    <th className="py-2 px-2 text-right">Budget</th>
                    <th className="py-2 px-2 text-right">Hits</th>
                    <th className="py-2 px-2 text-right">Macro [95% CI]</th>
                    <th className="py-2 px-2 text-right">Micro</th><th className="text-right">P_LB</th>
                    <th className="py-2 px-2 text-right">P@10 LB</th>
                    <th className="py-2 px-2 text-right">Yield ×60</th>
                    <th className="py-2 px-2 text-right">OA $/hit</th>
                    <th className="py-2 pl-2 text-right">Out/Lost vs 2</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {round2Summary.rows.map((row) => (
                    <tr
                      key={row.arm}
                      className={
                        row.code === "8"
                          ? "bg-blue-50/40"
                          : row.code === "6" || row.code === "4"
                            ? "bg-emerald-50/30"
                            : ""
                      }
                    >
                      <td className="py-2 pr-3 font-medium text-slate-900">
                        <span className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded bg-slate-900 text-[10px] font-bold text-white">
                          {row.code}
                        </span>
                        {row.label}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums">{row.budget}</td>
                      <td className="py-2 px-2 text-right tabular-nums font-semibold">{row.totalHits}</td>
                      <td className="py-2 px-2 text-right tabular-nums">
                        {row.recall
                          ? `${(row.recall.mean * 100).toFixed(1)}% [${(row.recall.ciLow * 100).toFixed(1)}, ${(row.recall.ciHigh * 100).toFixed(1)}]`
                          : "—"}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums">
                        {(row.micro*100).toFixed(2)}%</td><td className="text-right">
                        {row.precisionLowerBound ? `${(row.precisionLowerBound.mean * 100).toFixed(1)}%` : "—"}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums">{(row.pAt10 * 100).toFixed(2)}%</td>
                      <td className="py-2 px-2 text-right tabular-nums font-medium text-violet-700">
                        {row.relPer60Screened.toFixed(2)}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums">
                        {row.costPerRelUsd !== null ? `$${row.costPerRelUsd.toFixed(4)}` : "—"}
                      </td>
                      <td className="py-2 pl-2 text-right tabular-nums">
                        <span className="text-emerald-700">+{row.relOut2}</span> /{" "}
                        <span className="text-amber-700">−{row.relLost2}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto pt-1">
              <p className="text-[11px] font-semibold text-slate-600 mb-1.5">
                Paired topic-level recall differences (Arm 8 Blindspot R2 − Baseline, n = {round2Summary.topicCount})
              </p>
              <table className="w-full text-left text-[11px] border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-1.5 pr-3">Baseline</th>
                    <th className="py-1.5 px-2 text-right">Δ Recall [95% CI]</th>
                    <th className="py-1.5 px-2 text-right">W / L / T</th>
                    <th className="py-1.5 pl-2 text-right">Exact signed-rank p / Holm</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {round2Summary.pairedVsR2.map((pr) => (
                    <tr key={pr.againstArm}>
                      <td className="py-1.5 pr-3 text-slate-800">{pr.label}</td>
                      <td className="py-1.5 px-2 text-right tabular-nums font-medium">
                        {pr.deltaRecall
                          ? `${pr.deltaRecall.mean >= 0 ? "+" : ""}${(pr.deltaRecall.mean * 100).toFixed(1)}% [${(pr.deltaRecall.ciLow * 100).toFixed(1)}, ${(pr.deltaRecall.ciHigh * 100).toFixed(1)}]`
                          : "—"}
                      </td>
                      <td className="py-1.5 px-2 text-right tabular-nums">
                        {pr.wins} / {pr.losses} / {pr.ties}
                      </td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">
                        {pr.wilcoxonP.toFixed(4)} / {pr.holm.toFixed(4)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="text-[11px] leading-relaxed text-slate-700 rounded-xl border border-blue-200 bg-blue-50/50 px-3.5 py-2.5">
              <strong>What changed?</strong> Round 2 matched 31 included references versus 16 for a legacy simulation.
              Only 10 reviews differed. Deterministic and single-query AI strategies each matched 37.
              The only contrast surviving adjustment was against pasted review titles.
              <br /><strong>Separate 12-topic stress test.</strong> A disappearing example flagged 6 of 21 edits
              with fewer withheld hits and 13 of 75 other edits. This is the same paired ID check available in a results table. The correction workflow has no measured usability advantage yet.
            </p>
          </section>
        )}

        {/* REAL 25-QUESTION PILOT RESULTS (HELD-OUT FROZEN) */}
        {heldOut && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">
                    Pilot Round 1 — Frozen Held-Out Results (n = {heldOut.topicCount})
                  </h2>
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                    Live Gemini {heldOut.geminiOk}/{heldOut.topicCount} · 0 fallbacks
                  </span>
                  <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                    OpenAlex {heldOut.totalOpenAlexRequests - heldOut.openAlexFailures}/{heldOut.totalOpenAlexRequests} OK · ${heldOut.totalCostUsd.toFixed(3)}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">{heldOut.note}</p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2 pr-3">Arm</th>
                    <th className="py-2 px-2 text-right">Budget</th>
                    <th className="py-2 px-2 text-right">Reqs</th>
                    <th className="py-2 px-2 text-right">Cost</th>
                    <th className="py-2 px-2 text-right">Unique [95% CI]</th>
                    <th className="py-2 px-2 text-right">Dup %</th>
                    <th className="py-2 px-2 text-right">Out B (100)</th>
                    <th className="py-2 px-2 text-right">Miss B (100)</th>
                    <th className="py-2 pl-2 text-right">Ret. B</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {heldOut.rows.map((row) => (
                    <tr key={row.arm} className={row.code === "E" ? "bg-emerald-50/40" : ""}>
                      <td className="py-2.5 pr-3 font-medium text-slate-900">
                        <span className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded bg-slate-900 text-[10px] font-bold text-white">
                          {row.code}
                        </span>
                        {row.label}
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums">{row.budget}</td>
                      <td className="py-2.5 px-2 text-right tabular-nums">{row.requests}</td>
                      <td className="py-2.5 px-2 text-right tabular-nums">${row.costUsd.toFixed(3)}</td>
                      <td className="py-2.5 px-2 text-right tabular-nums font-semibold">
                        {row.uniqueWorkIds
                          ? `${row.uniqueWorkIds.mean.toFixed(1)} [${row.uniqueWorkIds.ciLow.toFixed(1)}, ${row.uniqueWorkIds.ciHigh.toFixed(1)}]`
                          : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums">
                        {row.duplicateRate ? `${(row.duplicateRate.mean * 100).toFixed(1)}%` : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums text-emerald-700 font-medium">
                        {row.outsideArmB ? row.outsideArmB.mean.toFixed(1) : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums text-amber-800">
                        {row.armBAbsent ? row.armBAbsent.mean.toFixed(1) : "—"}
                      </td>
                      <td className="py-2.5 pl-2 text-right tabular-nums text-blue-700 font-medium">
                        {(row.retentionOfB * 100).toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {chartData.length > 0 && (
              <div className="h-[240px] w-full pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="arm" tick={{ fontSize: 10, fill: "#475569" }} />
                    <YAxis tick={{ fontSize: 10, fill: "#475569" }} />
                    <Tooltip contentStyle={{ borderRadius: "12px", border: "1px solid #E2E8F0", fontSize: "11px" }} />
                    <Legend wrapperStyle={{ fontSize: "11px" }} />
                    <Bar dataKey="Unique IDs" fill="#2563EB" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="Outside B (100)" fill="#10B981" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="Missed from B (100)" fill="#F59E0B" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            <p className="text-[11px] leading-relaxed text-slate-600 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <strong>Honest finding:</strong> Simpler single-query arms (<code>C</code>,{" "}
              <code>D</code>) cost <strong>1/3 as much</strong> ($0.001 vs $0.003/topic), had{" "}
              <strong>0% duplicates</strong> (vs 12.0% for <code>E</code>), and returned more IDs
              outside <code>B</code>. Blindspot <code>E</code> retained more of <code>B</code>{" "}
              (<strong>29.5%</strong> vs 22.6% / 13.6%). Recall superiority cannot be concluded
              without blinded human relevance labels.
            </p>
          </section>
        )}

        {/* Real Preliminary Audit Replay (NOT a multi-topic benchmark) */}
        {preliminaryAuditReplay && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[15px] font-semibold tracking-tight text-slate-900 inline-flex items-center gap-1.5">
                    <Scale className="h-4 w-4 text-slate-700" />
                    Preliminary Single-Question Audit Probe (Real OpenAlex Replay)
                  </h2>
                  <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                    n = 1 · not a benchmark
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  Source: <code className="font-mono">{preliminaryAuditReplay.sourceFile}</code> ·{" "}
                  Question: &ldquo;{preliminaryAuditReplay.question}&rdquo; ·{" "}
                  {preliminaryAuditReplay.totalAttemptsLogged} physical attempts logged (
                  {preliminaryAuditReplay.rateLimit429Count} HTTP 429 throttles).
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2 pr-3">Strategy</th>
                    <th className="py-2 px-3 text-right">OK Calls</th>
                    <th className="py-2 px-3 text-right">Slots</th>
                    <th className="py-2 px-3 text-right">Unique IDs</th>
                    <th className="py-2 px-3 text-right">Outside Orig 20</th>
                    <th className="py-2 px-3 text-right">Outside Deep 60</th>
                    <th className="py-2 pl-3 text-right">Deep 60 Absent</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preliminaryAuditReplay.rows.map((row) => (
                    <tr key={row.arm} className={row.arm === "mixed" ? "bg-emerald-50/40" : ""}>
                      <td className="py-2.5 pr-3 font-medium text-slate-900">{row.label}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-slate-700">{row.successfulRequests}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-slate-700">{row.slots}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-slate-900">{row.uniqueIds}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-blue-700">{row.outsideOrig20}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-emerald-700">{row.outsideDeep60}</td>
                      <td className="py-2.5 pl-3 text-right tabular-nums text-amber-800">{row.deep60Absent}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 flex items-start gap-1.5 text-[11px] text-slate-500">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {preliminaryAuditReplay.disclaimer}
            </p>
          </section>
        )}

        {/* Experimental Arms + Discipline Coverage Chart */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <section className="lg:col-span-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <h2 className="text-[15px] font-semibold tracking-tight text-slate-900 inline-flex items-center gap-1.5 mb-3">
              <FlaskConical className="h-4 w-4 text-slate-700" />
              Five Matched-Budget Comparison Arms
            </h2>
            <div className="space-y-2">
              {ARM_LIST.map((arm) => (
                <div
                  key={arm.code}
                  className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2.5 text-xs"
                >
                  <div className="flex items-start gap-2.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-[11px] font-bold text-white">
                      {arm.code}
                    </span>
                    <div>
                      <p className="font-semibold text-slate-900">{arm.name}</p>
                      <p className="text-[11px] text-slate-600">{arm.role}</p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10.5px] font-medium text-slate-700">
                    {arm.budget}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="lg:col-span-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <h2 className="text-[15px] font-semibold tracking-tight text-slate-900 mb-1">
              Discipline Coverage (Prepared Corpus)
            </h2>
            <p className="text-xs text-slate-500 mb-3">
              Strict 20/80 dev vs. held-out split across 10 disciplines in{" "}
              <code className="font-mono">benchmark/topics.json</code>.
            </p>
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={disciplines} margin={{ top: 8, right: 8, left: -18, bottom: 42 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="discipline"
                    tick={{ fontSize: 10, fill: "#475569" }}
                    angle={-28}
                    textAnchor="end"
                    interval={0}
                    height={60}
                  />
                  <YAxis tick={{ fontSize: 10, fill: "#475569" }} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: "12px",
                      border: "1px solid #E2E8F0",
                      fontSize: "11px",
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                  <Bar dataKey="dev" name="Dev (tuning)" stackId="a" fill="#2563EB" isAnimationActive={false} />
                  <Bar dataKey="heldOut" name="Held-out (eval)" stackId="a" fill="#8B5CF6" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>

        {/* Staged Execution Plan & Quota Math */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-[15px] font-semibold tracking-tight text-slate-900 inline-flex items-center gap-1.5">
                <Database className="h-4 w-4 text-slate-700" />
                Historical benchmark plan and nominal OpenAlex costs
              </h2>
              <p className="text-xs text-slate-500">
                Computed from OpenAlex documented search pricing ($0.001/page; $0.10/day keyless vs. $1.00/day free key).
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <th className="py-2 pr-3">Stage</th>
                  <th className="py-2 px-3 text-right">Topics</th>
                  <th className="py-2 px-3 text-right">Est. Requests</th>
                  <th className="py-2 px-3 text-right">Nominal Cost</th>
                  <th className="py-2 px-3 text-right">Days (Free Key)</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 pl-3">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stages.map((s) => (
                  <tr key={s.stage}>
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">{s.title}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{s.topicCount}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{s.totalRequests.toLocaleString()}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">${s.nominalCostUsd.toFixed(3)}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{s.daysFreeKey}</td>
                    <td className="py-2.5 px-3">
                      <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        {s.topicCount === 25 && heldOut ? "Pilot complete" : "Deferred"}
                      </span>
                    </td>
                    <td className="py-2.5 pl-3 text-[11px] text-slate-600 max-w-md">{s.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Limitations */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600 sm:p-5">
          <p className="font-semibold text-slate-800 mb-1.5">Methodological Limitations</p>
          <ul className="list-disc pl-4 space-y-1">
            <li>
              The large runs are deferred. The medical benchmark covers published review inclusions.
              The separate 100-topic list lacks independently judged relevance labels.
            </li>
            <li>
              AI-assisted relevance annotations are stored separately from human ground truth and
              never silently pooled into recall or precision metrics.
            </li>
            <li>
              Pilot bootstrap intervals (1,000 iterations, Round 2 recall uses 10,000) require <code>n ≥ 2</code>{" "}
              evaluated topics and are never computed on a single-question probe.
            </li>
          </ul>
        </section>
      </main>
    </div>
  );
}

function StatCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: number;
  sub: string;
  accent: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-[11px] font-medium text-slate-500">{label}</p>
      <p className={`mt-1.5 text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl ${accent}`}>
        {value}
      </p>
      <p className="mt-1 text-[11px] text-slate-500">{sub}</p>
    </div>
  );
}
