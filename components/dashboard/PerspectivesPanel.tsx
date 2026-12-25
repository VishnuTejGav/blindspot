"use client";

import React, { useMemo, useState } from "react";
import {
  Compass,
  FlaskConical,
  GitBranch,
  Layers,
  Loader2,
  Play,
  Sparkles,
  Users,
  BookOpen,
  ShieldAlert,
} from "lucide-react";
import type { PerspectiveRole, SearchMutation, TerminologySuggestion } from "@/lib/types";

interface PerspectivesPanelProps {
  suggestions: TerminologySuggestion[];
  mutations: SearchMutation[];
  aiProviderUsed: string;
  highlightedMutationId: string | null;
  isTestingPerspective: boolean;
  onIsolateMutation: (mutationId: string | null) => void;
  onTestPerspectiveTerm: (term: string) => Promise<void>;
}

const ROLE_META: Record<
  PerspectiveRole,
  { label: string; short: string; badge: string; icon: React.ComponentType<{ className?: string }> }
> = {
  vocabulary: {
    label: "Alternative vocabulary",
    short: "Vocabulary",
    badge: "bg-blue-50 text-blue-700 border-blue-200",
    icon: BookOpen,
  },
  competing_hypothesis: {
    label: "Competing hypothesis",
    short: "Competing",
    badge: "bg-rose-50 text-rose-700 border-rose-200",
    icon: GitBranch,
  },
  confounder: {
    label: "Confounding variable",
    short: "Confounder",
    badge: "bg-amber-50 text-amber-800 border-amber-200",
    icon: ShieldAlert,
  },
  alternative_explanation: {
    label: "Alternative explanation",
    short: "Alt. explanation",
    badge: "bg-violet-50 text-violet-700 border-violet-200",
    icon: Compass,
  },
  population: {
    label: "Study population",
    short: "Population",
    badge: "bg-cyan-50 text-cyan-800 border-cyan-200",
    icon: Users,
  },
  interdisciplinary: {
    label: "Interdisciplinary lens",
    short: "Interdisciplinary",
    badge: "bg-emerald-50 text-emerald-700 border-emerald-200",
    icon: Layers,
  },
};

function inferRole(item: { perspectiveRole?: PerspectiveRole; category?: string }): PerspectiveRole {
  if (item.perspectiveRole) return item.perspectiveRole;
  if (item.category === "narrower") return "population";
  if (
    item.category === "broader" ||
    item.category === "related_disciplinary" ||
    item.category === "observed_in_corpus"
  ) {
    return "interdisciplinary";
  }
  return "vocabulary";
}

function sourceLabel(source: string): { text: string; className: string } {
  if (source === "gemini") {
    return { text: "Gemini AI", className: "bg-indigo-50 text-indigo-700 border-indigo-200" };
  }
  if (source === "corpus_mining") {
    return { text: "Corpus-mined", className: "bg-slate-100 text-slate-700 border-slate-200" };
  }
  if (source === "acronym" || source === "spelling_rule") {
    return { text: "Rule-based", className: "bg-slate-100 text-slate-700 border-slate-200" };
  }
  if (source === "user") {
    return { text: "User added", className: "bg-slate-900 text-white border-slate-900" };
  }
  return { text: "Dictionary", className: "bg-slate-100 text-slate-700 border-slate-200" };
}

export function PerspectivesPanel({
  suggestions,
  mutations,
  aiProviderUsed,
  highlightedMutationId,
  isTestingPerspective,
  onIsolateMutation,
  onTestPerspectiveTerm,
}: PerspectivesPanelProps) {
  const [roleFilter, setRoleFilter] = useState<"all" | PerspectiveRole>("all");
  const [testingTerm, setTestingTerm] = useState<string | null>(null);

  const items = useMemo(() => {
    const mapByTerm = new Map<string, SearchMutation>();
    for (const m of mutations) {
      for (const t of m.addedTerms) {
        mapByTerm.set(t.toLowerCase().trim(), m);
      }
    }
    return suggestions.map((s) => {
      const role = inferRole(s);
      const linkedMutation = mutations.find(m => m.suggestionId === s.id) ?? mapByTerm.get(s.suggestedTerm.toLowerCase().trim());
      return { sug: s, role, linkedMutation };
    });
  }, [suggestions, mutations]);

  const roleCounts = useMemo(() => {
    const counts = new Map<PerspectiveRole, number>();
    for (const item of items) {
      counts.set(item.role, (counts.get(item.role) ?? 0) + 1);
    }
    return counts;
  }, [items]);

  const filtered = useMemo(
    () => (roleFilter === "all" ? items : items.filter((i) => i.role === roleFilter)),
    [items, roleFilter]
  );

  if (items.length === 0) return null;

  const isGeminiActive = aiProviderUsed === "gemini";

  return (
    <section
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 print-break-inside-avoid"
      aria-labelledby="perspectives-heading"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="perspectives-heading"
              className="text-[15px] font-semibold tracking-tight text-slate-900 inline-flex items-center gap-1.5"
            >
              <FlaskConical className="h-4 w-4 text-slate-700" aria-hidden="true" />
              Research Perspectives &amp; Vocabulary
            </h2>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                isGeminiActive
                  ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                  : "border-slate-200 bg-slate-100 text-slate-700"
              }`}
            >
              {isGeminiActive && <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />}
              {isGeminiActive ? "Gemini suggestions" : "Deterministic suggestions"}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Explore alternative vocabulary, confounders, competing hypotheses, populations, and
            interdisciplinary lenses. Every displayed paper comes from OpenAlex — no stance or
            conclusion claims are generated.
          </p>
        </div>
      </div>

      {/* Perspective role filter chips */}
      <div
        className="mb-3.5 flex flex-wrap gap-1.5 no-print"
        role="group"
        aria-label="Filter research perspectives"
      >
        <button
          type="button"
          onClick={() => setRoleFilter("all")}
          className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
            roleFilter === "all"
              ? "border-slate-900 bg-slate-900 text-white"
              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
          }`}
        >
          All ({items.length})
        </button>
        {(Object.keys(ROLE_META) as PerspectiveRole[]).map((role) => {
          const count = roleCounts.get(role) ?? 0;
          if (count === 0) return null;
          const meta = ROLE_META[role];
          const Icon = meta.icon;
          const active = roleFilter === role;
          return (
            <button
              key={role}
              type="button"
              onClick={() => setRoleFilter(active ? "all" : role)}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                active
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <Icon className="h-3 w-3" aria-hidden="true" />
              {meta.short} ({count})
            </button>
          );
        })}
      </div>

      {/* Perspective cards grid */}
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
        {filtered.map(({ sug, role, linkedMutation }) => {
          const meta = ROLE_META[role];
          const Icon = meta.icon;
          const src = sourceLabel(sug.source);
          const isHighlighted = linkedMutation && highlightedMutationId === linkedMutation.id;
          const isThisTesting = isTestingPerspective && testingTerm === sug.suggestedTerm;

          return (
            <article
              key={sug.id}
              className={`flex flex-col justify-between rounded-xl border p-3 transition-colors ${
                isHighlighted
                  ? "border-slate-900 bg-slate-50"
                  : "border-slate-200 bg-slate-50/40 hover:border-slate-300"
              }`}
            >
              <div>
                <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.badge}`}
                  >
                    <Icon className="h-2.5 w-2.5" aria-hidden="true" />
                    {meta.short}
                  </span>
                  <span
                    className={`rounded-full border px-1.5 py-0.5 text-[9.5px] font-medium ${src.className}`}
                  >
                    {src.text}
                  </span>
                  <span
                    className={`rounded-full border px-1.5 py-0.5 text-[9.5px] font-medium ${
                      sug.changesScope
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-emerald-200 bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    {sug.changesScope ? "Scope shift" : "Check equivalence"}
                  </span>
                </div>

                <p className="text-xs font-semibold text-slate-900">
                  &ldquo;{sug.suggestedTerm}&rdquo;
                </p>
                <p className="mt-0.5 text-[10.5px] text-slate-500">
                  From concept: <span className="font-medium text-slate-700">{sug.originalTerm}</span>
                </p>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">
                  {sug.explanation}
                </p>
              </div>

              <div className="mt-2.5 pt-2 border-t border-slate-200/70 flex items-center justify-between gap-2 no-print">
                {linkedMutation ? (
                  <>
                    <span className="text-[10px] font-medium text-slate-500">
                      Tested in map
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onIsolateMutation(isHighlighted ? null : linkedMutation.id);
                        document.getElementById("map-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[10.5px] font-medium text-blue-700 hover:bg-blue-50 transition-colors"
                    >
                      {isHighlighted ? "Unfocus map" : "Isolate on map"}
                    </button>
                  </>
                ) : (
                  <>
                    <span className="text-[10px] text-slate-500">Not queried yet</span>
                    <button
                      type="button"
                      disabled={isTestingPerspective}
                      onClick={async () => {
                        setTestingTerm(sug.suggestedTerm);
                        try {
                          await onTestPerspectiveTerm(sug.suggestedTerm);
                        } finally {
                          setTestingTerm(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[10.5px] font-medium text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
                    >
                      {isThisTesting ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Play className="h-3 w-3" aria-hidden="true" />
                      )}
                      Test on OpenAlex
                    </button>
                  </>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
