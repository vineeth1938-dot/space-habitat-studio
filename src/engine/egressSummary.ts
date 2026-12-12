import { EgressResult } from '../types/habitat';

export type EgressEndpointState = 'reachable' | 'blocked' | 'unassessed';
export type EgressTransitionTone = 'success' | 'warning' | 'danger' | 'neutral';

export interface EgressEndpointInput {
  assessed?: boolean;
  reachable?: boolean | null;
  distanceM?: number | null;
  transitTimeSec?: number | null;
}

export interface EgressTransitionResult {
  beforeState: EgressEndpointState;
  afterState: EgressEndpointState;
  beforeText: string;
  afterText: string;
  valueText: string;
  label: string;
  tone: EgressTransitionTone;
}

/**
 * Extracts explicit reachability and distance state from an A* egress report.
 * Never infers blocked status from `distance === 0`: a zero-distance reachable route
 * remains valid, while zero evaluated occupied-zone paths marks the endpoint unassessed.
 */
export function egressEndpointFromReport(egress?: EgressResult | null): EgressEndpointInput {
  if (!egress || typeof egress.overallReachable !== 'boolean') {
    return { assessed: false, reachable: null, distanceM: null, transitTimeSec: null };
  }
  if (!Array.isArray(egress.airlockPaths) || egress.airlockPaths.length === 0) {
    return { assessed: false, reachable: null, distanceM: null, transitTimeSec: null };
  }
  return {
    assessed: true,
    reachable: egress.overallReachable,
    distanceM: egress.worstCaseDistanceM,
    transitTimeSec: egress.worstCaseTimeSec,
  };
}

/** Resolves an egress endpoint strictly from assessment and reachability flags. */
export function resolveEgressState(input?: EgressEndpointInput | null): EgressEndpointState {
  if (!input || input.assessed === false || input.reachable === null || input.reachable === undefined) {
    return 'unassessed';
  }
  if (input.reachable === false) {
    return 'blocked';
  }
  if (typeof input.distanceM !== 'number' || !Number.isFinite(input.distanceM) || input.distanceM < 0) {
    return 'unassessed';
  }
  return 'reachable';
}

export function formatEgressEndpoint(
  input?: EgressEndpointInput | null,
  includeTime = false
): string {
  const state = resolveEgressState(input);
  if (state === 'blocked') return 'Blocked';
  if (state === 'unassessed') return 'Not assessed';
  const dist = (input?.distanceM as number).toFixed(1);
  if (
    includeTime &&
    typeof input?.transitTimeSec === 'number' &&
    Number.isFinite(input.transitTimeSec)
  ) {
    return `Reachable, ${dist} m (${input.transitTimeSec}s)`;
  }
  return `Reachable, ${dist} m`;
}

/**
 * Formats a before/after egress transition using actual reachability state and
 * guarantees blocked or unassessed end states never receive a success tone.
 */
export function formatEgressTransition(
  before?: EgressEndpointInput | null,
  after?: EgressEndpointInput | null,
  includeTime = false
): EgressTransitionResult {
  const beforeState = resolveEgressState(before);
  const afterState = resolveEgressState(after);
  const beforeText = formatEgressEndpoint(before, includeTime);
  const afterText = formatEgressEndpoint(after, includeTime);

  let valueText: string;
  let tone: EgressTransitionTone;

  if (beforeState === 'unassessed' && afterState === 'unassessed') {
    valueText = 'Not assessed';
    tone = 'neutral';
  } else if (beforeState === 'reachable' && afterState === 'reachable') {
    const bDist = before?.distanceM as number;
    const aDist = after?.distanceM as number;
    valueText = `${beforeText} → ${aDist.toFixed(1)} m${
      includeTime && typeof after?.transitTimeSec === 'number' && Number.isFinite(after.transitTimeSec)
        ? ` (${after.transitTimeSec}s)`
        : ''
    }`;
    tone = aDist <= bDist ? 'success' : 'neutral';
  } else if (beforeState === 'blocked' && afterState === 'reachable') {
    valueText = `${beforeText} → ${afterText}`;
    tone = 'success';
  } else if (afterState === 'blocked') {
    valueText = `${beforeText} → Blocked`;
    tone = 'danger';
  } else if (beforeState === 'blocked' && afterState === 'unassessed') {
    valueText = `${beforeText} → Not assessed`;
    tone = 'warning';
  } else {
    valueText = `${beforeText} → ${afterText}`;
    tone = 'neutral';
  }

  return {
    beforeState,
    afterState,
    beforeText,
    afterText,
    valueText,
    label: `Egress: ${valueText}`,
    tone,
  };
}
