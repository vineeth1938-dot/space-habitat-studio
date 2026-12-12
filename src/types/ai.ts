import {
  EvaluationReport,
  GravityRegime,
  HullType,
  MissionConfig,
  RuleViolation,
  ZoneNode,
  ZoneType,
} from './habitat';

export type FindingProvenance = 'verified_rule' | 'engineering_assumption' | 'ai_recommendation';

export type AiFindingSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface AiFinding {
  id: string;
  title: string;
  description: string;
  severity: AiFindingSeverity;
  provenance: FindingProvenance;
  affectedZoneIds: string[];
  recommendedSolution: string;
  expectedImprovement: string;
  reference?: string;
  ruleCode?: string;
  proposedAction?: AiProposedAction;
  validatedAction?: ValidatedAiAction;
}

export type AddableZoneType = Exclude<ZoneType, 'custom'>;

export type AiProposedAction =
  | {
      type: 'move_zone';
      zoneId: string;
      x: number;
      y: number;
      deck?: number;
      reason: string;
    }
  | {
      type: 'resize_zone';
      zoneId: string;
      width: number;
      height: number;
      reason: string;
    }
  | {
      type: 'move_zone_deck';
      zoneId: string;
      targetDeck: number;
      x?: number;
      y?: number;
      reason: string;
    }
  | {
      type: 'rotate_zone';
      zoneId: string;
      rotation: 0 | 90 | 180 | 270;
      reason: string;
    }
  | {
      type: 'add_zone';
      zoneType: AddableZoneType;
      deck?: number;
      x?: number;
      y?: number;
      reason: string;
    }
  | {
      type: 'apply_rule_fix';
      violationId: string;
      reason: string;
    };

export interface ValidatedAiAction {
  action: AiProposedAction;
  valid: boolean;
  rejectionReason?: string;
  beforeScore: number;
  afterScore: number;
  scoreDelta: number;
  resolvedViolationCount: number;
  actionSummary: string;
  previewZones?: ZoneNode[];
  previewMission?: MissionConfig;
}

export interface AiUsageTelemetry {
  model: string;
  endpoint: 'chat_completions' | 'responses' | 'finetuned';
  latencyMs: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  estimatedCredits: number;
}

export interface AiCreditSummary {
  sessionRequests: number;
  sessionInputTokens: number;
  sessionCachedTokens: number;
  sessionOutputTokens: number;
  sessionEstimatedCredits: number;
  dailyBudgetCredits: number;
  remainingBudgetCredits: number;
}

export interface AiServiceStatus {
  backendReachable: boolean;
  adaptionConfigured: boolean;
  adaptionReachable: boolean;
  activeModel: string;
  mode: 'hosted' | 'stack' | 'finetuned' | 'unconfigured';
  availableModels: string[];
  credits: AiCreditSummary;
  errorCode?: string;
  errorMessage?: string;
  disclaimer: string;
}

export interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  findings?: AiFinding[];
  actions?: ValidatedAiAction[];
  references?: string[];
  usage?: AiUsageTelemetry;
  error?: string;
}

export interface CopilotResponse {
  answer: string;
  findings: AiFinding[];
  validatedActions: ValidatedAiAction[];
  rejectedActions: ValidatedAiAction[];
  references: string[];
  usage: AiUsageTelemetry;
  credits: AiCreditSummary;
  disclaimer: string;
}

export interface SafetyAnalysisResponse {
  aiAvailable: boolean;
  aiError?: string;
  summary: string;
  findings: AiFinding[];
  validatedActions: ValidatedAiAction[];
  rejectedActions: ValidatedAiAction[];
  usage?: AiUsageTelemetry;
  credits?: AiCreditSummary;
  disclaimer: string;
}

export interface AiZoneChange {
  zoneId: string;
  label: string;
  changeType: 'moved' | 'resized' | 'deck_changed' | 'rotated' | 'added';
  before?: { deck: number; x: number; y: number; width: number; height: number; rotation: number };
  after: { deck: number; x: number; y: number; width: number; height: number; rotation: number };
  reason: string;
}

export interface AiHardConstraintCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface AiActionDecisionSummary {
  actionSummary: string;
  reason: string;
  scoreDelta?: number;
  rejectionReason?: string;
}

export interface AiProposalCandidate {
  id: string;
  title: string;
  strategySummary: string;
  beforeMission: MissionConfig;
  beforeZones: ZoneNode[];
  beforeReport: EvaluationReport;
  afterMission: MissionConfig;
  afterZones: ZoneNode[];
  afterReport: EvaluationReport;
  changes: AiZoneChange[];
  reasons: string[];
  resolvedViolations: RuleViolation[];
  remainingViolations: RuleViolation[];
  aiGuidedActionsApplied: number;
  aiGuidedActionsRejected: number;
  deterministicBaseline?: {
    score: number;
    criticalCount: number;
    warningCount: number;
    worstEgressM: number;
  };
  optimizationWinner?: 'ai_seeded' | 'deterministic_math' | 'tied';
  acceptedActions?: AiActionDecisionSummary[];
  rejectedActions?: AiActionDecisionSummary[];
  hardConstraintChecks?: AiHardConstraintCheck[];
  resourceImpactSummary?: string;
  sourceBackedNotes?: string[];
  aiAdviceNotes?: string[];
  usage?: AiUsageTelemetry;
  disclaimer: string;
}

export interface AiOptimizeResponse {
  proposal: AiProposalCandidate;
  credits: AiCreditSummary;
}

export interface NaturalLanguageHabitatSpec {
  name: string;
  crewSize: number;
  durationDays: number;
  gravity: GravityRegime;
  hullType: HullType;
  decks: number;
  diameterM?: number;
  lengthM?: number;
  priorities: string[];
  extraZones: AddableZoneType[];
}

export interface NlGenerateResponse {
  status: 'generated' | 'needs_clarification';
  questions?: string[];
  missingFields?: string[];
  parsedSpec?: Partial<NaturalLanguageHabitatSpec>;
  rationale: string;
  candidate?: {
    mission: MissionConfig;
    zones: ZoneNode[];
    report: EvaluationReport;
  };
  usage: AiUsageTelemetry;
  credits: AiCreditSummary;
  disclaimer: string;
}

export interface AiCompareExplainResponse {
  verdictSummary: string;
  keyImprovements: string[];
  tradeOffs: string[];
  recommendedNextSteps: string[];
  usage: AiUsageTelemetry;
  credits: AiCreditSummary;
  disclaimer: string;
}
