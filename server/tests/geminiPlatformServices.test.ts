import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv, validateGeminiEnv, validateGoogleOAuthEnv } from '../src/config/env.js';
import { createAiProvider } from '../src/core/aiProvider.js';
import { AnantaCoreOrchestrator } from '../src/core/anantaCore.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { GeminiProvider, classifyGeminiError, sanitizeGeminiErrorMessage } from '../src/gemini/geminiProvider.js';
import {
  GeminiChatService,
  GeminiDocumentAnalyzer,
  GeminiEligibilityAgent,
  GeminiScholarshipResearchAgent,
} from '../src/gemini/geminiPlatformServices.js';
import { GeminiService, parseUploadedMultimodalFile } from '../src/gemini/geminiService.js';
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
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_LIVE_MODEL: 'gemini-3.8-live',
      ADMIN_API_TOKEN: 'test_admin_gemini_platform_32chars',
      AUTH_SECRET: 'test_auth_gemini_platform_32chars',
    });
    app = await createServerApp({ db, env, logger: false });
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
  });

  it('defaults to verified Gemini 3.5 Flash Lite & 3.8 Live models and supports env overrides without leaking secrets', () => {
    const defaultEnv = loadEnv({
      GEMINI_API_KEY: '',
      GEMINI_MODEL: undefined,
      GEMINI_LIVE_MODEL: undefined,
      ADMIN_API_TOKEN: 'test_admin_default_32chars_000000',
      AUTH_SECRET: 'test_auth_default_32chars_0000000',
    });
    expect(defaultEnv.GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
    expect(defaultEnv.GEMINI_LIVE_MODEL).toBe('gemini-3.8-live');

    const overriddenEnv = loadEnv({
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-3.5-flash',
      GEMINI_LIVE_MODEL: 'gemini-4-live',
      ADMIN_API_TOKEN: 'test_admin_override_32chars_00000',
      AUTH_SECRET: 'test_auth_override_32chars_000000',
    });
    expect(overriddenEnv.GEMINI_MODEL).toBe('gemini-3.5-flash');
    expect(overriddenEnv.GEMINI_LIVE_MODEL).toBe('gemini-4-live');

    const missingRes = validateGeminiEnv({
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_LIVE_MODEL: 'gemini-3.8-live',
      GEMINI_API_BASE_URL: '',
    });
    expect(missingRes.valid).toBe(false);
    expect(missingRes.configured).toBe(false);
    expect(missingRes.missing).toContain('GEMINI_API_KEY');
    expect(missingRes.errorMessage).toContain('GEMINI_ENV_VALIDATION_FAILED');

    const badBaseRes = validateGeminiEnv({
      GEMINI_API_KEY: 'dummy-test-key-value-not-real',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_LIVE_MODEL: '   ',
      GEMINI_API_BASE_URL: 'http://insecure.example.com',
    });
    expect(badBaseRes.valid).toBe(false);
    expect(badBaseRes.invalid.some((x) => x.includes('GEMINI_API_BASE_URL'))).toBe(true);
    expect(badBaseRes.invalid).toContain('GEMINI_LIVE_MODEL');
    expect(badBaseRes.errorMessage).not.toContain('dummy-test-key-value-not-real');

    const validRes = validateGeminiEnv({
      GEMINI_API_KEY: 'dummy-test-key-value-not-real',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_LIVE_MODEL: 'gemini-3.8-live',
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
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-3.8-live',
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
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-3.8-live',
      GEMINI_TIMEOUT_MS: 5000,
    });
    expect(configured.isConfigured()).toBe(true);
    expect(configured.getLiveSdkClient()).not.toBeNull();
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
    expect(liveRes.model).toBe('gemini-3.5-flash-lite');
    expect(liveRes.text).toContain('Verified NSP Post-Matric');
    expect(spy).toHaveBeenCalledTimes(1);

    const jsonSpy = vi.spyOn(sdk.models, 'generateContent').mockResolvedValueOnce({
      text: JSON.stringify({ eligibleCount: 3 }),
      usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 10 },
    } as never);
    const jsonRes = await configured.generateStructuredJson({
      traceId: 'tr_mocked_json',
      operation: 'unit_test_json',
      parts: [{ text: 'Count' }],
      systemInstruction: 'Return JSON',
      responseSchema: {} as never,
      parse: (raw) => raw as { eligibleCount: number },
    });
    expect(jsonRes.usedGemini).toBe(true);
    expect(jsonRes.data?.eligibleCount).toBe(3);
    jsonSpy.mockRestore();
    spy.mockRestore();
  });

  it('masks PII in GeminiChatService and preserves deterministic status in GeminiEligibilityAgent', async () => {
    const provider = new GeminiProvider(db, {
      GEMINI_API_KEY: 'unit-test-fake-key',
      GEMINI_MODEL: 'gemini-3.5-flash',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-3.8-live',
      GEMINI_TIMEOUT_MS: 5000,
    });
    const generateSpy = vi
      .spyOn(provider, 'generateText')
      .mockResolvedValue({
        usedGemini: true,
        text: 'Grounded reply from configurable Gemini model.',
        model: 'gemini-3.5-flash',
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
    expect(chatReply.geminiModel).toBe('gemini-3.5-flash');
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
    expect(explain?.geminiModel).toBe('gemini-3.5-flash');
    expect(['eligible', 'possibly_eligible', 'more_information_required', 'not_eligible']).toContain(
      explain?.status,
    );
    generateSpy.mockRestore();
  });

  it('enforces consent and parses deterministic certificate fields in GeminiDocumentAnalyzer', async () => {
    const provider = new GeminiProvider(db, {
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-3.8-live',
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

  it('runs deterministic research fallback cleanly and executes function calling when Gemini responds', async () => {
    const provider = new GeminiProvider(db, {
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-3.8-live',
      GEMINI_TIMEOUT_MS: 5000,
    });
    const geminiService = new GeminiService(db, {
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-3.8-live',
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

    const liveSvc = new GeminiService(db, {
      GEMINI_API_KEY: 'unit-test-fake-key',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-3.8-live',
      GEMINI_TIMEOUT_MS: 5000,
    });
    const fcSdk = liveSvc.getSdkClient()!;
    const fcSpy = vi
      .spyOn(fcSdk.models, 'generateContent')
      .mockResolvedValueOnce({
        functionCalls: [{ name: 'searchScholarships', args: { query: 'Pragati' } }],
        usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10 },
      } as never)
      .mockResolvedValueOnce({
        text: 'AICTE Pragati verified at https://scholarships.gov.in',
        usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 15 },
      } as never);
    const fcRes = await liveSvc.runFunctionCallingSynthesis({
      traceId: 'tr_fc_mock',
      prompt: 'Find Pragati',
      systemInstruction: 'Use tool outputs only',
      functionDeclarations: [],
      executeTool: async (name) => ({ tool: name, count: 1 }),
    });
    expect(fcRes.usedGemini).toBe(true);
    expect(fcRes.toolCallsExecuted).toEqual(['searchScholarships']);
    expect(fcRes.answer).toContain('https://scholarships.gov.in');
    fcSpy.mockRestore();
  });

  it('classifies all Gemini diagnostic failure & success categories and redacts leaked API keys', async () => {
    expect(sanitizeGeminiErrorMessage('wss://example.com/Bidi?key=AIzaSySecret1234567890')).not.toContain(
      'AIzaSySecret',
    );
    expect(classifyGeminiError(Object.assign(new Error('API key not valid'), { status: 400 })).status).toBe(
      'INVALID_API_KEY',
    );
    expect(classifyGeminiError(Object.assign(new Error('Model is not found'), { status: 404 })).status).toBe(
      'MODEL_NOT_FOUND',
    );
    expect(
      classifyGeminiError(new Error('Model does not support bidiGenerateContent')).status,
    ).toBe('MODEL_NOT_SUPPORTED');
    expect(classifyGeminiError(new Error('RESOURCE_EXHAUSTED: exceeded your current quota')).status).toBe(
      'QUOTA_EXCEEDED',
    );
    expect(classifyGeminiError(Object.assign(new Error('Too many requests'), { status: 429 })).status).toBe(
      'RATE_LIMITED',
    );
    expect(classifyGeminiError(new Error('fetch failed ENOTFOUND generativelanguage.googleapis.com')).status).toBe(
      'NETWORK_UNAVAILABLE',
    );
    expect(classifyGeminiError(new Error('GEMINI_TIMEOUT')).status).toBe('REQUEST_TIMEOUT');
    expect(classifyGeminiError(Object.assign(new Error('Service unavailable'), { status: 503 })).status).toBe(
      'SERVICE_UNAVAILABLE',
    );

    const svc = new GeminiService(db, {
      GEMINI_API_KEY: 'unit-test-fake-key',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-3.8-live',
      GEMINI_TIMEOUT_MS: 1200,
    });
    const sdk = svc.getSdkClient()!;
    const liveSdk = svc.getLiveSdkClient()!;

    // 1. Successful connected check + Live API v1beta bidiGenerateContent check
    const genOkSpy = vi.spyOn(sdk.models, 'generateContent').mockResolvedValueOnce({
      text: 'OK',
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 },
    } as never);
    const liveOkSpy = vi.spyOn(liveSdk.models, 'get').mockResolvedValueOnce({
      name: 'models/gemini-3.8-live',
      supportedActions: ['bidiGenerateContent'],
    } as never);
    const okReport = await svc.checkConnectivity({ forceRefresh: true, includeLiveCheck: true });
    expect(okReport.geminiConfigured).toBe(true);
    expect(okReport.connected).toBe(true);
    expect(okReport.status).toBe('CONNECTED');
    expect(okReport.liveSupported).toBe(true);
    expect(okReport.liveApiVersion).toBe('v1beta');
    expect(okReport.error).toBeNull();

    // Cached second probe returns cached: true without another SDK call
    const cachedReport = await svc.checkConnectivity();
    expect(cachedReport.cached).toBe(true);
    expect(genOkSpy).toHaveBeenCalledTimes(1);

    // 2. Model not found (404)
    vi.spyOn(sdk.models, 'generateContent').mockRejectedValueOnce(
      Object.assign(new Error('models/missing is not found'), { status: 404 }),
    );
    const notFoundReport = await svc.checkConnectivity({ forceRefresh: true });
    expect(notFoundReport.connected).toBe(false);
    expect(notFoundReport.status).toBe('MODEL_NOT_FOUND');

    // 3. Quota exceeded
    vi.spyOn(sdk.models, 'generateContent').mockRejectedValueOnce(
      new Error('RESOURCE_EXHAUSTED: Quota exceeded for requests'),
    );
    const quotaReport = await svc.checkConnectivity({ forceRefresh: true });
    expect(quotaReport.connected).toBe(false);
    expect(quotaReport.status).toBe('QUOTA_EXCEEDED');

    // 4. Timeout
    vi.spyOn(sdk.models, 'generateContent').mockRejectedValueOnce(new Error('GEMINI_TIMEOUT'));
    const timeoutReport = await svc.checkConnectivity({ forceRefresh: true });
    expect(timeoutReport.connected).toBe(false);
    expect(timeoutReport.status).toBe('REQUEST_TIMEOUT');

    // 5. Live model missing bidiGenerateContent support
    vi.spyOn(liveSdk.models, 'get').mockResolvedValueOnce({
      name: 'models/gemini-3.5-flash-lite',
      supportedActions: ['generateContent'],
    } as never);
    const badLive = await svc.verifyLiveModelSupport({ probeHandshake: false });
    expect(badLive.liveSupported).toBe(false);
    expect(badLive.status).toBe('MODEL_NOT_SUPPORTED');

    genOkSpy.mockRestore();
    liveOkSpy.mockRestore();
  });

  it('exposes /api/v1/gemini/status, /research, /eligibility-explain, /auth/google/status, and /assistant/chat telemetry', async () => {
    const statusRes = await app.inject({ method: 'GET', url: '/api/v1/gemini/status' });
    expect(statusRes.statusCode).toBe(200);
    const statusJson = statusRes.json();
    expect(statusJson.configured).toBe(false);
    expect(statusJson.geminiConfigured).toBe(false);
    expect(statusJson.connected).toBe(false);
    expect(statusJson.status).toBe('API_KEY_MISSING');
    expect(statusJson.model).toBe('gemini-3.5-flash-lite');
    expect(statusJson.liveModel).toBe('gemini-3.8-live');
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
    expect(researchRes.json().geminiModel).toBe('gemini-3.5-flash-lite');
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
    expect(validElig.json().geminiModel).toBe('gemini-3.5-flash-lite');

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
    expect(chatJson.geminiModel).toBe('gemini-3.5-flash-lite');
    expect(chatJson.fallbackUsed).toBe(true);
    expect(chatJson.fallbackReason).toContain('API_KEY_MISSING');
    expect(typeof chatJson.reply).toBe('string');
  });

  it('activates Gemini as aiProvider in auto/gemini mode, reports degraded fallback explicitly, and parses TXT/PDF/image payloads', async () => {
    const gemProvider = new GeminiProvider(db, {
      GEMINI_API_KEY: 'unit-test-fake-key',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_API_BASE_URL: '',
      GEMINI_LIVE_MODEL: 'gemini-3.8-live',
      GEMINI_TIMEOUT_MS: 5000,
    });

    const autoSelected = createAiProvider(
      {
        AI_PROVIDER_MODE: 'auto',
        AI_OPENAI_COMPAT_BASE_URL: '',
        AI_OPENAI_COMPAT_API_KEY: '',
        AI_OPENAI_COMPAT_MODEL: '',
      },
      gemProvider,
    );
    expect(autoSelected.providerId).toBe('google_genai:gemini-3.5-flash-lite');

    const detKilled = createAiProvider(
      {
        AI_PROVIDER_MODE: 'deterministic',
        AI_OPENAI_COMPAT_BASE_URL: '',
        AI_OPENAI_COMPAT_API_KEY: '',
        AI_OPENAI_COMPAT_MODEL: '',
      },
      gemProvider,
    );
    expect(detKilled.providerId).toBe('deterministic_only');

    // Mock Gemini failure on configured provider -> orchestrator reports explicit degraded_deterministic fallback (never silent)
    const sdk = gemProvider.getSdkClient()!;
    const failSpy = vi
      .spyOn(sdk.models, 'generateContent')
      .mockRejectedValue(Object.assign(new Error('Service temporarily unavailable'), { status: 503 }));
    const orchestrator = new AnantaCoreOrchestrator(db, autoSelected, {
      aiTimeoutMs: 2500,
      geminiProvider: gemProvider,
    });
    const degradedChat = await orchestrator.runAssistantChat({
      message: 'Find Tamil Nadu engineering scholarships',
      language: 'en',
      aiConsentGranted: true,
      persistHistory: false,
    });
    expect(degradedChat.geminiUsed).toBe(false);
    expect(degradedChat.fallbackUsed).toBe(true);
    expect(degradedChat.executionMode).toBe('degraded_deterministic');
    expect(degradedChat.providerId).toBe('deterministic_only');
    expect(degradedChat.fallbackReason).toContain('SERVICE_UNAVAILABLE');
    failSpy.mockRestore();

    // Parse TXT, PDF (inlineData), and PNG image (inlineData) cleanly without crashes
    const txtParsed = await parseUploadedMultimodalFile({
      name: 'note.txt',
      mimeType: 'text/plain',
      base64: Buffer.from('B.Tech student 88%', 'utf8').toString('base64'),
      byteSize: 18,
    });
    expect(txtParsed.extractedText).toContain('B.Tech student 88%');

    const pdfParsed = await parseUploadedMultimodalFile({
      name: 'cert.pdf',
      mimeType: 'application/pdf',
      base64: Buffer.from('%PDF-1.4\n%fake', 'utf8').toString('base64'),
      byteSize: 14,
    });
    expect(pdfParsed.inlinePart?.inlineData?.mimeType).toBe('application/pdf');

    const imgParsed = await parseUploadedMultimodalFile({
      name: 'marksheet.png',
      mimeType: 'image/png',
      base64: Buffer.from('89504e470d0a1a0a', 'hex').toString('base64'),
      byteSize: 8,
    });
    expect(imgParsed.inlinePart?.inlineData?.mimeType).toBe('image/png');
  });
});
