import type {
  AgentAuditLog,
  ConsentGrant,
  LocaleCode,
} from '../domain/schemas';
import {
  prepareScholarshipApplicationDraft,
  runApplicationAssistanceAgent,
  type AssistanceInput,
  type PrepareDraftInput,
} from './assistanceAgent';
import {
  runOpportunityContinuityAgent,
  type ContinuityInput,
} from './continuityAgent';
import {
  createOrchestratorBudget,
  type AgentId,
  type AgentRequest,
  type AgentResponse,
  type OrchestratorBudget,
} from './contracts';
import {
  runOpportunityDiscoveryAgent,
  type DiscoveryQueryInput,
} from './discoveryAgent';
import {
  runDocumentIntelligenceAgent,
  type DocumentIntelligenceInput,
} from './documentAgent';
import {
  runEligibilityIntelligenceAgent,
  type EligibilityCheckInput,
} from './eligibilityAgent';
import {
  runProfileIntelligenceAgent,
  type ProfileQueryInput,
} from './profileAgent';
import {
  runApplicationTrackingAgent,
  type ApplicationTrackingInput,
} from './trackingAgent';
import {
  sendAssistantChatTurn,
  type AssistantChatReply,
} from './remoteCatalogClient';
import type { DocumentIndexRecord, ProfileAttribute } from '../domain/schemas';

export type AuditRecorder = (entry: AgentAuditLog) => void | Promise<void>;

async function executeWithGuardrails<TPayload, TResult>(
  targetAgent: AgentId,
  budget: OrchestratorBudget,
  locale: LocaleCode,
  presentationMode: 'simple' | 'detailed',
  payload: TPayload,
  handler: (req: AgentRequest<TPayload>) => Promise<AgentResponse<TResult>>,
  consent?: ConsentGrant | null,
  recordAudit?: AuditRecorder,
): Promise<AgentResponse<TResult>> {
  // Loop & hop-budget guard
  if (
    budget.visitedAgents.includes(targetAgent) ||
    budget.visitedAgents.length >= budget.maxHops
  ) {
    return {
      traceId: budget.traceId,
      agent: targetAgent,
      ok: false,
      executionMode: 'deterministic_local',
      durationMs: 0,
      error: {
        code: 'LOOP_GUARD',
        message: `Blocked cyclic or over-budget agent hop to "${targetAgent}".`,
      },
    };
  }

  budget.visitedAgents.push(targetAgent);

  const req: AgentRequest<TPayload> = {
    traceId: budget.traceId,
    caller: 'ananta_core',
    targetAgent,
    locale,
    presentationMode,
    budget,
    consent,
    payload,
  };

  let lastError: AgentResponse<TResult> | null = null;
  const attempts = budget.maxRetries + 1;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([
        handler(req),
        new Promise<AgentResponse<TResult>>((resolve) => {
          timeoutHandle = setTimeout(() => {
            resolve({
              traceId: budget.traceId,
              agent: targetAgent,
              ok: false,
              executionMode: 'deterministic_local',
              durationMs: budget.timeoutMs,
              error: {
                code: 'TIMEOUT',
                message: `Agent "${targetAgent}" exceeded ${budget.timeoutMs}ms timeout.`,
              },
            });
          }, budget.timeoutMs);
        }),
      ]);

      if (timeoutHandle) clearTimeout(timeoutHandle);

      if (recordAudit) {
        await recordAudit({
          id: `aaudit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          traceId: budget.traceId,
          agent: targetAgent,
          executionMode: response.executionMode,
          ok: response.ok,
          durationMs: response.durationMs,
          timestamp: Date.now(),
        });
      }

      if (response.ok || response.error?.code !== 'TIMEOUT') {
        return response;
      }
      lastError = response;
    } catch (err) {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      lastError = {
        traceId: budget.traceId,
        agent: targetAgent,
        ok: false,
        executionMode: 'deterministic_local',
        durationMs: 0,
        error: {
          code: 'PROVIDER_ERROR',
          message: err instanceof Error ? err.message : 'Agent execution error',
        },
      };
    }
  }

  return (
    lastError ?? {
      traceId: budget.traceId,
      agent: targetAgent,
      ok: false,
      executionMode: 'deterministic_local',
      durationMs: 0,
      error: { code: 'PROVIDER_ERROR', message: 'Unknown orchestrator failure' },
    }
  );
}

export class AnantaCoreOrchestrator {
  private readonly recordAudit?: AuditRecorder;

  constructor(recordAudit?: AuditRecorder) {
    this.recordAudit = recordAudit;
  }

  // Selective Route 1: Discovery Search & Filtering (Invokes ONLY Agent 2)
  async discoverOpportunities(
    input: DiscoveryQueryInput,
    locale: LocaleCode = 'en',
    presentationMode: 'simple' | 'detailed' = 'simple',
  ) {
    const budget = createOrchestratorBudget({ maxHops: 2, maxRetries: 0 });
    return executeWithGuardrails(
      'opportunity_discovery',
      budget,
      locale,
      presentationMode,
      input,
      runOpportunityDiscoveryAgent,
      null,
      this.recordAudit,
    );
  }

  // Selective Route 2: Opportunity Readiness Check (Invokes ONLY Agents 1, 3, 4)
  async checkOpportunityReadiness(params: {
    profileInput: ProfileQueryInput;
    opportunity: EligibilityCheckInput['opportunity'];
    vaultDocuments: DocumentIntelligenceInput['vaultDocuments'];
    vaultLocked: boolean;
    locale?: LocaleCode;
    presentationMode?: 'simple' | 'detailed';
  }) {
    const locale = params.locale ?? 'en';
    const mode = params.presentationMode ?? 'simple';
    const budget = createOrchestratorBudget({ maxHops: 3, maxRetries: 0 });

    const profileRes = await executeWithGuardrails(
      'profile_intelligence',
      budget,
      locale,
      mode,
      params.profileInput,
      runProfileIntelligenceAgent,
      null,
      this.recordAudit,
    );

    const profileMap = profileRes.data?.scopedProfileMap ?? {};

    const [eligRes, docRes] = await Promise.all([
      executeWithGuardrails(
        'eligibility_intelligence',
        budget,
        locale,
        mode,
        { opportunity: params.opportunity, profileMap },
        runEligibilityIntelligenceAgent,
        null,
        this.recordAudit,
      ),
      executeWithGuardrails(
        'document_intelligence',
        budget,
        locale,
        mode,
        {
          opportunity: params.opportunity,
          vaultDocuments: params.vaultDocuments,
          vaultLocked: params.vaultLocked,
        },
        runDocumentIntelligenceAgent,
        null,
        this.recordAudit,
      ),
    ]);

    return {
      traceId: budget.traceId,
      invokedAgents: [...budget.visitedAgents],
      eligibility: eligRes,
      documents: docRes,
    };
  }

  // Selective Route 3: Application Guidance (Invokes ONLY Agent 5 with explicit consent check)
  async requestGuidance(params: {
    input: AssistanceInput;
    locale?: LocaleCode;
    presentationMode?: 'simple' | 'detailed';
    consent?: ConsentGrant | null;
  }) {
    const budget = createOrchestratorBudget({ maxHops: 2 });
    return executeWithGuardrails(
      'application_assistance',
      budget,
      params.locale ?? 'en',
      params.presentationMode ?? 'simple',
      params.input,
      runApplicationAssistanceAgent,
      params.consent ?? null,
      this.recordAudit,
    );
  }

  // Selective Route 4: Continuity Alerts & Renewals (Invokes ONLY Agent 6)
  async evaluateContinuityAlerts(
    input: ContinuityInput,
    locale: LocaleCode = 'en',
  ) {
    const budget = createOrchestratorBudget({ maxHops: 2, maxRetries: 0 });
    return executeWithGuardrails(
      'opportunity_continuity',
      budget,
      locale,
      'simple',
      input,
      runOpportunityContinuityAgent,
      null,
      this.recordAudit,
    );
  }

  // Selective Route 5: Consent-Gated Scholarship Application Draft Preparation
  async prepareScholarshipApplication(params: {
    input: PrepareDraftInput;
    consent: ConsentGrant | null;
    locale?: LocaleCode;
    presentationMode?: 'simple' | 'detailed';
  }) {
    const budget = createOrchestratorBudget({ maxHops: 4, maxRetries: 0 });
    return executeWithGuardrails(
      'application_assistance',
      budget,
      params.locale ?? 'en',
      params.presentationMode ?? 'simple',
      params.input,
      prepareScholarshipApplicationDraft,
      params.consent,
      this.recordAudit,
    );
  }

  // Selective Route 6: Application Tracking Agent (Agent 7)
  async evaluateApplicationTracking(
    input: ApplicationTrackingInput,
    locale: LocaleCode = 'en',
  ) {
    const budget = createOrchestratorBudget({ maxHops: 2, maxRetries: 0 });
    return executeWithGuardrails(
      'application_tracking',
      budget,
      locale,
      'simple',
      input,
      runApplicationTrackingAgent,
      null,
      this.recordAudit,
    );
  }

  // Selective Route 7: Unified Conversational Assistant Orchestration (Backend + Local Fallback)
  async runUnifiedAssistantTurn(params: {
    message: string;
    locale: LocaleCode;
    profileAttributes: ProfileAttribute[];
    vaultDocuments: DocumentIndexRecord[];
    persistHistory: boolean;
    aiConsentGranted: boolean;
    sessionId?: string;
    activeOpportunityId?: string;
    syncSubjectId?: string;
    authToken?: string | null;
  }): Promise<AssistantChatReply> {
    const profileMap: Record<string, unknown> = {};
    for (const attr of params.profileAttributes) {
      profileMap[attr.key] = attr.value;
    }

    const availableDocTypes = Array.from(
      new Set(
        params.vaultDocuments
          .filter((d) => d.expiresAt === null || d.expiresAt > Date.now())
          .map((d) => d.docType),
      ),
    );

    const remote = await sendAssistantChatTurn({
      message: params.message,
      language: params.locale,
      persistHistory: params.persistHistory,
      aiConsentGranted: params.aiConsentGranted,
      sessionId: params.sessionId,
      activeOpportunityId: params.activeOpportunityId,
      syncSubjectId: params.syncSubjectId,
      token: params.authToken,
      scrubbedProfileSummary: {
        educationLevel:
          typeof profileMap.educationLevel === 'string' ? profileMap.educationLevel : undefined,
        courseType: typeof profileMap.courseType === 'string' ? profileMap.courseType : undefined,
        regionCode: typeof profileMap.regionCode === 'string' ? profileMap.regionCode : undefined,
        gender: typeof profileMap.gender === 'string' ? profileMap.gender : undefined,
        socialCategory:
          typeof profileMap.socialCategory === 'string' ? profileMap.socialCategory : undefined,
        annualHouseholdIncomeInr:
          typeof profileMap.annualHouseholdIncomeInr === 'number'
            ? profileMap.annualHouseholdIncomeInr
            : undefined,
        academicScorePercent:
          typeof profileMap.academicScorePercent === 'number'
            ? profileMap.academicScorePercent
            : undefined,
        hasDisabilityCertificate:
          typeof profileMap.hasDisabilityCertificate === 'boolean'
            ? profileMap.hasDisabilityCertificate
            : undefined,
        isOrphanOrDefenseWard:
          typeof profileMap.isOrphanOrDefenseWard === 'boolean'
            ? profileMap.isOrphanOrDefenseWard
            : undefined,
        attendedGovtSchool:
          typeof profileMap.attendedGovtSchool === 'boolean'
            ? profileMap.attendedGovtSchool
            : undefined,
        availableDocTypes,
      },
    });

    return remote;
  }
}
