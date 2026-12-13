import React, { useEffect, useState } from 'react';
import { Maximize2, PanelRightClose, PanelRightOpen, RotateCcw, Sparkles, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { formatEgressTransition } from '../engine/egressSummary';
import { groupLayoutChecks } from '../engine/layoutCheckGroups';
import { RuleViolation } from '../types/habitat';
import { useHabitatStore } from '../store/habitatStore';
import { AiCopilotPanel } from './AiCopilotPanel';

function CheckCount({ checks }: { checks: RuleViolation[] }) {
  const critical = checks.filter((check) => check.severity === 'CRITICAL').length;
  const warning = checks.filter((check) => check.severity === 'WARNING').length;
  return (
    <span className={`text-[11px] font-medium ${critical ? 'text-rose-800' : warning ? 'text-amber-800' : 'text-slate-600'}`}>
      {critical || warning
        ? [critical && `${critical} critical`, warning && `${warning} warning`].filter(Boolean).join(' · ')
        : checks.length ? 'Clear' : 'No findings'}
    </span>
  );
}

export const EngineeringInspector: React.FC<{ isMobileDrawer?: boolean }> = ({ isMobileDrawer = false }) => {
  const {
    mission,
    report,
    lastOptimization,
    lastRuleFix,
    rightSidebarCollapsed,
    rightPanelTab,
    setRightPanelTab,
    toggleRightSidebar,
    setMobileDrawer,
    highlightZones,
    applyRuleFix,
    undoRuleFix,
    runAutoOptimize,
    expandHullAndOptimize,
    revertOptimization,
    dismissOptimization,
  } = useHabitatStore(
    useShallow((s) => ({
      mission: s.mission,
      report: s.report,
      lastOptimization: s.lastOptimization,
      lastRuleFix: s.lastRuleFix,
      rightSidebarCollapsed: s.rightSidebarCollapsed,
      rightPanelTab: s.rightPanelTab,
      setRightPanelTab: s.setRightPanelTab,
      toggleRightSidebar: s.toggleRightSidebar,
      setMobileDrawer: s.setMobileDrawer,
      highlightZones: s.highlightZones,
      applyRuleFix: s.applyRuleFix,
      undoRuleFix: s.undoRuleFix,
      runAutoOptimize: s.runAutoOptimize,
      expandHullAndOptimize: s.expandHullAndOptimize,
      revertOptimization: s.revertOptimization,
      dismissOptimization: s.dismissOptimization,
    }))
  );

  const [expandedRule, setExpandedRule] = useState<string | null>(null);
  const [hasOpenedCopilot, setHasOpenedCopilot] = useState(rightPanelTab === 'copilot');
  const { primary, additional } = groupLayoutChecks(report);
  const additionalHasCritical = additional.some((check) => check.severity === 'CRITICAL');
  const [additionalOpen, setAdditionalOpen] = useState(additionalHasCritical);

  useEffect(() => {
    if (rightPanelTab === 'copilot') {
      setHasOpenedCopilot(true);
    }
  }, [rightPanelTab]);

  useEffect(() => {
    if (additionalHasCritical) {
      setAdditionalOpen(true);
    }
  }, [additionalHasCritical, mission.crewSize, mission.durationDays]);

  const egressTransition = lastOptimization
    ? formatEgressTransition(
        {
          assessed:
            lastOptimization.beforeEgressAssessed ??
            lastOptimization.beforeEgressReachable !== undefined,
          reachable: lastOptimization.beforeEgressReachable ?? null,
          distanceM: lastOptimization.beforeWorstEgressM,
        },
        {
          assessed:
            lastOptimization.afterEgressAssessed ??
            lastOptimization.afterEgressReachable !== undefined,
          reachable: lastOptimization.afterEgressReachable ?? null,
          distanceM: lastOptimization.afterWorstEgressM,
        }
      )
    : null;

  const summaryTone =
    egressTransition?.afterState === 'blocked'
      ? {
          box: 'border-rose-200 bg-rose-50/90',
          heading: 'text-rose-900',
          score: 'text-rose-900',
          close: 'text-rose-700 hover:text-rose-950',
        }
      : lastOptimization &&
          (lastOptimization.afterCritical > 0 || egressTransition?.tone === 'warning')
        ? {
            box: 'border-amber-200 bg-amber-50/90',
            heading: 'text-amber-950',
            score: 'text-amber-900',
            close: 'text-amber-700 hover:text-amber-950',
          }
        : lastOptimization &&
            (lastOptimization.afterScore > lastOptimization.beforeScore ||
              (lastOptimization.addedZonesCount ?? 0) > 0 ||
              egressTransition?.tone === 'success')
          ? {
              box: 'border-emerald-200 bg-emerald-50/90',
              heading: 'text-emerald-900',
              score: 'text-emerald-800',
              close: 'text-emerald-700 hover:text-emerald-950',
            }
          : {
              box: 'border-slate-200 bg-slate-50/90',
              heading: 'text-slate-900',
              score: 'text-slate-800',
              close: 'text-slate-600 hover:text-slate-950',
            };

  const egressLineClass =
    egressTransition?.tone === 'danger'
      ? 'font-mono-telemetry text-[10px] font-semibold text-rose-800'
      : egressTransition?.tone === 'warning'
        ? 'font-mono-telemetry text-[10px] font-medium text-amber-900'
        : egressTransition?.tone === 'success'
          ? 'font-mono-telemetry text-[10px] text-emerald-700'
          : 'font-mono-telemetry text-[10px] text-slate-700';

  const showOnCanvas = (ids: string[]) => {
    highlightZones(ids, true);
    if (isMobileDrawer) setMobileDrawer('none');
  };

  const renderCheck = (check: RuleViolation) => {
    const expanded = expandedRule === check.id;
    return (
      <div key={check.id} data-rule-id={check.id} className="border-t border-slate-100">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => {
            setExpandedRule(expanded ? null : check.id);
            if (!expanded && check.affectedZoneIds.length) highlightZones(check.affectedZoneIds, true);
          }}
          className="block w-full space-y-1 px-2 py-2 text-left text-xs hover:bg-sky-50 focus-visible:outline-sky-600 cursor-pointer"
        >
          <span className="block font-medium">{check.title}</span>
          <span className={`block text-[11px] ${check.severity === 'CRITICAL' ? 'text-rose-800' : check.severity === 'WARNING' ? 'text-amber-800' : 'text-emerald-800'}`}>
            {check.severity === 'PASS' ? 'Pass' : check.severity === 'CRITICAL' ? 'Critical' : 'Warning'} · {check.metric}
          </span>
        </button>
        {expanded && (
          <div className="space-y-2 bg-slate-50 px-2 py-2 text-xs leading-relaxed">
            <p>{check.detail}</p>
            <dl className="space-y-1 text-[11px] text-slate-700">
              <div><dt className="inline font-semibold">Rule </dt><dd className="inline">{check.ruleCode}</dd></div>
              <div><dt className="inline font-semibold">Target </dt><dd className="inline">{check.requiredThreshold}</dd></div>
              <div><dt className="inline font-semibold">Measured </dt><dd className="inline">{check.measuredValue}</dd></div>
            </dl>
            {check.severity !== 'PASS' && (
              <>
                <p><strong>Suggested improvement</strong> {check.recommendation}</p>
                <button type="button" onClick={() => applyRuleFix(check.id)}
                  className="rounded bg-sky-700 px-2 py-1.5 font-semibold text-white hover:bg-sky-800 cursor-pointer">Apply rule fix</button>
              </>
            )}
            {check.affectedZoneIds.length > 0 && (
              <button type="button" onClick={() => showOnCanvas(check.affectedZoneIds)}
                className="block rounded px-1 py-1 font-semibold text-sky-800 hover:bg-sky-100 cursor-pointer">
                Show affected zones
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  if (!isMobileDrawer && rightSidebarCollapsed) {
    return (
      <aside className="frosted-bar flex h-full w-10 shrink-0 flex-col items-center gap-2 border-l border-slate-200 pt-2">
        <button type="button" aria-label="Expand layout checks" onClick={toggleRightSidebar} className="rounded p-1 hover:bg-sky-50 cursor-pointer">
          <PanelRightOpen className="h-4 w-4" />
        </button>
        <span
          className="text-xs font-bold"
          title={`Modeled layout score: ${report.score} / 100`}
          aria-label={`Modeled layout score ${report.score} of 100`}
        >
          {report.score}
        </span>
      </aside>
    );
  }

  const renderGroupChecks = (checks: RuleViolation[]) => {
    if (!checks.length) {
      return <p className="px-2 pb-2 text-xs text-slate-600">No modeled conflicts for the current layout.</p>;
    }
    const critical = checks.filter((c) => c.severity === 'CRITICAL');
    const warnings = checks.filter((c) => c.severity === 'WARNING');
    const passing = checks.filter((c) => c.severity === 'PASS');

    const warningBuckets = new Map<string, RuleViolation[]>();
    for (const warn of warnings) {
      const existing = warningBuckets.get(warn.ruleCode);
      if (existing) existing.push(warn);
      else warningBuckets.set(warn.ruleCode, [warn]);
    }

    return (
      <>
        {critical.map(renderCheck)}
        {[...warningBuckets.entries()].map(([ruleCode, list]) =>
          list.length > 1 ? (
            <details key={`warn-group-${ruleCode}`} className="border-t border-slate-100 bg-amber-50/40">
              <summary className="cursor-pointer px-2 py-2 text-xs font-medium text-amber-950 hover:bg-amber-50 focus-visible:outline-sky-600">
                <span>{list.length} warnings · {ruleCode}</span>
                <span className="mt-0.5 block pl-3 text-[11px] font-normal text-amber-800">
                  Expand to inspect each conflict individually
                </span>
              </summary>
              <div className="pl-1.5">{list.map(renderCheck)}</div>
            </details>
          ) : (
            renderCheck(list[0])
          )
        )}
        {passing.map(renderCheck)}
      </>
    );
  };

  return (
    <aside aria-label="Layout assessment" className={`flex h-full min-h-0 shrink-0 flex-col overflow-hidden border-l border-[var(--border-subtle)] ${isMobileDrawer ? 'w-80 max-w-[90vw] bg-white' : 'w-[300px] frosted-bar xl:w-[320px]'}`}>
      <header className="shrink-0 space-y-2 border-b border-[var(--border-subtle)] p-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold">Modeled layout score</h2>
            <div className="text-xl font-bold leading-tight font-mono-telemetry">{report.score}<span className="text-sm font-normal text-slate-600"> / 100</span></div>
          </div>
          <button type="button" aria-label={isMobileDrawer ? 'Close layout checks' : 'Collapse layout checks'}
            onClick={isMobileDrawer ? () => setMobileDrawer('none') : toggleRightSidebar}
            className="rounded p-1 text-slate-700 hover:bg-sky-50 cursor-pointer">
            {isMobileDrawer ? <X className="h-4 w-4" /> : <PanelRightClose className="h-4 w-4" />}
          </button>
        </div>
        <CheckCount checks={report.violations} />
        <div role="group" aria-label="Assessment view" className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 text-xs">
          <button type="button" aria-pressed={rightPanelTab === 'audit'} onClick={() => setRightPanelTab('audit')}
            className={`rounded-md px-1.5 py-1.5 cursor-pointer ${rightPanelTab === 'audit' ? 'bg-white font-semibold shadow-xs' : 'hover:bg-white/60'}`}>Checks</button>
          <button type="button" aria-pressed={rightPanelTab === 'copilot'} onClick={() => setRightPanelTab('copilot')}
            className={`rounded-md px-1.5 py-1.5 cursor-pointer ${rightPanelTab === 'copilot' ? 'bg-sky-700 font-semibold text-white' : 'hover:bg-white/60'}`}>Improve layout</button>
        </div>
      </header>

      {hasOpenedCopilot && (
        <div className={rightPanelTab === 'copilot' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          <AiCopilotPanel />
        </div>
      )}
      {rightPanelTab === 'audit' && (
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-3">
          <button
            type="button"
            onClick={runAutoOptimize}
            className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-sky-700 px-3 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky-800 active:bg-sky-900 focus-visible:outline-sky-600"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Auto-Optimize</span>
          </button>

          {lastOptimization && egressTransition && (
            <div
              role="status"
              className={`space-y-1.5 rounded-lg border p-2 text-[11px] ${summaryTone.box}`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className={`font-semibold ${summaryTone.heading}`}>
                  {lastOptimization.applied === false
                    ? 'No better layout found within current constraints'
                    : `Optimized in ${lastOptimization.elapsedMs}ms`}
                </span>
                <button
                  type="button"
                  aria-label="Dismiss Optimization Summary"
                  onClick={dismissOptimization}
                  className={`cursor-pointer ${summaryTone.close}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className={`flex items-center justify-between gap-2 font-mono-telemetry ${summaryTone.score}`}>
                <span>
                  Modeled layout score: {lastOptimization.beforeScore} → <strong>{lastOptimization.afterScore}</strong> / 100
                </span>
                <span className="shrink-0">
                  {(lastOptimization.addedZonesCount ?? 0) > 0
                    ? `+${lastOptimization.addedZonesCount} zone${lastOptimization.addedZonesCount === 1 ? '' : 's'} · Fixed ${lastOptimization.violationsFixed}`
                    : `Fixed ${lastOptimization.violationsFixed}`}
                </span>
              </div>
              <div className={egressLineClass}>
                {egressTransition.label} ({lastOptimization.iterations} search iterations)
              </div>

              {lastOptimization.hullCapacityNotice && (
                <div className="space-y-1.5 rounded border border-amber-200 bg-white/80 p-1.5 text-[11px] text-amber-950">
                  <p className="leading-snug">{lastOptimization.hullCapacityNotice}</p>
                  <button
                    type="button"
                    onClick={expandHullAndOptimize}
                    className="inline-flex w-full cursor-pointer items-center justify-center gap-1 rounded bg-sky-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-sky-800"
                  >
                    <Maximize2 className="h-3 w-3" />
                    <span>Expand hull for {mission.crewSize} crew &amp; optimize</span>
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between pt-0.5">
                <button
                  type="button"
                  disabled={lastOptimization.applied === false}
                  onClick={revertOptimization}
                  className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-sky-700 hover:text-sky-900"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Undo</span>
                </button>
                {mission.hull.decks > 1 && (
                  <span className={`font-mono-telemetry text-[10px] ${summaryTone.score}`}>
                    {mission.hull.decks} Decks Preserved
                  </span>
                )}
              </div>
            </div>
          )}

          {lastRuleFix && (
            <div role="status" className="rounded-lg bg-amber-50 p-2 text-xs">
              {lastRuleFix.actionTaken}
              <button type="button" onClick={undoRuleFix} className="ml-2 font-semibold text-sky-900 underline cursor-pointer">Undo fix</button>
            </div>
          )}
          {primary.map((group) => {
            const hasCritical = group.checks.some((check) => check.severity === 'CRITICAL');
            return (
              <details
                key={group.id}
                className={`overflow-hidden rounded-lg border bg-white ${
                  hasCritical ? 'border-rose-300' : 'border-[var(--border-subtle)]'
                }`}
              >
                <summary className="cursor-pointer px-2 py-2 text-xs focus-visible:outline-sky-600">
                  <span className="font-semibold">{group.label}</span>
                  <div className="mt-1 flex flex-wrap justify-between gap-1 pl-3 text-[11px] text-slate-600">
                    {group.metric && <span>{group.metric}</span>}
                    <CheckCount checks={group.checks} />
                  </div>
                </summary>
                {renderGroupChecks(group.checks)}
              </details>
            );
          })}
          <details
            open={additionalOpen}
            onToggle={(event) => setAdditionalOpen(event.currentTarget.open)}
            className={`overflow-hidden rounded-lg border bg-white ${
              additionalHasCritical ? 'border-rose-300' : 'border-[var(--border-subtle)]'
            }`}
          >
            <summary className="cursor-pointer px-2 py-2 text-xs font-semibold focus-visible:outline-sky-600">
              Additional modeled checks
              <div className="mt-1 pl-3"><CheckCount checks={additional} /></div>
            </summary>
            {additional.map(renderCheck)}
          </details>
          <details className="text-xs text-slate-700">
            <summary className="cursor-pointer rounded py-2 font-semibold focus-visible:outline-sky-600">How the score works</summary>
            <p className="leading-relaxed">Weighted layout findings cover volume, geometry, zone separation, noise, crew support, egress, orientation, airflow, and lighting. The model can credit water-wall shielding. Resource adequacy is assessed separately. The score is a design assessment and does not certify flight readiness.</p>
          </details>
        </div>
      )}
    </aside>
  );
};
