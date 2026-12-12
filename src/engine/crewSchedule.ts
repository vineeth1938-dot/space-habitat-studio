import { EgressPoint, EvaluationReport, HullGeometry, ZoneNode, ZoneType } from '../types/habitat';
import { computePointToPointAStar, SealedHazardRect } from './egressAStar';
import { getHullBounds } from './hullMath';

export interface CrewAvatarPose {
  id: string;
  callsign: string;
  role: string;
  color: string;
  deck: number;
  x: number;
  y: number;
  activity: string;
  targetZoneId: string | null;
  isSleeping: boolean;
  inTransit: boolean;
  transitTrail: EgressPoint[];
}

export interface ScheduleConflict {
  id: string;
  severity: 'CRITICAL' | 'WARNING';
  title: string;
  detail: string;
  zoneIds: string[];
}

export interface CrewScheduleFrame {
  formattedTime: string;
  phaseLabel: string;
  avatars: CrewAvatarPose[];
  conflicts: ScheduleConflict[];
}

interface PhaseAssignment {
  startHour: number;
  endHour: number;
  phaseLabel: string;
  slots: Array<{
    preferredTypes: ZoneType[];
    activity: string;
    sleeping?: boolean;
  }>;
}

export const SCHEDULE_MILESTONES = [
  { hour: 6, label: '06:00 Wake' },
  { hour: 8, label: '08:00 Galley' },
  { hour: 10, label: '10:00 Lab/ARED' },
  { hour: 13.5, label: '13:30 Mess' },
  { hour: 16, label: '16:00 EVA/ARED' },
  { hour: 21, label: '21:00 Shift Split' },
  { hour: 22.5, label: '22:30 Sleep' },
];

const PHASES: PhaseAssignment[] = [
  {
    startHour: 0,
    endHour: 5,
    phaseLabel: 'Nominal Crew Sleep Cycle',
    slots: [
      { preferredTypes: ['crew_quarters', 'storm_shelter'], activity: 'Sleeping', sleeping: true },
      { preferredTypes: ['crew_quarters', 'storm_shelter'], activity: 'Sleeping', sleeping: true },
      { preferredTypes: ['crew_quarters', 'storm_shelter'], activity: 'Sleeping', sleeping: true },
      { preferredTypes: ['crew_quarters', 'storm_shelter'], activity: 'Sleeping', sleeping: true },
    ],
  },
  {
    startHour: 5,
    endHour: 6,
    phaseLabel: 'Early-Shift ARED & Sleep Overlap',
    slots: [
      { preferredTypes: ['crew_quarters'], activity: 'Sleeping', sleeping: true },
      { preferredTypes: ['crew_quarters'], activity: 'Sleeping', sleeping: true },
      { preferredTypes: ['hygiene', 'crew_quarters'], activity: 'Morning Hygiene' },
      { preferredTypes: ['exercise', 'galley'], activity: 'Early ARED Session' },
    ],
  },
  {
    startHour: 6,
    endHour: 7.5,
    phaseLabel: '06:00 Wake & Hygiene Rotation',
    slots: [
      { preferredTypes: ['hygiene', 'crew_quarters'], activity: 'UWMS Hygiene' },
      { preferredTypes: ['galley', 'crew_quarters'], activity: 'Meal Prep' },
      { preferredTypes: ['crew_quarters', 'hygiene'], activity: 'Post-Sleep Check' },
      { preferredTypes: ['medical', 'galley'], activity: 'Morning Vitals' },
    ],
  },
  {
    startHour: 7.5,
    endHour: 9,
    phaseLabel: '08:00 Galley Breakfast & Tag-Up',
    slots: [
      { preferredTypes: ['galley', 'medical'], activity: 'Breakfast Briefing' },
      { preferredTypes: ['galley', 'medical'], activity: 'Breakfast Briefing' },
      { preferredTypes: ['galley', 'storage'], activity: 'Ration Prep' },
      { preferredTypes: ['galley', 'crew_quarters'], activity: 'DPC Tag-Up' },
    ],
  },
  {
    startHour: 9,
    endHour: 13,
    phaseLabel: '10:00 Science Lab & ARED Ops',
    slots: [
      { preferredTypes: ['medical', 'custom'], activity: 'Glovebox Payload' },
      { preferredTypes: ['exercise', 'medical'], activity: 'ARED Resistive Set' },
      { preferredTypes: ['eclss', 'storage'], activity: 'IMV Filter Check' },
      { preferredTypes: ['work', 'medical', 'custom', 'storage'], activity: 'Bio-Lab Assay' },
    ],
  },
  {
    startHour: 13,
    endHour: 14.5,
    phaseLabel: '13:00 Midday Wardroom Meal',
    slots: [
      { preferredTypes: ['galley'], activity: 'Midday Meal' },
      { preferredTypes: ['galley'], activity: 'Midday Meal' },
      { preferredTypes: ['galley', 'storage'], activity: 'Pantry Inventory' },
      { preferredTypes: ['hygiene', 'galley'], activity: 'Hygiene Break' },
    ],
  },
  {
    startHour: 14.5,
    endHour: 18.5,
    phaseLabel: '15:00 EVA Prep & ARED Block 2',
    slots: [
      { preferredTypes: ['airlock', 'storage'], activity: 'Suitport Checkout' },
      { preferredTypes: ['medical', 'custom'], activity: 'Telemetry Ops' },
      { preferredTypes: ['exercise'], activity: 'T2 Treadmill Run' },
      { preferredTypes: ['storage', 'storm_shelter'], activity: 'CTB Water Transfer' },
    ],
  },
  {
    startHour: 18.5,
    endHour: 20.5,
    phaseLabel: '19:00 Evening Mess & Crew Comm',
    slots: [
      { preferredTypes: ['galley'], activity: 'Evening Wardroom' },
      { preferredTypes: ['galley'], activity: 'Evening Wardroom' },
      { preferredTypes: ['galley'], activity: 'Family Comm' },
      { preferredTypes: ['hygiene', 'crew_quarters'], activity: 'Evening Hygiene' },
    ],
  },
  {
    startHour: 20.5,
    endHour: 22,
    phaseLabel: '21:00 Staggered Sleep & Late ARED',
    slots: [
      { preferredTypes: ['crew_quarters'], activity: 'Early Sleep Shift', sleeping: true },
      { preferredTypes: ['crew_quarters'], activity: 'Early Sleep Shift', sleeping: true },
      { preferredTypes: ['hygiene', 'galley'], activity: 'Pre-Sleep Hygiene' },
      { preferredTypes: ['exercise', 'galley'], activity: 'Late ARED Cooldown' },
    ],
  },
  {
    startHour: 22,
    endHour: 24,
    phaseLabel: '22:00 Crew Sleep Cycle',
    slots: [
      { preferredTypes: ['crew_quarters', 'storm_shelter'], activity: 'Sleeping', sleeping: true },
      { preferredTypes: ['crew_quarters', 'storm_shelter'], activity: 'Sleeping', sleeping: true },
      { preferredTypes: ['crew_quarters', 'storm_shelter'], activity: 'Sleeping', sleeping: true },
      { preferredTypes: ['crew_quarters', 'storm_shelter'], activity: 'Sleeping', sleeping: true },
    ],
  },
];

const CREW_ROSTER = [
  { id: 'c1', callsign: 'C1', role: 'Commander', color: '#0284C7' },
  { id: 'c2', callsign: 'C2', role: 'Flight Eng', color: '#7C3AED' },
  { id: 'c3', callsign: 'C3', role: 'Payload Spec', color: '#059669' },
  { id: 'c4', callsign: 'C4', role: 'Flight Surg', color: '#D97706' },
];

function formatHour(hourFloat: number): string {
  const clamped = ((hourFloat % 24) + 24) % 24;
  const h = Math.floor(clamped);
  const m = Math.floor((clamped - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function pickZoneForCrew(
  zones: ZoneNode[],
  preferredTypes: ZoneType[],
  crewIdx: number,
  activeDeck: number
): ZoneNode | null {
  if (zones.length === 0) return null;
  for (const t of preferredTypes) {
    const matches = zones.filter((z) => z.type === t);
    if (matches.length > 0) {
      const sameDeck = matches.filter((z) => z.deck === activeDeck);
      const pool = sameDeck.length > 0 ? sameDeck : matches;
      return pool[crewIdx % pool.length];
    }
  }
  const deckPool = zones.filter((z) => z.deck === activeDeck);
  const fallbackPool = deckPool.length > 0 ? deckPool : zones;
  return fallbackPool[crewIdx % fallbackPool.length];
}

function pointAlongPolyline(points: EgressPoint[], progress01: number): EgressPoint {
  if (points.length === 0) return { x: 2, y: 2 };
  if (points.length === 1 || progress01 <= 0) return points[0];
  if (progress01 >= 1) return points[points.length - 1];

  const segLens: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    segLens.push(d);
    total += d;
  }
  if (total < 0.001) return points[points.length - 1];

  const targetDist = progress01 * total;
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    if (acc + segLens[i] >= targetDist) {
      const localT = segLens[i] > 0 ? (targetDist - acc) / segLens[i] : 0;
      return {
        x: Number((points[i].x + (points[i + 1].x - points[i].x) * localT).toFixed(2)),
        y: Number((points[i].y + (points[i + 1].y - points[i].y) * localT).toFixed(2)),
      };
    }
    acc += segLens[i];
  }
  return points[points.length - 1];
}

export function evaluateCrewScheduleAtHour(
  hull: HullGeometry,
  zones: ZoneNode[],
  report: EvaluationReport,
  hourFloat: number,
  activeDeck: number,
  sealedRects: SealedHazardRect[] = []
): CrewScheduleFrame {
  const normHour = ((hourFloat % 24) + 24) % 24;
  const phaseIdx = Math.max(
    0,
    PHASES.findIndex((p) => normHour >= p.startHour && normHour < p.endHour)
  );
  const curPhase = PHASES[phaseIdx] ?? PHASES[0];
  const prevPhase = PHASES[(phaseIdx - 1 + PHASES.length) % PHASES.length];

  const phaseElapsedHours = normHour - curPhase.startHour;
  // Smooth 24-minute transit window at start of each schedule block
  const transitWindowHours = Math.min(0.42, (curPhase.endHour - curPhase.startHour) * 0.45);
  const transitT =
    transitWindowHours > 0 ? Math.min(1, Math.max(0, phaseElapsedHours / transitWindowHours)) : 1;

  const { width, depth, wall } = getHullBounds(hull);
  const deckZones = zones.filter((z) => z.deck === activeDeck);
  const deckHazards = sealedRects.filter((h) => h.deck === activeDeck);

  const avatars: CrewAvatarPose[] = CREW_ROSTER.map((member, idx) => {
    const slot = curPhase.slots[idx] ?? curPhase.slots[0];
    const prevSlot = prevPhase.slots[idx] ?? prevPhase.slots[0];

    const curZone = pickZoneForCrew(zones, slot.preferredTypes, idx, activeDeck);
    const prevZone = pickZoneForCrew(zones, prevSlot.preferredTypes, idx, activeDeck);

    const offsetAngle = (idx / CREW_ROSTER.length) * Math.PI * 2;
    const offsetR = 0.28;

    if (!curZone) {
      return {
        id: member.id,
        callsign: member.callsign,
        role: member.role,
        color: member.color,
        deck: activeDeck,
        x: Number((wall + 1.4 + idx * 0.8).toFixed(2)),
        y: Number((depth / 2).toFixed(2)),
        activity: slot.activity,
        targetZoneId: null,
        isSleeping: Boolean(slot.sleeping),
        inTransit: false,
        transitTrail: [],
      };
    }

    const destPt: EgressPoint = {
      x: Number(
        Math.min(
          width - wall - 0.3,
          Math.max(wall + 0.3, curZone.x + curZone.width / 2 + Math.cos(offsetAngle) * offsetR)
        ).toFixed(2)
      ),
      y: Number(
        Math.min(
          depth - wall - 0.3,
          Math.max(wall + 0.3, curZone.y + curZone.height / 2 + Math.sin(offsetAngle) * offsetR)
        ).toFixed(2)
      ),
    };

    if (prevZone && prevZone.id !== curZone.id && curZone.deck === activeDeck && transitT < 1) {
      const startPt: EgressPoint = {
        x: Number((prevZone.x + prevZone.width / 2).toFixed(2)),
        y: Number((prevZone.y + prevZone.height / 2).toFixed(2)),
      };
      const route = computePointToPointAStar(hull, deckZones, startPt, destPt, deckHazards);
      const trail = route.points.length >= 2 ? [startPt, ...route.points, destPt] : [startPt, destPt];
      const pos = pointAlongPolyline(trail, transitT);
      return {
        id: member.id,
        callsign: member.callsign,
        role: member.role,
        color: member.color,
        deck: curZone.deck,
        x: pos.x,
        y: pos.y,
        activity: `→ ${curZone.label}`,
        targetZoneId: curZone.id,
        isSleeping: Boolean(slot.sleeping),
        inTransit: true,
        transitTrail: trail,
      };
    }

    return {
      id: member.id,
      callsign: member.callsign,
      role: member.role,
      color: member.color,
      deck: curZone.deck,
      x: destPt.x,
      y: destPt.y,
      activity: slot.activity,
      targetZoneId: curZone.id,
      isSleeping: Boolean(slot.sleeping),
      inTransit: false,
      transitTrail: [],
    };
  });

  // Detect live schedule-based operational noise & queueing conflicts
  const conflicts: ScheduleConflict[] = [];
  const sleepingAvatars = avatars.filter((a) => a.isSleeping && a.targetZoneId);
  const activeAvatars = avatars.filter((a) => !a.isSleeping && a.targetZoneId);

  if (sleepingAvatars.length > 0 && activeAvatars.length > 0) {
    const sleepZoneIds = new Set(sleepingAvatars.map((a) => a.targetZoneId!));
    const activeZoneIds = new Set(activeAvatars.map((a) => a.targetZoneId!));

    for (const pair of report.acousticPairs) {
      if (pair.violates && activeZoneIds.has(pair.sourceId) && sleepZoneIds.has(pair.targetId)) {
        conflicts.push({
          id: `sched-noise-${pair.sourceId}-${pair.targetId}`,
          severity: pair.receivedDba >= 56 ? 'CRITICAL' : 'WARNING',
          title: `Schedule Noise Conflict (${pair.receivedDba} dBA)`,
          detail: `Active crew in ${pair.sourceLabel} wakes sleeping crew in ${pair.targetLabel} (${pair.receivedDba} dBA > 50 dBA sleep limit at ${formatHour(normHour)}).`,
          zoneIds: [pair.sourceId, pair.targetId],
        });
      }
    }
  }

  // Check morning wake hygiene queue bottleneck
  if (normHour >= 6 && normHour < 7.5 && zones.filter((z) => z.type === 'hygiene').length === 0) {
    conflicts.push({
      id: 'sched-no-hygiene',
      severity: 'WARNING',
      title: '06:00 Wake Queue: Missing Hygiene Bay',
      detail: 'Crew wake block has no UWMS Hygiene station installed.',
      zoneIds: [],
    });
  }

  return {
    formattedTime: formatHour(normHour),
    phaseLabel: curPhase.phaseLabel,
    avatars,
    conflicts,
  };
}
