import { Type, type Schema } from '@google/genai';
import crypto from 'node:crypto';
import type { SqlDatabase } from '../db/database.js';
import type { OpportunityDTO } from '../domain/contracts.js';
import {
  evaluateApplicationPeriod,
  evaluateOpportunityEligibility,
  normalizeRegionCode,
} from '../engine/eligibilityEngine.js';
import { ApplicationRepository } from '../repositories/applicationRepository.js';
import { EligibilityAssessmentRepository } from '../repositories/eligibilityRepository.js';
import { OpportunityRepository } from '../repositories/opportunityRepository.js';
import {
  GeminiDocumentAnalyzer,
  GeminiEligibilityAgent,
} from './geminiPlatformServices.js';
import { detectAndSanitizePromptInjection, GeminiProvider } from './geminiProvider.js';
import type { UploadedMultimodalFile } from './schemas.js';

export type Stage6AgentType =
  | 'scholarship_research'
  | 'government_scheme'
  | 'private_scholarship'
  | 'eligibility_explanation'
  | 'student_guidance'
  | 'document_analysis'
  | 'application_preparation'
  | 'deadline_monitoring';

export type Stage6WorkspaceContext =
  | 'discover'
  | 'dashboard'
  | 'vault'
  | 'tracker'
  | 'onboarding';

export interface Stage6AgentDescriptor {
  agentId: Stage6AgentType;
  name: string;
  description: string;
  usesExistingGeminiProvider: boolean;
  deterministicGuardrail: string;
}

export const STAGE6_SPECIALIZED_AGENTS: readonly Stage6AgentDescriptor[] = [
  {
    agentId: 'scholarship_research',
    name: 'Scholarship Research Agent',
    description: 'Searches and synthesizes verified opportunities across the full catalog while distinguishing confirmed deadlines from unconfirmed cycles.',
    usesExistingGeminiProvider: true,
    deterministicGuardrail: 'Never fabricates schemes, benefits, or non-allowlisted URLs.',
  },
  {
    agentId: 'government_scheme',
    name: 'Government Scheme Agent',
    description: 'Focuses strictly on Central Ministry, NSP, AICTE, UGC, State, and UT government portal schemes.',
    usesExistingGeminiProvider: true,
    deterministicGuardrail: 'Filters verified government sector records and cites official .gov.in / portal URLs.',
  },
  {
    agentId: 'private_scholarship',
    name: 'Private Scholarship Agent',
    description: 'Discovers and explains verified CSR foundation, philanthropic trust, and corporate scholarship programmes.',
    usesExistingGeminiProvider: true,
    deterministicGuardrail: 'Filters verified private/nonprofit trusts strictly from catalog.',
  },
  {
    agentId: 'eligibility_explanation',
    name: 'Eligibility Explanation Agent',
    description: 'Explains 12-criterion deterministic eligibility verdicts, satisfied rules, unverified fields, and missing docs.',
    usesExistingGeminiProvider: true,
    deterministicGuardrail: 'Never decides or overrides eligibility independently; deterministic engine is authoritative.',
  },
  {
    agentId: 'student_guidance',
    name: 'Student Guidance Agent',
    description: 'Provides bilingual (English & Tamil) Q&A, AI-guided onboarding hints, and personalized scheme comparisons.',
    usesExistingGeminiProvider: true,
    deterministicGuardrail: 'Privacy-preserving guidance backed by saved student completion metrics.',
  },
  {
    agentId: 'document_analysis',
    name: 'Document Analysis Agent',
    description: 'Consent-gated document metadata extraction and mandatory certificate checklist verification against Vault/readiness.',
    usesExistingGeminiProvider: true,
    deterministicGuardrail: 'Requires explicit consent; masks PII and never stores raw binary files on backend.',
  },
  {
    agentId: 'application_preparation',
    name: 'Application Preparation Agent',
    description: 'Prepares step-by-step official portal submission guides and field checklists cleanly aligned with scheme schemas.',
    usesExistingGeminiProvider: true,
    deterministicGuardrail: 'Never submits an application without explicit student review and authorization.',
  },
  {
    agentId: 'deadline_monitoring',
    name: 'Deadline Monitoring Agent',
    description: 'Audits verified open, closing-soon, upcoming, closed, and unconfirmed portal intake cycles honestly.',
    usesExistingGeminiProvider: true,
    deterministicGuardrail: 'Strictly distinguishes confirmed calendar dates from rolling/unconfirmed cycles.',
  },
] as const;

export interface ScholarshipComparisonItem {
  opportunityId: string;
  title: string;
  provider: string;
  sector: string;
  regionCode: string;
  benefitText: string;
  awardMaxInr: number | null;
  maxFamilyIncomeInr: number | null;
  minMarksPercent: number | null;
  eligibilityStatus: string;
  eligibilityLabel: string;
  missingDocumentsCount: number;
  applicationPeriodStatus: string;
  applicationPeriodSummary: string;
  officialUrl: string;
  verificationStatus: string;
}

export class Stage6GeminiAgentHub {
  private readonly oppRepo: OpportunityRepository;
  private readonly eligRepo: EligibilityAssessmentRepository;
  private readonly appRepo: ApplicationRepository;
  private readonly docAnalyzer: GeminiDocumentAnalyzer;
  private readonly eligAgent: GeminiEligibilityAgent;

  constructor(
    db: SqlDatabase,
    private readonly provider: GeminiProvider,
  ) {
    this.oppRepo = new OpportunityRepository(db);
    this.eligRepo = new EligibilityAssessmentRepository(db);
    this.appRepo = new ApplicationRepository(db);
    this.docAnalyzer = new GeminiDocumentAnalyzer(provider);
    this.eligAgent = new GeminiEligibilityAgent(db, provider);
  }

  private async loadStudentContext(syncSubjectId?: string | null) {
    if (!syncSubjectId || !/^[0-9a-f-]{36}$/i.test(syncSubjectId)) {
      return {
        hasProfile: false,
        profile: {} as Record<string, unknown>,
        availableDocTypes: [] as string[],
        profileCompletionPercent: 0,
        onboardingCompleted: false,
        applicationsCount: 0,
      };
    }
    const [signals, apps] = await Promise.all([
      this.eligRepo.loadStudentSignalsFromDb(syncSubjectId),
      this.appRepo.listSubmissionsForSubject(syncSubjectId).catch(() => []),
    ]);
    return {
      hasProfile: signals.found,
      profile: signals.profile,
      availableDocTypes: signals.availableDocTypes,
      profileCompletionPercent: signals.profileCompletionPercent,
      onboardingCompleted: signals.onboardingCompleted,
      applicationsCount: apps.length,
    };
  }

  private scoreRelevance(opp: OpportunityDTO, query: string, regionHint?: string): number {
    const qTokens = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    const haystack = `${opp.title} ${opp.provider} ${opp.category} ${opp.summary} ${opp.benefitSummary}`.toLowerCase();
    let score = opp.verificationStatus === 'officially_verified' ? 10 : 0;
    for (const tok of qTokens) {
      if (haystack.includes(tok)) score += 6;
    }
    const normHint = normalizeRegionCode(regionHint);
    if (normHint && opp.regionCode === normHint) score += 8;
    return score;
  }

  private async synthesizeGroundedGuidance(input: {
    traceId: string;
    operation: string;
    language: 'en' | 'ta';
    aiConsentGranted: boolean;
    systemInstruction: string;
    contextPayload: Record<string, unknown>;
    fallbackText: string;
  }): Promise<{ text: string; geminiUsed: boolean; model: string; fallbackUsed: boolean; fallbackReason: string | null }> {
    if (!input.aiConsentGranted || !this.provider.isConfigured()) {
      return {
        text: input.fallbackText,
        geminiUsed: false,
        model: this.provider.model,
        fallbackUsed: true,
        fallbackReason: !input.aiConsentGranted
          ? 'AI_CONSENT_NOT_GRANTED'
          : 'API_KEY_MISSING: GEMINI_API_KEY is not configured.',
      };
    }
    const res = await this.provider.generateText({
      traceId: input.traceId,
      operation: input.operation,
      prompt: JSON.stringify(input.contextPayload),
      systemInstruction: input.systemInstruction,
      temperature: 0.15,
    });
    if (!res.usedGemini || !res.text) {
      return {
        text: input.fallbackText,
        geminiUsed: false,
        model: this.provider.model,
        fallbackUsed: true,
        fallbackReason: res.error ?? 'GEMINI_EMPTY_RESPONSE',
      };
    }
    return {
      text: res.text,
      geminiUsed: true,
      model: res.model,
      fallbackUsed: false,
      fallbackReason: null,
    };
  }

  // 1. Scholarship Research Agent
  async runScholarshipResearchAgent(input: {
    query: string;
    regionCode?: string;
    syncSubjectId?: string;
    language: 'en' | 'ta';
    aiConsentGranted: boolean;
  }) {
    const t0 = performance.now();
    const traceId = `res_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const guard = detectAndSanitizePromptInjection(input.query);
    if (guard.blocked) {
      await this.provider.recordAgentAuditLog({
        agentName: 'scholarship_research',
        capability: 'prompt_injection_guard',
        syncSubjectId: input.syncSubjectId,
        inputSummary: { matchedRule: guard.matchedRule },
        outcomeSummary: { blocked: true },
        blockedByAuthGuard: true,
        status: 'blocked',
        latencyMs: performance.now() - t0,
      });
      throw new Error(`PROMPT_INJECTION_BLOCKED: Unsafe instruction (${guard.matchedRule}) rejected.`);
    }

    const ctx = await this.loadStudentContext(input.syncSubjectId);
    const { items } = await this.oppRepo.listOpportunities({
      regionCode: input.regionCode && input.regionCode !== 'all' ? input.regionCode : undefined,
      limit: 1000,
    });

    const ranked = items
      .map((opp) => ({
        opp,
        rel: this.scoreRelevance(opp, guard.sanitizedText, (ctx.profile.regionCode as string) ?? input.regionCode),
        evalRes: evaluateOpportunityEligibility(opp, ctx.profile, ctx.availableDocTypes),
      }))
      .sort((a, b) => b.rel + b.evalRes.matchScore * 0.25 - (a.rel + a.evalRes.matchScore * 0.25))
      .slice(0, 8);

    const verifiedSchemes = ranked.map(({ opp, evalRes }) => ({
      opportunityId: opp.id,
      title: opp.title,
      provider: opp.provider,
      sector: opp.sector,
      benefit: opp.benefitAmountText ?? opp.benefitSummary,
      verificationStatus: opp.verificationStatus,
      cycleStatus: evalRes.applicationPeriodStatus,
      cycleNote: evalRes.applicationPeriodSummary,
      deterministicStatus: evalRes.status,
      officialUrl: opp.applicationUrl ?? opp.sourceUrl,
    }));

    const fallbackText =
      input.language === 'ta'
        ? `சரிபார்க்கப்பட்ட தரவுத்தளத்தில் "${guard.sanitizedText}" தொடர்பான ${items.length} வாய்ப்புகளில் முதன்மை ${verifiedSchemes.length} திட்டங்கள் கண்டறியப்பட்டன. உறுதிப்படுத்தப்படாத தேதி கொண்ட திட்டங்களுக்கு அதிகாரப்பூர்வ இணையதளத்தைப் பார்க்கவும்.`
        : `Found ${verifiedSchemes.length} top verified opportunities out of ${items.length} active DB records for "${guard.sanitizedText}". Confirmed cycle dates and rolling/unconfirmed portals are separated transparently below.`;

    const aiOut = await this.synthesizeGroundedGuidance({
      traceId,
      operation: 'stage6_scholarship_research',
      language: input.language,
      aiConsentGranted: input.aiConsentGranted,
      systemInstruction:
        'You are the ANANTA Scholarship Research Agent. Summarize strictly the verified database records provided. Distinguish verified open deadlines from rolling/unconfirmed portals and never invent benefits, deadlines, or URLs.',
      contextPayload: { query: guard.sanitizedText, language: input.language, verifiedSchemes },
      fallbackText,
    });

    await this.provider.recordAgentAuditLog({
      agentName: 'scholarship_research',
      capability: 'research_verified_catalog',
      syncSubjectId: input.syncSubjectId,
      inputSummary: { queryLength: guard.sanitizedText.length, regionCode: input.regionCode ?? 'all' },
      outcomeSummary: { returnedCount: verifiedSchemes.length, geminiUsed: aiOut.geminiUsed },
      userAuthorized: input.aiConsentGranted,
      status: 'completed',
      latencyMs: performance.now() - t0,
    });

    return {
      agent: 'scholarship_research' as const,
      summary: aiOut.text,
      geminiUsed: aiOut.geminiUsed,
      geminiModel: aiOut.model,
      piiRedacted: guard.piiRedacted,
      totalCatalogScanned: items.length,
      items: verifiedSchemes,
    };
  }

  // 2. Government Scheme Agent
  async runGovernmentSchemeAgent(input: {
    query: string;
    regionCode?: string;
    syncSubjectId?: string;
    language: 'en' | 'ta';
    aiConsentGranted: boolean;
  }) {
    const t0 = performance.now();
    const traceId = `gov_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const guard = detectAndSanitizePromptInjection(input.query);
    if (guard.blocked) {
      throw new Error(`PROMPT_INJECTION_BLOCKED: Unsafe instruction (${guard.matchedRule}) rejected.`);
    }

    const ctx = await this.loadStudentContext(input.syncSubjectId);
    const { items } = await this.oppRepo.listOpportunities({ limit: 1000 });
    const govtOnly = items.filter((o) => o.sector === 'government');
    const ranked = govtOnly
      .filter((o) => {
        if (!input.regionCode || input.regionCode === 'all') return true;
        return o.regionCode === input.regionCode || o.regionCode === 'IN';
      })
      .map((opp) => ({
        opp,
        rel: this.scoreRelevance(opp, guard.sanitizedText, input.regionCode),
        evalRes: evaluateOpportunityEligibility(opp, ctx.profile, ctx.availableDocTypes),
      }))
      .sort((a, b) => b.rel - a.rel)
      .slice(0, 8);

    const schemes = ranked.map(({ opp, evalRes }) => ({
      opportunityId: opp.id,
      title: opp.title,
      ministryOrState: opp.provider,
      regionCode: opp.regionCode,
      category: opp.category,
      benefit: opp.benefitAmountText ?? opp.benefitSummary,
      deterministicStatus: evalRes.status,
      cycleStatus: evalRes.applicationPeriodStatus,
      officialUrl: opp.applicationUrl ?? opp.sourceUrl,
    }));

    const fallbackText =
      input.language === 'ta'
        ? `${govtOnly.length} அரசுத் திட்டங்களில் ${schemes.length} பொருத்தமான மத்திய/மாநில திட்டங்கள் தேர்ந்தெடுக்கப்பட்டுள்ளன.`
        : `Filtered ${govtOnly.length} verified government schemes and surfaced the top ${schemes.length} Central/State matches with official portal links.`;

    const aiOut = await this.synthesizeGroundedGuidance({
      traceId,
      operation: 'stage6_government_scheme',
      language: input.language,
      aiConsentGranted: input.aiConsentGranted,
      systemInstruction:
        'You are the ANANTA Government Scheme Agent. Explain only the verified Central, NSP, AICTE, UGC, and State Government schemes provided. Never assert eligibility without citing the deterministic status.',
      contextPayload: { query: guard.sanitizedText, language: input.language, schemes },
      fallbackText,
    });

    await this.provider.recordAgentAuditLog({
      agentName: 'government_scheme',
      capability: 'filter_and_explain_govt_schemes',
      syncSubjectId: input.syncSubjectId,
      inputSummary: { queryLength: guard.sanitizedText.length },
      outcomeSummary: { govtCatalogCount: govtOnly.length, matched: schemes.length, geminiUsed: aiOut.geminiUsed },
      userAuthorized: input.aiConsentGranted,
      status: 'completed',
      latencyMs: performance.now() - t0,
    });

    return {
      agent: 'government_scheme' as const,
      summary: aiOut.text,
      geminiUsed: aiOut.geminiUsed,
      geminiModel: aiOut.model,
      totalGovernmentSchemes: govtOnly.length,
      items: schemes,
    };
  }

  // 3. Private Scholarship Agent
  async runPrivateScholarshipAgent(input: {
    query: string;
    syncSubjectId?: string;
    language: 'en' | 'ta';
    aiConsentGranted: boolean;
  }) {
    const t0 = performance.now();
    const traceId = `priv_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const guard = detectAndSanitizePromptInjection(input.query);
    if (guard.blocked) {
      throw new Error(`PROMPT_INJECTION_BLOCKED: Unsafe instruction (${guard.matchedRule}) rejected.`);
    }

    const ctx = await this.loadStudentContext(input.syncSubjectId);
    const { items } = await this.oppRepo.listOpportunities({ limit: 1000 });
    const privateOnly = items.filter((o) => o.sector === 'private' || o.sector === 'nonprofit');

    const ranked = privateOnly
      .map((opp) => ({
        opp,
        rel: this.scoreRelevance(opp, guard.sanitizedText),
        evalRes: evaluateOpportunityEligibility(opp, ctx.profile, ctx.availableDocTypes),
      }))
      .sort((a, b) => b.rel - a.rel)
      .slice(0, 8);

    const schemes = ranked.map(({ opp, evalRes }) => ({
      opportunityId: opp.id,
      title: opp.title,
      foundation: opp.provider,
      sector: opp.sector,
      benefit: opp.benefitAmountText ?? opp.benefitSummary,
      deterministicStatus: evalRes.status,
      cycleStatus: evalRes.applicationPeriodStatus,
      officialUrl: opp.applicationUrl ?? opp.sourceUrl,
    }));

    const fallbackText =
      input.language === 'ta'
        ? `${privateOnly.length} சரிபார்க்கப்பட்ட தனியார் மற்றும் அறக்கட்டளை உதவித்தொகைகளில் ${schemes.length} பொருத்தமானவை காண்பிக்கப்படுகின்றன.`
        : `Identified ${schemes.length} verified CSR foundation & philanthropic scholarship programmes out of ${privateOnly.length} private/nonprofit DB records.`;

    const aiOut = await this.synthesizeGroundedGuidance({
      traceId,
      operation: 'stage6_private_scholarship',
      language: input.language,
      aiConsentGranted: input.aiConsentGranted,
      systemInstruction:
        'You are the ANANTA Private Scholarship Agent covering verified Indian foundations and corporate CSR programmes (Reliance, Tata Trusts, HDFC, SBI, FFE, etc.). Only cite exact facts provided.',
      contextPayload: { query: guard.sanitizedText, language: input.language, schemes },
      fallbackText,
    });

    await this.provider.recordAgentAuditLog({
      agentName: 'private_scholarship',
      capability: 'discover_private_scholarships',
      syncSubjectId: input.syncSubjectId,
      inputSummary: { queryLength: guard.sanitizedText.length },
      outcomeSummary: { privateCatalogCount: privateOnly.length, matched: schemes.length },
      userAuthorized: input.aiConsentGranted,
      status: 'completed',
      latencyMs: performance.now() - t0,
    });

    return {
      agent: 'private_scholarship' as const,
      summary: aiOut.text,
      geminiUsed: aiOut.geminiUsed,
      geminiModel: aiOut.model,
      totalPrivateSchemes: privateOnly.length,
      items: schemes,
    };
  }

  // 4. Eligibility Explanation Agent (strictly delegates verdict to Stage 5 deterministic engine)
  async runEligibilityExplanationAgent(input: {
    opportunityId: string;
    syncSubjectId?: string;
    profileOverride?: Record<string, unknown>;
    availableDocTypes?: string[];
    language: 'en' | 'ta';
    aiConsentGranted: boolean;
  }) {
    const t0 = performance.now();
    const ctx = await this.loadStudentContext(input.syncSubjectId);
    const out = await this.eligAgent.explainEligibility({
      traceId: `elig_s6_${Date.now()}`,
      opportunityId: input.opportunityId,
      profile: input.profileOverride ?? ctx.profile,
      availableDocTypes: input.availableDocTypes ?? ctx.availableDocTypes,
      syncSubjectId: input.syncSubjectId,
      language: input.language,
      aiConsentGranted: input.aiConsentGranted,
    });
    if (!out) return null;

    await this.provider.recordAgentAuditLog({
      agentName: 'eligibility_explanation',
      capability: 'explain_deterministic_verdict',
      syncSubjectId: input.syncSubjectId,
      opportunityId: input.opportunityId,
      inputSummary: { language: input.language },
      outcomeSummary: { status: out.status, geminiUsed: out.geminiUsed },
      userAuthorized: input.aiConsentGranted,
      status: 'completed',
      latencyMs: performance.now() - t0,
    });

    return {
      agent: 'eligibility_explanation' as const,
      ...out,
    };
  }

  // 5. Scholarship Comparison & Student Guidance Agent
  async compareScholarships(input: {
    opportunityIds: string[];
    syncSubjectId?: string;
    language: 'en' | 'ta';
    aiConsentGranted: boolean;
  }) {
    const t0 = performance.now();
    const traceId = `cmp_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const ctx = await this.loadStudentContext(input.syncSubjectId);
    const uniqueIds = Array.from(new Set(input.opportunityIds)).slice(0, 4);
    const items = await this.oppRepo.hydrateOpportunityRows(uniqueIds);

    const comparison: ScholarshipComparisonItem[] = items.map((opp) => {
      const ev = evaluateOpportunityEligibility(opp, ctx.profile, ctx.availableDocTypes);
      return {
        opportunityId: opp.id,
        title: opp.title,
        provider: opp.provider,
        sector: opp.sector,
        regionCode: opp.regionCode,
        benefitText: opp.benefitAmountText ?? opp.benefitSummary,
        awardMaxInr: opp.awardAmountMaxInr ?? opp.awardAmountMinInr ?? null,
        maxFamilyIncomeInr: opp.maxFamilyIncomeInr ?? null,
        minMarksPercent: opp.minMarksPercent ?? null,
        eligibilityStatus: ev.status,
        eligibilityLabel: ev.label,
        missingDocumentsCount: ev.missingDocuments.length,
        applicationPeriodStatus: ev.applicationPeriodStatus,
        applicationPeriodSummary: ev.applicationPeriodSummary,
        officialUrl: opp.applicationUrl ?? opp.sourceUrl,
        verificationStatus: opp.verificationStatus,
      };
    });

    const fallbackText =
      comparison.length === 0
        ? 'No valid scholarship IDs found to compare.'
        : input.language === 'ta'
          ? `${comparison.length} உதவித்தொகைகள் தகுதி நிலை, வருமான வரம்பு, உதவித் தொகை மற்றும் காலக்கெடு அடிப்படையில் ஒப்பிடப்பட்டுள்ளன.`
          : `Compared ${comparison.length} verified opportunities side-by-side by deterministic eligibility status, financial award, income ceiling, missing documents, and cycle status.`;

    const aiOut = await this.synthesizeGroundedGuidance({
      traceId,
      operation: 'stage6_compare_scholarships',
      language: input.language,
      aiConsentGranted: input.aiConsentGranted,
      systemInstruction:
        'Compare the verified scholarships provided objectively for an Indian student without changing deterministic eligibility verdicts or inventing unconfirmed deadlines.',
      contextPayload: { language: input.language, comparison },
      fallbackText,
    });

    await this.provider.recordAgentAuditLog({
      agentName: 'student_guidance',
      capability: 'compare_scholarships',
      syncSubjectId: input.syncSubjectId,
      inputSummary: { count: uniqueIds.length },
      outcomeSummary: { compared: comparison.length, geminiUsed: aiOut.geminiUsed },
      userAuthorized: input.aiConsentGranted,
      status: 'completed',
      latencyMs: performance.now() - t0,
    });

    return {
      agent: 'student_guidance' as const,
      summary: aiOut.text,
      geminiUsed: aiOut.geminiUsed,
      geminiModel: aiOut.model,
      comparison,
    };
  }

  async runStudentGuidanceAgent(input: {
    question: string;
    workspaceContext?: Stage6WorkspaceContext;
    syncSubjectId?: string;
    language: 'en' | 'ta';
    aiConsentGranted: boolean;
  }) {
    const t0 = performance.now();
    const traceId = `guid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const guard = detectAndSanitizePromptInjection(input.question);
    if (guard.blocked) {
      await this.provider.recordAgentAuditLog({
        agentName: 'student_guidance',
        capability: 'prompt_injection_guard',
        syncSubjectId: input.syncSubjectId,
        inputSummary: { matchedRule: guard.matchedRule },
        outcomeSummary: { blocked: true },
        blockedByAuthGuard: true,
        status: 'blocked',
        latencyMs: performance.now() - t0,
      });
      throw new Error(`PROMPT_INJECTION_BLOCKED: Unsafe instruction (${guard.matchedRule}) rejected.`);
    }

    const ctx = await this.loadStudentContext(input.syncSubjectId);
    const onboardingStepsMissing: string[] = [];
    if (!ctx.profile.regionCode) onboardingStepsMissing.push('State / Domicile');
    if (!ctx.profile.educationLevel) onboardingStepsMissing.push('Education Level');
    if (ctx.profile.annualHouseholdIncomeInr === undefined) onboardingStepsMissing.push('Annual Household Income');
    if (ctx.profile.academicScorePercent === undefined) onboardingStepsMissing.push('Previous Exam Score %');
    if (ctx.availableDocTypes.length === 0) onboardingStepsMissing.push('Document Readiness');

    const fallbackText =
      input.language === 'ta'
        ? `உங்கள் சுயவிவரம் ${ctx.profileCompletionPercent}% நிறைவடைந்துள்ளது. அடுத்ததாக (${onboardingStepsMissing.join(', ') || 'அனைத்தும் தயார்'}) பூர்த்தி செய்து பொருத்தமான திட்டங்களுக்கு விண்ணப்பிக்கவும்.`
        : `Your profile is ${ctx.profileCompletionPercent}% complete (${ctx.applicationsCount} tracked application(s)). ${
            onboardingStepsMissing.length > 0
              ? `Complete ${onboardingStepsMissing.join(', ')} next to unlock exact scholarship matches.`
              : 'All core onboarding eligibility signals are ready — explore top matches or run a scheme comparison.'
          }`;

    const aiOut = await this.synthesizeGroundedGuidance({
      traceId,
      operation: 'stage6_student_guidance',
      language: input.language,
      aiConsentGranted: input.aiConsentGranted,
      systemInstruction:
        'You are the ANANTA Student Guidance Agent supporting English and Tamil learners with onboarding help, portal login guidance (NSP OTR / DigiLocker), and benefit questions. Never ask for OTPs, passwords, Aadhaar numbers, or bank PINs.',
      contextPayload: {
        question: guard.sanitizedText,
        workspaceContext: input.workspaceContext ?? 'dashboard',
        language: input.language,
        profileCompletionPercent: ctx.profileCompletionPercent,
        onboardingCompleted: ctx.onboardingCompleted,
        missingOnboardingFields: onboardingStepsMissing,
        trackedApplications: ctx.applicationsCount,
      },
      fallbackText,
    });

    await this.provider.recordAgentAuditLog({
      agentName: 'student_guidance',
      capability: 'onboarding_and_portal_guidance',
      syncSubjectId: input.syncSubjectId,
      inputSummary: { context: input.workspaceContext ?? 'dashboard', language: input.language },
      outcomeSummary: { completion: ctx.profileCompletionPercent, geminiUsed: aiOut.geminiUsed },
      userAuthorized: input.aiConsentGranted,
      status: 'completed',
      latencyMs: performance.now() - t0,
    });

    return {
      agent: 'student_guidance' as const,
      summary: aiOut.text,
      geminiUsed: aiOut.geminiUsed,
      geminiModel: aiOut.model,
      profileCompletionPercent: ctx.profileCompletionPercent,
      missingOnboardingFields: onboardingStepsMissing,
    };
  }

  // 6. Document Analysis & Checklist Agent
  async runDocumentAnalysisAgent(input: {
    opportunityId?: string;
    file?: UploadedMultimodalFile;
    consentGranted: boolean;
    syncSubjectId?: string;
    language: 'en' | 'ta';
  }) {
    const t0 = performance.now();
    if (!input.consentGranted) {
      await this.provider.recordAgentAuditLog({
        agentName: 'document_analysis',
        capability: 'document_consent_guard',
        syncSubjectId: input.syncSubjectId,
        opportunityId: input.opportunityId,
        inputSummary: { hasFile: Boolean(input.file) },
        outcomeSummary: { blocked: true },
        blockedByAuthGuard: true,
        status: 'blocked',
        latencyMs: performance.now() - t0,
      });
      throw new Error('DOCUMENT_CONSENT_REQUIRED: Explicit student consent required for Document Analysis Agent.');
    }

    const ctx = await this.loadStudentContext(input.syncSubjectId);
    const extraction = input.file
      ? await this.docAnalyzer.analyzeDocument({
          traceId: `doc_s6_${Date.now()}`,
          file: input.file,
          consentGranted: true,
        })
      : null;

    let checklist: {
      opportunityTitle: string;
      readyDocs: string[];
      missingMandatoryDocs: Array<{ docType: string; label: string; maxAgeDays: number | null }>;
      guidanceText: string;
    } | null = null;

    if (input.opportunityId) {
      const detail = await this.oppRepo.getOpportunityDetail(input.opportunityId);
      if (detail) {
        const opp = detail.opportunity;
        const evalRes = evaluateOpportunityEligibility(opp, ctx.profile, ctx.availableDocTypes);
        const readyDocs = opp.requiredDocuments
          .filter((d) => !evalRes.missingDocuments.some((m) => m.docType === d.docType))
          .map((d) => d.label);
        checklist = {
          opportunityTitle: opp.title,
          readyDocs,
          missingMandatoryDocs: evalRes.missingDocuments.map((m) => ({
            docType: m.docType,
            label: m.label,
            maxAgeDays: opp.requiredDocuments.find((d) => d.docType === m.docType)?.maxAgeDays ?? null,
          })),
          guidanceText:
            evalRes.missingDocuments.length === 0
              ? `All mandatory certificates for ${opp.title} are present.`
              : `Prepare and verify ${evalRes.missingDocuments.length} missing mandatory document(s): ${evalRes.missingDocumentLabels.join(', ')}.`,
        };
      }
    }

    await this.provider.recordAgentAuditLog({
      agentName: 'document_analysis',
      capability: extraction ? 'multimodal_metadata_and_checklist' : 'document_checklist_audit',
      syncSubjectId: input.syncSubjectId,
      opportunityId: input.opportunityId,
      inputSummary: { hasFile: Boolean(input.file), hasOpportunity: Boolean(input.opportunityId) },
      outcomeSummary: {
        extractedDocType: extraction?.docType ?? null,
        missingDocsCount: checklist?.missingMandatoryDocs.length ?? null,
      },
      userAuthorized: true,
      status: 'completed',
      latencyMs: performance.now() - t0,
    });

    return {
      agent: 'document_analysis' as const,
      extraction,
      checklist,
    };
  }

  // 7. Application Preparation Agent (strictly never submits without explicit authorization)
  async runApplicationPreparationAgent(input: {
    opportunityId: string;
    syncSubjectId?: string;
    language: 'en' | 'ta';
    aiConsentGranted: boolean;
  }) {
    const t0 = performance.now();
    const traceId = `prep_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const detail = await this.oppRepo.getOpportunityDetail(input.opportunityId);
    if (!detail) return null;

    const opp = detail.opportunity;
    const ctx = await this.loadStudentContext(input.syncSubjectId);
    const ev = evaluateOpportunityEligibility(opp, ctx.profile, ctx.availableDocTypes);

    const fallbackText =
      input.language === 'ta'
        ? `${opp.title} விண்ணப்பத்தைத் தயார் செய்ய ${opp.steps.length} படிகள் மற்றும் ${ev.missingDocuments.length} விடுபட்ட ஆவணங்கள் உள்ளன. உங்கள் நேரடி ஒப்புதல் இன்றி எந்த விண்ணப்பமும் சமர்ப்பிக்கப்படாது.`
        : `Preparation plan ready for ${opp.title} (${ev.label}). Complete ${ev.missingDocuments.length} missing document(s) before submitting at ${ev.officialSource.applicationUrl}. ANANTA AI never submits an application without your explicit confirmation.`;

    const aiOut = await this.synthesizeGroundedGuidance({
      traceId,
      operation: 'stage6_application_prep',
      language: input.language,
      aiConsentGranted: input.aiConsentGranted,
      systemInstruction:
        'You are the ANANTA Application Preparation Agent. Walk the student clearly through the verified steps and missing documents for the official portal. Explicitly remind them that final submission requires their direct review and portal action.',
      contextPayload: {
        title: opp.title,
        officialPortal: ev.officialSource.applicationUrl,
        deterministicStatus: ev.status,
        missingDocuments: ev.missingDocumentLabels,
        steps: opp.steps,
        language: input.language,
      },
      fallbackText,
    });

    await this.provider.recordAgentAuditLog({
      agentName: 'application_preparation',
      capability: 'build_guided_application_plan',
      syncSubjectId: input.syncSubjectId,
      opportunityId: opp.id,
      inputSummary: { opportunityId: opp.id },
      outcomeSummary: { stepsCount: opp.steps.length, missingDocs: ev.missingDocuments.length },
      userAuthorized: input.aiConsentGranted,
      status: 'completed',
      latencyMs: performance.now() - t0,
    });

    return {
      agent: 'application_preparation' as const,
      opportunityId: opp.id,
      title: opp.title,
      eligibilityStatus: ev.status,
      eligibilityLabel: ev.label,
      officialPortalUrl: ev.officialSource.applicationUrl,
      steps: opp.steps,
      missingDocuments: ev.missingDocuments,
      submitted: false,
      requiresExplicitConfirmation: true,
      guidance: aiOut.text,
      geminiUsed: aiOut.geminiUsed,
      geminiModel: aiOut.model,
    };
  }

  /**
   * Stage 8 STEP 4: Full Gemini Application Preparation Assistant
   * Generates personal statement draft, application description, form field pre-fill,
   * document checklist, and missing-information detection. Never submits or bypasses gates.
   */
  async assistStage8ApplicationPreparation(input: {
    opportunityId: string;
    syncSubjectId: string;
    language: 'en' | 'ta';
    aiConsentGranted: boolean;
    customGoalsNote?: string;
    existingAnswers?: Record<string, string | number | boolean | string[]>;
  }) {
    const t0 = performance.now();
    const traceId = `prep8_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const detail = await this.oppRepo.getOpportunityDetail(input.opportunityId);
    if (!detail) return null;

    const opp = detail.opportunity;
    const ctx = await this.loadStudentContext(input.syncSubjectId);
    const ev = evaluateOpportunityEligibility(opp, ctx.profile, ctx.availableDocTypes);
    const profileAttrs = (ctx.profile?.attributes ?? {}) as Record<string, unknown>;

    const prefilledFormFields: Array<{
      fieldKey: string;
      label: string;
      suggestedValue: string | number | boolean | null;
      source: 'student_profile' | 'student_input' | 'missing';
      required: boolean;
      sensitive: boolean;
    }> = [];

    const schemaFields = opp.applicationSchema?.fields ?? [
      { fieldKey: 'fullName', label: 'Applicant Full Name', profileKey: 'fullName', required: true, sensitive: false },
      { fieldKey: 'stateCode', label: 'Domicile State / UT', profileKey: 'regionCode', required: true, sensitive: false },
      { fieldKey: 'educationLevel', label: 'Current Education Level', profileKey: 'educationLevel', required: true, sensitive: false },
      { fieldKey: 'courseOrStream', label: 'Course / Stream', profileKey: 'courseType', required: true, sensitive: false },
      { fieldKey: 'institutionName', label: 'College / University Name', profileKey: 'institutionName', required: true, sensitive: false },
      { fieldKey: 'academicScorePercent', label: 'Latest Academic Percentage / CGPA', profileKey: 'academicScorePercent', required: true, sensitive: false },
      { fieldKey: 'annualIncomeInr', label: 'Annual Family Income (INR)', profileKey: 'annualHouseholdIncomeInr', required: true, sensitive: false },
    ];

    const missingInfoDetected: string[] = [];
    for (const f of schemaFields) {
      const existingVal = input.existingAnswers?.[f.fieldKey];
      const profileKey = (f as { profileKey?: string }).profileKey ?? f.fieldKey;
      const resolvedFromTopLevel =
        ctx.profile[profileKey] ??
        (profileKey === 'annualHouseholdIncomeInr' ? ctx.profile.annualHouseholdIncomeUsd : undefined) ??
        (profileKey === 'regionCode' ? ctx.profile.domicileState : undefined) ??
        (profileKey === 'courseName' ? ctx.profile.courseType : undefined);
      const profileVal =
        existingVal !== undefined
          ? existingVal
          : resolvedFromTopLevel ??
            (profileAttrs[profileKey] as string | number | boolean | undefined) ??
            null;

      const missing = profileVal === null || profileVal === undefined || String(profileVal).trim() === '';
      if (missing && (f.required ?? true)) {
        missingInfoDetected.push(`Missing required field: ${f.label}`);
      }
      prefilledFormFields.push({
        fieldKey: f.fieldKey,
        label: f.label,
        suggestedValue: missing ? null : (profileVal as string | number | boolean),
        source:
          existingVal !== undefined
            ? 'student_input'
            : missing
              ? 'missing'
              : 'student_profile',
        required: f.required ?? true,
        sensitive: Boolean(f.sensitive),
      });
    }

    for (const missingDoc of ev.missingDocumentLabels) {
      missingInfoDetected.push(`Missing required document in Vault: ${missingDoc}`);
    }
    for (const unverified of ev.unverifiedConditions) {
      missingInfoDetected.push(`Unverified eligibility criterion: ${unverified}`);
    }

    const checklistItems = opp.requiredDocuments.map((doc) => {
      const hasDoc = ctx.availableDocTypes.includes(doc.docType);
      return {
        id: doc.docType,
        label: doc.label,
        required: doc.mandatory,
        completed: hasDoc,
        statusLabel: hasDoc ? 'Available in Private Document Vault' : 'Upload needed in Document Vault',
      };
    });

    const studentCourse =
      typeof profileAttrs.courseName === 'string' && profileAttrs.courseName.trim()
        ? profileAttrs.courseName.trim()
        : typeof ctx.profile?.educationLevel === 'string'
          ? ctx.profile.educationLevel.replace(/_/g, ' ')
          : 'higher education studies';
    const studentState =
      typeof ctx.profile?.regionCode === 'string' ? ctx.profile.regionCode : 'India';
    const customGoal = input.customGoalsNote?.trim() || 'continuing academic excellence and contributing back to my community';

    const fallbackStatement =
      input.language === 'ta'
        ? `நான் ${studentState} பகுதியைச் சேர்ந்த ${studentCourse} மாணவன்/மாணவி. ${opp.provider} வழங்கும் "${opp.title}" உதவித்தொகை எனது கல்வி தொடர்ச்சியை உறுதிப்படுத்தவும் ${customGoal} இலக்கை அடையவும் பெரிதும் உதவும். அனைத்து சான்றிதழ்களையும் அதிகாரப்பூர்வ விதிகளுக்கு உட்பட்டு நேர்மையாக சமர்ப்பிக்கிறேன்.`
        : `I am currently pursuing ${studentCourse} in ${studentState} and am applying for the ${opp.title} offered by ${opp.provider}. This opportunity directly supports my commitment to ${customGoal} while alleviating family educational expenses. All academic and eligibility details submitted alongside my verified documents are accurate to the best of my knowledge.`;

    const fallbackDescription = `Application package prepared for ${opp.title} (${opp.provider}). Benefit overview: ${opp.benefitSummary}. Eligibility status verified by rule engine: ${ev.label}.`;
    const academicScoreText =
      ctx.profile?.academicScorePercent !== undefined && ctx.profile?.academicScorePercent !== null
        ? `${String(ctx.profile.academicScorePercent)}% verified academic score`
        : 'academic percentage/CGPA pending update in profile';
    const incomeText =
      ctx.profile?.annualHouseholdIncomeInr !== undefined && ctx.profile?.annualHouseholdIncomeInr !== null
        ? `annual household income of ₹${Number(ctx.profile.annualHouseholdIncomeInr).toLocaleString('en-IN')}`
        : 'family annual income pending verification';

    const fallbackScholarshipEssay =
      `My academic focus in ${studentCourse} (${studentState}) reflects steady effort backed by ${academicScoreText}. Receiving the ${opp.title} from ${opp.provider} will reduce direct tuition and academic material burdens so I can dedicate full attention to coursework, skill mastery, and ${customGoal}.`;
    const fallbackSop =
      `Statement of Purpose (Draft): Pursuing ${studentCourse} prepares me to build practical, ethical capabilities aligned with ${customGoal}. ${opp.title} strengthens this trajectory by enabling uninterrupted study while upholding ${opp.provider}'s academic and integrity standards.`;
    const fallbackEducationalBg =
      `Education level: ${typeof ctx.profile?.educationLevel === 'string' ? ctx.profile.educationLevel.replace(/_/g, ' ') : 'Not specified in profile'}; Course: ${studentCourse}; Institution: ${typeof ctx.profile?.institutionName === 'string' ? ctx.profile.institutionName : 'Pending entry'}; Academic record: ${academicScoreText}.`;
    const fallbackFinancialNeed =
      `Declared financial context (${incomeText}) indicates that support from ${opp.title} (${opp.benefitSummary}) will meaningfully offset tuition, hostel/study materials, and examination expenses.`;
    const fallbackCareerGoals =
      `Short- and medium-term goal: complete ${studentCourse} strongly and apply domain knowledge toward ${customGoal}.`;
    const fallbackAchievementSummary =
      `Documented readiness: ${checklistItems.filter((c) => c.completed).length}/${checklistItems.length} checklist document(s) currently matched in Private Vault; please add specific academic honors or project outcomes personally before portal submission.`;

    const prepBundleSchema: Schema = {
      type: Type.OBJECT,
      properties: {
        personalStatementDraft: { type: Type.STRING },
        scholarshipEssayDraft: { type: Type.STRING },
        statementOfPurposeDraft: { type: Type.STRING },
        educationalBackgroundSummary: { type: Type.STRING },
        financialNeedStatement: { type: Type.STRING },
        careerGoalsStatement: { type: Type.STRING },
        achievementSummary: { type: Type.STRING },
      },
      required: ['personalStatementDraft', 'scholarshipEssayDraft', 'statementOfPurposeDraft'],
    };

    let personalStatementDraft = fallbackStatement;
    let scholarshipEssayDraft = fallbackScholarshipEssay;
    let statementOfPurposeDraft = fallbackSop;
    let educationalBackgroundSummary = fallbackEducationalBg;
    let financialNeedStatement = fallbackFinancialNeed;
    let careerGoalsStatement = fallbackCareerGoals;
    let achievementSummary = fallbackAchievementSummary;
    let geminiUsed = false;
    let fallbackReason: string | null = !input.aiConsentGranted
      ? 'AI_CONSENT_NOT_GRANTED'
      : !this.provider.isConfigured()
        ? 'API_KEY_MISSING: GEMINI_API_KEY is not configured.'
        : null;

    if (input.aiConsentGranted && this.provider.isConfigured()) {
      const aiBundle = await this.provider.generateStructuredJson({
        traceId,
        operation: 'stage8_full_application_narrative_bundle',
        parts: [
          {
            text: JSON.stringify({
              scholarshipTitle: opp.title,
              provider: opp.provider,
              benefitSummary: opp.benefitSummary,
              educationLevel: ctx.profile?.educationLevel ?? null,
              institutionName: ctx.profile?.institutionName ?? null,
              academicScorePercent: ctx.profile?.academicScorePercent ?? null,
              annualHouseholdIncomeInr: ctx.profile?.annualHouseholdIncomeInr ?? null,
              courseOrFocus: studentCourse,
              regionCode: studentState,
              customGoalsNote: customGoal,
              eligibilityStatus: ev.status,
              language: input.language,
            }),
          },
        ],
        systemInstruction:
          'You are the ANANTA AI Application Preparation Assistant. Draft truthful, concise application drafts grounded STRICTLY in the provided student profile fields and official scheme summary. Never fabricate grades, awards, institutions, or financial amounts. If a value is null, refer to it honestly as pending verification. Respond in the requested language ("ta" Tamil with English scheme terms, or "en" English).',
        responseSchema: prepBundleSchema,
        parse: (raw) => raw as Record<string, unknown>,
        temperature: 0.2,
      });

      if (aiBundle.usedGemini && aiBundle.data) {
        const d = aiBundle.data;
        if (typeof d.personalStatementDraft === 'string' && d.personalStatementDraft.trim()) {
          personalStatementDraft = d.personalStatementDraft.trim();
        }
        if (typeof d.scholarshipEssayDraft === 'string' && d.scholarshipEssayDraft.trim()) {
          scholarshipEssayDraft = d.scholarshipEssayDraft.trim();
        }
        if (typeof d.statementOfPurposeDraft === 'string' && d.statementOfPurposeDraft.trim()) {
          statementOfPurposeDraft = d.statementOfPurposeDraft.trim();
        }
        if (typeof d.educationalBackgroundSummary === 'string' && d.educationalBackgroundSummary.trim()) {
          educationalBackgroundSummary = d.educationalBackgroundSummary.trim();
        }
        if (typeof d.financialNeedStatement === 'string' && d.financialNeedStatement.trim()) {
          financialNeedStatement = d.financialNeedStatement.trim();
        }
        if (typeof d.careerGoalsStatement === 'string' && d.careerGoalsStatement.trim()) {
          careerGoalsStatement = d.careerGoalsStatement.trim();
        }
        if (typeof d.achievementSummary === 'string' && d.achievementSummary.trim()) {
          achievementSummary = d.achievementSummary.trim();
        }
        geminiUsed = true;
        fallbackReason = null;
      } else {
        fallbackReason = aiBundle.error ?? 'GEMINI_APPLICATION_PREP_FALLBACK';
      }
    }

    await this.provider.recordAgentAuditLog({
      agentName: 'application_preparation',
      capability: 'stage8_form_statement_and_checklist',
      syncSubjectId: input.syncSubjectId,
      opportunityId: opp.id,
      inputSummary: {
        opportunityId: opp.id,
        fieldsCount: prefilledFormFields.length,
        missingCount: missingInfoDetected.length,
      },
      outcomeSummary: {
        checklistItemsCount: checklistItems.length,
        geminiUsed,
      },
      userAuthorized: input.aiConsentGranted,
      status: 'completed',
      latencyMs: performance.now() - t0,
    });

    return {
      agent: 'application_preparation' as const,
      opportunityId: opp.id,
      title: opp.title,
      provider: opp.provider,
      officialDeadlineAt: opp.deadlineAt ? new Date(opp.deadlineAt).toISOString() : null,
      officialPortalUrl: ev.officialSource.applicationUrl,
      eligibilityStatus: ev.status,
      eligibilityLabel: ev.label,
      personalStatementDraft,
      scholarshipEssayDraft,
      statementOfPurposeDraft,
      educationalBackgroundSummary,
      financialNeedStatement,
      careerGoalsStatement,
      achievementSummary,
      applicationDescriptionDraft: fallbackDescription,
      prefilledFormFields,
      checklistItems,
      missingInfoDetected,
      requiresStudentReview: true,
      submitted: false,
      aiDraftNotice:
        'AI-assisted preparation draft — inspect, personalize, and explicitly confirm accuracy before official submission.',
      geminiUsed,
      geminiModel: this.provider.model,
      fallbackUsed: !geminiUsed,
      fallbackReason,
    };
  }

  // 8. Deadline Monitoring Agent
  async runDeadlineMonitoringAgent(input: {
    regionCode?: string;
    syncSubjectId?: string;
    language: 'en' | 'ta';
    aiConsentGranted: boolean;
  }) {
    const t0 = performance.now();
    const traceId = `dead_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const { items } = await this.oppRepo.listOpportunities({
      regionCode: input.regionCode && input.regionCode !== 'all' ? input.regionCode : undefined,
      limit: 1000,
    });

    const nowMs = Date.now();
    const categorized = {
      openWithDeadline: [] as Array<{ opportunityId: string; title: string; deadlineAt: string; officialUrl: string }>,
      closingSoon14Days: [] as Array<{ opportunityId: string; title: string; deadlineAt: string; officialUrl: string }>,
      upcoming: [] as Array<{ opportunityId: string; title: string; opensAt: string; officialUrl: string }>,
      rollingOrUnconfirmedCount: 0,
      closedCount: 0,
    };

    for (const opp of items) {
      const p = evaluateApplicationPeriod(opp, nowMs);
      if (p.periodStatus === 'open' && opp.deadlineAt != null) {
        const entry = {
          opportunityId: opp.id,
          title: opp.title,
          deadlineAt: new Date(opp.deadlineAt).toISOString(),
          officialUrl: opp.applicationUrl ?? opp.sourceUrl,
        };
        categorized.openWithDeadline.push(entry);
        if (opp.deadlineAt - nowMs <= 14 * 86400_000) {
          categorized.closingSoon14Days.push(entry);
        }
      } else if (p.periodStatus === 'upcoming' && opp.opensAt != null) {
        categorized.upcoming.push({
          opportunityId: opp.id,
          title: opp.title,
          opensAt: new Date(opp.opensAt).toISOString(),
          officialUrl: opp.applicationUrl ?? opp.sourceUrl,
        });
      } else if (p.periodStatus === 'closed') {
        categorized.closedCount += 1;
      } else {
        categorized.rollingOrUnconfirmedCount += 1;
      }
    }

    const fallbackText =
      input.language === 'ta'
        ? `மொத்த ${items.length} திட்டங்களில் ${categorized.closingSoon14Days.length} திட்டங்கள் 14 நாட்களில் முடிவடைகின்றன; ${categorized.rollingOrUnconfirmedCount} திட்டங்களின் தேதி அதிகாரப்பூர்வ தளத்தில் சரிபார்க்கப்பட வேண்டும்.`
        : `Monitored ${items.length} verified schemes: ${categorized.closingSoon14Days.length} closing within 14 days, ${categorized.openWithDeadline.length} with confirmed open deadlines, ${categorized.upcoming.length} upcoming, and ${categorized.rollingOrUnconfirmedCount} rolling/unconfirmed cycles (never estimated).`;

    const aiOut = await this.synthesizeGroundedGuidance({
      traceId,
      operation: 'stage6_deadline_monitoring',
      language: input.language,
      aiConsentGranted: input.aiConsentGranted,
      systemInstruction:
        'You are the ANANTA Deadline Monitoring Agent. Summarize exact confirmed deadlines and unconfirmed cycles transparently without inventing any dates.',
      contextPayload: {
        language: input.language,
        totalScanned: items.length,
        closingSoon: categorized.closingSoon14Days.slice(0, 6),
        openCount: categorized.openWithDeadline.length,
        upcomingCount: categorized.upcoming.length,
        rollingOrUnconfirmedCount: categorized.rollingOrUnconfirmedCount,
      },
      fallbackText,
    });

    await this.provider.recordAgentAuditLog({
      agentName: 'deadline_monitoring',
      capability: 'audit_deadlines_and_cycles',
      syncSubjectId: input.syncSubjectId,
      inputSummary: { regionCode: input.regionCode ?? 'all' },
      outcomeSummary: {
        closingSoon: categorized.closingSoon14Days.length,
        rollingOrUnconfirmed: categorized.rollingOrUnconfirmedCount,
      },
      userAuthorized: input.aiConsentGranted,
      status: 'completed',
      latencyMs: performance.now() - t0,
    });

    return {
      agent: 'deadline_monitoring' as const,
      summary: aiOut.text,
      geminiUsed: aiOut.geminiUsed,
      geminiModel: aiOut.model,
      totalScanned: items.length,
      closingSoon14Days: categorized.closingSoon14Days.slice(0, 10),
      openWithDeadline: categorized.openWithDeadline.slice(0, 10),
      upcoming: categorized.upcoming.slice(0, 10),
      rollingOrUnconfirmedCount: categorized.rollingOrUnconfirmedCount,
      closedCount: categorized.closedCount,
    };
  }

  // Unified contextual dispatcher used across Discover, Dashboard, Document Vault, Tracker, Onboarding
  async routeContextualAssistance(input: {
    message: string;
    workspaceContext: Stage6WorkspaceContext;
    agentHint?: Stage6AgentType;
    opportunityId?: string;
    compareOpportunityIds?: string[];
    regionCode?: string;
    syncSubjectId?: string;
    language: 'en' | 'ta';
    aiConsentGranted: boolean;
  }) {
    const guard = detectAndSanitizePromptInjection(input.message);
    if (guard.blocked) {
      await this.provider.recordAgentAuditLog({
        agentName: input.agentHint ?? 'student_guidance',
        capability: 'prompt_injection_guard',
        syncSubjectId: input.syncSubjectId,
        inputSummary: { workspaceContext: input.workspaceContext, matchedRule: guard.matchedRule },
        outcomeSummary: { blocked: true },
        blockedByAuthGuard: true,
        status: 'blocked',
        latencyMs: 0,
      });
      return {
        agent: input.agentHint ?? 'student_guidance',
        blockedByGuardrail: true,
        guardrailReason: `Prompt blocked for safety (${guard.matchedRule}). Please ask about verified scholarships, eligibility, documents, or deadlines.`,
        reply:
          input.language === 'ta'
            ? 'பாதுகாப்புக் காரணங்களால் இந்தக் கோரிக்கை தடுக்கப்பட்டது. தயவுசெய்து சரிபார்க்கப்பட்ட உதவித்தொகை, தகுதி அல்லது ஆவணங்கள் குறித்துக் கேளுங்கள்.'
            : 'That instruction could not be processed safely by ANANTA AI’s guardrails. Please ask about verified scholarships, eligibility rules, documents, or official deadlines.',
        geminiUsed: false,
        geminiModel: this.provider.model,
        piiRedacted: guard.piiRedacted,
      };
    }

    const qLower = guard.sanitizedText.toLowerCase();
    let chosen: Stage6AgentType = input.agentHint ?? 'student_guidance';

    if (!input.agentHint) {
      if (input.compareOpportunityIds && input.compareOpportunityIds.length >= 2) {
        chosen = 'student_guidance';
      } else if (qLower.includes('compare') || qLower.includes('vs') || qLower.includes('difference')) {
        chosen = 'scholarship_research';
      } else if (qLower.includes('private') || qLower.includes('tata') || qLower.includes('reliance') || qLower.includes('hdfc') || qLower.includes('sbi') || qLower.includes('foundation')) {
        chosen = 'private_scholarship';
      } else if (qLower.includes('govt') || qLower.includes('government') || qLower.includes('central') || qLower.includes('state') || qLower.includes('nsp') || qLower.includes('aicte') || qLower.includes('ugc')) {
        chosen = 'government_scheme';
      } else if (qLower.includes('deadline') || qLower.includes('last date') || qLower.includes('closing') || qLower.includes('upcoming')) {
        chosen = 'deadline_monitoring';
      } else if (input.workspaceContext === 'vault' || qLower.includes('document') || qLower.includes('certificate') || qLower.includes('checklist')) {
        chosen = 'document_analysis';
      } else if (input.workspaceContext === 'tracker' && input.opportunityId) {
        chosen = 'application_preparation';
      } else if ((qLower.includes('eligib') || qLower.includes('qualif') || qLower.includes('why')) && input.opportunityId) {
        chosen = 'eligibility_explanation';
      } else if (input.workspaceContext === 'discover' || qLower.includes('find') || qLower.includes('search') || qLower.includes('recommend')) {
        chosen = 'scholarship_research';
      }
    }

    if (input.compareOpportunityIds && input.compareOpportunityIds.length >= 2) {
      const cmp = await this.compareScholarships({
        opportunityIds: input.compareOpportunityIds,
        syncSubjectId: input.syncSubjectId,
        language: input.language,
        aiConsentGranted: input.aiConsentGranted,
      });
      return {
        agent: 'student_guidance' as const,
        blockedByGuardrail: false,
        reply: cmp.summary,
        geminiUsed: cmp.geminiUsed,
        geminiModel: cmp.geminiModel,
        piiRedacted: guard.piiRedacted,
        data: cmp,
      };
    }

    switch (chosen) {
      case 'government_scheme': {
        const out = await this.runGovernmentSchemeAgent({
          query: guard.sanitizedText,
          regionCode: input.regionCode,
          syncSubjectId: input.syncSubjectId,
          language: input.language,
          aiConsentGranted: input.aiConsentGranted,
        });
        return { agent: chosen, blockedByGuardrail: false, reply: out.summary, geminiUsed: out.geminiUsed, geminiModel: out.geminiModel, piiRedacted: guard.piiRedacted, data: out };
      }
      case 'private_scholarship': {
        const out = await this.runPrivateScholarshipAgent({
          query: guard.sanitizedText,
          syncSubjectId: input.syncSubjectId,
          language: input.language,
          aiConsentGranted: input.aiConsentGranted,
        });
        return { agent: chosen, blockedByGuardrail: false, reply: out.summary, geminiUsed: out.geminiUsed, geminiModel: out.geminiModel, piiRedacted: guard.piiRedacted, data: out };
      }
      case 'eligibility_explanation': {
        if (input.opportunityId) {
          const out = await this.runEligibilityExplanationAgent({
            opportunityId: input.opportunityId,
            syncSubjectId: input.syncSubjectId,
            language: input.language,
            aiConsentGranted: input.aiConsentGranted,
          });
          if (out) {
            return { agent: chosen, blockedByGuardrail: false, reply: out.explanation, geminiUsed: out.geminiUsed, geminiModel: out.geminiModel, piiRedacted: guard.piiRedacted, data: out };
          }
        }
        break;
      }
      case 'document_analysis': {
        if (!input.aiConsentGranted) {
          return {
            agent: chosen,
            blockedByGuardrail: false,
            reply:
              input.language === 'ta'
                ? 'ஆவணப் பட்டியல் சரிபார்ப்புக்கு உங்கள் AI & ஆவண ஒப்புதலை இயக்கவும்.'
                : 'Enable AI assistance consent to run the Document Checklist & Metadata Assistant on your ready certificates.',
            geminiUsed: false,
            geminiModel: this.provider.model,
            piiRedacted: guard.piiRedacted,
          };
        }
        const out = await this.runDocumentAnalysisAgent({
          opportunityId: input.opportunityId,
          consentGranted: true,
          syncSubjectId: input.syncSubjectId,
          language: input.language,
        });
        return {
          agent: chosen,
          blockedByGuardrail: false,
          reply: out.checklist?.guidanceText ?? 'Document readiness checklist ready in Vault.',
          geminiUsed: false,
          geminiModel: this.provider.model,
          piiRedacted: guard.piiRedacted,
          data: out,
        };
      }
      case 'application_preparation': {
        if (input.opportunityId) {
          const out = await this.runApplicationPreparationAgent({
            opportunityId: input.opportunityId,
            syncSubjectId: input.syncSubjectId,
            language: input.language,
            aiConsentGranted: input.aiConsentGranted,
          });
          if (out) {
            return { agent: chosen, blockedByGuardrail: false, reply: out.guidance, geminiUsed: out.geminiUsed, geminiModel: out.geminiModel, piiRedacted: guard.piiRedacted, data: out };
          }
        }
        break;
      }
      case 'deadline_monitoring': {
        const out = await this.runDeadlineMonitoringAgent({
          regionCode: input.regionCode,
          syncSubjectId: input.syncSubjectId,
          language: input.language,
          aiConsentGranted: input.aiConsentGranted,
        });
        return { agent: chosen, blockedByGuardrail: false, reply: out.summary, geminiUsed: out.geminiUsed, geminiModel: out.geminiModel, piiRedacted: guard.piiRedacted, data: out };
      }
      case 'scholarship_research': {
        const out = await this.runScholarshipResearchAgent({
          query: guard.sanitizedText,
          regionCode: input.regionCode,
          syncSubjectId: input.syncSubjectId,
          language: input.language,
          aiConsentGranted: input.aiConsentGranted,
        });
        return { agent: chosen, blockedByGuardrail: false, reply: out.summary, geminiUsed: out.geminiUsed, geminiModel: out.geminiModel, piiRedacted: guard.piiRedacted, data: out };
      }
    }

    const guidanceOut = await this.runStudentGuidanceAgent({
      question: guard.sanitizedText,
      workspaceContext: input.workspaceContext,
      syncSubjectId: input.syncSubjectId,
      language: input.language,
      aiConsentGranted: input.aiConsentGranted,
    });
    return {
      agent: 'student_guidance' as const,
      blockedByGuardrail: false,
      reply: guidanceOut.summary,
      geminiUsed: guidanceOut.geminiUsed,
      geminiModel: guidanceOut.geminiModel,
      piiRedacted: guard.piiRedacted,
      data: guidanceOut,
    };
  }
}
