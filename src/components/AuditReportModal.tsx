import React, { useMemo, useState } from 'react';
import { Check, Download, FileCode2, FileText, Printer, ShieldCheck, X } from 'lucide-react';
import { NON_CERTIFICATION_NOTICE } from '../data/engineeringReferences';
import {
  HULL_MATERIALS,
  INTERIOR_MATERIALS,
  SHIELDING_MATERIALS,
} from '../data/materialCatalog';
import { useHabitatStore } from '../store/habitatStore';
import {
  buildAuditJsonPayload,
  downloadAuditHtml,
  downloadAuditJson,
  printAuditSheet,
} from '../utils/exportReport';

export const AuditReportModal: React.FC = () => {
  const {
    auditModalOpen,
    setAuditModalOpen,
    mission,
    zones,
    report,
    weather,
    stormStress,
    snapshots,
  } = useHabitatStore();

  const [downloadedTag, setDownloadedTag] = useState<string | null>(null);

  const payload = useMemo(
    () => buildAuditJsonPayload(mission, zones, report, weather, stormStress, snapshots),
    [mission, zones, report, weather, stormStress, snapshots]
  );

  if (!auditModalOpen) return null;

  const markDownload = (tag: string, fn: () => void) => {
    fn();
    setDownloadedTag(tag);
    setTimeout(() => setDownloadedTag(null), 2000);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="NASA-STD-3001 Engineering Verification Report"
      className="fixed inset-0 z-50 bg-slate-900/35 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => setAuditModalOpen(false)}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] bg-white border border-[var(--border-subtle)] rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-[var(--surface-elevated)]/80 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-sky-700 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                NASA-STD-3001 Compliance &amp; Trade-Study Audit Sheet
              </h2>
              <p className="text-[11px] font-mono-telemetry text-[var(--text-secondary)]">
                {mission.name} • {mission.crewSize} Crew • {mission.durationDays}d •{' '}
                {mission.gravity}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close Audit Modal"
            onClick={() => setAuditModalOpen(false)}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Verification Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Non-Certification Disclaimer + Resource Adequacy Separation Banner */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-slate-50 p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-[var(--text-secondary)]">{NON_CERTIFICATION_NOTICE}</span>
            <span className="px-2 py-0.5 rounded-full border border-[var(--border-subtle)] bg-white font-mono-telemetry text-[10.5px] font-semibold text-slate-800">
              Resource Adequacy:{' '}
              {report.resources.status === 'not_assessed'
                ? 'Not Assessed'
                : `${report.resources.modeledSupportedDays}/${report.resources.missionDays}d (${report.resources.status.replace('_', ' ')})`}
            </span>
          </div>

          {/* Executive Hairline Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 border border-[var(--border-subtle)] rounded-xl bg-[var(--surface-elevated)]/45 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-subtle)]">
            <div className="p-3">
              <div className="text-[10px] uppercase text-[var(--text-muted)]">Modeled Design Score</div>
              <div className="text-lg font-bold font-mono-telemetry text-sky-800 mt-0.5">
                {report.score} / 100
              </div>
              <div className="text-[10px] font-mono-telemetry text-[var(--text-secondary)]">
                {report.criticalCount} CRIT • {report.warningCount} WARN • {report.passCount} PASS
              </div>
            </div>

            <div className="p-3">
              <div className="text-[10px] uppercase text-[var(--text-muted)]">NHV Allocation</div>
              <div className="text-lg font-bold font-mono-telemetry text-[var(--text-primary)] mt-0.5">
                {report.nhvPerCrewM3} m³
              </div>
              <div className="text-[10px] font-mono-telemetry text-[var(--text-secondary)]">
                Target ≥ {report.requiredNhvPerCrewM3} m³/crew
              </div>
            </div>

            <div className="p-3">
              <div className="text-[10px] uppercase text-[var(--text-muted)]">Water-Wall Shield</div>
              <div className="text-lg font-bold font-mono-telemetry text-sky-700 mt-0.5">
                +{report.waterWall.shieldingBonusGcm2} g/cm²
              </div>
              <div className="text-[10px] font-mono-telemetry text-[var(--text-secondary)]">
                Dose cut: {report.waterWall.doseSavedPct}%
              </div>
            </div>

            <div className="p-3">
              <div className="text-[10px] uppercase text-[var(--text-muted)]">
                {report.costBreakdown.configured ? 'Program Cost' : 'Mass & Launch'}
              </div>
              <div className="text-lg font-bold font-mono-telemetry text-emerald-700 mt-0.5">
                $
                {report.costBreakdown.configured
                  ? report.costBreakdown.totalProgramCostM
                  : report.estimatedLaunchCostM}
                M
              </div>
              <div className="text-[10px] font-mono-telemetry text-[var(--text-secondary)]">
                {report.costBreakdown.configured
                  ? `${(report.estimatedMassKg / 1000).toFixed(1)} t • Launch $${report.costBreakdown.launchCostM}M`
                  : `${(report.estimatedMassKg / 1000).toFixed(1)} t total wet+dry`}
              </div>
            </div>
          </div>

          {/* Materials & Parametric BOM (when configured) */}
          {report.costBreakdown.configured && (
            <div className="border border-[var(--border-subtle)] rounded-xl overflow-hidden bg-white">
              <div className="px-3.5 py-2 bg-[var(--surface-elevated)]/70 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-primary)]">
                  Materials &amp; Parametric BOM
                </span>
                <span className="text-[10.5px] font-mono-telemetry text-[var(--text-secondary)]">
                  Launched {report.costBreakdown.totalLaunchedMassKg.toLocaleString()} kg / Dry+Wet{' '}
                  {report.costBreakdown.totalDryAndWetMassKg.toLocaleString()} kg
                </span>
              </div>
              {mission.materials && (
                <div className="px-3.5 py-1.5 bg-slate-50/70 border-b border-[var(--border-subtle)] flex flex-wrap gap-3 text-[11px] text-[var(--text-secondary)]">
                  <span>
                    Shell: <strong className="text-[var(--text-primary)]">{HULL_MATERIALS[mission.materials.hullMaterial]?.shortName}</strong>
                  </span>
                  <span>
                    Interior: <strong className="text-[var(--text-primary)]">{INTERIOR_MATERIALS[mission.materials.interiorMaterial]?.shortName}</strong>
                  </span>
                  <span>
                    Shielding: <strong className="text-[var(--text-primary)]">{SHIELDING_MATERIALS[mission.materials.shieldingMaterial]?.shortName}</strong>
                  </span>
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-3 text-[11px]">
                {report.costBreakdown.items.map((item) => (
                  <div
                    key={item.id}
                    className="px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/35"
                  >
                    <div className="text-[10px] text-[var(--text-muted)] truncate">{item.label}</div>
                    <div className="font-mono-telemetry font-bold text-[var(--text-primary)]">
                      ${item.costM.toFixed(1)}M{' '}
                      <span className="text-[10px] font-normal text-[var(--text-muted)]">
                        ({item.sharePct.toFixed(1)}%)
                      </span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="px-3.5 py-1.5 bg-slate-50 border-t border-[var(--border-subtle)] text-[10px] text-[var(--text-muted)]">
                {report.costBreakdown.basisNotice}
              </div>
            </div>
          )}

          {/* Heritage Rule Matrix */}
          <div className="border border-[var(--border-subtle)] rounded-xl overflow-hidden bg-white">
            <div className="px-3.5 py-2 bg-[var(--surface-elevated)]/70 border-b border-[var(--border-subtle)] font-semibold text-[var(--text-primary)]">
              Standards Verification Matrix ({report.violations.length} Checks)
            </div>
            <div className="divide-y divide-[var(--border-subtle)]/75 max-h-60 overflow-y-auto">
              {report.violations.map((v) => (
                <div key={v.id} className="px-3.5 py-2 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-mono-telemetry font-bold border ${
                          v.severity === 'CRITICAL'
                            ? 'bg-rose-50 text-rose-800 border-rose-200'
                            : v.severity === 'WARNING'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {v.severity}
                      </span>
                      <span className="font-semibold text-[var(--text-primary)]">{v.title}</span>
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 text-pretty">
                      {v.detail}
                    </div>
                  </div>
                  <div className="text-right shrink-0 font-mono-telemetry">
                    <div className="text-[var(--text-primary)] font-semibold">{v.metric}</div>
                    <div className="text-[10px] text-[var(--text-muted)]">{v.ruleCode}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* JSON Schema Preview */}
          <details className="bg-[var(--surface-elevated)]/50 border border-[var(--border-subtle)] rounded-xl p-3">
            <summary className="cursor-pointer font-mono-telemetry text-[11px] text-sky-800 font-medium select-none">
              Inspect Machine-Readable JSON Telemetry Payload ({zones.length} modules)
            </summary>
            <pre className="mt-2 text-[10px] font-mono-telemetry text-[var(--text-secondary)] overflow-x-auto max-h-44 p-2.5 bg-white rounded-lg border border-[var(--border-subtle)]">
              {JSON.stringify(payload, null, 2)}
            </pre>
          </details>
        </div>

        {/* Export Footer Actions */}
        <div className="px-5 py-3 bg-[var(--surface-elevated)]/80 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-[var(--text-secondary)]">
            Includes NHV, A* Egress, Acoustics, IMV CO₂, 0g Orientation &amp; GOES SPE Dose
          </span>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => markDownload('json', () => downloadAuditJson(payload))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] text-[var(--text-primary)] text-xs font-medium cursor-pointer transition-colors"
            >
              {downloadedTag === 'json' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <FileCode2 className="w-3.5 h-3.5 text-sky-700" />
              )}
              <span>Download JSON</span>
            </button>

            <button
              type="button"
              onClick={() => markDownload('html', () => downloadAuditHtml(payload))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] text-[var(--text-primary)] text-xs font-medium cursor-pointer transition-colors"
            >
              {downloadedTag === 'html' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <FileText className="w-3.5 h-3.5 text-sky-700" />
              )}
              <span>Download HTML</span>
            </button>

            <button
              type="button"
              onClick={() => markDownload('print', () => printAuditSheet(payload))}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              {downloadedTag === 'print' ? (
                <Download className="w-3.5 h-3.5" />
              ) : (
                <Printer className="w-3.5 h-3.5" />
              )}
              <span>Print / Save PDF</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
