"use client";

import React, { useState } from "react";
import { ArrowRight, CheckCircle2, Sparkles, X } from "lucide-react";

export interface DemoSummary {
  slug: string;
  question: string;
  discipline: string;
  shortLabel: string;
  baselineCount: number;
  totalObservedDistinct: number;
  additionalDistinctCount: number;
  additionalPotentiallyRelevantCount: number;
  variationsTested: number;
  createdAt: string;
}

interface ChallengeModalProps {
  demos: DemoSummary[];
  open: boolean;
  onClose: () => void;
  onOpenDemo: (slug: string) => void;
}

export function ChallengeModal({ demos, open, onClose, onOpenDemo }: ChallengeModalProps) {
  const [selectedSlug, setSelectedSlug] = useState<string>(demos[0]?.slug ?? "");
  const [guess, setGuess] = useState<number>(30);
  const [revealed, setRevealed] = useState<boolean>(false);

  if (!open || demos.length === 0) return null;
  const active = demos.find((d) => d.slug === selectedSlug) ?? demos[0];
  const diff = Math.abs(guess - active.additionalDistinctCount);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="challenge-title"
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 mb-1.5">
              <Sparkles className="h-3 w-3" />
              Blindspot Challenge · Real OpenAlex Data
            </span>
            <h2 id="challenge-title" className="text-lg font-semibold tracking-tight text-slate-900">
              How much do search results overlap?
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            aria-label="Close Blindspot Challenge"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Topic picker */}
          <div className="flex flex-wrap gap-1.5">
            {demos.map((d) => (
              <button
                key={d.slug}
                type="button"
                onClick={() => {
                  setSelectedSlug(d.slug);
                  setRevealed(false);
                }}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  d.slug === active.slug
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {d.shortLabel}
              </button>
            ))}
          </div>

          {/* Prompt */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Research Question · {active.discipline}
            </p>
            <p className="mt-1 text-sm font-semibold text-slate-900">
              &ldquo;{active.question}&rdquo;
            </p>
            <p className="mt-2 text-xs text-slate-600 leading-relaxed">
              Your baseline OpenAlex search retrieved <strong>{active.baselineCount}</strong>{" "}
              top-ranked publications. After testing <strong>{active.variationsTested}</strong>{" "}
              controlled terminology variations (20 results each), how many{" "}
              <strong>additional distinct publications</strong> appeared?
            </p>
          </div>

          {!revealed ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="challenge-guess" className="font-medium text-slate-700">
                  Your estimate:
                </label>
                <span className="text-lg font-bold text-slate-900 tabular-nums">
                  +{guess} papers
                </span>
              </div>
              <input
                id="challenge-guess"
                type="range"
                min={0}
                max={120}
                value={guess}
                onChange={(e) => setGuess(Number(e.target.value))}
                className="w-full accent-emerald-600 cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-slate-400">
                <span>0 (same papers)</span>
                <span>60</span>
                <span>120 (completely different)</span>
              </div>
              <button
                type="button"
                onClick={() => setRevealed(true)}
                className="w-full rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 transition-colors"
              >
                Reveal measured result
              </button>
            </div>
          ) : (
            <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Actual additional distinct papers:{" "}
                    <span className="text-emerald-700">
                      +{active.additionalDistinctCount}
                    </span>{" "}
                    (you guessed +{guess}, off by {diff})
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-700">
                    Across {active.totalObservedDistinct} distinct observed publications,{" "}
                    <strong>{active.additionalPotentiallyRelevantCount}</strong> of the newly
                    discovered papers met Blindspot&rsquo;s lexical cutoff (55/100). Extra searches increase the budget. Review papers for relevance.
                  </p>
                  <p className="mt-1.5 text-[10.5px] text-slate-500">
                    Snapshot retrieved from OpenAlex on{" "}
                    {new Date(active.createdAt).toLocaleDateString()}.
                  </p>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenDemo(active.slug);
                  }}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 transition-colors"
                >
                  Open full Evidence Map
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setRevealed(false)}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Try again
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
