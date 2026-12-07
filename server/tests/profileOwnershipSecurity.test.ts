import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

function signLocalJwt(
  payload: Record<string, unknown>,
  secret: string,
): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'ANANTA' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

describe('ANANTA AI — Complete Profile Ownership, Auth, Privilege Escalation, RLS & Onboarding Audit', () => {
  const TEST_AUTH_SECRET = 'profile_ownership_test_auth_secret_2026';
  const TEST_ADMIN_TOKEN = 'profile_ownership_test_admin_secret_2026';

  let db!: SqlDatabase;
  let app!: Awaited<ReturnType<typeof createServerApp>>;

  let studentA!: {
    token: string;
    user: { userId: string; syncSubjectId: string; email: string; role: string };
  };
  let studentB!: {
    token: string;
    user: { userId: string; syncSubjectId: string; email: string; role: string };
  };

  beforeAll(async () => {
    const env = loadEnv();
    db = await createDatabase({ pgliteDataDir: 'memory://' });
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    app = await createServerApp({
      db,
      env: {
        ...env,
        NODE_ENV: 'test',
        AUTH_SECRET: TEST_AUTH_SECRET,
        ADMIN_API_TOKEN: TEST_ADMIN_TOKEN,
        REQUIRE_SESSION_AUTH: 'auto',
      },
      supabaseAuthClient: null,
      logger: false,
    });

    const regA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'ownership.student.a@ananta-test.in',
        password: 'StrongPassword#2026A',
        displayName: 'Student Alpha',
        acceptedTermsAndPrivacy: true,
      },
    });
    expect(regA.statusCode).toBe(201);
    studentA = regA.json();

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'ownership.student.b@ananta-test.in',
        password: 'StrongPassword#2026B',
        displayName: 'Student Beta',
        acceptedTermsAndPrivacy: true,
      },
    });
    expect(regB.statusCode).toBe(201);
    studentB = regB.json();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  it('Authentication: rejects missing, forged, and expired local tokens (HTTP 401) and authenticates valid local & Supabase JWTs', async () => {
    const victimId = studentA.user.syncSubjectId;

    // Missing token -> 401
    const unauthResponses = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/auth/me' }),
      app.inject({ method: 'GET', url: '/api/v1/student/profile' }),
      app.inject({ method: 'GET', url: `/api/v1/student/profile?syncSubjectId=${victimId}` }),
      app.inject({ method: 'GET', url: `/api/v1/student/profile/${victimId}` }),
      app.inject({
        method: 'POST',
        url: '/api/v1/student/onboarding',
        payload: { syncSubjectId: victimId, step: 1, fullName: 'Unauth Attack' },
      }),
      app.inject({
        method: 'PATCH',
        url: '/api/v1/student/profile',
        payload: { syncSubjectId: victimId, fullName: 'Unauth Patch' },
      }),
      app.inject({
        method: 'PUT',
        url: '/api/v1/student/profile',
        payload: { userId: studentA.user.userId, fullName: 'Unauth Put' },
      }),
    ]);
    for (const res of unauthResponses) {
      expect(res.statusCode).toBe(401);
    }

    // Invalid token -> 401
    const forgedTokenRes = await app.inject({
      method: 'GET',
      url: '/api/v1/student/profile',
      headers: { authorization: 'Bearer forged.invalid.jwt' },
    });
    expect(forgedTokenRes.statusCode).toBe(401);

    // Expired local JWT (even validly signed with server secret) -> 401
    const expiredLocalToken = signLocalJwt(
      {
        sub: studentA.user.userId,
        email: studentA.user.email,
        role: 'student',
        syncSubjectId: studentA.user.syncSubjectId,
        jti: crypto.randomUUID(),
        iss: 'ananta-ai',
        aud: 'ananta-session',
        iat: Math.floor(Date.now() / 1000) - 7200,
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      TEST_AUTH_SECRET,
    );
    const expiredRes = await app.inject({
      method: 'GET',
      url: '/api/v1/student/profile',
      headers: { authorization: `Bearer ${expiredLocalToken}` },
    });
    expect(expiredRes.statusCode).toBe(401);

    // Valid Supabase JWT verification + cross-student rejection via server-side supabaseClient.auth.getUser
    const supaUid = 'dddddddd-4444-4444-8444-444444444444';
    const validSupaJwt = signLocalJwt(
      {
        sub: supaUid,
        aud: 'authenticated',
        role: 'authenticated',
        iss: 'https://mockproj.supabase.co/auth/v1',
        iat: Math.floor(Date.now() / 1000) - 10,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      'mock-supa-secret',
    );
    const expiredSupaJwt = signLocalJwt(
      {
        sub: supaUid,
        aud: 'authenticated',
        role: 'authenticated',
        iss: 'https://mockproj.supabase.co/auth/v1',
        iat: Math.floor(Date.now() / 1000) - 3600,
        exp: Math.floor(Date.now() / 1000) - 30,
      },
      'mock-supa-secret',
    );

    const mockSupaClient = {
      auth: {
        getUser: async (jwt: string) => {
          if (jwt !== validSupaJwt) {
            return { data: { user: null }, error: { message: 'Invalid JWT' } };
          }
          return {
            data: {
              user: {
                id: supaUid,
                email: 'supa.student@ananta-test.in',
                email_confirmed_at: '2026-12-06T00:00:00.000Z',
                app_metadata: { provider: 'google', role: 'student' },
                user_metadata: { full_name: 'Supabase Student' },
              },
            },
            error: null,
          };
        },
      },
    } as unknown as SupabaseClient;

    const supaApp = await createServerApp({
      db,
      env: {
        ...loadEnv(),
        NODE_ENV: 'test',
        SUPABASE_URL: 'https://mockproj.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role',
        AUTH_SECRET: TEST_AUTH_SECRET,
      },
      supabaseClient: mockSupaClient,
      supabaseAuthClient: null,
      logger: false,
    });
    try {
      const supaExpiredRes = await supaApp.inject({
        method: 'GET',
        url: '/api/v1/student/profile',
        headers: { authorization: `Bearer ${expiredSupaJwt}` },
      });
      expect(supaExpiredRes.statusCode).toBe(401);

      const supaMeRes = await supaApp.inject({
        method: 'GET',
        url: '/api/v1/student/profile',
        headers: { authorization: `Bearer ${validSupaJwt}` },
      });
      expect(supaMeRes.statusCode).toBe(200);
      expect(supaMeRes.json().syncSubjectId).toBe(supaUid);
      expect(supaMeRes.json().profile.fullName).toBe('Supabase Student');

      // Supabase-authenticated student cannot read Student A's profile
      const supaCrossRes = await supaApp.inject({
        method: 'GET',
        url: `/api/v1/student/profile/${studentA.user.syncSubjectId}`,
        headers: { authorization: `Bearer ${validSupaJwt}` },
      });
      expect(supaCrossRes.statusCode).toBe(403);
    } finally {
      await supaApp.close();
    }
  });

  it('Profile ownership: student creates, reads, and updates own profile via verified session and blocks all cross-student attempts (HTTP 403)', async () => {
    // Delete initial profile row to prove authenticated student UPSERT creates row with backend-supplied ownership IDs
    await db.query('DELETE FROM student_profiles WHERE sync_subject_id = $1', [
      studentA.user.syncSubjectId,
    ]);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${studentA.token}` },
      payload: {
        step: 2,
        fullName: 'Student Alpha Verified',
        stateCode: 'IN-TN',
        domicileState: 'IN-TN',
        district: 'Madurai',
        educationLevel: 'undergraduate',
        courseName: 'B.E. Electronics',
        consentGranted: true,
        dataProcessingConsent: true,
      },
    });
    expect(createRes.statusCode).toBe(200);
    expect(createRes.json().syncSubjectId).toBe(studentA.user.syncSubjectId);

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/student/profile',
      headers: { authorization: `Bearer ${studentA.token}` },
      payload: {
        district: 'Coimbatore',
        preferredLanguage: 'ta',
      },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().syncSubjectId).toBe(studentA.user.syncSubjectId);

    // Read own profile via base route and own /:subjectId route
    const [readBase, readOwnParam] = await Promise.all([
      app.inject({
        method: 'GET',
        url: '/api/v1/student/profile',
        headers: { authorization: `Bearer ${studentA.token}` },
      }),
      app.inject({
        method: 'GET',
        url: `/api/v1/student/profile/${studentA.user.syncSubjectId}`,
        headers: { authorization: `Bearer ${studentA.token}` },
      }),
    ]);
    expect(readBase.statusCode).toBe(200);
    expect(readOwnParam.statusCode).toBe(200);
    expect(readBase.json().profile.fullName).toBe('Student Alpha Verified');
    expect(readBase.json().profile.district).toBe('Coimbatore');
    expect(readBase.json().profile.preferredLanguage).toBe('ta');
    expect(readOwnParam.json().profile.district).toBe('Coimbatore');

    // Cross-student read & write attacks via route param, query params, body IDs, and headers -> all 403
    const attacks = [
      app.inject({
        method: 'GET',
        url: `/api/v1/student/profile?syncSubjectId=${studentA.user.syncSubjectId}`,
        headers: { authorization: `Bearer ${studentB.token}` },
      }),
      app.inject({
        method: 'GET',
        url: `/api/v1/student/profile?userId=${studentA.user.userId}`,
        headers: { authorization: `Bearer ${studentB.token}` },
      }),
      app.inject({
        method: 'GET',
        url: `/api/v1/student/profile/${studentA.user.syncSubjectId}`,
        headers: { authorization: `Bearer ${studentB.token}` },
      }),
      // Even passing userId instead of syncSubjectId in :subjectId must be rejected
      app.inject({
        method: 'GET',
        url: `/api/v1/student/profile/${studentA.user.userId}`,
        headers: { authorization: `Bearer ${studentA.token}` },
      }),
      app.inject({
        method: 'GET',
        url: '/api/v1/student/profile',
        headers: {
          authorization: `Bearer ${studentB.token}`,
          'x-sync-subject-id': studentA.user.syncSubjectId,
        },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/student/onboarding',
        headers: { authorization: `Bearer ${studentB.token}` },
        payload: {
          syncSubjectId: studentA.user.syncSubjectId,
          step: 2,
          fullName: 'Cross-Student Overwrite',
        },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/student/onboarding',
        headers: { authorization: `Bearer ${studentB.token}` },
        payload: {
          userId: studentA.user.userId,
          step: 2,
          fullName: 'Spoofed userId Overwrite',
        },
      }),
      app.inject({
        method: 'PATCH',
        url: '/api/v1/student/profile',
        headers: {
          authorization: `Bearer ${studentB.token}`,
          'x-sync-subject-id': studentA.user.syncSubjectId,
        },
        payload: { district: 'AttackerCity' },
      }),
      app.inject({
        method: 'PUT',
        url: `/api/v1/student/profile?userId=${studentA.user.userId}`,
        headers: { authorization: `Bearer ${studentB.token}` },
        payload: { fullName: 'Put Spoof' },
      }),
    ];

    const results = await Promise.all(attacks);
    for (const res of results) {
      expect(res.statusCode).toBe(403);
      expect(res.json().error).toBe('FORBIDDEN_PROFILE_ACCESS');
    }

    // Confirm Student A's profile was untouched
    const verifyVictim = await app.inject({
      method: 'GET',
      url: '/api/v1/student/profile',
      headers: { authorization: `Bearer ${studentA.token}` },
    });
    expect(verifyVictim.statusCode).toBe(200);
    expect(verifyVictim.json().profile.fullName).toBe('Student Alpha Verified');
    expect(verifyVictim.json().profile.district).toBe('Coimbatore');
  });

  it('Privilege escalation & registration: rejects privileged payloads, nested objects, casing variants, ownership IDs & privileged signup (HTTP 403)', async () => {
    const escalationPayloads: Array<Record<string, unknown>> = [
      { role: 'admin', fullName: 'Escalated Admin' },
      { role: 'data_manager' },
      { permissions: ['admin:all', '*'] },
      { is_admin: true },
      { is_super_admin: true },
      { email_verified: true },
      { auth_provider: 'google' },
      { last_oauth_provider: 'google' },
      { session_revoked_before: '2020-01-01T00:00:00Z' },
      { accountStatus: 'verified' },
      { 'Account-Status': 'admin_active', IS_ADMIN: true },
      { status: 'superuser' },
      { user: { role: 'admin' }, district: 'Madurai' },
      { nested: [{ permissions: ['*'] }] },
      // Even submitting own snake_case / explicit ownership fields in update payload is forbidden
      { user_id: studentB.user.userId, fullName: 'Own user_id spoof' },
      { supabase_user_id: studentB.user.syncSubjectId },
      { sync_subject_id: studentB.user.syncSubjectId },
      { profile: { syncSubjectId: studentB.user.syncSubjectId } },
    ];

    for (const payload of escalationPayloads) {
      for (const method of ['POST', 'PATCH', 'PUT'] as const) {
        const url = method === 'POST' ? '/api/v1/student/onboarding' : '/api/v1/student/profile';
        const res = await app.inject({
          method,
          url,
          headers: { authorization: `Bearer ${studentB.token}` },
          payload,
        });
        expect(res.statusCode).toBe(403);
        expect(['PRIVILEGED_FIELD_MODIFICATION_FORBIDDEN', 'FORBIDDEN_PROFILE_ACCESS']).toContain(
          res.json().error,
        );
      }
    }

    // Registration validation & privilege blocking
    const invalidEmail = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'not-an-email', password: 'StrongPassword#2026', displayName: 'Bad Email' },
    });
    expect(invalidEmail.statusCode).toBe(400);

    const weakPassword = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'weak@ananta-test.in', password: '123', displayName: 'Weak Pass' },
    });
    expect(weakPassword.statusCode).toBe(400);

    const shortName = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'shortname@ananta-test.in', password: 'StrongPassword#2026', displayName: 'A' },
    });
    expect(shortName.statusCode).toBe(400);

    for (const badReg of [
      { role: 'admin' },
      { role: 'data_manager' },
      { permissions: ['*'] },
      { is_admin: true },
    ]) {
      const regEsc = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: {
          email: `esc.${Math.random().toString(36).slice(2, 8)}@ananta-test.in`,
          password: 'StrongPassword#2026',
          displayName: 'Escalation Signup',
          ...badReg,
        },
      });
      expect(regEsc.statusCode).toBe(403);
      expect(regEsc.json().error).toBe('PRIVILEGED_ROLE_REGISTRATION_FORBIDDEN');
    }

    // Standard student signup + login still succeeds cleanly with role === 'student'
    const cleanEmail = `clean.student.${Math.random().toString(36).slice(2, 8)}@ananta-test.in`;
    const cleanReg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: cleanEmail,
        password: 'StrongPassword#2026',
        displayName: 'Clean Student',
        role: 'student',
        acceptedTermsAndPrivacy: true,
      },
    });
    expect(cleanReg.statusCode).toBe(201);
    expect(cleanReg.json().user.role).toBe('student');

    const cleanLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: cleanEmail, password: 'StrongPassword#2026' },
    });
    expect(cleanLogin.statusCode).toBe(200);
    expect(cleanLogin.json().user.role).toBe('student');

    // Additional privilege keys & rate-limit enforcement (10/min on /api/v1/auth/register)
    const rateLimitedApp = await createServerApp({
      db,
      env: { ...loadEnv(), NODE_ENV: 'test', AUTH_SECRET: TEST_AUTH_SECRET },
      supabaseAuthClient: null,
      logger: false,
    });
    try {
      for (const extraBadReg of [
        { email_verified: true },
        { account_status: 'active' },
        { nested: { role: 'admin' } },
      ]) {
        const res = await rateLimitedApp.inject({
          method: 'POST',
          url: '/api/v1/auth/register',
          payload: {
            email: `esc2.${Math.random().toString(36).slice(2, 8)}@ananta-test.in`,
            password: 'StrongPassword#2026',
            displayName: 'Extra Escalation',
            ...extraBadReg,
          },
        });
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('PRIVILEGED_ROLE_REGISTRATION_FORBIDDEN');
      }

      // Remaining calls hit 429 rate limit once 10 requests in 1 minute are exceeded
      let hit429 = false;
      for (let i = 0; i < 9; i++) {
        const res = await rateLimitedApp.inject({
          method: 'POST',
          url: '/api/v1/auth/register',
          payload: { email: 'invalid-email', password: '123', displayName: 'X' },
        });
        if (res.statusCode === 429) {
          hit429 = true;
          break;
        }
      }
      expect(hit429).toBe(true);
    } finally {
      await rateLimitedApp.close();
    }

    // DB check: Student B stays role='student' and email_verified=false
    const dbUser = await db.query<{ role: string; email_verified: boolean }>(
      'SELECT role, COALESCE(email_verified, FALSE) AS email_verified FROM users WHERE user_id = $1',
      [studentB.user.userId],
    );
    expect(dbUser.rows[0]?.role).toBe('student');
    expect(dbUser.rows[0]?.email_verified).toBe(false);
  });

  it('Onboarding: preserves existing values on partial updates, enforces sensitive & minor consent, merges documents, and repeats UPSERT cleanly', async () => {
    // 1. Sensitive data without consent -> 403 CONSENT_REQUIRED
    const noConsentRes = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${studentB.token}` },
      payload: {
        step: 3,
        consentGranted: false,
        annualHouseholdIncomeInr: 150000,
      },
    });
    expect(noConsentRes.statusCode).toBe(403);
    expect(noConsentRes.json().error).toBe('CONSENT_REQUIRED');

    // 2. Minor without guardian consent -> 403 GUARDIAN_CONSENT_REQUIRED
    const minorBlocked = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${studentB.token}` },
      payload: {
        step: 3,
        age: 16,
        consentGranted: true,
        dataProcessingConsent: true,
        guardianConsentGranted: false,
        annualHouseholdIncomeInr: 140000,
      },
    });
    expect(minorBlocked.statusCode).toBe(403);
    expect(minorBlocked.json().error).toBe('GUARDIAN_CONSENT_REQUIRED');

    // 3. Minor WITH guardian consent -> 200 OK + merges documentReadiness safely
    const minorStep1 = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${studentB.token}` },
      payload: {
        step: 5,
        fullName: 'Minor Beta Complete',
        age: 16,
        stateCode: 'IN-TN',
        domicileState: 'IN-TN',
        district: 'Trichy',
        educationLevel: 'class_11_12',
        courseName: 'Higher Secondary Science',
        consentGranted: true,
        dataProcessingConsent: true,
        guardianConsentGranted: true,
        guardianRelation: 'parent',
        annualHouseholdIncomeInr: 140000,
        socialCategory: 'OBC',
        scholarshipInterests: ['merit_scholarship'],
        documentReadiness: { identity_proof: 'ready', income_certificate: 'in_progress' },
      },
    });
    expect(minorStep1.statusCode).toBe(200);
    expect(minorStep1.json().isMinor).toBe(true);
    expect(minorStep1.json().guardianConsentGranted).toBe(true);
    expect(minorStep1.json().profileCompletionPercent).toBeGreaterThanOrEqual(70);

    // 4. Subsequent partial update omitting guardianConsentGranted & earlier docs must NOT fail minor check or clobber existing data
    const partialUpdate = await app.inject({
      method: 'PATCH',
      url: '/api/v1/student/profile',
      headers: { authorization: `Bearer ${studentB.token}` },
      payload: {
        markComplete: true,
        step: 6,
        annualHouseholdIncomeInr: 160000,
        documentReadiness: { academic_transcript: 'ready' },
      },
    });
    expect(partialUpdate.statusCode).toBe(200);
    expect(partialUpdate.json().onboardingCompleted).toBe(true);
    expect(partialUpdate.json().step).toBe(6);

    // 5. Another partial PATCH omitting step/markComplete preserves completed state & all earlier fields
    const secondPatch = await app.inject({
      method: 'PATCH',
      url: '/api/v1/student/profile',
      headers: { authorization: `Bearer ${studentB.token}` },
      payload: {
        institutionName: 'Govt HSS Trichy',
      },
    });
    expect(secondPatch.statusCode).toBe(200);
    expect(secondPatch.json().onboardingCompleted).toBe(true);
    expect(secondPatch.json().step).toBe(6);

    const readMinor = await app.inject({
      method: 'GET',
      url: '/api/v1/student/profile',
      headers: { authorization: `Bearer ${studentB.token}` },
    });
    expect(readMinor.statusCode).toBe(200);
    const prof = readMinor.json().profile;
    expect(prof.fullName).toBe('Minor Beta Complete');
    expect(prof.district).toBe('Trichy');
    expect(prof.institutionName).toBe('Govt HSS Trichy');
    expect(prof.annualHouseholdIncomeInr).toBe(160000);
    expect(prof.socialCategory).toBe('OBC');
    expect(prof.guardianConsentGranted).toBe(true);
    expect(prof.onboardingCompleted).toBe(true);
    expect(prof.documentReadiness).toEqual({
      identity_proof: 'ready',
      income_certificate: 'in_progress',
      academic_transcript: 'ready',
    });
  });

  it('PostgreSQL RLS: enforces row ownership, GUC forgery resistance, column privilege protection, admin ops, and zero context leak', async () => {
    const healthRes = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json().migrationsApplied).toBeGreaterThanOrEqual(30);

    const ctxB = {
      role: 'authenticated' as const,
      syncSubjectId: studentB.user.syncSubjectId,
      userId: studentB.user.userId,
    };

    // 1. Authenticated Student B reads own profile cleanly and sees zero Student A profiles
    await db.withRlsContext(ctxB, async (tx) => {
      await tx.exec('SET LOCAL ROLE ananta_authenticated');

      const ownRead = await tx.query<{ sync_subject_id: string }>(
        'SELECT sync_subject_id FROM student_profiles',
      );
      expect(ownRead.rows.map((r) => r.sync_subject_id)).toEqual([studentB.user.syncSubjectId]);

      const victimUpdate = await tx.query(
        'UPDATE student_profiles SET full_name = $2 WHERE sync_subject_id = $1',
        [studentA.user.syncSubjectId, 'SQL RLS Spoof'],
      );
      expect(victimUpdate.rowCount).toBe(0);

      // Even if untrusted role attempts to forge app.current_role='service_role' via GUC, helper remains FALSE
      await tx.query(`SELECT set_config('app.current_role', 'service_role', true)`);
      const privRes = await tx.query<{ elevated: boolean }>(
        'SELECT public.ananta_is_service_or_admin() AS elevated',
      );
      expect(privRes.rows[0]?.elevated).toBe(false);

      const victimAfterForgery = await tx.query<{ sync_subject_id: string }>(
        'SELECT sync_subject_id FROM student_profiles WHERE sync_subject_id = $1',
        [studentA.user.syncSubjectId],
      );
      expect(victimAfterForgery.rows).toEqual([]);
    });

    // 2. Context must not leak across sequential transactions on DB connection
    const leakedSettings = await db.query<{ role_guc: string; sub_guc: string; uid_guc: string }>(
      `SELECT
         COALESCE(current_setting('app.current_role', true), '') AS role_guc,
         COALESCE(current_setting('app.current_sync_subject_id', true), '') AS sub_guc,
         COALESCE(current_setting('app.current_user_id', true), '') AS uid_guc`,
    );
    expect(leakedSettings.rows[0]).toEqual({ role_guc: '', sub_guc: '', uid_guc: '' });

    // Sequential student A context after student B cannot see student B
    await db.withRlsContext(
      {
        role: 'authenticated',
        syncSubjectId: studentA.user.syncSubjectId,
        userId: studentA.user.userId,
      },
      async (tx) => {
        await tx.exec('SET LOCAL ROLE ananta_authenticated');
        const rows = await tx.query<{ sync_subject_id: string }>(
          'SELECT sync_subject_id FROM student_profiles',
        );
        expect(rows.rows.map((r) => r.sync_subject_id)).toEqual([studentA.user.syncSubjectId]);
      },
    );

    // 3. Forging cross-student INSERT or mismatched user_id fails RLS WITH CHECK
    await expect(
      db.withRlsContext(ctxB, async (tx) => {
        await tx.exec('SET LOCAL ROLE ananta_authenticated');
        await tx.query(
          `INSERT INTO student_profiles (sync_subject_id, user_id, full_name)
           VALUES ($1, $2, 'Forged Owner')`,
          [studentA.user.syncSubjectId, studentB.user.userId],
        );
      }),
    ).rejects.toThrow();

    await expect(
      db.withRlsContext(ctxB, async (tx) => {
        await tx.exec('SET LOCAL ROLE ananta_authenticated');
        await tx.query(
          `UPDATE student_profiles SET user_id = $1 WHERE sync_subject_id = $2`,
          [studentA.user.userId, studentB.user.syncSubjectId],
        );
      }),
    ).rejects.toThrow();

    // 4. Direct SQL privilege escalation on users privileged columns fails via trigger
    await expect(
      db.withRlsContext(ctxB, async (tx) => {
        await tx.exec('SET LOCAL ROLE ananta_authenticated');
        await tx.query(`UPDATE users SET role = 'admin' WHERE user_id = $1`, [studentB.user.userId]);
      }),
    ).rejects.toThrow(/PRIVILEGED_COLUMN_UPDATE_FORBIDDEN/i);

    await expect(
      db.withRlsContext(ctxB, async (tx) => {
        await tx.exec('SET LOCAL ROLE ananta_authenticated');
        await tx.query(`UPDATE users SET email_verified = TRUE WHERE user_id = $1`, [
          studentB.user.userId,
        ]);
      }),
    ).rejects.toThrow(/PRIVILEGED_COLUMN_UPDATE_FORBIDDEN/i);

    // 5. Authorized Admin / Service-role operations remain functional
    const adminPromote = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/users/${studentB.user.userId}/role`,
      headers: { authorization: `Bearer ${TEST_ADMIN_TOKEN}` },
      payload: { role: 'data_manager' },
    });
    expect(adminPromote.statusCode).toBe(200);
    expect(adminPromote.json().user.role).toBe('data_manager');

    // Service role DB query sees both student profiles cleanly
    const serviceRead = await db.withRlsContext({ role: 'service_role' }, async (tx) => {
      return tx.query<{ sync_subject_id: string }>(
        `SELECT sync_subject_id FROM student_profiles WHERE sync_subject_id IN ($1, $2)`,
        [studentA.user.syncSubjectId, studentB.user.syncSubjectId],
      );
    });
    expect(serviceRead.rows).toHaveLength(2);
  });
});
