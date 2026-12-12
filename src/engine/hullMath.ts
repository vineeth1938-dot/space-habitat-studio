import {
  BomLineItem,
  CustomZoneSpec,
  FootprintPresetId,
  HabitatCostBreakdown,
  HabitatMaterialsConfig,
  HullChangePreview,
  HullGeometry,
  HullMaterialId,
  InteriorMaterialId,
  LaunchProviderId,
  MissionConfig,
  Point2D,
  ShieldingMaterialId,
  ZoneNode,
} from '../types/habitat';
import {
  COST_BASIS_DISCLAIMER,
  getLaunchCostPerKg,
  HULL_MATERIALS,
  INTERIOR_MATERIALS,
  LAUNCH_PROVIDERS,
  SHIELDING_MATERIALS,
} from '../data/materialCatalog';
import { getZoneEffectiveCatalog, ZONE_CATALOG } from '../data/zoneCatalog';
import {
  findInteriorAnchor,
  GEOMETRY_LIMITS,
  isRectInsidePolygonWithHoles,
  minClearanceInPolygon,
  pointInPolygonWithHoles,
  ResolvedFootprint,
  resolveFootprintFromHull,
} from './polygonGeometry';
import { evaluateMissionResources } from './resourcesEngine';

export const GRID_STEP = 0.25;

const FOOTPRINT_CACHE = new Map<string, ResolvedFootprint>();

function footprintCacheKey(hull: HullGeometry): string {
  return JSON.stringify([
    hull.type,
    hull.diameter,
    hull.length,
    hull.wallThickness,
    hull.footprintPreset ?? 'legacy_hull',
    hull.shapeConfig ?? null,
    hull.customOutline ?? null,
    hull.holes ?? null,
  ]);
}

export function getResolvedFootprint(hull: HullGeometry): ResolvedFootprint {
  const key = footprintCacheKey(hull);
  const hit = FOOTPRINT_CACHE.get(key);
  if (hit) return hit;
  const computed = resolveFootprintFromHull(hull);
  if (FOOTPRINT_CACHE.size > 96) {
    const firstKey = FOOTPRINT_CACHE.keys().next().value;
    if (firstKey !== undefined) FOOTPRINT_CACHE.delete(firstKey);
  }
  FOOTPRINT_CACHE.set(key, computed);
  return computed;
}

export function clampFinite(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (min > max) return min;
  return Math.min(max, Math.max(min, value));
}

export function snapToGrid(value: number, step: number = GRID_STEP): number {
  if (!Number.isFinite(value) || step <= 0) return 0;
  return Math.round(value / step) * step;
}

function sanitizePointList(raw: unknown): Point2D[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const pts: Point2D[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return undefined;
    const x = Number((item as { x?: unknown }).x);
    const y = Number((item as { y?: unknown }).y);
    pts.push({ x, y });
  }
  return pts;
}

const VALID_FOOTPRINT_PRESETS = new Set<FootprintPresetId>([
  'legacy_hull',
  'rectangle',
  'rounded_rectangle',
  'circle',
  'ellipse',
  'regular_polygon',
  'l_shape',
  't_shape',
  'custom_polygon',
]);

export function sanitizeHullGeometry(rawHull: Partial<HullGeometry> | undefined): HullGeometry {
  const hullType =
    rawHull?.type === 'inflatable' || rawHull?.type === 'surface_dome'
      ? rawHull.type
      : 'rigid_cylinder';

  const footprintPreset: FootprintPresetId =
    rawHull?.footprintPreset && VALID_FOOTPRINT_PRESETS.has(rawHull.footprintPreset)
      ? rawHull.footprintPreset
      : 'legacy_hull';

  const diameter = Number(
    clampFinite(
      rawHull?.diameter ?? 6.0,
      GEOMETRY_LIMITS.minSpanM,
      GEOMETRY_LIMITS.maxSpanM
    ).toFixed(2)
  );
  const lengthRaw =
    (footprintPreset === 'legacy_hull' && hullType === 'surface_dome') ||
    footprintPreset === 'circle'
      ? diameter
      : (rawHull?.length ?? 12.0);
  const length = Number(
    clampFinite(lengthRaw, GEOMETRY_LIMITS.minSpanM, GEOMETRY_LIMITS.maxSpanM).toFixed(2)
  );
  const decks = Math.round(
    clampFinite(rawHull?.decks ?? 1, GEOMETRY_LIMITS.minDecks, GEOMETRY_LIMITS.maxDecks)
  );
  const wallThickness = Number(
    clampFinite(
      rawHull?.wallThickness ?? 0.25,
      GEOMETRY_LIMITS.minWallThicknessM,
      GEOMETRY_LIMITS.maxWallThicknessM
    ).toFixed(2)
  );

  const out: HullGeometry = {
    type: hullType,
    diameter,
    length,
    decks,
    wallThickness,
  };

  if (footprintPreset !== 'legacy_hull') {
    out.footprintPreset = footprintPreset;
  }

  if (typeof rawHull?.deckHeight === 'number' && Number.isFinite(rawHull.deckHeight)) {
    out.deckHeight = Number(
      clampFinite(
        rawHull.deckHeight,
        GEOMETRY_LIMITS.minDeckHeightM,
        GEOMETRY_LIMITS.maxDeckHeightM
      ).toFixed(2)
    );
    out.totalHeight = Number((out.deckHeight * decks).toFixed(2));
  } else if (typeof rawHull?.totalHeight === 'number' && Number.isFinite(rawHull.totalHeight)) {
    const inferredDeckH = Number(
      clampFinite(
        rawHull.totalHeight / decks,
        GEOMETRY_LIMITS.minDeckHeightM,
        GEOMETRY_LIMITS.maxDeckHeightM
      ).toFixed(2)
    );
    out.deckHeight = inferredDeckH;
    out.totalHeight = Number((inferredDeckH * decks).toFixed(2));
  }

  if (rawHull?.shapeConfig && typeof rawHull.shapeConfig === 'object') {
    out.shapeConfig = {
      ...(typeof rawHull.shapeConfig.cornerRadiusM === 'number' &&
      Number.isFinite(rawHull.shapeConfig.cornerRadiusM)
        ? {
            cornerRadiusM: Number(
              clampFinite(rawHull.shapeConfig.cornerRadiusM, 0.25, 10.0).toFixed(2)
            ),
          }
        : {}),
      ...(typeof rawHull.shapeConfig.polygonSides === 'number' &&
      Number.isFinite(rawHull.shapeConfig.polygonSides)
        ? { polygonSides: Math.round(clampFinite(rawHull.shapeConfig.polygonSides, 3, 12)) }
        : {}),
      ...(typeof rawHull.shapeConfig.wingRatio === 'number' &&
      Number.isFinite(rawHull.shapeConfig.wingRatio)
        ? { wingRatio: Number(clampFinite(rawHull.shapeConfig.wingRatio, 0.3, 0.75).toFixed(2)) }
        : {}),
    };
  }

  const customOutline = sanitizePointList(rawHull?.customOutline);
  if (customOutline && customOutline.length > 0) {
    out.customOutline = customOutline;
  }

  if (Array.isArray(rawHull?.holes) && rawHull.holes.length > 0) {
    const holes = rawHull.holes
      .map((h) => sanitizePointList(h))
      .filter((h): h is Point2D[] => Boolean(h && h.length > 0));
    if (holes.length > 0) out.holes = holes;
  }

  return out;
}

export function sanitizeMissionConfig(mission: MissionConfig): MissionConfig {
  const hull = sanitizeHullGeometry(mission.hull);
  const out: MissionConfig = {
    name: (mission.name || 'Space Habitat').slice(0, 80),
    crewSize: Math.round(clampFinite(mission.crewSize, 1, 16)),
    durationDays: Math.round(clampFinite(mission.durationDays, 1, 1500)),
    gravity:
      mission.gravity === '1/6g' || mission.gravity === '3/8g' ? mission.gravity : '0g',
    hull,
  };
  if (mission.resources && typeof mission.resources === 'object') {
    out.resources = structuredClone(mission.resources);
  }
  if (mission.materials && typeof mission.materials === 'object') {
    const rawMats = mission.materials;
    let hullMaterial: HullMaterialId =
      rawMats.hullMaterial in HULL_MATERIALS ? rawMats.hullMaterial : 'al_li_2195';
    if (out.gravity === '0g' && HULL_MATERIALS[hullMaterial].surfaceOnly) {
      hullMaterial = 'al_li_2195';
    }

    const interiorMaterial: InteriorMaterialId =
      rawMats.interiorMaterial in INTERIOR_MATERIALS
        ? rawMats.interiorMaterial
        : 'al_isogrid';

    let shieldingMaterial: ShieldingMaterialId =
      rawMats.shieldingMaterial in SHIELDING_MATERIALS
        ? rawMats.shieldingMaterial
        : 'hdpe_polyethylene';
    if (out.gravity === '0g' && SHIELDING_MATERIALS[shieldingMaterial].surfaceOnly) {
      shieldingMaterial = 'hdpe_polyethylene';
    }

    const launchProvider: LaunchProviderId =
      rawMats.launchProvider in LAUNCH_PROVIDERS
        ? rawMats.launchProvider
        : 'commercial_heavy';

    const sanitizedMats: HabitatMaterialsConfig = {
      hullMaterial,
      interiorMaterial,
      shieldingMaterial,
      launchProvider,
      ...(typeof rawMats.customLaunchCostPerKgUsd === 'number' &&
      Number.isFinite(rawMats.customLaunchCostPerKgUsd)
        ? {
            customLaunchCostPerKgUsd: Math.round(
              clampFinite(rawMats.customLaunchCostPerKgUsd, 100, 100000)
            ),
          }
        : {}),
      ...(typeof rawMats.targetBudgetM === 'number' &&
      Number.isFinite(rawMats.targetBudgetM) &&
      rawMats.targetBudgetM >= 0
        ? {
            targetBudgetM: rawMats.targetBudgetM,
          }
        : {}),
    };
    out.materials = sanitizedMats;
  }
  return out;
}

/**
 * Explicitly validates user-submitted hull measurements and polygons without silently clamping
 * out-of-range / non-finite / invalid custom shapes into a fallback rectangle.
 */
export function validateHullEditInput(raw: Partial<HullGeometry>): {
  valid: boolean;
  errors: string[];
  hull: HullGeometry;
  resolved: ResolvedFootprint;
} {
  const errors: string[] = [];
  const checkRange = (label: string, val: unknown, min: number, max: number) => {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      errors.push(`${label} must be a finite number.`);
    } else if (val < min || val > max) {
      errors.push(`${label} (${val}) must be between ${min} and ${max}.`);
    }
  };

  if (raw.diameter !== undefined) {
    checkRange('Width / Diameter (m)', raw.diameter, GEOMETRY_LIMITS.minSpanM, GEOMETRY_LIMITS.maxSpanM);
  }
  if (raw.length !== undefined) {
    checkRange('Length (m)', raw.length, GEOMETRY_LIMITS.minSpanM, GEOMETRY_LIMITS.maxSpanM);
  }
  if (raw.wallThickness !== undefined) {
    checkRange(
      'Wall thickness (m)',
      raw.wallThickness,
      GEOMETRY_LIMITS.minWallThicknessM,
      GEOMETRY_LIMITS.maxWallThicknessM
    );
  }
  if (raw.decks !== undefined) {
    checkRange('Deck count', raw.decks, GEOMETRY_LIMITS.minDecks, GEOMETRY_LIMITS.maxDecks);
    if (typeof raw.decks === 'number' && !Number.isInteger(raw.decks)) {
      errors.push('Deck count must be a whole integer.');
    }
  }
  if (raw.deckHeight !== undefined) {
    checkRange(
      'Deck height (m)',
      raw.deckHeight,
      GEOMETRY_LIMITS.minDeckHeightM,
      GEOMETRY_LIMITS.maxDeckHeightM
    );
  }
  if (raw.totalHeight !== undefined) {
    const decks = Math.max(1, Math.round(Number(raw.decks ?? 1)));
    checkRange(
      'Habitat height (m)',
      raw.totalHeight,
      GEOMETRY_LIMITS.minDeckHeightM * decks,
      GEOMETRY_LIMITS.maxDeckHeightM * decks
    );
  }

  const hull = sanitizeHullGeometry(raw);
  // Preserve exact raw wallThickness/customOutline/holes so invalid shapes fail explicitly
  if (typeof raw.wallThickness === 'number') {
    hull.wallThickness = raw.wallThickness;
  }
  if (Array.isArray(raw.customOutline)) {
    hull.customOutline = raw.customOutline;
  }
  if (Array.isArray(raw.holes)) {
    hull.holes = raw.holes;
  }

  const resolved = resolveFootprintFromHull(hull);
  if (!resolved.valid) {
    for (const err of resolved.errors) {
      if (!errors.includes(err)) errors.push(err);
    }
  }

  return {
    valid: errors.length === 0 && resolved.valid,
    errors,
    hull,
    resolved,
  };
}

export interface HullBounds {
  width: number; // X span (m)
  depth: number; // Y span (m)
  wall: number;
  deckHeight: number;
  totalHeight: number;
}

export function getHullBounds(hull: HullGeometry): HullBounds {
  const safeDecks = Math.max(1, hull.decks);
  const preset = hull.footprintPreset ?? 'legacy_hull';
  let width: number;
  let depth: number;

  if (preset === 'legacy_hull') {
    width = hull.type === 'surface_dome' ? hull.diameter : hull.length;
    depth = hull.diameter;
  } else {
    const resolved = getResolvedFootprint(hull);
    width = Math.max(GEOMETRY_LIMITS.minSpanM, resolved.bounds.width || hull.length);
    depth = Math.max(GEOMETRY_LIMITS.minSpanM, resolved.bounds.depth || hull.diameter);
  }

  const defaultDeckHeight =
    preset !== 'legacy_hull'
      ? 2.5
      : hull.type === 'surface_dome'
        ? Math.max(2.2, Math.min(3.0, (hull.diameter * 0.55) / safeDecks))
        : Math.max(2.2, Math.min(2.6, (hull.diameter * 0.85) / safeDecks));

  const deckHeight =
    typeof hull.deckHeight === 'number' && Number.isFinite(hull.deckHeight)
      ? clampFinite(
          hull.deckHeight,
          GEOMETRY_LIMITS.minDeckHeightM,
          GEOMETRY_LIMITS.maxDeckHeightM
        )
      : defaultDeckHeight;

  return {
    width,
    depth,
    wall: hull.wallThickness,
    deckHeight: Number(deckHeight.toFixed(2)),
    totalHeight: Number((deckHeight * safeDecks).toFixed(2)),
  };
}

export function getHullCornerRadius(hull: HullGeometry): number {
  if (hull.footprintPreset === 'rounded_rectangle') {
    return Math.max(
      0.25,
      Math.min(Math.min(hull.length, hull.diameter) * 0.48, hull.shapeConfig?.cornerRadiusM ?? 1.25)
    );
  }
  if (hull.type === 'surface_dome') return hull.diameter / 2;
  if (hull.type === 'inflatable') return Math.min(hull.diameter * 0.24, 1.6);
  return Math.min(hull.diameter * 0.16, 0.9);
}

/**
 * Computes the vertical inter-deck transfer hatch / ladder shaft
 * inside the active hull's valid usable interior (avoiding holes & concave notches).
 */
export function getVerticalTransferShaft(hull: HullGeometry): {
  x: number;
  y: number;
  radiusM: number;
} {
  const { width, depth, wall } = getHullBounds(hull);
  const preset = hull.footprintPreset ?? 'legacy_hull';

  if (preset === 'legacy_hull' && (!hull.holes || hull.holes.length === 0)) {
    if (hull.type === 'surface_dome') {
      return {
        x: snapToGrid(width / 2),
        y: snapToGrid(depth / 2),
        radiusM: 0.55,
      };
    }
    return {
      x: snapToGrid(Math.min(width / 2, wall + 0.75)),
      y: snapToGrid(depth / 2),
      radiusM: 0.5,
    };
  }

  const resolved = getResolvedFootprint(hull);
  const preferred =
    hull.type === 'surface_dome' || preset === 'circle'
      ? { x: snapToGrid(width / 2), y: snapToGrid(depth / 2) }
      : {
          x: snapToGrid(Math.min(resolved.usableBounds.maxX - 0.8, resolved.usableBounds.minX + 0.75)),
          y: snapToGrid((resolved.usableBounds.minY + resolved.usableBounds.maxY) / 2),
        };
  const anchor = findInteriorAnchor(resolved.usableOuter, resolved.usableHoles, preferred, 0.65);
  return {
    x: snapToGrid(anchor.x),
    y: snapToGrid(anchor.y),
    radiusM: 0.5,
  };
}

function isPointInsideLegacyHull(
  x: number,
  y: number,
  hull: HullGeometry,
  extraInset = 0
): boolean {
  const { width, depth, wall } = getHullBounds(hull);
  const inset = wall + extraInset;

  if (hull.type === 'surface_dome') {
    const cx = width / 2;
    const cy = depth / 2;
    const maxR = Math.max(0.5, width / 2 - inset);
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= maxR * maxR + 1e-6;
  }

  const minX = inset;
  const maxX = width - inset;
  const minY = inset;
  const maxY = depth - inset;
  if (x < minX - 1e-6 || x > maxX + 1e-6 || y < minY - 1e-6 || y > maxY + 1e-6) {
    return false;
  }

  const r = Math.max(0, getHullCornerRadius(hull) - inset);
  if (r <= 0) return true;

  const innerMinX = minX + r;
  const innerMaxX = maxX - r;
  const innerMinY = minY + r;
  const innerMaxY = maxY - r;

  if (x >= innerMinX && x <= innerMaxX) return true;
  if (y >= innerMinY && y <= innerMaxY) return true;

  const cornerX = x < innerMinX ? innerMinX : innerMaxX;
  const cornerY = y < innerMinY ? innerMinY : innerMaxY;
  const dx = x - cornerX;
  const dy = y - cornerY;
  return dx * dx + dy * dy <= r * r + 1e-6;
}

/**
 * Tests whether a 2D point (x, y) is inside the pressurized usable interior of the hull.
 */
export function isPointInsideHull(
  x: number,
  y: number,
  hull: HullGeometry,
  extraInset = 0
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const preset = hull.footprintPreset ?? 'legacy_hull';
  const hasHoles = Boolean(hull.holes && hull.holes.length > 0);

  if (preset === 'legacy_hull' && !hasHoles) {
    return isPointInsideLegacyHull(x, y, hull, extraInset);
  }

  const resolved = getResolvedFootprint(hull);
  if (!resolved.valid) return false;
  if (!pointInPolygonWithHoles(x, y, resolved.usableOuter, resolved.usableHoles, true)) {
    return false;
  }
  if (extraInset > 0) {
    return minClearanceInPolygon(x, y, resolved.usableOuter, resolved.usableHoles) >= extraInset - 1e-4;
  }
  return true;
}

/**
 * Tests whether a rectangular zone lies completely within the usable hull interior.
 * For arbitrary/concave polygons and holes, checks the full rectangle footprint (never 4-corner-only!).
 */
export function isRectInsideHull(
  x: number,
  y: number,
  w: number,
  h: number,
  hull: HullGeometry
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y) || w <= 0 || h <= 0) return false;
  const preset = hull.footprintPreset ?? 'legacy_hull';
  const hasHoles = Boolean(hull.holes && hull.holes.length > 0);

  if (preset === 'legacy_hull' && !hasHoles) {
    const eps = 0.02;
    const corners: Array<[number, number]> = [
      [x + eps, y + eps],
      [x + w - eps, y + eps],
      [x + eps, y + h - eps],
      [x + w - eps, y + h - eps],
      [x + w / 2, y + eps],
      [x + w / 2, y + h - eps],
      [x + eps, y + h / 2],
      [x + w - eps, y + h / 2],
    ];
    return corners.every(([cx, cy]) => isPointInsideLegacyHull(cx, cy, hull));
  }

  const resolved = getResolvedFootprint(hull);
  if (!resolved.valid) return false;
  return isRectInsidePolygonWithHoles(x, y, w, h, resolved.usableOuter, resolved.usableHoles);
}

function findNearestValidRectPosition(
  targetX: number,
  targetY: number,
  w: number,
  h: number,
  hull: HullGeometry
): { ok: boolean; x: number; y: number } {
  if (isRectInsideHull(targetX, targetY, w, h, hull)) {
    return { ok: true, x: targetX, y: targetY };
  }
  const { width, depth, wall } = getHullBounds(hull);
  const startX = snapToGrid(clampFinite(targetX, 0, Math.max(0, width - w)));
  const startY = snapToGrid(clampFinite(targetY, 0, Math.max(0, depth - h)));
  if (isRectInsideHull(startX, startY, w, h, hull)) {
    return { ok: true, x: startX, y: startY };
  }

  let best: { x: number; y: number; dist: number } | null = null;
  for (let py = snapToGrid(wall); py <= depth - wall - h + 0.01; py += 0.25) {
    for (let px = snapToGrid(wall); px <= width - wall - w + 0.01; px += 0.25) {
      const sx = snapToGrid(px);
      const sy = snapToGrid(py);
      if (!isRectInsideHull(sx, sy, w, h, hull)) continue;
      const dist = Math.hypot(sx - targetX, sy - targetY);
      if (!best || dist < best.dist) {
        best = { x: sx, y: sy, dist };
      }
    }
  }
  return best ? { ok: true, x: best.x, y: best.y } : { ok: false, x: targetX, y: targetY };
}

export interface ClampOptions {
  allowShrink?: boolean;
  respectLocked?: boolean;
}

/**
 * Clamps a zone's coordinates into the usable hull interior.
 * Pass `{ allowShrink: false, respectLocked: true }` for interactive editing & hull updates
 * so rooms are never silently shrunk or moved when locked.
 */
export function clampZoneToHull(
  zone: ZoneNode,
  hull: HullGeometry,
  options?: ClampOptions
): ZoneNode {
  const allowShrink = options?.allowShrink ?? true;
  const respectLocked = options?.respectLocked ?? false;
  if (respectLocked && zone.locked) {
    return zone;
  }

  const { width, depth, wall } = getHullBounds(hull);
  const cat = ZONE_CATALOG[zone.type] ?? ZONE_CATALOG.storage;
  const preset = hull.footprintPreset ?? 'legacy_hull';

  let w = snapToGrid(zone.width);
  let h = snapToGrid(zone.height);
  if (allowShrink) {
    const maxSpan =
      preset === 'legacy_hull' && hull.type === 'surface_dome'
        ? Math.max(1.25, snapToGrid((width / 2 - wall) * Math.SQRT2 - 0.25))
        : width - wall * 2;
    const maxW = Math.max(
      1.0,
      snapToGrid(Math.min(width - wall * 2, hull.type === 'surface_dome' && preset === 'legacy_hull' ? maxSpan : width - wall * 2))
    );
    const maxH = Math.max(
      1.0,
      snapToGrid(Math.min(depth - wall * 2, hull.type === 'surface_dome' && preset === 'legacy_hull' ? maxSpan : depth - wall * 2))
    );
    w = clampFinite(w, Math.min(cat.minWidth, maxW), maxW);
    h = clampFinite(h, Math.min(cat.minHeight, maxH), maxH);
  }

  const deck = Math.round(clampFinite(zone.deck, 0, Math.max(0, hull.decks - 1)));
  let x = clampFinite(snapToGrid(zone.x), snapToGrid(wall), Math.max(snapToGrid(wall), snapToGrid(width - wall - w)));
  let y = clampFinite(snapToGrid(zone.y), snapToGrid(wall), Math.max(snapToGrid(wall), snapToGrid(depth - wall - h)));

  let attempt = findNearestValidRectPosition(x, y, w, h, hull);
  if (!attempt.ok && allowShrink) {
    let guard = 0;
    while (!attempt.ok && (w > 1.0 || h > 1.0) && guard < 48) {
      guard++;
      if (w >= h && w > 1.0) w = Math.max(1.0, snapToGrid(w - 0.25));
      else if (h > 1.0) h = Math.max(1.0, snapToGrid(h - 0.25));
      else if (w > 1.0) w = Math.max(1.0, snapToGrid(w - 0.25));
      x = clampFinite(x, snapToGrid(wall), Math.max(snapToGrid(wall), snapToGrid(width - wall - w)));
      y = clampFinite(y, snapToGrid(wall), Math.max(snapToGrid(wall), snapToGrid(depth - wall - h)));
      attempt = findNearestValidRectPosition(x, y, w, h, hull);
    }
  }

  return {
    ...zone,
    deck,
    x: attempt.ok ? attempt.x : x,
    y: attempt.ok ? attempt.y : y,
    width: w,
    height: h,
    zHeight: clampFinite(zone.zHeight || cat.defaultZHeight, 1.8, 3.0),
  };
}

/**
 * Validates and normalizes an untrusted ZoneNode (e.g. from localStorage snapshots),
 * returning null if its structural identity or ZoneType is invalid.
 */
export function sanitizeZoneNode(
  raw: unknown,
  hull: HullGeometry,
  fallbackIndex = 0
): ZoneNode | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const type = obj.type === 'stowage' ? 'storage' : obj.type;
  if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(ZONE_CATALOG, type)) {
    return null;
  }
  const zoneType = type as ZoneNode['type'];
  const cat = ZONE_CATALOG[zoneType];
  const rotRaw = Number(obj.rotation);
  const rotation: 0 | 90 | 180 | 270 =
    rotRaw === 90 || rotRaw === 180 || rotRaw === 270 ? rotRaw : 0;
  const id =
    typeof obj.id === 'string' && obj.id.trim().length > 0
      ? obj.id.trim().slice(0, 64)
      : `${zoneType}-${fallbackIndex}`;
  const label =
    typeof obj.label === 'string' && obj.label.trim().length > 0
      ? obj.label.trim().replace(/\bstowage\b/gi, (word) => word[0] === 'S' ? 'Storage' : 'storage').slice(0, 60)
      : cat.label;

  let customSpec: CustomZoneSpec | undefined;
  if (obj.customSpec && typeof obj.customSpec === 'object') {
    const cs = obj.customSpec as Record<string, unknown>;
    customSpec = {
      color: typeof cs.color === 'string' ? cs.color.slice(0, 24) : '#6366f1',
      noiseEmitDba: clampFinite(Number(cs.noiseEmitDba ?? 48), 15, 90),
      illuminanceLux: clampFinite(Number(cs.illuminanceLux ?? 250), 20, 800),
      isWaterMassShield: Boolean(cs.isWaterMassShield),
      shortLabel: typeof cs.shortLabel === 'string' ? cs.shortLabel.slice(0, 12) : undefined,
    };
  }

  return clampZoneToHull(
    {
      id,
      type: zoneType,
      label,
      deck: typeof obj.deck === 'number' ? obj.deck : 0,
      x: typeof obj.x === 'number' ? obj.x : 1.0,
      y: typeof obj.y === 'number' ? obj.y : 1.0,
      width: typeof obj.width === 'number' ? obj.width : cat.defaultWidth,
      height: typeof obj.height === 'number' ? obj.height : cat.defaultHeight,
      zHeight: typeof obj.zHeight === 'number' ? obj.zHeight : cat.defaultZHeight,
      rotation,
      locked: Boolean(obj.locked),
      ...(customSpec ? { customSpec } : {}),
    },
    hull
  );
}

/**
 * Relocates colliding or out-of-hull unlocked modules onto the nearest open 0.25m slot
 * after hull shrinkage or deck-count reduction, preserving locked rooms and non-colliding
 * rooms without ever shrinking or deleting any module.
 */
export function resolveDeckAndHullCollisions(
  rawMission: MissionConfig,
  zones: ZoneNode[]
): ZoneNode[] {
  const mission = sanitizeMissionConfig(rawMission);
  const { hull } = mission;
  const { width, depth, wall } = getHullBounds(hull);
  const placed: ZoneNode[] = [];

  // Lock-first pass: locked rooms keep their exact geometry and coordinates unless impossible
  const ordered = [
    ...zones.filter((z) => z.locked),
    ...zones.filter((z) => !z.locked),
  ];
  const resolvedMap = new Map<string, ZoneNode>();

  for (const raw of ordered) {
    if (raw.locked) {
      resolvedMap.set(raw.id, { ...raw });
      placed.push(raw);
      continue;
    }

    const z = clampZoneToHull(raw, hull, { allowShrink: false, respectLocked: true });
    const fitsCurrent =
      z.deck >= 0 &&
      z.deck < hull.decks &&
      isRectInsideHull(z.x, z.y, z.width, z.height, hull) &&
      placed.every((p) => getRectOverlapArea(z, p) <= 0.02);

    if (fitsCurrent) {
      resolvedMap.set(z.id, z);
      placed.push(z);
      continue;
    }

    const safeStartDeck = Math.max(0, Math.min(hull.decks - 1, z.deck));
    const deckOrder = [safeStartDeck];
    for (let d = 0; d < hull.decks; d++) {
      if (d !== safeStartDeck) deckOrder.push(d);
    }

    let best: ZoneNode | null = null;
    let bestDist = Infinity;

    for (const d of deckOrder) {
      for (let py = snapToGrid(wall); py <= depth - wall - z.height + 0.01; py += 0.25) {
        for (let px = snapToGrid(wall); px <= width - wall - z.width + 0.01; px += 0.25) {
          const sx = snapToGrid(px);
          const sy = snapToGrid(py);
          if (!isRectInsideHull(sx, sy, z.width, z.height, hull)) continue;
          const probe: ZoneNode = { ...z, deck: d, x: sx, y: sy };
          if (placed.some((p) => getRectOverlapArea(probe, p) > 0.02)) continue;
          const dist = Math.hypot(sx - raw.x, sy - raw.y) + (d === safeStartDeck ? 0 : 12);
          if (dist < bestDist) {
            bestDist = dist;
            best = probe;
          }
        }
      }
      if (best) break;
    }

    const finalZ = best ?? { ...raw, deck: safeStartDeck };
    resolvedMap.set(raw.id, finalZ);
    placed.push(finalZ);
  }

  return zones.map((z) => resolvedMap.get(z.id) ?? z);
}

/**
 * Evaluates a proposed outer hull boundary change without modifying existing zones.
 * Explicitly identifies invalid or removed-deck modules and checks whether unlocked rooms can relocate.
 */
export function previewHullChange(
  mission: MissionConfig,
  zones: ZoneNode[],
  proposedRawHull: HullGeometry
): HullChangePreview {
  const check = validateHullEditInput(proposedRawHull);
  const currentBounds = getHullBounds(mission.hull);
  const currentResolved = getResolvedFootprint(mission.hull);
  const beforeAreaM2 = Number(currentResolved.usableFootprintAreaM2.toFixed(2));
  const beforeVolumeM3 = computeHullMetrics(mission, zones).grossVolumeM3;

  if (!check.valid) {
    return {
      proposedHull: check.hull,
      valid: false,
      errors: check.errors,
      invalidZoneIds: [],
      lockedInvalidZoneIds: [],
      removedDeckZoneIds: [],
      relocatableZoneIds: [],
      unrelocatableZoneIds: [],
      beforeAreaM2,
      afterAreaM2: Number(check.resolved.usableFootprintAreaM2.toFixed(2)),
      beforeVolumeM3,
      afterVolumeM3: 0,
    };
  }

  const nextHull = check.hull;
  const invalidZoneIds: string[] = [];
  const lockedInvalidZoneIds: string[] = [];
  const removedDeckZoneIds: string[] = [];

  for (const z of zones) {
    const badDeck = z.deck < 0 || z.deck >= nextHull.decks;
    const outsideHull = !isRectInsideHull(z.x, z.y, z.width, z.height, nextHull);
    if (badDeck) removedDeckZoneIds.push(z.id);
    if (badDeck || outsideHull) {
      invalidZoneIds.push(z.id);
      if (z.locked) lockedInvalidZoneIds.push(z.id);
    }
  }

  const nextMission: MissionConfig = { ...mission, hull: nextHull };
  const testRelocated = resolveDeckAndHullCollisions(nextMission, zones);
  const relocatableZoneIds: string[] = [];
  const unrelocatableZoneIds: string[] = [];

  for (const zid of invalidZoneIds) {
    const moved = testRelocated.find((z) => z.id === zid);
    const orig = zones.find((z) => z.id === zid);
    if (!moved || !orig) continue;
    if (orig.locked) {
      unrelocatableZoneIds.push(zid);
    } else if (
      moved.deck >= 0 &&
      moved.deck < nextHull.decks &&
      isRectInsideHull(moved.x, moved.y, moved.width, moved.height, nextHull)
    ) {
      relocatableZoneIds.push(zid);
    } else {
      unrelocatableZoneIds.push(zid);
    }
  }

  const afterMetrics = computeHullMetrics(nextMission, zones);
  void currentBounds;

  return {
    proposedHull: nextHull,
    valid: true,
    errors: [],
    invalidZoneIds,
    lockedInvalidZoneIds,
    removedDeckZoneIds,
    relocatableZoneIds,
    unrelocatableZoneIds,
    beforeAreaM2,
    afterAreaM2: Number(check.resolved.usableFootprintAreaM2.toFixed(2)),
    beforeVolumeM3,
    afterVolumeM3: afterMetrics.grossVolumeM3,
  };
}

export function applyHullResolution(
  mission: MissionConfig,
  zones: ZoneNode[],
  proposedHull: HullGeometry,
  strategy: 'relocate_unlocked' | 'keep_flagged'
): { mission: MissionConfig; zones: ZoneNode[] } {
  const nextMission = sanitizeMissionConfig({ ...mission, hull: proposedHull });
  if (strategy === 'keep_flagged') {
    return {
      mission: nextMission,
      zones: structuredClone(zones),
    };
  }
  return {
    mission: nextMission,
    zones: resolveDeckAndHullCollisions(nextMission, zones),
  };
}

export function getRectOverlapArea(a: ZoneNode, b: ZoneNode): number {
  if (a.deck !== b.deck) return 0;
  const ox = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const oy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return ox * oy;
}

export function getHorizontalFootprintOverlapArea(a: ZoneNode, b: ZoneNode): number {
  const ox = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const oy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return ox * oy;
}

export function getEdgeDistance2D(a: ZoneNode, b: ZoneNode): number {
  const dx = Math.max(0, Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width)));
  const dy = Math.max(0, Math.max(a.y - (b.y + b.height), b.y - (a.y + a.height)));
  return Math.hypot(dx, dy);
}

export function getDistance3D(a: ZoneNode, b: ZoneNode, deckHeight = 2.4): number {
  const d2d = getEdgeDistance2D(a, b);
  const dz = Math.abs(a.deck - b.deck) * deckHeight;
  return Math.hypot(d2d, dz);
}

export function getCenterDistance3D(a: ZoneNode, b: ZoneNode, deckHeight = 2.4): number {
  const ax = a.x + a.width / 2;
  const ay = a.y + a.height / 2;
  const bx = b.x + b.width / 2;
  const by = b.y + b.height / 2;
  const dz = Math.abs(a.deck - b.deck) * deckHeight;
  return Math.hypot(ax - bx, ay - by, dz);
}

/**
 * Computes Footprint Area, Gross Pressurized Volume, Structural Wall Volume,
 * Estimated Dry + Consumables Mass (avoiding double-counting when resource accounting is active),
 * and Launch Cost.
 */
export function computeHullMetrics(rawMission: MissionConfig, zones: ZoneNode[]) {
  const mission = sanitizeMissionConfig(rawMission);
  const { hull } = mission;
  const resolved = getResolvedFootprint(hull);
  const bounds = getHullBounds(hull);
  const preset = hull.footprintPreset ?? 'legacy_hull';
  const hasExplicitDeckHeight = typeof hull.deckHeight === 'number' && Number.isFinite(hull.deckHeight);

  let grossVolumeM3 = 0;
  let innerVolumeM3 = 0;
  let grossFootprintAreaM2 = resolved.grossFootprintAreaM2;
  let usableFootprintAreaM2 = resolved.usableFootprintAreaM2;
  let conceptualLayoutNotice: string | undefined;

  if (preset === 'legacy_hull' && !hasExplicitDeckHeight && (!hull.holes || hull.holes.length === 0)) {
    const rOuter = hull.diameter / 2;
    const rInner = Math.max(0.5, rOuter - hull.wallThickness);

    if (hull.type === 'surface_dome') {
      grossFootprintAreaM2 = Number((Math.PI * rOuter * rOuter).toFixed(2));
      usableFootprintAreaM2 = Number((Math.PI * rInner * rInner).toFixed(2));
      grossVolumeM3 = (2 / 3) * Math.PI * Math.pow(rOuter, 3) + Math.PI * rOuter * rOuter * 0.6;
      innerVolumeM3 = (2 / 3) * Math.PI * Math.pow(rInner, 3) + Math.PI * rInner * rInner * 0.5;
    } else {
      const cylLen = Math.max(1, hull.length - hull.diameter * 0.35);
      grossVolumeM3 =
        Math.PI * rOuter * rOuter * cylLen +
        (4 / 3) * Math.PI * rOuter * rOuter * (hull.diameter * 0.175);
      innerVolumeM3 =
        Math.PI * rInner * rInner * Math.max(0.5, cylLen - hull.wallThickness) +
        (4 / 3) *
          Math.PI *
          rInner *
          rInner *
          Math.max(0.2, hull.diameter * 0.175 - hull.wallThickness);
    }
  } else {
    // Extruded planar footprint volume model using exact outer & wall-offset polygon areas
    const totalH = bounds.deckHeight * hull.decks;
    const slabThickness = hull.decks > 1 ? (hull.decks - 1) * 0.18 : 0;
    const netClearHeight = Math.max(1.5, totalH - slabThickness);
    grossVolumeM3 = grossFootprintAreaM2 * totalH;
    innerVolumeM3 = usableFootprintAreaM2 * netClearHeight;
    conceptualLayoutNotice =
      'Conceptual extruded planar footprint — custom geometry and dimensions do not imply pressure-vessel or structural spaceflight certification.';
  }

  const deckSlabVolume =
    preset === 'legacy_hull' && !hasExplicitDeckHeight
      ? hull.decks > 1
        ? (hull.decks - 1) *
          (hull.type === 'surface_dome'
            ? Math.PI * Math.pow(Math.max(0.5, hull.diameter / 2 - hull.wallThickness), 2) * 0.8
            : hull.length * hull.diameter * 0.72) *
          0.18
        : 0
      : hull.decks > 1
        ? (hull.decks - 1) * usableFootprintAreaM2 * 0.18
        : 0;

  const structureVolumeM3 = Math.max(0, grossVolumeM3 - innerVolumeM3 + deckSlabVolume);

  const mats = mission.materials;
  const resourceSummary = evaluateMissionResources(mission, zones);
  const consumablesMassKg =
    resourceSummary.consumablesMassBasis === 'explicit_resource_model'
      ? resourceSummary.carriedConsumablesMassKg
      : mission.crewSize * mission.durationDays * 4.2;

  let baseOutfittingMassKg = 0;
  let equipmentVolumeM3 = 0;
  for (const z of zones) {
    const cat = getZoneEffectiveCatalog(z);
    const zVol = Math.max(0, z.width * z.height * z.zHeight);
    equipmentVolumeM3 += zVol * cat.equipmentFraction;
    baseOutfittingMassKg += zVol * cat.massDensityKgPerM3 * 0.38;
  }

  let structuralMassKg = 0;
  let launchedStructuralKg = 0;
  let interiorMassKg = baseOutfittingMassKg;
  let shieldingMassKg = 0;
  let launchedShieldingKg = 0;
  let estimatedMassKg = 0;
  let estimatedLaunchCostM = 0;
  let costBreakdown: HabitatCostBreakdown;

  if (!mats) {
    const shellDensity =
      hull.type === 'inflatable' ? 210 : hull.type === 'surface_dome' ? 320 : 390;
    structuralMassKg = structureVolumeM3 * shellDensity;
    launchedStructuralKg = structuralMassKg;
    estimatedMassKg = Math.round(structuralMassKg + interiorMassKg + consumablesMassKg);
    const costPerKgUsd =
      mission.gravity === '0g' ? 12500 : mission.gravity === '1/6g' ? 16000 : 21000;
    estimatedLaunchCostM = Number(((estimatedMassKg * costPerKgUsd) / 1_000_000).toFixed(1));
    const totalM = estimatedLaunchCostM;

    const rawItems: Omit<BomLineItem, 'sharePct'>[] = [
      {
        id: 'bom-structure',
        category: 'structure',
        label: 'Primary Pressure Structure (Baseline)',
        materialOrSystem: hull.type,
        massKg: Math.round(structuralMassKg),
        launchedMassKg: Math.round(structuralMassKg),
        costM: 0,
        notes: 'Configured materials unset; parametric fabrication not itemized.',
      },
      {
        id: 'bom-interior',
        category: 'interior',
        label: 'Interior Racks & Partitions',
        materialOrSystem: `${zones.length} modules`,
        massKg: Math.round(interiorMassKg),
        launchedMassKg: Math.round(interiorMassKg),
        costM: 0,
        notes: 'Zone equipment mass density baseline.',
      },
      {
        id: 'bom-eclss',
        category: 'eclss_resources',
        label: 'Life-Support & Consumables',
        materialOrSystem:
          resourceSummary.consumablesMassBasis === 'explicit_resource_model'
            ? 'Explicit Resource Model'
            : 'Legacy Lumped (4.2 kg/CM-d)',
        massKg: Math.round(consumablesMassKg),
        launchedMassKg: Math.round(consumablesMassKg),
        costM: 0,
        notes: 'Mass carried for mission endurance.',
      },
      {
        id: 'bom-launch',
        category: 'launch',
        label: 'Launch Delivery Estimate',
        materialOrSystem: 'Heritage Expendable Baseline',
        massKg: estimatedMassKg,
        launchedMassKg: estimatedMassKg,
        costM: estimatedLaunchCostM,
        notes: `$${costPerKgUsd.toLocaleString()}/kg × ${estimatedMassKg.toLocaleString()} kg`,
      },
    ];
    costBreakdown = {
      configured: false,
      targetBudgetM: null,
      totalProgramCostM: totalM,
      fabricationAndHardwareCostM: 0,
      launchCostM: estimatedLaunchCostM,
      integrationContingencyM: 0,
      totalDryAndWetMassKg: estimatedMassKg,
      totalLaunchedMassKg: estimatedMassKg,
      launchCostPerKgUsd: costPerKgUsd,
      withinBudget: null,
      budgetDeltaM: null,
      items: rawItems.map((it) => ({
        ...it,
        sharePct: totalM > 0 ? Number(((it.costM / totalM) * 100).toFixed(1)) : 0,
      })),
      basisNotice: COST_BASIS_DISCLAIMER,
    };
  } else {
    const hullMat = HULL_MATERIALS[mats.hullMaterial] ?? HULL_MATERIALS.al_li_2195;
    const intMat = INTERIOR_MATERIALS[mats.interiorMaterial] ?? INTERIOR_MATERIALS.al_isogrid;
    const shieldMat =
      SHIELDING_MATERIALS[mats.shieldingMaterial] ?? SHIELDING_MATERIALS.hdpe_polyethylene;
    const launchPerKg = getLaunchCostPerKg(mission.gravity, mats);

    structuralMassKg = structureVolumeM3 * hullMat.effectiveShellDensityKgPerM3;
    launchedStructuralKg = structuralMassKg * hullMat.launchMassFraction;
    const structFabM = (structuralMassKg * hullMat.fabCostUsdPerKg) / 1_000_000;

    interiorMassKg = baseOutfittingMassKg * intMat.massFactor;
    const intFabM = (interiorMassKg * intMat.fabCostUsdPerKg) / 1_000_000;

    shieldingMassKg = usableFootprintAreaM2 * hull.decks * shieldMat.massPerM2FloorKg;
    launchedShieldingKg = shieldingMassKg * shieldMat.launchMassFraction;
    const shieldFabM = (shieldingMassKg * shieldMat.fabCostUsdPerKg) / 1_000_000;

    const resCfg = mission.resources;
    const eclssHardwareFactorKg = resCfg?.configured
      ? resCfg.co2RemovalCapacityKgPerDay * 32 +
        resCfg.o2GenerationCapacityKgPerDay * 45 +
        resCfg.waterProcessingCapacityKgPerDay * 18 +
        resCfg.availableEclssPowerKw * 48
      : mission.crewSize * 95;
    const eclssCostM = (eclssHardwareFactorKg * 6800 + consumablesMassKg * 420) / 1_000_000;

    estimatedMassKg = Math.round(
      structuralMassKg + interiorMassKg + shieldingMassKg + consumablesMassKg
    );
    const launchedMassKg = launchedStructuralKg + interiorMassKg + launchedShieldingKg + consumablesMassKg;
    const totalLaunchedMassKg = Math.round(launchedMassKg);
    const launchCostM = (launchedMassKg * launchPerKg) / 1_000_000;
    estimatedLaunchCostM = Number(launchCostM.toFixed(1));

    const fabricationAndHardwareCostM = structFabM + intFabM + shieldFabM + eclssCostM;
    const subtotalM = fabricationAndHardwareCostM + launchCostM;
    const integrationContingencyM = subtotalM * 0.15;
    // Round the final estimate upward to the dollar before applying a budget cap.
    const totalProgramCostM = Math.ceil(subtotalM * 1.15 * 1_000_000) / 1_000_000;

    const targetBudgetM =
      typeof mats.targetBudgetM === 'number' &&
      Number.isFinite(mats.targetBudgetM) &&
      mats.targetBudgetM >= 0
        ? mats.targetBudgetM
        : null;
    const withinBudget = targetBudgetM !== null ? totalProgramCostM <= targetBudgetM : null;
    const budgetDeltaM =
      targetBudgetM !== null ? Number((targetBudgetM - totalProgramCostM).toFixed(1)) : null;

    const launchProviderName =
      mats.launchProvider === 'custom'
        ? `Custom ($${launchPerKg.toLocaleString()}/kg)`
        : LAUNCH_PROVIDERS[mats.launchProvider]?.name ?? mats.launchProvider;

    const rawItems: Omit<BomLineItem, 'sharePct'>[] = [
      {
        id: 'bom-structure',
        category: 'structure',
        label: 'Primary Pressure Shell',
        materialOrSystem: hullMat.name,
        massKg: Math.round(structuralMassKg),
        launchedMassKg: Math.round(launchedStructuralKg),
        costM: structFabM,
        notes: `${structureVolumeM3.toFixed(1)} m³ shell • ${hullMat.radiationBaseGcm2} g/cm² base${hullMat.surfaceOnly ? ' (ISRU launch mass 28%)' : ''}`,
      },
      {
        id: 'bom-interior',
        category: 'interior',
        label: 'Bulkheads, Racks & Interior',
        materialOrSystem: intMat.name,
        massKg: Math.round(interiorMassKg),
        launchedMassKg: Math.round(interiorMassKg),
        costM: intFabM,
        notes: `${zones.length} functional zones • ${intMat.acousticBonusDb >= 0 ? `+${intMat.acousticBonusDb} dB` : ''} acoustics`,
      },
      {
        id: 'bom-shielding',
        category: 'shielding',
        label: 'Radiation & MMOD Shielding',
        materialOrSystem: shieldMat.name,
        massKg: Math.round(shieldingMassKg),
        launchedMassKg: Math.round(launchedShieldingKg),
        costM: shieldFabM,
        notes: `+${shieldMat.extraGcm2} g/cm² SPE shield across ${usableFootprintAreaM2.toFixed(1)}×${hull.decks} m²`,
      },
      {
        id: 'bom-eclss',
        category: 'eclss_resources',
        label: 'Life-Support & Consumables',
        materialOrSystem:
          resourceSummary.consumablesMassBasis === 'explicit_resource_model'
            ? `Explicit Model (${resourceSummary.modeledSupportedDays}d)`
            : 'Legacy Estimate',
        massKg: Math.round(consumablesMassKg),
        launchedMassKg: Math.round(consumablesMassKg),
        costM: eclssCostM,
        notes: 'Includes O₂/CO₂/H₂O hardware sizing + consumables',
      },
      {
        id: 'bom-launch',
        category: 'launch',
        label: 'Launch Vehicle Delivery',
        materialOrSystem: launchProviderName,
        massKg: estimatedMassKg,
        launchedMassKg: totalLaunchedMassKg,
        costM: Number(launchCostM.toFixed(2)),
        notes: `$${launchPerKg.toLocaleString()}/kg × ${launchedMassKg.toLocaleString(undefined, { maximumFractionDigits: 2 })} kg launched`,
      },
      {
        id: 'bom-integration',
        category: 'integration',
        label: 'AI&T + 15% Program Contingency',
        materialOrSystem: 'Systems Engineering & Assembly',
        massKg: 0,
        launchedMassKg: 0,
        costM: integrationContingencyM,
        notes: '15% parametric reserve on fab + launch',
      },
    ];

    costBreakdown = {
      configured: true,
      targetBudgetM,
      totalProgramCostM,
      fabricationAndHardwareCostM,
      launchCostM: Number(launchCostM.toFixed(1)),
      integrationContingencyM: Number(integrationContingencyM.toFixed(1)),
      totalDryAndWetMassKg: estimatedMassKg,
      totalLaunchedMassKg,
      launchCostPerKgUsd: launchPerKg,
      withinBudget,
      budgetDeltaM,
      items: rawItems.map((it) => ({
        ...it,
        sharePct:
          totalProgramCostM > 0
            ? Number(((it.costM / totalProgramCostM) * 100).toFixed(1))
            : 0,
      })),
      basisNotice: COST_BASIS_DISCLAIMER,
    };
  }

  return {
    grossFootprintAreaM2: Number(grossFootprintAreaM2.toFixed(2)),
    usableFootprintAreaM2: Number(usableFootprintAreaM2.toFixed(2)),
    totalFloorAreaM2: Number((usableFootprintAreaM2 * hull.decks).toFixed(2)),
    grossVolumeM3: Number(grossVolumeM3.toFixed(1)),
    structureVolumeM3: Number(structureVolumeM3.toFixed(1)),
    equipmentVolumeM3: Number(equipmentVolumeM3.toFixed(1)),
    consumablesMassKg: Number(consumablesMassKg.toFixed(1)),
    consumablesMassBasis: resourceSummary.consumablesMassBasis,
    conceptualLayoutNotice,
    estimatedMassKg,
    estimatedLaunchCostM,
    costBreakdown,
  };
}
