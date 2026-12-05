import type { AppEnv } from '../config/env.js';
import type { SqlDatabase } from '../db/database.js';
import { GeminiService } from '../gemini/geminiService.js';
import type { UploadedMultimodalFile } from '../gemini/schemas.js';
import {
  AutonomousScholarshipAgent,
  evaluateFourStateEligibility,
  extractStudentProfileFromNL,
  type ExtractedProfileSignals,
  type FourStateEligibilityStatus,
} from './autonomousScholarshipAgent.js';
import {
  DeadlineMonitoringAgent as CoreDeadlineMonitoringAgent,
  DuplicateDetectionAgent as CoreDuplicateDetectionAgent,
  DataQualityMonitoringAgent as CoreDataQualityAuditAgent,
  SourceVerificationAgent as CoreSourceVerificationAgent,
} from './dataIntelligenceAgents.js';
import { OpportunityDiscoveryAgent } from './opportunityDiscoveryAgent.js';
import {
  NotificationAndChatRepository,
  scrubSensitiveIdentifiers,
} from '../repositories/notificationAndChatRepository.js';
import { OpportunityRepository } from '../repositories/opportunityRepository.js';
import type { AiModelProvider } from '../core/aiProvider.js';

export type NamedProductionAgent =
  | 'ScholarshipDiscoveryAgent'
  | 'EligibilityMatchingAgent'
  | 'DeadlineMonitoringAgent'
  | 'DocumentIntelligenceAgent'
  | 'GeminiReasoningAgent'
  | 'SourceVerificationAgent'
  | 'ApplicationAssistanceAgent';

export const SEVEN_AGENT_ROSTER: Array<{
  agentName: NamedProductionAgent;
  responsibility: string;
  deterministicOnly: boolean;
}> = [
  {
    agentName: 'ScholarshipDiscoveryAgent',
    responsibility:
      'Discovers verified central, state, UT, fellowship, internship, and foundation opportunities matching query/region facets.',
    deterministicOnly: true,
  },
  {
    agentName: 'EligibilityMatchingAgent',
    responsibility:
      'Evaluates 4-state deterministic eligibility rules with explicit met/unmet/missing reasons and financial aid breakdown.',
    deterministicOnly: true,
  },
  {
    agentName: 'DeadlineMonitoringAgent',
    responsibility: 'Tracks upcoming deadlines, sweeps expired cycles cleanly, and updates deadline change audits.',
    deterministicOnly: true,
  },
  {
    agentName: 'DocumentIntelligenceAgent',
    responsibility:
      'Audits required mandatory certificates vs available Vault doc types and sanitizes uploaded file metadata safely.',
    deterministicOnly: true,
  },
  {
    agentName: 'GeminiReasoningAgent',
    responsibility:
      'Interprets messy natural-language queries, summarizes unstructured notices, and generates guided next-step explanations without overriding rules.',
    deterministicOnly: false,
  },
  {
    agentName: 'SourceVerificationAgent',
    responsibility: 'Validates HTTPS domain allowlists, rate-limited portal health checks, and metadata provenance.',
    deterministicOnly: true,
  },
  {
    agentName: 'ApplicationAssistanceAgent',
    responsibility:
      'Builds consent-gated personalized checklists and guided official portal submission steps (requires explicit user confirmation to save).',
    deterministicOnly: true,
  },
];

export type FullTwelveAgentName =
  | 'ProfileUnderstandingAgent'
  | NamedProductionAgent
  | 'DuplicateDetectionAgent'
  | 'RecommendationRankingAgent'
  | 'NotificationAlertAgent'
  | 'DataQualityAuditAgent';

export const TWELVE_AGENT_ROSTER: Array<{
  agentName: FullTwelveAgentName;
  responsibility: string;
  allowedTools: string[];
  deterministicOnly: boolean;
}> = [
  {
    agentName: 'ProfileUnderstandingAgent',
    responsibility: 'Extracts normalized non-PII academic, domicile, and household eligibility predicates cleanly.',
    allowedTools: ['scrub_pii', 'extract_profile_signals'],
    deterministicOnly: true,
  },
  {
    agentName: 'ScholarshipDiscoveryAgent',
    responsibility: 'Queries verified central, state/UT, statutory, and foundation scholarship indexes.',
    allowedTools: ['query_verified_catalog'],
    deterministicOnly: true,
  },
  {
    agentName: 'EligibilityMatchingAgent',
    responsibility: 'Evaluates 4-state deterministic eligibility rules and computes exact missing fields/reasons.',
    allowedTools: ['evaluate_four_state_rules'],
    deterministicOnly: true,
  },
  {
    agentName: 'DocumentIntelligenceAgent',
    responsibility: 'Audits mandatory document readiness and validates non-PII certificate extraction metadata.',
    allowedTools: ['check_doc_readiness', 'parse_document_metadata'],
    deterministicOnly: true,
  },
  {
    agentName: 'DeadlineMonitoringAgent',
    responsibility: 'Tracks closing deadlines, rolling cycles, and expires lapsed scholarship windows.',
    allowedTools: ['inspect_deadlines', 'sweep_expired_cycles'],
    deterministicOnly: true,
  },
  {
    agentName: 'SourceVerificationAgent',
    responsibility: 'Verifies HTTPS allowlisted official domains, HTTP reachability, and provenance status.',
    allowedTools: ['verify_https_allowlist', 'audit_source_provenance'],
    deterministicOnly: true,
  },
  {
    agentName: 'DuplicateDetectionAgent',
    responsibility: 'Identifies candidate semantic duplicates across normalized provider, scheme title, and official URL.',
    allowedTools: ['scan_duplicate_clusters'],
    deterministicOnly: true,
  },
  {
    agentName: 'RecommendationRankingAgent',
    responsibility: 'Ranks eligible & near-eligible schemes by award ceiling, fit completeness, and deadline urgency.',
    allowedTools: ['score_and_rank_matches'],
    deterministicOnly: true,
  },
  {
    agentName: 'GeminiReasoningAgent',
    responsibility: 'Generates grounded natural-language explanations and bilingual guidance via server-side Gemini (with deterministic fallback).',
    allowedTools: ['gemini_grounded_explain'],
    deterministicOnly: false,
  },
  {
    agentName: 'ApplicationAssistanceAgent',
    responsibility: 'Prepares consent-gated checklists and official portal application workflow steps.',
    allowedTools: ['prepare_guided_checklist'],
    deterministicOnly: true,
  },
  {
    agentName: 'NotificationAlertAgent',
    responsibility: 'Emits deduplicated deadline, document-expiry, and new-match alerts without spamming.',
    allowedTools: ['emit_deduped_notifications'],
    deterministicOnly: true,
  },
  {
    agentName: 'DataQualityAuditAgent',
    responsibility: 'Audits catalog completeness, rule coverage, and link integrity across the national repository.',
    allowedTools: ['audit_catalog_quality'],
    deterministicOnly: true,
  },
];

/** 1. Scholarship Discovery Agent */
export class ProductionScholarshipDiscoveryAgent {
  private readonly agent: OpportunityDiscoveryAgent;

  constructor(db: SqlDatabase) {
    this.agent = new OpportunityDiscoveryAgent(db);
  }

  async discover(query: string, aiProvider: AiModelProvider, regionCode?: string) {
    return this.agent.discover(
      {
        scrubbedQuery: scrubSensitiveIdentifiers(query),
        regionCode,
        deadlineFilter: 'all',
        includePendingVerification: true,
        includeExpired: false,
        limit: 40,
        aiConsentGranted: false,
      },
      { aiProvider, allowAiProvider: false, timeoutMs: 2500 },
    );
  }
}

/** 2. Eligibility Matching Agent (Deterministic & Explainable) */
export class EligibilityMatchingAgent {
  private readonly autonomous: AutonomousScholarshipAgent;

  constructor(db: SqlDatabase) {
    this.autonomous = new AutonomousScholarshipAgent(db);
  }

  evaluateSingle(
    predicate: Parameters<typeof evaluateFourStateEligibility>[0],
    profile: Record<string, unknown>,
    regionCode?: string,
  ) {
    return evaluateFourStateEligibility(predicate, profile, regionCode);
  }

  async matchPortfolio(
    profile: ExtractedProfileSignals,
    availableDocTypes: string[] = [],
    opts?: { syncSubjectId?: string; userAuthorized?: boolean },
  ) {
    return this.autonomous.checkEligibility(profile, availableDocTypes, opts);
  }
}

/** 3. Deadline Monitoring Agent */
export class ProductionDeadlineMonitoringAgent {
  private readonly autonomous: AutonomousScholarshipAgent;
  private readonly core: CoreDeadlineMonitoringAgent;

  constructor(db: SqlDatabase) {
    this.autonomous = new AutonomousScholarshipAgent(db);
    this.core = new CoreDeadlineMonitoringAgent(db);
  }

  async inspectDeadlines(syncSubjectId?: string) {
    return this.autonomous.trackDeadlines(syncSubjectId);
  }

  async runSweep() {
    return this.core.monitorAndNotify();
  }
}

/** 4. Document Intelligence Agent */
export class DocumentIntelligenceAgent {
  private readonly autonomous: AutonomousScholarshipAgent;

  constructor(db: SqlDatabase) {
    this.autonomous = new AutonomousScholarshipAgent(db);
  }

  async checkDocumentReadiness(opportunityId: string, availableDocTypes: string[]) {
    return this.autonomous.identifyMissingDocuments(opportunityId, availableDocTypes);
  }
}

/** 5. Gemini Reasoning Agent (Unstructured Interpretation & Guided Summarization Only) */
export class GeminiReasoningAgent {
  private readonly gemini: GeminiService;

  constructor(db: SqlDatabase, env: AppEnv) {
    this.gemini = new GeminiService(db, env);
  }

  async interpretAndSummarize(input: {
    text: string;
    existingProfile?: ExtractedProfileSignals;
    files?: UploadedMultimodalFile[];
    documentConsentGranted?: boolean;
  }): Promise<{
    geminiConfigured: boolean;
    geminiUsed: boolean;
    extractedSignals: ExtractedProfileSignals;
    interpretationSummary: string;
  }> {
    const scrubbedText = scrubSensitiveIdentifiers(input.text);
    const nlSignals = extractStudentProfileFromNL(scrubbedText);
    const mergedSignals: ExtractedProfileSignals = {
      ...nlSignals,
      ...(input.existingProfile ?? {}),
    };

    const configured = this.gemini.isConfigured();
    if (!configured || (input.files && input.files.length > 0 && !input.documentConsentGranted)) {
      return {
        geminiConfigured: configured,
        geminiUsed: false,
        extractedSignals: mergedSignals,
        interpretationSummary: configured
          ? 'Document upload consent not granted; interpreted scrubbed query deterministically.'
          : 'Gemini API key not configured; interpreted student query with deterministic NLP.',
      };
    }

    const res = await this.gemini.understandMultimodalInput({
      traceId: `agent7_${Date.now()}`,
      parts: [{ text: scrubbedText }],
      systemInstruction:
        'Extract non-PII Indian student profile attributes, scholarship domain intent, and a concise summary.',
    });

    return {
      geminiConfigured: true,
      geminiUsed: res.usedGemini,
      extractedSignals: mergedSignals,
      interpretationSummary: res.understanding?.input_summary ?? scrubbedText,
    };
  }
}

/** 6. Source Verification Agent */
export class ProductionSourceVerificationAgent {
  private readonly core: CoreSourceVerificationAgent;

  constructor(db: SqlDatabase) {
    this.core = new CoreSourceVerificationAgent(db);
  }

  async verifyMetadata(opportunityId: string) {
    return this.core.auditOpportunityMetadata(opportunityId);
  }

  async refreshSources(performNetworkHeadCheck = false) {
    return this.core.refreshOfficialSources({ performNetworkHeadCheck });
  }
}

/** 7. Application Assistance Agent */
export class ApplicationAssistanceAgent {
  private readonly autonomous: AutonomousScholarshipAgent;

  constructor(db: SqlDatabase) {
    this.autonomous = new AutonomousScholarshipAgent(db);
  }

  async prepareApplicationChecklist(
    opportunityId: string,
    profile: ExtractedProfileSignals,
    availableDocTypes: string[],
    opts: { syncSubjectId?: string; persist?: boolean; userAuthorized: boolean },
  ) {
    return this.autonomous.generatePersonalizedChecklist(
      opportunityId,
      profile,
      availableDocTypes,
      opts,
    );
  }
}

/**
 * Coordinates all 7 production agents end-to-end with auditable `agent_activities` telemetry.
 */
export class SevenAgentCoordinator {
  readonly discovery: ProductionScholarshipDiscoveryAgent;
  readonly eligibility: EligibilityMatchingAgent;
  readonly deadlines: ProductionDeadlineMonitoringAgent;
  readonly documents: DocumentIntelligenceAgent;
  readonly geminiReasoning: GeminiReasoningAgent;
  readonly sourceVerification: ProductionSourceVerificationAgent;
  readonly applicationAssistance: ApplicationAssistanceAgent;
  private readonly repo: OpportunityRepository;

  constructor(
    private readonly db: SqlDatabase,
    env: AppEnv,
  ) {
    this.discovery = new ProductionScholarshipDiscoveryAgent(db);
    this.eligibility = new EligibilityMatchingAgent(db);
    this.deadlines = new ProductionDeadlineMonitoringAgent(db);
    this.documents = new DocumentIntelligenceAgent(db);
    this.geminiReasoning = new GeminiReasoningAgent(db, env);
    this.sourceVerification = new ProductionSourceVerificationAgent(db);
    this.applicationAssistance = new ApplicationAssistanceAgent(db);
    this.repo = new OpportunityRepository(db);
  }

  private async recordAgentActivity(entry: {
    agentName: FullTwelveAgentName;
    capability: string;
    syncSubjectId?: string;
    opportunityId?: string;
    outcomeSummary: Record<string, unknown>;
    userAuthorized?: boolean;
    blockedByAuthGuard?: boolean;
    status: 'completed' | 'blocked' | 'failed';
    latencyMs: number;
  }) {
    const validUuid =
      entry.syncSubjectId && /^[0-9a-f-]{36}$/i.test(entry.syncSubjectId)
        ? entry.syncSubjectId
        : null;
    await this.db.query(
      `INSERT INTO agent_activities (
         agent_name, capability, sync_subject_id, opportunity_id,
         input_summary, outcome_summary, user_authorized, blocked_by_auth_guard, status, latency_ms
       ) VALUES ($1, $2, $3, $4, '{}'::jsonb, $5::jsonb, $6, $7, $8, $9)`,
      [
        entry.agentName,
        entry.capability,
        validUuid,
        entry.opportunityId ?? null,
        JSON.stringify(entry.outcomeSummary),
        Boolean(entry.userAuthorized),
        Boolean(entry.blockedByAuthGuard),
        entry.status,
        Math.max(0, Math.round(entry.latencyMs)),
      ],
    );
  }

  async runPipeline(input: {
    query: string;
    profile?: ExtractedProfileSignals;
    availableDocTypes?: string[];
    aiProvider: AiModelProvider;
    syncSubjectId?: string;
    persistChecklistForOpportunityId?: string;
    userAuthorized?: boolean;
  }): Promise<{
    reasoning: {
      geminiConfigured: boolean;
      geminiUsed: boolean;
      interpretationSummary: string;
      extractedSignals: ExtractedProfileSignals;
    };
    discoveredCount: number;
    eligibleCount: number;
    potentiallyEligibleCount: number;
    topMatches: Array<{
      opportunityId: string;
      title: string;
      status: FourStateEligibilityStatus;
      reasons: string[];
      notApplicableReasons: string[];
      missingDocuments: string[];
      financialAssistanceAdvertised: string;
      officialApplicationUrl: string;
    }>;
    upcomingDeadlinesCount: number;
    checklistResult: Awaited<
      ReturnType<ApplicationAssistanceAgent['prepareApplicationChecklist']>
    > | null;
    agentsExecuted: NamedProductionAgent[];
  }> {
    const agentsExecuted: NamedProductionAgent[] = [];

    // 1. Gemini Reasoning Agent
    const tGem = performance.now();
    const reasoning = await this.geminiReasoning.interpretAndSummarize({
      text: input.query,
      existingProfile: input.profile,
    });
    agentsExecuted.push('GeminiReasoningAgent');
    await this.recordAgentActivity({
      agentName: 'GeminiReasoningAgent',
      capability: 'interpret_and_summarize',
      syncSubjectId: input.syncSubjectId,
      outcomeSummary: { geminiUsed: reasoning.geminiUsed },
      status: 'completed',
      latencyMs: performance.now() - tGem,
    });

    // 2. Scholarship Discovery Agent
    const tDisc = performance.now();
    const disc = await this.discovery.discover(
      input.query,
      input.aiProvider,
      reasoning.extractedSignals.regionCode,
    );
    agentsExecuted.push('ScholarshipDiscoveryAgent');
    await this.recordAgentActivity({
      agentName: 'ScholarshipDiscoveryAgent',
      capability: 'discover_scholarships',
      syncSubjectId: input.syncSubjectId,
      outcomeSummary: { discovered: disc.result.results.length },
      status: 'completed',
      latencyMs: performance.now() - tDisc,
    });

    // 3. Eligibility Matching Agent
    const tElig = performance.now();
    const portfolio = await this.eligibility.matchPortfolio(
      reasoning.extractedSignals,
      input.availableDocTypes ?? [],
      { syncSubjectId: input.syncSubjectId, userAuthorized: input.userAuthorized },
    );
    agentsExecuted.push('EligibilityMatchingAgent');
    await this.recordAgentActivity({
      agentName: 'EligibilityMatchingAgent',
      capability: 'evaluate_four_state_portfolio',
      syncSubjectId: input.syncSubjectId,
      outcomeSummary: {
        eligible: portfolio.eligible.length,
        potential: portfolio.potentiallyEligible.length,
      },
      userAuthorized: input.userAuthorized,
      status: 'completed',
      latencyMs: performance.now() - tElig,
    });

    // 4. Document Intelligence Agent
    const tDoc = performance.now();
    const topTargetId =
      input.persistChecklistForOpportunityId ??
      portfolio.eligible[0]?.opportunity.id ??
      portfolio.potentiallyEligible[0]?.opportunity.id;
    let docReadySummary: Record<string, unknown> = { checked: false };
    if (topTargetId) {
      const docCheck = await this.documents.checkDocumentReadiness(
        topTargetId,
        input.availableDocTypes ?? [],
      );
      docReadySummary = {
        checked: true,
        ready: docCheck.ready,
        missingCount: docCheck.missingDocuments.length,
      };
    }
    agentsExecuted.push('DocumentIntelligenceAgent');
    await this.recordAgentActivity({
      agentName: 'DocumentIntelligenceAgent',
      capability: 'check_document_readiness',
      syncSubjectId: input.syncSubjectId,
      opportunityId: topTargetId,
      outcomeSummary: docReadySummary,
      status: 'completed',
      latencyMs: performance.now() - tDoc,
    });

    // 5. Deadline Monitoring Agent
    const tDead = performance.now();
    const deadlineOverview = await this.deadlines.inspectDeadlines(input.syncSubjectId);
    agentsExecuted.push('DeadlineMonitoringAgent');
    await this.recordAgentActivity({
      agentName: 'DeadlineMonitoringAgent',
      capability: 'inspect_upcoming_deadlines',
      syncSubjectId: input.syncSubjectId,
      outcomeSummary: { upcoming: deadlineOverview.upcoming.length },
      status: 'completed',
      latencyMs: performance.now() - tDead,
    });

    // 6. Source Verification Agent
    const tSrc = performance.now();
    if (topTargetId) {
      const srcAudit = await this.sourceVerification.verifyMetadata(topTargetId);
      agentsExecuted.push('SourceVerificationAgent');
      await this.recordAgentActivity({
        agentName: 'SourceVerificationAgent',
        capability: 'audit_source_metadata',
        opportunityId: topTargetId,
        outcomeSummary: {
          allowedDomainValid: srcAudit.allowedDomainValid,
          missingMetadata: srcAudit.missingMetadata.length,
        },
        status: 'completed',
        latencyMs: performance.now() - tSrc,
      });
    } else {
      const sources = await this.repo.listSources();
      agentsExecuted.push('SourceVerificationAgent');
      await this.recordAgentActivity({
        agentName: 'SourceVerificationAgent',
        capability: 'list_verified_sources',
        outcomeSummary: { registeredSources: sources.length },
        status: 'completed',
        latencyMs: performance.now() - tSrc,
      });
    }

    // 7. Application Assistance Agent
    let checklistResult: Awaited<
      ReturnType<ApplicationAssistanceAgent['prepareApplicationChecklist']>
    > | null = null;
    if (topTargetId) {
      const tApp = performance.now();
      checklistResult = await this.applicationAssistance.prepareApplicationChecklist(
        topTargetId,
        reasoning.extractedSignals,
        input.availableDocTypes ?? [],
        {
          syncSubjectId: input.syncSubjectId,
          persist: Boolean(input.persistChecklistForOpportunityId && input.userAuthorized),
          userAuthorized: Boolean(input.userAuthorized),
        },
      );
      agentsExecuted.push('ApplicationAssistanceAgent');
      await this.recordAgentActivity({
        agentName: 'ApplicationAssistanceAgent',
        capability: 'prepare_application_checklist',
        syncSubjectId: input.syncSubjectId,
        opportunityId: topTargetId,
        outcomeSummary: { itemCount: checklistResult.checklistItems.length },
        userAuthorized: input.userAuthorized,
        status: 'completed',
        latencyMs: performance.now() - tApp,
      });
    }

    return {
      reasoning,
      discoveredCount: disc.result.results.length,
      eligibleCount: portfolio.eligible.length,
      potentiallyEligibleCount: portfolio.potentiallyEligible.length,
      topMatches: portfolio.details
        .filter((d) => d.status !== 'not_eligible')
        .slice(0, 10)
        .map((d) => ({
          opportunityId: d.opportunityId,
          title: d.title,
          status: d.status,
          reasons: d.reasons,
          notApplicableReasons: d.notApplicableReasons,
          missingDocuments: d.missingDocuments,
          financialAssistanceAdvertised: d.financialAssistanceAdvertised,
          officialApplicationUrl: d.officialApplicationUrl,
        })),
      upcomingDeadlinesCount: deadlineOverview.upcoming.length,
      checklistResult,
      agentsExecuted,
    };
  }

  /**
   * Executes the full 12-agent orchestrated workflow (Stages 6 & 7) with typed outcomes,
   * duplicate detection audit, multi-factor recommendation ranking, deduplicated alert preview,
   * catalog quality summary, and immutable `agent_activities` logging.
   */
  async runTwelveAgentPipeline(input: {
    query: string;
    profile?: ExtractedProfileSignals;
    availableDocTypes?: string[];
    aiProvider: AiModelProvider;
    syncSubjectId?: string;
    persistChecklistForOpportunityId?: string;
    userAuthorized?: boolean;
  }): Promise<{
    agentsExecuted: FullTwelveAgentName[];
    reasoning: {
      geminiConfigured: boolean;
      geminiUsed: boolean;
      interpretationSummary: string;
      extractedSignals: ExtractedProfileSignals;
    };
    discoveredCount: number;
    eligibleCount: number;
    potentiallyEligibleCount: number;
    rankedRecommendations: Array<{
      rank: number;
      opportunityId: string;
      title: string;
      status: FourStateEligibilityStatus;
      matchScore: number;
      reasons: string[];
      missingFields: string[];
      missingDocuments: string[];
      financialAssistanceAdvertised: string;
      officialApplicationUrl: string;
    }>;
    duplicateClustersFound: number;
    upcomingDeadlinesCount: number;
    notificationsPrepared: number;
    qualityAuditSummary: { totalChecked: number; missingUrlOrIncomplete: number };
    checklistResult: Awaited<ReturnType<ApplicationAssistanceAgent['prepareApplicationChecklist']>> | null;
  }> {
    const agentsExecuted: FullTwelveAgentName[] = [];

    // 1. ProfileUnderstandingAgent
    const tProf = performance.now();
    const scrubbedQuery = scrubSensitiveIdentifiers(input.query);
    const extractedSignals: ExtractedProfileSignals = {
      ...extractStudentProfileFromNL(scrubbedQuery),
      ...(input.profile ?? {}),
    };
    agentsExecuted.push('ProfileUnderstandingAgent');
    await this.recordAgentActivity({
      agentName: 'ProfileUnderstandingAgent',
      capability: 'extract_profile_signals',
      syncSubjectId: input.syncSubjectId,
      outcomeSummary: { signalKeys: Object.keys(extractedSignals) },
      status: 'completed',
      latencyMs: performance.now() - tProf,
    });

    // 2. ScholarshipDiscoveryAgent
    const tDisc = performance.now();
    const disc = await this.discovery.discover(scrubbedQuery, input.aiProvider, extractedSignals.regionCode);
    agentsExecuted.push('ScholarshipDiscoveryAgent');
    await this.recordAgentActivity({
      agentName: 'ScholarshipDiscoveryAgent',
      capability: 'discover_scholarships',
      syncSubjectId: input.syncSubjectId,
      outcomeSummary: { discovered: disc.result.results.length },
      status: 'completed',
      latencyMs: performance.now() - tDisc,
    });

    // 3. EligibilityMatchingAgent
    const tElig = performance.now();
    const portfolio = await this.eligibility.matchPortfolio(extractedSignals, input.availableDocTypes ?? [], {
      syncSubjectId: input.syncSubjectId,
      userAuthorized: input.userAuthorized,
    });
    agentsExecuted.push('EligibilityMatchingAgent');
    await this.recordAgentActivity({
      agentName: 'EligibilityMatchingAgent',
      capability: 'evaluate_four_state_portfolio',
      syncSubjectId: input.syncSubjectId,
      outcomeSummary: { eligible: portfolio.eligible.length, potential: portfolio.potentiallyEligible.length },
      userAuthorized: input.userAuthorized,
      status: 'completed',
      latencyMs: performance.now() - tElig,
    });

    // 4. DocumentIntelligenceAgent
    const tDoc = performance.now();
    const topTargetId =
      input.persistChecklistForOpportunityId ??
      portfolio.eligible[0]?.opportunity.id ??
      portfolio.potentiallyEligible[0]?.opportunity.id;
    let missingDocCount = 0;
    if (topTargetId) {
      const docCheck = await this.documents.checkDocumentReadiness(topTargetId, input.availableDocTypes ?? []);
      missingDocCount = docCheck.missingDocuments.length;
    }
    agentsExecuted.push('DocumentIntelligenceAgent');
    await this.recordAgentActivity({
      agentName: 'DocumentIntelligenceAgent',
      capability: 'audit_document_readiness',
      syncSubjectId: input.syncSubjectId,
      opportunityId: topTargetId,
      outcomeSummary: { missingDocCount },
      status: 'completed',
      latencyMs: performance.now() - tDoc,
    });

    // 5. DeadlineMonitoringAgent
    const tDead = performance.now();
    const deadlineOverview = await this.deadlines.inspectDeadlines(input.syncSubjectId);
    agentsExecuted.push('DeadlineMonitoringAgent');
    await this.recordAgentActivity({
      agentName: 'DeadlineMonitoringAgent',
      capability: 'monitor_deadlines',
      syncSubjectId: input.syncSubjectId,
      outcomeSummary: { upcoming: deadlineOverview.upcoming.length },
      status: 'completed',
      latencyMs: performance.now() - tDead,
    });

    // 6. SourceVerificationAgent
    const tSrc = performance.now();
    if (topTargetId) {
      await this.sourceVerification.verifyMetadata(topTargetId);
    }
    agentsExecuted.push('SourceVerificationAgent');
    await this.recordAgentActivity({
      agentName: 'SourceVerificationAgent',
      capability: 'verify_source_provenance',
      opportunityId: topTargetId,
      outcomeSummary: { checked: Boolean(topTargetId) },
      status: 'completed',
      latencyMs: performance.now() - tSrc,
    });

    // 7. DuplicateDetectionAgent
    const tDup = performance.now();
    const dupAgent = new CoreDuplicateDetectionAgent(this.db);
    const dupClusters = await dupAgent.findDuplicates();
    agentsExecuted.push('DuplicateDetectionAgent');
    await this.recordAgentActivity({
      agentName: 'DuplicateDetectionAgent',
      capability: 'scan_duplicate_clusters',
      outcomeSummary: { clusters: dupClusters.length },
      status: 'completed',
      latencyMs: performance.now() - tDup,
    });

    // 8. RecommendationRankingAgent
    const tRank = performance.now();
    const detailMap = new Map(portfolio.details.map((d) => [d.opportunityId, d]));
    const rankedCandidates = [...portfolio.eligible, ...portfolio.potentiallyEligible]
      .sort((a, b) => b.recommendationScore - a.recommendationScore)
      .slice(0, 12)
      .map((m, idx) => {
        const d = detailMap.get(m.opportunity.id);
        return {
          rank: idx + 1,
          opportunityId: m.opportunity.id,
          title: m.opportunity.title,
          status: m.eligibilityStatus,
          matchScore: Math.round(m.recommendationScore * 100) / 100,
          reasons: d?.reasons ?? m.eligibilityReasons,
          missingFields: d?.missingFields ?? m.missingProfileFields,
          missingDocuments: d?.missingDocuments ?? m.missingDocumentTypes,
          financialAssistanceAdvertised:
            d?.financialAssistanceAdvertised ?? m.opportunity.benefitAmountText ?? m.opportunity.benefitSummary,
          officialApplicationUrl: d?.officialApplicationUrl ?? m.opportunity.sourceUrl,
        };
      });
    agentsExecuted.push('RecommendationRankingAgent');
    await this.recordAgentActivity({
      agentName: 'RecommendationRankingAgent',
      capability: 'rank_recommendations',
      syncSubjectId: input.syncSubjectId,
      outcomeSummary: { rankedCount: rankedCandidates.length },
      status: 'completed',
      latencyMs: performance.now() - tRank,
    });

    // 9. GeminiReasoningAgent
    const tGem = performance.now();
    const reasoning = await this.geminiReasoning.interpretAndSummarize({
      text: scrubbedQuery,
      existingProfile: extractedSignals,
    });
    agentsExecuted.push('GeminiReasoningAgent');
    await this.recordAgentActivity({
      agentName: 'GeminiReasoningAgent',
      capability: 'gemini_grounded_explain',
      syncSubjectId: input.syncSubjectId,
      outcomeSummary: { geminiUsed: reasoning.geminiUsed },
      status: 'completed',
      latencyMs: performance.now() - tGem,
    });

    // 10. ApplicationAssistanceAgent
    let checklistResult: Awaited<ReturnType<ApplicationAssistanceAgent['prepareApplicationChecklist']>> | null = null;
    const tApp = performance.now();
    if (topTargetId) {
      checklistResult = await this.applicationAssistance.prepareApplicationChecklist(
        topTargetId,
        extractedSignals,
        input.availableDocTypes ?? [],
        {
          syncSubjectId: input.syncSubjectId,
          persist: Boolean(input.persistChecklistForOpportunityId && input.userAuthorized),
          userAuthorized: Boolean(input.userAuthorized),
        },
      );
    }
    agentsExecuted.push('ApplicationAssistanceAgent');
    await this.recordAgentActivity({
      agentName: 'ApplicationAssistanceAgent',
      capability: 'prepare_guided_checklist',
      syncSubjectId: input.syncSubjectId,
      opportunityId: topTargetId,
      outcomeSummary: { prepared: Boolean(checklistResult) },
      userAuthorized: input.userAuthorized,
      status: 'completed',
      latencyMs: performance.now() - tApp,
    });

    // 11. NotificationAlertAgent
    const tNotif = performance.now();
    let notificationsPrepared = 0;
    if (input.syncSubjectId && input.userAuthorized && rankedCandidates[0]) {
      const notifRepo = new NotificationAndChatRepository(this.db);
      const insertedNotif = await notifRepo.upsertNotification({
        syncSubjectId: input.syncSubjectId,
        notificationType: 'new_match',
        title: `Matched: ${rankedCandidates[0].title}`,
        message: `${rankedCandidates[0].title} matches your profile (${rankedCandidates[0].status.replace(/_/g, ' ')}).`,
        opportunityId: rankedCandidates[0].opportunityId,
        actionUrl: rankedCandidates[0].officialApplicationUrl,
        dedupeKey: `12agent_match_${rankedCandidates[0].opportunityId}`,
      });
      if (insertedNotif) notificationsPrepared = 1;
    }
    agentsExecuted.push('NotificationAlertAgent');
    await this.recordAgentActivity({
      agentName: 'NotificationAlertAgent',
      capability: 'emit_deduped_notifications',
      syncSubjectId: input.syncSubjectId,
      outcomeSummary: { notificationsPrepared },
      userAuthorized: input.userAuthorized,
      status: 'completed',
      latencyMs: performance.now() - tNotif,
    });

    // 12. DataQualityAuditAgent
    const tQual = performance.now();
    const qaAgent = new CoreDataQualityAuditAgent(this.db);
    const qaReport = await qaAgent.runAudit();
    agentsExecuted.push('DataQualityAuditAgent');
    await this.recordAgentActivity({
      agentName: 'DataQualityAuditAgent',
      capability: 'audit_catalog_quality',
      outcomeSummary: {
        totalChecked: qaReport.auditedOpportunities,
        issues: qaReport.issuesDetected,
      },
      status: 'completed',
      latencyMs: performance.now() - tQual,
    });

    return {
      agentsExecuted,
      reasoning,
      discoveredCount: disc.result.results.length,
      eligibleCount: portfolio.eligible.length,
      potentiallyEligibleCount: portfolio.potentiallyEligible.length,
      rankedRecommendations: rankedCandidates,
      duplicateClustersFound: dupClusters.length,
      upcomingDeadlinesCount: deadlineOverview.upcoming.length,
      notificationsPrepared,
      qualityAuditSummary: {
        totalChecked: qaReport.auditedOpportunities,
        missingUrlOrIncomplete: qaReport.issuesDetected,
      },
      checklistResult,
    };
  }
}
