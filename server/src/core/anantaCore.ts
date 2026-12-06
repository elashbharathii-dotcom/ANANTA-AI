import crypto from 'node:crypto';
import type { SqlDatabase } from '../db/database.js';
import type {
  AssistantChatRequest,
  DiscoveryQueryRequest,
} from '../domain/contracts.js';
import {
  AutonomousScholarshipAgent,
  type EvaluatedScholarshipMatch,
  type ExtractedProfileSignals,
  type GuidedProfileQuestion,
} from '../agents/autonomousScholarshipAgent.js';
import {
  type EducationStatsQueryResult,
  EducationStatisticsIntelligenceAgent,
} from '../agents/educationStatisticsAgent.js';
import {
  type DiscoveryAgentResult,
  OpportunityDiscoveryAgent,
} from '../agents/opportunityDiscoveryAgent.js';
import type { AiModelProvider } from './aiProvider.js';
import type { GeminiProvider } from '../gemini/geminiProvider.js';
import { GeminiChatService } from '../gemini/geminiPlatformServices.js';

export interface OrchestratedDiscoveryResponse {
  traceId: string;
  agent: 'opportunity_discovery';
  executionMode: 'deterministic_local' | 'ai_model' | 'degraded_deterministic';
  providerId: string;
  durationMs: number;
  data: DiscoveryAgentResult;
}

export class AnantaCoreOrchestrator {
  private readonly discoveryAgent: OpportunityDiscoveryAgent;
  private readonly eduStatsAgent: EducationStatisticsIntelligenceAgent;
  private readonly autonomousAgent: AutonomousScholarshipAgent;
  private readonly geminiChatService: GeminiChatService | null;
  private consecutiveProviderFailures = 0;
  private circuitOpenUntilMs = 0;

  constructor(
    private readonly db: SqlDatabase,
    private readonly aiProvider: AiModelProvider,
    private readonly options: {
      aiTimeoutMs?: number;
      failureThreshold?: number;
      geminiProvider?: GeminiProvider;
    } = {},
  ) {
    this.discoveryAgent = new OpportunityDiscoveryAgent(db);
    this.eduStatsAgent = new EducationStatisticsIntelligenceAgent(db);
    this.autonomousAgent = new AutonomousScholarshipAgent(db);
    this.geminiChatService = options.geminiProvider
      ? new GeminiChatService(options.geminiProvider)
      : null;
  }

  private isCircuitOpen(nowMs = Date.now()): boolean {
    return nowMs < this.circuitOpenUntilMs;
  }

  async runDiscovery(
    req: DiscoveryQueryRequest,
    route = '/api/v1/discovery/query',
  ): Promise<OrchestratedDiscoveryResponse> {
    const startMs = Date.now();
    const traceId = `core_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const timeoutMs = this.options.aiTimeoutMs ?? 3500;
    const allowAi =
      req.aiConsentGranted &&
      this.aiProvider.providerId !== 'deterministic_only' &&
      !this.isCircuitOpen(startMs);

    const outcome = await this.discoveryAgent.discover(req, {
      aiProvider: this.aiProvider,
      allowAiProvider: allowAi,
      timeoutMs,
    });

    if (outcome.aiInvoked) {
      if (outcome.fallbackTriggered) {
        this.consecutiveProviderFailures += 1;
        if (this.consecutiveProviderFailures >= (this.options.failureThreshold ?? 3)) {
          this.circuitOpenUntilMs = Date.now() + 60_000;
        }
      } else {
        this.consecutiveProviderFailures = 0;
      }
    }

    const executionMode: OrchestratedDiscoveryResponse['executionMode'] =
      outcome.fallbackTriggered
        ? 'degraded_deterministic'
        : outcome.aiInvoked
          ? 'ai_model'
          : 'deterministic_local';

    const durationMs = Math.max(0, Date.now() - startMs);

    // Zero-PII audit record
    await this.db.query(
      `INSERT INTO core_audit_events (
         trace_id, route, agent_name, provider_id, execution_mode,
         fallback_used, result_count, latency_ms
       ) VALUES ($1, $2, 'opportunity_discovery', $3, $4, $5, $6, $7)`,
      [
        traceId,
        route,
        outcome.aiInvoked ? this.aiProvider.providerId : 'deterministic_only',
        executionMode,
        outcome.fallbackTriggered,
        outcome.result.results.length,
        durationMs,
      ],
    );

    return {
      traceId,
      agent: 'opportunity_discovery',
      executionMode,
      providerId: outcome.aiInvoked ? this.aiProvider.providerId : 'deterministic_only',
      durationMs,
      data: outcome.result,
    };
  }

  async runEducationStatsQuestion(
    question: string,
    route = '/api/v1/intelligence/education-stats/query',
  ): Promise<{
    traceId: string;
    agent: 'education_statistics_intelligence';
    durationMs: number;
    data: EducationStatsQueryResult;
  }> {
    const startMs = Date.now();
    const traceId = `core_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const result = await this.eduStatsAgent.answerQuestion(question);
    const durationMs = Math.max(0, Date.now() - startMs);

    await this.db.query(
      `INSERT INTO core_audit_events (
         trace_id, route, agent_name, provider_id, execution_mode,
         fallback_used, result_count, latency_ms
       ) VALUES ($1, $2, 'education_statistics_intelligence', 'deterministic_only', 'deterministic_local', FALSE, $3, $4)`,
      [traceId, route, result.records.length, durationMs],
    );

    return {
      traceId,
      agent: 'education_statistics_intelligence',
      durationMs,
      data: result,
    };
  }

  async runAssistantChat(
    req: AssistantChatRequest,
    route = '/api/v1/assistant/chat',
    syncSubjectId?: string | null,
  ): Promise<{
    traceId: string;
    durationMs: number;
    reply: string;
    geminiUsed: boolean;
    geminiModel: string;
    providerId: string;
    executionMode: 'deterministic_local' | 'ai_model' | 'degraded_deterministic';
    fallbackUsed: boolean;
    fallbackReason: string | null;
    extractedSignals: ExtractedProfileSignals;
    matchedOpportunities: EvaluatedScholarshipMatch[];
    missingProfilePromptFields: string[];
    guidedQuestions: GuidedProfileQuestion[];
    citations: string[];
  }> {
    const startMs = Date.now();
    const traceId = `core_chat_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const storedProfile = (req.scrubbedProfileSummary ?? {}) as Record<string, unknown>;
    const availableDocTypes = req.scrubbedProfileSummary?.availableDocTypes ?? [];

    const outcome = await this.autonomousAgent.discoverAndGuide({
      message: req.message,
      language: req.language,
      aiConsentGranted: req.aiConsentGranted,
      storedProfile,
      availableDocTypes,
      activeOpportunityId: req.activeOpportunityId,
      syncSubjectId: syncSubjectId ?? null,
      aiProvider: this.aiProvider,
      allowAiProvider:
        req.aiConsentGranted &&
        this.aiProvider.providerId !== 'deterministic_only' &&
        !this.isCircuitOpen(startMs),
      timeoutMs: this.options.aiTimeoutMs ?? 3500,
    });

    const geminiOut = this.geminiChatService
      ? await this.geminiChatService.synthesizeGroundedReply({
          traceId,
          userMessage: req.message,
          language: req.language,
          aiConsentGranted: req.aiConsentGranted,
          deterministicReply: outcome.reply,
          extractedSignals: outcome.extractedSignals,
          matchedOpportunities: outcome.matchedOpportunities,
          missingProfilePromptFields: outcome.missingProfilePromptFields,
          guidedQuestions: outcome.guidedQuestions,
          citations: outcome.citations,
        })
      : {
          reply: outcome.reply,
          geminiUsed: false,
          geminiModel: 'deterministic_only',
          fallbackUsed: true,
          fallbackReason: 'GEMINI_SERVICE_UNINITIALIZED',
        };

    const geminiFailedDuringRequest =
      Boolean(req.aiConsentGranted && this.options.geminiProvider?.isConfigured() && !geminiOut.geminiUsed);
    const executionMode: 'deterministic_local' | 'ai_model' | 'degraded_deterministic' =
      geminiOut.geminiUsed
        ? 'ai_model'
        : geminiFailedDuringRequest
          ? 'degraded_deterministic'
          : 'deterministic_local';
    const resolvedProviderId = geminiOut.geminiUsed
      ? `google_genai:${geminiOut.geminiModel}`
      : 'deterministic_only';

    const durationMs = Math.max(0, Date.now() - startMs);
    await this.db.query(
      `INSERT INTO core_audit_events (
         trace_id, route, agent_name, provider_id, execution_mode,
         fallback_used, result_count, latency_ms
       ) VALUES ($1, $2, 'autonomous_scholarship_agent', $3, $4, $5, $6, $7)`,
      [
        traceId,
        route,
        resolvedProviderId,
        executionMode,
        geminiOut.fallbackUsed,
        outcome.matchedOpportunities.length,
        durationMs,
      ],
    );

    return {
      traceId,
      durationMs,
      ...outcome,
      reply: geminiOut.reply,
      geminiUsed: geminiOut.geminiUsed,
      geminiModel: geminiOut.geminiModel,
      providerId: resolvedProviderId,
      executionMode,
      fallbackUsed: geminiOut.fallbackUsed,
      fallbackReason: geminiOut.fallbackReason,
    };
  }
}
