import type { Publication } from "@/lib/types";

export interface PositionedPoint {
  id: string;
  x: number;
  y: number;
}

function hashToFloat(input: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

/**
 * Computes deterministic, stable 2D coordinates for all publications inside the Evidence Map.
 * Layout semantics (grounded in real data, zero chaotic randomness):
 *   - Radial angle groups papers by their primary discovery mutation (so each search
 *     variation forms an intuitive cluster around the baseline core).
 *   - Distance from center encodes baseline presence + relevance:
 *       shared/baseline high-relevance papers sit near center;
 *       newly discovered single-variation papers fan outward into their cluster sector.
 *   - Small deterministic jitter prevents node overlap while guaranteeing identical
 *     coordinates across renders and term toggles.
 */
export function computeDeterministicLayout(
  publications: Publication[],
  mutationOrder: string[],
  baselineMutationId: string,
  width = 860,
  height = 540
): Map<string, PositionedPoint> {
  const cx = width / 2;
  const cy = height / 2;
  const maxR = Math.min(width, height) * 0.42;

  const nonBaselineIds = mutationOrder.filter((id) => id !== baselineMutationId);
  const sectorMap = new Map<string, number>();
  nonBaselineIds.forEach((id, i) => {
    sectorMap.set(id, (i / Math.max(1, nonBaselineIds.length)) * Math.PI * 2 - Math.PI / 2);
  });

  const positions = new Map<string, PositionedPoint>();

  for (const pub of publications) {
    const variationIds = pub.retrievedBy.filter((id) => id !== baselineMutationId);
    const inBase = pub.retrievedBy.includes(baselineMutationId);

    let angle: number;
    let radiusFactor: number;

    const jitterA = (hashToFloat(pub.id, 17) - 0.5) * 0.7;
    const jitterR = (hashToFloat(pub.id, 53) - 0.5) * 0.14;

    if (inBase && variationIds.length === 0) {
      // Baseline-only cluster: inner ring
      angle = hashToFloat(pub.id, 91) * Math.PI * 2;
      radiusFactor = 0.24 + (1 - pub.relevance.score) * 0.22 + jitterR * 0.5;
    } else if (inBase && variationIds.length > 0) {
      // Shared papers: bridge between center and their matching mutation sector
      const sectorAngles = variationIds
        .map((id) => sectorMap.get(id))
        .filter((a): a is number => a !== undefined);
      const meanAngle =
        sectorAngles.length > 0
          ? Math.atan2(
              sectorAngles.reduce((s, a) => s + Math.sin(a), 0),
              sectorAngles.reduce((s, a) => s + Math.cos(a), 0)
            )
          : hashToFloat(pub.id, 31) * Math.PI * 2;
      angle = meanAngle + jitterA * 0.45;
      radiusFactor = 0.36 + (1 - pub.relevance.score) * 0.2 + jitterR * 0.5;
    } else {
      // Newly discovered (non-baseline): outer sector of responsible variation
      const primaryMut = variationIds[0];
      const baseAngle = sectorMap.get(primaryMut) ?? hashToFloat(pub.id, 11) * Math.PI * 2;
      angle = baseAngle + jitterA * 0.65;
      radiusFactor = 0.64 + (1 - pub.relevance.score) * 0.24 + jitterR * 0.6;
    }

    const r = Math.max(24, Math.min(maxR, radiusFactor * maxR));
    positions.set(pub.id, {
      id: pub.id,
      x: cx + Math.cos(angle) * r,
      y: cy + Math.sin(angle) * r,
    });
  }

  // Gentle collision-relaxation pass (deterministic, fixed iterations)
  const pts = Array.from(positions.values());
  const minDist = 20;
  for (let iter = 0; iter < 18; iter++) {
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const dx = pts[j].x - pts[i].x;
        const dy = pts[j].y - pts[i].y;
        const d2 = dx * dx + dy * dy;
        if (d2 > 0 && d2 < minDist * minDist) {
          const d = Math.sqrt(d2);
          const push = (minDist - d) * 0.45;
          const ux = dx / d;
          const uy = dy / d;
          pts[i].x -= ux * push;
          pts[i].y -= uy * push;
          pts[j].x += ux * push;
          pts[j].y += uy * push;
        }
      }
      // Keep inside viewport margins
      pts[i].x = Math.max(28, Math.min(width - 28, pts[i].x));
      pts[i].y = Math.max(28, Math.min(height - 28, pts[i].y));
    }
  }

  return positions;
}
