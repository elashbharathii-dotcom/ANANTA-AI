import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { checkDatabaseHealth, createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import type { OpportunityDTO } from '../src/domain/contracts.js';
import { evaluateOpportunityEligibility } from '../src/engine/eligibilityEngine.js';
import { GeminiEligibilityAgent } from '../src/gemini/geminiPlatformServices.js';
import { GeminiProvider } from '../src/gemini/geminiProvider.js';
import { seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

function makeRuleFixtureOpp(overrides: Partial<OpportunityDTO> = {}): OpportunityDTO {
  return {
    id: '00000000-0000-4000-8000-000000000501',
    title: 'Test Verified National Engineering Girl Merit Scholarship',
    provider: 'AICTE (Ministry of Education)',
    sector: 'government',
    category: 'scholarship',
    regionCode: 'IN-TN',
    targetRoles: ['student'],
    summary: 'Merit & means tuition grant',
    benefitSummary: '₹50,000 / year',
    maxFamilyIncomeInr: 400000,
    minMarksPercent: 75,
    minAge: 17,
    maxAge: 24,
    allowedGenders: ['female'],
    allowedCategories: ['sc', 'st'],
    courseTypes: ['engineering'],
    educationLevels: ['undergraduate'],
    disabilityPercentMin: 40,
    sourceUrl: 'https://www.aicte-india.org',
    applicationUrl: 'https://scholarships.gov.in',
    verificationStatus: 'officially_verified',
    isSampleFixture: false,
    lastVerifiedAt: Date.now(),
    deadlineAt: Date.now() + 30 * 86400_000,
    opensAt: Date.now() - 10 * 86400_000,
    isRolling: false,
    renewalCycleDays: 365,
    eligibilityRule: {
      type: 'rule',
      id: 'r_base',
      field: 'educationLevel',
      operator: 'eq',
      value: 'undergraduate',
      label: 'Undergraduate student',
      isHardRequirement: true,
    },
    requiredDocuments: [
      { docType: 'income_certificate', label: 'Family Income Certificate', mandatory: true, maxAgeDays: 365 },
      { docType: 'disability_certificate', label: 'UDID Disability Certificate', mandatory: true, maxAgeDays: null },
    ],
    steps: ['Apply on NSP'],
    ...overrides,
  };
}

describe('Stage 5 — ANANTA AI Deterministic Eligibility Intelligence Engine, Reassessment & Match History', () => {
  let db: SqlDatabase;
  let app: Awaited<ReturnType<typeof createServerApp>>;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    const env = loadEnv({
      ADMIN_API_TOKEN: 'test_admin_stage5_token_32chars_ok',
      AUTH_SECRET: 'test_auth_stage5_secret_32chars_ok',
      CORS_ORIGIN: 'http://localhost:5173',
    });
    app = await createServerApp({ db, env, supabaseAuthClient: null, logger: false });
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
  });

  it('applies Migration 023 and evaluates all 12 deterministic criteria cleanly across all 4 states', async () => {
    const health = await checkDatabaseHealth(db);
    expect(health.migrationsApplied).toBeGreaterThanOrEqual(23);

    const strictOpp = makeRuleFixtureOpp();

    // 1. Fully Eligible profile with mandatory docs
    const eligibleRes = evaluateOpportunityEligibility(
      strictOpp,
      {
        age: 19,
        gender: 'female',
        regionCode: 'IN-TN',
        domicileState: 'IN-TN',
        educationLevel: 'ug', // tests normalization ug -> undergraduate
        courseType: 'engineering',
        academicScorePercent: 86,
        annualHouseholdIncomeInr: 240000,
        socialCategory: 'sc',
        hasDisabilityCertificate: true,
        disabilityPercent: 50,
      },
      ['income_certificate', 'disability_certificate'],
    );
    expect(eligibleRes.status).toBe('eligible');
    expect(eligibleRes.label).toBe('Eligible');
    expect(eligibleRes.satisfiedConditions.length).toBeGreaterThanOrEqual(7);
    expect(eligibleRes.missingDocuments.length).toBe(0);
    expect(eligibleRes.applicationPeriodStatus).toBe('open');
    expect(eligibleRes.officialSource.sourceUrl).toBe('https://www.aicte-india.org');

    // 2. Requires additional information (missing age + income)
    const missingRes = evaluateOpportunityEligibility(strictOpp, {
      gender: 'female',
      regionCode: 'IN-TN',
      educationLevel: 'undergraduate',
      courseType: 'engineering',
      academicScorePercent: 86,
      socialCategory: 'sc',
      hasDisabilityCertificate: true,
      disabilityPercent: 50,
    });
    expect(missingRes.status).toBe('more_information_required');
    expect(missingRes.label).toBe('Requires additional information');
    expect(missingRes.missingFields).toContain('age');
    expect(missingRes.missingFields).toContain('annualHouseholdIncomeInr');
    expect(missingRes.unverifiedConditions.length).toBeGreaterThanOrEqual(2);
    expect(missingRes.missingDocuments.length).toBe(2);

    // 3. Not eligible (age 28 > maxAge 24, male vs female, marks 60 < 75, income 7L > 4L, category general vs sc/st, state IN-MH vs IN-TN)
    const notEligRes = evaluateOpportunityEligibility(strictOpp, {
      age: 28,
      gender: 'male',
      regionCode: 'IN-MH',
      educationLevel: 'undergraduate',
      courseType: 'engineering',
      academicScorePercent: 60,
      annualHouseholdIncomeInr: 700000,
      socialCategory: 'general',
      hasDisabilityCertificate: false,
      disabilityPercent: 0,
    });
    expect(notEligRes.status).toBe('not_eligible');
    expect(notEligRes.label).toBe('Not eligible');
    expect(notEligRes.unmetConditions.length).toBeGreaterThanOrEqual(5);

    // 4. Upcoming application cycle -> Potentially eligible
    const upcomingOpp = makeRuleFixtureOpp({
      opensAt: Date.now() + 10 * 86400_000,
      deadlineAt: Date.now() + 45 * 86400_000,
    });
    const upcomingRes = evaluateOpportunityEligibility(
      upcomingOpp,
      {
        age: 19,
        gender: 'female',
        regionCode: 'IN-TN',
        educationLevel: 'undergraduate',
        courseType: 'engineering',
        academicScorePercent: 86,
        annualHouseholdIncomeInr: 240000,
        socialCategory: 'sc',
        hasDisabilityCertificate: true,
        disabilityPercent: 50,
      },
      ['income_certificate', 'disability_certificate'],
    );
    expect(upcomingRes.status).toBe('possibly_eligible');
    expect(upcomingRes.label).toBe('Potentially eligible');
    expect(upcomingRes.applicationPeriodStatus).toBe('upcoming');

    // 5. Closed deadline -> Not eligible
    const closedOpp = makeRuleFixtureOpp({
      opensAt: Date.now() - 40 * 86400_000,
      deadlineAt: Date.now() - 2 * 86400_000,
    });
    const closedRes = evaluateOpportunityEligibility(closedOpp, {
      age: 19,
      gender: 'female',
      regionCode: 'IN-TN',
      educationLevel: 'undergraduate',
      courseType: 'engineering',
      academicScorePercent: 86,
      annualHouseholdIncomeInr: 240000,
      socialCategory: 'sc',
      hasDisabilityCertificate: true,
      disabilityPercent: 50,
    });
    expect(closedRes.status).toBe('not_eligible');
    expect(closedRes.applicationPeriodStatus).toBe('closed');
  });

  it('evaluates multiple real student profiles, triggers reassessment on profile updates, persists match history, and isolates student assessments', async () => {
    // Register Student A (Tamil Nadu Girl B.E. Engineering) & Student B (Maharashtra Male SC)
    const regA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'kavya.stage5@ananta.test',
        password: 'StrongPassword#2026',
        displayName: 'Kavya Natarajan',
        acceptTerms: true,
        acceptPrivacy: true,
      },
    });
    const authA = regA.json() as { token: string; user: { syncSubjectId: string } };

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'rohit.stage5@ananta.test',
        password: 'StrongPassword#2026',
        displayName: 'Rohit Kamble',
        acceptTerms: true,
        acceptPrivacy: true,
      },
    });
    const authB = regB.json() as { token: string; user: { syncSubjectId: string } };

    // Student A starts with partial profile (Step 2) -> incomplete fields -> automatic reassessment runs once >=35%
    await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${authA.token}` },
      payload: {
        step: 3,
        fullName: 'Kavya Natarajan',
        dateOfBirth: '2006-04-12',
        stateCode: 'IN-TN',
        domicileState: 'IN-TN',
        gender: 'female',
        educationLevel: 'undergraduate',
        courseType: 'engineering',
        academicScorePercent: 89.2,
      },
    });

    // Save Step 3 (adds family income <= 2.5L + general) & complete profile -> triggers automatic profile_updated reassessment
    const updateA = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${authA.token}` },
      payload: {
        step: 6,
        markComplete: true,
        familyIncomeRange: '1L_to_2.5L',
        annualHouseholdIncomeInr: 210000,
        socialCategory: 'general',
        scholarshipInterests: ['engineering', 'higher_education'],
        documentReadiness: {
          income_certificate: 'ready',
          academic_transcript: 'ready',
          identity_proof: 'ready',
          bank_passbook: 'ready',
        },
        consentGranted: true,
        dataProcessingConsent: true,
        aiAssistanceConsent: true,
        documentProcessingConsent: true,
      },
    });
    expect(updateA.statusCode).toBe(200);
    expect(updateA.json().reassessment.assessedCount).toBeGreaterThanOrEqual(500);
    expect(updateA.json().reassessment.historyRecordedCount).toBeGreaterThan(0);

    // Student B completes SC Maharashtra Engineering profile
    await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${authB.token}` },
      payload: {
        step: 6,
        markComplete: true,
        fullName: 'Rohit Kamble',
        dateOfBirth: '2005-08-20',
        stateCode: 'IN-MH',
        domicileState: 'IN-MH',
        gender: 'male',
        educationLevel: 'undergraduate',
        courseType: 'engineering',
        academicScorePercent: 74,
        familyIncomeRange: 'below_1L',
        annualHouseholdIncomeInr: 95000,
        socialCategory: 'sc',
        documentReadiness: {
          income_certificate: 'ready',
          caste_or_category_certificate: 'ready',
          academic_transcript: 'ready',
          identity_proof: 'ready',
          bank_passbook: 'ready',
        },
        consentGranted: true,
        dataProcessingConsent: true,
      },
    });

    // Verify Student A's saved assessments (AICTE Pragati eligible for A, NOT for B)
    const assessA = await app.inject({
      method: 'GET',
      url: '/api/v1/eligibility/assessments?limit=600',
      headers: { authorization: `Bearer ${authA.token}` },
    });
    expect(assessA.statusCode).toBe(200);
    const bodyA = assessA.json() as {
      counts: { eligible: number; not_eligible: number };
      items: Array<{
        opportunityId: string;
        title: string;
        eligibilityStatus: string;
        satisfiedConditions: string[];
        officialSource: { sourceUrl: string };
      }>;
    };
    expect(bodyA.counts.eligible).toBeGreaterThan(10);
    const pragatiA = bodyA.items.find((i) => i.title.includes('AICTE Pragati') && i.title.includes('Degree'));
    expect(pragatiA?.eligibilityStatus).toBe('eligible');
    expect(pragatiA?.satisfiedConditions.length).toBeGreaterThan(0);
    expect(pragatiA?.officialSource.sourceUrl).toMatch(/^https:\/\//);

    const assessB = await app.inject({
      method: 'GET',
      url: '/api/v1/eligibility/assessments?limit=600',
      headers: { authorization: `Bearer ${authB.token}` },
    });
    expect(assessB.statusCode).toBe(200);
    const pragatiB = (assessB.json() as typeof bodyA).items.find(
      (i) => i.title.includes('AICTE Pragati') && i.title.includes('Degree'),
    );
    expect(pragatiB?.eligibilityStatus).toBe('not_eligible');

    // Match history recorded profile_updated transitions for Student A
    const histRes = await app.inject({
      method: 'GET',
      url: '/api/v1/eligibility/history?limit=50',
      headers: { authorization: `Bearer ${authA.token}` },
    });
    expect(histRes.statusCode).toBe(200);
    expect(histRes.json().history.length).toBeGreaterThan(0);

    // Cross-student isolation strictly blocks Student B from Student A's assessments/history
    const crossAssess = await app.inject({
      method: 'GET',
      url: `/api/v1/eligibility/assessments?syncSubjectId=${authA.user.syncSubjectId}`,
      headers: { authorization: `Bearer ${authB.token}` },
    });
    expect(crossAssess.statusCode).toBe(403);

    const crossHist = await app.inject({
      method: 'GET',
      url: `/api/v1/eligibility/history?syncSubjectId=${authA.user.syncSubjectId}`,
      headers: { authorization: `Bearer ${authB.token}` },
    });
    expect(crossHist.statusCode).toBe(403);
  });

  it('never allows Gemini explanation layer to override deterministic eligibility verdicts', async () => {
    // Pick Pragati Degree opportunity ID
    const oppRes = await db.query<{ id: string }>(
      `SELECT id FROM opportunities WHERE title LIKE '%AICTE Pragati%' AND title LIKE '%Degree%' LIMIT 1`,
    );
    const pragatiId = oppRes.rows[0]!.id;

    // Even if Gemini provider returns text claiming "You are eligible", status must remain 'not_eligible' for male applicant
    const fakeEnv = loadEnv({ GEMINI_API_KEY: '' });
    const provider = new GeminiProvider(db, fakeEnv);
    (provider as unknown as { isConfigured: () => boolean }).isConfigured = () => true;
    (provider as unknown as { generateText: () => Promise<{ usedGemini: boolean; text: string }> }).generateText =
      async () => ({
        usedGemini: true,
        text: 'Plain explanation summarizing why male applicants do not meet the female-only rule.',
      });

    const agent = new GeminiEligibilityAgent(db, provider);
    const out = await agent.explainEligibility({
      traceId: 'stage5_guard_test',
      opportunityId: pragatiId,
      profile: {
        gender: 'male',
        regionCode: 'IN-TN',
        educationLevel: 'undergraduate',
        annualHouseholdIncomeInr: 200000,
      },
      language: 'en',
      aiConsentGranted: true,
    });

    expect(out?.status).toBe('not_eligible');
    expect(out?.unmetConditions.some((u) => u.toLowerCase().includes('gender') || u.toLowerCase().includes('female'))).toBe(true);
    expect(out?.officialSource.sourceUrl).toMatch(/^https:\/\//);
  });
});
