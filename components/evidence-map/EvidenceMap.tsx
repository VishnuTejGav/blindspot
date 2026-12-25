"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import * as d3 from "d3";
import {
  RotateCcw,
  ZoomIn,
  ZoomOut,
  List,
  Network,
  ExternalLink,
  GitCompareArrows,
} from "lucide-react";
import {
  classifyPublicationStatus,
  type NodeVisualStatus,
} from "@/lib/metrics/comparison";
import { computeDeterministicLayout } from "@/lib/layout/evidenceLayout";
import type { Publication, SearchMutation } from "@/lib/types";

interface EvidenceMapProps {
  comparison?: {id:string};
  publications: Publication[];
  mutations: SearchMutation[];
  baselineMutationId: string;
  activeMutationIds: Set<string>;
  selectedPubId: string | null;
  highlightedMutationId: string | null;
  userRelevanceFeedback: Record<string, "relevant" | "irrelevant">;
  onSelectPublication: (pub: Publication) => void;
  onHighlightMutation: (mutationId: string | null) => void;
}

type StatusFilter = "all" | NodeVisualStatus;

const STATUS_META: Record<
  NodeVisualStatus,
  { label: string; color: string; stroke: string; shapeLabel: string; badgeClass: string }
> = {
  baseline_only: {
    label: "Baseline only",
    color: "#2563EB",
    stroke: "#1D4ED8",
    shapeLabel: "Circle",
    badgeClass: "bg-blue-50 text-blue-700 border-blue-200",
  },
  new: {
    label: "Newly discovered",
    color: "#10B981",
    stroke: "#047857",
    shapeLabel: "Diamond",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  shared: {
    label: "Shared",
    color: "#8B5CF6",
    stroke: "#6D28D9",
    shapeLabel: "Square",
    badgeClass: "bg-violet-50 text-violet-700 border-violet-200",
  },
  lost: {
    label: "Lost / inactive",
    color: "#F59E0B",
    stroke: "#B45309",
    shapeLabel: "Dashed ring",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
  },
};

const VIEW_WIDTH = 940;
const VIEW_HEIGHT = 600;

export function EvidenceMap({
  comparison,
  publications,
  mutations,
  baselineMutationId,
  activeMutationIds,
  selectedPubId,
  highlightedMutationId,
  userRelevanceFeedback,
  onSelectPublication,
  onHighlightMutation,
}: EvidenceMapProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const gRef = useRef<SVGGElement | null>(null);
  const zoomBehaviorRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);

  const [viewMode, setViewMode] = useState<"map" | "list">("map");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [compareTargetId, setCompareTargetId] = useState<string>("");
  useEffect(() => { setCompareTargetId(""); setStatusFilter("all"); }, [activeMutationIds]);
  useEffect(() => { if (highlightedMutationId) { setCompareTargetId(""); setStatusFilter("all"); } }, [highlightedMutationId]);
  const [hoveredPub, setHoveredPub] = useState<{
    pub: Publication;
    status: NodeVisualStatus;
    x: number;
    y: number;
  } | null>(null);

  // Derive publication year bounds deterministically
  const yearBounds = useMemo(() => {
    const years = publications
      .map((p) => p.year)
      .filter((y): y is number => typeof y === "number" && Number.isFinite(y));
    if (years.length === 0) return { min: 2000, max: 2026 };
    return { min: Math.min(...years), max: Math.max(...years) };
  }, [publications]);

  const [minYearFilter, setMinYearFilter] = useState<number>(yearBounds.min);

  useEffect(() => {
    setMinYearFilter(yearBounds.min);
  }, [yearBounds.min]);

  useEffect(() => {
    if (comparison) {
      setCompareTargetId(comparison.id);
      setViewMode("map");
      setStatusFilter("all");
      setMinYearFilter(yearBounds.min);
      if (svgRef.current && zoomBehaviorRef.current) {
        d3.select(svgRef.current).call(zoomBehaviorRef.current.transform, d3.zoomIdentity);
      }
    }
  }, [comparison,yearBounds.min]);

  // Compute or reuse stable layout coordinates centered cleanly inside VIEW_WIDTH x VIEW_HEIGHT
  const positions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    const allHaveLayout = publications.every(
      (p) => p.layout && Number.isFinite(p.layout.x) && Number.isFinite(p.layout.y)
    );
    if (allHaveLayout) {
      // Saved demo coordinates are authored for 860x540; center them inside 940x600 for extra label room
      const offsetX = (VIEW_WIDTH - 860) / 2;
      const offsetY = (VIEW_HEIGHT - 540) / 2;
      for (const p of publications) {
        map.set(p.id, { x: p.layout!.x + offsetX, y: p.layout!.y + offsetY });
      }
      return map;
    }
    return computeDeterministicLayout(
      publications,
      mutations.map((m) => m.id),
      baselineMutationId,
      VIEW_WIDTH,
      VIEW_HEIGHT
    );
  }, [publications, mutations, baselineMutationId]);

  const classified = useMemo(() => {
    return publications.flatMap((pub) => {
      const status = classifyPublicationStatus(
        pub,
        baselineMutationId,
        activeMutationIds,
        compareTargetId || null
      );
      if (!status) return [];
      const passesYear = pub.year === null || pub.year >= minYearFilter;
      const passesStatus = statusFilter === "all" || status === statusFilter;
      const passesHighlight =
        !highlightedMutationId || pub.retrievedBy.includes(highlightedMutationId);
      const visible = passesYear && passesStatus && passesHighlight;
      return [{ pub, status, visible }];
    });
  }, [
    publications,
    baselineMutationId,
    activeMutationIds,
    compareTargetId,
    minYearFilter,
    statusFilter,
    highlightedMutationId,
  ]);

  const statusCounts = useMemo(() => {
    const counts: Record<NodeVisualStatus, number> = {
      baseline_only: 0,
      new: 0,
      shared: 0,
      lost: 0,
    };
    for (const item of classified) {
      counts[item.status]++;
    }
    return counts;
  }, [classified]);

  // Compute cluster labels placed safely outside each outer discovery cluster so pills never overlap nodes
  const sectorLabels = useMemo(() => {
    const nonBase = mutations.filter((m) => m.id !== baselineMutationId);
    const cx = VIEW_WIDTH / 2;
    const cy = VIEW_HEIGHT / 2;
    return nonBase
      .map((m, idx) => {
        const outerPts = publications
          .filter((p) => !p.inBaseline && p.retrievedBy.includes(m.id))
          .map((p) => positions.get(p.id))
          .filter((pt): pt is { x: number; y: number } => Boolean(pt));

        let x: number;
        let y: number;
        if (outerPts.length > 0) {
          const avgX = outerPts.reduce((s, p) => s + p.x, 0) / outerPts.length;
          const avgY = outerPts.reduce((s, p) => s + p.y, 0) / outerPts.length;
          const dx = avgX - cx;
          const dy = avgY - cy;
          const d = Math.hypot(dx, dy) || 1;
          const ux = dx / d;
          const uy = dy / d;
          // Project radially past the furthest node in this variation cluster
          const maxProj = Math.max(
            d,
            ...outerPts.map((pt) => (pt.x - cx) * ux + (pt.y - cy) * uy)
          );
          const labelR = maxProj + 28;
          x = Math.max(92, Math.min(VIEW_WIDTH - 92, cx + ux * labelR));
          y = Math.max(22, Math.min(VIEW_HEIGHT - 20, cy + uy * labelR));
        } else {
          const angle = (idx / Math.max(1, nonBase.length)) * Math.PI * 2 - Math.PI / 2;
          x = cx + Math.cos(angle) * 255;
          y = cy + Math.sin(angle) * 245;
        }
        return {
          mutationId: m.id,
          label: m.shortLabel.length > 22 ? `${m.shortLabel.slice(0, 20)}…` : m.shortLabel,
          x,
          y,
          active: activeMutationIds.has(m.id),
          count: publications.filter((p) => !p.inBaseline && p.retrievedBy.includes(m.id)).length,
        };
      })
      .filter((s) => s.count > 0);
  }, [mutations, baselineMutationId, publications, positions, activeMutationIds]);

  // Set up D3 zoom/pan on SVG
  useEffect(() => {
    if (viewMode !== "map" || !svgRef.current || !gRef.current) return;
    const svg = d3.select(svgRef.current);
    const g = d3.select(gRef.current);

    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.6, 3.2])
      .on("zoom", (event) => {
        g.attr("transform", event.transform.toString());
      });

    svg.call(zoom);
    zoomBehaviorRef.current = zoom;

    return () => {
      svg.on(".zoom", null);
    };
  }, [viewMode]);

  const handleZoom = (factor: number) => {
    if (!svgRef.current || !zoomBehaviorRef.current) return;
    d3.select(svgRef.current)
      .transition()
      .duration(220)
      .call(zoomBehaviorRef.current.scaleBy, factor);
  };

  const handleResetView = () => {
    if (!svgRef.current || !zoomBehaviorRef.current) return;
    d3.select(svgRef.current)
      .transition()
      .duration(250)
      .call(zoomBehaviorRef.current.transform, d3.zoomIdentity);
    setStatusFilter("all");
    setCompareTargetId("");
    setMinYearFilter(yearBounds.min);
    onHighlightMutation(null);
  };

  const mutationLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of mutations) map.set(m.id, m.shortLabel);
    return map;
  }, [mutations]);

  const activeTotalCount =
    statusCounts.baseline_only + statusCounts.new + statusCounts.shared;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      {/* Map Header Controls */}
      <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">
              Interactive Evidence Map
            </h2>
            <p className="text-xs text-slate-500">
              {compareTargetId ? (
                <>
                  Comparing <strong>Baseline</strong> vs{" "}
                  <strong>{mutationLabelMap.get(compareTargetId)}</strong>:{" "}
                  <span className="font-medium text-emerald-700">+{statusCounts.new} new</span>,{" "}
                  <span className="font-medium text-violet-700">{statusCounts.shared} shared</span>,{" "}
                  <span className="font-medium text-amber-700">−{statusCounts.lost} absent</span>
                </>
              ) : (
                <>
                  Active <strong>{activeTotalCount}</strong> of{" "}
                  <strong>{publications.length}</strong> distinct observed publications
                  {statusCounts.lost > 0 && (
                    <span className="ml-1.5 font-medium text-amber-700">
                      ({statusCounts.lost} currently excluded)
                    </span>
                  )}
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            {/* Compare two variations selector */}
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">
              <GitCompareArrows className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <span className="sr-only">Compare baseline with variation</span>
              <select
                value={compareTargetId}
                onChange={(e) => { setCompareTargetId(e.target.value); setStatusFilter("all"); onHighlightMutation(null); }}
                className="bg-transparent text-xs font-medium text-slate-700 focus:outline-none max-w-[165px]"
                aria-label="Compare baseline against a single variation"
              >
                <option value="">All active terms</option>
                {mutations
                  .filter((m) => m.id !== baselineMutationId)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      vs {m.shortLabel}
                    </option>
                  ))}
              </select>
            </label>

            {/* View mode switch (Map vs Accessible List) */}
            <div
              className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5"
              role="group"
              aria-label="Evidence display mode"
            >
              <button
                type="button"
                onClick={() => setViewMode("map")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === "map"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
                aria-pressed={viewMode === "map"}
              >
                <Network className="h-3.5 w-3.5" aria-hidden="true" />
                Map
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === "list"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
                aria-pressed={viewMode === "list"}
              >
                <List className="h-3.5 w-3.5" aria-hidden="true" />
                List
              </button>
            </div>
          </div>
        </div>

        {/* Accessible Legend + Filter Chips + Year Slider */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter publications by status">
            <button
              type="button"
              onClick={() => setStatusFilter("all")}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                statusFilter === "all"
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              All ({classified.length})
            </button>
            {(["baseline_only", "new", "shared", "lost"] as NodeVisualStatus[]).map((st) => {
              const meta = STATUS_META[st];
              const count = statusCounts[st];
              const isSelected = statusFilter === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(isSelected ? "all" : st)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    isSelected
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                  title={`Shape: ${meta.shapeLabel}`}
                >
                  <LegendGlyph status={st} inverted={isSelected} />
                  <span>{meta.label}</span>
                  <span className={isSelected ? "text-slate-300" : "text-slate-400"}>{count}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-600 no-print">
            <label htmlFor="year-filter" className="whitespace-nowrap font-medium">
              From {minYearFilter}
            </label>
            <input
              id="year-filter"
              type="range"
              min={yearBounds.min}
              max={yearBounds.max}
              value={minYearFilter}
              onChange={(e) => setMinYearFilter(Number(e.target.value))}
              className="w-24 accent-blue-600 cursor-pointer"
              aria-label="Minimum publication year"
            />
            {highlightedMutationId && (
              <button
                type="button"
                onClick={() => onHighlightMutation(null)}
                className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-200"
              >
                Clear focus
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Map or Synchronized Accessible List */}
      {viewMode === "map" ? (
        <div className="relative bg-[#F8FAFC]/60">
          {/* Subtle zoom controls */}
          <div className="absolute right-3 top-3 z-10 flex flex-col gap-1 rounded-xl border border-slate-200 bg-white/95 p-1 shadow-xs no-print">
            <button
              type="button"
              onClick={() => handleZoom(1.25)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              aria-label="Zoom in"
              title="Zoom in"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleZoom(0.8)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              aria-label="Zoom out"
              title="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleResetView}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              aria-label="Reset map view and filters"
              title="Reset view"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>

          <svg
            ref={svgRef}
            viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
            className="h-[270px] w-full cursor-grab active:cursor-grabbing sm:h-[450px]"
            role="group"
            aria-label="Interactive evidence map showing publications grouped by baseline and terminology variations"
          >
            <defs>
              <radialGradient id="coreGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#2563EB" stopOpacity="0.06" />
                <stop offset="65%" stopColor="#8B5CF6" stopOpacity="0.025" />
                <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
              </radialGradient>
            </defs>

            <g ref={gRef}>
              {/* Semantic concentric guide rings (distance = proximity to baseline query) */}
              <circle
                cx={VIEW_WIDTH / 2}
                cy={VIEW_HEIGHT / 2}
                r={225}
                fill="url(#coreGlow)"
                stroke="#E2E8F0"
                strokeWidth="1"
                strokeDasharray="4 4"
              />
              <circle
                cx={VIEW_WIDTH / 2}
                cy={VIEW_HEIGHT / 2}
                r={138}
                fill="none"
                stroke="#E2E8F0"
                strokeWidth="1"
              />
              <circle
                cx={VIEW_WIDTH / 2}
                cy={VIEW_HEIGHT / 2}
                r={68}
                fill="none"
                stroke="#CBD5E1"
                strokeWidth="1"
                strokeDasharray="3 3"
              />

              <text
                x={VIEW_WIDTH / 2}
                y={VIEW_HEIGHT / 2 + 125}
                textAnchor="middle"
                className="fill-slate-400 text-[9px] font-medium uppercase tracking-wider select-none"
              >
                Baseline &amp; shared core
              </text>

              {/* Publication nodes (stable deterministic positions + smooth state transitions) */}
              {classified.map(({ pub, status, visible }) => {
                if (!visible) return null;
                const pt = positions.get(pub.id);
                if (!pt) return null;
                const meta = STATUS_META[status];
                const isSelected = selectedPubId === pub.id;
                const isHovered = hoveredPub?.pub.id === pub.id;
                const baseRadius = 5.2 + pub.relevance.score * 4.4;
                const r = isSelected || isHovered ? baseRadius + 2.2 : baseRadius;
                const feedback = userRelevanceFeedback[pub.id];

                const opacity = status === "lost"
                    ? 0.55
                    : feedback === "irrelevant"
                      ? 0.35
                      : 0.94;

                return (
                  <g
                    key={pub.id}
                    transform={`translate(${pt.x}, ${pt.y})`}
                    style={{
                      opacity,
                      transition: "opacity 280ms ease, transform 280ms ease",
                    }}
                    className="cursor-pointer outline-none"
                    tabIndex={visible ? 0 : -1}
                    role="button"
                    aria-label={`${pub.title} (${pub.year ?? "n.d."}) — ${meta.label}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectPublication(pub);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectPublication(pub);
                      }
                    }}
                    onMouseEnter={() => setHoveredPub({ pub, status, x: pt.x, y: pt.y })}
                    onMouseLeave={() => setHoveredPub(null)}
                  >
                    {isSelected && (
                      <circle r={r + 5} fill="none" stroke="#0F172A" strokeWidth={1.8} opacity={0.85} />
                    )}

                    {/* Non-color shape encoding per status */}
                    {status === "new" ? (
                      <rect
                        x={-r * 0.88}
                        y={-r * 0.88}
                        width={r * 1.76}
                        height={r * 1.76}
                        rx={1.8}
                        transform="rotate(45)"
                        fill={meta.color}
                        stroke={isSelected ? "#0F172A" : "#FFFFFF"}
                        strokeWidth={1.3}
                      />
                    ) : status === "shared" ? (
                      <rect
                        x={-r * 0.85}
                        y={-r * 0.85}
                        width={r * 1.7}
                        height={r * 1.7}
                        rx={2.5}
                        fill={meta.color}
                        stroke={isSelected ? "#0F172A" : "#FFFFFF"}
                        strokeWidth={1.3}
                      />
                    ) : status === "lost" ? (
                      <circle
                        r={r}
                        fill="#FFFBEB"
                        stroke={meta.color}
                        strokeWidth={2}
                        strokeDasharray="3 2"
                      />
                    ) : (
                      <circle
                        r={r}
                        fill={meta.color}
                        stroke={isSelected ? "#0F172A" : "#FFFFFF"}
                        strokeWidth={1.3}
                      />
                    )}

                    {feedback === "relevant" && (
                      <circle cx={r * 0.72} cy={-r * 0.72} r={2.8} fill="#0F172A" stroke="#FFFFFF" strokeWidth={0.8} />
                    )}
                  </g>
                );
              })}

              {/* Cluster sector labels rendered above nodes & outside clusters for crisp readability */}
              {!compareTargetId && sectorLabels.map((sec) => (
                <g
                  key={sec.mutationId}
                  onClick={() =>
                    onHighlightMutation(
                      highlightedMutationId === sec.mutationId ? null : sec.mutationId
                    )
                  }
                  className="cursor-pointer"
                >
                  <rect
                    x={sec.x - sec.label.length * 3.15 - 10}
                    y={sec.y - 10}
                    width={sec.label.length * 6.3 + 20}
                    height={20}
                    rx={10}
                    fill={
                      highlightedMutationId === sec.mutationId
                        ? "#0F172A"
                        : sec.active
                          ? "#FFFFFF"
                          : "#FFFBEB"
                    }
                    fillOpacity={0.96}
                    stroke={
                      highlightedMutationId === sec.mutationId
                        ? "#0F172A"
                        : sec.active
                          ? "#CBD5E1"
                          : "#F59E0B"
                    }
                    strokeWidth={1}
                  />
                  <text
                    x={sec.x}
                    y={sec.y + 3.5}
                    textAnchor="middle"
                    className={`text-[9.5px] font-medium select-none ${
                      highlightedMutationId === sec.mutationId
                        ? "fill-white"
                        : sec.active
                          ? "fill-slate-700"
                          : "fill-amber-900"
                    }`}
                  >
                    {sec.label}
                  </text>
                </g>
              ))}
            </g>
          </svg>

          {/* Hover Preview Tooltip */}
          {hoveredPub && (
            <div
              className="pointer-events-none absolute left-4 bottom-4 z-20 max-w-sm rounded-xl border border-slate-200 bg-white/98 p-3 shadow-lg"
              role="status"
            >
              <div className="mb-1 flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    STATUS_META[hoveredPub.status].badgeClass
                  }`}
                >
                  {STATUS_META[hoveredPub.status].label}
                </span>
                <span className="text-[11px] text-slate-500">
                  {hoveredPub.pub.year ?? "n.d."}
                  {typeof hoveredPub.pub.citationCount === "number" &&
                    ` · ${hoveredPub.pub.citationCount} citations`}
                </span>
              </div>
              <p className="line-clamp-2 text-xs font-semibold leading-snug text-slate-900">
                {hoveredPub.pub.title}
              </p>
              <p className="mt-1 truncate text-[11px] text-slate-500">
                {hoveredPub.pub.authors.slice(0, 3).join(", ") || "Unknown authors"}
                {hoveredPub.pub.venue ? ` · ${hoveredPub.pub.venue}` : ""}
              </p>
              <p className="mt-1 text-[10px] text-slate-500">
                Lexical match: <strong>{Math.round(hoveredPub.pub.relevance.score * 100)}</strong>/100
                {" · "}Found by {hoveredPub.pub.retrievedBy.length} search
                {hoveredPub.pub.retrievedBy.length === 1 ? "" : "es"} — click to inspect
              </p>
            </div>
          )}

          {/* Subtle footer hint */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-white px-4 py-2 text-[11px] text-slate-500">
            <span>
              {classified.filter(item=>item.visible).length} shown after filters. Counts use the full comparison. Node size reflects lexical match; position reflects discovery cluster (no citation edges implied).
            </span>
            <span className="hidden sm:inline">Scroll to zoom · Drag to pan · Click node for full record</span>
          </div>
        </div>
      ) : (
        /* Synchronized Accessible List View */
        <div className="max-h-[520px] overflow-y-auto divide-y divide-slate-100">
          {classified
            .filter((item) => item.visible)
            .sort((a, b) => b.pub.relevance.score - a.pub.relevance.score)
            .map(({ pub, status }) => {
              const meta = STATUS_META[status];
              return (
                <button
                  key={pub.id}
                  type="button"
                  onClick={() => onSelectPublication(pub)}
                  className="flex w-full items-start justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-slate-50 sm:px-5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                      >
                        <LegendGlyph status={status} />
                        {meta.label}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {pub.year ?? "n.d."}
                        {typeof pub.citationCount === "number" ? ` · ${pub.citationCount} citations` : ""}
                      </span>
                      {pub.openAccess.isOa && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          Open Access
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-medium text-slate-900 leading-snug">{pub.title}</p>
                    <p className="mt-0.5 text-xs text-slate-500 truncate">
                      {pub.authors.slice(0, 4).join(", ") || "Unknown authors"}
                      {pub.venue ? ` · ${pub.venue}` : ""}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-xs font-semibold text-slate-800">
                      {Math.round(pub.relevance.score * 100)}
                    </div>
                    <div className="text-[10px] text-slate-400">rel.</div>
                    {pub.url && <ExternalLink className="ml-auto mt-1 h-3 w-3 text-slate-400" aria-hidden="true" />}
                  </div>
                </button>
              );
            })}
        </div>
      )}
    </div>
  );
}

function LegendGlyph({ status, inverted = false }: { status: NodeVisualStatus; inverted?: boolean }) {
  const color = inverted ? "#FFFFFF" : STATUS_META[status].color;
  if (status === "new") {
    return (
      <span
        className="inline-block h-2 w-2 rotate-45 rounded-[1px]"
        style={{ backgroundColor: color }}
        aria-hidden="true"
      />
    );
  }
  if (status === "shared") {
    return (
      <span
        className="inline-block h-2 w-2 rounded-[2px]"
        style={{ backgroundColor: color }}
        aria-hidden="true"
      />
    );
  }
  if (status === "lost") {
    return (
      <span
        className="inline-block h-2.5 w-2.5 rounded-full border border-dashed"
        style={{ borderColor: color }}
        aria-hidden="true"
      />
    );
  }
  return (
    <span
      className="inline-block h-2.5 w-2.5 rounded-full"
      style={{ backgroundColor: color }}
      aria-hidden="true"
    />
  );
}
