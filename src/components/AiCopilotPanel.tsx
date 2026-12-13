import { useEffect, useRef, useState } from 'react';
import { RotateCcw, Sparkles } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { ZONE_CATALOG } from '../data/zoneCatalog';
import { RECORDED_SYNTHETIC_BENCHMARK } from '../data/engineeringReferences';
import {
  buildHabitatFromNaturalSpec,
  buildHybridOptimizationProposal,
  computeZoneChangesDiff,
  diffViolations,
  generateDeterministicSafetyFindings,
  NON_CERTIFICATION_DISCLAIMER,
  sizeCopilotResources,
  validateActionBatch,
  validateAndSimulateAiAction,
  verifyAiHardConstraints,
} from '../engine/aiActionValidator';
import { evaluateHabitat } from '../engine/ruleEngine';
import { egressEndpointFromReport, formatEgressTransition } from '../engine/egressSummary';
import {
  askHabitatCopilot,
  generateHabitatFromNaturalLanguage,
  runAiHybridOptimize,
  runAiSafetyAnalysis,
} from '../services/aiClient';
import { useHabitatStore } from '../store/habitatStore';
import { AiFinding, AiProposalCandidate, CopilotMessage, ValidatedAiAction } from '../types/ai';
import { GravityRegime, MissionConfig, ZoneNode } from '../types/habitat';
import { Floorplan2D } from './Floorplan2D';

const primaryButton = 'rounded-md bg-sky-700 px-2.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 focus-visible:outline-sky-600 disabled:opacity-50';
const quietButton = 'rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold hover:bg-sky-50 focus-visible:outline-sky-600 disabled:opacity-50';
const field = 'w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs focus-visible:outline-sky-600';

const budgetCurrency = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const tools = [
  { key: 'optimize', label: 'Optimize' },
  { key: 'safety', label: 'Safety review' },
  { key: 'chat', label: 'Ask AI' },
  { key: 'generate', label: 'Generate' },
] as const;

function ProposalPreview({ proposal, stale, onAccept, onReject }: {
  proposal: AiProposalCandidate;
  stale: boolean;
  onAccept: () => void;
  onReject: () => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const [deck, setDeck] = useState(proposal.changes[0]?.after.deck ?? 0);
  useEffect(() => {
    title.current?.focus();
  }, []);

  const egressTransition = formatEgressTransition(
    egressEndpointFromReport(proposal.beforeReport.egress),
    egressEndpointFromReport(proposal.afterReport.egress)
  );
  const egressCls =
    egressTransition.tone === 'danger'
      ? 'text-rose-800'
      : egressTransition.tone === 'warning'
        ? 'text-amber-900'
        : egressTransition.tone === 'success'
          ? 'text-emerald-800'
          : 'text-slate-700';

  return (
    <section aria-label="Proposed layout preview" className="space-y-2 rounded-lg border border-sky-300 bg-white p-2.5">
      <h3 ref={title} tabIndex={-1} className="text-sm font-semibold">Preview {proposal.title.toLowerCase()}</h3>
      <p>{proposal.strategySummary}</p>
      <p className="font-semibold" aria-label="Score comparison">
        Modeled layout score {proposal.beforeReport.score} → {proposal.afterReport.score} / 100
        <span className="block font-normal text-slate-600">{proposal.afterReport.criticalCount} critical · {proposal.afterReport.warningCount} warnings in proposal</span>
        <span className={`block font-normal ${egressCls}`}>{egressTransition.label}</span>
      </p>
      {proposal.afterMission.hull.decks > 1 && (
        <label className="flex items-center gap-2">
          Preview deck
          <select value={deck} className={quietButton} onChange={(event) => setDeck(Number(event.currentTarget.value))}>
            {Array.from({ length: proposal.afterMission.hull.decks }, (_, index) => (
              <option value={index} key={index}>Deck {index + 1}</option>
            ))}
          </select>
        </label>
      )}
      <div className="relative h-40 overflow-hidden rounded-lg border border-slate-200 bg-[var(--surface-canvas)]">
        <Floorplan2D missionOverride={proposal.afterMission} zonesOverride={proposal.afterZones}
          reportOverride={proposal.afterReport} deckOverride={deck} compact readonly />
      </div>
      {proposal.resourceImpactSummary && <p>{proposal.resourceImpactSummary}</p>}
      {proposal.changes.length > 0 && (
        <details>
          <summary className="cursor-pointer font-semibold">Zone changes ({proposal.changes.length})</summary>
          <ul className="space-y-1 pt-1">
            {proposal.changes.map((change) => (
              <li key={change.zoneId}>
                {change.label} · {change.changeType.replace('_', ' ')} · Deck {change.after.deck + 1}
              </li>
            ))}
          </ul>
        </details>
      )}
      {(proposal.hardConstraintChecks || proposal.acceptedActions || proposal.rejectedActions || proposal.usage) && (
        <details className="text-slate-700">
          <summary className="cursor-pointer font-semibold">Validation details</summary>
          <ul className="space-y-1 pt-1">
            {proposal.hardConstraintChecks?.map((check) => <li key={check.name}>{check.name} · {check.detail}</li>)}
            {proposal.acceptedActions?.map((action, index) => <li key={`ok-${index}`}>Accepted · {action.actionSummary}</li>)}
            {proposal.rejectedActions?.map((action, index) => <li key={`reject-${index}`}>Rejected · {action.rejectionReason ?? action.actionSummary}</li>)}
            {proposal.sourceBackedNotes?.map((note) => <li key={note}>Modeled · {note}</li>)}
            {proposal.aiAdviceNotes?.map((note) => <li key={note}>AI advice · {note}</li>)}
            {proposal.deterministicBaseline && <li>Local baseline score {proposal.deterministicBaseline.score}/100</li>}
            {proposal.usage && <li>Model {proposal.usage.model} · {proposal.usage.latencyMs} ms</li>}
          </ul>
        </details>
      )}
      {stale && <p role="status" className="text-amber-900">The layout changed after this preview. Reject it and run the tool again.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={stale} onClick={onAccept} className={primaryButton}>Accept changes</button>
        <button type="button" onClick={onReject} className={quietButton}>Reject</button>
      </div>
    </section>
  );
}

export function AiCopilotPanel() {
  const store = useHabitatStore(
    useShallow((s) => ({
      mission: s.mission,
      zones: s.zones,
      report: s.report,
      activeDeck: s.activeDeck,
      aiStatus: s.aiStatus,
      lastRuleFix: s.lastRuleFix,
      lastOptimization: s.lastOptimization,
      highlightZones: s.highlightZones,
      undoRuleFix: s.undoRuleFix,
      acceptAiProposal: s.acceptAiProposal,
      setRightPanelTab: s.setRightPanelTab,
      refreshAiStatus: s.refreshAiStatus,
      runAutoOptimize: s.runAutoOptimize,
      revertOptimization: s.revertOptimization,
      expandHullAndOptimize: s.expandHullAndOptimize,
    }))
  );
  const { mission, zones, report, activeDeck, aiStatus } = store;
  const isLiveReady = Boolean(aiStatus?.backendReachable && aiStatus.adaptionConfigured);
  const [mode, setMode] = useState<(typeof tools)[number]['key']>('optimize');
  const [pending, setPending] = useState<AiProposalCandidate | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [goal, setGoal] = useState('');
  const [includeResources, setIncludeResources] = useState(false);
  const [findings, setFindings] = useState<{ mission: MissionConfig; zones: ZoneNode[]; notes: AiFinding[] }>();
  const [chat, setChat] = useState<CopilotMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [prompt, setPrompt] = useState('');
  const [questions, setQuestions] = useState<string[]>([]);
  const [clarify, setClarify] = useState({ crewSize: 4, durationDays: 180, gravity: '0g' as GravityRegime, decks: 2 });

  const isCurrent = () => {
    const current = useHabitatStore.getState();
    return current.mission === mission && current.zones === zones;
  };
  const stale = pending !== null && (pending.beforeMission !== mission || pending.beforeZones !== zones);

  const run = async (task: () => void | Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      // Let the progress state paint before local layout evaluation.
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      await task();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The operation could not complete.');
    } finally {
      setBusy(false);
    }
  };

  const stage = (
    title: string, strategySummary: string, afterMission: MissionConfig, afterZones: ZoneNode[],
    details?: Partial<AiProposalCandidate>
  ) => {
    if (!isCurrent()) {
      setNotice('The layout changed while the tool was running. Run it again on the current layout.');
      return;
    }
    const afterReport = evaluateHabitat(afterMission, afterZones);
    setPending({
      ...details,
      id: `studio-preview-${Date.now()}`,
      title,
      strategySummary,
      beforeMission: mission,
      beforeZones: zones,
      beforeReport: report,
      afterMission,
      afterZones,
      afterReport,
      reasons: details?.reasons ?? [strategySummary],
      changes: computeZoneChangesDiff(zones, afterZones),
      ...diffViolations(report.violations, afterReport.violations),
      aiGuidedActionsApplied: details?.aiGuidedActionsApplied ?? 0,
      aiGuidedActionsRejected: details?.aiGuidedActionsRejected ?? 0,
      disclaimer: NON_CERTIFICATION_DISCLAIMER,
    });
  };

  const previewAction = (action: ValidatedAiAction) => {
    const verified = validateAndSimulateAiAction(mission, zones, action.action, activeDeck);
    if (!verified.valid || !verified.previewMission || !verified.previewZones) {
      setNotice(verified.rejectionReason ?? 'This action cannot be applied to the current layout.');
      return;
    }
    stage('suggested edit', verified.actionSummary, verified.previewMission, verified.previewZones);
  };

  const optimize = (withAi: boolean) => run(async () => {
    let proposal: AiProposalCandidate | undefined;
    if (withAi) {
      try {
        proposal = (await runAiHybridOptimize({ mission, zones, activeDeck, goal: goal.trim() || undefined })).proposal;
      } catch {
        setNotice('AI-assisted optimization was unavailable. This preview uses the local optimizer.');
      }
    }
    proposal ??= buildHybridOptimizationProposal(mission, zones, [], activeDeck);
    const afterZones = proposal.afterZones;
    const layoutReport = evaluateHabitat(proposal.afterMission, afterZones);
    const validation = verifyAiHardConstraints(mission, zones, proposal.afterMission, afterZones, report, layoutReport, true);
    if (!validation.passed) {
      setNotice(validation.failureReasons.join(' '));
      return;
    }

    const nextMission = includeResources ? sizeCopilotResources(proposal.afterMission, layoutReport) : proposal.afterMission;
    const afterReport = includeResources ? evaluateHabitat(nextMission, afterZones) : layoutReport;
    const cap = mission.materials?.targetBudgetM;
    const candidateCost = afterReport.costBreakdown.totalProgramCostM;
    if (cap !== undefined && candidateCost > cap) {
      if (!isCurrent()) {
        setNotice('The layout changed while the optimizer was running. Run it again on the current layout.');
        return;
      }
      const layoutOnlyCost = layoutReport.costBreakdown.totalProgramCostM;
      const overageUsd = (candidateCost - cap) * 1_000_000;
      const overage = overageUsd < 0.01 ? 'less than $0.01' : budgetCurrency.format(overageUsd);
      const budgetSolution = includeResources && layoutOnlyCost <= cap
        ? `Uncheck “Include a life-support inventory proposal” and rerun. The layout-only candidate is estimated at ${budgetCurrency.format(layoutOnlyCost * 1_000_000)}. Existing supplies are kept.`
        : 'To stay within the cap, review materials and launch pricing in Advanced → Materials, launch & BOM. To use a higher cap for a new build, save the layout first and open Advanced → Budget Builder.';
      setNotice(
        `Active budget cap ${budgetCurrency.format(cap * 1_000_000)}. Candidate estimate ${budgetCurrency.format(candidateCost * 1_000_000)}. Over budget by ${overage}. ${budgetSolution}`
      );
      return;
    }
    const changes = computeZoneChangesDiff(zones, afterZones);
    const resourcesChanged = JSON.stringify(nextMission.resources) !== JSON.stringify(mission.resources);
    if (!changes.length && !resourcesChanged) {
      setNotice('The optimizer found no validated layout or resource changes.');
      return;
    }
    const source = proposal.usage && proposal.optimizationWinner !== 'deterministic_math' ? 'AI-assisted' : 'Local';
    stage('optimization', `${source} proposal with ${changes.length} zone adjustment(s).`, nextMission, afterZones, {
      ...proposal,
      hardConstraintChecks: validation.checks,
      resourceImpactSummary: resourcesChanged
        ? `Proposed inventories support ${afterReport.resources.modeledSupportedDays} of ${nextMission.durationDays} days.`
        : undefined,
    });
  });

  const reviewSafety = () => run(async () => {
    const local = generateDeterministicSafetyFindings(mission, zones, report, activeDeck);
    const source = local.filter((finding) => finding.provenance !== 'verified_rule' || finding.id.startsWith('life-support-'));
    const actions = local.flatMap((finding) => finding.validatedAction ? [finding.validatedAction.action] : []);
    let summary = 'Local safety and privacy review complete. See Checks for the rule findings.';
    if (isLiveReady) {
      try {
        const response = await runAiSafetyAnalysis({ mission, zones, activeDeck });
        source.push(...response.findings.filter((finding) => finding.provenance === 'ai_recommendation'));
        actions.push(...response.validatedActions.map((item) => item.action));
        if (response.aiAvailable) summary = 'AI advice and locally verified findings. See Checks for the rule findings.';
      } catch {
        summary = 'Live AI was unavailable. The local review completed. See Checks for the rule findings.';
      }
    }
    if (!isCurrent()) {
      setNotice('The layout changed during the review. Run it again on the current layout.');
      return;
    }
    setFindings({ mission, zones, notes: source });
    setNotice(summary);
    const batch = validateActionBatch(mission, zones, actions, activeDeck);
    if (batch.validatedActions.length) {
      stage('safety corrections', `${batch.validatedActions.length} verified correction(s) are ready to review.`,
        batch.finalMission, batch.finalZones, {
          acceptedActions: batch.validatedActions.map((item) => ({ actionSummary: item.actionSummary, reason: item.action.reason })),
          rejectedActions: batch.rejectedActions.map((item) => ({ actionSummary: item.actionSummary, reason: item.action.reason, rejectionReason: item.rejectionReason })),
        });
    }
  });

  const ask = () => run(async () => {
    const q = question.trim();
    if (!q) return;
    const response = await askHabitatCopilot({
      question: q, mission, zones, activeDeck,
      history: chat.slice(-8).map(({ role, content }) => ({ role, content: content.slice(0, 1500) })),
    });
    const now = Date.now();
    setChat((history) => [...history,
      { id: `question-${now}`, role: 'user', content: q, timestamp: now },
      { id: `answer-${now}`, role: 'assistant', content: response.answer, timestamp: now,
        findings: response.findings.filter((finding) => finding.provenance !== 'verified_rule'),
        actions: [...response.validatedActions, ...response.rejectedActions], references: response.references, usage: response.usage },
    ]);
    setQuestion('');
  });

  const generate = (confirmParameters: boolean) => run(async () => {
    let candidate: { mission: MissionConfig; zones: ZoneNode[] } | undefined;
    let source = 'Local';
    if (isLiveReady && prompt.trim()) {
      try {
        const response = await generateHabitatFromNaturalLanguage({
          prompt: prompt.trim(),
          ...(confirmParameters ? { clarifications: clarify } : {}),
        });
        if (response.status === 'needs_clarification') {
          setClarify({
            crewSize: response.parsedSpec?.crewSize ?? mission.crewSize,
            durationDays: response.parsedSpec?.durationDays ?? mission.durationDays,
            gravity: response.parsedSpec?.gravity ?? mission.gravity,
            decks: Math.min(3, response.parsedSpec?.decks ?? mission.hull.decks),
          });
          setQuestions(response.questions ?? ['Confirm the mission parameters.']);
          return;
        }
        candidate = response.candidate;
        if (candidate) source = 'AI-assisted';
      } catch {
        setNotice('Live generation was unavailable. Confirm mission parameters for local generation.');
      }
    }
    if (!candidate && !confirmParameters) {
      setClarify({ crewSize: mission.crewSize, durationDays: mission.durationDays, gravity: mission.gravity, decks: Math.min(3, mission.hull.decks) });
      setQuestions(['Confirm the parameters for a local design.']);
      return;
    }
    candidate ??= buildHabitatFromNaturalSpec({
      ...clarify,
      name: 'Generated Habitat',
      hullType: clarify.gravity === '0g' ? 'rigid_cylinder' : mission.hull.type,
      priorities: [],
      extraZones: [],
    });
    const assessed = evaluateHabitat(candidate.mission, candidate.zones);
    if (!assessed.geometryValid ||
        candidate.zones.some((zone) => !Object.prototype.hasOwnProperty.call(ZONE_CATALOG, zone.type)) ||
        assessed.violations.some((check) => check.id === 'geom-overlap' || check.id === 'geom-oob')) {
      setNotice('The generated layout failed geometry validation. Try more decks or fewer crew.');
      return;
    }
    const nextMission = sizeCopilotResources(candidate.mission, assessed);
    stage('generated habitat', `${source} proposal replaces the current layout with ${candidate.zones.length} zones.`,
      nextMission, candidate.zones, {
        resourceImpactSummary: 'The proposed mission includes example life-support inventories.',
      });
    setQuestions([]);
  });

  const renderNotes = (notes: AiFinding[]) => notes.map((finding) => (
    <details key={finding.id} className="rounded-md border border-slate-200 bg-white p-2">
      <summary className="cursor-pointer font-medium">{finding.title}</summary>
      <p className="mt-1 text-slate-700">
        {finding.provenance === 'ai_recommendation' ? 'AI advice' : finding.provenance === 'engineering_assumption' ? 'Engineering assumption' : 'Modeled finding'} · {finding.severity}
      </p>
      <p>{finding.description}</p>
      <p className="mt-1">{finding.recommendedSolution}</p>
      {finding.reference && <p className="text-slate-600">{finding.reference}</p>}
      {finding.affectedZoneIds.length > 0 && (
        <button type="button" onClick={() => store.highlightZones(finding.affectedZoneIds, true)} className="mt-1 text-sky-800 underline">Highlight zones</button>
      )}
      {finding.validatedAction?.valid && (
        <button type="button" disabled={busy || !!pending}
          onClick={() => previewAction(finding.validatedAction!)} className={`${quietButton} mt-1 block`}>Preview suggested edit</button>
      )}
    </details>
  ));

  return (
    <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-3 text-xs">
      <p className="text-slate-700">
        {isLiveReady ? 'AI assistance configured · independent local validation' : 'Local tools available · live AI unavailable'}
      </p>
      <div role="group" aria-label="Improvement tools" className="grid grid-cols-2 gap-1">
        {tools.map((tool) => (
          <button type="button" key={tool.key} aria-pressed={mode === tool.key}
            onClick={() => { setMode(tool.key); setNotice(''); }}
            className={`${quietButton} ${mode === tool.key ? 'border-sky-400 bg-sky-50' : ''}`}>
            {tool.label}
          </button>
        ))}
      </div>
      {store.lastRuleFix && (
        <div role="status" className="rounded-md bg-amber-50 p-2">
          {store.lastRuleFix.actionTaken}
          <button type="button" onClick={store.undoRuleFix} className="ml-2 font-semibold text-sky-900 underline">Undo change</button>
        </div>
      )}
      {notice && <p role="status" className="rounded-md bg-sky-50 p-2 text-slate-800">{notice}</p>}
      {busy && <p role="status">Working on the current layout…</p>}
      {pending && (
        <ProposalPreview key={pending.id} proposal={pending} stale={stale}
          onReject={() => { setPending(null); setNotice('Proposal rejected.'); }}
          onAccept={() => {
            if (store.acceptAiProposal(pending)) {
              setNotice('Proposal applied. The previous layout is available in Compare.');
              setPending(null);
            } else setNotice('The layout changed after preview. Generate a fresh proposal.');
          }} />
      )}

      {mode === 'optimize' && (
        <div className="space-y-2">
          <button
            type="button"
            disabled={busy || !!pending}
            className={`${primaryButton} flex w-full cursor-pointer items-center justify-center gap-1.5`}
            onClick={() => {
              setNotice('');
              store.runAutoOptimize();
            }}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Auto-Optimize now</span>
          </button>
          {store.lastOptimization && (
            <div role="status" className="space-y-1 rounded-md border border-emerald-200 bg-emerald-50/85 p-2 text-emerald-950">
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span>
                  Modeled layout score: {store.lastOptimization.beforeScore} → {store.lastOptimization.afterScore} / 100
                </span>
                <button
                  type="button"
                  onClick={store.revertOptimization}
                  className="inline-flex cursor-pointer items-center gap-1 text-sky-800 underline"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Undo</span>
                </button>
              </div>
              {store.lastOptimization.hullCapacityNotice && (
                <div className="space-y-1 pt-1 text-amber-950">
                  <p>{store.lastOptimization.hullCapacityNotice}</p>
                  <button
                    type="button"
                    onClick={store.expandHullAndOptimize}
                    className={`${quietButton} w-full cursor-pointer`}
                  >
                    Expand hull for {mission.crewSize} crew &amp; optimize
                  </button>
                </div>
              )}
            </div>
          )}
          <div className="space-y-2 border-t border-slate-200 pt-2">
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={includeResources} onChange={(event) => setIncludeResources(event.currentTarget.checked)} />
              Include a life-support inventory proposal
            </label>
            <button type="button" disabled={busy || !!pending} className={`${quietButton} cursor-pointer`} onClick={() => void optimize(false)}>Preview local optimization</button>
          </div>
          {isLiveReady && (
            <div className="space-y-2 border-t border-slate-200 pt-2">
              <label className="block">
                AI optimization goal (optional)
                <input className={field} value={goal} onChange={(event) => setGoal(event.currentTarget.value)} />
              </label>
              <button type="button" className={`${quietButton} cursor-pointer`} disabled={busy || !!pending}
                onClick={() => void optimize(true)}>Preview AI-assisted optimization</button>
            </div>
          )}
        </div>
      )}

      {mode === 'safety' && (
        <div className="space-y-2">
          <button type="button" disabled={busy || !!pending} className={primaryButton} onClick={() => void reviewSafety()}>Review safety &amp; privacy</button>
          <button type="button" onClick={() => store.setRightPanelTab('audit')} className={quietButton}>See check results</button>
          {findings?.mission === mission && findings.zones === zones && renderNotes(findings.notes)}
        </div>
      )}

      {mode === 'chat' && (
        <div className="space-y-2">
          {!isLiveReady && <p>Live AI is unavailable. Optimize and Safety review can run locally.</p>}
          {chat.map((message) => (
            <article key={message.id} className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-2">
              <h3 className="font-semibold">{message.role === 'user' ? 'Your question' : 'AI explanation'}</h3>
              <p className="whitespace-pre-wrap break-words">{message.content}</p>
              {message.findings && renderNotes(message.findings)}
              {message.actions?.map((action, index) => (
                <div key={index} className="space-y-1">
                  <p>{action.actionSummary}</p>
                  {action.valid ? (
                    <button type="button" className={quietButton} disabled={busy || !!pending}
                      onClick={() => previewAction(action)}>Preview suggested edit</button>
                  ) : <p className="text-rose-800">{action.rejectionReason}</p>}
                </div>
              ))}
              {(message.references?.length || message.usage) && (
                <details>
                  <summary className="cursor-pointer font-semibold">Technical details</summary>
                  {message.references?.map((reference) => <p key={reference}>{reference}</p>)}
                  {message.usage && <p>{message.usage.model} · {message.usage.latencyMs} ms</p>}
                </details>
              )}
            </article>
          ))}
          <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void ask(); }}>
            <label className="block">Ask about the current layout
              <textarea rows={3} className={field} value={question} onChange={(event) => setQuestion(event.currentTarget.value)} />
            </label>
            <button type="submit" className={primaryButton} disabled={!isLiveReady || busy || !question.trim()}>Ask AI</button>
          </form>
        </div>
      )}

      {mode === 'generate' && (
        <div className="space-y-2">
          {isLiveReady && (
            <label className="block">Describe the mission
              <textarea rows={3} className={field} value={prompt} onChange={(event) => setPrompt(event.currentTarget.value)}
                placeholder="Four crew, 180 days, two decks in lunar gravity" />
            </label>
          )}
          {!questions.length && (
            <button type="button" disabled={busy || !!pending} className={primaryButton}
              onClick={() => void generate(false)}>{isLiveReady && prompt.trim() ? 'Preview generated design' : 'Set parameters for a local design'}</button>
          )}
          {questions.length > 0 && (
            <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void generate(true); }}>
              {questions.map((item) => <p key={item}>{item}</p>)}
              <div className="grid grid-cols-2 gap-2">
                <label>Crew size<input required type="number" min={2} max={12} value={clarify.crewSize} className={field}
                  onChange={(event) => setClarify({ ...clarify, crewSize: Number(event.currentTarget.value) })} /></label>
                <label>Duration (days)<input required type="number" min={30} max={1000} value={clarify.durationDays} className={field}
                  onChange={(event) => setClarify({ ...clarify, durationDays: Number(event.currentTarget.value) })} /></label>
                <label>Gravity
                  <select value={clarify.gravity} className={field}
                    onChange={(event) => setClarify({ ...clarify, gravity: event.currentTarget.value as GravityRegime })}>
                    <option value="0g">Orbit / transit</option>
                    <option value="1/6g">Moon</option>
                    <option value="3/8g">Mars</option>
                  </select>
                </label>
                <label>Decks
                  <select value={clarify.decks} className={field}
                    onChange={(event) => setClarify({ ...clarify, decks: Number(event.currentTarget.value) })}>
                    <option value={1}>1</option><option value={2}>2</option><option value={3}>3</option>
                  </select>
                </label>
              </div>
              <button type="submit" className={primaryButton} disabled={busy || !!pending}>Preview generated design</button>
            </form>
          )}
        </div>
      )}

      <details className="border-t border-slate-200 pt-2 text-slate-700">
        <summary className="cursor-pointer font-semibold">Technical details</summary>
        <div className="space-y-2 pt-2">
          <button type="button" className={quietButton} onClick={() => void store.refreshAiStatus()}>Refresh AI status</button>
          {aiStatus?.activeModel && <p>Model {aiStatus.activeModel} · {aiStatus.mode}</p>}
          {aiStatus?.backendReachable && <p>Session credits {aiStatus.credits.sessionEstimatedCredits.toFixed(4)} / {aiStatus.credits.dailyBudgetCredits}</p>}
          {aiStatus?.errorMessage && <p>{aiStatus.errorMessage}</p>}
          <p>Recorded benchmark · {RECORDED_SYNTHETIC_BENCHMARK.validActions}/{RECORDED_SYNTHETIC_BENCHMARK.totalActions} validated actions across {RECORDED_SYNTHETIC_BENCHMARK.rowsEvaluated} synthetic cases.</p>
          <p>{RECORDED_SYNTHETIC_BENCHMARK.caveat}</p>
          <p>{NON_CERTIFICATION_DISCLAIMER}</p>
        </div>
      </details>
    </div>
  );
}
