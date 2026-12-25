import type { AnalysisResult, RetrievalSnapshot } from "../types";
import { compareReferences, ranking } from "./stress";

export type AuditPage = {
  query: string;
  cap: number;
  at: string;
  source: "saved" | "live" | "cache";
  completeRanks: boolean;
  rows: { work: string; doi: string | null; rank: number; title?: string }[];
};

export type FollowUp = {
  editId: string;
  kind: "depth" | "correction";
  before: AuditPage;
  after: AuditPage;
  filters: { yearFrom?: number; yearTo?: number };
};

export type AuditAction =
  | { action: "test"; at: string; result: FollowUp; trackedIds: string[] }
  | { action: "undo"; at: string; editId: string }
  | { action: "failed"; at: string; editId: string; kind: FollowUp["kind"]; query: string; candidate?: string; cap: number; message: string };

export const deeperCap = (cap: number) => Math.min(cap * 2, 50);

export function recordedPage(data: AnalysisResult, snapshot: RetrievalSnapshot): AuditPage {
  const ranks = ranking(data, snapshot);
  const titles = new Map(data.publications.flatMap(work => work.providerIds.map(id => [id, work.title])));
  return {
    query: snapshot.executedQuery,
    cap: data.researchQuery.resultsPerQuery,
    at: snapshot.retrievedAt,
    source: data.isSavedDemo ? "saved" : snapshot.fromCache ? "cache" : "live",
    completeRanks: ranks.length === snapshot.returnedCount,
    rows: ranks.map(row => ({ ...row, title: titles.get(row.work) })).sort((a, b) => a.rank - b.rank),
  };
}

export function describeFollowUp(test: FollowUp, ids: string[]) {
  const { before, after } = test;
  const checks = compareReferences(ids, before.rows, after.rows);
  const uniqueBefore = new Set(before.rows.map(r => r.work));
  const uniqueAfter = new Set(after.rows.map(r => r.work));
  const recovered = after.rows.filter(r => !uniqueBefore.has(r.work));
  const displaced = before.rows.filter(r => !uniqueAfter.has(r.work));
  const retained = after.rows.filter(r => uniqueBefore.has(r.work));
  const prefixMatches = before.completeRanks && after.completeRanks &&
    before.rows.length === before.cap &&
    before.rows.every(row => after.rows.some(other => other.rank === row.rank && other.work === row.work));
  const beyond = checks.filter(row => row.status === "Entered" && row.after[0].rank > before.cap);
  return {
    checks, recovered, retained, displaced, prefixMatches,
    beyond: beyond.map(item => ({ id: item.id, rank: item.after[0].rank })),
    suppliedGained: checks.filter(item => item.status === "Entered").length,
    suppliedLost: checks.filter(item => item.status === "Left").length,
  };
}
