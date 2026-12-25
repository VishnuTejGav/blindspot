"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Loader2,
  Plus,
  RotateCcw,
} from "lucide-react";
import type { EvidenceComparison, Publication, SearchMutation } from "@/lib/types";

interface StressTestPanelProps {
  mutations: SearchMutation[];
  publications: Publication[];
  comparison: EvidenceComparison;
  baselineMutationId: string;
  activeMutationIds: Set<string>;
  highlightedMutationId: string | null;
  lastToggleFeedback: string | null;
  onToggleMutation: (mutationId: string) => void;
  onEnableAll: () => void;
  onBaselineOnly: () => void;
  onHighlightMutation: (mutationId: string | null) => void;
  onAddCustomTerm: (term: string) => Promise<void>;
  onSaveSnapshot: () => void;
  isAddingCustomTerm: boolean;
}

export function StressTestPanel({
  mutations,
  publications,
  comparison,
  baselineMutationId,
  activeMutationIds,
  highlightedMutationId,
  lastToggleFeedback,
  onToggleMutation,
  onEnableAll,
  onBaselineOnly,
  onHighlightMutation,
  onAddCustomTerm,
  onSaveSnapshot,
  isAddingCustomTerm,
}: StressTestPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [customInput, setCustomInput] = useState("");
  const [savedToast, setSavedToast] = useState(false);

  const inactiveCount = mutations.filter((m) => !activeMutationIds.has(m.id)).length;
  const lostCount = publications.filter(
    (p) => !p.retrievedBy.some((id) => activeMutationIds.has(id))
  ).length;

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customInput.trim();
    if (trimmed.length < 2 || isAddingCustomTerm) return;
    await onAddCustomTerm(trimmed);
    setCustomInput("");
  };

  const handleSave = () => {
    onSaveSnapshot();
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2200);
  };

  return (
    <aside className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden flex flex-col">
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3.5 text-left hover:bg-slate-50/70 transition-colors"
        aria-expanded={!collapsed}
      >
        <div>
          <h2 className="text-[14px] font-semibold tracking-tight text-slate-900">
            Active Terminology
          </h2>
          <p className="text-[11px] text-slate-500">
            Toggle terms to stress-test retrieval sensitivity
          </p>
        </div>
        {collapsed ? (
          <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" />
        ) : (
          <ChevronUp className="h-4 w-4 text-slate-500 shrink-0" />
        )}
      </button>

      {!collapsed && (
        <div className="flex flex-col gap-3 p-4">
          {/* Dynamic feedback banner when user toggles a term */}
          {(lastToggleFeedback || lostCount > 0) && (
            <div
              className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-900"
              role="status"
              aria-live="polite"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                <div>
                  <p className="font-medium">
                    {lastToggleFeedback ??
                      `${lostCount} publication${lostCount === 1 ? " is" : "s are"} no longer present in the active result set.`}
                  </p>
                  {inactiveCount > 0 && (
                    <button
                      type="button"
                      onClick={onEnableAll}
                      className="mt-1 inline-flex items-center gap-1 font-semibold text-amber-900 underline underline-offset-2 hover:text-amber-950"
                    >
                      Restore all variations
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Quick control buttons */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={onEnableAll}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 transition-colors"
            >
              Enable all
            </button>
            <button
              type="button"
              onClick={onBaselineOnly}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 transition-colors"
            >
              Disable alternatives
            </button>
            <button
              type="button"
              onClick={onEnableAll}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 font-medium text-slate-600 hover:bg-slate-50 transition-colors"
              title="Reset to full variation set"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>

          {/* Toggleable terminology rows */}
          <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-0.5">
            {mutations.map((m) => {
              const contrib = comparison.perMutation.find((c) => c.mutationId === m.id);
              const isBase = m.id === baselineMutationId;
              const isActive = activeMutationIds.has(m.id);
              const isHighlighted = highlightedMutationId === m.id;

              return (
                <div
                  key={m.id}
                  className={`group rounded-xl border p-2.5 transition-colors ${
                    isHighlighted
                      ? "border-slate-900 bg-slate-50"
                      : isActive
                        ? "border-slate-200 bg-white hover:border-slate-300"
                        : "border-amber-200/80 bg-amber-50/40"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      id={`mut-toggle-${m.id}`}
                      type="checkbox"
                      checked={isActive}
                      onChange={() => onToggleMutation(m.id)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-blue-600 cursor-pointer shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <label
                        htmlFor={`mut-toggle-${m.id}`}
                        className="flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span
                          className={`text-xs font-medium leading-tight truncate ${
                            isActive ? "text-slate-900" : "text-slate-500 line-through"
                          }`}
                        >
                          {m.shortLabel}
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                            isBase
                              ? "bg-blue-50 text-blue-700"
                              : (contrib?.newVsBaselineCount ?? 0) > 0
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {isBase
                            ? `${contrib?.retrievedCount ?? 0} base`
                            : `+${contrib?.newVsBaselineCount ?? 0}`}
                        </span>
                      </label>
                      <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500">
                        <span>
                          {isBase
                            ? `${contrib?.exclusiveCount ?? 0} baseline-only`
                            : `${contrib?.exclusiveCount ?? 0} exclusive · ${contrib?.potentiallyRelevantNewCount ?? 0} score ≥55`}
                        </span>
                        <button
                          type="button"
                          onClick={() => onHighlightMutation(isHighlighted ? null : m.id)}
                          className="font-medium text-blue-600 hover:text-blue-800 no-print"
                        >
                          {isHighlighted ? "Unfocus" : "Isolate"}
                        </button>
                      </div>
                      {!isBase && <details className="mt-1 text-xs text-slate-600">
                        <summary className="cursor-pointer">{m.source === "gemini" ? "Gemini perspective" : "Search details"}</summary>
                        <p className="break-words font-medium">{m.executedQuery}</p>
                        <p>{m.explanation}</p>
                      </details>}
                      {m.changesScope && !isBase && (
                        <span className="mt-1 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-600">
                          Scope shift
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Add custom terminology (executes real OpenAlex query) */}
          <form onSubmit={handleCustomSubmit} className="border-t border-slate-100 pt-3 no-print">
            <label htmlFor="custom-term-input" className="block text-[11px] font-medium text-slate-700 mb-1.5">
              Test custom term (live OpenAlex)
            </label>
            <div className="flex gap-1.5">
              <input
                id="custom-term-input"
                type="text"
                value={customInput}
                onChange={(e) => setCustomInput(e.target.value)}
                placeholder="e.g., circadian disruption"
                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                disabled={isAddingCustomTerm}
              />
              <button
                type="submit"
                disabled={customInput.trim().length < 2 || isAddingCustomTerm}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 transition-colors shrink-0"
              >
                {isAddingCustomTerm ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                Test
              </button>
            </div>
          </form>

          {/* Save snapshot locally */}
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors no-print"
          >
            <Bookmark className="h-3.5 w-3.5 text-slate-500" />
            {savedToast ? "Saved locally in browser" : "Save configuration locally"}
          </button>
        </div>
      )}
    </aside>
  );
}
