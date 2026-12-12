import express, { Request, Response } from 'express';
import { z } from 'zod';
import {
  AiCompareExplainResponse,
  AiFinding,
  AiOptimizeResponse,
  AiServiceStatus,
  CopilotResponse,
  NlGenerateResponse,
  SafetyAnalysisResponse,
} from '../../src/types/ai';
import { LayoutSnapshot, MissionConfig, ZoneNode } from '../../src/types/habitat';
import {
  buildHabitatEngineeringContext,
  buildHabitatFromNaturalSpec,
  computeZoneChangesDiff,
  diffViolations,
  generateDeterministicSafetyFindings,
  NON_CERTIFICATION_DISCLAIMER,
  validateActionBatch,
} from '../../src/engine/aiActionValidator';
import { autoOptimizeLayout } from '../../src/engine/autoOptimize';
import { sanitizeMissionConfig, sanitizeZoneNode } from '../../src/engine/hullMath';
import { evaluateHabitat } from '../../src/engine/ruleEngine';
import { AdaptionApiError, AdaptionClient } from '../adaptionClient';

const MissionInputSchema = z.object({
  name: z.string().min(1).max(80),
  crewSize: z.number().finite().min(1).max(20),
  durationDays: z.number().finite().min(1).max(2000),
  gravity: z.enum(['0g', '1/6g', '3/8g']),
  hull: z.object({
    type: z.enum(['rigid_cylinder', 'inflatable', 'surface_dome']),
    diameter: z.number().finite().min(2).max(25),
    length: z.number().finite().min(2).max(40),
    decks: z.number().finite().min(1).max(3),
    wallThickness: z.number().finite().min(0.05).max(1.5),
  }),
});

const ZoneInputSchema = z
  .object({
    id: z.string().min(1).max(80),
    type: z.string().min(1).max(40),
    label: z.string().max(80).optional(),
    deck: z.number().finite().optional(),
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite().min(0.5).max(20),
    height: z.number().finite().min(0.5).max(20),
    zHeight: z.number().finite().optional(),
    rotation: z.number().finite().optional(),
    locked: z.boolean().optional(),
    customSpec: z
      .object({
        color: z.string().max(32),
        noiseEmitDba: z.number().finite(),
        illuminanceLux: z.number().finite(),
        isWaterMassShield: z.boolean(),
        shortLabel: z.string().max(24).optional(),
      })
      .optional(),
  })
  .passthrough();

const CopilotReqSchema = z.object({
  question: z.string().trim().min(2).max(1200),
  mission: MissionInputSchema,
  zones: z.array(ZoneInputSchema).max(64),
  activeDeck: z.number().int().min(0).max(2).default(0),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(1500),
      })
    )
    .max(10)
    .default([]),
});

const AnalyzeReqSchema = z.object({
  mission: MissionInputSchema,
  zones: z.array(ZoneInputSchema).max(64),
  activeDeck: z.number().int().min(0).max(2).default(0),
});

const OptimizeReqSchema = z.object({
  mission: MissionInputSchema,
  zones: z.array(ZoneInputSchema).max(64),
  activeDeck: z.number().int().min(0).max(2).default(0),
  goal: z.string().trim().max(400).optional(),
});

const GenerateHabitatReqSchema = z.object({
  prompt: z.string().trim().min(4).max(1500),
  clarifications: z
    .object({
      crewSize: z.number().int().min(2).max(12).optional(),
      durationDays: z.number().int().min(30).max(1000).optional(),
      gravity: z.enum(['0g', '1/6g', '3/8g']).optional(),
      decks: z.number().int().min(1).max(3).optional(),
      hullType: z.enum(['rigid_cylinder', 'inflatable', 'surface_dome']).optional(),
    })
    .optional(),
});

const CompareExplainReqSchema = z.object({
  baseline: z.object({
    name: z.string().min(1).max(80),
    mission: MissionInputSchema,
    zones: z.array(ZoneInputSchema).max(64),
  }),
  candidate: z.object({
    name: z.string().min(1).max(80),
    mission: MissionInputSchema,
    zones: z.array(ZoneInputSchema).max(64),
  }),
});

const RawLlmActionSchema = z.object({
  type: z.enum([
    'move_zone',
    'resize_zone',
    'move_zone_deck',
    'rotate_zone',
    'add_zone',
    'apply_rule_fix',
  ]),
  zoneId: z.string().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  deck: z.number().int().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  targetDeck: z.number().int().optional(),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
  zoneType: z
    .enum([
      'crew_quarters',
      'galley',
      'hygiene',
      'exercise',
      'eclss',
      'medical',
      'airlock',
      'storm_shelter',
      'stowage',
    ])
    .optional(),
  violationId: z.string().optional(),
  reason: z.string().min(1).max(320),
});

const LlmCopilotOutputSchema = z.object({
  answer: z.string().min(1).max(4000),
  findings: z
    .array(
      z.object({
        title: z.string().min(1).max(140),
        description: z.string().min(1).max(600),
        severity: z.enum(['critical', 'high', 'medium', 'low']),
        affectedZoneIds: z.array(z.string()).max(16).default([]),
        recommendedSolution: z.string().min(1).max(500),
        expectedImprovement: z.string().min(1).max(250),
        reference: z.string().max(180).optional(),
      })
    )
    .max(8)
    .default([]),
  recommendedActions: z.array(RawLlmActionSchema).max(6).default([]),
  references: z.array(z.string().max(180)).max(8).default([]),
});

const LlmSafetyOutputSchema = z.object({
  summary: z.string().min(1).max(1600),
  additionalFindings: z
    .array(
      z.object({
        title: z.string().min(1).max(140),
        description: z.string().min(1).max(600),
        severity: z.enum(['critical', 'high', 'medium', 'low']),
        affectedZoneIds: z.array(z.string()).max(16).default([]),
        recommendedSolution: z.string().min(1).max(500),
        expectedImprovement: z.string().min(1).max(250),
        reference: z.string().max(180).optional(),
        action: RawLlmActionSchema.optional(),
      })
    )
    .max(8)
    .default([]),
});

const LlmOptimizeOutputSchema = z.object({
  strategySummary: z.string().min(1).max(1200),
  reasons: z.array(z.string().min(1).max(280)).max(8).default([]),
  proposedActions: z.array(RawLlmActionSchema).max(8).default([]),
});

const LlmNlGenerateOutputSchema = z.object({
  needsClarification: z.boolean(),
  missingFields: z.array(z.string().max(60)).max(6).default([]),
  questions: z.array(z.string().max(240)).max(5).default([]),
  rationale: z.string().min(1).max(1200),
  spec: z
    .object({
      name: z.string().min(1).max(80).default('AI Mission Habitat'),
      crewSize: z.number().int().min(2).max(12).nullable().optional(),
      durationDays: z.number().int().min(30).max(1000).nullable().optional(),
      gravity: z.enum(['0g', '1/6g', '3/8g']).nullable().optional(),
      hullType: z.enum(['rigid_cylinder', 'inflatable', 'surface_dome']).nullable().optional(),
      decks: z.number().int().min(1).max(3).nullable().optional(),
      diameterM: z.number().min(4.2).max(12).nullable().optional(),
      lengthM: z.number().min(6).max(20).nullable().optional(),
      priorities: z.array(z.string().max(80)).max(8).default([]),
      extraZones: z
        .array(
          z.enum([
            'crew_quarters',
            'galley',
            'hygiene',
            'exercise',
            'eclss',
            'medical',
            'airlock',
            'storm_shelter',
            'stowage',
          ])
        )
        .max(6)
        .default([]),
    })
    .optional(),
});

const LlmCompareOutputSchema = z.object({
  verdictSummary: z.string().min(1).max(1500),
  keyImprovements: z.array(z.string().min(1).max(300)).max(8).default([]),
  tradeOffs: z.array(z.string().min(1).max(300)).max(8).default([]),
  recommendedNextSteps: z.array(z.string().min(1).max(300)).max(6).default([]),
});

function sanitizeZonesInput(rawZones: unknown[], mission: MissionConfig): ZoneNode[] {
  return rawZones
    .map((z, idx) => sanitizeZoneNode(z, mission.hull, idx))
    .filter((z): z is ZoneNode => z !== null);
}

function handleAiError(res: Response, err: unknown): void {
  if (err instanceof AdaptionApiError) {
    res.status(err.statusCode).json({
      error: err.code,
      message: err.message,
      disclaimer: NON_CERTIFICATION_DISCLAIMER,
    });
    return;
  }
  const msg = err instanceof Error ? err.message : 'Unexpected server error';
  res.status(500).json({
    error: 'INTERNAL_SERVER_ERROR',
    message: msg,
    disclaimer: NON_CERTIFICATION_DISCLAIMER,
  });
}

const ACTION_OBJECT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    type: {
      type: 'string',
      enum: ['move_zone', 'resize_zone', 'move_zone_deck', 'rotate_zone', 'add_zone', 'apply_rule_fix'],
    },
    zoneId: { type: 'string' },
    x: { type: 'number' },
    y: { type: 'number' },
    deck: { type: 'integer' },
    width: { type: 'number' },
    height: { type: 'number' },
    targetDeck: { type: 'integer' },
    rotation: { type: 'integer', enum: [0, 90, 180, 270] },
    zoneType: {
      type: 'string',
      enum: [
        'crew_quarters',
        'galley',
        'hygiene',
        'exercise',
        'eclss',
        'medical',
        'airlock',
        'storm_shelter',
        'stowage',
      ],
    },
    violationId: { type: 'string' },
    reason: { type: 'string' },
  },
  required: ['type', 'reason'],
};

const SYSTEM_BASE_PROMPT = `You are the Adaption AI Spacecraft Habitability Engineer embedded in Space Habitat Studio.
Analyze ONLY the exact numerical geometry, NASA-STD-3001 Vol 2 rule telemetry, A* egress distances, acoustics, contamination distances, airflow, and mission parameters provided in the JSON context.
Rules:
1. Never claim any layout is officially NASA-certified or flight-approved.
2. Never invent rooms, coordinates, or compliance numbers not present in the context.
3. Prefer verified NASA-STD-3001 Vol 2 references (§6.2 CO2/IMV, §6.6 Acoustics <=50 dBA sleep, §7.4 Bio-isolation >=3.0m, §8.2 Net Habitable Volume >=15-25 m³/crew, §8.7-1 Lighting >=108 lux, [V2 6095] Water-Wall shielding, [V2 8011] 0g local vertical) and HIDH NASA/SP-2010-3407.
4. When recommending layout edits, provide concrete structured actions using exact zoneId or violationId values from the context.`;

export function createAiRouter(adaptionClient: AdaptionClient) {
  const router = express.Router();

  router.get('/status', async (_req: Request, res: Response) => {
    const avail = await adaptionClient.checkAvailability(false);
    const payload: AiServiceStatus = {
      backendReachable: true,
      adaptionConfigured: avail.configured,
      adaptionReachable: avail.reachable,
      activeModel: avail.activeModel,
      mode: avail.mode,
      availableModels: avail.availableModels,
      credits: adaptionClient.budgetTracker.getSummary(),
      errorCode: avail.errorCode,
      errorMessage: avail.errorMessage,
      disclaimer: NON_CERTIFICATION_DISCLAIMER,
    };
    res.json(payload);
  });

  router.post('/copilot', async (req: Request, res: Response) => {
    const parsedReq = CopilotReqSchema.safeParse(req.body);
    if (!parsedReq.success) {
      res.status(400).json({
        error: 'INVALID_REQUEST',
        message: parsedReq.error.issues[0]?.message ?? 'Invalid copilot request body.',
      });
      return;
    }

    try {
      const mission = sanitizeMissionConfig(parsedReq.data.mission as MissionConfig);
      const zones = sanitizeZonesInput(parsedReq.data.zones, mission);
      const report = evaluateHabitat(mission, zones);
      const ctx = buildHabitatEngineeringContext(mission, zones, report, {
        activeDeck: parsedReq.data.activeDeck,
      });

      const completion = await adaptionClient.runStructuredCompletion({
        schemaName: 'habitat_copilot_response',
        zodSchema: LlmCopilotOutputSchema,
        systemPrompt: SYSTEM_BASE_PROMPT,
        userPrompt: JSON.stringify({
          task: 'Answer the designer engineering question accurately using the live habitat state and propose validated actions where helpful.',
          question: parsedReq.data.question,
          conversationHistory: parsedReq.data.history,
          habitatContext: ctx,
        }),
        jsonSchema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            answer: { type: 'string' },
            findings: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  description: { type: 'string' },
                  severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
                  affectedZoneIds: { type: 'array', items: { type: 'string' } },
                  recommendedSolution: { type: 'string' },
                  expectedImprovement: { type: 'string' },
                  reference: { type: 'string' },
                },
                required: ['title', 'description', 'severity', 'recommendedSolution', 'expectedImprovement'],
              },
            },
            recommendedActions: {
              type: 'array',
              items: ACTION_OBJECT_SCHEMA,
            },
            references: { type: 'array', items: { type: 'string' } },
          },
          required: ['answer', 'findings', 'recommendedActions', 'references'],
        },
      });

      const batch = validateActionBatch(
        mission,
        zones,
        completion.data.recommendedActions,
        parsedReq.data.activeDeck
      );

      const zoneIdSet = new Set(zones.map((z) => z.id));
      const findings: AiFinding[] = completion.data.findings.map((f, idx) => ({
        id: `ai-cop-${idx + 1}`,
        title: f.title,
        description: f.description,
        severity: f.severity,
        provenance: 'ai_recommendation',
        affectedZoneIds: f.affectedZoneIds.filter((id) => zoneIdSet.has(id)),
        recommendedSolution: f.recommendedSolution,
        expectedImprovement: f.expectedImprovement,
        reference: f.reference,
      }));

      const out: CopilotResponse = {
        answer: completion.data.answer,
        findings,
        validatedActions: batch.validatedActions,
        rejectedActions: batch.rejectedActions,
        references: completion.data.references,
        usage: completion.usage,
        credits: adaptionClient.budgetTracker.getSummary(),
        disclaimer: NON_CERTIFICATION_DISCLAIMER,
      };
      res.json(out);
    } catch (err) {
      handleAiError(res, err);
    }
  });

  router.post('/analyze', async (req: Request, res: Response) => {
    const parsedReq = AnalyzeReqSchema.safeParse(req.body);
    if (!parsedReq.success) {
      res.status(400).json({
        error: 'INVALID_REQUEST',
        message: parsedReq.error.issues[0]?.message ?? 'Invalid safety analysis payload.',
      });
      return;
    }

    const mission = sanitizeMissionConfig(parsedReq.data.mission as MissionConfig);
    const zones = sanitizeZonesInput(parsedReq.data.zones, mission);
    const report = evaluateHabitat(mission, zones);
    const baseFindings = generateDeterministicSafetyFindings(
      mission,
      zones,
      report,
      parsedReq.data.activeDeck
    );

    if (!adaptionClient.isConfigured()) {
      const offlineResp: SafetyAnalysisResponse = {
        aiAvailable: false,
        aiError: 'ADAPTION_API_KEY is not configured; showing verified deterministic & engineering findings only.',
        summary: `Deterministic audit detected ${report.criticalCount} critical and ${report.warningCount} warning item(s) across ${zones.length} module(s) (${report.score}/100).`,
        findings: baseFindings,
        validatedActions: baseFindings
          .map((f) => f.validatedAction)
          .filter((a): a is NonNullable<typeof a> => Boolean(a)),
        rejectedActions: [],
        disclaimer: NON_CERTIFICATION_DISCLAIMER,
      };
      res.json(offlineResp);
      return;
    }

    try {
      const ctx = buildHabitatEngineeringContext(mission, zones, report, {
        activeDeck: parsedReq.data.activeDeck,
      });
      const completion = await adaptionClient.runStructuredCompletion({
        schemaName: 'habitat_safety_analysis',
        zodSchema: LlmSafetyOutputSchema,
        systemPrompt: SYSTEM_BASE_PROMPT,
        userPrompt: JSON.stringify({
          task: 'Identify deeper human-factors, privacy, circulation bottlenecks, multi-deck connectivity, and stowage accessibility issues NOT already covered by verifiedViolations.',
          habitatContext: ctx,
        }),
        jsonSchema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            summary: { type: 'string' },
            additionalFindings: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  description: { type: 'string' },
                  severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
                  affectedZoneIds: { type: 'array', items: { type: 'string' } },
                  recommendedSolution: { type: 'string' },
                  expectedImprovement: { type: 'string' },
                  reference: { type: 'string' },
                  action: ACTION_OBJECT_SCHEMA,
                },
                required: ['title', 'description', 'severity', 'recommendedSolution', 'expectedImprovement'],
              },
            },
          },
          required: ['summary', 'additionalFindings'],
        },
      });

      const zoneIdSet = new Set(zones.map((z) => z.id));
      const rawActions = completion.data.additionalFindings
        .map((f) => f.action)
        .filter((a): a is NonNullable<typeof a> => Boolean(a));
      const batch = validateActionBatch(mission, zones, rawActions, parsedReq.data.activeDeck);

      const aiFindings: AiFinding[] = completion.data.additionalFindings.map((f, idx) => {
        const matchedValidated = batch.validatedActions.find(
          (va) => va.action.reason === f.action?.reason
        );
        return {
          id: `ai-safety-${idx + 1}`,
          title: f.title,
          description: f.description,
          severity: f.severity,
          provenance: 'ai_recommendation',
          affectedZoneIds: f.affectedZoneIds.filter((id) => zoneIdSet.has(id)),
          recommendedSolution: f.recommendedSolution,
          expectedImprovement: f.expectedImprovement,
          reference: f.reference,
          validatedAction: matchedValidated,
        };
      });

      const resp: SafetyAnalysisResponse = {
        aiAvailable: true,
        summary: completion.data.summary,
        findings: [...baseFindings, ...aiFindings],
        validatedActions: batch.validatedActions,
        rejectedActions: batch.rejectedActions,
        usage: completion.usage,
        credits: adaptionClient.budgetTracker.getSummary(),
        disclaimer: NON_CERTIFICATION_DISCLAIMER,
      };
      res.json(resp);
    } catch (err) {
      // Graceful degraded fallback: return verified deterministic findings + explicit AI error
      const msg = err instanceof Error ? err.message : 'Adaption request failed';
      const fallbackResp: SafetyAnalysisResponse = {
        aiAvailable: false,
        aiError: msg,
        summary: `Adaption enrichment unavailable (${msg}). Showing verified NASA-STD-3001 rule findings only.`,
        findings: baseFindings,
        validatedActions: [],
        rejectedActions: [],
        credits: adaptionClient.budgetTracker.getSummary(),
        disclaimer: NON_CERTIFICATION_DISCLAIMER,
      };
      res.json(fallbackResp);
    }
  });

  router.post('/optimize', async (req: Request, res: Response) => {
    const parsedReq = OptimizeReqSchema.safeParse(req.body);
    if (!parsedReq.success) {
      res.status(400).json({
        error: 'INVALID_REQUEST',
        message: parsedReq.error.issues[0]?.message ?? 'Invalid optimization payload.',
      });
      return;
    }

    try {
      const mission = sanitizeMissionConfig(parsedReq.data.mission as MissionConfig);
      const zones = sanitizeZonesInput(parsedReq.data.zones, mission);
      const beforeReport = evaluateHabitat(mission, zones);
      const ctx = buildHabitatEngineeringContext(mission, zones, beforeReport, {
        activeDeck: parsedReq.data.activeDeck,
      });

      const completion = await adaptionClient.runStructuredCompletion({
        schemaName: 'habitat_ai_optimize_plan',
        zodSchema: LlmOptimizeOutputSchema,
        systemPrompt: SYSTEM_BASE_PROMPT,
        userPrompt: JSON.stringify({
          task: 'Propose strategic zone moves, deck assignments, or missing safety zones to maximize habitability, acoustic privacy, circulation, multi-deck balance, and NASA-STD-3001 compliance.',
          designerGoal: parsedReq.data.goal || 'Maximize readiness score, acoustic privacy, storage efficiency, and A* egress.',
          habitatContext: ctx,
        }),
        jsonSchema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            strategySummary: { type: 'string' },
            reasons: { type: 'array', items: { type: 'string' } },
            proposedActions: { type: 'array', items: ACTION_OBJECT_SCHEMA },
          },
          required: ['strategySummary', 'reasons', 'proposedActions'],
        },
      });

      // 1. Independently validate every AI-proposed action
      const batch = validateActionBatch(
        mission,
        zones,
        completion.data.proposedActions,
        parsedReq.data.activeDeck
      );

      // 2. Run mathematical optimizer on BOTH AI-guided seed AND original seed, pick strictly best verified candidate
      const aiSeededOpt = autoOptimizeLayout(batch.finalMission, batch.finalZones, 42);
      const baselineOpt = autoOptimizeLayout(mission, zones, 42);

      const useAiSeeded =
        aiSeededOpt.afterReport.score > baselineOpt.afterReport.score ||
        (aiSeededOpt.afterReport.score === baselineOpt.afterReport.score &&
          aiSeededOpt.afterReport.criticalCount <= baselineOpt.afterReport.criticalCount);

      const chosenZones = useAiSeeded ? aiSeededOpt.zones : baselineOpt.zones;
      const chosenReport = useAiSeeded ? aiSeededOpt.afterReport : baselineOpt.afterReport;

      const reasonMap = new Map<string, string>();
      for (const va of batch.validatedActions) {
        if ('zoneId' in va.action && va.action.zoneId) {
          reasonMap.set(va.action.zoneId, va.action.reason);
        }
      }

      const changes = computeZoneChangesDiff(zones, chosenZones, reasonMap);
      const { resolvedViolations, remainingViolations } = diffViolations(
        beforeReport.violations,
        chosenReport.violations
      );

      const out: AiOptimizeResponse = {
        proposal: {
          id: `ai-opt-${Date.now().toString(36)}`,
          title: 'Adaption AI + Mathematical Hybrid Optimization',
          strategySummary: completion.data.strategySummary,
          beforeMission: mission,
          beforeZones: zones,
          beforeReport,
          afterMission: batch.finalMission,
          afterZones: chosenZones,
          afterReport: chosenReport,
          changes,
          reasons:
            completion.data.reasons.length > 0
              ? completion.data.reasons
              : [completion.data.strategySummary],
          resolvedViolations,
          remainingViolations,
          aiGuidedActionsApplied: batch.validatedActions.length,
          aiGuidedActionsRejected: batch.rejectedActions.length,
          usage: completion.usage,
          disclaimer: NON_CERTIFICATION_DISCLAIMER,
        },
        credits: adaptionClient.budgetTracker.getSummary(),
      };
      res.json(out);
    } catch (err) {
      handleAiError(res, err);
    }
  });

  router.post('/generate-habitat', async (req: Request, res: Response) => {
    const parsedReq = GenerateHabitatReqSchema.safeParse(req.body);
    if (!parsedReq.success) {
      res.status(400).json({
        error: 'INVALID_REQUEST',
        message: parsedReq.error.issues[0]?.message ?? 'Invalid natural-language generation payload.',
      });
      return;
    }

    try {
      const completion = await adaptionClient.runStructuredCompletion({
        schemaName: 'nl_habitat_spec',
        zodSchema: LlmNlGenerateOutputSchema,
        systemPrompt: `${SYSTEM_BASE_PROMPT}
Extract mission parameters from the user's natural language habitat request.
CRITICAL RULE (#13): Never silently invent essential mission requirements if missing from BOTH the prompt AND clarifications!
Essential requirements are: (1) crewSize, (2) durationDays, and (3) gravity/destination ('0g' LEO/deep-space, '1/6g' Lunar, '3/8g' Mars).
If any of those 3 are missing, set needsClarification=true, list missingFields, and provide clear clarification questions while filling only fields that were explicitly stated.`,
        userPrompt: JSON.stringify({
          prompt: parsedReq.data.prompt,
          clarifications: parsedReq.data.clarifications ?? {},
        }),
        jsonSchema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            needsClarification: { type: 'boolean' },
            missingFields: { type: 'array', items: { type: 'string' } },
            questions: { type: 'array', items: { type: 'string' } },
            rationale: { type: 'string' },
            spec: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                crewSize: { type: ['integer', 'null'] },
                durationDays: { type: ['integer', 'null'] },
                gravity: { type: ['string', 'null'], enum: ['0g', '1/6g', '3/8g', null] },
                hullType: { type: ['string', 'null'], enum: ['rigid_cylinder', 'inflatable', 'surface_dome', null] },
                decks: { type: ['integer', 'null'] },
                diameterM: { type: ['number', 'null'] },
                lengthM: { type: ['number', 'null'] },
                priorities: { type: 'array', items: { type: 'string' } },
                extraZones: { type: 'array', items: { type: 'string' } },
              },
            },
          },
          required: ['needsClarification', 'missingFields', 'questions', 'rationale'],
        },
      });

      const mergedSpec = {
        name: completion.data.spec?.name || 'AI Mission Habitat',
        crewSize: parsedReq.data.clarifications?.crewSize ?? completion.data.spec?.crewSize ?? null,
        durationDays:
          parsedReq.data.clarifications?.durationDays ?? completion.data.spec?.durationDays ?? null,
        gravity: parsedReq.data.clarifications?.gravity ?? completion.data.spec?.gravity ?? null,
        hullType:
          parsedReq.data.clarifications?.hullType ?? completion.data.spec?.hullType ?? 'rigid_cylinder',
        decks: parsedReq.data.clarifications?.decks ?? completion.data.spec?.decks ?? 2,
        diameterM: completion.data.spec?.diameterM ?? undefined,
        lengthM: completion.data.spec?.lengthM ?? undefined,
        priorities: completion.data.spec?.priorities ?? [],
        extraZones: completion.data.spec?.extraZones ?? [],
      };

      const missingEssential: string[] = [];
      if (!mergedSpec.crewSize) missingEssential.push('crewSize');
      if (!mergedSpec.durationDays) missingEssential.push('durationDays');
      if (!mergedSpec.gravity) missingEssential.push('gravity');

      if (completion.data.needsClarification || missingEssential.length > 0) {
        const resp: NlGenerateResponse = {
          status: 'needs_clarification',
          missingFields: Array.from(
            new Set([...completion.data.missingFields, ...missingEssential])
          ),
          questions:
            completion.data.questions.length > 0
              ? completion.data.questions
              : ['Please specify missing mission parameters: crew size, duration (days), and gravity/destination.'],
          parsedSpec: {
            name: mergedSpec.name,
            crewSize: mergedSpec.crewSize ?? undefined,
            durationDays: mergedSpec.durationDays ?? undefined,
            gravity: mergedSpec.gravity ?? undefined,
            hullType: mergedSpec.hullType ?? 'rigid_cylinder',
            decks: mergedSpec.decks ?? 2,
          },
          rationale: completion.data.rationale,
          usage: completion.usage,
          credits: adaptionClient.budgetTracker.getSummary(),
          disclaimer: NON_CERTIFICATION_DISCLAIMER,
        };
        res.json(resp);
        return;
      }

      const candidate = buildHabitatFromNaturalSpec({
        name: mergedSpec.name,
        crewSize: mergedSpec.crewSize!,
        durationDays: mergedSpec.durationDays!,
        gravity: mergedSpec.gravity!,
        hullType: mergedSpec.hullType ?? 'rigid_cylinder',
        decks: mergedSpec.decks ?? 2,
        diameterM: mergedSpec.diameterM,
        lengthM: mergedSpec.lengthM,
        priorities: mergedSpec.priorities,
        extraZones: mergedSpec.extraZones,
      });

      const resp: NlGenerateResponse = {
        status: 'generated',
        parsedSpec: {
          name: candidate.mission.name,
          crewSize: candidate.mission.crewSize,
          durationDays: candidate.mission.durationDays,
          gravity: candidate.mission.gravity,
          hullType: candidate.mission.hull.type,
          decks: candidate.mission.hull.decks,
        },
        rationale: completion.data.rationale,
        candidate,
        usage: completion.usage,
        credits: adaptionClient.budgetTracker.getSummary(),
        disclaimer: NON_CERTIFICATION_DISCLAIMER,
      };
      res.json(resp);
    } catch (err) {
      handleAiError(res, err);
    }
  });

  router.post('/compare-explain', async (req: Request, res: Response) => {
    const parsedReq = CompareExplainReqSchema.safeParse(req.body);
    if (!parsedReq.success) {
      res.status(400).json({
        error: 'INVALID_REQUEST',
        message: parsedReq.error.issues[0]?.message ?? 'Invalid compare-explain payload.',
      });
      return;
    }

    try {
      const mA = sanitizeMissionConfig(parsedReq.data.baseline.mission as MissionConfig);
      const zA = sanitizeZonesInput(parsedReq.data.baseline.zones, mA);
      const rA = evaluateHabitat(mA, zA);
      const snapA: LayoutSnapshot = {
        id: 'baseline',
        name: parsedReq.data.baseline.name,
        timestamp: Date.now(),
        mission: mA,
        zones: zA,
        report: rA,
      };

      const mB = sanitizeMissionConfig(parsedReq.data.candidate.mission as MissionConfig);
      const zB = sanitizeZonesInput(parsedReq.data.candidate.zones, mB);
      const rB = evaluateHabitat(mB, zB);

      const ctxB = buildHabitatEngineeringContext(mB, zB, rB, { compareBaseline: snapA });
      const changes = computeZoneChangesDiff(zA, zB);

      const completion = await adaptionClient.runStructuredCompletion({
        schemaName: 'compare_trade_study_explanation',
        zodSchema: LlmCompareOutputSchema,
        systemPrompt: SYSTEM_BASE_PROMPT,
        userPrompt: JSON.stringify({
          task: 'Explain the actual deterministic differences between Candidate B and Baseline A using ONLY the calculated deltas provided.',
          candidateContext: ctxB,
          layoutChanges: changes,
        }),
        jsonSchema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            verdictSummary: { type: 'string' },
            keyImprovements: { type: 'array', items: { type: 'string' } },
            tradeOffs: { type: 'array', items: { type: 'string' } },
            recommendedNextSteps: { type: 'array', items: { type: 'string' } },
          },
          required: ['verdictSummary', 'keyImprovements', 'tradeOffs', 'recommendedNextSteps'],
        },
      });

      const out: AiCompareExplainResponse = {
        ...completion.data,
        usage: completion.usage,
        credits: adaptionClient.budgetTracker.getSummary(),
        disclaimer: NON_CERTIFICATION_DISCLAIMER,
      };
      res.json(out);
    } catch (err) {
      handleAiError(res, err);
    }
  });

  return router;
}
