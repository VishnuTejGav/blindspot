import { RELEVANCE_THRESHOLD } from "@/lib/ranking/bm25";
import { SOFTWARE_VERSION, type AnalysisResult, type Publication, type ResearchReport } from "@/lib/types";

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  const str = /^\s*[=+\-@]/.test(raw) ? "'" + raw : raw;
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildResearchReport(
  analysis: AnalysisResult,
  activeMutationIds: string[],
  userRelevanceFeedback: Record<string, "relevant" | "irrelevant">
): ResearchReport {
  return {
    generatedAt: new Date().toISOString(),
    softwareVersion: SOFTWARE_VERSION,
    analysis,
    activeMutationIds,
    userRelevanceFeedback: Object.fromEntries(analysis.publications.filter(p => userRelevanceFeedback[p.id]).map(p => [p.id, userRelevanceFeedback[p.id]])),
    methodologySummary: {
      deduplicationStages: [
        "1. Normalized DOI exact match",
        "2. Stable provider identifier match (e.g., OpenAlex work ID)",
        "3. Exact normalized title + same first author + compatible publication year (+/-1 yr)",
        "4. Conservative title token Jaccard >= 0.90 + compatible year + matching first author surname",
      ],
      relevanceMethod: "BM25 (k1=1.5, b=0.75) with 2x title weighting + concept coverage + alternative term bonus",
      relevanceThreshold: RELEVANCE_THRESHOLD,
      comparisonFormulas: {
        newResults: "V \\ B",
        lostResults: "B \\ V",
        jaccardSimilarity: "|B ∩ V| / |B ∪ V|",
        baselineRetention: "|B ∩ V| / |B|",
        relativeRetrievalGain: "|V \\ B| / |B|",
        observedPoolCoverage: "|Active result set| / |Union of observed results|",
      },
    },
  };
}

export function exportAsJson(report: ResearchReport): string {
  return JSON.stringify(report, null, 2);
}

export function exportAsCsv(
  analysis: AnalysisResult,
  userRelevanceFeedback: Record<string, "relevant" | "irrelevant">
): string {
  const headers = [
    "id",
    "title",
    "authors",
    "year",
    "venue",
    "doi",
    "citation_count",
    "is_open_access",
    "in_baseline",
    "retrieved_by_mutations",
    "dedupe_method",
    "estimated_relevance_score",
    "potentially_relevant",
    "user_feedback",
    "url",
    "provider",
    "provider_ids",
  ];

  const rows = analysis.publications.map((pub) => [
    pub.id,
    pub.title,
    pub.authors.join("; "),
    pub.year ?? "",
    pub.venue ?? "",
    pub.doi ?? "",
    pub.citationCount ?? "",
    pub.openAccess.isOa ? "true" : "false",
    pub.inBaseline ? "true" : "false",
    pub.retrievedBy.join("; "),
    pub.dedupeMethod,
    pub.relevance.score,
    pub.relevance.isPotentiallyRelevant ? "true" : "false",
    userRelevanceFeedback[pub.id] ?? "",
    pub.url ?? "",
    pub.provider,
    pub.providerIds.join("; "),
  ]);

  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\n");
}

function makeBibtexKey(pub: Publication): string {
  const surname = (pub.authors[0]?.split(/\s+/).pop() ?? "anon").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
  const year = pub.year ?? "nd";
  const firstWord = pub.title
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Z0-9]/g, "").toLowerCase())
    .find((w) => w.length >= 4) ?? "paper";
  return `${surname}${year}${firstWord}`;
}

export function exportAsBibtex(publications: Publication[]): string {
  const usedKeys = new Set<string>();
  return publications
    .map((pub) => {
      let key = makeBibtexKey(pub);
      let suffix = 1;
      while (usedKeys.has(key)) {
        key = `${makeBibtexKey(pub)}${String.fromCharCode(96 + suffix++)}`;
      }
      usedKeys.add(key);

      const safeTitle = pub.title.replace(/[{}]/g, "");
      const authors = pub.authors.length > 0 ? pub.authors.join(" and ") : "Unknown";
      const lines = [
        `@article{${key},`,
        `  title = {${safeTitle}},`,
        `  author = {${authors}},`,
        pub.year ? `  year = {${pub.year}},` : null,
        pub.venue ? `  journal = {${pub.venue.replace(/[{}]/g, "")}},` : null,
        pub.doi ? `  doi = {${pub.doi}},` : null,
        pub.url ? `  url = {${pub.url}},` : null,
        `  note = {Retrieved via OpenAlex (${pub.providerIds.join(", ")}) by Blindspot}`,
        `}`,
      ].filter(Boolean);
      return lines.join("\n");
    })
    .join("\n\n");
}

export function formatApaCitation(pub: Publication): string {
  const authors =
    pub.authors.length === 0
      ? "Unknown Author"
      : pub.authors.length === 1
        ? pub.authors[0]
        : pub.authors.length <= 3
          ? pub.authors.join(", ")
          : `${pub.authors[0]} et al.`;
  const year = pub.year ? `(${pub.year}).` : "(n.d.).";
  const venue = pub.venue ? ` ${pub.venue}.` : "";
  const doi = pub.doi ? ` https://doi.org/${pub.doi}` : pub.url ? ` ${pub.url}` : "";
  return `${authors} ${year} ${pub.title}.${venue}${doi}`;
}

export function triggerBrowserDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
