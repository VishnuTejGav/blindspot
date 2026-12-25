import fs from "node:fs";
import path from "node:path";

export interface AuditBudgetRow {
  arm: string;
  label: string;
  successfulRequests: number;
  slots: number;
  uniqueIds: number;
  outsideOrig20: number;
  outsideDeep60: number;
  deep60Absent: number;
}

export interface PreliminaryAuditReplay {
  available: boolean;
  sourceFile: string;
  startedAt: string;
  question: string;
  totalAttemptsLogged: number;
  rateLimit429Count: number;
  rows: AuditBudgetRow[];
  disclaimer: string;
}

interface RawLogEntry {
  search: string;
  size: number;
  page: number;
  status: number;
  ms: number;
  results?: Array<{ id: string }>;
}

/**
 * Replays Astra's real single-question matched-budget capture (audit/budget-run.json)
 * strictly offline. Never invents data or extrapolates to multi-topic performance.
 */
export function loadPreliminaryAuditReplay(): PreliminaryAuditReplay | null {
  const filePath = path.join(process.cwd(), "audit", "budget-run.json");
  if (!fs.existsSync(filePath)) return null;

  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as {
      started?: string;
      requests: RawLogEntry[];
    };

    const getIds = (search: string, size: number, page = 1): string[] => {
      const hit = raw.requests.find(
        (r) => r.search === search && r.size === size && r.page === page && r.status === 200
      );
      return hit?.results?.map((x) => x.id) ?? [];
    };

    const base = "academic performance sleep deprivation";
    const altA = "academic achievement sleep deprivation";
    const altB = "academic performance insufficient sleep";
    const expanded = "(academic performance OR academic achievement) AND (sleep deprivation OR insufficient sleep)";
    const naive = `${base} grades`;

    const orig = getIds(base, 20, 1);
    const deep = getIds(base, 60, 1);
    const paged = [...orig, ...getIds(base, 20, 2), ...getIds(base, 20, 3)];
    const mixed = [...orig, ...getIds(altA, 20, 1), ...getIds(altB, 20, 1)];
    const expRows = getIds(expanded, 60, 1);
    const naiveRows = getIds(naive, 60, 1);

    if (orig.length === 0 || deep.length === 0) return null;

    const origSet = new Set(orig);
    const deepSet = new Set(deep);

    const summarize = (arm: string, label: string, successfulRequests: number, idsList: string[]): AuditBudgetRow => {
      const uniq = new Set(idsList);
      return {
        arm,
        label,
        successfulRequests,
        slots: idsList.length,
        uniqueIds: uniq.size,
        outsideOrig20: [...uniq].filter((id) => !origSet.has(id)).length,
        outsideDeep60: [...uniq].filter((id) => !deepSet.has(id)).length,
        deep60Absent: [...deepSet].filter((id) => !uniq.has(id)).length,
      };
    };

    return {
      available: true,
      sourceFile: "audit/budget-run.json",
      startedAt: raw.started ?? "2026-12-25T00:00:00.000Z",
      question: "How does sleep deprivation affect academic performance?",
      totalAttemptsLogged: raw.requests.length,
      rateLimit429Count: raw.requests.filter((r) => r.status === 429).length,
      rows: [
        summarize("orig", "Original (top 20)", 1, orig),
        summarize("deep", "Original deeper (top 60)", 1, deep),
        summarize("paged", "Original pages 1–3 (3×20)", 3, paged),
        summarize("mixed", "Original + Achievement + Insufficient sleep (3×20)", 3, mixed),
        summarize("expanded", "Single unquoted OR-grouped expansion (top 60)", 1, expRows),
        summarize("naive", "Original + append 'grades' (top 60)", 1, naiveRows),
      ],
      disclaimer:
        "Preliminary single-question audit probe (n=1, OpenAlex work IDs, no blind human relevance labels). Does not establish multi-topic recall or superiority.",
    };
  } catch {
    return null;
  }
}
