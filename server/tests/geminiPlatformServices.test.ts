import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv, validateGeminiEnv, validateGoogleOAuthEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { GeminiProvider } from '../src/gemini/geminiProvider.js';
import {
  GeminiChatService,
  GeminiDocumentAnalyzer,
  GeminiEligibilityAgent,
  GeminiScholarshipResearchAgent,
} from '../src/gemini/geminiPlatformServices.js';
import { GeminiService } from '../src/gemini/geminiService.js';
import { seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

describe('ANANTA AI Google Gemini Platform Architecture & Integration', () => {
  let db: SqlDatabase;
  let app: Awaited<ReturnType<typeof createServerApp>>;
  let sampleOpportunityId: string;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);

    const oppRow = await db.query<{ id: string }>(
      `SELECT id FROM opportunities WHERE verification_status = 'officially_verified' LIMIT 1`,
    );
    sampleOpportunityId = oppRow.rows[0]!.id;

    const env = loadEnv({
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-2.5-flash',
      ADMIN_API_TOKEN: 'test_admin_gemini_platform_32chars',
      AUTH_SECRET: 'test_auth_gemini_platform_32chars',
    });
    app = await createServerApp({ db, env, logger: false });
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
  });

  it('validates Gemini and Google OAuth env without leaking secret credentials', () => {
    const missingRes = validateGeminiEnv({
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-2.5-flash',
      GEMINI_API_BASE_URL: '',
    });
    expect(missingRes.valid).toBe(false);
    expect(missingRes.configured).toBe(false);
    expect(missingRes.missing).toContain('GEMINI_API_KEY');
    expect(missingRes.errorMessage).toContain('GEMINI_ENV_VALIDATION_FAILED');

    const badBaseRes = validateGeminiEnv({
      GEMINI_API_KEY: 'dummy-test-key-value-not-real',
      GEMINI_MODEL: 'gemini-2.5-pro',
      GEMINI_API_BASE_URL: 'http://insecure.example.com',
    });
    expect(badBaseRes.valid).toBe(false);
    expect(badBaseRes.invalid.some((x) => x.includes('GEMINI_API_BASE_URL'))).toBe(true);
    expect(badBaseRes.errorMessage).not.toContain('dummy-test-key-value-not-real');

    const validRes = validateGeminiEnv({
      GEMINI_API_KEY: 'dummy-test-key-value-not-real',
      GEMINI_MODEL: 'gemini-2.5-flash',
      GEMINI_API_BASE_URL: 'https://generativelanguage.googleapis.com',
    });
    expect(validRes.valid).toBe(true);
    expect(validRes.configured).toBe(true);
    expect(validRes.errorMessage).toBeNull();

    const oauthMissing = validateGoogleOAuthEnv({
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      GOOGLE_REDIRECT_URI: '',
    });
    expect(oauthMissing.configured).toBe(false);
    expect(oauthMissing.missing).toEqual(['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']);
  });

  it('keeps GeminiProvider deterministic when unconfigured and invokes SDK cleanly when mocked', async () => {
    const unconfigured = new GeminiProvider(db, {
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-2.5-flash',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-live-2.5-flash-native-audio',
      GEMINI_TIMEOUT_MS: 5000,
    });
    expect(unconfigured.isConfigured()).toBe(false);
    const offlineText = await unconfigured.generateText({
      traceId: 'tr_offline_1',
      operation: 'unit_test_text',
      prompt: 'List verified schemes',
      systemInstruction: 'System',
    });
    expect(offlineText.usedGemini).toBe(false);
    expect(offlineText.error).toContain('GEMINI_API_KEY');

    const configured = new GeminiProvider(db, {
      GEMINI_API_KEY: 'unit-test-fake-key',
      GEMINI_MODEL: 'gemini-2.5-flash',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-live-2.5-flash-native-audio',
      GEMINI_TIMEOUT_MS: 5000,
    });
    expect(configured.isConfigured()).toBe(true);
    const sdk = configured.getSdkClient()!;
    const spy = vi.spyOn(sdk.models, 'generateContent').mockResolvedValueOnce({
      text: 'Verified NSP Post-Matric Scheme pays up to ₹12,000/yr.',
      usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 15 },
    } as never);

    const liveRes = await configured.generateText({
      traceId: 'tr_mocked_1',
      operation: 'unit_test_text',
      prompt: 'Explain NSP Post-Matric',
      systemInstruction: 'Stay grounded',
    });
    expect(liveRes.usedGemini).toBe(true);
    expect(liveRes.model).toBe('gemini-2.5-flash');
    expect(liveRes.text).toContain('Verified NSP Post-Matric');
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('masks PII in GeminiChatService and preserves deterministic status in GeminiEligibilityAgent', async () => {
    const provider = new GeminiProvider(db, {
      GEMINI_API_KEY: 'unit-test-fake-key',
      GEMINI_MODEL: 'gemini-2.5-pro',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-live-2.5-flash-native-audio',
      GEMINI_TIMEOUT_MS: 5000,
    });
    const generateSpy = vi
      .spyOn(provider, 'generateText')
      .mockResolvedValue({
        usedGemini: true,
        text: 'Grounded reply from configurable Gemini model.',
        model: 'gemini-2.5-pro',
      });

    const chatService = new GeminiChatService(provider);
    const chatReply = await chatService.synthesizeGroundedReply({
      traceId: 'tr_chat_pii',
      userMessage: 'My Aadhaar 1234 5678 9012 and PAN ABCDE1234F — find income scholarships',
      language: 'en',
      aiConsentGranted: true,
      deterministicReply: 'Deterministic base reply',
      extractedSignals: { socialCategory: 'OBC' },
      matchedOpportunities: [],
      missingProfilePromptFields: [],
      guidedQuestions: [],
      citations: ['https://scholarships.gov.in'],
    });
    expect(chatReply.geminiUsed).toBe(true);
    expect(chatReply.geminiModel).toBe('gemini-2.5-pro');
    const passedPrompt = String(generateSpy.mock.calls[0]?.[0]?.prompt ?? '');
    expect(passedPrompt).not.toContain('1234 5678 9012');
    expect(passedPrompt).not.toContain('ABCDE1234F');

    const consentOffReply = await chatService.synthesizeGroundedReply({
      traceId: 'tr_chat_no_consent',
      userMessage: 'Find engineering scholarships',
      language: 'en',
      aiConsentGranted: false,
      deterministicReply: 'Deterministic base reply',
      extractedSignals: {},
      matchedOpportunities: [],
      missingProfilePromptFields: [],
      guidedQuestions: [],
      citations: [],
    });
    expect(consentOffReply.geminiUsed).toBe(false);
    expect(consentOffReply.reply).toBe('Deterministic base reply');

    const eligibilityAgent = new GeminiEligibilityAgent(db, provider);
    const explain = await eligibilityAgent.explainEligibility({
      traceId: 'tr_elig_1',
      opportunityId: sampleOpportunityId,
      profile: { regionCode: 'IN-TN', annualHouseholdIncomeInr: 180000 },
      language: 'en',
      aiConsentGranted: true,
    });
    expect(explain).not.toBeNull();
    expect(explain?.geminiUsed).toBe(true);
    expect(explain?.geminiModel).toBe('gemini-2.5-pro');
    expect(['eligible', 'possibly_eligible', 'more_information_required', 'not_eligible']).toContain(
      explain?.status,
    );
    generateSpy.mockRestore();
  });

  it('enforces consent and parses deterministic certificate fields in GeminiDocumentAnalyzer', async () => {
    const provider = new GeminiProvider(db, {
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-2.5-flash',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-live-2.5-flash-native-audio',
      GEMINI_TIMEOUT_MS: 5000,
    });
    const analyzer = new GeminiDocumentAnalyzer(provider);

    await expect(
      analyzer.analyzeDocument({
        traceId: 'tr_doc_denied',
        consentGranted: false,
        file: {
          name: 'income_cert.txt',
          mimeType: 'text/plain',
          base64: Buffer.from('Annual Income Rs. 150000').toString('base64'),
          byteSize: 24,
        },
      }),
    ).rejects.toThrow('DOCUMENT_CONSENT_REQUIRED');

    const extracted = await analyzer.analyzeDocument({
      traceId: 'tr_doc_ok',
      consentGranted: true,
      file: {
        name: 'income_certificate_2026.txt',
        mimeType: 'text/plain',
        base64: Buffer.from('Family Annual Income Rs. 1,45,000 issued 2026, Marks 88.5%').toString('base64'),
        byteSize: 60,
      },
    });
    expect(extracted.docType).toBe('income_certificate');
    expect(extracted.extractionSource).toBe('deterministic_parser');
    expect(extracted.geminiUsed).toBe(false);
    expect(extracted.extractedFields.annualIncomeInr).toBe(145000);
    expect(extracted.extractedFields.academicScorePercent).toBe(88.5);
  });

  it('runs deterministic research fallback cleanly in GeminiScholarshipResearchAgent', async () => {
    const provider = new GeminiProvider(db, {
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-2.5-flash',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-live-2.5-flash-native-audio',
      GEMINI_TIMEOUT_MS: 5000,
    });
    const geminiService = new GeminiService(db, {
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-2.5-flash',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-live-2.5-flash-native-audio',
      GEMINI_TIMEOUT_MS: 5000,
    });
    const research = new GeminiScholarshipResearchAgent(db, provider, geminiService);
    const out = await research.researchQuery({
      traceId: 'tr_res_1',
      query: 'Pragati',
      syncSubjectId: '11111111-1111-4111-8111-111111111111',
      aiConsentGranted: true,
    });
    expect(out.geminiUsed).toBe(false);
    expect(out.toolCallsExecuted).toContain('searchScholarships');
    expect(out.summary).toContain('verified scholarship record');
  });

  it('exposes /api/v1/gemini/status, /research, /eligibility-explain, /auth/google/status, and /assistant/chat telemetry', async () => {
    const statusRes = await app.inject({ method: 'GET', url: '/api/v1/gemini/status' });
    expect(statusRes.statusCode).toBe(200);
    const statusJson = statusRes.json();
    expect(statusJson.configured).toBe(false);
    expect(statusJson.model).toBe('gemini-2.5-flash');
    expect(statusJson.envValid).toBe(false);

    const googleStatusRes = await app.inject({ method: 'GET', url: '/api/v1/auth/google/status' });
    expect(googleStatusRes.statusCode).toBe(200);
    expect(googleStatusRes.json().configured).toBe(false);

    const researchRes = await app.inject({
      method: 'POST',
      url: '/api/v1/gemini/research',
      payload: { query: 'AICTE', aiConsentGranted: true },
    });
    expect(researchRes.statusCode).toBe(200);
    expect(researchRes.json().geminiModel).toBe('gemini-2.5-flash');
    expect(researchRes.json().geminiUsed).toBe(false);

    const missingElig = await app.inject({
      method: 'POST',
      url: '/api/v1/gemini/eligibility-explain',
      payload: {
        opportunityId: '99999999-9999-4999-8999-999999999999',
        profile: {},
        language: 'en',
        aiConsentGranted: true,
      },
    });
    expect(missingElig.statusCode).toBe(404);

    const validElig = await app.inject({
      method: 'POST',
      url: '/api/v1/gemini/eligibility-explain',
      payload: {
        opportunityId: sampleOpportunityId,
        profile: { regionCode: 'IN-TN', annualHouseholdIncomeInr: 180000 },
        language: 'en',
        aiConsentGranted: true,
      },
    });
    expect(validElig.statusCode).toBe(200);
    expect(validElig.json().opportunityId).toBe(sampleOpportunityId);
    expect(validElig.json().geminiModel).toBe('gemini-2.5-flash');

    const chatRes = await app.inject({
      method: 'POST',
      url: '/api/v1/assistant/chat',
      payload: {
        message: 'Which engineering scholarships are verified?',
        language: 'en',
        persistHistory: false,
        aiConsentGranted: true,
      },
    });
    expect(chatRes.statusCode).toBe(200);
    const chatJson = chatRes.json();
    expect(chatJson.geminiUsed).toBe(false);
    expect(chatJson.geminiModel).toBe('gemini-2.5-flash');
    expect(typeof chatJson.reply).toBe('string');
  });
});
