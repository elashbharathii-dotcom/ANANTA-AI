import { Type, type Part, type Schema } from '@google/genai';
import { z } from 'zod';
import {
  type EvaluatedScholarshipMatch,
  type ExtractedProfileSignals,
  type GuidedProfileQuestion,
} from '../agents/autonomousScholarshipAgent.js';
import type { SqlDatabase } from '../db/database.js';
import {
  evaluateOpportunityEligibility,
  type MissingDocumentDetail,
  type OfficialDecisionSource,
  type Stage5EligibilityStatus,
} from '../engine/eligibilityEngine.js';
import { EligibilityAssessmentRepository } from '../repositories/eligibilityRepository.js';
import { scrubSensitiveIdentifiers } from '../repositories/notificationAndChatRepository.js';
import { OpportunityRepository } from '../repositories/opportunityRepository.js';
import { GeminiProvider } from './geminiProvider.js';
import { GeminiService, parseUploadedMultimodalFile } from './geminiService.js';
import type { UploadedMultimodalFile } from './schemas.js';
import { GEMINI_FUNCTION_DECLARATIONS, UniversalToolRegistry } from './toolRegistry.js';

const DocumentExtractionResultSchema = z.object({
  docType: z.string().default('other'),
  issuingAuthority: z.string().nullable().optional(),
  annualIncomeInr: z.number().nonnegative().nullable().optional(),
  academicScorePercent: z.number().min(0).max(100).nullable().optional(),
  socialCategory: z.string().nullable().optional(),
  domicileState: z.string().nullable().optional(),
  disabilityPercent: z.number().min(0).max(100).nullable().optional(),
  certificateYear: z.number().int().nullable().optional(),
  expiryDateIso: z.string().nullable().optional(),
  ocrConfidence: z.number().min(0).max(1).default(0.7),
  summaryNotes: z.string().default(''),
});

const GEMINI_DOCUMENT_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    docType: {
      type: Type.STRING,
      enum: [
        'income_certificate',
        'academic_transcript',
        'caste_certificate',
        'domicile_certificate',
        'disability_certificate',
        'identity_proof',
        'enrollment_proof',
        'bank_passbook',
        'other',
      ],
    },
    issuingAuthority: { type: Type.STRING },
    annualIncomeInr: { type: Type.NUMBER },
    academicScorePercent: { type: Type.NUMBER },
    socialCategory: { type: Type.STRING },
    domicileState: { type: Type.STRING },
    disabilityPercent: { type: Type.NUMBER },
    certificateYear: { type: Type.NUMBER },
    expiryDateIso: { type: Type.STRING },
    ocrConfidence: { type: Type.NUMBER },
    summaryNotes: { type: Type.STRING },
  },
  required: ['docType', 'ocrConfidence'],
};

/**
 * GeminiChatService — Grounded bilingual conversational assistant synthesis
 * built cleanly on top of verified catalog matches and deterministic rules.
 */
export class GeminiChatService {
  constructor(private readonly provider: GeminiProvider) {}

  async synthesizeGroundedReply(input: {
    traceId: string;
    userMessage: string;
    language: 'en' | 'ta';
    aiConsentGranted: boolean;
    deterministicReply: string;
    extractedSignals: ExtractedProfileSignals;
    matchedOpportunities: EvaluatedScholarshipMatch[];
    missingProfilePromptFields: string[];
    guidedQuestions: GuidedProfileQuestion[];
    citations: string[];
  }): Promise<{
    reply: string;
    geminiUsed: boolean;
    geminiModel: string;
    fallbackUsed: boolean;
    fallbackReason: string | null;
  }> {
    if (!input.aiConsentGranted) {
      return {
        reply: input.deterministicReply,
        geminiUsed: false,
        geminiModel: this.provider.model,
        fallbackUsed: true,
        fallbackReason: 'AI_CONSENT_NOT_GRANTED',
      };
    }
    if (!this.provider.isConfigured()) {
      return {
        reply: input.deterministicReply,
        geminiUsed: false,
        geminiModel: this.provider.model,
        fallbackUsed: true,
        fallbackReason: 'API_KEY_MISSING: GEMINI_API_KEY is not configured.',
      };
    }

    const scrubbedMsg = scrubSensitiveIdentifiers(input.userMessage);
    const verifiedContext = input.matchedOpportunities.slice(0, 6).map((m) => ({
      title: m.opportunity.title,
      provider: m.opportunity.provider,
      eligibilityStatus: m.eligibilityStatus,
      benefitAmountText: m.opportunity.benefitAmountText ?? m.opportunity.benefitSummary,
      officialUrl: m.opportunity.sourceUrl,
      reasons: m.eligibilityReasons.slice(0, 3),
      missingProfileFields: m.missingProfileFields,
      missingDocumentTypes: m.missingDocumentTypes,
    }));

    const prompt = [
      `Student question (scrubbed): ${scrubbedMsg}`,
      `Preferred language: ${input.language === 'ta' ? 'Tamil (தமிழ்) with clear English scheme names/URLs' : 'English'}`,
      `Extracted non-PII student context: ${JSON.stringify(input.extractedSignals)}`,
      `Verified matched schemes from ANANTA AI PostgreSQL catalog: ${JSON.stringify(verifiedContext)}`,
      `Missing profile fields to ask: ${JSON.stringify(input.missingProfilePromptFields)}`,
      `Official source URLs: ${JSON.stringify(input.citations)}`,
      '',
      'Write a concise, clear, accurate advisory response strictly grounded in the verified matched schemes above. Never invent schemes, amounts, deadlines, or URLs not listed above.',
    ].join('\n');

    const res = await this.provider.generateText({
      traceId: input.traceId,
      operation: 'gemini_chat_synthesis',
      prompt,
      systemInstruction:
        'You are ANANTA AI, an Indian Scholarship & Government Benefit Intelligence Assistant. Only cite schemes, benefit figures, and official URLs present in the provided verified catalog context. Never collect Aadhaar, PAN, phone numbers, or bank account credentials.',
      temperature: 0.2,
    });

    if (!res.usedGemini || !res.text) {
      return {
        reply: input.deterministicReply,
        geminiUsed: false,
        geminiModel: this.provider.model,
        fallbackUsed: true,
        fallbackReason: res.error ?? 'GEMINI_EMPTY_RESPONSE',
      };
    }

    return {
      reply: res.text,
      geminiUsed: true,
      geminiModel: res.model,
      fallbackUsed: false,
      fallbackReason: null,
    };
  }
}

/**
 * GeminiDocumentAnalyzer — Consent-gated multimodal PDF / DOCX / image / text extractor.
 * Never persists raw binary files or unmasked sensitive identifiers.
 */
export class GeminiDocumentAnalyzer {
  constructor(private readonly provider: GeminiProvider) {}

  async analyzeDocument(input: {
    traceId: string;
    file: UploadedMultimodalFile;
    consentGranted: boolean;
    docTypeHint?: string;
  }): Promise<{
    docType: string;
    extractedFields: Record<string, string | number | boolean | null>;
    ocrConfidence: number;
    extractionSource: 'gemini_multimodal' | 'deterministic_parser';
    warnings: string[];
    geminiUsed: boolean;
    geminiModel: string;
  }> {
    if (!input.consentGranted) {
      throw new Error('DOCUMENT_CONSENT_REQUIRED: Explicit user consent required before analyzing files.');
    }

    const parsed = await parseUploadedMultimodalFile(input.file);
    const combinedText = `${input.file.name}\n${parsed.extractedText}`;
    const lower = combinedText.toLowerCase();

    // Deterministic baseline extraction (always computed as verifiable floor)
    let detectedDocType = input.docTypeHint || 'other';
    if (/\bincome\b|salary|annual\s*earnings/i.test(lower)) detectedDocType = 'income_certificate';
    else if (/\bmarksheet\b|cgpa|percentage|grade\s*sheet|transcript/i.test(lower)) detectedDocType = 'academic_transcript';
    else if (/\bcaste\b|community|\bsc\b|\bst\b|\bobc\b|\bews\b/i.test(lower)) detectedDocType = 'caste_certificate';
    else if (/\bdomicile\b|residence|nativity/i.test(lower)) detectedDocType = 'domicile_certificate';
    else if (/\bdisability\b|udid|divyang|benchmark/i.test(lower)) detectedDocType = 'disability_certificate';

    const detFields: Record<string, string | number | boolean | null> = {};
    const incomeMatch = combinedText.match(/(?:rs\.?|inr|₹)\s*([0-9][0-9,]{3,9})/i);
    if (incomeMatch?.[1]) detFields.annualIncomeInr = Number(incomeMatch[1].replace(/,/g, ''));
    const marksMatch = combinedText.match(/(\d{2}(?:\.\d{1,2})?)\s*%/);
    if (marksMatch?.[1]) {
      const pct = Number(marksMatch[1]);
      if (pct >= 0 && pct <= 100) detFields.academicScorePercent = pct;
    }
    const yearMatch = combinedText.match(/\b(202[3-9]|2030)\b/);
    if (yearMatch?.[1]) detFields.certificateYear = Number(yearMatch[1]);

    if (!this.provider.isConfigured()) {
      return {
        docType: detectedDocType,
        extractedFields: detFields,
        ocrConfidence: Object.keys(detFields).length > 0 ? 0.86 : 0.55,
        extractionSource: 'deterministic_parser',
        warnings: parsed.warnings,
        geminiUsed: false,
        geminiModel: this.provider.model,
      };
    }

    const parts: Part[] = [
      {
        text: `Analyze this sanitized Indian student certificate (${input.file.name}). Extract ONLY non-PII eligibility metadata fields (do NOT output Aadhaar/PAN/phone/address). Text layer: ${parsed.extractedText.slice(0, 4000)}`,
      },
    ];
    if (parsed.inlinePart) parts.push(parsed.inlinePart);

    const aiRes = await this.provider.generateStructuredJson({
      traceId: input.traceId,
      operation: 'gemini_document_analyze',
      parts,
      systemInstruction:
        'Extract strictly non-PII Indian scholarship certificate metadata (document category, annual income in INR, percentage marks, community category, domicile state, disability percentage, certificate year, expiry ISO date). Never invent values absent from the document.',
      responseSchema: GEMINI_DOCUMENT_RESPONSE_SCHEMA,
      parse: (raw) => DocumentExtractionResultSchema.parse(raw),
    });

    if (!aiRes.usedGemini || !aiRes.data) {
      return {
        docType: detectedDocType,
        extractedFields: detFields,
        ocrConfidence: Object.keys(detFields).length > 0 ? 0.86 : 0.55,
        extractionSource: 'deterministic_parser',
        warnings: parsed.warnings,
        geminiUsed: false,
        geminiModel: this.provider.model,
      };
    }

    const mergedFields: Record<string, string | number | boolean | null> = { ...detFields };
    if (aiRes.data.issuingAuthority) mergedFields.issuingAuthority = aiRes.data.issuingAuthority;
    if (aiRes.data.annualIncomeInr !== undefined && aiRes.data.annualIncomeInr !== null) {
      mergedFields.annualIncomeInr = aiRes.data.annualIncomeInr;
    }
    if (aiRes.data.academicScorePercent !== undefined && aiRes.data.academicScorePercent !== null) {
      mergedFields.academicScorePercent = aiRes.data.academicScorePercent;
    }
    if (aiRes.data.socialCategory) mergedFields.socialCategory = aiRes.data.socialCategory;
    if (aiRes.data.domicileState) mergedFields.domicileState = aiRes.data.domicileState;
    if (aiRes.data.disabilityPercent !== undefined && aiRes.data.disabilityPercent !== null) {
      mergedFields.disabilityPercent = aiRes.data.disabilityPercent;
    }
    if (aiRes.data.certificateYear !== undefined && aiRes.data.certificateYear !== null) {
      mergedFields.certificateYear = aiRes.data.certificateYear;
    }
    if (aiRes.data.expiryDateIso) mergedFields.expiryDateIso = aiRes.data.expiryDateIso;

    return {
      docType: aiRes.data.docType || detectedDocType,
      extractedFields: mergedFields,
      ocrConfidence: aiRes.data.ocrConfidence,
      extractionSource: 'gemini_multimodal',
      warnings: parsed.warnings,
      geminiUsed: true,
      geminiModel: aiRes.model,
    };
  }
}

/**
 * GeminiScholarshipResearchAgent — Grounded tool-assisted research over ANANTA's
 * verified national/state database & Rajya Sabha education statistics.
 */
export class GeminiScholarshipResearchAgent {
  private readonly geminiService: GeminiService;
  private readonly tools: UniversalToolRegistry;

  constructor(
    db: SqlDatabase,
    private readonly provider: GeminiProvider,
    geminiService: GeminiService,
  ) {
    this.geminiService = geminiService;
    this.tools = new UniversalToolRegistry(db);
  }

  async researchQuery(input: {
    traceId: string;
    query: string;
    syncSubjectId: string;
    regionCode?: string;
    aiConsentGranted: boolean;
  }): Promise<{
    geminiUsed: boolean;
    geminiModel: string;
    fallbackUsed: boolean;
    fallbackReason: string | null;
    summary: string;
    toolCallsExecuted: string[];
  }> {
    const scrubbed = scrubSensitiveIdentifiers(input.query);
    if (!input.aiConsentGranted || !this.provider.isConfigured()) {
      const localSearch = await this.tools.execute({
        toolName: 'searchScholarships',
        args: { query: scrubbed, regionCode: input.regionCode },
        syncSubjectId: input.syncSubjectId,
        userConfirmed: false,
      });
      const count = Number((localSearch.result as { count?: number })?.count ?? 0);
      return {
        geminiUsed: false,
        geminiModel: this.provider.model,
        fallbackUsed: true,
        fallbackReason: !input.aiConsentGranted
          ? 'AI_CONSENT_NOT_GRANTED'
          : 'API_KEY_MISSING: GEMINI_API_KEY is not configured.',
        summary: `Found ${count} verified scholarship record(s) matching "${scrubbed}" deterministically. Configure GEMINI_API_KEY in server/.env for deeper Gemini research synthesis.`,
        toolCallsExecuted: ['searchScholarships'],
      };
    }

    const researchTools = GEMINI_FUNCTION_DECLARATIONS.filter((d) =>
      [
        'searchScholarships',
        'getScholarshipDetails',
        'verifyScholarshipSource',
        'queryHistoricalEducationStats',
      ].includes(d.name ?? ''),
    );

    const out = await this.geminiService.runFunctionCallingSynthesis({
      traceId: input.traceId,
      prompt: `Research question: ${scrubbed}${input.regionCode ? ` (Region focus: ${input.regionCode})` : ''}. Use the verified catalog and historical education stats tools to give an exact, URL-cited summary.`,
      systemInstruction:
        'You are the ANANTA AI Scholarship Research Agent. Use tools to inspect verified Indian central, state, institutional, and CSR foundation schemes plus historical statistics. Cite exact URLs returned by tools and mark unconfirmed dates clearly.',
      functionDeclarations: researchTools,
      executeTool: async (name, args) => {
        const res = await this.tools.execute({
          toolName: name,
          args,
          syncSubjectId: input.syncSubjectId,
          userConfirmed: false,
        });
        return res.result;
      },
      maxTurns: 3,
    });

    return {
      geminiUsed: out.usedGemini,
      geminiModel: this.provider.model,
      fallbackUsed: !out.usedGemini,
      fallbackReason: out.usedGemini ? null : (out.error ?? 'GEMINI_RESEARCH_FALLBACK'),
      summary: out.answer || 'Verified tool lookup completed cleanly (deterministic fallback).',
      toolCallsExecuted: out.toolCallsExecuted,
    };
  }
}

/**
 * GeminiEligibilityAgent — Combines deterministic 4-state rule evaluation with
 * plain-language Gemini guidance while strictly preserving rule truth.
 */
export class GeminiEligibilityAgent {
  private readonly oppRepo: OpportunityRepository;
  private readonly assessmentRepo: EligibilityAssessmentRepository;

  constructor(
    db: SqlDatabase,
    private readonly provider: GeminiProvider,
  ) {
    this.oppRepo = new OpportunityRepository(db);
    this.assessmentRepo = new EligibilityAssessmentRepository(db);
  }

  async explainEligibility(input: {
    traceId: string;
    opportunityId: string;
    profile: Record<string, unknown>;
    availableDocTypes?: string[];
    syncSubjectId?: string;
    language: 'en' | 'ta';
    aiConsentGranted: boolean;
  }): Promise<{
    opportunityId: string;
    title: string;
    status: Stage5EligibilityStatus;
    label: string;
    whyQualifies: string;
    reasons: string[];
    satisfiedConditions: string[];
    unmetConditions: string[];
    unverifiedConditions: string[];
    missingFields: string[];
    missingDocuments: MissingDocumentDetail[];
    applicationPeriodStatus: string;
    applicationPeriodSummary: string;
    officialSource: OfficialDecisionSource;
    explanation: string;
    geminiUsed: boolean;
    geminiModel: string;
    fallbackUsed: boolean;
    fallbackReason: string | null;
  } | null> {
    const detail = await this.oppRepo.getOpportunityDetail(input.opportunityId);
    if (!detail) return null;

    const evalRes = evaluateOpportunityEligibility(
      detail.opportunity,
      input.profile,
      input.availableDocTypes ?? [],
    );

    const reasonsCombined = [
      ...evalRes.satisfiedConditions,
      ...evalRes.unmetConditions,
      ...evalRes.unverifiedConditions,
    ];

    const deterministicExplanation =
      evalRes.status === 'eligible'
        ? `${evalRes.whyQualifies} Official source: ${evalRes.officialSource.sourceUrl}.`
        : evalRes.status === 'not_eligible'
          ? `Not eligible for ${detail.opportunity.title}: ${evalRes.unmetConditions.join('; ') || evalRes.whyQualifies}. Official guidelines: ${evalRes.officialSource.sourceUrl}.`
          : `${evalRes.whyQualifies} Missing/unverified: ${evalRes.missingFields.join(', ') || evalRes.unverifiedConditions.join('; ')}. Official source: ${evalRes.officialSource.sourceUrl}.`;

    let finalExplanation = deterministicExplanation;
    let geminiUsed = false;
    let fallbackReason: string | null = !input.aiConsentGranted
      ? 'AI_CONSENT_NOT_GRANTED'
      : !this.provider.isConfigured()
        ? 'API_KEY_MISSING: GEMINI_API_KEY is not configured.'
        : null;

    if (input.aiConsentGranted && this.provider.isConfigured()) {
      const aiOut = await this.provider.generateText({
        traceId: input.traceId,
        operation: 'gemini_eligibility_explain',
        prompt: JSON.stringify({
          scholarship: detail.opportunity.title,
          officialSource: evalRes.officialSource,
          deterministicStatus: evalRes.status,
          deterministicLabel: evalRes.label,
          whyQualifies: evalRes.whyQualifies,
          satisfiedConditions: evalRes.satisfiedConditions,
          unmetConditions: evalRes.unmetConditions,
          unverifiedConditions: evalRes.unverifiedConditions,
          missingDocuments: evalRes.missingDocumentLabels,
          applicationPeriodSummary: evalRes.applicationPeriodSummary,
          language: input.language,
        }),
        systemInstruction:
          'You are explaining the output of ANANTA AI’s deterministic eligibility rule engine in plain language (2–4 concise sentences). You MUST strictly preserve the exact deterministicStatus ("' +
          evalRes.status +
          '") — never claim Eligible if it says not_eligible or more_information_required, and never alter criteria or invent deadlines/URLs.',
        temperature: 0.1,
      });
      if (aiOut.usedGemini && aiOut.text) {
        finalExplanation = aiOut.text;
        geminiUsed = true;
        fallbackReason = null;
      } else {
        fallbackReason = aiOut.error ?? 'GEMINI_EXPLANATION_FALLBACK';
      }
    }

    if (input.syncSubjectId && /^[0-9a-f-]{36}$/i.test(input.syncSubjectId)) {
      await this.assessmentRepo.saveExplanationText(
        input.syncSubjectId,
        detail.opportunity.id,
        finalExplanation,
      );
    }

    return {
      opportunityId: detail.opportunity.id,
      title: detail.opportunity.title,
      status: evalRes.status,
      label: evalRes.label,
      whyQualifies: evalRes.whyQualifies,
      reasons: reasonsCombined,
      satisfiedConditions: evalRes.satisfiedConditions,
      unmetConditions: evalRes.unmetConditions,
      unverifiedConditions: evalRes.unverifiedConditions,
      missingFields: evalRes.missingFields,
      missingDocuments: evalRes.missingDocuments,
      applicationPeriodStatus: evalRes.applicationPeriodStatus,
      applicationPeriodSummary: evalRes.applicationPeriodSummary,
      officialSource: evalRes.officialSource,
      explanation: finalExplanation,
      geminiUsed,
      geminiModel: this.provider.model,
      fallbackUsed: !geminiUsed,
      fallbackReason,
    };
  }
}
