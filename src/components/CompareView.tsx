import React, { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Bot,
  Camera,
  CheckCircle2,
  Columns2,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Minus,
  Trash2,
  XCircle,
} from 'lucide-react';
import { AiCompareExplainResponse } from '../types/ai';
import { LayoutSnapshot } from '../types/habitat';
import { computeZoneChangesDiff, diffViolations } from '../engine/aiActionValidator';
import {
  egressEndpointFromReport,
  formatEgressEndpoint,
  formatEgressTransition,
} from '../engine/egressSummary';
import { explainCompareTradeStudy } from '../services/aiClient';
import { LIVE_SNAPSHOT_ID, useHabitatStore } from '../store/habitatStore';
import {
  downloadJudgeComparisonPng,
  printJudgeComparisonPdf,
} from '../utils/exportReport';
import { Floorplan2D } from './Floorplan2D';
import { Viewport3D } from './Viewport3D';
import { ErrorBoundary } from './ErrorBoundary';

interface MetricRow {
  label: string;
  aVal: string;
  bVal: string;
  delta: number;
  unit: string;
  higherIsBetter: boolean;
  specialDelta?: { text: string; tone: 'good' | 'bad' | 'neutral' };
}

export const CompareView: React.FC = () => {
  const {
    mission,
    zones,
    report,
    snapshots,
    compareIds,
    setComparePair,
    saveSnapshot,
    deleteSnapshot,
    loadSnapshotIntoStudio,
  } = useHabitatStore();

  const [previewMode, setPreviewMode] = useState<'2d' | '3d'>('2d');
  const [labelInput, setLabelInput] = useState('');
  const [deckA, setDeckA] = useState(0);
  const [deckB, setDeckB] = useState(0);
  const [aiExplain, setAiExplain] = useState<AiCompareExplainResponse | null>(null);
  const [aiExplainLoading, setAiExplainLoading] = useState(false);
  const [aiExplainError, setAiExplainError] = useState<string | null>(null);

  const liveVirtualSnap: LayoutSnapshot = useMemo(
    () => ({
      id: LIVE_SNAPSHOT_ID,
      name: `Live Workspace — ${mission.name}`,
      timestamp: Date.now(),
      mission,
      zones,
      report,
    }),
    [mission, zones, report]
  );

  const allOptions = useMemo(
    () => [liveVirtualSnap, ...snapshots],
    [liveVirtualSnap, snapshots]
  );

  const resolveSnap = (id: string, fallback: LayoutSnapshot): LayoutSnapshot => {
    if (id === LIVE_SNAPSHOT_ID) return liveVirtualSnap;
    return snapshots.find((s) => s.id === id) ?? fallback;
  };

  const leftSnap = resolveSnap(compareIds[0], snapshots[0] ?? liveVirtualSnap);
  const rightSnap = resolveSnap(compareIds[1], liveVirtualSnap);

  const safeDeckA = Math.min(deckA, Math.max(0, leftSnap.mission.hull.decks - 1));
  const safeDeckB = Math.min(deckB, Math.max(0, rightSnap.mission.hull.decks - 1));

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveSnapshot(labelInput);
    setLabelInput('');
  };

  const acousticViolations = (snap: LayoutSnapshot) =>
    snap.report.acousticPairs.filter((p) => p.violates).length;
  const contamViolations = (snap: LayoutSnapshot) =>
    snap.report.contaminationPairs.filter((p) => p.violates).length;
  const calcUtilizationPct = (snap: LayoutSnapshot) => {
    const innerArea =
      Math.max(1, snap.mission.hull.diameter - snap.mission.hull.wallThickness * 2) *
      Math.max(1, snap.mission.hull.length - snap.mission.hull.wallThickness * 2) *
      Math.max(1, snap.mission.hull.decks);
    const usedArea = snap.zones.reduce((acc, z) => acc + z.width * z.height, 0);
    return Number(Math.min(100, (usedArea / innerArea) * 100).toFixed(1));
  };

  const utilA = calcUtilizationPct(leftSnap);
  const utilB = calcUtilizationPct(rightSnap);
  const layoutChanges = useMemo(
    () => computeZoneChangesDiff(leftSnap.zones, rightSnap.zones),
    [leftSnap.zones, rightSnap.zones]
  );
  const violationDiff = useMemo(
    () => diffViolations(leftSnap.report.violations, rightSnap.report.violations),
    [leftSnap.report.violations, rightSnap.report.violations]
  );

  const handleAiExplain = async () => {
    setAiExplainLoading(true);
    setAiExplainError(null);
    try {
      const resp = await explainCompareTradeStudy({
        baseline: { name: leftSnap.name, mission: leftSnap.mission, zones: leftSnap.zones },
        candidate: { name: rightSnap.name, mission: rightSnap.mission, zones: rightSnap.zones },
      });
      setAiExplain(resp);
    } catch (err) {
      setAiExplainError(
        err instanceof Error ? err.message : 'Adaption comparison explanation unavailable.'
      );
    } finally {
      setAiExplainLoading(false);
    }
  };

  const leftEgressEndpoint = egressEndpointFromReport(leftSnap.report.egress);
  const rightEgressEndpoint = egressEndpointFromReport(rightSnap.report.egress);
  const egressComparison = formatEgressTransition(leftEgressEndpoint, rightEgressEndpoint, true);
  const bothEgressReachable =
    egressComparison.beforeState === 'reachable' && egressComparison.afterState === 'reachable';
  const scoreDelta = rightSnap.report.score - leftSnap.report.score;
  const leftOpenViolations = leftSnap.report.criticalCount + leftSnap.report.warningCount;
  const rightOpenViolations = rightSnap.report.criticalCount + rightSnap.report.warningCount;
  const violationsResolved = leftOpenViolations - rightOpenViolations;
  const egressTimeSavedSec = bothEgressReachable
    ? Number(
        (
          leftSnap.report.egress.worstCaseTimeSec - rightSnap.report.egress.worstCaseTimeSec
        ).toFixed(1)
      )
    : 0;
  const volDeltaM3 = Number(
    (rightSnap.report.grossVolumeM3 - leftSnap.report.grossVolumeM3).toFixed(1)
  );
  const massDeltaKg = rightSnap.report.estimatedMassKg - leftSnap.report.estimatedMassKg;
  const costDeltaM = Number(
    (rightSnap.report.estimatedLaunchCostM - leftSnap.report.estimatedLaunchCostM).toFixed(1)
  );
  let egressSpecialDelta: MetricRow['specialDelta'] | undefined;
  if (
    egressComparison.beforeState === 'blocked' &&
    egressComparison.afterState === 'reachable'
  ) {
    egressSpecialDelta = { text: 'Blocked → Reachable', tone: 'good' };
  } else if (egressComparison.afterState === 'blocked') {
    const prefix =
      egressComparison.beforeState === 'reachable'
        ? 'Reachable → Blocked'
        : egressComparison.beforeState === 'unassessed'
          ? 'Not assessed → Blocked'
          : 'Blocked → Blocked';
    egressSpecialDelta = { text: prefix, tone: 'bad' };
  } else if (
    egressComparison.beforeState === 'unassessed' ||
    egressComparison.afterState === 'unassessed'
  ) {
    egressSpecialDelta = { text: egressComparison.valueText, tone: 'neutral' };
  }

  const rows: MetricRow[] = [
    {
      label: 'Modeled layout score',
      aVal: `${leftSnap.report.score} / 100`,
      bVal: `${rightSnap.report.score} / 100`,
      delta: rightSnap.report.score - leftSnap.report.score,
      unit: 'pts',
      higherIsBetter: true,
    },
    {
      label: 'Net Habitable Volume / Crew',
      aVal: `${leftSnap.report.nhvPerCrewM3} m³`,
      bVal: `${rightSnap.report.nhvPerCrewM3} m³`,
      delta: Number((rightSnap.report.nhvPerCrewM3 - leftSnap.report.nhvPerCrewM3).toFixed(1)),
      unit: 'm³',
      higherIsBetter: true,
    },
    {
      label: 'Deck Footprint Utilization',
      aVal: `${utilA}%`,
      bVal: `${utilB}%`,
      delta: Number((utilB - utilA).toFixed(1)),
      unit: '%',
      higherIsBetter: false,
    },
    {
      label: 'Total Open Conflicts',
      aVal: `${leftOpenViolations} (${leftSnap.report.criticalCount} Crit)`,
      bVal: `${rightOpenViolations} (${rightSnap.report.criticalCount} Crit)`,
      delta: rightOpenViolations - leftOpenViolations,
      unit: '',
      higherIsBetter: false,
    },
    {
      label: 'Acoustic Violations (>50 dBA)',
      aVal: `${acousticViolations(leftSnap)}`,
      bVal: `${acousticViolations(rightSnap)}`,
      delta: acousticViolations(rightSnap) - acousticViolations(leftSnap),
      unit: '',
      higherIsBetter: false,
    },
    {
      label: 'Hygiene Bio-Separation Violations',
      aVal: `${contamViolations(leftSnap)}`,
      bVal: `${contamViolations(rightSnap)}`,
      delta: contamViolations(rightSnap) - contamViolations(leftSnap),
      unit: '',
      higherIsBetter: false,
    },
    {
      label: 'CO₂ Stagnant Crew Zones',
      aVal: `${leftSnap.report.stagnantZoneIds?.length ?? 0}`,
      bVal: `${rightSnap.report.stagnantZoneIds?.length ?? 0}`,
      delta:
        (rightSnap.report.stagnantZoneIds?.length ?? 0) -
        (leftSnap.report.stagnantZoneIds?.length ?? 0),
      unit: '',
      higherIsBetter: false,
    },
    {
      label: 'TransHab Water-Wall Shield Bonus',
      aVal: `+${leftSnap.report.waterWall?.shieldingBonusGcm2 ?? 0} g/cm²`,
      bVal: `+${rightSnap.report.waterWall?.shieldingBonusGcm2 ?? 0} g/cm²`,
      delta: Number(
        (
          (rightSnap.report.waterWall?.shieldingBonusGcm2 ?? 0) -
          (leftSnap.report.waterWall?.shieldingBonusGcm2 ?? 0)
        ).toFixed(1)
      ),
      unit: 'g/cm²',
      higherIsBetter: true,
    },
    {
      label: 'Worst-Case A* Egress Distance',
      aVal: formatEgressEndpoint(leftEgressEndpoint),
      bVal: formatEgressEndpoint(rightEgressEndpoint),
      delta: bothEgressReachable
        ? Number(
            (
              rightSnap.report.egress.worstCaseDistanceM -
              leftSnap.report.egress.worstCaseDistanceM
            ).toFixed(1)
          )
        : 0,
      unit: 'm',
      higherIsBetter: false,
      specialDelta: egressSpecialDelta,
    },
    {
      label: 'Usable Footprint Area',
      aVal: `${leftSnap.report.usableFootprintAreaM2.toFixed(1)} m² (${leftSnap.mission.hull.footprintPreset ?? 'legacy'})`,
      bVal: `${rightSnap.report.usableFootprintAreaM2.toFixed(1)} m² (${rightSnap.mission.hull.footprintPreset ?? 'legacy'})`,
      delta: Number(
        (
          rightSnap.report.usableFootprintAreaM2 - leftSnap.report.usableFootprintAreaM2
        ).toFixed(1)
      ),
      unit: 'm²',
      higherIsBetter: true,
    },
    {
      label: 'Resource Endurance (Modeled)',
      aVal:
        leftSnap.report.resources?.assessed
          ? `${leftSnap.report.resources.modeledSupportedDays}/${leftSnap.report.resources.missionDays}d (${leftSnap.report.resources.status})`
          : 'Not Assessed',
      bVal:
        rightSnap.report.resources?.assessed
          ? `${rightSnap.report.resources.modeledSupportedDays}/${rightSnap.report.resources.missionDays}d (${rightSnap.report.resources.status})`
          : 'Not Assessed',
      delta:
        leftSnap.report.resources?.assessed && rightSnap.report.resources?.assessed
          ? Number(
              (
                rightSnap.report.resources.modeledSupportedDays -
                leftSnap.report.resources.modeledSupportedDays
              ).toFixed(1)
            )
          : 0,
      unit: 'd',
      higherIsBetter: true,
    },
    {
      label: 'Estimated Pressurized Mass',
      aVal: `${leftSnap.report.estimatedMassKg.toLocaleString()} kg`,
      bVal: `${rightSnap.report.estimatedMassKg.toLocaleString()} kg`,
      delta: rightSnap.report.estimatedMassKg - leftSnap.report.estimatedMassKg,
      unit: 'kg',
      higherIsBetter: false,
    },
    {
      label: 'Estimated Launch Cost',
      aVal: `$${leftSnap.report.estimatedLaunchCostM}M`,
      bVal: `$${rightSnap.report.estimatedLaunchCostM}M`,
      delta: Number(
        (rightSnap.report.estimatedLaunchCostM - leftSnap.report.estimatedLaunchCostM).toFixed(1)
      ),
      unit: 'M',
      higherIsBetter: false,
    },
  ];

  const slots = [
    {
      slot: 'A' as const,
      title: 'Baseline A',
      snap: leftSnap,
      deck: safeDeckA,
      setDeck: setDeckA,
      accent: 'border-[var(--border-subtle)]',
      onSelect: (id: string) => setComparePair(id, rightSnap.id),
    },
    {
      slot: 'B' as const,
      title: 'Candidate B',
      snap: rightSnap,
      deck: safeDeckB,
      setDeck: setDeckB,
      accent: 'border-sky-300',
      onSelect: (id: string) => setComparePair(leftSnap.id, id),
    },
  ];

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-[var(--surface-canvas)]">
      {/* Compare Toolbar */}
      <div className="px-4 py-2.5 frosted-bar border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <Columns2 className="w-4 h-4 text-sky-700 shrink-0" />
          <h2 className="text-xs font-semibold text-[var(--text-primary)] text-balance">
            Side-by-Side Trade-Study Comparison
          </h2>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <form onSubmit={handleSave} className="flex items-center gap-1.5">
            <input
              type="text"
              value={labelInput}
              onChange={(e) => setLabelInput(e.target.value)}
              placeholder="Snapshot label (optional)"
              aria-label="Snapshot label"
              className="bg-white border border-[var(--border-subtle)] rounded-lg px-2.5 py-1 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] w-40 sm:w-48 outline-none focus:border-sky-600"
            />
            <button
              type="submit"
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium cursor-pointer transition-colors"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Save Current</span>
            </button>
          </form>

          <div className="flex items-center bg-[var(--surface-elevated)] border border-[var(--border-subtle)] rounded-lg p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setPreviewMode('2d')}
              className={`px-2.5 py-0.5 rounded-md font-medium cursor-pointer transition-colors ${
                previewMode === '2d'
                  ? 'bg-white text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              2D CAD
            </button>
            <button
              type="button"
              onClick={() => setPreviewMode('3d')}
              className={`px-2.5 py-0.5 rounded-md font-medium cursor-pointer transition-colors ${
                previewMode === '3d'
                  ? 'bg-white text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              3D Cabin
            </button>
          </div>

          <button
            type="button"
            onClick={() => downloadJudgeComparisonPng(leftSnap, rightSnap)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer shadow-xs transition-colors"
            title="Download full comparison report (PNG)"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Full report (PNG)</span>
          </button>

          <button
            type="button"
            onClick={() => printJudgeComparisonPdf(leftSnap, rightSnap)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-xs font-medium cursor-pointer transition-colors"
            title="Print or save the full comparison report as PDF"
          >
            <FileText className="w-3.5 h-3.5 text-sky-700" />
            <span>Full report (PDF)</span>
          </button>
        </div>
      </div>

      {/* Split-Screen Previews + Judge Summary Card + Delta Table */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
        {/* Upgraded "Before vs. After" Judge Comparison Card */}
        <div
          data-testid="judge-comparison-card"
          className="bg-white border border-[var(--border-subtle)] rounded-2xl shadow-xs p-3.5 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3"
        >
          <div className="p-3 rounded-xl bg-[var(--surface-elevated)]/65 border border-[var(--border-subtle)]">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Modeled layout score delta
            </div>
            <div className="mt-1 flex items-baseline gap-2 font-mono-telemetry">
              <span className="text-lg font-bold text-[var(--text-primary)]">
                {leftSnap.report.score} → {rightSnap.report.score}
              </span>
              <span
                className={`text-xs font-bold px-1.5 py-0.2 rounded-full ${
                  scoreDelta >= 0
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-rose-100 text-rose-800'
                }`}
              >
                {scoreDelta >= 0 ? '+' : ''}
                {scoreDelta} pts
              </span>
            </div>
            <div className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
              {leftSnap.name} vs {rightSnap.name} • Layout rules only
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[var(--surface-elevated)]/65 border border-[var(--border-subtle)]">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Worst A* Egress &amp; Transit Time
            </div>
            <div className="mt-1 font-mono-telemetry text-sm font-bold text-[var(--text-primary)]">
              <span
                className={
                  egressComparison.afterState === 'blocked'
                    ? 'text-rose-700'
                    : egressComparison.tone === 'success'
                      ? 'text-emerald-700'
                      : egressComparison.tone === 'warning'
                        ? 'text-amber-800'
                        : 'text-[var(--text-primary)]'
                }
              >
                {egressComparison.valueText}
              </span>
            </div>
            <div
              className={`text-[11px] font-mono-telemetry mt-0.5 ${
                egressComparison.afterState === 'blocked'
                  ? 'text-rose-700 font-semibold'
                  : egressComparison.beforeState === 'blocked' &&
                      egressComparison.afterState === 'reachable'
                    ? 'text-emerald-700'
                    : bothEgressReachable
                      ? egressTimeSavedSec > 0
                        ? 'text-emerald-700'
                        : egressTimeSavedSec < 0
                          ? 'text-amber-800'
                          : 'text-[var(--text-secondary)]'
                      : 'text-[var(--text-secondary)]'
              }`}
            >
              {egressComparison.beforeState === 'blocked' &&
              egressComparison.afterState === 'reachable'
                ? 'Restored 100% emergency corridor clearance'
                : bothEgressReachable
                  ? egressTimeSavedSec > 0
                    ? `${egressTimeSavedSec}s faster vs Baseline (${leftSnap.report.egress.worstCaseTimeSec}s)`
                    : egressTimeSavedSec < 0
                      ? `${Math.abs(egressTimeSavedSec)}s slower vs Baseline (${leftSnap.report.egress.worstCaseTimeSec}s)`
                      : `Unchanged transit time (${leftSnap.report.egress.worstCaseTimeSec}s)`
                  : egressComparison.afterState === 'blocked'
                    ? 'Emergency corridor blocked — clear path to restore egress'
                    : egressComparison.afterState === 'reachable'
                      ? 'Baseline egress unassessed'
                      : 'No occupied-zone egress routes assessed'}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[var(--surface-elevated)]/65 border border-[var(--border-subtle)]">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Gross Vol / Mass / Launch Cost
            </div>
            <div className="mt-1 font-mono-telemetry text-sm font-bold text-[var(--text-primary)]">
              {rightSnap.report.grossVolumeM3}m³ •{' '}
              {(rightSnap.report.estimatedMassKg / 1000).toFixed(1)}t • $
              {rightSnap.report.estimatedLaunchCostM}M
            </div>
            <div className="text-[11px] font-mono-telemetry text-[var(--text-secondary)] mt-0.5">
              ΔVol {volDeltaM3 >= 0 ? '+' : ''}
              {volDeltaM3}m³ • ΔMass {massDeltaKg >= 0 ? '+' : ''}
              {(massDeltaKg / 1000).toFixed(1)}t • ΔCost {costDeltaM >= 0 ? '+' : ''}
              {costDeltaM}M
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[var(--surface-elevated)]/65 border border-[var(--border-subtle)]">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Violations Resolved
            </div>
            <div className="mt-1 font-mono-telemetry text-lg font-bold text-emerald-800">
              {Math.max(0, violationsResolved)} Resolved
            </div>
            <div className="text-[11px] font-mono-telemetry text-[var(--text-secondary)] mt-0.5">
              {leftOpenViolations} open → {rightOpenViolations} open ({rightSnap.report.criticalCount}{' '}
              Crit)
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[var(--surface-elevated)]/65 border border-[var(--border-subtle)] sm:col-span-1 xl:col-span-2">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Usable Footprint Area
            </div>
            <div className="mt-1 font-mono-telemetry text-sm font-bold text-[var(--text-primary)]">
              {leftSnap.report.usableFootprintAreaM2.toFixed(1)} m² →{' '}
              {rightSnap.report.usableFootprintAreaM2.toFixed(1)} m²
            </div>
            <div className="text-[11px] font-mono-telemetry text-[var(--text-secondary)] mt-0.5">
              {leftSnap.mission.hull.footprintPreset ?? 'legacy'} →{' '}
              {rightSnap.mission.hull.footprintPreset ?? 'legacy'}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[var(--surface-elevated)]/65 border border-[var(--border-subtle)] sm:col-span-1 xl:col-span-2">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Resource Endurance (Modeled)
            </div>
            <div className="mt-1 font-mono-telemetry text-sm font-bold text-[var(--text-primary)]">
              {leftSnap.report.resources?.assessed
                ? `${leftSnap.report.resources.modeledSupportedDays}/${leftSnap.report.resources.missionDays}d`
                : 'Not Assessed'}{' '}
              →{' '}
              {rightSnap.report.resources?.assessed
                ? `${rightSnap.report.resources.modeledSupportedDays}/${rightSnap.report.resources.missionDays}d`
                : 'Not Assessed'}
            </div>
            <div className="text-[11px] font-mono-telemetry text-[var(--text-secondary)] mt-0.5">
              {rightSnap.report.resources?.assessed
                ? `Status: ${rightSnap.report.resources.status.replace('_', ' ')}`
                : 'Separate from modeled layout score'}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {slots.map(({ slot, title, snap, deck, setDeck, accent, onSelect }) => (
            <div
              key={slot}
              className={`bg-white border ${accent} rounded-xl shadow-xs overflow-hidden flex flex-col`}
            >
              <div className="px-3 py-2 bg-[var(--surface-elevated)]/70 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span className="text-[11px] font-mono-telemetry font-bold text-sky-800 shrink-0">
                    {title}
                  </span>
                  <select
                    aria-label={`Select ${title}`}
                    value={snap.id}
                    onChange={(e) => onSelect(e.target.value)}
                    className="bg-white border border-[var(--border-subtle)] rounded-md px-2 py-1 text-xs text-[var(--text-primary)] min-w-0 flex-1 truncate outline-none focus:border-sky-600 cursor-pointer"
                  >
                    {allOptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.report.score}/100)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5 font-mono-telemetry text-xs">
                  {previewMode === '2d' && snap.mission.hull.decks > 1 && (
                    <div className="flex items-center bg-white border border-[var(--border-subtle)] rounded-md p-0.5 gap-0.5">
                      {Array.from({ length: snap.mission.hull.decks }).map((_, d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setDeck(d)}
                          className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                            deck === d
                              ? 'bg-sky-600 text-white font-semibold'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          D{d + 1}
                        </button>
                      ))}
                    </div>
                  )}

                  <span
                    title="Modeled layout score (layout rules only)"
                    aria-label={`Modeled layout score ${snap.report.score} of 100`}
                    className={`px-2 py-0.5 rounded-full border text-[11px] font-bold ${
                      snap.report.score >= 85
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : snap.report.score >= 60
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-rose-50 text-rose-800 border-rose-200'
                    }`}
                  >
                    {snap.report.score}/100
                  </span>

                  <button
                    type="button"
                    onClick={() => loadSnapshotIntoStudio(snap.id)}
                    title="Open this layout in Studio"
                    aria-label={`Open ${title} in Studio`}
                    className="p-1 rounded-md bg-white border border-[var(--border-subtle)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-sky-700 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>

                  {snap.id !== LIVE_SNAPSHOT_ID && snapshots.length > 1 && (
                    <button
                      type="button"
                      onClick={() => deleteSnapshot(snap.id)}
                      title="Delete saved snapshot"
                      aria-label={`Delete ${title}`}
                      className="p-1 rounded-md bg-white border border-[var(--border-subtle)] hover:bg-rose-50 text-[var(--text-muted)] hover:text-rose-700 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="h-[250px] sm:h-[270px] w-full">
                {previewMode === '2d' ? (
                  <Floorplan2D
                    missionOverride={snap.mission}
                    zonesOverride={snap.zones}
                    reportOverride={snap.report}
                    deckOverride={deck}
                    readonly
                    compact
                  />
                ) : (
                  <ErrorBoundary panelName={`3D Compare ${slot}`}>
                    <Viewport3D
                      missionOverride={snap.mission}
                      zonesOverride={snap.zones}
                      reportOverride={snap.report}
                      readonly
                    />
                  </ErrorBoundary>
                )}
              </div>

              <div className="px-3 py-1.5 bg-[var(--surface-elevated)]/60 border-t border-[var(--border-subtle)] flex items-center justify-between text-[11px] font-mono-telemetry text-[var(--text-muted)]">
                <span>
                  {snap.mission.crewSize} Crew • {snap.mission.durationDays}d •{' '}
                  {snap.mission.gravity}
                </span>
                <span>
                  {snap.mission.hull.diameter}×{snap.mission.hull.length}m (
                  {snap.mission.hull.decks}D)
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* Delta Metrics Table */}
        <div className="bg-white border border-[var(--border-subtle)] rounded-xl shadow-xs overflow-hidden">
          <div className="px-4 py-2.5 bg-[var(--surface-elevated)]/70 border-b border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-primary)]">
            Engineering Trade-Study Delta Matrix (Candidate B vs Baseline A)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[11px] uppercase tracking-wider text-[var(--text-muted)] bg-[var(--surface-elevated)]/40">
                  <th className="py-2 px-4">Metric</th>
                  <th className="py-2 px-4 font-mono-telemetry">Baseline A</th>
                  <th className="py-2 px-4 font-mono-telemetry">Candidate B</th>
                  <th className="py-2 px-4 font-mono-telemetry">Delta (B − A)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]/75 text-xs">
                {rows.map((row) => {
                  const improved =
                    row.delta === 0
                      ? null
                      : row.higherIsBetter
                        ? row.delta > 0
                        : row.delta < 0;
                  const deltaColor = row.specialDelta
                    ? row.specialDelta.tone === 'good'
                      ? 'text-emerald-700'
                      : row.specialDelta.tone === 'bad'
                        ? 'text-rose-700'
                        : 'text-[var(--text-secondary)]'
                    : improved === null
                      ? 'text-[var(--text-muted)]'
                      : improved
                        ? 'text-emerald-700'
                        : 'text-rose-700';

                  return (
                    <tr key={row.label} className="hover:bg-[var(--surface-elevated)]/55">
                      <td className="py-2 px-4 font-medium text-[var(--text-primary)]">
                        {row.label}
                      </td>
                      <td className="py-2 px-4 font-mono-telemetry text-[var(--text-secondary)]">
                        {row.aVal}
                      </td>
                      <td className="py-2 px-4 font-mono-telemetry text-[var(--text-primary)] font-semibold">
                        {row.bVal}
                      </td>
                      <td className={`py-2 px-4 font-mono-telemetry font-bold ${deltaColor}`}>
                        {row.specialDelta ? (
                          <span className="inline-flex items-center gap-1">
                            {row.specialDelta.tone === 'good' ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : row.specialDelta.tone === 'bad' ? (
                              <XCircle className="w-3.5 h-3.5" />
                            ) : (
                              <Minus className="w-3.5 h-3.5" />
                            )}
                            <span>{row.specialDelta.text}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            {row.delta > 0 ? (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            ) : row.delta < 0 ? (
                              <ArrowDownRight className="w-3.5 h-3.5" />
                            ) : (
                              <Minus className="w-3.5 h-3.5" />
                            )}
                            {row.delta > 0 ? '+' : ''}
                            {row.delta}
                            {row.unit ? ` ${row.unit}` : ''}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Layout Diff, Resolved vs Remaining Issues & Adaption AI Explanation */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-[var(--border-subtle)] rounded-xl shadow-xs p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                Calculated Layout Changes ({layoutChanges.length})
              </h3>
              <span className="text-[10.5px] font-mono-telemetry text-emerald-700 font-semibold">
                {violationDiff.resolvedViolations.length} Resolved •{' '}
                {violationDiff.remainingViolations.length} Remaining
              </span>
            </div>

            {layoutChanges.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                Identical zone coordinates across Baseline A and Candidate B.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {layoutChanges.map((chg) => (
                  <div
                    key={chg.zoneId}
                    className="rounded-lg bg-[var(--surface-elevated)]/65 border border-[var(--border-subtle)] px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2 font-medium text-[var(--text-primary)]">
                      <span>{chg.label}</span>
                      <span className="font-mono-telemetry text-[10px] text-sky-800">
                        {chg.before
                          ? `D${chg.before.deck + 1} (${chg.before.x},${chg.before.y}) → D${chg.after.deck + 1} (${chg.after.x},${chg.after.y})`
                          : `Added D${chg.after.deck + 1} (${chg.after.x},${chg.after.y})`}
                      </span>
                    </div>
                    <div className="text-[10.5px] text-[var(--text-secondary)]">{chg.reason}</div>
                  </div>
                ))}
              </div>
            )}

            {(violationDiff.resolvedViolations.length > 0 ||
              violationDiff.remainingViolations.length > 0) && (
              <div className="grid grid-cols-2 gap-2 pt-1 text-[10.5px]">
                <div className="rounded-lg bg-emerald-50/75 border border-emerald-200 p-2">
                  <div className="font-semibold text-emerald-900 mb-1">Resolved Rules</div>
                  {violationDiff.resolvedViolations.length === 0 ? (
                    <div className="text-emerald-800/70">None yet</div>
                  ) : (
                    <ul className="space-y-0.5 text-emerald-900 list-disc pl-3.5">
                      {violationDiff.resolvedViolations.slice(0, 5).map((v) => (
                        <li key={v.id} className="truncate">
                          {v.title}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="rounded-lg bg-amber-50/70 border border-amber-200 p-2">
                  <div className="font-semibold text-amber-950 mb-1">Remaining Open</div>
                  {violationDiff.remainingViolations.length === 0 ? (
                    <div className="text-emerald-700 font-medium">All rules compliant</div>
                  ) : (
                    <ul className="space-y-0.5 text-amber-900 list-disc pl-3.5">
                      {violationDiff.remainingViolations.slice(0, 5).map((v) => (
                        <li key={v.id} className="truncate">
                          {v.title}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-[var(--border-subtle)] rounded-xl shadow-xs p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Bot className="w-4 h-4 text-sky-700" />
                <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                  Adaption AI Trade-Study Narrative
                </h3>
              </div>
              <button
                type="button"
                onClick={() => void handleAiExplain()}
                disabled={aiExplainLoading}
                className="px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                {aiExplainLoading ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Bot className="w-3 h-3" />
                )}
                <span>Explain Deltas with AI</span>
              </button>
            </div>

            {aiExplainError && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-[11px] text-amber-950">
                {aiExplainError}
              </div>
            )}

            {aiExplain ? (
              <div className="space-y-2 text-[11px]">
                <p className="text-[var(--text-primary)] leading-relaxed">{aiExplain.verdictSummary}</p>
                {aiExplain.keyImprovements.length > 0 && (
                  <div>
                    <div className="font-semibold text-emerald-800 mb-0.5">Key Improvements</div>
                    <ul className="list-disc pl-4 text-[var(--text-secondary)] space-y-0.5">
                      {aiExplain.keyImprovements.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {aiExplain.tradeOffs.length > 0 && (
                  <div>
                    <div className="font-semibold text-amber-900 mb-0.5">Trade-Offs</div>
                    <ul className="list-disc pl-4 text-[var(--text-secondary)] space-y-0.5">
                      {aiExplain.tradeOffs.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <details className="text-[11px] text-[var(--text-secondary)]">
                  <summary className="cursor-pointer font-semibold">Technical details</summary>
                  <p className="mt-1 font-mono-telemetry">
                    {aiExplain.usage.model} · {aiExplain.usage.latencyMs} ms · {aiExplain.usage.estimatedCredits.toFixed(5)} estimated credits
                  </p>
                </details>
              </div>
            ) : (
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                Click <strong>Explain Deltas with AI</strong> to generate a grounded NASA-STD-3001 engineering summary explaining the exact modeled layout score, NHV, egress, acoustic, and mass trade-offs between Baseline A and Candidate B.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
