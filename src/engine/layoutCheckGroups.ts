import { EvaluationReport, RuleCategory, RuleViolation } from '../types/habitat';
import { egressEndpointFromReport, resolveEgressState } from './egressSummary';

const GROUPS: ReadonlyArray<{ id: string; label: string; categories: readonly RuleCategory[] }> = [
  { id: 'volume', label: 'Volume per crew', categories: ['NHV'] },
  { id: 'neighbors', label: 'Neighboring-zone conflicts', categories: ['GEOMETRY', 'CONTAMINATION'] },
  { id: 'noise', label: 'Noise isolation', categories: ['ACOUSTIC'] },
  { id: 'egress', label: 'Emergency access', categories: ['EGRESS'] },
];

export function groupLayoutChecks(report: EvaluationReport) {
  const egressEndpoint = egressEndpointFromReport(report.egress);
  const egressState = resolveEgressState(egressEndpoint);
  const egressMetric =
    egressState === 'reachable'
      ? `${report.egress.worstCaseDistanceM.toFixed(1)} m longest path`
      : egressState === 'blocked'
        ? 'Path blocked'
        : 'Not assessed';

  const metrics = [
    `${report.nhvPerCrewM3} / ${report.requiredNhvPerCrewM3} m³ per crew`,
    '',
    report.acousticPairs.length
      ? `${Math.max(...report.acousticPairs.map((pair) => pair.receivedDba))} dBA peak modeled`
      : '',
    egressMetric,
  ];
  const byId = new Map<RuleCategory, RuleViolation[]>();
  for (const violation of report.violations) {
    const list = byId.get(violation.category) ?? [];
    list.push(violation);
    byId.set(violation.category, list);
  }
  const primary = GROUPS.map(({ id, label, categories }, index) => {
    const checks = categories.flatMap((category) => byId.get(category) ?? []);
    for (const category of categories) byId.delete(category);
    return { id, label, checks, metric: metrics[index] };
  });
  return { primary, additional: [...byId.values()].flat() };
}
