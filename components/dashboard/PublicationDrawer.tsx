"use client";

import React, { useEffect, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  ThumbsDown,
  ThumbsUp,
  X,
  FileText,
  Layers,
  Info,
} from "lucide-react";
import { exportAsBibtex, formatApaCitation, triggerBrowserDownload } from "@/lib/export";
import type { Publication, SearchMutation } from "@/lib/types";

interface PublicationDrawerProps {
  publication: Publication | null;
  mutations: SearchMutation[];
  baselineMutationId: string;
  feedback?: "relevant" | "irrelevant";
  onSetFeedback: (pubId: string, value: "relevant" | "irrelevant" | undefined) => void;
  onHighlightMutation: (mutationId: string) => void;
  onClose: () => void;
}

function HighlightedText({ text, terms }: { text: string; terms: string[] }) {
  if (!terms.length || !text) return <>{text}</>;
  const escaped = terms
    .filter((t) => t.length >= 3)
    .sort((a, b) => b.length - a.length)
    .slice(0, 12)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (escaped.length === 0) return <>{text}</>;

  const regex = new RegExp(`\\b(${escaped.join("|")})\\b`, "gi");
  const parts = text.split(regex);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark
            key={i}
            className="rounded bg-emerald-100 px-0.5 text-emerald-950 font-medium"
          >
            {part}
          </mark>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        )
      )}
    </>
  );
}

export function PublicationDrawer({
  publication,
  mutations,
  baselineMutationId,
  feedback,
  onSetFeedback,
  onHighlightMutation,
  onClose,
}: PublicationDrawerProps) {
  const [copiedApa, setCopiedApa] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    if (publication) {
      window.addEventListener("keydown", onKey);
    }
    return () => window.removeEventListener("keydown", onKey);
  }, [publication, onClose]);

  if (!publication) return null;

  const mutationMap = new Map(mutations.map((m) => [m.id, m]));
  const allMatchedTerms = [
    ...publication.relevance.matchedTerms,
    ...publication.relevance.matchedAlternativeTerms,
  ];

  const handleCopyApa = async () => {
    try {
      await navigator.clipboard.writeText(formatApaCitation(publication));
      setCopiedApa(true);
      setTimeout(() => setCopiedApa(false), 1800);
    } catch {
      // Clipboard may be blocked
    }
  };

  const handleDownloadBibtex = () => {
    const bib = exportAsBibtex([publication]);
    triggerBrowserDownload(bib, `${publication.providerIds[0] ?? publication.id}.bib`, "application/x-bibtex");
  };

  const sourceHref = publication.doi
    ? `https://doi.org/${publication.doi}`
    : publication.url && /^https?:\/\//i.test(publication.url) ? publication.url : null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/25 backdrop-blur-[1px] no-print"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="pub-drawer-title"
    >
      <div
        className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl border-l border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
              {publication.inBaseline ? (
                <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                  In baseline search
                </span>
              ) : (
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                  Newly discovered
                </span>
              )}
              {publication.openAccess.isOa && (
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                  Open Access{publication.openAccess.status ? ` · ${publication.openAccess.status}` : ""}
                </span>
              )}
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                OpenAlex · {publication.providerIds[0]}
              </span>
            </div>
            <h2
              id="pub-drawer-title"
              className="text-base font-semibold leading-snug text-slate-900"
            >
              {publication.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0"
            aria-label="Close publication details"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Metadata Grid */}
          <dl className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
            <div className="col-span-2">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Authors
              </dt>
              <dd className="mt-0.5 text-slate-800">
                {publication.authors.length > 0 ? publication.authors.join(", ") : "Not reported"}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Venue
              </dt>
              <dd className="mt-0.5 text-slate-800">
                {publication.venue ?? "Not reported"}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Year & Citations
              </dt>
              <dd className="mt-0.5 text-slate-800">
                {publication.year ?? "n.d."}
                {typeof publication.citationCount === "number"
                  ? ` · ${publication.citationCount.toLocaleString()} citations`
                  : ""}
              </dd>
            </div>
            {publication.doi && (
              <div className="col-span-2">
                <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  DOI
                </dt>
                <dd className="mt-0.5 font-mono text-[11px] text-blue-700 break-all">
                  {publication.doi}
                </dd>
              </div>
            )}
          </dl>

          {/* Relevance feedback buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3.5 py-2.5">
            <span className="text-xs font-medium text-slate-700">Your relevance judgment:</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onSetFeedback(publication.id, feedback === "relevant" ? undefined : "relevant")
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  feedback === "relevant"
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-emerald-50"
                }`}
              >
                <ThumbsUp className="h-3.5 w-3.5" />
                Relevant
              </button>
              <button
                type="button"
                onClick={() =>
                  onSetFeedback(publication.id, feedback === "irrelevant" ? undefined : "irrelevant")
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  feedback === "irrelevant"
                    ? "border-slate-800 bg-slate-800 text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                }`}
              >
                <ThumbsDown className="h-3.5 w-3.5" />
                Not relevant
              </button>
            </div>
          </div>

          {/* Abstract with highlighted terms */}
          <section>
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              <FileText className="h-3.5 w-3.5" />
              Abstract
            </h3>
            {publication.abstract ? (
              <p className="text-[13px] leading-relaxed text-slate-700">
                <HighlightedText text={publication.abstract} terms={allMatchedTerms} />
              </p>
            ) : (
              <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
                Abstract unavailable in this view. Follow the source link to check the record.
              </p>
            )}
          </section>

          {/* Discovery Provenance */}
          <section>
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              <Layers className="h-3.5 w-3.5" />
              Discovery Provenance ({publication.provenance.length} search
              {publication.provenance.length === 1 ? "" : "es"})
            </h3>
            <div className="space-y-1.5">
              {publication.provenance.map((prov, idx) => {
                const mut = mutationMap.get(prov.mutationId);
                const isBase = prov.mutationId === baselineMutationId;
                return (
                  <div
                    key={`${prov.mutationId}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-800 truncate">
                        {mut?.label ?? prov.mutationId}
                      </p>
                      <p className="font-mono text-[10.5px] text-slate-500 truncate">
                        Rank #{prov.rank} · query: &ldquo;{prov.executedQuery}&rdquo;
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onHighlightMutation(prov.mutationId);
                        onClose();
                      }}
                      className={`shrink-0 rounded-md px-2 py-1 text-[10.5px] font-medium ${
                        isBase
                          ? "bg-blue-50 text-blue-700 hover:bg-blue-100"
                          : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                      }`}
                    >
                      Highlight
                    </button>
                  </div>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500">
              Deduplication status: <span className="font-mono">{publication.dedupeMethod}</span>
            </p>
          </section>

          {/* Estimated Relevance Breakdown */}
          <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2">
              <h3 className="text-xs font-semibold text-slate-900">
                Lexical match · uncalibrated
              </h3>
              <span className="text-sm font-bold text-slate-900">
                {Math.round(publication.relevance.score * 100)} / 100
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className={`h-full rounded-full ${
                  publication.relevance.isPotentiallyRelevant ? "bg-emerald-500" : "bg-slate-400"
                }`}
                style={{ width: `${Math.round(publication.relevance.score * 100)}%` }}
              />
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-2 text-[11px]">
              <div>
                <span className="text-slate-500">BM25 raw:</span>{" "}
                <strong className="text-slate-800">{publication.relevance.bm25Raw}</strong>
              </div>
              <div>
                <span className="text-slate-500">Concepts:</span>{" "}
                <strong className="text-slate-800">
                  {Math.round(publication.relevance.conceptCoverage * 100)}%
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Threshold:</span>{" "}
                <strong className="text-slate-800">
                  {Math.round(publication.relevance.thresholdUsed * 100)}
                </strong>
              </div>
            </div>
            {allMatchedTerms.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1">
                {publication.relevance.matchedTerms.map((t) => (
                  <span
                    key={`m-${t}`}
                    className="rounded-md bg-blue-50 border border-blue-200 px-1.5 py-0.5 text-[10px] font-medium text-blue-700"
                  >
                    {t}
                  </span>
                ))}
                {publication.relevance.matchedAlternativeTerms.map((t) => (
                  <span
                    key={`a-${t}`}
                    className="rounded-md bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700"
                  >
                    +{t}
                  </span>
                ))}
              </div>
            )}
            <p className="mt-2 flex items-start gap-1.5 text-[10.5px] leading-snug text-slate-500">
              <Info className="mt-0.5 h-3 w-3 shrink-0" />
              {publication.relevance.note}
            </p>
          </section>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          {sourceHref && (
            <a
              href={sourceHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 transition-colors"
            >
              Open publication
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          <button
            type="button"
            onClick={handleCopyApa}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
          >
            {copiedApa ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedApa ? "Copied APA" : "Copy APA"}
          </button>
          <button
            type="button"
            onClick={handleDownloadBibtex}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
          >
            BibTeX
          </button>
        </div>
      </div>
    </div>
  );
}
