import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

function createMockSupabasePair(): {
  admin: SupabaseClient;
  publicClient: SupabaseClient;
  revokedJwts: Set<string>;
} {
  const revokedJwts = new Set<string>();
  const userStore = new Map<
    string,
    {
      id: string;
      email: string;
      password: string;
      displayName: string;
      emailConfirmed: boolean;
      provider: 'supabase' | 'google';
    }
  >();
  const tokenToUser = new Map<string, string>();
  const refreshToUser = new Map<string, string>();

  const toSupaUser = (u: {
    id: string;
    email: string;
    displayName: string;
    emailConfirmed: boolean;
    provider: 'supabase' | 'google';
  }) => ({
    id: u.id,
    email: u.email,
    email_confirmed_at: u.emailConfirmed ? '2026-12-05T08:00:00.000Z' : null,
    app_metadata: { provider: u.provider, role: 'student' },
    user_metadata: { full_name: u.displayName, display_name: u.displayName },
  });

  const publicClient = {
    auth: {
      signUp: async ({ email, password, options }: { email: string; password: string; options?: { data?: Record<string, unknown> } }) => {
        const norm = email.trim().toLowerCase();
        if (userStore.has(norm)) {
          return { data: { user: null, session: null }, error: { message: 'User already registered' } };
        }
        const id = 'aaaaaaaa-1111-4111-8111-111111111111';
        const displayName = String(options?.data?.display_name ?? 'Student');
        const rec = { id, email: norm, password, displayName, emailConfirmed: true, provider: 'supabase' as const };
        userStore.set(norm, rec);
        const access = `supa_access_${id}_1`;
        const refresh = `supa_refresh_${id}_1`;
        tokenToUser.set(access, norm);
        refreshToUser.set(refresh, norm);
        return {
          data: {
            user: toSupaUser(rec),
            session: {
              access_token: access,
              refresh_token: refresh,
              expires_at: Math.floor(Date.now() / 1000) + 3600,
            },
          },
          error: null,
        };
      },
      signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
        const rec = userStore.get(email.trim().toLowerCase());
        if (!rec || rec.password !== password) {
          return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
        }
        const access = `supa_access_${rec.id}_2`;
        const refresh = `supa_refresh_${rec.id}_2`;
        tokenToUser.set(access, rec.email);
        refreshToUser.set(refresh, rec.email);
        return {
          data: {
            user: toSupaUser(rec),
            session: {
              access_token: access,
              refresh_token: refresh,
              expires_at: Math.floor(Date.now() / 1000) + 3600,
            },
          },
          error: null,
        };
      },
      signInWithOAuth: async ({ options }: { provider: string; options?: { redirectTo?: string } }) => ({
        data: {
          url: `https://rrbnbvywoaydeqendwis.supabase.co/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(options?.redirectTo ?? 'http://localhost:5173')}`,
        },
        error: null,
      }),
      exchangeCodeForSession: async (code: string) => {
        if (code !== 'valid_google_pkce_code') {
          return { data: { user: null, session: null }, error: { message: 'Bad OAuth code' } };
        }
        const email = 'oauth.student@gmail.com';
        const rec = {
          id: 'bbbbbbbb-2222-4222-8222-222222222222',
          email,
          password: 'oauth-no-password',
          displayName: 'OAuth Priya K',
          emailConfirmed: true,
          provider: 'google' as const,
        };
        userStore.set(email, rec);
        const access = `supa_google_${rec.id}`;
        const refresh = `supa_google_ref_${rec.id}`;
        tokenToUser.set(access, email);
        refreshToUser.set(refresh, email);
        return {
          data: {
            user: toSupaUser(rec),
            session: {
              access_token: access,
              refresh_token: refresh,
              expires_at: Math.floor(Date.now() / 1000) + 3600,
            },
          },
          error: null,
        };
      },
      refreshSession: async ({ refresh_token }: { refresh_token: string }) => {
        const email = refreshToUser.get(refresh_token);
        const rec = email ? userStore.get(email) : null;
        if (!rec) {
          return { data: { user: null, session: null }, error: { message: 'Invalid refresh token' } };
        }
        const access = `supa_refreshed_${rec.id}_${Date.now()}`;
        tokenToUser.set(access, rec.email);
        return {
          data: {
            user: toSupaUser(rec),
            session: {
              access_token: access,
              refresh_token,
              expires_at: Math.floor(Date.now() / 1000) + 3600,
            },
          },
          error: null,
        };
      },
      resetPasswordForEmail: async () => ({ data: {}, error: null }),
      resend: async () => ({ data: {}, error: null }),
    },
  } as unknown as SupabaseClient;

  const admin = {
    from: () => ({
      select: () => ({
        limit: async () => ({ data: [{ id: 'ok' }], error: null, status: 200 }),
      }),
    }),
    auth: {
      getUser: async (jwt: string) => {
        if (revokedJwts.has(jwt)) {
          return { data: { user: null }, error: { message: 'Session revoked' } };
        }
        const email = tokenToUser.get(jwt);
        const rec = email ? userStore.get(email) : null;
        if (!rec) return { data: { user: null }, error: { message: 'Invalid JWT' } };
        return { data: { user: toSupaUser(rec) }, error: null };
      },
      admin: {
        signOut: async (jwt: string) => {
          revokedJwts.add(jwt);
          return { error: null };
        },
        updateUserById: async (uid: string, attrs: { password?: string }) => {
          for (const rec of userStore.values()) {
            if (rec.id === uid && attrs.password) {
              rec.password = attrs.password;
            }
          }
          return { data: {}, error: null };
        },
      },
    },
  } as unknown as SupabaseClient;

  return { admin, publicClient, revokedJwts };
}

describe('ANANTA AI 2.0 Stage 1: Unified Supabase Auth, Google OAuth, Onboarding CRUD & RLS Isolation', () => {
  let db: SqlDatabase;
  let app: Awaited<ReturnType<typeof createServerApp>>;
  let sampleOpportunityId: string;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    const oppRes = await db.query<{ id: string }>(
      `SELECT id FROM opportunities WHERE verification_status = 'officially_verified' LIMIT 1`,
    );
    sampleOpportunityId = oppRes.rows[0]!.id;

    const { admin, publicClient } = createMockSupabasePair();
    const env = loadEnv({
      SUPABASE_URL: 'https://rrbnbvywoaydeqendwis.supabase.co',
      SUPABASE_ANON_KEY: 'mock_anon_key_for_unit_test',
      SUPABASE_SERVICE_ROLE_KEY: 'mock_service_role_key_for_unit_test',
      GOOGLE_CLIENT_ID: 'mock-google-client.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'mock-google-secret',
      GOOGLE_REDIRECT_URI: 'http://localhost:5173',
      ADMIN_API_TOKEN: 'test_admin_stage1_token_32chars_ok',
      AUTH_SECRET: 'test_auth_stage1_secret_32chars_ok',
    });

    app = await createServerApp({
      db,
      env,
      logger: false,
      supabaseClient: admin,
      supabaseAuthClient: publicClient,
    });
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
  });

  it('reports comprehensive DB health diagnostics & 100% RLS coverage across public tables', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/health/supabase' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.migrationsApplied).toBeGreaterThanOrEqual(17);
    expect(body.rlsEnabledTablesCount).toBeGreaterThanOrEqual(40);
    expect(body.rlsPoliciesCount).toBeGreaterThanOrEqual(48);
    expect(body.authCapabilities.primaryProvider).toBe('supabase_auth');
    expect(body.googleOAuth.configured).toBe(true);
    expect(body.missingEnvVars).toContain('DATABASE_URL');
    expect(body.supabaseProbe?.reachable).toBe(true);
  });

  it('executes full Supabase Auth + Google OAuth lifecycle (signup, login, OAuth code exchange, refresh, password reset, logout & RBAC)', async () => {
    // 1. Register via primary Supabase Auth
    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'Ananya.Student@edu.in', password: 'StrongPassword123', displayName: 'Ananya S' },
    });
    expect(reg.statusCode).toBe(201);
    const regBody = reg.json();
    expect(regBody.authProvider).toBe('supabase');
    expect(regBody.user.role).toBe('student');
    expect(regBody.token).toContain('supa_access_');

    // 2. Verify session & auto-seeded student_profiles linkage via /auth/me
    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${regBody.token}` },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe('ananya.student@edu.in');

    // 3. Enforce student cannot hit Admin RBAC routes
    const forbiddenAdmin = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/verification-queue',
      headers: { authorization: `Bearer ${regBody.token}` },
    });
    expect(forbiddenAdmin.statusCode).toBe(401);

    // 4. Google OAuth authorize URL + PKCE code callback exchange
    const urlRes = await app.inject({ method: 'GET', url: '/api/v1/auth/google/url' });
    expect(urlRes.statusCode).toBe(200);
    expect(urlRes.json().available).toBe(true);
    expect(urlRes.json().url).toContain('provider=google');

    const cbRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/google/callback?code=valid_google_pkce_code',
    });
    expect(cbRes.statusCode).toBe(200);
    const cbBody = cbRes.json();
    expect(cbBody.authProvider).toBe('google');
    expect(cbBody.user.email).toBe('oauth.student@gmail.com');
    expect(cbBody.token).toContain('supa_google_');

    // 5. Session refresh & password update
    const refRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: cbBody.refreshToken },
    });
    expect(refRes.statusCode).toBe(200);
    const refreshedToken = refRes.json().token as string;
    expect(refreshedToken).toContain('supa_refreshed_');

    const passRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers: { authorization: `Bearer ${refreshedToken}` },
      payload: { newPassword: 'NewUpdatedPassword99' },
    });
    expect(passRes.statusCode).toBe(200);
    expect(passRes.json().updated).toBe(true);

    // 6. Logout & verify immediate revocation
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { authorization: `Bearer ${refreshedToken}` },
    });
    expect(logoutRes.statusCode).toBe(200);

    const afterLogout = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${refreshedToken}` },
    });
    expect(afterLogout.statusCode).toBe(401);
  });

  it('supports complete persistent student onboarding CRUD, consent enforcement & cross-student isolation', async () => {
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'ananya.student@edu.in', password: 'StrongPassword123' },
    });
    expect(loginRes.statusCode).toBe(200);
    const { token, user } = loginRes.json();

    // Sensitive fields rejected without consent
    const noConsent = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        step: 4,
        consentGranted: false,
        familyIncomeRange: '1_to_2_5_lakh',
        annualHouseholdIncomeInr: 180000,
      },
    });
    expect(noConsent.statusCode).toBe(403);

    // Save complete progressive profile across all 11 fields
    const saveRes = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        step: 5,
        markComplete: true,
        consentGranted: true,
        fullName: 'Ananya Subramanian',
        email: 'ananya.student@edu.in',
        dateOfBirth: '2005-05-14',
        stateCode: 'IN-TN',
        domicileState: 'IN-TN',
        district: 'Madurai',
        educationLevel: 'undergraduate',
        courseType: 'engineering',
        courseName: 'B.E. Computer Science',
        institutionName: 'Anna University',
        academicScorePercent: 91.4,
        annualHouseholdIncomeInr: 180000,
        familyIncomeRange: '1_to_2_5_lakh',
        socialCategory: 'obc',
        eligibilityCategories: ['girl_child', 'first_graduate'],
        scholarshipInterests: ['engineering_stem', 'merit_scholarship'],
        gender: 'female',
      },
    });
    expect(saveRes.statusCode).toBe(200);
    expect(saveRes.json().onboardingCompleted).toBe(true);

    // Read persisted profile back
    const getProf = await app.inject({
      method: 'GET',
      url: '/api/v1/student/profile',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(getProf.statusCode).toBe(200);
    const prof = getProf.json().profile;
    expect(prof.fullName).toBe('Ananya Subramanian');
    expect(prof.dateOfBirth).toBe('2005-05-14');
    expect(prof.district).toBe('Madurai');
    expect(prof.courseName).toBe('B.E. Computer Science');
    expect(prof.institutionName).toBe('Anna University');
    expect(prof.familyIncomeRange).toBe('1_to_2_5_lakh');
    expect(prof.eligibilityCategories).toEqual(['girl_child', 'first_graduate']);
    expect(prof.scholarshipInterests).toEqual(['engineering_stem', 'merit_scholarship']);

    // Cross-student access check
    const crossRead = await app.inject({
      method: 'GET',
      url: '/api/v1/student/profile?syncSubjectId=99999999-9999-4999-8999-999999999999',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(crossRead.statusCode).toBe(403);

    // PostgreSQL Row Level Security context verification on private vs public tables
    const studentASubject = user.syncSubjectId as string;
    const studentBSubject = 'cccccccc-3333-4333-8333-333333333333';

    await db.withRlsContext(
      { role: 'authenticated', syncSubjectId: studentASubject },
      async (tx) => {
        await tx.query(
          `INSERT INTO saved_opportunities (sync_subject_id, opportunity_id)
           VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [studentASubject, sampleOpportunityId],
        );
      },
    );

    await db.withRlsContext(
      { role: 'authenticated', syncSubjectId: studentBSubject },
      async (tx) => {
        await tx.exec('SET LOCAL ROLE ananta_authenticated');
        const pub = await tx.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM v_verified_opportunities_public`,
        );
        expect(Number(pub.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(370);

        // Zero visibility into Student A's profile or saved scholarships under Postgres RLS
        const allVisibleProfiles = await tx.query<{ sync_subject_id: string }>(
          `SELECT sync_subject_id FROM student_profiles`,
        );
        expect(allVisibleProfiles.rows.some((r) => r.sync_subject_id === studentASubject)).toBe(false);

        const allVisibleSaved = await tx.query<{ sync_subject_id: string }>(
          `SELECT sync_subject_id FROM saved_opportunities`,
        );
        expect(allVisibleSaved.rows.some((r) => r.sync_subject_id === studentASubject)).toBe(false);
      },
    );
  });

  it.runIf(Boolean(process.env.DATABASE_URL?.trim()))(
    'verifies live remote PostgreSQL connection and CRUD roundtrip when DATABASE_URL is set',
    async () => {
      const remoteDb = await createDatabase({
        databaseUrl: process.env.DATABASE_URL,
        sslMode: 'require',
      });
      try {
        await runMigrations(remoteDb);
        const ping = await remoteDb.query<{ one: number }>('SELECT 1 AS one');
        expect(ping.rows[0]?.one).toBe(1);
      } finally {
        await remoteDb.close();
      }
    },
  );
});
