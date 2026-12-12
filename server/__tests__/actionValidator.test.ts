import { describe, expect, it } from 'vitest';
import { HABITAT_PRESETS } from '../../src/data/presets';
import {
  buildHabitatEngineeringContext,
  buildHabitatFromNaturalSpec,
  validateActionBatch,
  validateAndSimulateAiAction,
} from '../../src/engine/aiActionValidator';
import { isRectInsideHull, getRectOverlapArea } from '../../src/engine/hullMath';
import { evaluateHabitat } from '../../src/engine/ruleEngine';

describe('Independent AI Action Validator & Geometry Guardrails', () => {
  it('accepts valid move_zone & apply_rule_fix actions and calculates true score deltas', () => {
    const preset = HABITAT_PRESETS[0]; // Cramped Faulty Baseline
    const res = validateAndSimulateAiAction(
      preset.mission,
      preset.zones,
      {
        type: 'apply_rule_fix',
        violationId: 'acoustic-ex-1-cq-1',
        reason: 'Separate noisy Exercise bay from Crew Quarters A',
      },
      0
    );

    expect(res.valid).toBe(true);
    expect(res.afterScore).toBeGreaterThan(res.beforeScore);
    expect(res.previewZones).toBeDefined();
    expect(res.resolvedViolationCount).toBeGreaterThanOrEqual(1);
  });

  it('rejects out-of-bounds geometry, overlapping moves, locked zones, unknown IDs, and malformed payloads', () => {
    const preset = HABITAT_PRESETS[1]; // ISS Destiny
    const lockedZones = preset.zones.map((z, idx) => (idx === 0 ? { ...z, locked: true } : z));

    // 1. Out-of-bounds move outside hull perimeter
    const oob = validateAndSimulateAiAction(preset.mission, preset.zones, {
      type: 'move_zone',
      zoneId: preset.zones[1].id,
      x: 19.5,
      y: 0.25,
      reason: 'Invalid OOB placement',
    });
    expect(oob.valid).toBe(false);
    expect(oob.rejectionReason).toMatch(/outside/i);

    // 2. Overlapping move colliding directly onto zone 0
    const z0 = preset.zones[0];
    const overlap = validateAndSimulateAiAction(preset.mission, preset.zones, {
      type: 'move_zone',
      zoneId: preset.zones[1].id,
      x: z0.x,
      y: z0.y,
      reason: 'Invalid collision',
    });
    expect(overlap.valid).toBe(false);
    expect(overlap.rejectionReason).toMatch(/overlap/i);

    // 3. Locked zone protection
    const lockedAttempt = validateAndSimulateAiAction(preset.mission, lockedZones, {
      type: 'rotate_zone',
      zoneId: lockedZones[0].id,
      rotation: 90,
      reason: 'Attempt to mutate locked module',
    });
    expect(lockedAttempt.valid).toBe(false);
    expect(lockedAttempt.rejectionReason).toMatch(/locked/i);

    // 4. Unknown zoneId
    const unknownZone = validateAndSimulateAiAction(preset.mission, preset.zones, {
      type: 'resize_zone',
      zoneId: 'non-existent-id',
      width: 2.0,
      height: 2.0,
      reason: 'Hallucinated zone ID',
    });
    expect(unknownZone.valid).toBe(false);

    // 5. Malformed / NaN action
    const malformed = validateAndSimulateAiAction(preset.mission, preset.zones, {
      type: 'move_zone',
      zoneId: preset.zones[0].id,
      x: Number.NaN,
      y: 1.0,
      reason: 'NaN attack',
    });
    expect(malformed.valid).toBe(false);
    expect(malformed.rejectionReason).toMatch(/schema/i);
  });

  it('validates multi-deck zone relocation without collisions', () => {
    const starship = HABITAT_PRESETS[4]; // 3-deck preset
    const targetZone = starship.zones[0];
    const batch = validateActionBatch(
      starship.mission,
      starship.zones,
      [
        {
          type: 'move_zone_deck',
          zoneId: targetZone.id,
          targetDeck: 2,
          reason: 'Rebalance multi-deck zone distribution',
        },
        {
          type: 'move_zone_deck',
          zoneId: targetZone.id,
          targetDeck: 9, // Invalid deck index must be rejected cleanly
          reason: 'Out of range deck',
        },
      ],
      0
    );

    expect(batch.validatedActions.length).toBe(1);
    expect(batch.rejectedActions.length).toBe(1);
    const relocated = batch.finalZones.find((z) => z.id === targetZone.id)!;
    expect(relocated.deck).toBe(2);
  });

  it('builds and validates multi-deck habitats cleanly from Natural Language specs', () => {
    const built = buildHabitatFromNaturalSpec({
      name: 'Ares 3-Deck Habitat',
      crewSize: 6,
      durationDays: 180,
      gravity: '3/8g',
      hullType: 'rigid_cylinder',
      decks: 3,
      priorities: ['privacy', 'efficient storage', 'emergency accessibility'],
      extraZones: [],
    });

    expect(built.mission.crewSize).toBe(6);
    expect(built.mission.hull.decks).toBe(3);
    expect(built.report.score).toBeGreaterThanOrEqual(80);
    expect(built.report.egress.overallReachable).toBe(true);
    for (let i = 0; i < built.zones.length; i++) {
      const z = built.zones[i];
      expect(isRectInsideHull(z.x, z.y, z.width, z.height, built.mission.hull)).toBe(true);
      for (let j = i + 1; j < built.zones.length; j++) {
        expect(getRectOverlapArea(z, built.zones[j])).toBeLessThanOrEqual(0.02);
      }
    }

    const rep = evaluateHabitat(built.mission, built.zones);
    const ctx = buildHabitatEngineeringContext(built.mission, built.zones, rep, { activeDeck: 1 });
    expect((ctx.mission as any).crewSize).toBe(6);
    expect((ctx.zones as any[]).length).toBe(built.zones.length);
  });

  it('verifies 27 -> 100 acoustic fix integrity on Cramped Faulty Baseline (no deleted zones, no overlaps, no loopholes)', () => {
    const preset = HABITAT_PRESETS[0]; // Cramped Faulty Baseline (Demo)
    expect(preset.zones.length).toBe(10);

    const beforeRep = evaluateHabitat(preset.mission, preset.zones);
    expect(beforeRep.score).toBe(27);

    const res = validateAndSimulateAiAction(
      preset.mission,
      preset.zones,
      {
        type: 'apply_rule_fix',
        violationId: 'acoustic-ex-1-cq-1',
        reason: 'Separate Exercise & ARED bay from Crew Quarters A on Deck 1',
      },
      0
    );

    expect(res.valid).toBe(true);
    expect(res.beforeScore).toBe(27);
    expect(res.afterScore).toBe(100);
    expect(res.actionSummary).toContain('Repacked Deck 1');
    expect(res.previewZones).toBeDefined();

    const afterZones = res.previewZones!;
    expect(afterZones.length).toBe(preset.zones.length);

    // Every original zone ID and type is retained intact with positive bounds inside hull & zero collisions
    for (const orig of preset.zones) {
      const updated = afterZones.find((z) => z.id === orig.id);
      expect(updated, `Missing original zone ${orig.id}`).toBeDefined();
      expect(updated!.type).toBe(orig.type);
      expect(updated!.width).toBeGreaterThan(0);
      expect(updated!.height).toBeGreaterThan(0);
      expect(isRectInsideHull(updated!.x, updated!.y, updated!.width, updated!.height, preset.mission.hull)).toBe(true);
    }

    for (let i = 0; i < afterZones.length; i++) {
      for (let j = i + 1; j < afterZones.length; j++) {
        expect(getRectOverlapArea(afterZones[i], afterZones[j])).toBeLessThanOrEqual(0.02);
      }
    }

    const afterRep = evaluateHabitat(preset.mission, afterZones);
    expect(afterRep.score).toBe(100);
    expect(afterRep.criticalCount).toBe(0);
    expect(afterRep.warningCount).toBe(0);
    expect(afterRep.egress.overallReachable).toBe(true);
  });
});
