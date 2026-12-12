import {
  areaD,
  differenceD,
  EndType,
  FillRule,
  inflatePathsD,
  isPositiveD,
  JoinType,
  PathD,
  PathsD,
  reversePathD,
  unionD,
} from 'clipper2-ts';
import { FootprintPresetId, HullGeometry, Point2D } from '../types/habitat';

export const GEOMETRY_LIMITS = {
  minSpanM: 3.0,
  maxSpanM: 40.0,
  minAreaM2: 4.0,
  maxAreaM2: 900.0,
  minUsableAreaM2: 2.0,
  minDeckHeightM: 2.0,
  maxDeckHeightM: 5.0,
  minDecks: 1,
  maxDecks: 5,
  minWallThicknessM: 0.05,
  maxWallThicknessM: 1.5,
  minVertices: 3,
  maxOuterVertices: 64,
  maxHoles: 8,
  maxHoleVertices: 48,
  minCustomEdgeLengthM: 0.2,
  gridStepM: 0.25,
  maxAStarCellsPerDeck: 30000,
} as const;

export interface PolygonBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  depth: number;
}

export interface ResolvedFootprint {
  valid: boolean;
  errors: string[];
  preset: FootprintPresetId;
  outer: Point2D[];
  holes: Point2D[][];
  usableOuter: Point2D[];
  usableHoles: Point2D[][];
  bounds: PolygonBounds;
  usableBounds: PolygonBounds;
  grossFootprintAreaM2: number;
  usableFootprintAreaM2: number;
  isConceptualPlanar: boolean;
}

const CLIPPER_PRECISION = 4;
const EPS = 1e-6;

export function signedRingArea(ring: Point2D[]): number {
  if (ring.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

export function ringArea(ring: Point2D[]): number {
  return Math.abs(signedRingArea(ring));
}

export function ensurePositiveOrientation(ring: Point2D[]): Point2D[] {
  return signedRingArea(ring) >= 0 ? ring.map((p) => ({ ...p })) : [...ring].reverse().map((p) => ({ ...p }));
}

export function ensureNegativeOrientation(ring: Point2D[]): Point2D[] {
  return signedRingArea(ring) <= 0 ? ring.map((p) => ({ ...p })) : [...ring].reverse().map((p) => ({ ...p }));
}

export function ringBounds(ring: Point2D[]): PolygonBounds {
  if (ring.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, depth: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of ring) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(0, maxX - minX),
    depth: Math.max(0, maxY - minY),
  };
}

function orient2d(a: Point2D, b: Point2D, c: Point2D): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

export function pointOnSegment(p: Point2D, a: Point2D, b: Point2D, eps = 1e-5): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len <= eps) return Math.hypot(p.x - a.x, p.y - a.y) <= eps;
  const cross = Math.abs(orient2d(a, b, p));
  if (cross > eps * len) return false;
  const dot = (p.x - a.x) * dx + (p.y - a.y) * dy;
  return dot >= -eps * len && dot <= len * len + eps * len;
}

export function segmentsProperlyIntersect(a: Point2D, b: Point2D, c: Point2D, d: Point2D, eps = 1e-7): boolean {
  const o1 = orient2d(a, b, c);
  const o2 = orient2d(a, b, d);
  const o3 = orient2d(c, d, a);
  const o4 = orient2d(c, d, b);
  return (
    ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) &&
    ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))
  );
}

export function segmentsIntersectInclusive(a: Point2D, b: Point2D, c: Point2D, d: Point2D, eps = 1e-6): boolean {
  if (
    Math.max(a.x, b.x) < Math.min(c.x, d.x) - eps ||
    Math.max(c.x, d.x) < Math.min(a.x, b.x) - eps ||
    Math.max(a.y, b.y) < Math.min(c.y, d.y) - eps ||
    Math.max(c.y, d.y) < Math.min(a.y, b.y) - eps
  ) {
    return false;
  }
  if (segmentsProperlyIntersect(a, b, c, d, eps)) return true;
  return (
    pointOnSegment(a, c, d, eps) ||
    pointOnSegment(b, c, d, eps) ||
    pointOnSegment(c, a, b, eps) ||
    pointOnSegment(d, a, b, eps)
  );
}

export function hasRingSelfIntersection(ring: Point2D[]): boolean {
  const n = ring.length;
  if (n < 3) return true;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-5) return true;
    for (let j = i + 1; j < n; j++) {
      const c = ring[j];
      const d = ring[(j + 1) % n];
      const isAdjacent = j === i || (i + 1) % n === j || (j + 1) % n === i;
      if (isAdjacent) {
        // Reject exact 180-degree collinear fold-backs on shared vertex b == c or d == a
        const shared = (i + 1) % n === j ? b : a;
        const otherPrev = (i + 1) % n === j ? a : d;
        const otherNext = (i + 1) % n === j ? d : b;
        const vx1 = otherPrev.x - shared.x;
        const vy1 = otherPrev.y - shared.y;
        const vx2 = otherNext.x - shared.x;
        const vy2 = otherNext.y - shared.y;
        const l1 = Math.hypot(vx1, vy1);
        const l2 = Math.hypot(vx2, vy2);
        if (l1 > 1e-6 && l2 > 1e-6) {
          const cross = Math.abs(vx1 * vy2 - vy1 * vx2) / (l1 * l2);
          const dot = (vx1 * vx2 + vy1 * vy2) / (l1 * l2);
          if (cross < 1e-5 && dot > 0.999999) return true;
        }
        continue;
      }
      if (segmentsIntersectInclusive(a, b, c, d, 1e-6)) {
        return true;
      }
    }
  }
  return false;
}

export function pointInRing(px: number, py: number, ring: Point2D[], includeBoundary = true): boolean {
  const n = ring.length;
  if (n < 3) return false;
  const pt = { x: px, y: py };
  for (let i = 0; i < n; i++) {
    if (pointOnSegment(pt, ring[i], ring[(i + 1) % n], 1e-5)) {
      return includeBoundary;
    }
  }
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i].x;
    const yi = ring[i].y;
    const xj = ring[j].x;
    const yj = ring[j].y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointInPolygonWithHoles(
  px: number,
  py: number,
  outer: Point2D[],
  holes: Point2D[][],
  includeBoundary = true
): boolean {
  if (!pointInRing(px, py, outer, includeBoundary)) return false;
  for (const hole of holes) {
    if (includeBoundary) {
      if (pointInRing(px, py, hole, false)) return false;
    } else {
      if (pointInRing(px, py, hole, true)) return false;
    }
  }
  return true;
}

export function findRingInteriorPoint(ring: Point2D[]): Point2D {
  const n = ring.length;
  if (n < 3) return ring[0] ?? { x: 0, y: 0 };
  const ccw = ensurePositiveOrientation(ring);
  for (let i = 0; i < n; i++) {
    const a = ccw[(i - 1 + n) % n];
    const b = ccw[i];
    const c = ccw[(i + 1) % n];
    if (orient2d(a, b, c) <= 1e-7) continue;
    const centroid = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 };
    if (pointInRing(centroid.x, centroid.y, ring, false)) {
      return centroid;
    }
  }
  const b = ringBounds(ring);
  for (let gy = 1; gy < 8; gy++) {
    for (let gx = 1; gx < 8; gx++) {
      const px = b.minX + (b.width * gx) / 8;
      const py = b.minY + (b.depth * gy) / 8;
      if (pointInRing(px, py, ring, false)) return { x: px, y: py };
    }
  }
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
}

function segmentPolygonHitTs(a: Point2D, b: Point2D, rings: Point2D[][]): number[] {
  const ts = [0, 1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-10) return ts;

  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const c = ring[i];
      const d = ring[(i + 1) % ring.length];
      if (pointOnSegment(c, a, b, 1e-5)) {
        const t = ((c.x - a.x) * dx + (c.y - a.y) * dy) / lenSq;
        if (t > 1e-5 && t < 1 - 1e-5) ts.push(t);
      }
      const denom = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
      if (Math.abs(denom) > 1e-9) {
        const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / denom;
        const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / denom;
        if (t > 1e-5 && t < 1 - 1e-5 && u >= -1e-5 && u <= 1 + 1e-5) {
          ts.push(t);
        }
      }
    }
  }
  ts.sort((p, q) => p - q);
  return ts;
}

/**
 * Exact full-footprint rectangle-in-polygon-with-holes containment check.
 * Rejects rectangles whose 4 corners lie inside valid floor if edges or interior cross a concave notch or hole.
 */
export function isRectInsidePolygonWithHoles(
  x: number,
  y: number,
  w: number,
  h: number,
  usableOuter: Point2D[],
  usableHoles: Point2D[][]
): boolean {
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0 || usableOuter.length < 3) {
    return false;
  }

  const ob = ringBounds(usableOuter);
  const tol = 1e-4;
  if (
    x < ob.minX - tol ||
    y < ob.minY - tol ||
    x + w > ob.maxX + tol ||
    y + h > ob.maxY + tol
  ) {
    return false;
  }

  const corners: Point2D[] = [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];

  // 1. All 4 corners + center must lie inside usable polygon (and outside hole interiors)
  for (const c of corners) {
    if (!pointInPolygonWithHoles(c.x, c.y, usableOuter, usableHoles, true)) return false;
  }
  if (!pointInPolygonWithHoles(x + w / 2, y + h / 2, usableOuter, usableHoles, true)) {
    return false;
  }

  const rectEdges: Array<[Point2D, Point2D]> = [
    [corners[0], corners[1]],
    [corners[1], corners[2]],
    [corners[2], corners[3]],
    [corners[3], corners[0]],
  ];
  const allRings = [usableOuter, ...usableHoles];

  // 2. No rectangle edge may properly cross any outer or hole boundary edge
  for (const [ra, rb] of rectEdges) {
    for (const ring of allRings) {
      for (let i = 0; i < ring.length; i++) {
        const pa = ring[i];
        const pb = ring[(i + 1) % ring.length];
        if (segmentsProperlyIntersect(ra, rb, pa, pb, 1e-5)) {
          return false;
        }
      }
    }
    // Verify every sub-segment midpoint along the rect edge stays inside usable space
    const ts = segmentPolygonHitTs(ra, rb, allRings);
    for (let k = 0; k < ts.length - 1; k++) {
      if (ts[k + 1] - ts[k] <= 1e-5) continue;
      const tm = (ts[k] + ts[k + 1]) * 0.5;
      const mx = ra.x + (rb.x - ra.x) * tm;
      const my = ra.y + (rb.y - ra.y) * tm;
      if (!pointInPolygonWithHoles(mx, my, usableOuter, usableHoles, true)) {
        return false;
      }
    }
  }

  // 3. No outer or hole vertex may sit strictly inside the rectangle interior
  for (const ring of allRings) {
    for (const v of ring) {
      if (v.x > x + tol && v.x < x + w - tol && v.y > y + tol && v.y < y + h - tol) {
        return false;
      }
    }
  }

  // 4. Verify center scanlines & every hole's strictly interior point are not swallowed by the rectangle
  const centerLineMidpts: Point2D[] = [
    { x: x + w * 0.25, y: y + h * 0.5 },
    { x: x + w * 0.75, y: y + h * 0.5 },
    { x: x + w * 0.5, y: y + h * 0.25 },
    { x: x + w * 0.5, y: y + h * 0.75 },
  ];
  for (const pt of centerLineMidpts) {
    if (!pointInPolygonWithHoles(pt.x, pt.y, usableOuter, usableHoles, false)) {
      // Allow boundary point only when w or h is tiny; strictly interior fraction 0.25/0.5/0.75 must never be in a hole or outside outer
      return false;
    }
  }

  for (const hole of usableHoles) {
    const hip = findRingInteriorPoint(hole);
    if (hip.x >= x + tol && hip.x <= x + w - tol && hip.y >= y + tol && hip.y <= y + h - tol) {
      return false;
    }
  }

  return true;
}

export function distancePointToRingEdges(px: number, py: number, ring: Point2D[]): number {
  let minDist = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const lenSq = vx * vx + vy * vy;
    let t = 0;
    if (lenSq > 1e-10) {
      t = Math.max(0, Math.min(1, ((px - a.x) * vx + (py - a.y) * vy) / lenSq));
    }
    const projX = a.x + t * vx;
    const projY = a.y + t * vy;
    const d = Math.hypot(px - projX, py - projY);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

export function minClearanceInPolygon(
  px: number,
  py: number,
  usableOuter: Point2D[],
  usableHoles: Point2D[][]
): number {
  if (!pointInPolygonWithHoles(px, py, usableOuter, usableHoles, false)) return 0;
  let minD = distancePointToRingEdges(px, py, usableOuter);
  for (const h of usableHoles) {
    minD = Math.min(minD, distancePointToRingEdges(px, py, h));
  }
  return minD;
}

export function findInteriorAnchor(
  usableOuter: Point2D[],
  usableHoles: Point2D[][],
  preferred?: Point2D,
  minClearanceM = 0.5
): Point2D {
  if (
    preferred &&
    Number.isFinite(preferred.x) &&
    Number.isFinite(preferred.y) &&
    minClearanceInPolygon(preferred.x, preferred.y, usableOuter, usableHoles) >= minClearanceM
  ) {
    return preferred;
  }
  const b = ringBounds(usableOuter);
  let bestPt: Point2D = {
    x: b.minX + b.width * 0.5,
    y: b.minY + b.depth * 0.5,
  };
  let bestClear = minClearanceInPolygon(bestPt.x, bestPt.y, usableOuter, usableHoles);
  const stepsX = Math.max(8, Math.min(36, Math.round(b.width / 0.5)));
  const stepsY = Math.max(8, Math.min(36, Math.round(b.depth / 0.5)));
  for (let iy = 1; iy < stepsY; iy++) {
    for (let ix = 1; ix < stepsX; ix++) {
      const px = b.minX + (b.width * ix) / stepsX;
      const py = b.minY + (b.depth * iy) / stepsY;
      const clr = minClearanceInPolygon(px, py, usableOuter, usableHoles);
      if (clr > bestClear) {
        bestClear = clr;
        bestPt = { x: Number(px.toFixed(2)), y: Number(py.toFixed(2)) };
      }
    }
  }
  return bestPt;
}

export function buildSvgPath(
  outer: Point2D[],
  holes: Point2D[][],
  toPx: (meters: number) => number
): string {
  const serializeRing = (ring: Point2D[]): string => {
    if (ring.length === 0) return '';
    return (
      ring
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toPx(p.x).toFixed(2)} ${toPx(p.y).toFixed(2)}`)
        .join(' ') + ' Z'
    );
  };
  return [serializeRing(outer), ...holes.map(serializeRing)].filter(Boolean).join(' ');
}

function toPathD(ring: Point2D[], positiveWinding: boolean): PathD {
  const ordered = positiveWinding ? ensurePositiveOrientation(ring) : ensureNegativeOrientation(ring);
  const p: PathD = ordered.map((pt) => ({ x: pt.x, y: pt.y }));
  if (isPositiveD(p) !== positiveWinding) {
    return reversePathD(p);
  }
  return p;
}

function fromPathD(path: PathD): Point2D[] {
  return path.map((pt) => ({
    x: Number(pt.x.toFixed(4)),
    y: Number(pt.y.toFixed(4)),
  }));
}

export function normalizeCustomPolygons(
  outer: Point2D[],
  holes: Point2D[][] = []
): { outer: Point2D[]; holes: Point2D[][] } {
  const b = ringBounds(outer);
  const shiftRing = (r: Point2D[]): Point2D[] =>
    r.map((p) => ({
      x: Number((p.x - b.minX).toFixed(3)),
      y: Number((p.y - b.minY).toFixed(3)),
    }));
  return {
    outer: ensurePositiveOrientation(shiftRing(outer)),
    holes: holes.map((h) => ensureNegativeOrientation(shiftRing(h))),
  };
}

export function validateRawRing(
  ring: Point2D[],
  label: string,
  maxVertices: number,
  enforceMinEdge: boolean
): string[] {
  const errors: string[] = [];
  if (!Array.isArray(ring) || ring.length < GEOMETRY_LIMITS.minVertices) {
    return [`${label} must contain at least ${GEOMETRY_LIMITS.minVertices} vertices.`];
  }
  if (ring.length > maxVertices) {
    errors.push(`${label} exceeds limit of ${maxVertices} vertices (${ring.length} given).`);
  }
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      errors.push(`${label} vertex ${i + 1} has non-finite coordinates.`);
      return errors;
    }
    const next = ring[(i + 1) % ring.length];
    const edgeLen = Math.hypot(next.x - p.x, next.y - p.y);
    const minLen = enforceMinEdge ? GEOMETRY_LIMITS.minCustomEdgeLengthM : 0.01;
    if (edgeLen < minLen) {
      errors.push(
        `${label} edge ${i + 1} is too short (${edgeLen.toFixed(2)} m < ${minLen.toFixed(2)} m).`
      );
    }
  }
  if (hasRingSelfIntersection(ring)) {
    errors.push(`${label} self-intersects or contains overlapping edges.`);
  }
  const area = ringArea(ring);
  if (area < 0.25) {
    errors.push(`${label} has near-zero area (${area.toFixed(2)} m²).`);
  }
  return errors;
}

export function validateAndOffsetFootprint(
  rawOuter: Point2D[],
  rawHoles: Point2D[][],
  wallThickness: number,
  preset: FootprintPresetId,
  isConceptualPlanar: boolean
): ResolvedFootprint {
  const errors: string[] = [];
  const bounds = ringBounds(rawOuter);

  if (!Number.isFinite(wallThickness) || wallThickness < GEOMETRY_LIMITS.minWallThicknessM || wallThickness > GEOMETRY_LIMITS.maxWallThicknessM) {
    errors.push(
      `Wall thickness must be between ${GEOMETRY_LIMITS.minWallThicknessM} m and ${GEOMETRY_LIMITS.maxWallThicknessM} m.`
    );
  }

  const enforceMinEdge = preset === 'custom_polygon';
  errors.push(
    ...validateRawRing(rawOuter, 'Outer outline', GEOMETRY_LIMITS.maxOuterVertices, enforceMinEdge)
  );

  if (bounds.width > GEOMETRY_LIMITS.maxSpanM || bounds.depth > GEOMETRY_LIMITS.maxSpanM) {
    errors.push(
      `Outer span (${bounds.width.toFixed(1)}×${bounds.depth.toFixed(1)} m) exceeds ${GEOMETRY_LIMITS.maxSpanM}×${GEOMETRY_LIMITS.maxSpanM} m limit.`
    );
  }
  if (bounds.width < GEOMETRY_LIMITS.minSpanM || bounds.depth < GEOMETRY_LIMITS.minSpanM) {
    errors.push(
      `Outer span (${bounds.width.toFixed(1)}×${bounds.depth.toFixed(1)} m) is narrower than ${GEOMETRY_LIMITS.minSpanM} m minimum.`
    );
  }

  if (rawHoles.length > GEOMETRY_LIMITS.maxHoles) {
    errors.push(`Too many internal holes (${rawHoles.length} > max ${GEOMETRY_LIMITS.maxHoles}).`);
  }

  const outerOriented = ensurePositiveOrientation(rawOuter);
  const holesOriented: Point2D[][] = [];

  for (let hIdx = 0; hIdx < rawHoles.length; hIdx++) {
    const hole = rawHoles[hIdx];
    const holeErrs = validateRawRing(
      hole,
      `Hole #${hIdx + 1}`,
      GEOMETRY_LIMITS.maxHoleVertices,
      true
    );
    errors.push(...holeErrs);
    if (holeErrs.length === 0) {
      // Every vertex of hole must lie strictly inside outer ring, and no hole edge may cross/touch outer edges
      let holeInside = true;
      for (const v of hole) {
        if (!pointInRing(v.x, v.y, outerOriented, false)) {
          holeInside = false;
          break;
        }
      }
      if (!holeInside) {
        errors.push(`Hole #${hIdx + 1} must lie strictly inside the outer habitat boundary.`);
      } else {
        let crossesOuter = false;
        for (let i = 0; i < hole.length && !crossesOuter; i++) {
          for (let j = 0; j < outerOriented.length; j++) {
            if (
              segmentsIntersectInclusive(
                hole[i],
                hole[(i + 1) % hole.length],
                outerOriented[j],
                outerOriented[(j + 1) % outerOriented.length],
                1e-5
              )
            ) {
              crossesOuter = true;
              break;
            }
          }
        }
        if (crossesOuter) {
          errors.push(`Hole #${hIdx + 1} intersects or touches the outer habitat boundary.`);
        }
      }
      holesOriented.push(ensureNegativeOrientation(hole));
    }
  }

  // Check pairwise hole overlap/intersection/nesting
  for (let a = 0; a < holesOriented.length; a++) {
    for (let b = a + 1; b < holesOriented.length; b++) {
      const ha = holesOriented[a];
      const hb = holesOriented[b];
      let touches = false;
      for (let i = 0; i < ha.length && !touches; i++) {
        for (let j = 0; j < hb.length; j++) {
          if (segmentsIntersectInclusive(ha[i], ha[(i + 1) % ha.length], hb[j], hb[(j + 1) % hb.length], 1e-5)) {
            touches = true;
            break;
          }
        }
      }
      if (
        touches ||
        pointInRing(ha[0].x, ha[0].y, hb, true) ||
        pointInRing(hb[0].x, hb[0].y, ha, true)
      ) {
        errors.push(`Hole #${a + 1} overlaps or touches Hole #${b + 1}.`);
      }
    }
  }

  const outerArea = ringArea(outerOriented);
  const holesArea = holesOriented.reduce((s, h) => s + ringArea(h), 0);
  const grossFootprintAreaM2 = Number((outerArea - holesArea).toFixed(4));

  if (grossFootprintAreaM2 < GEOMETRY_LIMITS.minAreaM2) {
    errors.push(
      `Net footprint area (${grossFootprintAreaM2.toFixed(1)} m²) is below minimum ${GEOMETRY_LIMITS.minAreaM2} m².`
    );
  }
  if (grossFootprintAreaM2 > GEOMETRY_LIMITS.maxAreaM2) {
    errors.push(
      `Net footprint area (${grossFootprintAreaM2.toFixed(1)} m²) exceeds maximum ${GEOMETRY_LIMITS.maxAreaM2} m².`
    );
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      preset,
      outer: outerOriented,
      holes: holesOriented,
      usableOuter: outerOriented,
      usableHoles: holesOriented,
      bounds,
      usableBounds: bounds,
      grossFootprintAreaM2: Math.max(0, grossFootprintAreaM2),
      usableFootprintAreaM2: 0,
      isConceptualPlanar,
    };
  }

  // Exact Clipper2 inward offset of outer boundary and outward expansion of internal holes
  try {
    const outerPD = toPathD(outerOriented, true);
    const innerOuterPaths = inflatePathsD(
      [outerPD],
      -wallThickness,
      JoinType.Miter,
      EndType.Polygon,
      2.5,
      CLIPPER_PRECISION
    );

    if (innerOuterPaths.length === 0) {
      errors.push('Wall thickness collapses the usable interior to zero.');
    } else if (innerOuterPaths.length > 1) {
      errors.push(
        'Wall thickness splits the habitat into disconnected usable regions; disconnected structures are unsupported.'
      );
    }

    let finalUsable: PathsD = innerOuterPaths;
    if (errors.length === 0 && holesOriented.length > 0) {
      const holeInflatedPaths: PathsD = [];
      for (const h of holesOriented) {
        const hp = toPathD(h, true);
        const exp = inflatePathsD(
          [hp],
          wallThickness,
          JoinType.Miter,
          EndType.Polygon,
          2.5,
          CLIPPER_PRECISION
        );
        for (const p of exp) holeInflatedPaths.push(p);
      }
      const holeUnion = unionD(holeInflatedPaths, FillRule.NonZero, CLIPPER_PRECISION);
      finalUsable = differenceD(innerOuterPaths, holeUnion, FillRule.NonZero, CLIPPER_PRECISION);
    }

    const posContours: Point2D[][] = [];
    const negContours: Point2D[][] = [];
    let usableArea = 0;

    for (const path of finalUsable) {
      const areaSigned = areaD(path);
      usableArea += areaSigned;
      if (path.length < 3 || Math.abs(areaSigned) < 0.05) continue;
      if (areaSigned > 0) {
        posContours.push(fromPathD(path));
      } else {
        negContours.push(fromPathD(path));
      }
    }

    if (errors.length === 0) {
      if (posContours.length === 0) {
        errors.push('Wall offsets or internal holes leave no usable interior space.');
      } else if (posContours.length > 1) {
        errors.push(
          'Internal holes or wall offsets disconnect the interior into multiple islands; only single connected interiors are supported.'
        );
      } else if (holesOriented.length > 0 && negContours.length !== holesOriented.length) {
        errors.push(
          'Internal hole wall offset merges with outer wall or another hole; increase spacing between holes and outer wall.'
        );
      } else if (usableArea < GEOMETRY_LIMITS.minUsableAreaM2) {
        errors.push(
          `Usable floor area (${usableArea.toFixed(1)} m²) is below ${GEOMETRY_LIMITS.minUsableAreaM2} m² minimum.`
        );
      }
    }

    if (errors.length > 0) {
      return {
        valid: false,
        errors,
        preset,
        outer: outerOriented,
        holes: holesOriented,
        usableOuter: outerOriented,
        usableHoles: holesOriented,
        bounds,
        usableBounds: bounds,
        grossFootprintAreaM2,
        usableFootprintAreaM2: Math.max(0, Number(usableArea.toFixed(4))),
        isConceptualPlanar,
      };
    }

    const usableOuter = posContours[0];
    const usableHoles = negContours;
    return {
      valid: true,
      errors: [],
      preset,
      outer: outerOriented,
      holes: holesOriented,
      usableOuter,
      usableHoles,
      bounds,
      usableBounds: ringBounds(usableOuter),
      grossFootprintAreaM2,
      usableFootprintAreaM2: Number(usableArea.toFixed(4)),
      isConceptualPlanar,
    };
  } catch (err) {
    return {
      valid: false,
      errors: [`Polygon offset failed: ${(err as Error).message}`],
      preset,
      outer: outerOriented,
      holes: holesOriented,
      usableOuter: outerOriented,
      usableHoles: holesOriented,
      bounds,
      usableBounds: bounds,
      grossFootprintAreaM2,
      usableFootprintAreaM2: 0,
      isConceptualPlanar,
    };
  }
}

export function generatePresetOuterRing(hull: HullGeometry): Point2D[] {
  const w = Number.isFinite(hull.length) ? hull.length : 12;
  const d = Number.isFinite(hull.diameter) ? hull.diameter : 6;
  const preset = hull.footprintPreset ?? 'legacy_hull';

  if (preset === 'custom_polygon' && hull.customOutline && hull.customOutline.length >= 3) {
    return hull.customOutline.map((p) => ({ x: p.x, y: p.y }));
  }

  if (preset === 'rectangle' || (preset === 'legacy_hull' && hull.type !== 'surface_dome')) {
    return [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: d },
      { x: 0, y: d },
    ];
  }

  if (preset === 'rounded_rectangle') {
    const rMax = Math.min(w, d) * 0.48;
    const r = Math.max(0.25, Math.min(rMax, hull.shapeConfig?.cornerRadiusM ?? 1.25));
    const pts: Point2D[] = [];
    const segs = 6;
    const corners = [
      { cx: w - r, cy: r, start: -Math.PI / 2, end: 0 },
      { cx: w - r, cy: d - r, start: 0, end: Math.PI / 2 },
      { cx: r, cy: d - r, start: Math.PI / 2, end: Math.PI },
      { cx: r, cy: r, start: Math.PI, end: (Math.PI * 3) / 2 },
    ];
    for (const c of corners) {
      for (let i = 0; i <= segs; i++) {
        const a = c.start + ((c.end - c.start) * i) / segs;
        pts.push({
          x: Number((c.cx + r * Math.cos(a)).toFixed(4)),
          y: Number((c.cy + r * Math.sin(a)).toFixed(4)),
        });
      }
    }
    return pts;
  }

  if (preset === 'circle' || (preset === 'legacy_hull' && hull.type === 'surface_dome')) {
    const rad = d / 2;
    const segs = 40;
    const pts: Point2D[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (Math.PI * 2 * i) / segs;
      pts.push({
        x: Number((rad + rad * Math.cos(a)).toFixed(4)),
        y: Number((rad + rad * Math.sin(a)).toFixed(4)),
      });
    }
    return pts;
  }

  if (preset === 'ellipse') {
    const rx = w / 2;
    const ry = d / 2;
    const segs = 40;
    const pts: Point2D[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (Math.PI * 2 * i) / segs;
      pts.push({
        x: Number((rx + rx * Math.cos(a)).toFixed(4)),
        y: Number((ry + ry * Math.sin(a)).toFixed(4)),
      });
    }
    return pts;
  }

  if (preset === 'regular_polygon') {
    const sides = Math.max(3, Math.min(12, Math.round(hull.shapeConfig?.polygonSides ?? 6)));
    const rx = w / 2;
    const ry = d / 2;
    const pts: Point2D[] = [];
    const phase = sides % 2 === 0 ? Math.PI / sides : -Math.PI / 2;
    for (let i = 0; i < sides; i++) {
      const a = phase + (Math.PI * 2 * i) / sides;
      pts.push({
        x: Number((rx + rx * Math.cos(a)).toFixed(4)),
        y: Number((ry + ry * Math.sin(a)).toFixed(4)),
      });
    }
    return normalizeCustomPolygons(pts).outer;
  }

  if (preset === 'l_shape') {
    const ratio = Math.max(0.3, Math.min(0.75, hull.shapeConfig?.wingRatio ?? 0.5));
    const cutX = Number((w * ratio).toFixed(3));
    const cutY = Number((d * ratio).toFixed(3));
    return [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: cutY },
      { x: cutX, y: cutY },
      { x: cutX, y: d },
      { x: 0, y: d },
    ];
  }

  if (preset === 't_shape') {
    const ratio = Math.max(0.3, Math.min(0.75, hull.shapeConfig?.wingRatio ?? 0.5));
    const topBandY = Number((d * (1 - ratio)).toFixed(3));
    const stemW = Number((w * ratio).toFixed(3));
    const leftStem = Number(((w - stemW) * 0.5).toFixed(3));
    const rightStem = Number((leftStem + stemW).toFixed(3));
    return [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: topBandY },
      { x: rightStem, y: topBandY },
      { x: rightStem, y: d },
      { x: leftStem, y: d },
      { x: leftStem, y: topBandY },
      { x: 0, y: topBandY },
    ];
  }

  return [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: d },
    { x: 0, y: d },
  ];
}

export function resolveFootprintFromHull(hull: HullGeometry): ResolvedFootprint {
  const preset: FootprintPresetId = hull.footprintPreset ?? 'legacy_hull';
  const outer = generatePresetOuterRing(hull);
  const holes = Array.isArray(hull.holes) ? hull.holes : [];
  const isConceptualPlanar = preset !== 'legacy_hull';
  return validateAndOffsetFootprint(outer, holes, hull.wallThickness, preset, isConceptualPlanar);
}

export function getLegacyFootprintPresetLabel(preset: FootprintPresetId | undefined): string {
  switch (preset) {
    case 'rectangle':
      return 'Rectangle';
    case 'rounded_rectangle':
      return 'Rounded Rectangle';
    case 'circle':
      return 'Circle';
    case 'ellipse':
      return 'Ellipse';
    case 'regular_polygon':
      return 'Regular Polygon';
    case 'l_shape':
      return 'L-Shape';
    case 't_shape':
      return 'T-Shape';
    case 'custom_polygon':
      return 'Custom Outline';
    default:
      return 'Legacy Hull';
  }
}

export const EPS_GEOM = EPS;
