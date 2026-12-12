import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Eye,
  Loader2,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import {
  AiFinding,
  AiFindingSeverity,
  CopilotMessage,
  NlGenerateResponse,
  SafetyAnalysisResponse,
  ValidatedAiAction,
} from '../types/ai';
import { RECORDED_SYNTHETIC_BENCHMARK } from '../data/engineeringReferences';
import {
  generateDeterministicSafetyFindings,
  NON_CERTIFICATION_DISCLAIMER,
  validateAndSimulateAiAction,
} from '../engine/aiActionValidator';
import {
  askHabitatCopilot,
  generateHabitatFromNaturalLanguage,
  runAiHybridOptimize,
  runAiSafetyAnalysis,
} from '../services/aiClient';
import { useHabitatStore } from '../store/habitatStore';

type CopilotSubTab = 'chat' | 'safety' | 'optimize' | 'generate';

const SUGGESTED_QUESTIONS = [
  'Why is my compliance score low?',
  'Is this suitable for 6 crew for 180 days?',
  'Where should I move the Exercise bay?',
  'How can I improve privacy & egress?',
];

const EXAMPLE_NL_PROMPTS = [
  'Design a Mars habitat for 6 astronauts for a 180-day mission with 3 decks, prioritizing privacy, efficient storage, and emergency accessibility.',
  'Create a 2-deck Lunar surface dome for 4 crew over 365 days with high solar-storm shielding.',
];

function provenanceBadge(prov: AiFinding['provenance']) {
  if (prov === 'verified_rule') {
    return {
      label: 'Verified Rule',
      cls: 'bg-sky-50 text-sky-800 border-sky-200',
    };
  }
  if (prov === 'engineering_assumption') {
    return {
      label: 'Eng. Assumption',
      cls: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  return {
    label: 'AI Advice',
    cls: 'bg-violet-50 text-violet-800 border-violet-200',
  };
}

function severityPill(sev: AiFindingSeverity) {
  if (sev === 'critical') return 'bg-rose-100 text-rose-800 border-rose-200';
  if (sev === 'high') return 'bg-orange-100 text-orange-800 border-orange-200';
  if (sev === 'medium') return 'bg-amber-100 text-amber-800 border-amber-200';
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

export const AiCopilotPanel: React.FC = () => {
  const {
    mission,
    zones,
    report,
    activeDeck,
    aiStatus,
    aiProposal,
    lastRuleFix,
    refreshAiStatus,
    highlightZones,
    applyValidatedAiAction,
    runAutoOptimize,
    undoRuleFix,
    setAiProposal,
    acceptAiProposal,
    rejectAiProposal,
    undo,
    setActiveView,
  } = useHabitatStore();

  const [subTab, setSubTab] = useState<CopilotSubTab>('chat');

  // Chat state
  const [messages, setMessages] = useState<CopilotMessage[]>([]);
  const [questionInput, setQuestionInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);

  // Safety analysis state
  const [safetyData, setSafetyData] = useState<SafetyAnalysisResponse | null>(null);
  const [safetyLoading, setSafetyLoading] = useState(false);
  const [safetyError, setSafetyError] = useState<string | null>(null);
  const [localSafetyRun, setLocalSafetyRun] = useState(false);

  // AI Optimize state
  const [optGoal, setOptGoal] = useState('');
  const [optLoading, setOptLoading] = useState(false);
  const [optError, setOptError] = useState<string | null>(null);
  const [optPreviewActive, setOptPreviewActive] = useState(false);

  // Natural Language Generate state
  const [nlPrompt, setNlPrompt] = useState('');
  const [nlLoading, setNlLoading] = useState(false);
  const [nlError, setNlError] = useState<string | null>(null);
  const [nlResult, setNlResult] = useState<NlGenerateResponse | null>(null);
  const [clarifyCrew, setClarifyCrew] = useState('6');
  const [clarifyDays, setClarifyDays] = useState('180');
  const [clarifyGravity, setClarifyGravity] = useState<'0g' | '1/6g' | '3/8g'>('3/8g');
  const [clarifyDecks, setClarifyDecks] = useState('3');

  useEffect(() => {
    void refreshAiStatus();
  }, [refreshAiStatus]);

  const isLiveAiReady = Boolean(aiStatus?.backendReachable && aiStatus?.adaptionConfigured);

  const renderValidatedActionCard = (rawAct: ValidatedAiAction, key: string) => {
    // Re-validate live against current zones so button state stays accurate after edits
    const liveCheck = rawAct.valid
      ? validateAndSimulateAiAction(mission, zones, rawAct.action, activeDeck)
      : rawAct;

    if (!liveCheck.valid) {
      return (
        <div
          key={key}
          className="rounded-lg border border-rose-200 bg-rose-50/70 p-2 text-[10.5px] text-rose-900 space-y-0.5"
        >
          <div className="font-semibold flex items-center gap-1">
            <AlertCircle className="w-3 h-3 shrink-0" />
            <span>Rejected Invalid AI Suggestion</span>
          </div>
          <p className="text-[10px] leading-snug">{liveCheck.rejectionReason}</p>
        </div>
      );
    }

    const actionZoneId =
      'zoneId' in liveCheck.action && liveCheck.action.zoneId ? liveCheck.action.zoneId : null;

    return (
      <div
        key={key}
        className="rounded-lg border border-sky-200 bg-sky-50/70 p-2 text-[11px] space-y-1.5"
      >
        <div className="flex items-start justify-between gap-1.5">
          <span className="font-medium text-slate-900 leading-snug">{liveCheck.actionSummary}</span>
          <span
            className={`shrink-0 px-1.5 py-0.5 rounded-full text-[10px] font-mono-telemetry font-bold ${
              liveCheck.scoreDelta >= 0
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-amber-100 text-amber-800'
            }`}
          >
            {liveCheck.scoreDelta >= 0 ? '+' : ''}
            {liveCheck.scoreDelta} pts
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {actionZoneId && (
            <button
              type="button"
              onClick={() => highlightZones([actionZoneId], true)}
              className="px-2 py-1 rounded-md bg-white hover:bg-slate-50 border border-[var(--border-subtle)] text-[10.5px] font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer"
            >
              <Eye className="w-3 h-3" />
              <span>Highlight</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => applyValidatedAiAction(liveCheck)}
            className="flex-1 py-1 px-2 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-[10.5px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
          >
            <Wrench className="w-3 h-3" />
            <span>Apply Fix</span>
          </button>
        </div>
      </div>
    );
  };

  const handleSendQuestion = async (overrideQ?: string) => {
    const q = (overrideQ ?? questionInput).trim();
    if (!q || chatLoading) return;
    setQuestionInput('');

    const userMsg: CopilotMessage = {
      id: `u-${Date.now().toString(36)}`,
      role: 'user',
      content: q,
      timestamp: Date.now(),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setChatLoading(true);

    try {
      const resp = await askHabitatCopilot({
        question: q,
        mission,
        zones,
        activeDeck,
        history: messages
          .filter((m) => !m.error && m.content.trim().length > 0)
          .slice(-8)
          .map((m) => ({
            role: m.role,
            content: m.content.trim().slice(0, 1500),
          })),
      });
      const assistantMsg: CopilotMessage = {
        id: `a-${Date.now().toString(36)}`,
        role: 'assistant',
        content: resp.answer,
        timestamp: Date.now(),
        findings: resp.findings,
        actions: [...resp.validatedActions, ...resp.rejectedActions],
        references: resp.references,
        usage: resp.usage,
      };
      setMessages((prev) => [...prev, assistantMsg]);
      void refreshAiStatus();
    } catch (err) {
      const errMsg: CopilotMessage = {
        id: `e-${Date.now().toString(36)}`,
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
        error: err instanceof Error ? err.message : 'Adaption Copilot request failed.',
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setChatLoading(false);
    }
  };

  const handleRunSafety = async () => {
    setSafetyError(null);
    setSafetyData(null);
    if (!isLiveAiReady) {
      setLocalSafetyRun(true);
      return;
    }
    setLocalSafetyRun(false);
    setSafetyLoading(true);
    try {
      const resp = await runAiSafetyAnalysis({ mission, zones, activeDeck });
      setSafetyData(resp);
      void refreshAiStatus();
    } catch (err) {
      setSafetyError(err instanceof Error ? err.message : 'Safety analysis failed.');
    } finally {
      setSafetyLoading(false);
    }
  };

  const handleRunAiOptimize = async () => {
    setOptLoading(true);
    setOptError(null);
    try {
      const resp = await runAiHybridOptimize({
        mission,
        zones,
        activeDeck,
        goal: optGoal.trim() || undefined,
      });
      setAiProposal(resp.proposal);
      setOptPreviewActive(false);
      void refreshAiStatus();
    } catch (err) {
      setOptError(err instanceof Error ? err.message : 'AI Optimize request failed.');
    } finally {
      setOptLoading(false);
    }
  };

  const handleNlGenerate = async (withClarifications = false) => {
    if (!nlPrompt.trim() || nlLoading) return;
    setNlLoading(true);
    setNlError(null);
    try {
      const resp = await generateHabitatFromNaturalLanguage({
        prompt: nlPrompt.trim(),
        ...(withClarifications
          ? {
              clarifications: {
                crewSize: Number(clarifyCrew) || 4,
                durationDays: Number(clarifyDays) || 180,
                gravity: clarifyGravity,
                decks: Number(clarifyDecks) || 2,
              },
            }
          : {}),
      });
      setNlResult(resp);
      void refreshAiStatus();
    } catch (err) {
      setNlError(err instanceof Error ? err.message : 'Habitat synthesis failed.');
    } finally {
      setNlLoading(false);
    }
  };

  const applyGeneratedCandidate = () => {
    if (!nlResult?.candidate) return;
    const cand = nlResult.candidate;
    setAiProposal({
      id: `nl-gen-${Date.now().toString(36)}`,
      title: `Synthesize ${cand.mission.name}`,
      strategySummary: nlResult.rationale,
      beforeMission: mission,
      beforeZones: zones,
      beforeReport: report,
      afterMission: cand.mission,
      afterZones: cand.zones,
      afterReport: cand.report,
      changes: cand.zones.map((z) => ({
        zoneId: z.id,
        label: z.label,
        changeType: 'added',
        after: {
          deck: z.deck,
          x: z.x,
          y: z.y,
          width: z.width,
          height: z.height,
          rotation: z.rotation,
        },
        reason: 'Synthesized from natural language mission spec and optimized via Auto-Optimize.',
      })),
      reasons: [nlResult.rationale],
      resolvedViolations: [],
      remainingViolations: cand.report.violations.filter((v) => v.severity !== 'PASS'),
      aiGuidedActionsApplied: cand.zones.length,
      aiGuidedActionsRejected: 0,
      disclaimer: nlResult.disclaimer,
    });
    acceptAiProposal();
    setNlResult(null);
  };

  const deterministicSafetyList =
    safetyData?.findings ??
    generateDeterministicSafetyFindings(mission, zones, report, activeDeck);

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden text-xs">
      {/* Live Adaption Availability & Credit Banner */}
      <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)]/70 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                aiStatus?.adaptionReachable
                  ? 'bg-emerald-500'
                  : isLiveAiReady
                    ? 'bg-sky-500'
                    : 'bg-amber-500'
              }`}
            />
            <span className="text-[11px] font-semibold text-[var(--text-primary)] truncate">
              {aiStatus?.adaptionReachable
                ? `Adaption Ready (${aiStatus.activeModel})`
                : isLiveAiReady
                  ? `Configured (${aiStatus?.activeModel})`
                  : aiStatus?.backendReachable
                    ? 'Adaption Key Required'
                    : 'Offline / Deterministic Mode'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void refreshAiStatus()}
            title="Refresh Adaption API Status"
            aria-label="Refresh AI Status"
            className="p-1 rounded hover:bg-white text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
        </div>

        <div className="flex items-center justify-between text-[10px] font-mono-telemetry text-[var(--text-muted)]">
          <span>
            {mission.crewSize} crew • {mission.durationDays}d • {mission.gravity} • {mission.hull.decks}D ({report.score}/100)
          </span>
          {aiStatus?.backendReachable && aiStatus.credits && (
            <span>
              {aiStatus.credits.sessionEstimatedCredits.toFixed(4)} /{' '}
              {aiStatus.credits.dailyBudgetCredits} cr
            </span>
          )}
        </div>

        {aiStatus && !aiStatus.adaptionConfigured && (
          <div className="rounded-md bg-amber-50 border border-amber-200 px-2 py-1 text-[10px] text-amber-900 leading-snug">
            {aiStatus.errorMessage ||
              'Configure your server Adaption key in .env to run live Adaption AI inference. Deterministic validation & Auto-Optimize remain active.'}
          </div>
        )}
      </div>

      {/* Sub-navigation: Copilot | Safety | AI Opt | Generate */}
      <div className="grid grid-cols-4 border-b border-[var(--border-subtle)] bg-white/75 p-1 gap-1">
        {(
          [
            { id: 'chat', label: 'Copilot' },
            { id: 'safety', label: 'Safety' },
            { id: 'optimize', label: 'AI Opt' },
            { id: 'generate', label: 'Generate' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`py-1 px-1.5 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer ${
              subTab === t.id
                ? 'bg-sky-600 text-white shadow-xs font-semibold'
                : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
        {lastRuleFix && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 p-2 text-[11px] flex items-center justify-between gap-2">
            <span className="text-amber-950 font-medium truncate">{lastRuleFix.actionTaken}</span>
            <button
              type="button"
              onClick={undoRuleFix}
              className="px-2 py-0.5 rounded bg-white border border-amber-300 text-amber-900 font-semibold shrink-0 cursor-pointer"
            >
              Undo
            </button>
          </div>
        )}

        {/* 1. AI HABITAT DESIGN COPILOT */}
        {subTab === 'chat' && (
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap gap-1">
              {SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleSendQuestion(q)}
                  disabled={chatLoading}
                  className="text-left px-2 py-1 rounded-md bg-[var(--surface-elevated)] hover:bg-sky-50 border border-[var(--border-subtle)] text-[10px] text-[var(--text-secondary)] hover:text-sky-900 transition-colors cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>

            {messages.length === 0 && (
              <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-white/70 p-3 text-center space-y-1.5">
                <Bot className="w-5 h-5 text-sky-700 mx-auto" />
                <div className="text-[11px] font-semibold text-[var(--text-primary)]">
                  Adaption AI Habitat Design Copilot
                </div>
                <p className="text-[10.5px] text-[var(--text-muted)] leading-snug">
                  Ask about NHV adequacy, acoustics, privacy, storage efficiency, egress routes, or placement trade-offs. Every suggested edit is validated before execution.
                </p>
              </div>
            )}

            <div className="space-y-2">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-xl p-2.5 text-[11px] space-y-2 ${
                    msg.role === 'user'
                      ? 'bg-sky-600 text-white ml-4'
                      : msg.error
                        ? 'bg-rose-50 border border-rose-200 text-rose-900'
                        : 'bg-white border border-[var(--border-subtle)] text-[var(--text-primary)]'
                  }`}
                >
                  {msg.error ? (
                    <div className="space-y-1">
                      <div className="font-semibold flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>Adaption Request Unavailable</span>
                      </div>
                      <p className="text-[10.5px] leading-snug">{msg.error}</p>
                    </div>
                  ) : (
                    <>
                      <p className="leading-relaxed whitespace-pre-wrap">{msg.content}</p>

                      {msg.findings && msg.findings.length > 0 && (
                        <div className="space-y-1.5 pt-1 border-t border-[var(--border-subtle)]/70">
                          {msg.findings.map((f) => (
                            <div
                              key={f.id}
                              className="rounded-lg bg-[var(--surface-elevated)]/75 p-2 space-y-1"
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-semibold text-[10.5px] text-slate-900">
                                  {f.title}
                                </span>
                                <span
                                  className={`px-1.5 py-0.2 rounded-full border text-[9px] font-semibold uppercase ${severityPill(
                                    f.severity
                                  )}`}
                                >
                                  {f.severity}
                                </span>
                              </div>
                              <p className="text-[10px] text-[var(--text-secondary)]">
                                {f.recommendedSolution}
                              </p>
                              {f.affectedZoneIds.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => highlightZones(f.affectedZoneIds, true)}
                                  className="text-[10px] text-sky-700 hover:underline font-medium cursor-pointer"
                                >
                                  Highlight zone →
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {msg.actions && msg.actions.length > 0 && (
                        <div className="space-y-1.5 pt-1 border-t border-[var(--border-subtle)]/70">
                          {msg.actions.map((act, idx) =>
                            renderValidatedActionCard(act, `${msg.id}-act-${idx}`)
                          )}
                        </div>
                      )}

                      {msg.references && msg.references.length > 0 && (
                        <div className="text-[9.5px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)]/60">
                          Refs: {msg.references.join(' • ')}
                        </div>
                      )}

                      {msg.usage && (
                        <div className="text-[9.5px] font-mono-telemetry text-[var(--text-muted)] flex items-center justify-between">
                          <span>
                            {msg.usage.model} • {msg.usage.latencyMs}ms
                          </span>
                          <span>~{msg.usage.estimatedCredits.toFixed(5)} cr</span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ))}

              {chatLoading && (
                <div className="rounded-xl bg-white border border-[var(--border-subtle)] p-2.5 flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
                  <span>Querying Adaption AI with live habitat telemetry...</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 2. AI SAFETY & HABITABILITY ANALYSIS */}
        {subTab === 'safety' && (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => void handleRunSafety()}
              disabled={safetyLoading}
              className="w-full py-1.5 px-3 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-colors"
            >
              {safetyLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5" />
              )}
              <span>{safetyLoading ? 'Analyzing Layout...' : isLiveAiReady ? 'Run Deep Safety & Privacy Audit' : 'Run Local Safety & Privacy Audit'}</span>
            </button>

            {safetyError && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 p-2 text-[10.5px] text-rose-900">
                {safetyError}
              </div>
            )}

            {(safetyData || localSafetyRun) && (
              <div role="status" className="rounded-lg bg-white border border-[var(--border-subtle)] p-2 text-[11px] space-y-1">
                <div className="font-semibold text-slate-900 flex items-center justify-between">
                  <span>{safetyData?.aiAvailable ? 'AI-assisted analysis' : 'Local rule audit'}</span>
                  {safetyData?.usage && (
                    <span className="text-[9.5px] font-mono-telemetry text-[var(--text-muted)]">
                      {safetyData.usage.latencyMs}ms
                    </span>
                  )}
                </div>
                <p className="text-[10.5px] text-[var(--text-secondary)] leading-snug">
                  {safetyData?.summary ?? 'Local safety and privacy rules evaluated for the current layout. No AI inference was used.'}
                </p>
              </div>
            )}

            <div className="space-y-2">
              {deterministicSafetyList.map((f) => {
                const badge = provenanceBadge(f.provenance);
                return (
                  <div
                    key={f.id}
                    className="rounded-xl bg-white border border-[var(--border-subtle)] p-2.5 space-y-1.5 shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <span className="font-semibold text-[11px] text-[var(--text-primary)] leading-snug">
                        {f.title}
                      </span>
                      <span
                        className={`shrink-0 px-1.5 py-0.2 rounded-full border text-[9px] font-bold uppercase ${severityPill(
                          f.severity
                        )}`}
                      >
                        {f.severity}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      <span
                        className={`px-1.5 py-0.2 rounded border text-[9px] font-semibold ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      {f.reference && (
                        <span className="text-[9.5px] font-mono-telemetry text-[var(--text-muted)]">
                          {f.reference}
                        </span>
                      )}
                    </div>

                    <p className="text-[10.5px] text-[var(--text-secondary)] leading-snug">
                      {f.description}
                    </p>
                    <div className="text-[10.5px] text-slate-800 bg-[var(--surface-elevated)]/70 rounded-md p-1.5">
                      <strong>Fix:</strong> {f.recommendedSolution}
                      <div className="text-[10px] text-emerald-700 mt-0.5">
                        Expected: {f.expectedImprovement}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 pt-0.5">
                      {f.affectedZoneIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => highlightZones(f.affectedZoneIds, true)}
                          className="text-[10.5px] text-sky-700 hover:underline font-medium cursor-pointer"
                        >
                          Highlight affected zone →
                        </button>
                      )}
                      {f.validatedAction && f.validatedAction.valid && (
                        <button
                          type="button"
                          onClick={() => applyValidatedAiAction(f.validatedAction!)}
                          className="ml-auto px-2 py-1 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Wrench className="w-3 h-3" />
                          <span>Apply Verified Fix</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {deterministicSafetyList.length === 0 && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-center text-emerald-900 space-y-1">
                  <CheckCircle2 className="w-5 h-5 mx-auto text-emerald-600" />
                  <div className="font-semibold text-xs">Zero Open Safety Hazards Detected</div>
                  <p className="text-[10.5px]">
                    All evaluated NASA-STD-3001 acoustic, bio-separation, egress, and airflow rules pass.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 3. INTELLIGENT AI-ASSISTED OPTIMIZATION */}
        {subTab === 'optimize' && (
          <div className="space-y-2.5">
            <div className="space-y-1.5">
              <label className="block text-[10.5px] font-semibold text-[var(--text-secondary)]">
                Optimization Priorities (Optional)
              </label>
              <input
                type="text"
                value={optGoal}
                onChange={(e) => setOptGoal(e.target.value)}
                placeholder="e.g., Maximize sleep privacy & H2O storm shielding"
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[var(--border-subtle)] text-[11px] outline-none focus:border-sky-600"
              />
              <button
                type="button"
                onClick={() => void handleRunAiOptimize()}
                disabled={optLoading || zones.length === 0}
                className="w-full py-2 px-3 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-colors"
              >
                {optLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>{optLoading ? 'Synthesizing Candidate...' : 'AI Optimize (With Validation)'}</span>
              </button>
            </div>

            {optError && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-[10.5px] text-amber-950 space-y-2">
                <div className="font-semibold">Adaption AI Optimize Unavailable</div>
                <p>{optError}</p>
                <button
                  type="button"
                  onClick={runAutoOptimize}
                  className="w-full py-1.5 px-2.5 rounded-md bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 font-semibold cursor-pointer"
                >
                  Run Local Deterministic Auto-Optimize Instead
                </button>
              </div>
            )}

            {aiProposal && (
              <div className="rounded-xl bg-white border border-sky-300 shadow-xs p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-xs text-slate-900">
                    Proposed Layout Candidate
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-mono-telemetry text-[10.5px] font-bold">
                    {aiProposal.beforeReport.score} → {aiProposal.afterReport.score}
                  </span>
                </div>

                <p className="text-[10.5px] text-[var(--text-secondary)] leading-snug">
                  {aiProposal.strategySummary}
                </p>

                <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono-telemetry">
                  <div className="rounded-md bg-[var(--surface-elevated)] p-1.5">
                    <div className="text-[var(--text-muted)]">Resolved Issues</div>
                    <div className="font-bold text-emerald-700">
                      {aiProposal.resolvedViolations.length} resolved
                    </div>
                  </div>
                  <div className="rounded-md bg-[var(--surface-elevated)] p-1.5">
                    <div className="text-[var(--text-muted)]">Remaining Open</div>
                    <div className="font-bold text-slate-800">
                      {aiProposal.remainingViolations.length} open
                    </div>
                  </div>
                </div>

                {/* AI-Seeded vs Deterministic Math Comparison */}
                {aiProposal.deterministicBaseline && (
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 p-2 text-[10px] space-y-1">
                    <div className="flex items-center justify-between font-semibold text-slate-900">
                      <span>AI-Seeded vs Math-Only Search</span>
                      <span className="font-mono-telemetry text-sky-800">
                        Winner: {aiProposal.optimizationWinner?.replace('_', ' ') ?? 'tied'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 font-mono-telemetry text-[9.5px]">
                      <div>
                        Proposed: {aiProposal.afterReport.score}/100 ({aiProposal.afterReport.criticalCount} Crit)
                      </div>
                      <div>
                        Math Baseline: {aiProposal.deterministicBaseline.score}/100 ({aiProposal.deterministicBaseline.criticalCount} Crit)
                      </div>
                    </div>
                    {aiProposal.resourceImpactSummary && (
                      <div className="text-[var(--text-secondary)]">
                        {aiProposal.resourceImpactSummary}
                      </div>
                    )}
                  </div>
                )}

                {/* Hard-Constraint Verification Gate */}
                {aiProposal.hardConstraintChecks && aiProposal.hardConstraintChecks.length > 0 && (
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-slate-50/80 p-2 space-y-1 text-[10px]">
                    <div className="font-semibold text-slate-900">
                      Deterministic Hard-Constraint Checks
                    </div>
                    {aiProposal.hardConstraintChecks.map((hc, idx) => (
                      <div key={idx} className="flex items-start gap-1.5">
                        <span
                          className={`font-mono-telemetry font-bold shrink-0 ${
                            hc.passed ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {hc.passed ? 'PASS' : 'FAIL'}
                        </span>
                        <div className="min-w-0">
                          <span className="font-medium text-slate-900">{hc.name}: </span>
                          <span className="text-[var(--text-secondary)]">{hc.detail}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Accepted vs Rejected Actions Transparency */}
                {((aiProposal.acceptedActions?.length ?? 0) > 0 ||
                  (aiProposal.rejectedActions?.length ?? 0) > 0) && (
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-white p-2 space-y-1 text-[10px] max-h-32 overflow-y-auto">
                    <div className="font-semibold text-slate-900">
                      Action Validation ({aiProposal.aiGuidedActionsApplied} accepted •{' '}
                      {aiProposal.aiGuidedActionsRejected} rejected)
                    </div>
                    {aiProposal.acceptedActions?.map((a, idx) => (
                      <div key={`acc-${idx}`} className="text-emerald-800">
                        ✓ {a.actionSummary} — {a.reason}
                      </div>
                    ))}
                    {aiProposal.rejectedActions?.map((r, idx) => (
                      <div key={`rej-${idx}`} className="text-rose-800">
                        ✕ {r.actionSummary} — Rejected: {r.rejectionReason ?? r.reason}
                      </div>
                    ))}
                  </div>
                )}

                {/* Source-Backed Facts vs AI Guidance */}
                {((aiProposal.sourceBackedNotes?.length ?? 0) > 0 ||
                  (aiProposal.aiAdviceNotes?.length ?? 0) > 0) && (
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/40 p-2 space-y-1 text-[9.5px] text-[var(--text-secondary)]">
                    {aiProposal.sourceBackedNotes?.map((note, idx) => (
                      <div key={`sb-${idx}`}>
                        <strong className="text-sky-900">[Verified Model]</strong> {note}
                      </div>
                    ))}
                    {aiProposal.aiAdviceNotes?.map((note, idx) => (
                      <div key={`ai-${idx}`}>
                        <strong className="text-slate-800">[AI Advice]</strong> {note}
                      </div>
                    ))}
                  </div>
                )}

                {aiProposal.changes.length > 0 && (
                  <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      Changes ({aiProposal.changes.length})
                    </div>
                    {aiProposal.changes.map((chg) => (
                      <div
                        key={chg.zoneId}
                        className="rounded-md bg-[var(--surface-elevated)]/70 p-1.5 text-[10px] space-y-0.5"
                      >
                        <div className="font-semibold text-slate-900">
                          {chg.label} ({chg.changeType})
                        </div>
                        <div className="font-mono-telemetry text-[9.5px] text-sky-800">
                          {chg.before
                            ? `D${chg.before.deck + 1} (${chg.before.x},${chg.before.y}) → D${chg.after.deck + 1} (${chg.after.x},${chg.after.y})`
                            : `D${chg.after.deck + 1} (${chg.after.x},${chg.after.y})`}
                        </div>
                        <div className="text-[var(--text-secondary)]">{chg.reason}</div>
                      </div>
                    ))}
                  </div>
                )}

                {optPreviewActive && (
                  <div className="rounded-md bg-sky-50 border border-sky-200 px-2 py-1 text-[10px] text-sky-900">
                    Highlighted modified zones on the 2D canvas. Original layout remains untouched until accepted.
                  </div>
                )}

                <div className="flex items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      highlightZones(
                        aiProposal.changes.map((c) => c.zoneId),
                        true
                      );
                      setOptPreviewActive(true);
                    }}
                    className="px-2 py-1.5 rounded-md bg-[var(--surface-elevated)] hover:bg-slate-200 border border-[var(--border-subtle)] text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3 h-3" />
                    <span>Preview</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      acceptAiProposal();
                      setOptPreviewActive(false);
                    }}
                    className="flex-1 py-1.5 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[10.5px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Accept &amp; Save Compare</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      rejectAiProposal();
                      setOptPreviewActive(false);
                    }}
                    title="Reject proposal"
                    aria-label="Reject AI Proposal"
                    className="p-1.5 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center justify-between pt-1 border-t border-[var(--border-subtle)] text-[10px]">
                  <button
                    type="button"
                    onClick={undo}
                    className="inline-flex items-center gap-1 text-sky-700 hover:underline cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Undo Last Change</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveView('compare')}
                    className="text-sky-700 hover:underline font-medium cursor-pointer"
                  >
                    Open Compare →
                  </button>
                </div>
              </div>
            )}

            {/* Historical Recorded Synthetic Benchmark Disclosure (57/92 Actions) */}
            <details className="rounded-xl bg-[var(--surface-elevated)]/60 border border-[var(--border-subtle)] p-2.5 text-[10px] text-[var(--text-secondary)]">
              <summary className="cursor-pointer font-semibold text-slate-900 select-none">
                Recorded Synthetic Benchmark: {RECORDED_SYNTHETIC_BENCHMARK.validActions}/
                {RECORDED_SYNTHETIC_BENCHMARK.totalActions} actions passed validator (
                {RECORDED_SYNTHETIC_BENCHMARK.validPct.toFixed(0)}%)
              </summary>
              <div className="mt-1.5 space-y-1 leading-snug">
                <div className="font-mono-telemetry text-[9.5px] text-slate-700">
                  Model: {RECORDED_SYNTHETIC_BENCHMARK.model} • Eval:{' '}
                  {RECORDED_SYNTHETIC_BENCHMARK.evalFile} ({RECORDED_SYNTHETIC_BENCHMARK.rowsEvaluated}{' '}
                  synthetic rows) • {RECORDED_SYNTHETIC_BENCHMARK.evaluatedAtUtc}
                </div>
                <p>{RECORDED_SYNTHETIC_BENCHMARK.caveat}</p>
              </div>
            </details>
          </div>
        )}

        {/* 4. NATURAL LANGUAGE HABITAT GENERATOR */}
        {subTab === 'generate' && (
          <div className="space-y-2.5">
            <div className="space-y-1.5">
              <label className="block text-[10.5px] font-semibold text-[var(--text-secondary)]">
                Describe Mission &amp; Habitat Requirements
              </label>
              <textarea
                rows={4}
                value={nlPrompt}
                onChange={(e) => setNlPrompt(e.target.value)}
                placeholder="Design a Mars habitat for 6 astronauts for a 180-day mission with 3 decks, prioritizing privacy, efficient storage, and emergency accessibility."
                className="w-full p-2 rounded-lg bg-white border border-[var(--border-subtle)] text-[11px] leading-snug outline-none focus:border-sky-600 resize-none"
              />
              <div className="space-y-1">
                {EXAMPLE_NL_PROMPTS.map((ex, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setNlPrompt(ex)}
                    className="w-full text-left px-2 py-1 rounded-md bg-[var(--surface-elevated)] hover:bg-sky-50 border border-[var(--border-subtle)] text-[10px] text-[var(--text-secondary)] leading-snug cursor-pointer"
                  >
                    Example {i + 1}: {ex}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => void handleNlGenerate(false)}
                disabled={nlLoading || nlPrompt.trim().length < 5}
                className="w-full py-2 px-3 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-colors"
              >
                {nlLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wand2 className="w-3.5 h-3.5" />
                )}
                <span>{nlLoading ? 'Generating Habitat...' : 'Generate Validated Habitat'}</span>
              </button>
            </div>

            {nlError && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 p-2 text-[10.5px] text-rose-900">
                {nlError}
              </div>
            )}

            {nlResult?.status === 'needs_clarification' && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 space-y-2 text-[10.5px]">
                <div className="font-semibold text-amber-950">
                  Essential Mission Details Needed
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-amber-900">
                  {(nlResult.questions ?? []).map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <label className="space-y-0.5">
                    <span className="text-[9.5px] font-semibold">Crew Size</span>
                    <input
                      type="number"
                      min={2}
                      max={12}
                      value={clarifyCrew}
                      onChange={(e) => setClarifyCrew(e.target.value)}
                      className="w-full px-2 py-1 rounded bg-white border border-amber-300"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[9.5px] font-semibold">Duration (days)</span>
                    <input
                      type="number"
                      min={30}
                      max={1000}
                      value={clarifyDays}
                      onChange={(e) => setClarifyDays(e.target.value)}
                      className="w-full px-2 py-1 rounded bg-white border border-amber-300"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[9.5px] font-semibold">Destination Gravity</span>
                    <select
                      value={clarifyGravity}
                      onChange={(e) => setClarifyGravity(e.target.value as '0g' | '1/6g' | '3/8g')}
                      className="w-full px-2 py-1 rounded bg-white border border-amber-300"
                    >
                      <option value="0g">0g (Orbital / Transit)</option>
                      <option value="1/6g">1/6g (Lunar Surface)</option>
                      <option value="3/8g">3/8g (Mars Surface)</option>
                    </select>
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[9.5px] font-semibold">Decks</span>
                    <select
                      value={clarifyDecks}
                      onChange={(e) => setClarifyDecks(e.target.value)}
                      className="w-full px-2 py-1 rounded bg-white border border-amber-300"
                    >
                      <option value="1">1 Deck</option>
                      <option value="2">2 Decks</option>
                      <option value="3">3 Decks</option>
                    </select>
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => void handleNlGenerate(true)}
                  className="w-full py-1.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                >
                  Confirm Parameters &amp; Build Habitat
                </button>
              </div>
            )}

            {nlResult?.status === 'generated' && nlResult.candidate && (
              <div className="rounded-xl bg-white border border-emerald-300 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-xs text-slate-900 truncate">
                    {nlResult.candidate.mission.name}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-mono-telemetry text-[10.5px] font-bold">
                    {nlResult.candidate.report.score}/100
                  </span>
                </div>
                <div className="text-[10px] font-mono-telemetry text-[var(--text-secondary)]">
                  {nlResult.candidate.mission.crewSize} crew • {nlResult.candidate.mission.durationDays}d •{' '}
                  {nlResult.candidate.mission.gravity} • {nlResult.candidate.mission.hull.decks}D •{' '}
                  {nlResult.candidate.zones.length} bays
                </div>
                <p className="text-[10.5px] text-[var(--text-secondary)] leading-snug">
                  {nlResult.rationale}
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={applyGeneratedCandidate}
                    className="flex-1 py-1.5 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    Load into Studio
                  </button>
                  <button
                    type="button"
                    onClick={() => setNlResult(null)}
                    className="px-2.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="pt-1 border-t border-[var(--border-subtle)] text-[9.5px] text-[var(--text-muted)] leading-snug">
          {NON_CERTIFICATION_DISCLAIMER}
        </div>
      </div>

      {/* Chat Composer when on Copilot tab */}
      {subTab === 'chat' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSendQuestion();
          }}
          className="p-2 border-t border-[var(--border-subtle)] bg-white/85 flex items-center gap-1.5"
        >
          <input
            aria-label="Ask Adaption AI Habitat Copilot"
            type="text"
            value={questionInput}
            onChange={(e) => setQuestionInput(e.target.value)}
            placeholder="Ask Copilot about layout, acoustics, egress..."
            className="flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] outline-none focus:border-sky-600"
          />
          <button
            type="submit"
            disabled={chatLoading || questionInput.trim().length < 2}
            aria-label="Send message to Copilot"
            className="p-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-40 text-white cursor-pointer transition-colors shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>
      )}
    </div>
  );
};
