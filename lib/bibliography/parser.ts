/**
 * Safe, deterministic bibliography parser supporting:
 *   1. Pasted DOI collections
 *   2. OpenAlex Work IDs (W...)
 *   3. BibTeX entries (@article{...}, @inproceedings{...}, etc.)
 *   4. RIS entries (TY  - ... ER  -)
 *   5. Pasted publication titles (one per line)
 *   6. Plain-text bibliographies (APA/MLA-style lines with optional DOI/year)
 *
 * Enforces strict byte and item limits to prevent abuse or accidental large uploads.
 */
import { normalizeDoi } from "@/lib/providers/openalex";
import { normalizeTitle } from "@/lib/deduplication";
import { stableId } from "@/lib/query/parser";

export const MAX_IMPORT_BYTES = 100_000;
export const MAX_IMPORT_REFERENCES = 50;

export type ImportFormat = "auto" | "doi" | "bibtex" | "ris" | "titles" | "plaintext";
export type DetectedFormat = Exclude<ImportFormat, "auto">;

export interface ParsedReference {
  localId: string;
  raw: string;
  sourceFormat: DetectedFormat;
  doi: string | null;
  openAlexId: string | null;
  title: string | null;
  authors: string[];
  year: number | null;
  venue: string | null;
  confidence: "high" | "medium" | "low";
  duplicateOfLocalId?: string;
}

export interface BibliographyParseResult {
  detectedFormat: DetectedFormat;
  references: ParsedReference[];
  uniqueCount: number;
  duplicateCount: number;
  skippedLines: string[];
  truncated: boolean;
  warnings: string[];
}

const DOI_REGEX = /\b(10\.\d{4,9}\/[^\s,;>"')\]}]+)/i;
const MAX_DOI_LENGTH = 250;
const MAX_SKIPPED_RECORDED = 50;
const WORK_ID_REGEX = /(?:https?:\/\/openalex\.org\/)?\b(W\d{5,})\b/i;
const YEAR_REGEX = /\b(19\d{2}|20[0-2]\d)\b/;

function cleanTrailingPunct(value: string): string {
  return value.trim().replace(/[.,;:\s]+$/, "").trim();
}

function safeNormalizeDoi(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[).,;>"'\]}]+$/, "");
  const norm = normalizeDoi(cleaned);
  if (!norm || norm.length > MAX_DOI_LENGTH) return null;
  return norm;
}

function unescapeBibtex(value: string): string {
  return value
    .replace(/\\&/g, "&")
    .replace(/\\%/g, "%")
    .replace(/\\_/g, "_")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function detectImportFormat(raw: string): DetectedFormat {
  const sample = raw.trim();
  if (!sample) return "doi";
  if (/@[a-zA-Z]+\s*\{/.test(sample)) return "bibtex";
  if (
    /^\s*TY\s{2}-\s+/m.test(sample) &&
    (/^\s*ER\s{2}-\s*/m.test(sample) || /^\s*(?:TI|T1|DO|AU|PY)\s{2}-\s+/m.test(sample))
  ) {
    return "ris";
  }

  const lines = sample.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return "doi";

  const idLike = lines.filter(
    (l) =>
      /^(?:https?:\/\/(?:(?:dx\.)?doi\.org|openalex\.org)\/|doi:\s*)?(?:10\.\d{4,9}\/\S+|W\d{5,})$/i.test(
        l.replace(/[.,;]+$/, "")
      )
  ).length;
  if (idLike / lines.length >= 0.6) return "doi";

  // Plain-text bibliography heuristics: contains embedded DOI, "(20XX)", or "et al." / author-year pattern
  const bibLike = lines.filter(
    (l) =>
      DOI_REGEX.test(l) ||
      WORK_ID_REGEX.test(l) ||
      /\(\d{4}[a-z]?\)/.test(l) ||
      /^[A-Z][a-z\-]+,\s+[A-Z]\./.test(l)
  ).length;
  if (bibLike / lines.length >= 0.5) return "plaintext";

  return "titles";
}

function readBibtexValue(content: string, startIdx: number): { value: string; nextIdx: number } {
  let i = startIdx;
  while (i < content.length && /\s/.test(content[i])) i++;
  if (i >= content.length) return { value: "", nextIdx: i };

  if (content[i] === "{") {
    let depth = 0;
    const begin = i + 1;
    while (i < content.length) {
      if (content[i] === "{") depth++;
      else if (content[i] === "}") {
        depth--;
        if (depth === 0) {
          return {
            value: unescapeBibtex(content.slice(begin, i)),
            nextIdx: i + 1,
          };
        }
      }
      i++;
    }
    return { value: unescapeBibtex(content.slice(begin)), nextIdx: content.length };
  }

  if (content[i] === '"') {
    const begin = i + 1;
    i++;
    while (i < content.length) {
      if (content[i] === '"' && content[i - 1] !== "\\") {
        return {
          value: unescapeBibtex(content.slice(begin, i)),
          nextIdx: i + 1,
        };
      }
      i++;
    }
    return { value: unescapeBibtex(content.slice(begin)), nextIdx: content.length };
  }

  // Bareword / numeric (e.g., year = 2023)
  const begin = i;
  while (i < content.length && !/[,}\r\n]/.test(content[i])) i++;
  return { value: content.slice(begin, i).trim(), nextIdx: i };
}

function parseBibtex(input: string): { refs: ParsedReference[]; skipped: string[]; warnings: string[] } {
  const refs: ParsedReference[] = [];
  const skipped: string[] = [];
  const warnings: string[] = [];

  const entryStarts = [...input.matchAll(/@([a-zA-Z]+)\s*\{/g)];
  if (entryStarts.length === 0) {
    warnings.push("No @type{...} BibTeX entries were detected.");
    return { refs, skipped, warnings };
  }

  let unclosedCount = 0;
  let searchLimitHit = false;
  for (let idx = 0; idx < entryStarts.length; idx++) {
    if (refs.length >= MAX_IMPORT_REFERENCES + 10) break;
    if (unclosedCount >= 200) {
      searchLimitHit = true;
      break;
    }
    const match = entryStarts[idx];
    const entryType = match[1].toLowerCase();
    if (entryType === "comment" || entryType === "string" || entryType === "preamble") continue;

    const start = match.index!;
    // Find matching closing brace safely (bounded scan against hostile unclosed @ spam)
    let depth = 0;
    let end = start;
    let started = false;
    const scanEnd = Math.min(input.length, start + 16_000);
    for (let i = start; i < scanEnd; i++) {
      if (input[i] === "{") {
        depth++;
        started = true;
      } else if (input[i] === "}") {
        depth--;
        if (started && depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    if (end <= start) {
      unclosedCount++;
      if (skipped.length < MAX_SKIPPED_RECORDED) {
        skipped.push(input.slice(start, start + 80).replace(/\s+/g, " "));
      }
      continue;
    }

    const block = input.slice(start, end);
    const bodyStart = block.indexOf(",");
    const body = bodyStart >= 0 ? block.slice(bodyStart + 1, -1) : "";

    const fields: Record<string, string> = {};
    let pos = 0;
    while (pos < body.length) {
      while (pos < body.length && /[\s,]/.test(body[pos])) pos++;
      const eq = body.indexOf("=", pos);
      if (eq === -1) break;
      const key = body.slice(pos, eq).trim().toLowerCase();
      if (!/^[a-z0-9_\-]+$/.test(key)) {
        pos = eq + 1;
        continue;
      }
      const { value, nextIdx } = readBibtexValue(body, eq + 1);
      fields[key] = value;
      pos = nextIdx;
    }

    const doiMatch = fields.doi ? safeNormalizeDoi(fields.doi) : null;
    const rawTitle = fields.title ? cleanTrailingPunct(fields.title) : null;
    const authors = fields.author
      ? fields.author
          .split(/\s+and\s+/i)
          .map((a) => a.trim())
          .filter(Boolean)
          .slice(0, 12)
      : [];
    const yearMatch = fields.year?.match(YEAR_REGEX);
    const year = yearMatch ? Number(yearMatch[1]) : null;
    const venue = fields.journal ?? fields.booktitle ?? null;
    const openAlexMatch = (fields.url ?? fields.note ?? "").match(WORK_ID_REGEX);
    const openAlexId = openAlexMatch ? openAlexMatch[1].toUpperCase() : null;

    if (!doiMatch && !openAlexId && !rawTitle) {
      skipped.push(block.slice(0, 80).replace(/\s+/g, " "));
      continue;
    }

    refs.push({
      localId: stableId("imp", `bib:${idx}:${doiMatch ?? openAlexId ?? rawTitle ?? ""}`),
      raw: block.slice(0, 280),
      sourceFormat: "bibtex",
      doi: doiMatch,
      openAlexId,
      title: rawTitle,
      authors,
      year,
      venue,
      confidence: doiMatch || openAlexId ? "high" : rawTitle ? "medium" : "low",
    });
  }

  if (unclosedCount > 0) {
    warnings.push(
      searchLimitHit
        ? `Skipped ${unclosedCount}+ unclosed BibTeX entries (stopped scanning malformed input).`
        : `Skipped ${unclosedCount} unclosed BibTeX entr${unclosedCount === 1 ? "y" : "ies"}.`
    );
  }
  return { refs, skipped, warnings };
}

function parseRis(input: string): { refs: ParsedReference[]; skipped: string[]; warnings: string[] } {
  const refs: ParsedReference[] = [];
  const skipped: string[] = [];
  const warnings: string[] = [];

  const blocks = input.split(/^\s*ER\s{2}-\s*.*$/m).map((b) => b.trim()).filter(Boolean);
  for (let idx = 0; idx < blocks.length; idx++) {
    const block = blocks[idx];
    const lines = block.split(/\r?\n/);
    let title: string | null = null;
    let doi: string | null = null;
    let openAlexId: string | null = null;
    let year: number | null = null;
    let venue: string | null = null;
    const authors: string[] = [];
    let currentTag = "";

    for (const line of lines) {
      const m = line.match(/^\s*([A-Z0-9]{2})\s{2}-\s?(.*)$/);
      if (m) {
        currentTag = m[1];
        const val = m[2].trim();
        if (!val) continue;
        if (currentTag === "TI" || currentTag === "T1") title = cleanTrailingPunct(val);
        else if (currentTag === "DO") doi = safeNormalizeDoi(val);
        else if (currentTag === "AU" || currentTag === "A1") authors.push(val);
        else if (currentTag === "PY" || currentTag === "Y1" || currentTag === "DA") {
          const ym = val.match(YEAR_REGEX);
          if (ym && year === null) year = Number(ym[1]);
        } else if (currentTag === "JO" || currentTag === "JF" || currentTag === "T2") {
          if (!venue) venue = val;
        } else if (currentTag === "UR" || currentTag === "LK" || currentTag === "AN") {
          const wm = val.match(WORK_ID_REGEX);
          if (wm) openAlexId = wm[1].toUpperCase();
        }
      } else if (line.trim() && (currentTag === "TI" || currentTag === "T1") && title) {
        title = cleanTrailingPunct(`${title} ${line.trim()}`);
      }
    }

    if (!doi && !openAlexId && !title) {
      skipped.push(block.slice(0, 80).replace(/\s+/g, " "));
      continue;
    }

    refs.push({
      localId: stableId("imp", `ris:${idx}:${doi ?? openAlexId ?? title ?? ""}`),
      raw: block.slice(0, 280),
      sourceFormat: "ris",
      doi,
      openAlexId,
      title,
      authors: authors.slice(0, 12),
      year,
      venue,
      confidence: doi || openAlexId ? "high" : title ? "medium" : "low",
    });
  }

  if (refs.length === 0) {
    warnings.push("No valid RIS records (TY  - ... ER  -) were extracted.");
  }

  return { refs, skipped, warnings };
}

function parseDoiLines(input: string): { refs: ParsedReference[]; skipped: string[]; warnings: string[] } {
  const refs: ParsedReference[] = [];
  const skipped: string[] = [];
  const warnings: string[] = [];

  input
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .forEach((line, idx) => {
      const cleaned = line
        .replace(/^(?:https?:\/\/(?:(?:dx\.)?doi\.org|openalex\.org)\/|doi:\s*)/i, "")
        .replace(/[).,;>"'\]}]+$/, "")
        .trim();
      if (/^W\d{5,}$/i.test(cleaned)) {
        refs.push({
          localId: stableId("imp", `oa:${idx}:${cleaned.toUpperCase()}`),
          raw: line,
          sourceFormat: "doi",
          doi: null,
          openAlexId: cleaned.toUpperCase(),
          title: null,
          authors: [],
          year: null,
          venue: null,
          confidence: "high",
        });
      } else if (/^10\.\d{4,9}\/\S+$/i.test(cleaned) && cleaned.length <= MAX_DOI_LENGTH) {
        const norm = safeNormalizeDoi(cleaned);
        if (norm) {
          refs.push({
            localId: stableId("imp", `doi:${idx}:${norm}`),
            raw: line,
            sourceFormat: "doi",
            doi: norm,
            openAlexId: null,
            title: null,
            authors: [],
            year: null,
            venue: null,
            confidence: "high",
          });
        } else {
          if (skipped.length < MAX_SKIPPED_RECORDED) skipped.push(line.slice(0, 80));
        }
      } else {
        if (skipped.length < MAX_SKIPPED_RECORDED) skipped.push(line.slice(0, 80));
      }
    });

  if (skipped.length > 0) {
    warnings.push(`${skipped.length} line(s) did not match a valid DOI or OpenAlex W-ID.`);
  }
  return { refs, skipped, warnings };
}

function parseTitleLines(input: string): { refs: ParsedReference[]; skipped: string[]; warnings: string[] } {
  const refs: ParsedReference[] = [];
  const skipped: string[] = [];
  const warnings: string[] = [];

  input
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:\[\d+\]|\d+[.)]|[-*•])\s+/, "").trim())
    .filter(Boolean)
    .forEach((line, idx) => {
      if (line.length < 10) {
        skipped.push(line);
        return;
      }
      const doiM = line.match(DOI_REGEX);
      const oaM = line.match(WORK_ID_REGEX);
      const cleanTitle = cleanTrailingPunct(
        line.replace(DOI_REGEX, "").replace(WORK_ID_REGEX, "").replace(/https?:\/\/\S+/g, "")
      );
      if (cleanTitle.length < 8 && !doiM && !oaM) {
        skipped.push(line);
        return;
      }
      refs.push({
        localId: stableId("imp", `title:${idx}:${cleanTitle.slice(0, 80)}`),
        raw: line.slice(0, 280),
        sourceFormat: "titles",
        doi: doiM ? safeNormalizeDoi(doiM[1]) : null,
        openAlexId: oaM ? oaM[1].toUpperCase() : null,
        title: cleanTitle.length >= 8 ? cleanTitle : null,
        authors: [],
        year: null,
        venue: null,
        confidence: doiM || oaM ? "high" : "medium",
      });
    });

  if (skipped.length > 0) {
    warnings.push(`${skipped.length} short line(s) skipped (under 10 characters).`);
  }
  return { refs, skipped, warnings };
}

function parsePlaintextBibliography(input: string): {
  refs: ParsedReference[];
  skipped: string[];
  warnings: string[];
} {
  const refs: ParsedReference[] = [];
  const skipped: string[] = [];
  const warnings: string[] = [];

  const blocks = input
    .split(/\r?\n+/)
    .map((l) => l.replace(/^\s*(?:\[\d+\]|\d+[.)]|[-*•])\s+/, "").trim())
    .filter(Boolean);

  blocks.forEach((line, idx) => {
    const doiM = line.match(DOI_REGEX);
    const oaM = line.match(WORK_ID_REGEX);
    const yearParen = line.match(/\((\d{4})[a-z]?\)\.?/);
    const yearAny = line.match(YEAR_REGEX);
    const year = yearParen ? Number(yearParen[1]) : yearAny ? Number(yearAny[1]) : null;

    let extractedTitle: string | null = null;
    if (yearParen && yearParen.index !== undefined) {
      // APA-style: Author (Year). Title text. Journal...
      const afterYear = line.slice(yearParen.index + yearParen[0].length).trim();
      const firstSentence = afterYear.split(/\.\s+(?=[A-Z])/)[0] ?? afterYear;
      const cleaned = cleanTrailingPunct(
        firstSentence.replace(/https?:\/\/\S+/g, "").replace(DOI_REGEX, "")
      );
      if (cleaned.length >= 10) extractedTitle = cleaned;
    } else {
      // Quoted title or fallback cleaned segment
      const quoted = line.match(/["\u201c]([^"\u201d]{10,240})["\u201d]/);
      if (quoted) {
        extractedTitle = cleanTrailingPunct(quoted[1]);
      } else {
        const cleaned = cleanTrailingPunct(
          line.replace(/https?:\/\/\S+/g, "").replace(DOI_REGEX, "").replace(WORK_ID_REGEX, "")
        );
        if (cleaned.length >= 12) extractedTitle = cleaned.slice(0, 220);
      }
    }

    if (!doiM && !oaM && !extractedTitle) {
      skipped.push(line.slice(0, 80));
      return;
    }

    refs.push({
      localId: stableId("imp", `txt:${idx}:${doiM?.[1] ?? oaM?.[1] ?? extractedTitle ?? ""}`),
      raw: line.slice(0, 280),
      sourceFormat: "plaintext",
      doi: doiM ? safeNormalizeDoi(doiM[1]) : null,
      openAlexId: oaM ? oaM[1].toUpperCase() : null,
      title: extractedTitle,
      authors: [],
      year,
      venue: null,
      confidence: doiM || oaM ? "high" : extractedTitle ? "low" : "low",
    });
  });

  if (refs.some((r) => !r.doi && !r.openAlexId)) {
    warnings.push(
      "Plain-text entries without DOIs or OpenAlex IDs are matched conservatively by title and flagged if ambiguous."
    );
  }
  return { refs, skipped, warnings };
}

/**
 * Parses and deduplicates imported bibliography text across 5 supported formats.
 */
export function parseBibliography(
  rawInput: string,
  requestedFormat: ImportFormat = "auto"
): BibliographyParseResult {
  const warnings: string[] = [];
  if (typeof rawInput !== "string" || !rawInput.trim()) {
    return {
      detectedFormat: requestedFormat === "auto" ? "doi" : requestedFormat,
      references: [],
      uniqueCount: 0,
      duplicateCount: 0,
      skippedLines: [],
      truncated: false,
      warnings: ["No bibliography content provided."],
    };
  }

  let safeInput = rawInput;
  let truncated = false;
  const byteLength = new TextEncoder().encode(rawInput).byteLength;
  if (byteLength > MAX_IMPORT_BYTES) {
    safeInput = rawInput.slice(0, MAX_IMPORT_BYTES);
    truncated = true;
    warnings.push(`Input exceeded ${MAX_IMPORT_BYTES.toLocaleString()} bytes and was safely truncated.`);
  }

  const detectedFormat: DetectedFormat =
    requestedFormat === "auto" ? detectImportFormat(safeInput) : requestedFormat;

  const parsed =
    detectedFormat === "bibtex"
      ? parseBibtex(safeInput)
      : detectedFormat === "ris"
        ? parseRis(safeInput)
        : detectedFormat === "doi"
          ? parseDoiLines(safeInput)
          : detectedFormat === "plaintext"
            ? parsePlaintextBibliography(safeInput)
            : parseTitleLines(safeInput);

  warnings.push(...parsed.warnings);

  let refs = parsed.refs;
  if (refs.length > MAX_IMPORT_REFERENCES) {
    refs = refs.slice(0, MAX_IMPORT_REFERENCES);
    truncated = true;
    warnings.push(`Limited to the first ${MAX_IMPORT_REFERENCES} references to stay within API allowances.`);
  }

  // Deterministic duplicate recognition inside imported list
  // Never merge distinct DOIs or OpenAlex Work IDs solely on matching title text.
  const seenDoi = new Map<string, string>();
  const seenOa = new Map<string, string>();
  const seenTitle = new Map<string, Array<{ localId: string; doi: string | null; openAlexId: string | null }>>();
  let duplicateCount = 0;

  const deduped = refs.map((ref) => {
    let dupOf: string | undefined;
    if (ref.doi && seenDoi.has(ref.doi)) dupOf = seenDoi.get(ref.doi);
    else if (ref.openAlexId && seenOa.has(ref.openAlexId)) dupOf = seenOa.get(ref.openAlexId);
    else if (ref.title && ref.title.length >= 20) {
      const nt = normalizeTitle(ref.title);
      const prior = nt.length >= 16 ? seenTitle.get(nt) : undefined;
      if (prior) {
        const compatible = prior.find(
          (p) =>
            !(ref.doi && p.doi && ref.doi !== p.doi) &&
            !(ref.openAlexId && p.openAlexId && ref.openAlexId !== p.openAlexId)
        );
        if (compatible) dupOf = compatible.localId;
      }
    }

    if (dupOf) {
      duplicateCount++;
      return { ...ref, duplicateOfLocalId: dupOf };
    }

    if (ref.doi) seenDoi.set(ref.doi, ref.localId);
    if (ref.openAlexId) seenOa.set(ref.openAlexId, ref.localId);
    if (ref.title && ref.title.length >= 20) {
      const nt = normalizeTitle(ref.title);
      if (nt.length >= 16) {
        const arr = seenTitle.get(nt) ?? [];
        arr.push({ localId: ref.localId, doi: ref.doi, openAlexId: ref.openAlexId });
        seenTitle.set(nt, arr);
      }
    }
    return ref;
  });

  return {
    detectedFormat,
    references: deduped,
    uniqueCount: deduped.length - duplicateCount,
    duplicateCount,
    skippedLines: parsed.skipped,
    truncated,
    warnings,
  };
}
