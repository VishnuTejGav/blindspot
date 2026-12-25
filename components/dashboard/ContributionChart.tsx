"use client";

import React from "react";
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
import type { EvidenceComparison } from "@/lib/types";

interface ContributionChartProps {
  comparison: EvidenceComparison;
  baselineMutationId: string;
}

export function ContributionChart({ comparison, baselineMutationId }: ContributionChartProps) {
  const data = comparison.perMutation
    .filter((m) => m.mutationId !== baselineMutationId)
    .map((m) => ({
      name: m.shortLabel.length > 18 ? `${m.shortLabel.slice(0, 16)}…` : m.shortLabel,
      fullLabel: m.label,
      "New vs baseline": m.newVsBaselineCount,
      "Exclusive to term": m.exclusiveCount,
      "Shared w/ baseline": Math.max(0, m.retrievedCount - m.newVsBaselineCount),
    }));

  if (data.length === 0) return null;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 print-break-inside-avoid">
      <div className="mb-3">
        <h3 className="text-[15px] font-semibold tracking-tight text-slate-900">
          Retrieval Contribution by Variation
        </h3>
        <p className="text-xs text-slate-500">
          Measured overlap and newly observed papers per controlled OpenAlex query variation.
        </p>
      </div>
      <div className="h-[250px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 12, left: -16, bottom: 24 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
            <XAxis
              dataKey="name"
              tick={{ fontSize: 11, fill: "#475569" }}
              angle={-18}
              textAnchor="end"
              interval={0}
              height={50}
            />
            <YAxis tick={{ fontSize: 11, fill: "#475569" }} allowDecimals={false} />
            <Tooltip
              contentStyle={{
                borderRadius: "12px",
                border: "1px solid #E2E8F0",
                fontSize: "12px",
                boxShadow: "0 8px 20px rgba(15, 23, 42, 0.08)",
              }}
            />
            <Legend wrapperStyle={{ fontSize: "11px", paddingTop: "8px" }} />
            <Bar dataKey="Shared w/ baseline" fill="#8B5CF6" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="New vs baseline" fill="#10B981" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="Exclusive to term" fill="#2563EB" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
