import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

describe('Stage 3 — Complete 6-Step Student Onboarding, Completion %, Resume & Recommendations', () => {
  let db!: SqlDatabase;
  let app!: Awaited<ReturnType<typeof createServerApp>>;

  beforeAll(async () => {
    const env = loadEnv();
    db = await createDatabase({ pgliteDataDir: 'memory://' });
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    app = await createServerApp({
      db,
      env: { ...env, NODE_ENV: 'test' },
      supabaseAuthClient: null,
      logger: false,
    });
  });

  afterAll(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  it('persists Steps 1–6 progressively, resumes incomplete onboarding, isolates students, and unlocks personalized recommendations', async () => {
    const reg1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'priya.stage3@ananta-test.in',
        password: 'StrongPassword#2026',
        displayName: 'Priya Sharma',
        acceptedTermsAndPrivacy: true,
      },
    });
    expect(reg1.statusCode).toBe(201);
    const s1 = reg1.json() as { token: string; user: { syncSubjectId: string; userId: string } };

    const reg2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'fresh.student2@ananta-test.in',
        password: 'StrongPassword#2026',
        displayName: 'Fresh Student Two',
        acceptedTermsAndPrivacy: true,
      },
    });
    expect(reg2.statusCode).toBe(201);
    const s2 = reg2.json() as { token: string; user: { syncSubjectId: string; userId: string } };

    // Fresh student without completed onboarding must receive onboardingRequired: true
    const preRecs = await app.inject({
      method: 'GET',
      url: '/api/v1/student/recommendations',
      headers: { authorization: `Bearer ${s2.token}` },
    });
    expect(preRecs.statusCode).toBe(200);
    expect(preRecs.json().onboardingRequired).toBe(true);
    expect(preRecs.json().recommendations).toEqual([]);

    // Step 1 — Basic Details (invalid phone rejected cleanly)
    const badPhone = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${s1.token}` },
      payload: {
        step: 2,
        fullName: 'Priya Sharma',
        contactPhone: 'not-a-phone!',
      },
    });
    expect(badPhone.statusCode).toBe(400);

    const step1 = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${s1.token}` },
      payload: {
        step: 2,
        fullName: 'Priya Sharma',
        dateOfBirth: '2006-05-14',
        stateCode: 'IN-TN',
        domicileState: 'IN-TN',
        district: 'Chennai',
        preferredLanguage: 'ta',
        contactPhone: '+91 9840012345',
        gender: 'female',
      },
    });
    expect(step1.statusCode).toBe(200);
    expect(step1.json().profileCompletionPercent).toBe(20);
    expect(step1.json().onboardingCompleted).toBe(false);

    // Step 2 — Education
    const step2 = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${s1.token}` },
      payload: {
        step: 3,
        educationLevel: 'undergraduate',
        institutionName: 'College of Engineering Guindy',
        courseType: 'engineering',
        courseName: 'B.E. Computer Science',
        academicYear: '2nd Year',
        boardOrUniversity: 'Anna University',
        academicScorePercent: 88.5,
      },
    });
    expect(step2.statusCode).toBe(200);
    expect(step2.json().profileCompletionPercent).toBe(45);

    // Simulate reload / resume before Step 3
    const resumeProf = await app.inject({
      method: 'GET',
      url: '/api/v1/student/profile',
      headers: { authorization: `Bearer ${s1.token}` },
    });
    expect(resumeProf.statusCode).toBe(200);
    expect(resumeProf.json().profile.onboardingStep).toBe(3);
    expect(resumeProf.json().profile.onboardingCompleted).toBe(false);
    expect(resumeProf.json().profile.preferredLanguage).toBe('ta');
    expect(resumeProf.json().profile.boardOrUniversity).toBe('Anna University');

    // Step 3 — Sensitive Family Income blocked if dataProcessingConsent is false
    const blockedStep3 = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${s1.token}` },
      payload: {
        step: 4,
        consentGranted: true,
        dataProcessingConsent: false,
        familyIncomeRange: '1_to_2_5_lakh',
        annualHouseholdIncomeInr: 200000,
      },
    });
    expect(blockedStep3.statusCode).toBe(403);
    expect(blockedStep3.json().error).toBe('CONSENT_REQUIRED');

    const step3 = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${s1.token}` },
      payload: {
        step: 4,
        consentGranted: true,
        dataProcessingConsent: true,
        familyIncomeRange: '1_to_2_5_lakh',
        annualHouseholdIncomeInr: 200000,
        familyCircumstances: ['first_graduate', 'govt_school_alumni', 'girl_child'],
        socialCategory: 'OBC',
        disabilityStatus: false,
      },
    });
    expect(step3.statusCode).toBe(200);
    expect(step3.json().profileCompletionPercent).toBe(75); // 45 + 20 (family) + 10 (consent already true)

    // Step 4 — Goals
    const step4 = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${s1.token}` },
      payload: {
        step: 5,
        scholarshipInterests: ['higher_education', 'engineering'],
      },
    });
    expect(step4.statusCode).toBe(200);
    expect(step4.json().profileCompletionPercent).toBe(90);

    // Step 5 — Document Readiness
    const step5 = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${s1.token}` },
      payload: {
        step: 6,
        documentReadiness: {
          income_certificate: 'ready',
          caste_or_category_certificate: 'ready',
          academic_transcript: 'ready',
          identity_proof: 'ready',
          bank_passbook: 'ready',
        },
      },
    });
    expect(step5.statusCode).toBe(200);
    expect(step5.json().profileCompletionPercent).toBe(100);

    // Step 6 — Granular Consent & Mark Complete
    const step6 = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${s1.token}` },
      payload: {
        step: 6,
        markComplete: true,
        consentGranted: true,
        dataProcessingConsent: true,
        aiAssistanceConsent: true,
        documentProcessingConsent: true,
      },
    });
    expect(step6.statusCode).toBe(200);
    expect(step6.json().onboardingCompleted).toBe(true);
    expect(step6.json().profileCompletionPercent).toBe(100);

    // Personalized recommendations unlocked for Student 1
    const recs = await app.inject({
      method: 'GET',
      url: '/api/v1/student/recommendations',
      headers: { authorization: `Bearer ${s1.token}` },
    });
    expect(recs.statusCode).toBe(200);
    const recsBody = recs.json() as {
      onboardingRequired: boolean;
      onboardingCompleted: boolean;
      profileCompletionPercent: number;
      eligibleCount: number;
      recommendations: Array<{ title: string; eligibilityStatus: string }>;
    };
    expect(recsBody.onboardingRequired).toBe(false);
    expect(recsBody.onboardingCompleted).toBe(true);
    expect(recsBody.profileCompletionPercent).toBe(100);
    expect(recsBody.recommendations.length).toBeGreaterThan(0);

    // Cross-student access blocked strictly
    const forbiddenRead = await app.inject({
      method: 'GET',
      url: `/api/v1/student/profile?syncSubjectId=${s1.user.syncSubjectId}`,
      headers: { authorization: `Bearer ${s2.token}` },
    });
    expect(forbiddenRead.statusCode).toBe(403);

    const forbiddenRecs = await app.inject({
      method: 'GET',
      url: `/api/v1/student/recommendations?syncSubjectId=${s1.user.syncSubjectId}`,
      headers: { authorization: `Bearer ${s2.token}` },
    });
    expect(forbiddenRecs.statusCode).toBe(403);
  });
});
