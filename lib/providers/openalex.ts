import { z } from "zod";
import { getOpenAlexCache } from "@/lib/cache/memoryCache";
import type { RawPublication, RetrievalSnapshot } from "@/lib/types";

const OPENALEX_BASE_URL = "https://api.openalex.org/works";
const SELECT_FIELDS = [
  "id",
  "doi",
  "title",
  "publication_year",
  "cited_by_count",
  "open_access",
  "abstract_inverted_index",
  "authorships",
  "primary_location",
  "concepts",
].join(",");

const OpenAlexWorkSchema = z.object({
  id: z.string(),
  doi: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  publication_year: z.number().nullable().optional(),
  cited_by_count: z.number().nullable().optional(),
  open_access: z
    .object({
      is_oa: z.boolean().optional(),
      oa_status: z.string().nullable().optional(),
      oa_url: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  abstract_inverted_index: z.record(z.string(), z.array(z.number())).nullable().optional(),
  authorships: z
    .array(
      z.object({
        author: z
          .object({
            display_name: z.string().nullable().optional(),
          })
          .nullable()
          .optional(),
      })
    )
    .nullable()
    .optional(),
  primary_location: z
    .object({
      landing_page_url: z.string().nullable().optional(),
      pdf_url: z.string().nullable().optional(),
      source: z
        .object({
          display_name: z.string().nullable().optional(),
        })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
  concepts: z
    .array(
      z.object({
        display_name: z.string().optional(),
        score: z.number().optional(),
      })
    )
    .nullable()
    .optional(),
});

const OpenAlexResponseSchema = z.object({
  meta: z
    .object({
      count: z.number().optional(),
      db_response_time_ms: z.number().optional(),
      page: z.number().optional(),
      per_page: z.number().optional(),
    })
    .optional(),
  results: z.array(OpenAlexWorkSchema),
});

/**
 * Reconstructs plaintext abstract from OpenAlex's inverted index representation.
 */
export function reconstructAbstract(
  invertedIndex: Record<string, number[]> | null | undefined
): string | null {
  if (!invertedIndex || typeof invertedIndex !== "object") return null;
  let maxIndex = -1;
  for (const positions of Object.values(invertedIndex)) {
    for (const pos of positions) {
      if (pos > maxIndex) maxIndex = pos;
    }
  }
  if (maxIndex < 0 || maxIndex > 5000) return null;

  const words = new Array<string>(maxIndex + 1).fill("");
  for (const [word, positions] of Object.entries(invertedIndex)) {
    for (const pos of positions) {
      if (pos >= 0 && pos <= maxIndex) {
        words[pos] = word;
      }
    }
  }
  const reconstructed = words.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  return reconstructed.length > 0 ? reconstructed : null;
}

export function normalizeDoi(doi: string | null | undefined): string | null {
  if (!doi) return null;
  const cleaned = doi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//, "")
    .replace(/^doi:\s*/, "")
    .replace(/[.,;]+$/, "")
    .trim();
  return cleaned.length > 3 ? cleaned : null;
}

export function extractOpenAlexShortId(id: string): string {
  const m = id.match(/\/(W\d+)$/i);
  if (m) return m[1].toUpperCase();
  return id.replace(/^https?:\/\/openalex\.org\//i, "").trim();
}

export interface OpenAlexSearchParams {
  mutationId: string;
  query: string;
  perPage?: number;
  yearFrom?: number;
  yearTo?: number;
  timeoutMs?: number;
  maxRetries?: number;
  signal?: AbortSignal;
  skipCache?: boolean;
}

export interface OpenAlexSearchResult {
  publications: RawPublication[];
  snapshot: RetrievalSnapshot;
}

interface CachedPayload {
  rankedIds: RetrievalSnapshot["rankedIds"];
  publications: RawPublication[];
  totalEstimatedMatches: number | null;
  retrievedAt: string;
  rateLimitRemaining: number | null;
  rateLimitLimit: number | null;
}

function buildUserAgent(): string {
  const email = process.env.OPENALEX_EMAIL?.trim();
  if (email) {
    return `BlindspotResearchTool/1.0 (mailto:${email})`;
  }
  return "BlindspotResearchTool/1.0 (https://github.com/blindspot-research/blindspot)";
}

function buildCacheKey(query: string, perPage: number, yearFrom?: number, yearTo?: number): string {
  return `openalex:${query.trim()}|n=${perPage}|yf=${yearFrom ?? ""}|yt=${yearTo ?? ""}`;
}

export function buildOpenAlexRequestUrl(
  query: string,
  perPage: number,
  yearFrom?: number,
  yearTo?: number
): { url: string; displayUrl: string } {
  const params = new URLSearchParams();
  params.set("search", query);
  params.set("per-page", String(Math.min(50, Math.max(1, perPage))));
  params.set("select", SELECT_FIELDS);

  const filters: string[] = [];
  if (yearFrom && yearTo) {
    filters.push(`publication_year:${yearFrom}-${yearTo}`);
  } else if (yearFrom) {
    filters.push(`from_publication_date:${yearFrom}-01-01`);
  } else if (yearTo) {
    filters.push(`to_publication_date:${yearTo}-12-31`);
  }
  if (filters.length > 0) {
    params.set("filter", filters.join(","));
  }

  const displayUrl = `${OPENALEX_BASE_URL}?${params.toString()}`;
  const apiKey = process.env.OPENALEX_API_KEY?.trim();
  if (apiKey) {
    params.set("api_key", apiKey);
  }
  return { url: `${OPENALEX_BASE_URL}?${params.toString()}`, displayUrl };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function searchOpenAlex(params: OpenAlexSearchParams): Promise<OpenAlexSearchResult> {
  const startedAt = Date.now();
  const perPage = Math.min(50, Math.max(1, params.perPage ?? Number(process.env.BLINDSPOT_RESULTS_PER_QUERY || 25)));
  const timeoutMs = params.timeoutMs ?? 7500;
  const maxRetries = params.maxRetries ?? 0;
  const cache = getOpenAlexCache<CachedPayload>();
  const cacheKey = buildCacheKey(params.query, perPage, params.yearFrom, params.yearTo);

  if (!params.skipCache) {
    const cached = cache.get(cacheKey);
    if (cached) {
      return {
        publications: cached.publications.map((pub) => ({
          ...pub,
          mutationId: params.mutationId,
          executedQuery: params.query,
        })),
        snapshot: {
          mutationId: params.mutationId,
          provider: "openalex",
          executedQuery: params.query,
          totalEstimatedMatches: cached.totalEstimatedMatches,
          rankedIds: cached.rankedIds,
          returnedCount: cached.rankedIds?.length ?? cached.publications.length,
          status: "cached",
          retrievedAt: cached.retrievedAt,
          durationMs: Date.now() - startedAt,
          fromCache: true,
          rateLimitRemaining: cached.rateLimitRemaining,
          rateLimitLimit: cached.rateLimitLimit,
        },
      };
    }
  }

  const { url } = buildOpenAlexRequestUrl(params.query, perPage, params.yearFrom, params.yearTo);
  let lastError: string = "Unknown network error";

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (params.signal?.aborted) { lastError = "Search cancelled."; break; }
    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

    const onParentAbort = () => controller.abort();
    params.signal?.addEventListener("abort", onParentAbort, { once: true });

    try {
      const response = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": buildUserAgent(),
        },
        signal: controller.signal,
      });


      const rateLimitRemainingRaw = response.headers.get("x-ratelimit-remaining");
      const rateLimitLimitRaw = response.headers.get("x-ratelimit-limit");
      const rateLimitRemaining = rateLimitRemainingRaw ? Number(rateLimitRemainingRaw) : null;
      const rateLimitLimit = rateLimitLimitRaw ? Number(rateLimitLimitRaw) : null;

      if (response.status === 429 || response.status >= 500) {
        lastError =
          response.status === 429
            ? "OpenAlex rate limit reached (HTTP 429). Try again later or add an optional OPENALEX_API_KEY."
            : `OpenAlex server error (HTTP ${response.status}).`;
        if (attempt < maxRetries) {
          const retryAfter = response.headers.get("retry-after");
          const waitMs = retryAfter
            ? Math.min(4000, Math.max(500, Number(retryAfter) * 1000))
            : Math.min(3000, 450 * Math.pow(2, attempt));
          await delay(waitMs);
          continue;
        }
        break;
      }

      if (!response.ok) {
        lastError = `OpenAlex request failed (HTTP ${response.status}).`;
        break;
      }

      const rawJson = await response.json();
      const parsed = OpenAlexResponseSchema.safeParse(rawJson);
      if (!parsed.success) {
        lastError = "OpenAlex returned an unexpected response schema.";
        break;
      }

      const retrievedAt = new Date().toISOString();
      const publications: RawPublication[] = parsed.data.results
        .map((w, idx) => {
          const shortId = extractOpenAlexShortId(w.id);
          const normDoi = normalizeDoi(w.doi);
          const authors = (w.authorships ?? [])
            .map((a) => a.author?.display_name?.trim())
            .filter((name): name is string => Boolean(name))
            .slice(0, 12);

          const oaUrl = w.open_access?.oa_url ?? w.primary_location?.pdf_url ?? null;
          const landingUrl =
            w.primary_location?.landing_page_url ??
            (normDoi ? `https://doi.org/${normDoi}` : null) ??
            w.id;

          const topConcepts = (w.concepts ?? [])
            .filter((c) => c.display_name && (c.score ?? 0) >= 0.35)
            .slice(0, 6)
            .map((c) => c.display_name as string);

          return {
            provider: "openalex" as const,
            providerId: shortId,
            doi: normDoi,
            title: (w.title ?? "").replace(/\s+/g, " ").trim(),
            authors,
            year: w.publication_year ?? null,
            venue: w.primary_location?.source?.display_name ?? null,
            abstract: reconstructAbstract(w.abstract_inverted_index),
            citationCount: w.cited_by_count ?? null,
            url: landingUrl,
            openAccess: {
              isOa: Boolean(w.open_access?.is_oa),
              status: w.open_access?.oa_status ?? null,
              oaUrl,
            },
            concepts: topConcepts,
            retrievalTimestamp: retrievedAt,
            queryRank: idx + 1,
            mutationId: params.mutationId,
            executedQuery: params.query,
          };
        }).filter(w => w.title.length > 0);

      const rankedIds = parsed.data.results.map((w,i)=>({work:extractOpenAlexShortId(w.id),doi:normalizeDoi(w.doi),rank:i+1}));
      const payload: CachedPayload = {
        rankedIds,
        publications,
        totalEstimatedMatches: parsed.data.meta?.count ?? null,
        retrievedAt,
        rateLimitRemaining: Number.isFinite(rateLimitRemaining) ? rateLimitRemaining : null,
        rateLimitLimit: Number.isFinite(rateLimitLimit) ? rateLimitLimit : null,
      };
      cache.set(cacheKey, payload);

      return {
        publications,
        snapshot: {
          mutationId: params.mutationId,
          provider: "openalex",
          executedQuery: params.query,
          totalEstimatedMatches: payload.totalEstimatedMatches,
          rankedIds,
          returnedCount: rankedIds.length,
          status: "ok",
          retrievedAt,
          durationMs: Date.now() - startedAt,
          fromCache: false,
          rateLimitRemaining: payload.rateLimitRemaining,
          rateLimitLimit: payload.rateLimitLimit,
        },
      };
    } catch (err) {
      if (params.signal?.aborted) {
        lastError = "Request was cancelled by user.";
        break;
      }
      lastError =
        err instanceof Error && err.name === "AbortError"
          ? `OpenAlex request timed out after ${timeoutMs}ms.`
          : "Network error while contacting OpenAlex.";
      if (attempt < maxRetries) {
        await delay(Math.min(2500, 400 * Math.pow(2, attempt)));
        continue;
      }
    } finally {
      clearTimeout(timeoutHandle);
      params.signal?.removeEventListener("abort", onParentAbort);
    }
  }

  return {
    publications: [],
    snapshot: {
      mutationId: params.mutationId,
      provider: "openalex",
      executedQuery: params.query,
      totalEstimatedMatches: null,
      returnedCount: 0,
      status: "error",
      errorMessage: lastError,
      retrievedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      fromCache: false,
    },
  };
}

/**
 * Runs async tasks with bounded concurrency so we stay polite to OpenAlex RPS limits.
 */
export async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}
