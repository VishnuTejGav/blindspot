/**
 * Builds an abstract-stripped copy of saved demo fixtures under fixtures/public-metadata/
 * preserving OpenAlex CC0 catalog metadata, provenance, and frozen scores while omitting
 * third-party reconstructed abstracts and abstract excerpts (Task D safety option).
 *
 * Usage: npx tsx scripts/build-public-dist.ts
 */
import fs from "node:fs";
import path from "node:path";
import type { AnalysisResult } from "../lib/types";

const SRC_DIR = path.join(process.cwd(), "fixtures", "demos");
const OUT_DIR = path.join(process.cwd(), "fixtures", "public-metadata");

fs.mkdirSync(OUT_DIR, { recursive: true });

for (const file of fs.readdirSync(SRC_DIR).filter((f) => f.endsWith(".json"))) {
  const data = JSON.parse(fs.readFileSync(path.join(SRC_DIR, file), "utf8")) as AnalysisResult;
  const cleaned: AnalysisResult = {
    ...data,
    limitations: [
      ...data.limitations,
      "Public redistribution copy: third-party reconstructed abstracts and abstract excerpts have been omitted; follow DOI/source links to view full abstracts.",
    ],
    publications: data.publications.map((pub) => ({
      ...pub,
      abstract: null,
      relevance: {
        ...pub.relevance,
        // Preserve frozen score/flags computed from original retrieval while removing abstract text excerpt
        excerpt: pub.title,
      },
    })),
  };
  const outPath = path.join(OUT_DIR, file);
  fs.writeFileSync(outPath, JSON.stringify(cleaned, null, 2), "utf8");
  console.log(`Wrote ${outPath} (${cleaned.publications.length} records, 0 abstracts retained).`);
}
