import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { AuthService } from '../src/auth/authService.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

const ADMIN_TOKEN = 'test_admin_stages4to10_token_32chars';

describe('Stages 4–10 Production Integration: Connectors, Auth Lifecycle, Onboarding, 12 Agents & Doc Intelligence', () => {
  let db: SqlDatabase;
  let app: Awaited<ReturnType<typeof createServerApp>>;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    const env = loadEnv({
      ADMIN_API_TOKEN: ADMIN_TOKEN,
      AUTH_SECRET: 'test_auth_secret_stages4to10_32chars',
    });
    app = await createServerApp({ db, env, logger: false });
  });

  afterAll(async () => {
    await app.close();
    await db.close();
  });

  it('Stage 4: runs RBAC-protected batch official connector sync with honest myScheme API key check', async () => {
    const unauth = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/sources/sync-all',
      payload: { performNetworkCheck: false },
    });
    expect(unauth.statusCode).toBe(401);

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/sources/sync-all',
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
      payload: { performNetworkCheck: false, respectBackoff: true },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.totalSources).toBeGreaterThanOrEqual(25);
    expect(body.executedCount).toBe(body.totalSources);
    expect(body.mySchemeApi.configured).toBe(false);
    expect(body.mySchemeApi.reason).toContain('not configured');
  });

  it('Stage 5: supports email verification, password reset, Supabase JWT bridge & consent-gated progressive onboarding', async () => {
    const email = `student.stage5.${Date.now()}@example.edu`;
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'InitialPass@123', displayName: 'Meera Student' },
    });
    expect(regRes.statusCode).toBe(201);
    const reg = regRes.json();

    // Email verification flow
    const reqVer = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/request-verification',
      headers: { authorization: `Bearer ${reg.token}` },
    });
    expect(reqVer.statusCode).toBe(200);
    const verTok = reqVer.json().verificationTokenPreview;
    expect(verTok).toBeTruthy();

    const verDone = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/verify-email',
      payload: { verificationToken: verTok },
    });
    expect(verDone.statusCode).toBe(200);
    expect(verDone.json().verified).toBe(true);

    // Password reset flow
    const reqReset = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/request-reset',
      payload: { email },
    });
    expect(reqReset.statusCode).toBe(200);
    const resetTok = reqReset.json().resetTokenPreview;
    expect(resetTok).toBeTruthy();

    const resetDone = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/reset-password',
      payload: { email, resetToken: resetTok, newPassword: 'UpdatedPass@456' },
    });
    expect(resetDone.statusCode).toBe(200);
    expect(resetDone.json().reset).toBe(true);

    const loginNew = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: 'UpdatedPass@456' },
    });
    expect(loginNew.statusCode).toBe(200);
    const authUserToken = loginNew.json().token;

    // Progressive onboarding blocks sensitive fields without consent
    const noConsent = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${authUserToken}` },
      payload: {
        step: 4,
        consentGranted: false,
        annualHouseholdIncomeInr: 180000,
        socialCategory: 'obc',
      },
    });
    expect(noConsent.statusCode).toBe(403);
    expect(noConsent.json().error).toBe('CONSENT_REQUIRED');

    // Progressive onboarding persists when consent granted
    const okOnboard = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${authUserToken}` },
      payload: {
        step: 5,
        markComplete: true,
        consentGranted: true,
        educationLevel: 'undergraduate',
        courseType: 'engineering',
        stateCode: 'IN-TN',
        domicileState: 'IN-TN',
        academicScorePercent: 86.5,
        annualHouseholdIncomeInr: 180000,
        socialCategory: 'obc',
        gender: 'female',
      },
    });
    expect(okOnboard.statusCode).toBe(200);
    expect(okOnboard.json().onboardingCompleted).toBe(true);

    const fetched = await app.inject({
      method: 'GET',
      url: '/api/v1/student/profile',
      headers: { authorization: `Bearer ${authUserToken}` },
    });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json().profile.onboardingCompleted).toBe(true);
    expect(fetched.json().profile.stateCode).toBe('IN-TN');

    // Supabase JWT verification bridge unit test
    const authSvc = new AuthService(db, 'test_secret_for_supa_bridge_32c');
    const bridged = await authSvc.verifySupabaseBearer('supa_jwt_token', {
      auth: {
        getUser: async () => ({
          data: {
            user: {
              id: '55555555-5555-4555-8555-555555555555',
              email: 'supa.student@example.edu',
              user_metadata: { display_name: 'Supa Scholar' },
            },
          },
          error: null,
        }),
      },
    });
    expect(bridged?.email).toBe('supa.student@example.edu');
    expect(bridged?.displayName).toBe('Supa Scholar');
  });

  it('Stages 6 & 7: exposes 12-agent roster and runs complete 12-agent pipeline with ranked eligible recommendations', async () => {
    const rosterRes = await app.inject({ method: 'GET', url: '/api/v1/agents/roster-12' });
    expect(rosterRes.statusCode).toBe(200);
    expect(rosterRes.json().totalAgents).toBe(12);
    expect(rosterRes.json().agents).toHaveLength(12);

    const subjectId = '66666666-6666-4666-8666-666666666666';
    const pipeRes = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/pipeline-12',
      payload: {
        query: 'I am a Tamil Nadu girl B.Tech engineering student with Rs 1,80,000 family income and 88% marks',
        availableDocTypes: ['income_certificate', 'academic_transcript'],
        syncSubjectId: subjectId,
        userAuthorized: true,
      },
    });
    expect(pipeRes.statusCode).toBe(200);
    const pipe = pipeRes.json();
    expect(pipe.agentsExecuted).toHaveLength(12);
    expect(pipe.eligibleCount).toBeGreaterThan(0);
    expect(pipe.rankedRecommendations.length).toBeGreaterThan(0);
    expect(pipe.rankedRecommendations[0].rank).toBe(1);
    expect(pipe.qualityAuditSummary.totalChecked).toBeGreaterThanOrEqual(300);
  });

  it('Stage 8 & 10: extracts consented document metadata cleanly, enforces confirmation, and drives Admin verification queue', async () => {
    const sampleCertText = 'Government Revenue Office Income Certificate\nAnnual Family Income: Rs. 1,75,000\nIssued Year: 2025\nAcademic Score: 87.5%';
    const b64 = Buffer.from(sampleCertText, 'utf8').toString('base64');

    const blockedExtract = await app.inject({
      method: 'POST',
      url: '/api/v1/documents/extract-metadata',
      payload: {
        fileName: 'income_cert_2025.txt',
        mimeType: 'text/plain',
        base64Content: b64,
        consentGranted: false,
      },
    });
    expect(blockedExtract.statusCode).toBe(403);

    const okExtract = await app.inject({
      method: 'POST',
      url: '/api/v1/documents/extract-metadata',
      payload: {
        fileName: 'income_cert_2025.txt',
        mimeType: 'text/plain',
        base64Content: b64,
        consentGranted: true,
      },
    });
    expect(okExtract.statusCode).toBe(200);
    const ext = okExtract.json();
    expect(ext.docType).toBe('income_certificate');
    expect(ext.extractedFields.annualIncomeInr).toBe(175000);
    expect(ext.extractedFields.certificateYear).toBe(2025);

    const blockedConfirm = await app.inject({
      method: 'POST',
      url: '/api/v1/documents/confirm-metadata',
      payload: {
        syncSubjectId: '77777777-7777-4777-8777-777777777777',
        docType: 'income_certificate',
        mimeType: 'text/plain',
        byteSize: sampleCertText.length,
        extractedFields: ext.extractedFields,
        extractionSource: ext.extractionSource,
        ocrConfidence: ext.ocrConfidence,
        userConfirmed: false,
      },
    });
    expect(blockedConfirm.statusCode).toBe(403);

    const okConfirm = await app.inject({
      method: 'POST',
      url: '/api/v1/documents/confirm-metadata',
      payload: {
        syncSubjectId: '77777777-7777-4777-8777-777777777777',
        docType: 'income_certificate',
        mimeType: 'text/plain',
        byteSize: sampleCertText.length,
        extractedFields: ext.extractedFields,
        extractionSource: ext.extractionSource,
        ocrConfidence: ext.ocrConfidence,
        userConfirmed: true,
      },
    });
    expect(okConfirm.statusCode).toBe(201);
    expect(okConfirm.json().saved).toBe(true);

    // Stage 10 Verification Queue end-to-end check
    const queueRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/verification-queue',
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
    });
    expect(queueRes.statusCode).toBe(200);
    expect(Array.isArray(queueRes.json().items)).toBe(true);
  });
});
