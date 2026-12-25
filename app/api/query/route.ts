import { readRequest } from "@/lib/request";
import { z } from "zod";
import { deduplicatePublications } from "@/lib/deduplication";
import { computeDeterministicLayout } from "@/lib/layout/evidenceLayout";
import { computeEvidenceComparison } from "@/lib/metrics/comparison";
import { buildCustomTermMutation } from "@/lib/mutations/engine";
import { searchOpenAlex } from "@/lib/providers/openalex";
import { scorePublicationsRelevance } from "@/lib/ranking/bm25";
import { buildRecommendedStrategy, identifyBlindSpots } from "@/lib/analysis/blindspots";
import type { AnalysisResult, RawPublication, SearchMutation } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 30;

const terms = z.array(z.string().max(500)).max(32);
const concept = z.object({term:z.string().max(500), normalized:z.string().max(500)}).passthrough();
const QueryRequestSchema = z.object({
  mode: z.enum(["custom_term", "improved_query"]),
  customTerm: z.string().trim().min(2).max(120).optional(),
  replaceTerm: z.string().trim().max(120).optional(),
  queryString: z.string().trim().min(2).max(400).optional(),
  analysis: z.object({
    id: z.string(),
    softwareVersion: z.string(),
    isSavedDemo: z.boolean(),
    demoLabel: z.string().optional(),
    demoSlug: z.string().optional(),
    researchQuery: z.object({id:z.string(), question:z.string().max(500), baselineQuery:z.string().max(1500),
      resultsPerQuery:z.number().int().min(10).max(40), concepts:z.array(concept).max(24),
      yearFrom:z.number().int().optional(),yearTo:z.number().int().optional()}).passthrough(),
    terminologySuggestions: z.array(z.any()),
    mutations: z.array(z.object({id:z.string(), shortLabel:z.string(), label:z.string(), addedTerms:terms, removedTerms:terms,
      originalTerm:z.string().optional(), executedQuery:z.string().max(1500)}).passthrough()).min(1).max(15),
    snapshots: z.array(z.any()),
    publications: z.array(z.object({
      id:z.string(), title:z.string().max(4000), doi:z.string().nullable(), abstract:z.string().max(50000).nullable(),
      authors:terms, concepts:terms, providerIds:terms, year:z.number().nullable(), openAccess:z.object({isOa:z.boolean()}).passthrough(),
      provenance:z.array(z.object({mutationId:z.string(),rank:z.number(),executedQuery:z.string(),retrievedAt:z.string(),provider:z.literal("openalex"),providerId:z.string().optional()}).passthrough()).min(1).max(16)
    }).passthrough()).max(600),
    comparison: z.any(),
    blindSpots: z.array(z.any()),
    recommendedStrategy: z.object({recommendedOpenAlexQuery:z.string().max(1500),recommendedBooleanQuery:z.string(),
      addedTerms:z.array(z.object({term:z.string().max(120)}).passthrough()).max(10)}).passthrough(),
    warnings: z.any(),
    limitations: z.array(z.string()),
    createdAt: z.string(),
    completedAt: z.string(),
    durationMs: z.number(),
  }),
});

export async function POST(req: Request) {
  const input = await readRequest(req, 3500000);
  if (input instanceof Response) return input;
  const body = input.data;
  const parsed = QueryRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid query request payload." }, { status: 400 });
  }

  const analysis = parsed.data.analysis as unknown as AnalysisResult;
  const { mode, customTerm, replaceTerm, queryString } = parsed.data;

  if (analysis.publications.reduce((n,p)=>n+p.provenance.length,0)>600 ||
      !analysis.mutations.some(m=>m.id==="mut_baseline"))
    return Response.json({error:"Invalid or oversized analysis."},{status:400});
  let newMutation: SearchMutation;
  if (mode === "improved_query") {
    const q = (queryString ?? analysis.recommendedStrategy.recommendedOpenAlexQuery).trim();
    newMutation = {
      id: `mut_improved_${Date.now().toString(36)}`,
      label: `Combined improved query`,
      shortLabel: "Improved query",
      type: "synonym_addition",
      parentQueryId: analysis.researchQuery.id,
      executedQuery: q,
      booleanDisplayQuery: analysis.recommendedStrategy.recommendedBooleanQuery,
      addedTerms: analysis.recommendedStrategy.addedTerms.map((t) => t.term),
      removedTerms: [],
      changesScope: analysis.recommendedStrategy.addedTerms.some((t) => t.changesScope),
      explanation: "Executed combined improved strategy to verify actual retrieval overlap against your baseline.",
      source: "user",
    };
  } else {
    if (!customTerm) {
      return Response.json({ error: "Please provide a custom term to test." }, { status: 400 });
    }
    newMutation = buildCustomTermMutation(
      analysis.researchQuery.id,
      analysis.researchQuery.concepts,
      customTerm,
      replaceTerm || undefined
    );
  }

  if (!newMutation.executedQuery || analysis.mutations.some(m=>m.executedQuery===newMutation.executedQuery))
    return Response.json({error:"Choose a distinct search. This query is empty or already in the map."},{status:400});
  if (analysis.researchQuery.exactStrategy) {
    if (mode !== "custom_term") return Response.json({error:"Enter a full strategy."},{status:400});
    const exact = '(' + analysis.researchQuery.baselineQuery + ') AND (' + customTerm + ')';
    newMutation.executedQuery = newMutation.booleanDisplayQuery = exact;
    newMutation.explanation = "Added an AND constraint to your full strategy.";
  }
  const searchRes = await searchOpenAlex({
    mutationId: newMutation.id,
    query: newMutation.executedQuery,
    perPage: Math.min(40, Math.max(10, analysis.researchQuery.resultsPerQuery || 20)),
    yearFrom: analysis.researchQuery.yearFrom,
    yearTo: analysis.researchQuery.yearTo,
    signal: req.signal,
  });

  if (searchRes.snapshot.status === "error") {
    return Response.json(
      { error: searchRes.snapshot.errorMessage ?? "OpenAlex request failed." },
      { status: 502 }
    );
  }

  // Reconstruct raw records from existing publications + newly retrieved results so dedupe & provenance stay exact
  const existingAsRaw: RawPublication[] = [];
  for (const pub of analysis.publications) {
    for (const prov of pub.provenance) {
      existingAsRaw.push({
        provider: prov.provider,
        providerId: prov.providerId ?? pub.providerIds[0] ?? pub.id,
        doi: pub.doi,
        title: pub.title,
        authors: pub.authors,
        year: pub.year,
        venue: pub.venue,
        abstract: pub.abstract,
        citationCount: pub.citationCount,
        url: pub.url,
        openAccess: pub.openAccess,
        concepts: pub.concepts,
        retrievalTimestamp: prov.retrievedAt,
        queryRank: prov.rank,
        mutationId: prov.mutationId,
        executedQuery: prov.executedQuery,
      });
    }
  }

  const updatedMutations = [...analysis.mutations, newMutation];
  const updatedSnapshots = [...analysis.snapshots, searchRes.snapshot];
  const deduped = deduplicatePublications([...existingAsRaw, ...searchRes.publications], "mut_baseline");
  for (const p of deduped) {
    const historical = analysis.publications.find(old => old.id === p.id);
    if (historical) p.providerIds = Array.from(new Set([...p.providerIds, ...historical.providerIds]));
  }
  const ranked = scorePublicationsRelevance(
    deduped,
    analysis.researchQuery.question,
    analysis.researchQuery.concepts,
    updatedMutations
  );
  const layoutMap = computeDeterministicLayout(
    ranked,
    updatedMutations.map((m) => m.id),
    "mut_baseline"
  );
  const publications = ranked.map((pub) => ({
    ...pub,
    layout: layoutMap.get(pub.id)
      ? { x: Math.round(layoutMap.get(pub.id)!.x * 10) / 10, y: Math.round(layoutMap.get(pub.id)!.y * 10) / 10 }
      : undefined,
  }));

  const comparison = computeEvidenceComparison(publications, updatedMutations, "mut_baseline");
  const blindSpots = identifyBlindSpots(publications, updatedMutations, comparison, "mut_baseline");

  const recommendedStrategy =
    mode === "improved_query"
      ? {
          ...analysis.recommendedStrategy,
          verifiedByExecution: true,
          verificationNote: `Retrieved via OpenAlex (may be cached): returned ${searchRes.publications.length} works (${comparison.perMutation.find((p) => p.mutationId === newMutation.id)?.newVsBaselineCount ?? 0} absent from baseline).`,
        }
      : buildRecommendedStrategy(
          analysis.researchQuery.baselineQuery,
          analysis.researchQuery.concepts,
          updatedMutations,
          blindSpots
        );

  const updated: AnalysisResult = {
    ...analysis,
    isSavedDemo: false,
    mutations: updatedMutations,
    snapshots: updatedSnapshots,
    publications,
    comparison,
    blindSpots,
    recommendedStrategy,
    completedAt: new Date().toISOString(),
  };

  return Response.json({ analysis: updated, addedMutationId: newMutation.id });
}
