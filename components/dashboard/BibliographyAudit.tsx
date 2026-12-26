"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  FileUp,
  Info,
  Loader2,
  Search,
  Sparkles,
  Upload,
  XCircle,
} from "lucide-react";
import {
  computeDeterministicGapReport,
  type EpistemicStatus,
  type MissingCauseCode,
  type PerspectiveGap,
} from "@/lib/analysis/gapAnalysis";
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_REFERENCES,
  type ImportFormat,
} from "@/lib/bibliography/parser";
import {
  SAMPLE_AMBIGUOUS_TITLES_SLEEP,
  SAMPLE_BIBTEX_SLEEP,
  type ResolvedCandidate,
  type ResolvedReferenceItem,
} from "@/lib/bibliography/types";
import { triggerBrowserDownload } from "@/lib/export";
import type { AnalysisResult } from "@/lib/types";

interface ParseSummary {
  detectedFormat: string;
  totalParsed: number;
  uniqueCount: number;
  duplicateCount: number;
  skippedCount: number;
  truncated: boolean;
}

interface BibliographyAuditProps {
  demoOnly: boolean;
  activeAnalysis: AnalysisResult | null;
  demoSlug?: "sleep-academic" | "social-media-mental-health" | "ml-bearing-failures";
  onBack?: () => void;
  onSendToKnownPapers?: (ids: string[], loadDemoSlug?: string) => void;
  onRunSuggestedQuery?: (query: string) => void;
}

const EPISTEMIC_META: Record<EpistemicStatus, { label: string; className: string }> = {
  verified_observation: {
    label: "Verified observation",
    className: "border-blue-200 bg-blue-50 text-blue-800",
  },
  deterministic_calculation: {
    label: "Deterministic calculation",
    className: "border-slate-200 bg-slate-100 text-slate-700",
  },
  experimentally_supported: {
    label: "Experimentally supported",
    className: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  ai_hypothesis: {
    label: "AI-generated hypothesis",
    className: "border-violet-200 bg-violet-50 text-violet-800",
  },
  insufficient_evidence: {
    label: "Insufficient evidence",
    className: "border-amber-200 bg-amber-50 text-amber-900",
  },
};

const CAUSE_LABELS: Record<MissingCauseCode, { label: string; className: string }> = {
  in_other_variation: {
    label: "Found in another variation",
    className: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
  missing_query_concept: {
    label: "Missing query term",
    className: "bg-amber-50 text-amber-900 border-amber-200",
  },
  date_filter_exclusion: {
    label: "Excluded by year filter",
    className: "bg-orange-50 text-orange-900 border-orange-200",
  },
  possible_ranking_displacement: {
    label: "Possible ranking displacement",
    className: "bg-slate-100 text-slate-700 border-slate-200",
  },
  unindexed_or_unmatched: {
    label: "Unmatched / ambiguous",
    className: "bg-red-50 text-red-800 border-red-200",
  },
};

const STATUS_BADGE: Record<ResolvedReferenceItem["status"], { label: string; className: string }> = {
  matched: { label: "Matched", className: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  ambiguous: { label: "Ambiguous", className: "bg-amber-50 text-amber-900 border-amber-200" },
  unmatched: { label: "Unmatched", className: "bg-slate-100 text-slate-700 border-slate-200" },
  duplicate: { label: "Duplicate", className: "bg-slate-100 text-slate-500 border-slate-200" },
};

function EpistemicBadge({ status }: { status: EpistemicStatus }) {
  const meta = EPISTEMIC_META[status];
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium ${meta.className}`}>
      {meta.label}
    </span>
  );
}

export function BibliographyAudit({
  demoOnly,
  activeAnalysis,
  demoSlug = "sleep-academic",
  onBack,
  onSendToKnownPapers,
  onRunSuggestedQuery,
}: BibliographyAuditProps) {
  const defaultQuestion =
    activeAnalysis?.researchQuery.question ??
    "How does sleep deprivation affect academic performance?";

  const [question, setQuestion] = useState(defaultQuestion);
  const [rawText, setRawText] = useState("");
  const [format, setFormat] = useState<ImportFormat>("auto");
  const [resolveMode, setResolveMode] = useState<"demo" | "live">(demoOnly ? "demo" : "live");
  const [usedSource, setUsedSource] = useState<"saved_demo" | "live_openalex" | null>(null);
  const [isResolving, setIsResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [parseSummary, setParseSummary] = useState<ParseSummary | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [items, setItems] = useState<ResolvedReferenceItem[]>([]);
  const [demoSnapshot, setDemoSnapshot] = useState<AnalysisResult | null>(
    activeAnalysis?.demoSlug === demoSlug ? activeAnalysis : null
  );

  // Optional AI perspective gap hypotheses
  const [aiGaps, setAiGaps] = useState<PerspectiveGap[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiMeta, setAiMeta] = useState<{ provider: string; model?: string; note?: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const effectiveAnalysis = useMemo(() => {
    if (activeAnalysis) return activeAnalysis;
    if (usedSource === "saved_demo" && demoSnapshot) return demoSnapshot;
    return null;
  }, [activeAnalysis, usedSource, demoSnapshot]);

  const baselineQuery = useMemo(() => {
    if (effectiveAnalysis) {
      return (
        effectiveAnalysis.snapshots.find((s) => s.mutationId === "mut_baseline")?.executedQuery ??
        effectiveAnalysis.researchQuery.question
      );
    }
    return question;
  }, [effectiveAnalysis, question]);

  const gapReport = useMemo(() => {
    if (items.length === 0) return null;
    return computeDeterministicGapReport(baselineQuery, items, effectiveAnalysis);
  }, [baselineQuery, items, effectiveAnalysis]);

  const counts = useMemo(() => {
    return items.reduce(
      (acc, r) => {
        acc[r.status] = (acc[r.status] ?? 0) + 1;
        return acc;
      },
      { matched: 0, ambiguous: 0, unmatched: 0, duplicate: 0 } as Record<
        ResolvedReferenceItem["status"],
        number
      >
    );
  }, [items]);

  const matchedWorkIds = useMemo(() => {
    return items
      .filter((i) => i.status === "matched" && i.selectedWorkId)
      .map((i) => i.selectedWorkId as string);
  }, [items]);

  async function ensureDemoSnapshot() {
    if (activeAnalysis?.demoSlug === demoSlug) {
      setDemoSnapshot(activeAnalysis);
      return activeAnalysis;
    }
    if (demoSnapshot?.demoSlug === demoSlug) return demoSnapshot;
    try {
      const res = await fetch(`/api/demos/${encodeURIComponent(demoSlug)}`);
      if (res.ok) {
        const data = (await res.json()) as AnalysisResult;
        setDemoSnapshot(data);
        return data;
      }
    } catch {
      // Ignore; gap report still works deterministically without snapshot ranks
    }
    return null;
  }

  async function resolveInput(
    overrideText?: string,
    overrideFormat?: ImportFormat,
    overrideMode?: "demo" | "live"
  ) {
    const textToParse = (overrideText ?? rawText).trim();
    const targetFormat = overrideFormat ?? format;
    const targetMode = overrideMode ?? resolveMode;

    if (textToParse.length < 2) {
      setResolveError("Paste DOIs, BibTeX, RIS, publication titles, or load the real sample bibliography.");
      return;
    }
    if (new TextEncoder().encode(textToParse).byteLength > MAX_IMPORT_BYTES) {
      setResolveError(`Input exceeds ${MAX_IMPORT_BYTES.toLocaleString()} bytes. Import up to ${MAX_IMPORT_REFERENCES} references at a time.`);
      return;
    }

    setIsResolving(true);
    setResolveError(null);
    setAiGaps([]);
    setAiMeta(null);

    try {
      if (targetMode === "demo") {
        await ensureDemoSnapshot();
      }
      const res = await fetch("/api/resolve-references", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawText: textToParse,
          format: targetFormat,
          mode: targetMode,
          demoSlug,
        }),
      });
      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload.error ?? `Resolution failed (HTTP ${res.status}).`);
      }
      setParseSummary(payload.parseSummary);
      setItems(payload.items ?? []);
      setWarnings(payload.warnings ?? []);
      setUsedSource(payload.source ?? targetMode);
    } catch (err) {
      setResolveError(err instanceof Error ? err.message : "Could not resolve references.");
    } finally {
      setIsResolving(false);
    }
  }

  function handleLoadSample(kind: "bibtex" | "ambiguous") {
    const text = kind === "bibtex" ? SAMPLE_BIBTEX_SLEEP : SAMPLE_AMBIGUOUS_TITLES_SLEEP;
    const fmt: ImportFormat = kind === "bibtex" ? "bibtex" : "auto";
    setQuestion("How does sleep deprivation affect academic performance?");
    setRawText(text);
    setFormat(fmt);
    setResolveMode("demo");
    void resolveInput(text, fmt, "demo");
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setResolveError(`File exceeds ${MAX_IMPORT_BYTES.toLocaleString()} bytes. Please split your bibliography into batches of up to ${MAX_IMPORT_REFERENCES} references.`);
      e.target.value = "";
      return;
    }
    const lower = file.name.toLowerCase();
    const inferred: ImportFormat = lower.endsWith(".bib")
      ? "bibtex"
      : lower.endsWith(".ris")
        ? "ris"
        : "auto";
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      setRawText(content);
      setFormat(inferred);
      setResolveError(null);
    };
    reader.onerror = () => setResolveError("Could not read the selected file.");
    reader.readAsText(file);
    e.target.value = "";
  }

  function handleSelectCandidate(localId: string, candidate: ResolvedCandidate) {
    setItems((prev) =>
      prev.map((item) =>
        item.localId === localId
          ? {
              ...item,
              status: "matched",
              selectedWorkId: candidate.workId,
              matchMethod: "user_confirmed",
              selected: candidate,
              note: "Confirmed manually from candidate list.",
            }
          : item
      )
    );
  }

  function handleSkipAmbiguous(localId: string) {
    setItems((prev) =>
      prev.map((item) =>
        item.localId === localId
          ? {
              ...item,
              status: "unmatched",
              selectedWorkId: null,
              matchMethod: "none",
              selected: null,
              note: "Skipped by user — excluded from gap calculations.",
            }
          : item
      )
    );
  }

  async function handleAskGeminiGaps() {
    const matchedRefs = items
      .filter((i) => i.status === "matched" && i.selected)
      .map((i) => ({
        workId: i.selected!.workId,
        title: i.selected!.title,
        concepts: i.selected!.concepts,
      }));
    if (matchedRefs.length === 0) return;

    setAiLoading(true);
    setAiMeta(null);
    try {
      const res = await fetch("/api/gap-analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          baselineQuery,
          references: matchedRefs.slice(0, 25),
        }),
      });
      const payload = await res.json();
      if (!res.ok) {
        setAiMeta({ provider: "deterministic", note: payload.error ?? "AI gap analysis unavailable." });
        return;
      }
      setAiGaps(payload.gaps ?? []);
      setAiMeta({
        provider: payload.providerUsed ?? "deterministic",
        model: payload.model,
        note: payload.fallbackReason,
      });
    } catch {
      setAiMeta({
        provider: "deterministic",
        note: "Could not reach AI gap-analysis endpoint; deterministic observations remain shown.",
      });
    } finally {
      setAiLoading(false);
    }
  }

  function handleExportAudit() {
    if (!gapReport) return;
    const payload = {
      schemaVersion: "blindspot-bibliography-audit/1.0",
      exportedAt: new Date().toISOString(),
      question,
      baselineQuery,
      resolutionSource: usedSource,
      parseSummary,
      warnings,
      privacyNote:
        "Contains OpenAlex catalog identifiers, titles, concepts, deterministic diagnostics, and optional labeled AI hypotheses. No private notes or third-party abstracts exported.",
      references: items.map((i) => ({
        localId: i.localId,
        sourceFormat: i.sourceFormat,
        status: i.status,
        matchMethod: i.matchMethod,
        selectedWorkId: i.selectedWorkId,
        doi: i.selected?.doi ?? i.inputDoi,
        title: i.selected?.title ?? i.inputTitle,
        year: i.selected?.year ?? i.inputYear,
        note: i.note,
      })),
      gapReport,
      aiPerspectiveHypotheses: aiGaps,
      aiMeta,
    };
    triggerBrowserDownload(
      JSON.stringify(payload, null, 2),
      `blindspot-bibliography-audit-${Date.now()}.json`,
      "application/json"
    );
  }

  const allPerspectiveGaps = useMemo(() => {
    const det = gapReport?.perspectiveGaps ?? [];
    return [...det, ...aiGaps];
  }, [gapReport, aiGaps]);

  return (
    <section
      id="bibliography-audit"
      aria-label="Personalized Research Audit"
      className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </button>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              Personalized Research Audit
            </h1>
            <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
              {demoOnly ? "Offline demo mode" : "Live OpenAlex + offline sample"}
            </span>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Import your existing references (DOIs, BibTeX, RIS, titles, or plain text) to check which
            papers appear in your baseline search, flag missing vocabulary, and inspect possible gaps.
          </p>
        </div>

        {gapReport && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onSendToKnownPapers && matchedWorkIds.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  onSendToKnownPapers(
                    matchedWorkIds,
                    usedSource === "saved_demo" ? demoSlug : undefined
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-900 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800"
              >
                Track on Evidence Map
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={handleExportAudit}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export Audit JSON
            </button>
          </div>
        )}
      </div>

      {/* Step 1: Import Form */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">1. Supply your research question & references</h2>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleLoadSample("bibtex")}
              className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              Load real BibTeX demo (6 papers)
            </button>
            <button
              type="button"
              onClick={() => handleLoadSample("ambiguous")}
              className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              Test ambiguous titles
            </button>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_165px_245px]">
          <label className="block text-xs font-medium text-slate-700">
            Research question
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={500}
              placeholder="e.g. How does sleep deprivation affect academic performance?"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </label>

          <label className="block text-xs font-medium text-slate-700">
            Format
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as ImportFormat)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            >
              <option value="auto">Auto-detect</option>
              <option value="doi">DOIs / Work IDs</option>
              <option value="bibtex">BibTeX (.bib)</option>
              <option value="ris">RIS (.ris)</option>
              <option value="titles">Titles (one/line)</option>
              <option value="plaintext">Plain text (APA)</option>
            </select>
          </label>

          <label className="block text-xs font-medium text-slate-700">
            Catalog lookup
            <select
              value={resolveMode}
              onChange={(e) => setResolveMode(e.target.value as "demo" | "live")}
              disabled={demoOnly}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
            >
              <option value="demo">Saved sleep snapshot (offline)</option>
              <option value="live">Live OpenAlex API</option>
            </select>
          </label>
        </div>

        <label className="block text-xs font-medium text-slate-700">
          Paste DOIs, BibTeX, RIS, titles, or APA-style citations (max {MAX_IMPORT_REFERENCES} references / 100 KB)
          <textarea
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            rows={6}
            placeholder={"@article{example2023,\n  title = {...},\n  doi = {10.1007/s41105-023-00457-1}\n}"}
            className="mt-1 w-full rounded-xl border border-slate-300 bg-slate-50/40 p-3 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
          />
        </label>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".bib,.ris,.txt,text/plain"
              onChange={handleFileUpload}
              className="sr-only"
              aria-label="Upload bibliography file"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileUp className="h-3.5 w-3.5" />
              Upload .bib / .ris / .txt
            </button>
            <button
              type="button"
              onClick={() => void resolveInput()}
              disabled={isResolving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {isResolving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Resolving…
                </>
              ) : (
                <>
                  <Upload className="h-3.5 w-3.5" />
                  Resolve & audit bibliography
                </>
              )}
            </button>
          </div>

          <p className="text-[11px] text-slate-500">
            Privacy: parsed server-side without persisting your file. Live mode sends identifiers/titles to OpenAlex.
          </p>
        </div>

        {resolveError && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            {resolveError}
          </div>
        )}
      </div>

      {/* Warnings & Parse Summary */}
      {parseSummary && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700">
              Format: <strong className="uppercase">{parseSummary.detectedFormat}</strong>
            </span>
            <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800 tabular-nums">
              {counts.matched} matched
            </span>
            <span className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 font-semibold text-amber-900 tabular-nums">
              {counts.ambiguous} ambiguous
            </span>
            <span className="rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1 font-medium text-slate-700 tabular-nums">
              {counts.unmatched} unmatched
            </span>
            {counts.duplicate > 0 && (
              <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-600 tabular-nums">
                {counts.duplicate} duplicate{counts.duplicate === 1 ? "" : "s"}
              </span>
            )}
            <span className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 font-medium text-blue-800">
              Source: {usedSource === "saved_demo" ? "Saved OpenAlex CC0 catalog (offline)" : "Live OpenAlex API"}
            </span>
          </div>
          {warnings.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900 space-y-0.5">
              {warnings.map((w, idx) => (
                <p key={idx}>• {w}</p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Step 2: Resolution Review Table */}
      {items.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              2. Review resolved references ({items.length})
            </h2>
            <p className="text-xs text-slate-500">
              Ambiguous matches are never substituted automatically — confirm or skip each candidate.
            </p>
          </div>
          <ul className="divide-y divide-slate-100">
            {items.map((item) => {
              const badge = STATUS_BADGE[item.status];
              const diag = gapReport?.missingDiagnostics.find((d) => d.localId === item.localId);
              return (
                <li key={item.localId} className="px-5 py-3.5 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${badge.className}`}>
                          {item.status === "matched" && <CheckCircle2 className="h-3 w-3" />}
                          {item.status === "ambiguous" && <AlertTriangle className="h-3 w-3" />}
                          {item.status === "unmatched" && <XCircle className="h-3 w-3" />}
                          {badge.label}
                        </span>
                        {item.matchMethod !== "none" && (
                          <span className="text-[10.5px] font-mono text-slate-500">{item.matchMethod}</span>
                        )}
                        {item.status === "matched" && effectiveAnalysis && (
                          diag ? (
                            <span className={`rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium ${CAUSE_LABELS[diag.causeCode].className}`}>
                              {CAUSE_LABELS[diag.causeCode].label}
                            </span>
                          ) : (
                            <span className="rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10.5px] font-medium text-blue-800">
                              In baseline top {effectiveAnalysis.researchQuery.resultsPerQuery}
                            </span>
                          )
                        )}
                      </div>
                      <p className="text-sm font-medium text-slate-900 break-words">
                        {item.selected?.title ?? item.inputTitle ?? item.inputDoi ?? item.inputOpenAlexId ?? "Untitled entry"}
                      </p>
                      <p className="text-xs text-slate-500 break-words">
                        {item.selected ? (
                          <>
                            {item.selected.year ?? "n.d."}
                            {item.selected.venue ? ` · ${item.selected.venue}` : ""}
                            {item.selected.doi ? ` · DOI ${item.selected.doi}` : ""}
                            {` · ${item.selected.workId}`}
                          </>
                        ) : (
                          item.note
                        )}
                      </p>
                    </div>
                    {item.selected && (
                      <a
                        href={`https://openalex.org/${encodeURIComponent(item.selected.workId)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-slate-50 shrink-0"
                      >
                        OpenAlex
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>

                  {/* Interactive candidate picker for ambiguous matches */}
                  {item.status === "ambiguous" && item.candidates.length > 0 && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2">
                      <p className="text-xs font-semibold text-amber-950">
                        Select the matching OpenAlex work, or skip this reference:
                      </p>
                      <div className="space-y-1.5">
                        {item.candidates.map((cand) => (
                          <div
                            key={cand.workId}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200/80 bg-white px-3 py-2 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="font-medium text-slate-900 break-words">{cand.title}</p>
                              <p className="text-[11px] text-slate-500">
                                {cand.year ?? "n.d."} · {cand.workId} · {cand.matchReason}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleSelectCandidate(item.localId, cand)}
                              className="rounded-md bg-blue-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-800 shrink-0"
                            >
                              Select match
                            </button>
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSkipAmbiguous(item.localId)}
                        className="text-xs font-medium text-amber-900 underline"
                      >
                        Skip uncertain match
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Step 3: Gap Analysis & Missing-Paper Diagnostics */}
      {gapReport && (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Missing-Paper Diagnostics */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  3. Missing-paper diagnostics
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {effectiveAnalysis
                    ? `${gapReport.inBaselineCount} of ${gapReport.resolvedCount} matched papers appear in baseline top ${effectiveAnalysis.researchQuery.resultsPerQuery}; ${gapReport.missingFromBaselineCount} absent.`
                    : `${gapReport.resolvedCount} matched papers resolved. Run a live search or track on Evidence Map to compare baseline ranks.`}
                </p>
              </div>
              <EpistemicBadge status="verified_observation" />
            </div>

            {gapReport.missingDiagnostics.length === 0 ? (
              <p className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-900">
                Every resolved imported reference appeared in the baseline top results. Note: this checks only your supplied list, not broader literature recall.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {gapReport.missingDiagnostics.map((d) => {
                  const cause = CAUSE_LABELS[d.causeCode];
                  return (
                    <li key={d.localId} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`rounded border px-1.5 py-0.5 text-[10.5px] font-semibold ${cause.className}`}>
                          {cause.label}
                        </span>
                        <EpistemicBadge status={d.epistemicStatus} />
                      </div>
                      <p className="font-semibold text-slate-900 break-words">{d.title}</p>
                      <p className="text-slate-700 leading-relaxed">{d.summary}</p>
                      <p className="text-slate-500">
                        <strong>Next step:</strong> {d.suggestedAction}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Terminology & Perspective Gap Analysis */}
          <div className="space-y-5">
            {/* Terminology Gaps */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    4. Terminology gaps
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Terms present in your resolved references but absent from your current query.
                  </p>
                </div>
                <EpistemicBadge status="deterministic_calculation" />
              </div>

              {gapReport.terminologyGaps.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No recurring missing terms detected yet (resolve 2+ references or inspect single-paper titles).
                </p>
              ) : (
                <ul className="space-y-2">
                  {gapReport.terminologyGaps.map((g) => (
                    <li
                      key={g.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{g.term}</span>
                          <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 tabular-nums">
                            {g.documentCount}/{g.totalResolved} refs
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          Evidence: {g.evidenceWorkIds.slice(0, 4).join(", ")}
                        </p>
                      </div>
                      {onRunSuggestedQuery && !demoOnly && (
                        <button
                          type="button"
                          onClick={() => onRunSuggestedQuery(g.suggestedQuery)}
                          className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-50 shrink-0"
                        >
                          <Search className="h-3 w-3" />
                          Test query
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Perspective Gaps (Deterministic + Optional Gemini) */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    5. Perspective & scope gaps
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Methodologies, populations, confounders, and measures observed in your list.
                  </p>
                </div>
                {!demoOnly && gapReport.resolvedCount > 0 && (
                  <button
                    type="button"
                    disabled={aiLoading}
                    onClick={() => void handleAskGeminiGaps()}
                    className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-[11px] font-semibold text-violet-800 hover:bg-violet-100 disabled:opacity-50"
                  >
                    {aiLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                    Ask Gemini (optional)
                  </button>
                )}
              </div>

              {aiMeta?.note && (
                <p className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600">
                  {aiMeta.note}
                </p>
              )}
              {aiMeta?.provider === "gemini" && (
                <p className="text-[11px] text-violet-800">
                  Gemini ({aiMeta.model}) returned labeled hypotheses grounded only in CC0 catalog titles/concepts (hallucinated IDs stripped).
                </p>
              )}

              {allPerspectiveGaps.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No additional population, methodology, or confounder patterns flagged deterministically.
                </p>
              ) : (
                <ul className="space-y-2">
                  {allPerspectiveGaps.map((p) => (
                    <li key={p.id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{p.term}</span>
                          <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-slate-700">
                            {p.dimension}
                          </span>
                          <EpistemicBadge status={p.epistemicStatus} />
                        </div>
                        {onRunSuggestedQuery && !demoOnly && (
                          <button
                            type="button"
                            onClick={() => onRunSuggestedQuery(p.suggestedQuery)}
                            className="inline-flex items-center gap-1 rounded border border-blue-200 bg-white px-2 py-0.5 text-[10.5px] font-semibold text-blue-800 hover:bg-blue-50"
                          >
                            Test
                          </button>
                        )}
                      </div>
                      <p className="text-slate-700 leading-relaxed">{p.explanation}</p>
                      {p.evidenceWorkIds.length > 0 && (
                        <p className="text-[11px] text-slate-500">
                          Evidence IDs: {p.evidenceWorkIds.join(", ")}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Scientific disclosures */}
      {gapReport && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-[11px] text-slate-600 space-y-1">
          <p className="font-semibold text-slate-800 flex items-center gap-1.5">
            <Info className="h-3.5 w-3.5" />
            Methodological scope & limits
          </p>
          {gapReport.disclosures.map((line, i) => (
            <p key={i}>• {line}</p>
          ))}
        </div>
      )}
    </section>
  );
}
