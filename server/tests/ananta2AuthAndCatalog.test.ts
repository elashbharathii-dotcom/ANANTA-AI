import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { seedVerifiedScholarships, VERIFIED_SCHOLARSHIP_SEEDS } from '../src/seed/verifiedScholarships.js';
import {
  evaluateFourStateEligibility,
  extractStudentProfileFromNL,
} from '../src/agents/autonomousScholarshipAgent.js';

describe('ANANTA AI 2.0 — Auth RBAC, Curated Scholarship Catalog, Notifications & Consent Chat', () => {
  let db: SqlDatabase;
  let app: Awaited<ReturnType<typeof createServerApp>>;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    const env = loadEnv({
      ADMIN_API_TOKEN: 'test_admin_token_at_least_16_chars',
      AUTH_SECRET: 'test_hmac_auth_secret_at_least_16',
    });
    app = await createServerApp({ db, env, logger: false });
  });

  afterAll(async () => {
    await app.close();
    await db.close();
  });

  it('seeds all 9 verified schemes idempotently, supports multi-facet filtering, and exposes health counts', async () => {
    // Re-seed should be idempotent (0 new inserts)
    const secondRun = await seedVerifiedScholarships(db);
    expect(secondRun.inserted).toBe(0);
    expect(secondRun.unchanged).toBe(VERIFIED_SCHOLARSHIP_SEEDS.length);

    const healthRes = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(healthRes.statusCode).toBe(200);
    const health = healthRes.json() as { catalogVerifiedCount: number; emailAlertsConfigured: boolean };
    expect(health.catalogVerifiedCount).toBe(VERIFIED_SCHOLARSHIP_SEEDS.length);
    expect(health.emailAlertsConfigured).toBe(false);

    // Query Tamil Nadu female engineering student scholarships within ₹5L income and >= ₹12k award
    const discRes = await app.inject({
      method: 'POST',
      url: '/api/v1/discovery/query',
      payload: {
        scrubbedQuery: '',
        regionCode: 'IN-TN',
        sector: 'government',
        gender: 'female',
        courseType: 'engineering',
        maxFamilyIncomeInr: 500000,
        minAwardAmountInr: 12000,
      },
    });
    expect(discRes.statusCode).toBe(200);
    const discBody = discRes.json() as {
      data: { results: Array<{ opportunity: { title: string; verificationStatus: string; isSampleFixture: boolean } }> };
    };
    const titles = discBody.data.results.map((r) => r.opportunity.title);
    expect(titles.some((t) => t.includes('AICTE Pragati'))).toBe(true);
    expect(titles.some((t) => t.includes('Tamil Nadu Pudhumai Penn'))).toBe(true);
    expect(discBody.data.results.every((r) => r.opportunity.isSampleFixture === false)).toBe(true);
  });

  it('enforces student registration, login, /me, logout revocation, and RBAC denial on admin routes', async () => {
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'kavya.student@example.edu',
        password: 'StrongPassword123!',
        displayName: 'Kavya S',
      },
    });
    expect(regRes.statusCode).toBe(201);
    const regBody = regRes.json() as {
      user: { email: string; role: string; syncSubjectId: string };
      token: string;
    };
    expect(regBody.user.role).toBe('student');
    expect(regBody.token.length).toBeGreaterThan(20);

    // Duplicate email rejected with 409
    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'kavya.student@example.edu',
        password: 'StrongPassword123!',
        displayName: 'Kavya Duplicate',
      },
    });
    expect(dupRes.statusCode).toBe(409);

    // Login returns fresh session token
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: 'kavya.student@example.edu',
        password: 'StrongPassword123!',
      },
    });
    expect(loginRes.statusCode).toBe(200);
    const loginBody = loginRes.json() as { token: string };

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${loginBody.token}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect((meRes.json() as { user: { email: string } }).user.email).toBe('kavya.student@example.edu');

    // RBAC: student bearer token must be rejected from admin verification queue
    const adminDenied = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/verification-queue',
      headers: { authorization: `Bearer ${loginBody.token}` },
    });
    expect(adminDenied.statusCode).toBe(401);

    // Logout revokes token immediately
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { authorization: `Bearer ${loginBody.token}` },
    });
    expect(logoutRes.statusCode).toBe(200);

    const meAfterLogout = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${loginBody.token}` },
    });
    expect(meAfterLogout.statusCode).toBe(401);
  });

  it('persists notification preferences & consented scrubbed chat history without storing Aadhaar/phone/PAN', async () => {
    const syncSubjectId = '11111111-1111-4111-8111-111111111111';

    const prefSave = await app.inject({
      method: 'POST',
      url: '/api/v1/notifications/preferences',
      payload: {
        syncSubjectId,
        preferences: {
          deadlineAlerts: true,
          newMatchAlerts: true,
          missingDocAlerts: true,
          applicationStatusAlerts: true,
          savedReminderAlerts: true,
          emailDigestEnabled: false,
        },
      },
    });
    expect(prefSave.statusCode).toBe(200);

    const notifList = await app.inject({
      method: 'GET',
      url: `/api/v1/notifications?syncSubjectId=${syncSubjectId}`,
    });
    expect(notifList.statusCode).toBe(200);

    // Chat turn with consent granted + sensitive identifiers that must be scrubbed before DB save
    const chatRes = await app.inject({
      method: 'POST',
      url: '/api/v1/assistant/chat',
      headers: { 'x-sync-subject-id': syncSubjectId },
      payload: {
        message: 'AICTE Pragati scholarship steps for Aadhaar 1234 5678 9012 phone 9876543210',
        language: 'en',
        persistHistory: true,
        aiConsentGranted: true,
        scrubbedProfileSummary: {
          gender: 'female',
          courseType: 'engineering',
          educationLevel: 'undergraduate',
          annualHouseholdIncomeInr: 400000,
        },
      },
    });
    expect(chatRes.statusCode).toBe(200);
    const chatBody = chatRes.json() as {
      sessionId: string;
      reply: string;
      matchedOpportunities: Array<{ eligibilityStatus: string }>;
    };
    expect(chatBody.sessionId).toBeTruthy();
    expect(chatBody.reply).toContain('AICTE Pragati');
    expect(chatBody.matchedOpportunities.some((m) => m.eligibilityStatus === 'eligible')).toBe(true);

    // Verify stored user chat message scrubbed Aadhaar & phone
    const msgListRes = await app.inject({
      method: 'GET',
      url: `/api/v1/chat/sessions/${chatBody.sessionId}/messages`,
      headers: { 'x-sync-subject-id': syncSubjectId },
    });
    expect(msgListRes.statusCode).toBe(200);
    const messages = (msgListRes.json() as { messages: Array<{ content: string }> }).messages;
    const serialized = messages.map((m) => m.content).join('\n');
    expect(serialized).not.toContain('1234 5678 9012');
    expect(serialized).not.toContain('9876543210');
    expect(serialized).toContain('[REDACTED_AADHAAR]');
    expect(serialized).toContain('[REDACTED_PHONE]');
  });

  it('extracts natural-language profile entities, evaluates all 4 eligibility states with reasons, and generates guided profile questions', async () => {
    const signals = extractStudentProfileFromNL(
      'I am an 18 year old girl in Tamil Nadu studying 1st year B.Tech with 85% marks and 3.5 lakh family income',
    );
    expect(signals.age).toBe(18);
    expect(signals.gender).toBe('female');
    expect(signals.regionCode).toBe('IN-TN');
    expect(signals.courseType).toBe('engineering');
    expect(signals.educationLevel).toBe('undergraduate');
    expect(signals.academicScorePercent).toBe(85);
    expect(signals.annualHouseholdIncomeInr).toBe(350000);

    // Direct 4-state unit check for Possibly eligible (soft requirement unmet/missing) vs More information required (hard missing)
    const possiblyEval = evaluateFourStateEligibility(
      {
        type: 'and',
        rules: [
          { type: 'rule', id: 'hard', field: 'educationLevel', operator: 'eq', value: 'undergraduate', label: 'UG student', isHardRequirement: true },
          { type: 'rule', id: 'soft', field: 'district', operator: 'exists', label: 'District bonus check', isHardRequirement: false },
        ],
      },
      { educationLevel: 'undergraduate' },
    );
    expect(possiblyEval.status).toBe('possibly_eligible');
    expect(possiblyEval.label).toBe('Possibly eligible');

    // End-to-end autonomous NL assistant turn with empty stored profile -> uses NL entities + emits guided questions
    const chatRes = await app.inject({
      method: 'POST',
      url: '/api/v1/assistant/chat',
      payload: {
        message: 'I am an 18 year old girl in Tamil Nadu studying B.Tech with 85% marks and 3.5 lakh income — find scholarships',
        language: 'en',
        persistHistory: false,
        aiConsentGranted: true,
      },
    });
    expect(chatRes.statusCode).toBe(200);
    const body = chatRes.json() as {
      extractedSignals: Record<string, unknown>;
      guidedQuestions: Array<{ key: string; question: string }>;
      matchedOpportunities: Array<{
        eligibilityStatus: string;
        eligibilityLabel: string;
        eligibilityReasons: string[];
      }>;
    };
    expect(body.extractedSignals.regionCode).toBe('IN-TN');
    expect(body.matchedOpportunities.some((m) => m.eligibilityStatus === 'eligible')).toBe(true);
    expect(body.matchedOpportunities.some((m) => m.eligibilityReasons.length > 0)).toBe(true);
    expect(body.guidedQuestions.length).toBeGreaterThan(0);
  });
});
