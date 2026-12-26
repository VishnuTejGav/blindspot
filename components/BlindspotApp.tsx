"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  History,
  Info,
  Loader2,
  Play,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import type { AuditAction } from "@/lib/analysis/follow-up";
import { ReferenceCheck, exampleReferences } from "@/components/dashboard/ReferenceCheck";

const BibliographyAudit = dynamic(
  () => import("@/components/dashboard/BibliographyAudit").then((m) => m.BibliographyAudit),
  { ssr: false }
);
import { stressReport, parseReferences } from "@/lib/analysis/stress";
import { BlindspotLogo } from "@/components/BlindspotLogo";
import { ChallengeModal, type DemoSummary } from "@/components/dashboard/ChallengeModal";
import { ContributionChart } from "@/components/dashboard/ContributionChart";
import { PerspectivesPanel } from "@/components/dashboard/PerspectivesPanel";
import { PublicationDrawer } from "@/components/dashboard/PublicationDrawer";
import { StressTestPanel } from "@/components/dashboard/StressTestPanel";
import { EvidenceMap } from "@/components/evidence-map/EvidenceMap";
import { EXAMPLE_QUESTIONS } from "@/lib/examples";
import {
  buildResearchReport,
  exportAsBibtex,
  exportAsCsv,
  exportAsJson,
  triggerBrowserDownload,
} from "@/lib/export";
import type {
  AnalysisResult,
  PipelineStageEvent,
  Publication,
  SavedSnapshotEntry,
} from "@/lib/types";

const STORAGE_SAVED_KEY = "blindspot_saved_snapshots_v1";
const STORAGE_FEEDBACK_KEY = "blindspot_relevance_feedback_v1";

interface BlindspotAppProps {
  demos: DemoSummary[];
  demoOnly: boolean;
}

const STAGE_ORDER: Array<{ key: PipelineStageEvent["stage"]; label: string }> = [
  { key: "parsing", label: "Understanding research question" },
  { key: "baseline", label: "Retrieving baseline evidence" },
  { key: "terminology", label: "Identifying alternative terminology" },
  { key: "mutations", label: "Testing search variations" },
  { key: "deduplicating", label: "Deduplicating publications" },
  { key: "ranking", label: "Ranking discoveries" },
  { key: "comparing", label: "Comparing results" },
];

export function BlindspotApp({ demos, demoOnly }: BlindspotAppProps) {
  const [auditHistory, setAuditHistory] = useState<AuditAction[]>([]);
  const [bibAuditOpen, setBibAuditOpen] = useState(false);
  const [guided, setGuided] = useState(false);
  const [references,setReferences] = useState("");
  const [exact,setExact] = useState(false);
  const [strategies,setStrategies] = useState("");
  const [allowAI,setAllowAI] = useState(false);
  const [comparison,setComparison] = useState<{id:string}>();
  const [questionInput, setQuestionInput] = useState("");
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [stages, setStages] = useState<Record<string, PipelineStageEvent>>({});
  const abortRef = useRef<AbortController | null>(null);

  const [activeMutationIds, setActiveMutationIds] = useState<Set<string>>(new Set());
  const [highlightedMutationId, setHighlightedMutationId] = useState<string | null>(null);
  const [selectedPub, setSelectedPub] = useState<Publication | null>(null);
  const [lastToggleFeedback, setLastToggleFeedback] = useState<string | null>(null);
  const [isAddingCustomTerm, setIsAddingCustomTerm] = useState(false);
  const [isRunningImproved, setIsRunningImproved] = useState(false);
  const [copiedQueryKey, setCopiedQueryKey] = useState<string | null>(null);

  const [challengeOpen, setChallengeOpen] = useState(false);
  const [savedSnapshots, setSavedSnapshots] = useState<SavedSnapshotEntry[]>([]);
  const [showSavedDrawer, setShowSavedDrawer] = useState(false);
  const [userFeedback, setUserFeedback] = useState<Record<string, "relevant" | "irrelevant">>({});
  const [sortDiscoveriesBy, setSortDiscoveriesBy] = useState<"relevance" | "year" | "citations">(
    "relevance"
  );

  // Hydrate locally persisted snapshots & relevance feedback
  useEffect(() => {
    try {
      const rawSaved = localStorage.getItem(STORAGE_SAVED_KEY);
      if (rawSaved) setSavedSnapshots(JSON.parse(rawSaved));
      const rawFb = localStorage.getItem(STORAGE_FEEDBACK_KEY);
      if (rawFb) setUserFeedback(JSON.parse(rawFb));
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const persistFeedback = useCallback((next: Record<string, "relevant" | "irrelevant">) => {
    setUserFeedback(next);
    try {
      localStorage.setItem(STORAGE_FEEDBACK_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
  }, []);

  const applyAnalysis = useCallback((result: AnalysisResult) => {
    setAuditHistory([]);
    setGuided(false);
    setComparison(undefined);
    setAllowAI(false);
    setAnalysis(result);
    setActiveMutationIds(new Set(result.mutations.map((m) => m.id)));
    setHighlightedMutationId(null);
    setSelectedPub(null);
    setLastToggleFeedback(null);
    setErrorMsg(null);
  }, []);

  const runLiveAnalysis = useCallback(
    async (question: string, edits?:string[]) => {
      const trimmed = question.trim();
      if (trimmed.length < 4) {
        setErrorMsg("Please enter a research question of at least 4 characters.");
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setQuestionInput(trimmed);
      setIsAnalyzing(true);
      setErrorMsg(null);
      setStages({});

      try {
        const res = await fetch("/api/analyze", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
          },
          body: JSON.stringify({ question: trimmed, strategies: edits, allowAI: !edits && allowAI, resultsPerQuery: 20, maxVariations: 6 }),
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload.error ?? `Request failed (HTTP ${res.status}).`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let received = false;

        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            if (!received) throw new Error("Analysis interrupted. Please retry or open a saved example.");
            break;
          }
          buffer += decoder.decode(value, { stream: true });

          const chunks = buffer.split("\n\n");
          buffer = chunks.pop() ?? "";

          for (const chunk of chunks) {
            const eventMatch = chunk.match(/^event:\s*(.+)$/m);
            const dataMatch = chunk.match(/^data:\s*(.+)$/m);
            if (!eventMatch || !dataMatch) continue;
            const eventName = eventMatch[1].trim();
            const payload = JSON.parse(dataMatch[1]);

            if (eventName === "stage") {
              const ev = payload as PipelineStageEvent;
              setStages((prev) => ({ ...prev, [ev.stage]: ev }));
            } else if (eventName === "result") {
              received = true;
              applyAnalysis(payload as AnalysisResult);
            } else if (eventName === "error") {
              throw new Error(payload.message ?? "Analysis failed.");
            }
          }
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          setErrorMsg("Analysis cancelled.");
        } else {
          setErrorMsg(err instanceof Error ? err.message : "Could not complete analysis.");
        }
      } finally {
        setIsAnalyzing(false);
      }
    },
    [applyAnalysis,allowAI]
  );

  const openSavedDemo = useCallback(
    async (slug: string, examples = false, customRefs?: string) => {
      setErrorMsg(null);
      setIsAnalyzing(true);
      setBibAuditOpen(false);
      setStages({});
      try {
        const res = await fetch(`/api/demos/${encodeURIComponent(slug)}`);
        if (!res.ok) throw new Error("Saved demonstration could not be loaded.");
        const demo = (await res.json()) as AnalysisResult;
        setQuestionInput(demo.researchQuery.question);
        setReferences(customRefs !== undefined ? customRefs : examples ? exampleReferences : "");
        applyAnalysis(demo);
        setGuided(examples && customRefs === undefined);
        if (examples || customRefs) {
          requestAnimationFrame(() =>
            requestAnimationFrame(() =>
              document.getElementById("known-paper-check")?.scrollIntoView({ block: "start" })
            )
          );
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Could not load saved demo.");
      } finally {
        setIsAnalyzing(false);
      }
    },
    [applyAnalysis]
  );

  const handleToggleMutation = useCallback(
    (mutationId: string) => {
      if (!analysis) return;
      const next = new Set(activeMutationIds);
      const wasActive = next.has(mutationId);
      if (wasActive) {
        next.delete(mutationId);
      } else {
        next.add(mutationId);
      }
      setActiveMutationIds(next);

      const mut = analysis.mutations.find((m) => m.id === mutationId);
      if (wasActive && mut) {
        const nowAbsent = analysis.publications.filter(
          (p) => !p.retrievedBy.some((id) => next.has(id))
        ).length;
        const exclusiveLost = analysis.publications.filter(
          (p) =>
            p.retrievedBy.includes(mutationId) &&
            !p.retrievedBy.some((id) => next.has(id))
        ).length;
        setLastToggleFeedback(
          `Disabled "${mut.shortLabel}": ${nowAbsent} publication${nowAbsent === 1 ? " is" : "s are"} no longer present in the active result set (${exclusiveLost} removed by this toggle).`
        );
      } else if (mut) {
        const nowAbsent = analysis.publications.filter(
          (p) => !p.retrievedBy.some((id) => next.has(id))
        ).length;
        setLastToggleFeedback(
          nowAbsent === 0
            ? `Restored "${mut.shortLabel}". All ${analysis.publications.length} observed publications are active.`
            : `Enabled "${mut.shortLabel}". ${nowAbsent} publication${nowAbsent === 1 ? "" : "s"} remain excluded.`
        );
      }
    },
    [analysis, activeMutationIds]
  );

  const handleEnableAll = useCallback(() => {
    if (!analysis) return;
    setActiveMutationIds(new Set(analysis.mutations.map((m) => m.id)));
    setLastToggleFeedback(null);
  }, [analysis]);

  const handleBaselineOnly = useCallback(() => {
    if (!analysis) return;
    const onlyBase = new Set(["mut_baseline"]);
    setActiveMutationIds(onlyBase);
    const lost = analysis.publications.filter((p) => !p.inBaseline).length;
    setLastToggleFeedback(
      `Baseline only active: ${lost} additionally discovered publication${lost === 1 ? " is" : "s are"} excluded from your active result set.`
    );
  }, [analysis]);

  const handleAddCustomTerm = useCallback(
    async (term: string) => {
      if (!analysis) return;
      setIsAddingCustomTerm(true);
      setErrorMsg(null);
      try {
        const res = await fetch("/api/query", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "custom_term",
            customTerm: term,
            analysis,
          }),
        });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload.error ?? "Custom term search failed.");
        const updated = payload.analysis as AnalysisResult;
        setAnalysis(updated);
        setActiveMutationIds((prev) => new Set([...prev, payload.addedMutationId]));
        const contrib = updated.comparison.perMutation.find(
          (m) => m.mutationId === payload.addedMutationId
        );
        setLastToggleFeedback(
          `Tested live term "${term}": retrieved ${contrib?.retrievedCount ?? 0} works (+${contrib?.newVsBaselineCount ?? 0} absent from baseline).`
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to test custom term.");
      } finally {
        setIsAddingCustomTerm(false);
      }
    },
    [analysis]
  );

  const handleExecuteImprovedQuery = useCallback(async () => {
    if (!analysis) return;
    setIsRunningImproved(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "improved_query",
          queryString: analysis.recommendedStrategy.recommendedOpenAlexQuery,
          analysis,
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Failed to execute improved query.");
      const updated = payload.analysis as AnalysisResult;
      setAnalysis(updated);
      setActiveMutationIds((prev) => new Set([...prev, payload.addedMutationId]));
      setLastToggleFeedback(updated.recommendedStrategy.verificationNote);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not execute improved query.");
    } finally {
      setIsRunningImproved(false);
    }
  }, [analysis]);

  const handleSaveSnapshot = useCallback(() => {
    if (!analysis) return;
    const entry: SavedSnapshotEntry = {
      id: analysis.id,
      title: analysis.researchQuery.question.slice(0, 64),
      question: analysis.researchQuery.question,
      createdAt: new Date().toISOString(),
      isSavedDemo: analysis.isSavedDemo,
      totalDistinct: analysis.comparison.totalObservedDistinct,
      baselineCount: analysis.comparison.baselineCount,
      additionalCount: analysis.comparison.additionalDistinctCount,
      activeMutationIds: Array.from(activeMutationIds),
      result: analysis,
    };
    const next = [entry, ...savedSnapshots.filter((s) => s.id !== entry.id)].slice(0, 12);
    setSavedSnapshots(next);
    try {
      localStorage.setItem(STORAGE_SAVED_KEY, JSON.stringify(next));
    } catch {
      setSavedSnapshots(savedSnapshots);
      setErrorMsg("Unable to save locally. Export JSON to keep this analysis.");
    }
  }, [analysis, activeMutationIds, savedSnapshots]);

  const handleClearLocalData = useCallback(() => {
    setSavedSnapshots([]);
    persistFeedback({});
    try {
      localStorage.removeItem(STORAGE_SAVED_KEY);
      localStorage.removeItem(STORAGE_FEEDBACK_KEY);
    } catch {
      // Ignore
    }
  }, [persistFeedback]);

  const handleSetFeedback = useCallback(
    (pubId: string, value: "relevant" | "irrelevant" | undefined) => {
      const next = { ...userFeedback };
      if (value) {
        next[pubId] = value;
      } else {
        delete next[pubId];
      }
      persistFeedback(next);
    },
    [userFeedback, persistFeedback]
  );

  const handleCopyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedQueryKey(key);
      setTimeout(() => setCopiedQueryKey(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const newlyDiscoveredList = useMemo(() => {
    if (!analysis) return [];
    const list = analysis.publications.filter((p) => !p.inBaseline);
    return [...list].sort((a, b) => {
      if (sortDiscoveriesBy === "year") return (b.year ?? 0) - (a.year ?? 0);
      if (sortDiscoveriesBy === "citations") return (b.citationCount ?? 0) - (a.citationCount ?? 0);
      return b.relevance.score - a.relevance.score;
    });
  }, [analysis, sortDiscoveriesBy]);

  const activeDistinctCount = useMemo(() => {
    if (!analysis) return 0;
    return analysis.publications.filter((p) =>
      p.retrievedBy.some((id) => activeMutationIds.has(id))
    ).length;
  }, [analysis, activeMutationIds]);

  const variationsTested = analysis
    ? analysis.mutations.filter((m) => m.id !== "mut_baseline").length
    : 0;

  const userConfirmedRelevant = useMemo(() => {
    if (!analysis) return 0;
    return analysis.publications.filter((p) => userFeedback[p.id] === "relevant").length;
  }, [analysis, userFeedback]);

  function downloadAudit() {
    if (!analysis) return;
    const report = {
      ...buildResearchReport(analysis, Array.from(activeMutationIds), userFeedback),
      knownPaperAudit: stressReport(analysis, references),
      auditHistory,
    };
    triggerBrowserDownload(exportAsJson(report), 'blindspot-' + analysis.id + '.json', "application/json");
  }

  // Sample hero stats drawn from the real saved sleep demo (never fabricated)
  const heroDemo = demos[0];

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md no-print">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-3 sm:gap-4 sm:px-6">
          <button
            type="button"
            onClick={() => {
              abortRef.current?.abort();
              setAnalysis(null); setBibAuditOpen(false); setReferences(""); setQuestionInput(""); setStrategies(""); setAllowAI(false);
              setIsAnalyzing(false);
              setErrorMsg(null);
            }}
            className="hover:opacity-90 transition-opacity shrink-0"
            aria-label="Blindspot home"
          >
            <BlindspotLogo size={28} />
          </button>

          <nav className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Link
              href="/validation"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
            >
              Validation
            </Link>
            {demos.length > 0 && (
              <button
                type="button"
                onClick={() => setChallengeOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 transition-colors sm:gap-1.5 sm:px-3"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Blindspot Challenge</span>
                <span className="sm:hidden">Challenge</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowSavedDrawer((s) => !s)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors sm:gap-1.5 sm:px-3"
            >
              <History className="h-3.5 w-3.5 text-slate-500" />
              <span className="hidden sm:inline">Saved ({savedSnapshots.length})</span>
              <span className="sm:hidden">{savedSnapshots.length}</span>
            </button>
            {analysis && (
              <button
                type="button"
                onClick={() => {
                  setAnalysis(null); setBibAuditOpen(false); setReferences(""); setQuestionInput(""); setStrategies(""); setAllowAI(false);
                  setErrorMsg(null);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span className="sr-only sm:not-sr-only">New search</span>
              </button>
            )}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {/* Error Alert */}
        {errorMsg && (
          <div className="mx-auto max-w-4xl px-4 pt-4 sm:px-6" role="alert">
            <div className="flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div><p>{errorMsg}</p>
                  <button type="button" onClick={() => void openSavedDemo("sleep-academic", true)}
                    className="mt-1 font-semibold underline">Open saved stress test</button></div>
              </div>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-red-600 hover:text-red-900 text-xs font-medium"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* VIEW 0: Personalized Research Audit (Bibliography Import) */}
        {bibAuditOpen && !isAnalyzing && (
          <BibliographyAudit
            demoOnly={demoOnly}
            activeAnalysis={analysis}
            onBack={() => setBibAuditOpen(false)}
            onSendToKnownPapers={(ids, loadSlug) => {
              const joined = ids.join("\n");
              setBibAuditOpen(false);
              if (analysis && (!loadSlug || analysis.demoSlug === loadSlug)) {
                setReferences(joined);
                requestAnimationFrame(() =>
                  document.getElementById("known-paper-check")?.scrollIntoView({ block: "start" })
                );
              } else if (loadSlug) {
                void openSavedDemo(loadSlug, false, joined);
              } else {
                setReferences(joined);
              }
            }}
            onRunSuggestedQuery={(q) => {
              setBibAuditOpen(false);
              void runLiveAnalysis(q);
            }}
          />
        )}

        {/* VIEW 1: Minimal Homepage */}
        {!analysis && !isAnalyzing && !bibAuditOpen && (
          <section className="mx-auto max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
            <div className="text-center">
              <h1 className="mx-auto max-w-3xl text-balance text-4xl font-semibold tracking-[-0.035em] text-[#0F172A] sm:text-5xl">
                See what your search might be missing.
              </h1>
              <p className="mx-auto mt-3 max-w-2xl text-base leading-relaxed text-[#64748B] sm:text-lg">
                Change a phrase or import your bibliography to see which papers stay, disappear, or enter the top results.
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void openSavedDemo("sleep-academic", true)}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 transition-colors"
                >
                  Explore a demonstration <ArrowRight size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setBibAuditOpen(true)}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50 transition-colors"
                >
                  Import references
                </button>
              </div>
              <p className="mt-2 text-xs text-slate-600">
                Saved sleep stress test (3 papers + correction) or offline 6-paper BibTeX audit.
              </p>

              {demoOnly && <p className="mt-3 text-sm font-medium text-slate-700">Saved demo mode. Live searches are paused.</p>}

              {/* Search Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const edits = strategies.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
                  if(exact && (!edits.length || edits.length>6)) return setErrorMsg("Enter 1–6 comparison queries.");
                  if(parseReferences(references).invalid.length) return setErrorMsg("Check known papers. Use one DOI or OpenAlex work ID per line.");
                  void runLiveAnalysis(questionInput,exact?edits:undefined);
                }}
                className="mx-auto mt-6 max-w-2xl"
              >
                <div className="mb-3 inline-flex rounded-xl bg-slate-200/70 p-1">
                  {["Research question","OpenAlex strategy"].map((label,i)=>
                    <button type="button" key={label} aria-pressed={exact===Boolean(i)}
                      onClick={()=>{setExact(Boolean(i));setAllowAI(false);setQuestionInput("");}}
                      className={"rounded-lg px-3 py-2 text-xs font-semibold "+(exact===Boolean(i)?"bg-white shadow-sm text-blue-800":"text-slate-600")}>{label}</button>)}
                </div>
                {exact&&<p className="mb-2 text-left text-xs text-slate-600">Original OpenAlex search expression. Keep AND, OR and quotes. Database field tags are not translated.</p>}
                <div className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm transition-shadow focus-within:border-blue-500 focus-within:shadow-md sm:flex-row sm:items-center">
                  <div className="flex flex-1 items-center gap-2.5 pl-3">
                    <Search className="h-4.5 w-4.5 shrink-0 text-slate-400" aria-hidden="true" />
                    <label htmlFor="research-question-input" className="sr-only">
                      Enter your academic research question
                    </label>
                    <input
                      id="research-question-input"
                      type="text"
                      value={questionInput}
                      onChange={(e) => setQuestionInput(e.target.value)}
                      maxLength={500} placeholder={exact?'e.g. "sleep deprivation" AND grades':"e.g. Does sleep affect grades?"}
                      className="w-full bg-transparent py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none sm:text-[15px]"
                    />
                  </div>
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0F172A] px-5 py-3 text-sm font-medium text-white hover:bg-slate-800 transition-colors shrink-0"
                  >
                    {exact?"Compare searches":"Analyze Research"}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
                {exact&&<label className="mt-3 block text-left text-sm font-medium">Comparison queries · one per line, up to six
                  <textarea value={strategies} onChange={e=>setStrategies(e.target.value)} rows={3}
                    placeholder={'"insufficient sleep" AND grades\n"sleep deprivation" OR grades'}
                    className="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-3 text-sm"/>
                </label>}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <details className="text-left open:w-full">
                    <summary className="cursor-pointer font-semibold text-blue-800">Add known papers (optional)</summary>
                    <label className="mt-2 block">One DOI or OpenAlex work ID per line · checked in this browser
                      <textarea value={references} onChange={e=>setReferences(e.target.value)} rows={2} maxLength={2000} placeholder="W4363678534"
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2"/>
                    </label>
                  </details>
                  {!exact&&<label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={allowAI} onChange={e=>setAllowAI(e.target.checked)}/>Ask Gemini for research perspectives</label>}
                </div>
                <p className="mt-3 text-xs text-slate-500">OpenAlex receives search terms. {allowAI&&!exact?"Gemini also receives your question if configured.":"AI is off."} Avoid sensitive details.</p>
              </form>


              {/* Example Research Questions */}
              <div className="mt-9">
                <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Try a research question
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {EXAMPLE_QUESTIONS.map((ex) => {
                    const hasSaved = demos.some((d) => d.slug === ex.slug);
                    return (
                      <button
                        key={ex.slug}
                        type="button"
                        onClick={() =>
                          hasSaved ? void openSavedDemo(ex.slug) : void runLiveAnalysis(ex.question)
                        }
                        className="group inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-left text-xs font-medium text-slate-700 shadow-xs hover:border-slate-300 hover:bg-slate-50 transition-all"
                      >
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${
                            hasSaved ? "bg-emerald-500" : "bg-blue-500"
                          }`}
                          aria-hidden="true"
                        />
                        <span>{ex.question}</span>
                        <span className="hidden rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 sm:inline">
                          {hasSaved ? "Saved snapshot" : "Live"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Subtle Real-Data Preview Card */}
              {heroDemo && (
                <div className="mx-auto mt-14 max-w-2xl rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Saved OpenAlex example
                      </p>
                      <p className="text-sm font-semibold text-slate-900 mt-0.5">
                        &ldquo;{heroDemo.question}&rdquo;
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void openSavedDemo(heroDemo.slug)}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 transition-colors"
                    >
                      Explore map
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-4">
                    <div>
                      <p className="text-2xl font-semibold tracking-tight text-blue-600 tabular-nums">
                        {heroDemo.baselineCount}
                      </p>
                      <p className="text-xs text-slate-500">Baseline results</p>
                    </div>
                    <div>
                      <p className="text-2xl font-semibold tracking-tight text-emerald-600 tabular-nums">
                        +{heroDemo.additionalDistinctCount}
                      </p>
                      <p className="text-xs text-slate-500">Outside the first 20</p>
                    </div>
                    <div>
                      <p className="text-2xl font-semibold tracking-tight text-violet-600 tabular-nums">
                        {heroDemo.variationsTested}
                      </p>
                      <p className="text-xs text-slate-500">Term variations tested</p>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center gap-1.5">
                    <div
                      className="h-2 rounded-l-full bg-blue-600"
                      style={{
                        width: `${Math.round(
                          (heroDemo.baselineCount / Math.max(1, heroDemo.totalObservedDistinct)) * 100
                        )}%`,
                      }}
                      title="Baseline publications"
                    />
                    <div
                      className="h-2 rounded-r-full bg-emerald-500"
                      style={{
                        width: `${Math.round(
                          (heroDemo.additionalDistinctCount /
                            Math.max(1, heroDemo.totalObservedDistinct)) *
                            100
                        )}%`,
                      }}
                      title="Additional distinct publications found by alternative terminology"
                    />
                  </div>
                  <p className="mt-2 text-[11px] text-slate-500">
                    Your baseline query retrieved {heroDemo.baselineCount} of{" "}
                    {heroDemo.totalObservedDistinct} distinct publications observed across the{" "}
                    {heroDemo.variationsTested + 1} tested OpenAlex queries. More searches also mean more chances to find papers.
                  </p>
                </div>
              )}
            </div>
          </section>
        )}

        {/* VIEW 2: Real Progressive Loading Stages */}
        {isAnalyzing && (
          <section className="mx-auto max-w-xl px-4 py-16 sm:px-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex items-start justify-between gap-3 mb-5">
                <div>
                  <h2 className="text-lg font-semibold tracking-tight text-slate-900">
                    Analyzing search sensitivity…
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    &ldquo;{questionInput}&rdquo;
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
              </div>

              <ol className="space-y-2.5">
                {STAGE_ORDER.map(({ key, label }) => {
                  const ev = stages[key];
                  const status: "pending" | "active" | "done" | "error" = ev?.status ?? "pending";
                  return (
                    <li
                      key={key}
                      className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {status === "done" ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                        ) : status === "active" ? (
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-600" />
                        ) : status === "error" ? (
                          <XCircle className="h-4 w-4 shrink-0 text-red-600" />
                        ) : (
                          <span className="h-4 w-4 shrink-0 rounded-full border border-slate-300 bg-white" />
                        )}
                        <span
                          className={`truncate ${
                            !ev ? "text-slate-400" : "font-medium text-slate-800"
                          }`}
                        >
                          {ev?.message ?? label}
                        </span>
                      </div>
                      {ev?.detail?.total ? (
                        <span className="shrink-0 font-mono text-[10.5px] text-slate-500">
                          {ev.detail.completed}/{ev.detail.total}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            </div>
          </section>
        )}

        {/* VIEW 3: Full Research Dashboard */}
        {analysis && !isAnalyzing && !bibAuditOpen && (
          <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 space-y-6">
            {/* Dashboard Header & Export Actions */}
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-1.5">
                  {analysis.isSavedDemo ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-800">
                      <Database className="h-3 w-3" />
                      Saved real OpenAlex snapshot ({new Date(analysis.createdAt).toLocaleDateString()})
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-blue-800">
                      <Database className="h-3 w-3" />
                      {analysis.demoSlug ? "Saved + live OpenAlex results" : "OpenAlex analysis"}
                    </span>
                  )}
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-600">
                    Terminology engine: {analysis.researchQuery.exactStrategy ? "user queries" : analysis.warnings.aiProviderUsed}
                  </span>
                </div>
                <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
                  {analysis.researchQuery.question}
                </h1>
                <p className="mt-1 text-xs text-slate-600">
                  Your baseline search retrieved{" "}
                  <strong>{analysis.comparison.baselineCount}</strong> of{" "}
                  <strong>{analysis.comparison.totalObservedDistinct}</strong> distinct
                  publications across {analysis.snapshots.filter(s => s.status !== "error").length} successful searches
                  (up to {analysis.researchQuery.resultsPerQuery} each). Extra results can reflect more searches, ranking or a change of scope.
                  {analysis.demoSlug && !analysis.isSavedDemo && " Includes saved results and live additions."}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
                <button
                  type="button"
                  onClick={() => setBibAuditOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-100 transition-colors"
                >
                  Import bibliography
                </button>
                {analysis.isSavedDemo && (
                  <button
                    type="button"
                    onClick={() => void runLiveAnalysis(analysis.researchQuery.question)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-100 transition-colors"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Re-run live
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    triggerBrowserDownload(
                      exportAsCsv(analysis, userFeedback),
                      `blindspot-${analysis.id}.csv`,
                      "text/csv"
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-slate-500" />
                  CSV
                </button>
                <button
                  type="button"
                  onClick={downloadAudit}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5 text-slate-500" />
                  JSON
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerBrowserDownload(
                      exportAsBibtex(analysis.publications),
                      `blindspot-${analysis.id}.bib`,
                      "application/x-bibtex"
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <FileText className="h-3.5 w-3.5 text-slate-500" />
                  BibTeX
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Printer className="h-3.5 w-3.5 text-slate-500" />
                  Print PDF
                </button>
              </div>
            </div>

            {/* Warnings if partial failures or AI fallback occurred */}
            {(analysis.warnings.partialFailures.length > 0 ||
              analysis.warnings.aiFallbackReason ||
              analysis.warnings.rateLimitNote) && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 space-y-1">
                {analysis.warnings.partialFailures.map((w, i) => (
                  <p key={i}>• {w}</p>
                ))}
                {analysis.warnings.aiFallbackReason && (
                  <p>• {analysis.warnings.aiFallbackReason}</p>
                )}
                {analysis.warnings.rateLimitNote && <p>• {analysis.warnings.rateLimitNote}</p>}
              </div>
            )}

            {/* 4 Primary Metric Cards */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 sm:gap-4">
              <MetricCard
                label="Baseline retrieved"
                value={analysis.comparison.baselineCount}
                sub={`Top ${analysis.researchQuery.resultsPerQuery} ranked from OpenAlex`}
                accent="text-blue-600"
              />
              <MetricCard
                label="Beyond baseline · full pool"
                value={`+${analysis.comparison.additionalDistinctCount}`}
                sub={`Active pool: ${activeDistinctCount} of ${analysis.comparison.totalObservedDistinct}`}
                accent="text-emerald-600"
              />
              <MetricCard
                label="Extra papers scoring ≥55"
                value={analysis.comparison.additionalPotentiallyRelevantCount}
                sub={
                  userConfirmedRelevant > 0
                    ? `Lexical score ≥55 · ${userConfirmedRelevant} marked relevant`
                    : "Lexical match · uncalibrated"
                }
                accent="text-violet-600"
              />
              <MetricCard
                label="Successful variations"
                value={variationsTested}
                sub={`${analysis.comparison.sharedCount} shared with baseline`}
                accent="text-slate-900"
              />
            </div>

            <p role="status" className="rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-950">
              {analysis.publications.length === 0 ? "No records returned. Try a shorter question." :
                <>Toggle a search to see which papers leave the map. Toggles combine stored results without another request.
                Choose one variation in the map menu for a direct comparison. Counts above and exports cover the full pool.</>}
            </p>
            {analysis.demoSlug === "sleep-academic" && analysis.isSavedDemo && (
              <details className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
                <summary className="cursor-pointer font-semibold">Would scrolling further find the same papers?</summary>
                <p className="mt-2">In a separate OpenAlex check on 25 Dec 2026 (UTC), we compared 60 results each way.
                  Three pages of the original search gave 60 distinct records. Taking the first 20 each for the original,
                  academic achievement and insufficient sleep gave 49 distinct records after overlap.
                  The mix added 27 outside the original 60 and left out 38. Which would you want to read?</p>
                <p className="mt-2 text-xs">One question, three successful requests per strategy. Counts use OpenAlex work IDs. Relevance was not established.</p>
              </details>
            )}
            <ReferenceCheck key={analysis.id} data={analysis} guided={guided} history={auditHistory} downloadAudit={downloadAudit}
              append={entry => setAuditHistory(previous => [...previous, entry])} input={references} setInput={setReferences} open={setSelectedPub}
              compare={id=>{setHighlightedMutationId(null);setComparison({id});document.getElementById("map-panel")?.scrollIntoView({block:"start"});}}/>
            {/* Centerpiece: Evidence Map + Stress Test Sidebar */}
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
              <div id="map-panel" className="scroll-mt-20 xl:col-span-8">
                <EvidenceMap comparison={comparison}
                  publications={analysis.publications}
                  mutations={analysis.mutations}
                  baselineMutationId="mut_baseline"
                  activeMutationIds={activeMutationIds}
                  selectedPubId={selectedPub?.id ?? null}
                  highlightedMutationId={highlightedMutationId}
                  userRelevanceFeedback={userFeedback}
                  onSelectPublication={(pub) => setSelectedPub(pub)}
                  onHighlightMutation={setHighlightedMutationId}
                />
              </div>
              <div className="xl:col-span-4">
                <StressTestPanel
                  mutations={analysis.mutations}
                  publications={analysis.publications}
                  comparison={analysis.comparison}
                  baselineMutationId="mut_baseline"
                  activeMutationIds={activeMutationIds}
                  highlightedMutationId={highlightedMutationId}
                  lastToggleFeedback={lastToggleFeedback}
                  onToggleMutation={handleToggleMutation}
                  onEnableAll={handleEnableAll}
                  onBaselineOnly={handleBaselineOnly}
                  onHighlightMutation={setHighlightedMutationId}
                  onAddCustomTerm={handleAddCustomTerm}
                  onSaveSnapshot={handleSaveSnapshot}
                  isAddingCustomTerm={isAddingCustomTerm}
                />
              </div>
            </div>

            {/* Research Perspectives & Vocabulary Explorer */}
            <PerspectivesPanel
              suggestions={analysis.terminologySuggestions}
              mutations={analysis.mutations}
              aiProviderUsed={analysis.warnings.aiProviderUsed}
              highlightedMutationId={highlightedMutationId}
              isTestingPerspective={isAddingCustomTerm}
              onIsolateMutation={setHighlightedMutationId}
              onTestPerspectiveTerm={handleAddCustomTerm}
            />

            {/* Blind Spot Analysis + Chart */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <section className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 print-break-inside-avoid">
                <div className="mb-3.5">
                  <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">
                    Blind Spot Analysis
                  </h2>
                  <p className="text-xs text-slate-500">
                    Observed retrieval gains are separated from terminology interpretation.
                  </p>
                </div>

                {analysis.blindSpots.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No variations uncovered additional publications beyond the baseline set.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {analysis.blindSpots.map((bs) => (
                      <article
                        key={bs.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900">
                              &ldquo;{bs.term}&rdquo;
                            </span>
                            {bs.changesScope ? (
                              <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                Scope shift warning
                              </span>
                            ) : (
                              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                Check equivalence
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => { setHighlightedMutationId(bs.mutationId); document.getElementById("map-panel")?.scrollIntoView({block:"start"}); }}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 no-print"
                          >
                            Show this search on map
                          </button>
                        </div>

                        <p className="mt-2 text-xs text-slate-800">
                          <strong className="text-slate-900">Observed:</strong>{" "}
                          {bs.observedFinding}
                        </p>
                        <p className="mt-1 text-xs text-slate-600">
                          <strong className="text-slate-700">Context:</strong>{" "}
                          {bs.interpretation}
                        </p>
                      </article>
                    ))}
                  </div>
                )}
              </section>

              <div className="lg:col-span-5 space-y-4">
                <ContributionChart
                  comparison={analysis.comparison}
                  baselineMutationId="mut_baseline"
                />

                {/* Before and After Search Strategy */}
                <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 print-break-inside-avoid">
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div>
                      <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">
                        Before &amp; After Query
                      </h2>
                      <p className="text-xs text-slate-500">
                        {analysis.recommendedStrategy.verifiedByExecution
                          ? "Executed against OpenAlex. Check the returned papers."
                          : "Test this combination against the baseline."}
                      </p>
                    </div>
                    {analysis.recommendedStrategy.verifiedByExecution && (
                      <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                        Verified
                      </span>
                    )}
                  </div>

                  <div className="space-y-3 text-xs">
                    <div>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        Original OpenAlex Query
                      </span>
                      <code className="mt-1 block rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-700 break-words">
                        {analysis.recommendedStrategy.originalQuery}
                      </code>
                    </div>

                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                          OpenAlex Combined Query
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(
                              analysis.recommendedStrategy.recommendedOpenAlexQuery,
                              "oa"
                            )
                          }
                          className="inline-flex items-center gap-1 text-[10.5px] font-medium text-blue-600 hover:text-blue-800 no-print"
                        >
                          {copiedQueryKey === "oa" ? (
                            <Check className="h-3 w-3" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {copiedQueryKey === "oa" ? "Copied" : "Copy"}
                        </button>
                      </div>
                      <code className="mt-1 block rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-800 break-words">
                        {analysis.recommendedStrategy.recommendedOpenAlexQuery}
                      </code>
                    </div>

                    <p className="text-[11px] leading-relaxed text-slate-600">
                      {analysis.recommendedStrategy.verificationNote}
                    </p>

                    <div className="flex flex-wrap gap-2 no-print">
                      <button
                        type="button"
                        onClick={() => void handleExecuteImprovedQuery()}
                        disabled={isRunningImproved || analysis.recommendedStrategy.verifiedByExecution || !analysis.recommendedStrategy.addedTerms.length}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
                      >
                        {isRunningImproved ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                        Test combined query
                      </button>
                      <button
                        type="button"
                        onClick={handleBaselineOnly}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Show baseline only
                      </button>
                    </div>
                  </div>
                </section>
              </div>
            </div>

            {/* Newly Discovered Research Table */}
            <section className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3.5 sm:px-5">
                <div>
                  <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">
                    Newly Discovered Publications ({newlyDiscoveredList.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Full pool outside the baseline top results, including scope changes.
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 no-print">
                  <span>Sort by:</span>
                  <select
                    value={sortDiscoveriesBy}
                    onChange={(e) =>
                      setSortDiscoveriesBy(
                        e.target.value as "relevance" | "year" | "citations"
                      )
                    }
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 focus:outline-none"
                  >
                    <option value="relevance">Lexical match</option>
                    <option value="citations">Citation count</option>
                    <option value="year">Publication year</option>
                  </select>
                </label>
              </div>

              <div className="divide-y divide-slate-100 max-h-[440px] overflow-y-auto">
                {newlyDiscoveredList.map((pub) => {
                  const fb = userFeedback[pub.id];
                  const firstMut = analysis.mutations.find((m) => m.id === pub.retrievedBy[0]);
                  return (
                    <button
                      key={pub.id}
                      type="button"
                      onClick={() => setSelectedPub(pub)}
                      className="flex w-full items-start justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-slate-50 sm:px-5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            {firstMut?.shortLabel ?? "Variation"}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {pub.year ?? "n.d."}
                            {typeof pub.citationCount === "number"
                              ? ` · ${pub.citationCount} citations`
                              : ""}
                          </span>
                          {fb === "relevant" && (
                            <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-white">
                              Marked relevant
                            </span>
                          )}
                          {fb === "irrelevant" && (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                              Marked irrelevant
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-medium text-slate-900 leading-snug">
                          {pub.title}
                        </p>
                        <p className="mt-0.5 line-clamp-1 text-xs text-slate-500">
                          {pub.relevance.excerpt}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-xs font-semibold text-slate-900 tabular-nums">
                          {Math.round(pub.relevance.score * 100)}
                        </div>
                        <div className="text-[10px] text-slate-400">match</div>
                        <ExternalLink className="ml-auto mt-1 h-3 w-3 text-slate-400" aria-hidden="true" />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Methodology & Honest Limitations Footer */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600 sm:p-5 print-break-inside-avoid">
              <div className="flex items-start gap-2">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <div className="space-y-1.5">
                  <p className="font-semibold text-slate-800">
                    Methodological Transparency &amp; Known Limitations
                  </p>
                  <ul className="list-disc space-y-1 pl-4">
                    {analysis.limitations.map((lim, i) => (
                      <li key={i}>{lim}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="mt-12 border-t border-slate-200 bg-white no-print">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 text-[11px] text-slate-500 sm:px-6">
          <span>
            Blindspot v{analysis?.softwareVersion ?? "1.0.0"} ·
            Scholarly metadata via OpenAlex
          </span>
          <button
            type="button"
            onClick={handleClearLocalData}
            className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800"
          >
            <Trash2 className="h-3 w-3" />
            Clear locally saved data
          </button>
        </div>
      </footer>

      {/* Publication Detail Drawer */}
      <PublicationDrawer
        publication={selectedPub}
        mutations={analysis?.mutations ?? []}
        baselineMutationId="mut_baseline"
        feedback={selectedPub ? userFeedback[selectedPub.id] : undefined}
        onSetFeedback={handleSetFeedback}
        onHighlightMutation={(mutId) => setHighlightedMutationId(mutId)}
        onClose={() => setSelectedPub(null)}
      />

      {/* Blindspot Challenge Modal */}
      <ChallengeModal
        demos={demos}
        open={challengeOpen}
        onClose={() => setChallengeOpen(false)}
        onOpenDemo={(slug) => void openSavedDemo(slug)}
      />

      {/* Saved Local Snapshots Slide-Over */}
      {showSavedDrawer && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/25 backdrop-blur-[1px]"
          onClick={() => setShowSavedDrawer(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Saved analyses"
        >
          <div
            className="flex h-full w-full max-w-sm flex-col bg-white shadow-2xl border-l border-slate-200 p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Bookmark className="h-4 w-4 text-slate-500" />
                Saved locally ({savedSnapshots.length})
              </h2>
              <button
                type="button"
                onClick={() => setShowSavedDrawer(false)}
                className="text-xs font-medium text-slate-500 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            <div className="mt-3 flex-1 overflow-y-auto space-y-2">
              {savedSnapshots.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  No saved analyses yet. Run a search and click &ldquo;Save configuration locally&rdquo;.
                </p>
              ) : (
                savedSnapshots.map((snap) => (
                  <button
                    key={snap.id}
                    type="button"
                    onClick={() => {
                      setReferences("");
                      applyAnalysis(snap.result);
                      setActiveMutationIds(new Set(snap.activeMutationIds));
                      setShowSavedDrawer(false);
                    }}
                    className="w-full rounded-xl border border-slate-200 p-3 text-left hover:bg-slate-50 transition-colors"
                  >
                    <p className="text-xs font-semibold text-slate-900 line-clamp-2">
                      {snap.question}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {snap.baselineCount} base · +{snap.additionalCount} discovered ·{" "}
                      {new Date(snap.createdAt).toLocaleDateString()}
                    </p>
                  </button>
                ))
              )}
            </div>
            {savedSnapshots.length > 0 && (
              <button
                type="button"
                onClick={handleClearLocalData}
                className="mt-3 rounded-lg border border-slate-200 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Clear all local data
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function MetricCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string | number;
  sub: string;
  accent: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm print-break-inside-avoid">
      <p className="text-[11px] font-medium text-slate-500">{label}</p>
      <p className={`mt-1.5 text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl ${accent}`}>
        {value}
      </p>
      <p className="mt-1 text-[11px] text-slate-500">{sub}</p>
    </div>
  );
}
