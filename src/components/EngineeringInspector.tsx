import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCheck2,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { RuleCategory, Severity } from '../types/habitat';
import { useHabitatStore } from '../store/habitatStore';
import { AiCopilotPanel } from './AiCopilotPanel';

interface EngineeringInspectorProps {
  isMobileDrawer?: boolean;
}

type CoreMetricKey =
  | 'all'
  | 'NHV'
  | 'ACOUSTIC'
  | 'CONTAMINATION'
  | 'EGRESS'
  | 'AIRFLOW'
  | 'RADIATION';
type SeverityFilter = 'all' | 'issues' | 'pass';

export const EngineeringInspector: React.FC<EngineeringInspectorProps> = ({
  isMobileDrawer = false,
}) => {
  const {
    mission,
    zones,
    report,
    lastOptimization,
    lastRuleFix,
    rightSidebarCollapsed,
    rightPanelTab,
    aiStatus,
    toggleRightSidebar,
    setRightPanelTab,
    highlightZones,
    runAutoOptimize,
    revertOptimization,
    dismissOptimization,
    applyRuleFix,
    undoRuleFix,
    dismissRuleFix,
    setAuditModalOpen,
    setMobileDrawer,
  } = useHabitatStore();

  const [categoryFilter, setCategoryFilter] = useState<CoreMetricKey>('all');
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all');
  const [expandedRuleId, setExpandedRuleId] = useState<string | null>(null);

  const score = report.score;
  const readiness =
    score >= 85
      ? {
          label: 'High Design Score',
          cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        }
      : score >= 60
        ? {
            label: 'Marginal',
            cls: 'bg-amber-50 text-amber-800 border-amber-200',
          }
        : {
            label: 'Hazardous',
            cls: 'bg-rose-50 text-rose-800 border-rose-200',
          };

  const gross = Math.max(1, report.grossVolumeM3);
  const structPct = Math.min(100, (report.structureVolumeM3 / gross) * 100);
  const equipPct = Math.min(100 - structPct, (report.equipmentVolumeM3 / gross) * 100);
  const deadPct = Math.min(100 - structPct - equipPct, (report.deadSpaceM3 / gross) * 100);
  const nhvPct = Math.max(0, 100 - structPct - equipPct - deadPct);

  const coreCells = useMemo(() => {
    const worstSeverity = (cats: RuleCategory[]): Severity => {
      const matching = report.violations.filter((v) => cats.includes(v.category));
      if (matching.some((v) => v.severity === 'CRITICAL')) return 'CRITICAL';
      if (matching.some((v) => v.severity === 'WARNING')) return 'WARNING';
      return 'PASS';
    };

    const maxDba =
      report.acousticPairs.length > 0
        ? Math.max(...report.acousticPairs.map((p) => p.receivedDba))
        : 0;
    const minContamM =
      report.contaminationPairs.length > 0
        ? Math.min(...report.contaminationPairs.map((p) => p.distanceM))
        : null;

    return [
      {
        key: 'NHV' as const,
        label: 'Volume',
        metric: `${report.nhvPerCrewM3}m³`,
        severity: worstSeverity(['NHV', 'CREW_SUPPORT', 'GEOMETRY']),
      },
      {
        key: 'ACOUSTIC' as const,
        label: 'Acoustics',
        metric: maxDba > 0 ? `${maxDba} dBA` : '≤50 dBA',
        severity: worstSeverity(['ACOUSTIC', 'LIGHTING']),
      },
      {
        key: 'CONTAMINATION' as const,
        label: 'Bio-Sep',
        metric: minContamM !== null ? `${minContamM.toFixed(1)} m` : '≥3.0 m',
        severity: worstSeverity(['CONTAMINATION']),
      },
      {
        key: 'EGRESS' as const,
        label: 'Egress A*',
        metric: report.egress.overallReachable
          ? `${report.egress.worstCaseDistanceM.toFixed(1)} m`
          : 'BLOCKED',
        severity: worstSeverity(['EGRESS', 'ORIENTATION']),
      },
      {
        key: 'AIRFLOW' as const,
        label: 'Airflow',
        metric:
          report.stagnantZoneIds.length > 0 ? `${report.stagnantZoneIds.length} CO₂` : 'IMV OK',
        severity: worstSeverity(['AIRFLOW']),
      },
      {
        key: 'RADIATION' as const,
        label: 'Shielding',
        metric: `+${report.waterWall.shieldingBonusGcm2} g`,
        severity: worstSeverity(['RADIATION']),
      },
    ];
  }, [report]);

  const filteredViolations = useMemo(() => {
    return report.violations.filter((v) => {
      if (categoryFilter !== 'all') {
        const matchesCat =
          categoryFilter === 'NHV'
            ? v.category === 'NHV' || v.category === 'CREW_SUPPORT' || v.category === 'GEOMETRY'
            : categoryFilter === 'ACOUSTIC'
              ? v.category === 'ACOUSTIC' || v.category === 'LIGHTING'
              : categoryFilter === 'EGRESS'
                ? v.category === 'EGRESS' || v.category === 'ORIENTATION'
                : v.category === categoryFilter;
        if (!matchesCat) return false;
      }
      if (severityFilter === 'issues') return v.severity !== 'PASS';
      if (severityFilter === 'pass') return v.severity === 'PASS';
      return true;
    });
  }, [report.violations, categoryFilter, severityFilter]);

  if (!isMobileDrawer && rightSidebarCollapsed) {
    return (
      <aside className="w-9 shrink-0 frosted-bar border-l border-[var(--border-subtle)] flex flex-col items-center py-2.5 gap-3 h-full select-none z-10">
        <button
          type="button"
          onClick={toggleRightSidebar}
          title="Expand Compliance Inspector"
          aria-label="Expand Compliance Inspector"
          className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
        >
          <PanelRightOpen className="w-4 h-4" />
        </button>
        <span className="text-[11px] font-mono-telemetry font-bold text-[var(--text-primary)]">
          {score}
        </span>
        <span
          className="text-[11px] font-medium text-[var(--text-muted)] tracking-wide"
          style={{ writingMode: 'vertical-rl' }}
        >
          Audit Checklist
        </span>
      </aside>
    );
  }

  return (
    <aside
      className={`${
        isMobileDrawer
          ? 'w-80 max-w-[90vw] bg-white'
          : rightPanelTab === 'copilot'
            ? 'w-[348px] frosted-bar transition-[width] duration-150'
            : 'w-[260px] frosted-bar transition-[width] duration-150'
      } shrink-0 border-l border-[var(--border-subtle)] flex flex-col h-full overflow-hidden select-none z-10`}
    >
      {/* Top Panel Mode Switcher: Audit Checklist | AI Copilot */}
      <div className="px-2 pt-2 pb-1.5 border-b border-[var(--border-subtle)] bg-white/75 flex items-center gap-1.5">
        <div
          role="tablist"
          aria-label="Inspector Mode"
          className="flex-1 grid grid-cols-2 bg-[var(--surface-elevated)] border border-[var(--border-subtle)] rounded-lg p-0.5 gap-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={rightPanelTab === 'audit'}
            onClick={() => setRightPanelTab('audit')}
            className={`py-1 px-2 rounded-md text-[11px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1 ${
              rightPanelTab === 'audit'
                ? 'bg-white text-[var(--text-primary)] shadow-xs font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <FileCheck2 className="w-3 h-3 text-sky-700" />
            <span>Audit</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightPanelTab === 'copilot'}
            onClick={() => setRightPanelTab('copilot')}
            className={`py-1 px-2 rounded-md text-[11px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1 ${
              rightPanelTab === 'copilot'
                ? 'bg-sky-600 text-white shadow-xs font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                aiStatus?.adaptionReachable
                  ? 'bg-emerald-400'
                  : aiStatus?.adaptionConfigured
                    ? 'bg-sky-300'
                    : 'bg-amber-400'
              }`}
            />
            <Bot className="w-3 h-3" />
            <span>AI Copilot</span>
          </button>
        </div>

        {isMobileDrawer ? (
          <button
            type="button"
            aria-label="Close Inspector"
            onClick={() => setMobileDrawer('none')}
            className="p-1 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            aria-label="Collapse Inspector"
            title="Collapse Panel"
            onClick={toggleRightSidebar}
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer shrink-0"
          >
            <PanelRightClose className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {rightPanelTab === 'copilot' ? (
        <AiCopilotPanel />
      ) : (
        <>
          {/* Header: Crisp "100 / 100 Flight Ready" + Auto-Optimize */}
          <div className="p-3 border-b border-[var(--border-subtle)] space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-baseline gap-1.5 min-w-0">
                  <span className="text-xl font-bold font-mono-telemetry text-[var(--text-primary)] leading-none">
                    {score}
                  </span>
                  <span className="text-xs font-mono-telemetry text-[var(--text-muted)]">/ 100</span>
                  <span
                    className={`ml-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold truncate ${readiness.cls}`}
                  >
                    {readiness.label}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 mt-1 text-[10px] font-mono-telemetry text-[var(--text-muted)]">
                  <span className={report.criticalCount > 0 ? 'text-rose-700 font-semibold' : ''}>
                    {report.criticalCount} Crit
                  </span>
                  <span>•</span>
                  <span className={report.warningCount > 0 ? 'text-amber-700 font-semibold' : ''}>
                    {report.warningCount} Warn
                  </span>
                  <span>•</span>
                  <span className="text-emerald-700">{report.passCount} Pass</span>
                  <span>• {report.computeTimeMs}ms</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px]">
                  <span className="text-[var(--text-muted)]">
                    Modeled design score — not flight certification
                  </span>
                  <span
                    data-testid="resource-adequacy-pill"
                    className={`px-1.5 py-0.5 rounded border font-mono-telemetry font-semibold max-w-full ${
                      report.resources.status === 'adequate'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : report.resources.status === 'not_assessed'
                          ? 'bg-slate-50 text-slate-700 border-slate-300'
                          : report.resources.status === 'critical_shortfall'
                            ? 'bg-rose-50 text-rose-800 border-rose-300'
                            : 'bg-amber-50 text-amber-900 border-amber-300'
                    }`}
                  >
                    Resources:{' '}
                    {report.resources.status === 'not_assessed'
                      ? 'Not assessed · set up in Resources'
                      : report.resources.status === 'adequate'
                        ? `${report.resources.modeledSupportedDays}/${report.resources.missionDays}d OK`
                        : report.resources.status === 'critical_shortfall'
                          ? `${report.resources.modeledSupportedDays}/${report.resources.missionDays}d Crit Shortfall`
                          : `${report.resources.modeledSupportedDays}/${report.resources.missionDays}d ${report.resources.status === 'incomplete' ? 'Incomplete' : 'Deficit'}`}
                  </span>
                </div>
              </div>
            </div>

        <button
          type="button"
          onClick={runAutoOptimize}
          disabled={zones.length === 0}
          className="w-full py-2 px-3 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Auto-Optimize</span>
        </button>

        {lastOptimization && (
          <div
            role="status"
            className="bg-emerald-50/90 border border-emerald-200 rounded-lg p-2 text-[11px] space-y-1"
          >
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold text-emerald-900">
                {lastOptimization.beforeScore === 100 && lastOptimization.afterScore === 100
                  ? `Already Optimal (${lastOptimization.elapsedMs}ms)`
                  : `Optimized in ${lastOptimization.elapsedMs}ms`}
              </span>
              <button
                type="button"
                aria-label="Dismiss Optimization Summary"
                onClick={dismissOptimization}
                className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="font-mono-telemetry text-emerald-800 flex items-center justify-between">
              <span>
                {lastOptimization.beforeScore} → <strong>{lastOptimization.afterScore}</strong>
              </span>
              <span>Fixed {lastOptimization.violationsFixed}</span>
            </div>
            <div className="text-[10px] font-mono-telemetry text-emerald-700">
              Egress: {lastOptimization.beforeWorstEgressM.toFixed(1)}m →{' '}
              {lastOptimization.afterWorstEgressM.toFixed(1)}m ({lastOptimization.iterations} steps)
            </div>

            <div className="flex items-center justify-between pt-0.5">
              <button
                type="button"
                onClick={revertOptimization}
                className="inline-flex items-center gap-1 text-[11px] text-sky-700 hover:text-sky-900 font-medium cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Undo</span>
              </button>
              {mission.hull.decks > 1 && (
                <span className="text-[10px] font-mono-telemetry text-emerald-700">
                  {mission.hull.decks} Decks Preserved
                </span>
              )}
            </div>
          </div>
        )}

        {lastRuleFix && (
          <div
            role="status"
            className="bg-amber-50/90 border border-amber-200 rounded-lg p-2 text-[11px] space-y-1.5"
          >
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold text-amber-950 truncate">
                Fixed {lastRuleFix.ruleCode} ({lastRuleFix.beforeScore} → {lastRuleFix.afterScore})
              </span>
              <button
                type="button"
                aria-label="Dismiss Rule Fix Banner"
                onClick={dismissRuleFix}
                className="text-amber-700 hover:text-amber-950 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-[10.5px] text-amber-900 leading-snug">{lastRuleFix.actionTaken}</p>
            <button
              type="button"
              onClick={() => {
                const prevRuleId = lastRuleFix.ruleId;
                undoRuleFix();
                setExpandedRuleId(prevRuleId);
              }}
              className="w-full py-1 px-2 rounded-md bg-white hover:bg-amber-100 text-amber-950 border border-amber-300 font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
            >
              <span>← Back (Undo Fix)</span>
            </button>
          </div>
        )}
      </div>

      {/* 6-Subsystem Compliance Filter Grid (3x2 Parity with backup-v1) */}
      <div
        role="group"
        aria-label="Core Engineering Metrics"
        className="grid grid-cols-3 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)]/45"
      >
        {coreCells.map((cell, idx) => {
          const active = categoryFilter === cell.key;
          const dotColor =
            cell.severity === 'CRITICAL'
              ? 'bg-rose-500'
              : cell.severity === 'WARNING'
                ? 'bg-amber-500'
                : 'bg-emerald-500';
          return (
            <button
              key={cell.key}
              type="button"
              aria-pressed={active}
              onClick={() => setCategoryFilter(active ? 'all' : cell.key)}
              className={`px-2 py-1.5 text-left transition-colors cursor-pointer ${
                idx % 3 !== 2 ? 'border-r border-[var(--border-subtle)]' : ''
              } ${idx < 3 ? 'border-b border-[var(--border-subtle)]' : ''} ${
                active ? 'bg-sky-50/90' : 'hover:bg-white/70'
              }`}
              title={`Filter audit checklist by ${cell.label}`}
            >
              <div className="flex items-center justify-between gap-1 text-[10px] text-[var(--text-muted)]">
                <span className="truncate">{cell.label}</span>
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
              </div>
              <div className="text-[10.5px] font-mono-telemetry font-bold text-[var(--text-primary)] mt-0.5 truncate">
                {cell.metric}
              </div>
            </button>
          );
        })}
      </div>

      {/* Compact NHV Volumetric Allocation Bar */}
      <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] bg-white/40 space-y-1">
        <div className="flex items-center justify-between text-[10px]">
          <span className="text-[var(--text-secondary)] font-medium">
            NHV ({mission.crewSize} crew • {mission.durationDays}d)
          </span>
          <span
            className={`font-mono-telemetry font-semibold ${
              report.nhvPerCrewM3 >= report.requiredNhvPerCrewM3
                ? 'text-emerald-700'
                : 'text-rose-700'
            }`}
          >
            {report.nhvPerCrewM3} / {report.requiredNhvPerCrewM3}m³
          </span>
        </div>
        <div
          className="w-full h-1.5 rounded-full bg-slate-200/80 overflow-hidden flex"
          title={`NHV ${nhvPct.toFixed(0)}% • Equip ${equipPct.toFixed(0)}% • Struct ${structPct.toFixed(0)}% • Dead ${deadPct.toFixed(0)}%`}
        >
          <div style={{ width: `${nhvPct}%` }} className="bg-sky-500 h-full" />
          <div style={{ width: `${equipPct}%` }} className="bg-violet-400 h-full" />
          <div style={{ width: `${structPct}%` }} className="bg-slate-400 h-full" />
          <div style={{ width: `${deadPct}%` }} className="bg-slate-300 h-full" />
        </div>
      </div>

      {/* Checklist Subheader + Severity Filter (All | Issues | Pass) + Audit Sheet */}
      <div className="px-2.5 py-1.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-1 text-[10.5px] text-[var(--text-muted)] bg-white/60">
        <div className="flex items-center bg-[var(--surface-elevated)] border border-[var(--border-subtle)] rounded-md p-0.5 gap-0.5">
          {(
            [
              { id: 'all', label: `All (${report.violations.length})` },
              {
                id: 'issues',
                label: `Issues (${report.criticalCount + report.warningCount})`,
              },
              { id: 'pass', label: `Pass (${report.passCount})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setSeverityFilter(f.id)}
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer transition-colors ${
                severityFilter === f.id
                  ? 'bg-white text-[var(--text-primary)] shadow-xs font-semibold'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {categoryFilter !== 'all' ? (
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className="text-sky-700 hover:underline font-medium cursor-pointer"
          >
            Reset
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setAuditModalOpen(true)}
            title="Open Full NASA-STD-3001 Audit Report Sheet"
            className="inline-flex items-center gap-0.5 text-[10px] text-sky-700 hover:text-sky-900 font-medium cursor-pointer"
          >
            <FileCheck2 className="w-3 h-3" />
            <span>Sheet</span>
          </button>
        )}
      </div>

      {/* Scannable 1-Line Expandable NASA-STD-3001 Audit Rows (Rule + Instruction + Apply Fix) */}
      <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]/75">
        {filteredViolations.map((v) => {
          const isJustFixedCard = Boolean(
            lastRuleFix &&
              (v.id === lastRuleFix.ruleId ||
                v.ruleCode === lastRuleFix.ruleCode ||
                (v.severity === 'PASS' && v.category === lastRuleFix.category))
          );
          const isExpanded =
            expandedRuleId === v.id || (expandedRuleId === '__just_fixed__' && isJustFixedCard);
          const isCrit = v.severity === 'CRITICAL';
          const isWarn = v.severity === 'WARNING';

          const rowTone = isCrit
            ? 'bg-rose-50/55 hover:bg-rose-50'
            : isWarn
              ? 'bg-amber-50/45 hover:bg-amber-50/85'
              : isJustFixedCard
                ? 'bg-emerald-50/60 hover:bg-emerald-50'
                : 'hover:bg-[var(--surface-elevated)]/70';

          const metricTone = isCrit
            ? 'text-rose-700 font-semibold'
            : isWarn
              ? 'text-amber-800 font-semibold'
              : 'text-emerald-700';

          return (
            <div key={v.id} data-rule-id={v.id} className={`transition-colors ${rowTone}`}>
              <button
                type="button"
                aria-expanded={isExpanded}
                onClick={() => {
                  setExpandedRuleId(isExpanded ? null : v.id);
                  if (v.affectedZoneIds.length > 0) {
                    highlightZones(v.affectedZoneIds, false);
                  }
                }}
                className="w-full px-2.5 py-2 flex items-center justify-between gap-1.5 text-left cursor-pointer"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {isCrit ? (
                    <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  ) : isWarn ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  )}
                  <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                    {v.title}
                  </span>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <span className={`text-[10px] font-mono-telemetry ${metricTone}`}>
                    {v.metric}
                  </span>
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  )}
                </div>
              </button>

              {isExpanded && (
                <div className="px-2.5 pb-2.5 pt-1.5 space-y-2 text-[11px] border-t border-[var(--border-subtle)]/60 bg-white/80">
                  {/* 1. Structured Rule Telemetry Block */}
                  <div className="rounded-md bg-[var(--surface-elevated)] border border-[var(--border-subtle)] p-2 space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        Rule
                      </span>
                      <span className="text-[10px] font-mono-telemetry font-semibold text-slate-700">
                        {v.ruleCode}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <span className="text-[var(--text-muted)]">Required:</span>
                      <span className="font-mono-telemetry font-medium text-[var(--text-primary)] text-right">
                        {v.requiredThreshold}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <span className="text-[var(--text-muted)]">Measured:</span>
                      <span className={`font-mono-telemetry text-right ${metricTone}`}>
                        {v.measuredValue}
                      </span>
                    </div>
                  </div>

                  {/* 2. Clear Actionable Instruction */}
                  <div className="space-y-0.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      Instruction
                    </div>
                    <p className="text-[var(--text-primary)] leading-snug text-pretty">
                      {v.recommendation}
                    </p>
                    <p className="text-[10.5px] text-[var(--text-muted)] leading-snug text-pretty">
                      {v.detail}
                    </p>
                  </div>

                  {/* 3. Primary "Apply Fix" + Prominent "← Back (Undo Fix)" */}
                  <div className="pt-0.5 space-y-1.5">
                    {v.severity !== 'PASS' && (
                      <button
                        type="button"
                        onClick={() => {
                          applyRuleFix(v.id);
                          setExpandedRuleId('__just_fixed__');
                        }}
                        className="w-full py-1.5 px-2.5 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                      >
                        <Wrench className="w-3 h-3" />
                        <span>Apply Fix</span>
                      </button>
                    )}

                    {isJustFixedCard && lastRuleFix && (
                      <button
                        type="button"
                        onClick={() => {
                          const prevRuleId = lastRuleFix.ruleId;
                          undoRuleFix();
                          setExpandedRuleId(prevRuleId);
                        }}
                        className="w-full py-1.5 px-2.5 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      >
                        <span>← Back (Undo Fix)</span>
                      </button>
                    )}

                    {v.affectedZoneIds.length > 0 && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => highlightZones(v.affectedZoneIds, true)}
                          className="text-[10.5px] text-sky-700 hover:underline font-medium cursor-pointer"
                        >
                          Focus on canvas →
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
        </>
      )}
    </aside>
  );
};
