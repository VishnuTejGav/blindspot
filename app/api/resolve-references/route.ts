import { z } from "zod";
import { MAX_IMPORT_BYTES, MAX_IMPORT_REFERENCES, parseBibliography } from "@/lib/bibliography/parser";
import { resolveAgainstLocalCatalog } from "@/lib/bibliography/resolveLocal";
import type { ResolvedCandidate, ResolvedReferenceItem } from "@/lib/bibliography/types";
import { normalizeTitle, tokenJaccard } from "@/lib/deduplication";
import { extractOpenAlexShortId, normalizeDoi } from "@/lib/providers/openalex";
import { tokenize } from "@/lib/query/parser";
import { checkLocalRateLimit } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 30;

const MAX_LIVE_TITLE_LOOKUPS = 10;

const RequestSchema = z
  .object({
    rawText: z.string().min(2).max(MAX_IMPORT_BYTES),
    format: z.enum(["auto", "doi", "bibtex", "ris", "titles", "plaintext"]).default("auto"),
    mode: z.enum(["demo", "live"]).default("live"),
    demoSlug: z.enum(["sleep-academic", "social-media-mental-health", "ml-bearing-failures"]).default("sleep-academic"),
  })
  .strict();

interface OpenAlexMinimalWork {
  id: string;
  doi?: string | null;
  title?: string | null;
  publication_year?: number | null;
  authorships?: Array<{ author?: { display_name?: string | null } | null }> | null;
  primary_location?: { source?: { display_name?: string | null } | null } | null;
  concepts?: Array<{ display_name?: string; score?: number }> | null;
}

function toCandidate(w: OpenAlexMinimalWork, sim: number, reason: string): ResolvedCandidate {
  return {
    workId: extractOpenAlexShortId(w.id),
    doi: normalizeDoi(w.doi),
    title: (w.title ?? "Untitled").replace(/\s+/g, " ").trim(),
    year: w.publication_year ?? null,
    authors: (w.authorships ?? [])
      .map((a) => a.author?.display_name?.trim())
      .filter((x): x is string => Boolean(x))
      .slice(0, 6),
    venue: w.primary_location?.source?.display_name ?? null,
    concepts: (w.concepts ?? [])
      .filter((c) => c.display_name && (c.score ?? 0) >= 0.35)
      .slice(0, 6)
      .map((c) => c.display_name as string),
    titleSimilarity: Number(sim.toFixed(3)),
    matchReason: reason,
  };
}

function buildHeaders() {
  const email = process.env.OPENALEX_EMAIL?.trim();
  return {
    Accept: "application/json",
    "User-Agent": email
      ? `BlindspotRefResolver/1.0 (mailto:${email})`
      : "BlindspotRefResolver/1.0",
  };
}

function withKey(params: URLSearchParams): string {
  const apiKey = process.env.OPENALEX_API_KEY?.trim();
  if (apiKey) params.set("api_key", apiKey);
  return `https://api.openalex.org/works?${params.toString()}`;
}

export async function POST(req: Request) {
  // Handle demo-mode safely BEFORE readRequest's BLINDSPOT_DEMO_ONLY 503 block
  let rawJson: unknown;
  try {
    const contentType = req.headers.get("content-type")?.split(";")[0].trim();
    if (contentType !== "application/json") {
      return Response.json({ error: "Expected JSON." }, { status: 415 });
    }
    const text = await req.text();
    if (new TextEncoder().encode(text).byteLength > MAX_IMPORT_BYTES + 4096) {
      return Response.json({ error: "Import payload too large." }, { status: 413 });
    }
    rawJson = JSON.parse(text);
  } catch {
    return Response.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsedBody = RequestSchema.safeParse(rawJson);
  if (!parsedBody.success) {
    return Response.json({ error: "Check bibliography format, size limit (100 KB), and mode." }, { status: 400 });
  }

  const { rawText, format, mode, demoSlug } = parsedBody.data;
  const parsedBib = parseBibliography(rawText, format);

  if (parsedBib.references.length === 0) {
    return Response.json({
      parseSummary: parsedBib,
      items: [],
      source: mode === "demo" ? "saved_demo" : "live_openalex",
      warnings: parsedBib.warnings,
    });
  }

  // Offline demo mode (works even when BLINDSPOT_DEMO_ONLY=1)
  if (mode === "demo") {
    const items = resolveAgainstLocalCatalog(parsedBib.references, demoSlug);
    return Response.json({
      parseSummary: {
        detectedFormat: parsedBib.detectedFormat,
        totalParsed: parsedBib.references.length,
        uniqueCount: parsedBib.uniqueCount,
        duplicateCount: parsedBib.duplicateCount,
        skippedCount: parsedBib.skippedLines.length,
        truncated: parsedBib.truncated,
      },
      items,
      source: "saved_demo",
      warnings: parsedBib.warnings,
    });
  }

  // Live mode obeys BLINDSPOT_DEMO_ONLY=1 and rate limit backstop
  if (process.env.BLINDSPOT_DEMO_ONLY === "1") {
    return Response.json(
      { error: "Live resolution is paused in demo-only mode. Load the saved bibliography demo instead." },
      { status: 503 }
    );
  }

  const limited = checkLocalRateLimit();
  if (limited) return limited;

  const warnings = [...parsedBib.warnings];
  const uniqueRefs = parsedBib.references.filter((r) => !r.duplicateOfLocalId).slice(0, MAX_IMPORT_REFERENCES);
  const dois = [...new Set(uniqueRefs.map((r) => r.doi).filter((d): d is string => Boolean(d)))];
  const workIds = [...new Set(uniqueRefs.map((r) => r.openAlexId).filter((w): w is string => Boolean(w)))];

  const doiMap = new Map<string, OpenAlexMinimalWork>();
  const oaMap = new Map<string, OpenAlexMinimalWork>();
  const select = "id,doi,title,publication_year,authorships,primary_location,concepts";

  // Batch DOI lookup (1 credit per batch!)
  if (dois.length > 0) {
    try {
      const params = new URLSearchParams({
        filter: `doi:${dois.slice(0, 50).join("|")}`,
        "per-page": "50",
        select,
      });
      const res = await fetch(withKey(params), {
        headers: buildHeaders(),
        signal: AbortSignal.timeout(9000),
      });
      if (res.ok) {
        const json = (await res.json()) as { results?: OpenAlexMinimalWork[] };
        for (const w of json.results ?? []) {
          const d = normalizeDoi(w.doi);
          if (d) doiMap.set(d, w);
          oaMap.set(extractOpenAlexShortId(w.id).toUpperCase(), w);
        }
      } else {
        warnings.push(`OpenAlex DOI batch lookup returned HTTP ${res.status}.`);
      }
    } catch {
      warnings.push("OpenAlex DOI batch lookup timed out or failed.");
    }
  }

  // Batch OpenAlex W-ID lookup (1 credit per batch!)
  if (workIds.length > 0) {
    const remainingIds = workIds.filter((w) => !oaMap.has(w.toUpperCase()));
    if (remainingIds.length > 0) {
      try {
        const params = new URLSearchParams({
          filter: `openalex:${remainingIds.slice(0, 50).join("|")}`,
          "per-page": "50",
          select,
        });
        const res = await fetch(withKey(params), {
          headers: buildHeaders(),
          signal: AbortSignal.timeout(9000),
        });
        if (res.ok) {
          const json = (await res.json()) as { results?: OpenAlexMinimalWork[] };
          for (const w of json.results ?? []) {
            oaMap.set(extractOpenAlexShortId(w.id).toUpperCase(), w);
            const d = normalizeDoi(w.doi);
            if (d) doiMap.set(d, w);
          }
        } else {
          warnings.push(`OpenAlex ID batch lookup returned HTTP ${res.status}.`);
        }
      } catch {
        warnings.push("OpenAlex ID batch lookup timed out or failed.");
      }
    }
  }

  let titleLookupsUsed = 0;
  const items: ResolvedReferenceItem[] = [];

  for (const ref of parsedBib.references) {
    if (ref.duplicateOfLocalId) {
      items.push({
        localId: ref.localId,
        inputDoi: ref.doi,
        inputOpenAlexId: ref.openAlexId,
        inputTitle: ref.title,
        inputYear: ref.year,
        sourceFormat: ref.sourceFormat,
        status: "duplicate",
        selectedWorkId: null,
        matchMethod: "none",
        selected: null,
        candidates: [],
        duplicateOfLocalId: ref.duplicateOfLocalId,
        note: "Duplicate of an earlier imported reference.",
      });
      continue;
    }

    if (ref.openAlexId && oaMap.has(ref.openAlexId.toUpperCase())) {
      const hit = oaMap.get(ref.openAlexId.toUpperCase())!;
      const cand = toCandidate(hit, 1, "Exact OpenAlex Work ID match");
      items.push({
        localId: ref.localId,
        inputDoi: ref.doi,
        inputOpenAlexId: ref.openAlexId,
        inputTitle: ref.title,
        inputYear: ref.year,
        sourceFormat: ref.sourceFormat,
        status: "matched",
        selectedWorkId: cand.workId,
        matchMethod: "exact_openalex_id",
        selected: cand,
        candidates: [cand],
        note: "Resolved directly by OpenAlex Work ID.",
      });
      continue;
    }

    if (ref.doi && doiMap.has(ref.doi.toLowerCase())) {
      const hit = doiMap.get(ref.doi.toLowerCase())!;
      const cand = toCandidate(hit, 1, "Exact normalized DOI match");
      items.push({
        localId: ref.localId,
        inputDoi: ref.doi,
        inputOpenAlexId: ref.openAlexId,
        inputTitle: ref.title,
        inputYear: ref.year,
        sourceFormat: ref.sourceFormat,
        status: "matched",
        selectedWorkId: cand.workId,
        matchMethod: "exact_doi",
        selected: cand,
        candidates: [cand],
        note: "Resolved directly by normalized DOI.",
      });
      continue;
    }

    // Fallback: conservative title lookup (capped at 10 live requests to protect quota)
    if (ref.title && titleLookupsUsed < MAX_LIVE_TITLE_LOOKUPS) {
      titleLookupsUsed++;
      try {
        const params = new URLSearchParams({
          search: ref.title.slice(0, 200),
          "per-page": "3",
          select,
        });
        const res = await fetch(withKey(params), {
          headers: buildHeaders(),
          signal: AbortSignal.timeout(7000),
        });
        if (res.ok) {
          const json = (await res.json()) as { results?: OpenAlexMinimalWork[] };
          const normIn = normalizeTitle(ref.title);
          const tokIn = tokenize(ref.title, true);
          const ranked = (json.results ?? [])
            .map((w) => {
              const title = w.title ?? "";
              const exact = normalizeTitle(title) === normIn;
              const sim = exact ? 1 : tokenJaccard(tokIn, tokenize(title, true));
              const yearOk = ref.year === null || !w.publication_year || Math.abs(ref.year - w.publication_year) <= 1;
              return { w, exact, sim, yearOk };
            })
            .filter((x) => x.exact || x.sim >= 0.45)
            .sort((a, b) => b.sim - a.sim);

          if (
            ranked.length > 0 &&
            (ranked[0].exact || ranked[0].sim >= 0.92) &&
            ranked[0].yearOk &&
            (ranked.length === 1 || ranked[0].sim - ranked[1].sim >= 0.12)
          ) {
            const cand = toCandidate(ranked[0].w, ranked[0].sim, "Exact/near-exact title + year match");
            items.push({
              localId: ref.localId,
              inputDoi: ref.doi,
              inputOpenAlexId: ref.openAlexId,
              inputTitle: ref.title,
              inputYear: ref.year,
              sourceFormat: ref.sourceFormat,
              status: "matched",
              selectedWorkId: cand.workId,
              matchMethod: "exact_title_year",
              selected: cand,
              candidates: [cand],
              note: "Resolved conservatively by title and compatible year.",
            });
            continue;
          }

          if (ranked.length > 0) {
            items.push({
              localId: ref.localId,
              inputDoi: ref.doi,
              inputOpenAlexId: ref.openAlexId,
              inputTitle: ref.title,
              inputYear: ref.year,
              sourceFormat: ref.sourceFormat,
              status: "ambiguous",
              selectedWorkId: null,
              matchMethod: "none",
              selected: null,
              candidates: ranked.slice(0, 3).map((r) =>
                toCandidate(
                  r.w,
                  r.sim,
                  `Title similarity ${Math.round(r.sim * 100)}%${r.yearOk ? "" : " (year differs)"}`
                )
              ),
              note: "Uncertain match — confirm the correct candidate or skip. Never substituted silently.",
            });
            continue;
          }
        }
      } catch {
        warnings.push(`Title lookup failed for "${ref.title.slice(0, 50)}".`);
      }
    } else if (ref.title && titleLookupsUsed >= MAX_LIVE_TITLE_LOOKUPS) {
      warnings.push(`Title lookup cap (${MAX_LIVE_TITLE_LOOKUPS}) reached; remaining title-only entries left unmatched.`);
    }

    items.push({
      localId: ref.localId,
      inputDoi: ref.doi,
      inputOpenAlexId: ref.openAlexId,
      inputTitle: ref.title,
      inputYear: ref.year,
      sourceFormat: ref.sourceFormat,
      status: "unmatched",
      selectedWorkId: null,
      matchMethod: "none",
      selected: null,
      candidates: [],
      note: "No reliable OpenAlex match found. Check DOI or title spelling.",
    });
  }

  return Response.json(
    {
      parseSummary: {
        detectedFormat: parsedBib.detectedFormat,
        totalParsed: parsedBib.references.length,
        uniqueCount: parsedBib.uniqueCount,
        duplicateCount: parsedBib.duplicateCount,
        skippedCount: parsedBib.skippedLines.length,
        truncated: parsedBib.truncated,
      },
      items,
      source: "live_openalex",
      warnings,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
