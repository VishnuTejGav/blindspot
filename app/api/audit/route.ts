import { z } from "zod";
import { deeperCap, type AuditPage } from "@/lib/analysis/follow-up";
import { searchOpenAlex } from "@/lib/providers/openalex";
import { readRequest } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 20;

const query = z.string().trim().min(2).max(1500).regex(/[\p{L}\p{N}]/u);
const schema = z.object({
  query,
  candidate: query.optional(),
  kind: z.enum(["depth", "correction"]),
  cap: z.number().int().min(10).max(40),
  yearFrom: z.number().int().min(1900).max(2027).optional(),
  yearTo: z.number().int().min(1900).max(2027).optional(),
}).strict();

export async function POST(req: Request) {
  const input = await readRequest(req, 12288);
  if (input instanceof Response) return input;
  const parsed = schema.safeParse(input.data);
  if (!parsed.success) return Response.json({ error: "Check the query, filters and result limit." }, { status: 400 });
  const { query, candidate, kind, cap, yearFrom, yearTo } = parsed.data;
  if ((yearFrom && yearTo && yearFrom > yearTo) ||
      (kind === "depth" ? candidate !== undefined : !candidate || candidate === query)) {
    return Response.json({ error: "Use a distinct correction or request extra depth on one query." }, { status: 400 });
  }
  async function getPage(expression: string, limit: number, mutationId: string): Promise<AuditPage> {
    const { snapshot, publications } = await searchOpenAlex({
      query: expression, perPage: limit, mutationId, yearFrom, yearTo, signal: req.signal,
    });
    if (snapshot.status !== "ok" && snapshot.status !== "cached") {
      throw new Error(snapshot.errorMessage ?? "OpenAlex could not complete this test.");
    }
    const titles = new Map(publications.map(work => [work.providerId, work.title]));
    return {
      query: snapshot.executedQuery,
      at: snapshot.retrievedAt,
      cap: limit,
      source: snapshot.fromCache ? "cache" : "live",
      completeRanks: snapshot.rankedIds?.length === snapshot.returnedCount,
      rows: (snapshot.rankedIds ?? []).map(row => ({ ...row, title: titles.get(row.work) })),
    };
  }
  try {
    const [before, after] = await Promise.all([
      getPage(query, cap, "audit_before"),
      getPage(candidate ?? query, kind === "depth" ? deeperCap(cap) : cap, "audit_after"),
    ]);
    return Response.json({ before, after }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({
      error: error instanceof Error ? error.message : "The comparison is unavailable. Try the saved example.",
    }, { status: 502 });
  }
}
