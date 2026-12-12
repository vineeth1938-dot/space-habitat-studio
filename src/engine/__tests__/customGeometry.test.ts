import { describe, expect, it, beforeEach } from 'vitest';
import { HABITAT_PRESETS } from '../../data/presets';
import {
  computeHullMetrics,
  getHullBounds,
  getResolvedFootprint,
  isRectInsideHull,
  previewHullChange,
} from '../hullMath';
import { computePointToPointAStar, evaluateEgressAStar } from '../egressAStar';
import { evaluateHabitat } from '../ruleEngine';
import { ringArea, validateAndOffsetFootprint } from '../polygonGeometry';
import { useHabitatStore } from '../../store/habitatStore';
import { HullGeometry, MissionConfig } from '../../types/habitat';

function makeRectHull(width: number, height: number, wall = 0.2, decks = 1, deckHeight?: number): HullGeometry {
  return {
    type: 'rigid_cylinder',
    length: width,
    diameter: height,
    decks,
    wallThickness: wall,
    deckHeight,
    footprintPreset: 'rectangle',
  };
}

function makeMission(hull: HullGeometry, crewSize = 4, durationDays = 60): MissionConfig {
  return {
    name: 'Test Habitat',
    crewSize,
    durationDays,
    gravity: '3/8g',
    hull,
  };
}

describe('Feature 1 Acceptance — Editable Measurements, Custom Shapes & Geometry Integrity', () => {
  beforeEach(() => {
    useHabitatStore.getState().loadPreset('iss-destiny-node');
  });

  it('keeps all existing presets compatible with valid geometry and finite metrics', () => {
    expect(HABITAT_PRESETS.length).toBeGreaterThanOrEqual(4);
    for (const preset of HABITAT_PRESETS) {
      const report = evaluateHabitat(preset.mission, preset.zones);
      expect(report.geometryValid).toBe(true);
      expect(report.grossFootprintAreaM2).toBeGreaterThan(0);
      expect(report.usableFootprintAreaM2).toBeGreaterThan(0);
      expect(report.grossVolumeM3).toBeGreaterThan(0);
    }
  });

  it('computes exact footprint area for 10x6 rect (60 m²), 6x4 minus 2x2 corner (20 m²), and 60 m² minus 4 m² hole (56 m²)', () => {
    const rect10x6 = getResolvedFootprint(makeRectHull(10, 6, 0.25));
    expect(rect10x6.valid).toBe(true);
    expect(rect10x6.grossFootprintAreaM2).toBeCloseTo(60, 2);

    // 6m x 4m rectangle with 2m x 2m top-right corner removed -> 24 - 4 = 20 m²
    const lOutline = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 2 },
      { x: 6, y: 2 },
      { x: 6, y: 4 },
      { x: 0, y: 4 },
    ];
    const lFootprint = getResolvedFootprint({
      type: 'rigid_cylinder',
      length: 6,
      diameter: 4,
      decks: 1,
      wallThickness: 0.15,
      footprintPreset: 'custom_polygon',
      customOutline: lOutline,
    });
    expect(lFootprint.valid).toBe(true);
    expect(ringArea(lFootprint.outer)).toBeCloseTo(20, 2);
    expect(lFootprint.grossFootprintAreaM2).toBeCloseTo(20, 2);

    // 10m x 6m (60 m²) footprint with internal 2m x 2m (4 m²) exclusion hole -> 56 m²
    const ringWithHole = getResolvedFootprint({
      type: 'rigid_cylinder',
      length: 10,
      diameter: 6,
      decks: 1,
      wallThickness: 0.2,
      footprintPreset: 'rectangle',
      holes: [
        [
          { x: 4, y: 2 },
          { x: 6, y: 2 },
          { x: 6, y: 4 },
          { x: 4, y: 4 },
        ],
      ],
    });
    expect(ringWithHole.valid).toBe(true);
    expect(ringWithHole.grossFootprintAreaM2).toBeCloseTo(56, 2);
    expect(ringWithHole.holes.length).toBe(1);
  });

  it('rejects rooms crossing concave notch or internal hole even when all 4 corners lie inside', () => {
    // U-shape / deep notch: 10m x 6m with a notch from x=[3..7], y=[0..3.5]
    const notchedHull: HullGeometry = {
      type: 'rigid_cylinder',
      length: 10,
      diameter: 6,
      decks: 1,
      wallThickness: 0.2,
      footprintPreset: 'custom_polygon',
      customOutline: [
        { x: 0, y: 0 },
        { x: 3, y: 0 },
        { x: 3, y: 3.5 },
        { x: 7, y: 3.5 },
        { x: 7, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 6 },
        { x: 0, y: 6 },
      ],
    };
    // Horizontal bar spanning x=0.5..9.5, y=0.5..2.0 has ALL 4 corners inside left/right piers,
    // yet bridges straight across the concave notch x=[3..7]!
    expect(isRectInsideHull(0.5, 0.5, 9.0, 1.5, notchedHull)).toBe(false);
    // Room strictly in lower solid bar (y=4.0..5.5) IS completely inside:
    expect(isRectInsideHull(1.0, 4.0, 8.0, 1.5, notchedHull)).toBe(true);

    // Ring habitat with central 2x2 courtyard hole at x=[4..6], y=[2..4]
    const holedHull: HullGeometry = {
      type: 'rigid_cylinder',
      length: 10,
      diameter: 6,
      decks: 1,
      wallThickness: 0.2,
      footprintPreset: 'rectangle',
      holes: [
        [
          { x: 4, y: 2 },
          { x: 6, y: 2 },
          { x: 6, y: 4 },
          { x: 4, y: 4 },
        ],
      ],
    };
    // Room spanning x=2..8, y=2.2..3.8 has all 4 corners inside ring flanks, yet swallows hole!
    expect(isRectInsideHull(2, 2.2, 6, 1.6, holedHull)).toBe(false);
    // Room completely inside left wing (x=0.5..3.5, y=0.5..5.5) IS valid:
    expect(isRectInsideHull(0.5, 0.5, 3.0, 5.0, holedHull)).toBe(true);
  });

  it('rejects self-intersections, zero-area polygons, invalid holes, and collapsed wall thickness without bounding-rect fallback', () => {
    // Bowtie self-intersection
    const bowtie = validateAndOffsetFootprint(
      [
        { x: 0, y: 0 },
        { x: 10, y: 6 },
        { x: 10, y: 0 },
        { x: 0, y: 6 },
      ],
      [],
      0.2,
      'custom_polygon',
      true
    );
    expect(bowtie.valid).toBe(false);
    expect(bowtie.errors.join(' ').toLowerCase()).toMatch(/self-intersect/);

    // Zero-area collinear outline
    const zeroArea = validateAndOffsetFootprint(
      [
        { x: 0, y: 0 },
        { x: 5, y: 0 },
        { x: 10, y: 0 },
      ],
      [],
      0.2,
      'custom_polygon',
      true
    );
    expect(zeroArea.valid).toBe(false);

    // Invalid hole extending outside outer perimeter
    const badHole = validateAndOffsetFootprint(
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 6 },
        { x: 0, y: 6 },
      ],
      [
        [
          { x: 8, y: 2 },
          { x: 12, y: 2 },
          { x: 12, y: 4 },
          { x: 8, y: 4 },
        ],
      ],
      0.2,
      'custom_polygon',
      true
    );
    expect(badHole.valid).toBe(false);

    // Wall thickness collapsing interior (3.2m wide hull with 1.5m walls -> 0.2m remaining)
    const collapsed = getResolvedFootprint(makeRectHull(3.2, 3.2, 1.5));
    expect(collapsed.valid).toBe(false);
    expect(collapsed.usableFootprintAreaM2).toBeLessThan(2.0);
  });

  it('routes A* paths strictly inside usable concave and holed boundaries without cutting across voids', () => {
    const holedHull: HullGeometry = {
      type: 'rigid_cylinder',
      length: 12,
      diameter: 8,
      decks: 1,
      wallThickness: 0.2,
      footprintPreset: 'rectangle',
      holes: [
        [
          { x: 4, y: 2.5 },
          { x: 8, y: 2.5 },
          { x: 8, y: 5.5 },
          { x: 4, y: 5.5 },
        ],
      ],
    };
    const path = computePointToPointAStar(
      holedHull,
      [],
      { x: 1.5, y: 4.0 },
      { x: 10.5, y: 4.0 }
    );
    expect(path.reachable).toBe(true);
    expect(path.distanceM).toBeGreaterThan(9.5); // straight line would be 9.0m; detour around hole adds distance
    for (const pt of path.points) {
      // No waypoint may cut into the central 4..8 x 2.5..5.5 courtyard hole
      const inHole = pt.x > 4.05 && pt.x < 7.95 && pt.y > 2.55 && pt.y < 5.45;
      expect(inHole).toBe(false);
    }

    const egress = evaluateEgressAStar(holedHull, [
      {
        id: 'air-holed',
        type: 'airlock',
        label: 'Airlock',
        deck: 0,
        x: 0.75,
        y: 0.75,
        width: 1.5,
        height: 1.5,
        rotation: 0,
        zHeight: 2.4,
      },
      {
        id: 'cq-holed',
        type: 'crew_quarters',
        label: 'Crew Quarters',
        deck: 0,
        x: 9.25,
        y: 4.5,
        width: 2.0,
        height: 2.0,
        rotation: 0,
        zHeight: 2.4,
      },
    ]);
    expect(egress.overallReachable).toBe(true);
    expect(egress.worstCaseDistanceM).toBeGreaterThan(6.0);
  });

  it('propagates dimension edits, wall thickness, and deckHeight consistently across bounds, area, and volume', () => {
    const h1 = makeRectHull(10, 6, 0.2, 2, 2.5);
    const m1 = computeHullMetrics(makeMission(h1), []);
    const b1 = getHullBounds(h1);
    expect(b1.totalHeight).toBeCloseTo(5.0, 2);
    expect(m1.grossFootprintAreaM2).toBeCloseTo(60, 2);
    expect(m1.grossVolumeM3).toBeCloseTo(300, 1);

    // Increase deckHeight 2.5 -> 3.0 and wall thickness 0.2 -> 0.4
    const h2 = makeRectHull(10, 6, 0.4, 2, 3.0);
    const m2 = computeHullMetrics(makeMission(h2), []);
    const b2 = getHullBounds(h2);
    expect(b2.totalHeight).toBeCloseTo(6.0, 2);
    expect(m2.grossVolumeM3).toBeCloseTo(360, 1);
    expect(m2.usableFootprintAreaM2).toBeLessThan(m1.usableFootprintAreaM2);
  });

  it('previews destructive boundary changes without altering locked rooms, supports undo/redo and workspace JSON persistence', () => {
    useHabitatStore.getState().loadPreset('iss-destiny-node');
    const firstZoneId = useHabitatStore.getState().zones[0].id;
    useHabitatStore.getState().updateZone(firstZoneId, { locked: true, x: 0.5, y: 0.5 });

    const updatedFirst = useHabitatStore.getState().zones.find((z) => z.id === firstZoneId)!;
    const origX = updatedFirst.x;
    const origY = updatedFirst.y;
    const st = useHabitatStore.getState();

    const shrinkPreview = previewHullChange(
      st.mission,
      useHabitatStore.getState().zones,
      {
        ...st.mission.hull,
        footprintPreset: 'rectangle',
        length: 5.5,
        diameter: 4.5,
      }
    );

    expect(shrinkPreview.invalidZoneIds.length).toBeGreaterThan(0);

    // Trigger non-destructive preview via store
    const req = useHabitatStore.getState().requestHullChange({
      footprintPreset: 'rectangle',
      length: 5.5,
      diameter: 4.5,
    });
    expect(req.ok).toBe(true);
    expect(useHabitatStore.getState().pendingHullPreview).not.toBeNull();
    // Zones have NOT been mutated or deleted during preview!
    expect(useHabitatStore.getState().zones.length).toBe(st.zones.length);

    // Confirm relocation of unlocked rooms -> locked room MUST stay at origX/origY
    useHabitatStore.getState().confirmHullChange('relocate_unlocked');
    const afterZones = useHabitatStore.getState().zones;
    const lockedAfter = afterZones.find((z) => z.id === firstZoneId)!;
    expect(lockedAfter.x).toBe(origX);
    expect(lockedAfter.y).toBe(origY);

    // Custom outline + hole workspace JSON round-trip & undo/redo
    useHabitatStore.getState().openOutlineEditor('edit_vertices');
    useHabitatStore.getState().setOutlineRingCoords('outer', -1, [
      { x: 0, y: 0 },
      { x: 15, y: 0 },
      { x: 15, y: 8 },
      { x: 0, y: 8 },
    ]);
    const applyRes = useHabitatStore.getState().applyOutlineEditor();
    expect(applyRes.ok).toBe(true);
    if (useHabitatStore.getState().pendingHullPreview) {
      useHabitatStore.getState().confirmHullChange('relocate_unlocked');
    }

    expect(useHabitatStore.getState().mission.hull.footprintPreset).toBe('custom_polygon');
    useHabitatStore.getState().undo();
    useHabitatStore.getState().redo();
    expect(useHabitatStore.getState().mission.hull.footprintPreset).toBe('custom_polygon');

    const exported = useHabitatStore.getState().exportWorkspaceJson();
    const parsed = JSON.parse(exported);
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.mission.hull.footprintPreset).toBe('custom_polygon');

    useHabitatStore.getState().undo();
    const imported = useHabitatStore.getState().importWorkspaceJson(exported);
    expect(imported.ok).toBe(true);
    expect(useHabitatStore.getState().mission.hull.footprintPreset).toBe('custom_polygon');
  });
});
