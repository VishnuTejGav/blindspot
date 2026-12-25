"use client";

import { useEffect, useRef, useState } from "react";
import { History, RotateCcw, SearchCheck } from "lucide-react";
import { deeperCap, describeFollowUp, recordedPage, type FollowUp, type AuditAction } from "@/lib/analysis/follow-up";
import type { stressReport } from "@/lib/analysis/stress";
import type { AnalysisResult } from "@/lib/types";

type Props = {
  data: AnalysisResult;
  edit: ReturnType<typeof stressReport>["comparisons"][number];
  ids: string[];
  history: AuditAction[];
  append: (entry: AuditAction) => void;
};

export function SearchRepair({ data, edit, ids, history, append }: Props) {
  const [busy, setBusy] = useState<FollowUp["kind"]>();
  const [error, setError] = useState("");
  const verification = useRef<HTMLElement>(null);
  const activeRequest = useRef<AbortController | null>(null);
  useEffect(() => () => activeRequest.current?.abort(), []);
  const { resultsPerQuery: cap, yearFrom, yearTo } = data.researchQuery;
  const filters = { yearFrom, yearTo };
  const original = data.snapshots.find(page => page.mutationId === "mut_baseline")!;
  const edited = data.snapshots.find(page => page.mutationId === edit.id)!;
  const mutation = data.mutations.find(item => item.id === edit.id);
  const ai = mutation?.source === "gemini";
  const metadataGap = edit.checks.some(check => check.status === "Left" &&
    check.before.some(hit => hit.doi === null));
  const [correction, setCorrection] = useState(original.executedQuery);
  const usable = correction.trim().length >= 2 && correction.trim() !== edited.executedQuery;
  const latest = [...history].reverse().find(entry => entry.action === "test" ? entry.result.editId === edit.id
    : entry.action === "undo" && entry.editId === edit.id);
  const result = latest?.action === "test" ? latest.result : undefined;
  const evidence = result ? describeFollowUp(result, ids) : undefined;
  useEffect(() => {
    if (result) verification.current?.scrollIntoView({ block: "nearest" });
  }, [result]);

  async function run(kind: FollowUp["kind"]) {
    if (activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setError("");
    setBusy(kind);
    const candidate = kind === "correction" ? correction.trim() : undefined;
    try {
      let pages: Pick<FollowUp, "before" | "after">;
      if (data.isSavedDemo) {
        if (kind === "depth") return;
        pages = { before: recordedPage(data, edited), after: recordedPage(data, original) };
      } else {
        const response = await fetch("/api/audit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({ kind, candidate, query: edited.executedQuery, cap, ...filters }),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error ?? "OpenAlex could not complete this comparison.");
        pages = payload;
      }
      if (!controller.signal.aborted) append({
        action: "test", trackedIds: [...ids], at: new Date().toISOString(), result: { ...pages, kind, editId: edit.id, filters },
      });
    } catch (cause) {
      if (controller.signal.aborted) return;
      const message = cause instanceof Error ? cause.message : "Search test unavailable.";
      setError(message);
      append({ action: "failed", at: new Date().toISOString(), editId: edit.id, kind,
        query: edited.executedQuery, candidate, cap, message });
    } finally {
      activeRequest.current = null;
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  return <div className="mt-4 border-t border-slate-200 pt-4">
    <h3 className="text-sm font-semibold text-slate-950">Diagnose the change</h3>
    <p className="mt-1 text-sm text-slate-700">
      <strong>Verified observation.</strong>{" "}
      {edit.incomplete ? "Some ranks are missing from the archive, so the observed losses may be incomplete."
        : edit.lost ? `At least one supplied paper dropped out of the edited top ${cap}.`
        : "No supplied paper was observed leaving the results."}
      {mutation?.perspectiveRole === "population" && " The suggestion targets a different population. Check whether that fits your question."}
      {(mutation?.type === "narrower_concept" || mutation?.type === "broader_concept") && " Review the intended scope of the edited term."}
      {" "}{edit.removed.length > 0 && edit.added.length > 0 && "The edit removed and added search text."}
    </p>
    {edit.explanation && <p className="mt-1 text-sm text-slate-700">
      <strong>{ai ? "AI-generated hypothesis." : "Edit context."}</strong>{" "}{edit.explanation}
    </p>}
    <p className="mt-1 text-sm text-slate-700">
      <strong>Insufficient evidence.</strong> Wording, scope, ranking and indexing can affect these results.
      {metadataGap && " At least one disappearing record has no DOI in the available ranks. Check its OpenAlex ID and versions."}
      {data.isSavedDemo ? " The archive contains only the recorded lists." : " Try a deeper result window to check for ranking displacement."}
    </p>
    <div className="mt-4 rounded-xl bg-blue-50 px-3 py-3 sm:px-4">
      <h3 className="text-sm font-semibold text-slate-950">Test a correction</h3>
      <p className="mt-1 text-sm text-slate-700">Compare the edit and a proposed correction at top {cap} with the same filters.</p>
      {data.isSavedDemo ? <p className="mt-2 break-words font-mono text-xs text-slate-800">{original.executedQuery}</p> :
        <label className="mt-2 block text-xs font-semibold text-slate-700">Correction query
          <textarea rows={2} maxLength={1500} value={correction} onChange={event => setCorrection(event.target.value)}
            className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2 font-mono text-sm font-normal"/>
        </label>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={!usable || Boolean(busy)} onClick={() => void run("correction")}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-900 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
          <RotateCcw size={15} aria-hidden="true"/>{busy === "correction" ? "Comparing…" : data.isSavedDemo ? "Replay correction" : "Test correction"}
        </button>
        {!data.isSavedDemo && <button type="button" disabled={Boolean(busy)} onClick={() => void run("depth")}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-semibold text-blue-900 disabled:opacity-50">
          <SearchCheck size={15} aria-hidden="true"/>{busy === "depth" ? "Checking depth…" : `Check top ${deeperCap(cap)}`}
        </button>}
        {result && <button type="button" disabled={Boolean(busy)}
          onClick={() => { setError(""); append({ action: "undo", at: new Date().toISOString(), editId: edit.id }); }}
          className="min-h-10 px-2 text-sm font-semibold text-blue-900 underline">Undo test view</button>}
      </div>
    </div>
    {busy && <p role="status" className="mt-2 text-sm">Waiting for OpenAlex. The original comparison remains available.</p>}
    {error && <p role="alert" className="mt-2 rounded-lg bg-rose-50 p-2 text-sm text-rose-900">{error}</p>}
    {result && evidence && <section ref={verification} aria-label="Verification results" className="mt-3 scroll-mt-20 rounded-xl border border-blue-200 p-3">
      <p role="status" className="text-sm font-semibold text-slate-950">
        {result.kind === "correction" ? `${evidence.suppliedGained} known paper${evidence.suppliedGained === 1 ? "" : "s"} recovered · ${evidence.suppliedLost} displaced`
          : evidence.beyond.length ? `${evidence.beyond.length} supplied IDs found beyond rank ${result.before.cap}`
          : "No additional supplied IDs observed beyond the original limit"}
      </p>
      <p className="mt-1 text-sm text-slate-700">
        {result.kind === "depth"
          ? evidence.prefixMatches && evidence.beyond.length
            ? "Experimentally supported explanation. The same leading ranks appeared in both runs, and the papers appeared below the smaller cutoff."
            : evidence.prefixMatches
              ? "Insufficient evidence. The larger window retained the same leading ranks. Absence may still depend on ranking, query scope or coverage."
              : "Insufficient evidence. The leading ranks differ or are incomplete. Ranking depth alone cannot explain the change."
          : result.after.source === "saved"
            ? "Verified observation from saved lists. Restoring the original retrieves a different mix of these examples."
            : result.after.source === "live" && result.before.source === "live"
              ? "Experimentally supported query effect under these recorded settings. The comparison measures this edit as a whole."
              : "Verified observation from the recorded results. Cached pages can come from different times."}
      </p>
      {(!result.before.completeRanks || !result.after.completeRanks) && <p className="mt-1 text-sm text-amber-800">Incomplete ranks. Counts refer to the recorded IDs.</p>}
      <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
        {[result.before, result.after].map((page, index) => <div key={index} className="min-w-0 rounded-lg bg-slate-50 p-2">
          <p className="font-semibold">{index ? "Tested" : "Edited"} · top {page.cap} · {page.source === "saved" ? "saved OpenAlex" : page.source === "cache" ? "cached OpenAlex" : "live OpenAlex"}</p>
          <p className="break-words">{page.query}</p>
          <time className="break-words text-slate-600" dateTime={page.at}>{page.at}</time>
        </div>)}
      </div>
      {evidence.checks.length > 0 && <ul className="mt-2 divide-y divide-slate-100 text-xs">
        {evidence.checks.map(row => <li key={row.id} className="flex flex-wrap justify-between gap-x-2 py-1.5">
          <span className="break-all">{row.id}</span>
          <span>{row.status} · rank {row.before[0]?.rank ?? "—"} → {row.after[0]?.rank ?? "—"}</span>
        </li>)}
      </ul>}
      <p className="mt-2 text-xs text-slate-600">OpenAlex IDs in these lists. Counts do not measure relevance or recall.</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        {([
          ["Added", evidence.recovered, "bg-emerald-50"],
          ["Retained", evidence.retained, "bg-slate-100"],
          ["Displaced", evidence.displaced, "bg-amber-50"],
        ] as const).map(([label, rows, color]) => <details key={label} className={`min-w-0 rounded-lg p-2 text-xs ${color}`}>
          <summary className="cursor-pointer font-semibold">{rows.length} {label.toLowerCase()}</summary>
          <ul className="mt-2 max-h-40 space-y-1.5 overflow-y-auto">
            {rows.map(row => <li key={row.work}><a className="break-words underline"
              href={`https://openalex.org/${encodeURIComponent(row.work)}`} target="_blank" rel="noreferrer">{row.title ?? row.work}</a> · #{row.rank}</li>)}
          </ul>
        </details>)}
      </div>
    </section>}
    {history.length > 0 && <p className="mt-2 flex items-center gap-1 text-xs text-slate-600">
      <History size={13} aria-hidden="true"/>{history.length} audit {history.length === 1 ? "event" : "events"} included in JSON
    </p>}
  </div>;
}
