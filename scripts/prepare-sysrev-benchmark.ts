/**
 * Converts MIT-licensed ielab/sysrev-seed-collection (SIGIR 2022) into a verified,
 * deduplicated OpenAlex ground-truth benchmark file with exact PMID -> OpenAlex Work ID mappings.
 *
 * Usage: npx tsx scripts/prepare-sysrev-benchmark.ts
 */
import fs from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";

interface RawSysrevTopic {
  id: string;
  link_to_review: string;
  title: string;
  search_name?: string;
  Date_from?: string;
  Date_to?: string;
  query?: string;
  seed_studies?: string[];
  included_studies?: string[];
}

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}

function parseDmyToIso(raw?: string): string | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const [, dd, mm, yyyy] = m;
  return `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
}

async function resolvePmidsBatch(pmids: string[]): Promise<Map<string, { openAlexId: string; doi: string | null }>> {
  const map = new Map<string, { openAlexId: string; doi: string | null }>();
  const apiKey = process.env.OPENALEX_API_KEY?.trim();

  for (let i = 0; i < pmids.length; i += 80) {
    const chunk = pmids.slice(i, i + 80);
    const params = new URLSearchParams({
      filter: `pmid:${chunk.join("|")}`,
      "per-page": "100",
      select: "id,doi,ids",
    });
    if (apiKey) params.set("api_key", apiKey);

    const res = await fetch(`https://api.openalex.org/works?${params.toString()}`, {
      headers: { "User-Agent": "BlindspotGroundTruth/1.0" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      throw new Error(`OpenAlex PMID batch failed: HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      results?: Array<{ id: string; doi?: string | null; ids?: { pmid?: string } }>;
    };
    for (const w of json.results ?? []) {
      const pmidUrl = w.ids?.pmid ?? "";
      const pmid = pmidUrl.replace(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//i, "").replace(/\/$/, "").trim();
      if (pmid) {
        map.set(pmid, { openAlexId: w.id, doi: w.doi ?? null });
      }
    }
    console.log(`  Batch ${Math.floor(i / 80) + 1}: sent ${chunk.length} PMIDs, mapped ${map.size} cumulative, rem=${res.headers.get("x-ratelimit-remaining")}`);
    await wait(250);
  }
  return map;
}

async function main() {
  loadEnvLocal();
  const srcPath = path.join(process.cwd(), "benchmark", "external", "sysrev-overall-collection.jsonl");
  const lines = fs
    .readFileSync(srcPath, "utf8")
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l) as RawSysrevTopic);

  // Deduplicate strictly by normalized title (keeping entry with largest included_studies set)
  const uniqueMap = new Map<string, RawSysrevTopic>();
  for (const row of lines) {
    const key = (row.title ?? "").toLowerCase().trim();
    const prev = uniqueMap.get(key);
    const incLen = row.included_studies?.length ?? 0;
    if (!prev || incLen > (prev.included_studies?.length ?? 0)) {
      uniqueMap.set(key, row);
    }
  }

  const eligible = [...uniqueMap.values()].filter((r) => (r.included_studies?.length ?? 0) >= 4);
  console.log(`Total raw rows: ${lines.length} -> unique titles: ${uniqueMap.size} -> eligible (inc>=4): ${eligible.length}`);

  const allPmids = [
    ...new Set(eligible.flatMap((r) => (r.included_studies ?? []).map((p) => String(p).trim()).filter(Boolean))),
  ];
  console.log(`Resolving ${allPmids.length} unique included-study PMIDs against OpenAlex...`);

  const pmidMap = await resolvePmidsBatch(allPmids);

  const topics = eligible
    .map((r) => {
      const rawIncluded = [...new Set((r.included_studies ?? []).map((p) => String(p).trim()).filter(Boolean))];
      const resolved = rawIncluded
        .map((p) => {
          const hit = pmidMap.get(p);
          return hit ? { pmid: p, openAlexId: hit.openAlexId, doi: hit.doi } : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      return {
        id: `sysrev-${r.id}`,
        dataset: "ielab/sysrev-seed-collection",
        license: "MIT",
        discipline: "Medicine & Clinical Epidemiology",
        linkToReview: r.link_to_review,
        question: r.title.trim(),
        dateFromIso: parseDmyToIso(r.Date_from),
        dateToIso: parseDmyToIso(r.Date_to),
        originalIncludedCount: rawIncluded.length,
        resolvedIncludedCount: resolved.length,
        resolutionRate: Number((resolved.length / Math.max(1, rawIncluded.length)).toFixed(4)),
        includedOpenAlexIds: [...new Set(resolved.map((x) => x.openAlexId))],
        includedPmidsResolved: resolved.map((x) => x.pmid),
        seedStudyPmids: (r.seed_studies ?? []).map(String),
      };
    })
    .filter((t) => t.resolvedIncludedCount >= 4);

  const totalOrig = topics.reduce((s, t) => s + t.originalIncludedCount, 0);
  const totalRes = topics.reduce((s, t) => s + t.resolvedIncludedCount, 0);

  const outDir = path.join(process.cwd(), "benchmark", "ground-truth");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, "sysrev-ground-truth.json");

  const payload = {
    schemaVersion: "1.0.0",
    generatedAt: new Date().toISOString(),
    source: "https://github.com/ielab/sysrev-seed-collection",
    citation:
      "Wang, S., Scells, H., Koopman, B., & Zuccon, G. (2022). From Little Things Big Things Grow: A Collection with Seed Studies for Medical Systematic Review Literature Search. SIGIR '22.",
    license: "MIT License (Copyright (c) 2022 ielab)",
    labelProvenance: "reference_set_human",
    summary: {
      topicCount: topics.length,
      totalOriginalIncludedPmids: totalOrig,
      totalResolvedOpenAlexIds: totalRes,
      overallResolutionRate: Number((totalRes / Math.max(1, totalOrig)).toFixed(4)),
    },
    note: "Recall computed against includedOpenAlexIds measures retrievable known-reference recall only, NOT absolute recall of all relevant literature. All topics are deduplicated by review title.",
    topics,
  };

  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
  console.log(`\nSaved ${outPath}`);
  console.log("Summary:", payload.summary);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
