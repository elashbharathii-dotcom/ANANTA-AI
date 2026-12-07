import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { AuthService } from '../src/auth/authService.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

describe('Stage 2 — Production Google Auth, Roles, Redirect Validation, Global Logout & Account Deletion', () => {
  let db!: SqlDatabase;
  let app!: Awaited<ReturnType<typeof createServerApp>>;
  const ADMIN_TOKEN = 'stage2_test_admin_secret_token_2026';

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
        ADMIN_API_TOKEN: ADMIN_TOKEN,
        CORS_ORIGIN: 'http://localhost:5173',
        GOOGLE_REDIRECT_URI: 'http://localhost:5173',
      },
      supabaseAuthClient: null,
      logger: false,
    });
  });

  afterAll(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  it('blocks public users from registering as admin or data_manager', async () => {
    for (const forbiddenRole of ['admin', 'data_manager', 'superuser']) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: {
          email: `escalate.${forbiddenRole}@ananta-test.in`,
          password: 'Password#2026',
          displayName: 'Privilege Escalation Attempt',
          role: forbiddenRole,
          acceptedTermsAndPrivacy: true,
        },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error).toBe('PRIVILEGED_ROLE_REGISTRATION_FORBIDDEN');
    }
  });

  it('provisions authorized data_manager by admin and isolates RBAC privileges cleanly', async () => {
    const regStudent = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'curator.candidate@ananta-test.in',
        password: 'StrongPassword#2026',
        displayName: 'Data Manager Candidate',
        acceptedTermsAndPrivacy: true,
      },
    });
    expect(regStudent.statusCode).toBe(201);
    const candidate = regStudent.json() as {
      token: string;
      user: { userId: string; role: string };
    };
    expect(candidate.user.role).toBe('student');

    // Before promotion, student cannot read data-intelligence or verification-queue
    const deniedQueue = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/verification-queue',
      headers: { authorization: `Bearer ${candidate.token}` },
    });
    expect(deniedQueue.statusCode).toBe(403);

    // Admin assigns data_manager role
    const promoteRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/users/${candidate.user.userId}/role`,
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
      payload: { role: 'data_manager' },
    });
    expect(promoteRes.statusCode).toBe(200);
    expect(promoteRes.json().user.role).toBe('data_manager');

    // Data manager can access verification-queue & data-intelligence, but NOT admin role promotion
    const allowedQueue = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/verification-queue',
      headers: { authorization: `Bearer ${candidate.token}` },
    });
    expect(allowedQueue.statusCode).toBe(200);

    const deniedRoleAssign = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/users/${candidate.user.userId}/role`,
      headers: { authorization: `Bearer ${candidate.token}` },
      payload: { role: 'admin' },
    });
    expect(deniedRoleAssign.statusCode).toBe(403);
  });

  it('validates authorized OAuth redirect URLs and handles OAuth error callbacks gracefully', async () => {
    const okUrl = await app.inject({
      method: 'GET',
      url: `/api/v1/auth/google/url?redirectTo=${encodeURIComponent('http://localhost:5173')}`,
    });
    expect(okUrl.statusCode).toBe(200);
    expect(okUrl.json().available).toBe(true);
    expect(okUrl.json().url).toContain('provider=google');

    const badUrl = await app.inject({
      method: 'GET',
      url: `/api/v1/auth/google/url?redirectTo=${encodeURIComponent('https://evil.example/phish')}`,
    });
    expect(badUrl.statusCode).toBe(400);
    expect(badUrl.json().error).toBe('INVALID_REDIRECT_URI');

    const deniedCb = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/google/callback?error=access_denied&error_description=User+cancelled+login',
    });
    expect(deniedCb.statusCode).toBe(400);
    expect(deniedCb.json().error).toBe('access_denied');
    expect(deniedCb.json().message).toContain('cancelled');
  });

  it('blocks mock/local fallback auth strictly when NODE_ENV is production without Supabase public client', async () => {
    const env = loadEnv();
    const prodApp = await createServerApp({
      db,
      env: {
        ...env,
        NODE_ENV: 'production',
        SUPABASE_ANON_KEY: '',
      },
      supabaseAuthClient: null,
      logger: false,
    });
    try {
      const regRes = await prodApp.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: {
          email: 'prod.check@ananta-test.in',
          password: 'Password#2026',
          displayName: 'Prod Guard Check',
        },
      });
      expect(regRes.statusCode).toBe(503);
      expect(regRes.json().error).toBe('SUPABASE_AUTH_NOT_CONFIGURED');

      const loginRes = await prodApp.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: {
          email: 'prod.check@ananta-test.in',
          password: 'Password#2026',
        },
      });
      expect(loginRes.statusCode).toBe(503);
      expect(loginRes.json().error).toBe('SUPABASE_AUTH_NOT_CONFIGURED');
    } finally {
      await prodApp.close();
    }
  });

  it('supports logout from all sessions and permanent account deletion with private data cleanup', async () => {
    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'lifecycle.student@ananta-test.in',
        password: 'StrongPassword#2026',
        displayName: 'Lifecycle Student',
        acceptedTermsAndPrivacy: true,
      },
    });
    expect(reg.statusCode).toBe(201);
    const { user, token: session1Token } = reg.json() as {
      token: string;
      user: { userId: string; syncSubjectId: string; email: string };
    };

    // Simulate a second device login 1 second earlier vs logout-all
    const login2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: 'lifecycle.student@ananta-test.in',
        password: 'StrongPassword#2026',
      },
    });
    expect(login2.statusCode).toBe(200);
    const session2Token = (login2.json() as { token: string }).token;

    // Backdate session1 iat in revocation timestamp check cleanly by pausing 1.1s before logout-all
    await new Promise((r) => setTimeout(r, 1100));

    // Create a saved opportunity before logout-all
    const oppRes = await db.query<{ id: string }>(
      `SELECT id FROM v_verified_opportunities_public WHERE verification_status = 'officially_verified' LIMIT 1`,
    );
    const oppId = oppRes.rows[0]!.id;

    const saved = await app.inject({
      method: 'POST',
      url: '/api/v1/student/saved-opportunities',
      headers: { authorization: `Bearer ${session2Token}` },
      payload: { opportunityId: oppId },
    });
    expect(saved.statusCode).toBe(201);

    // Trigger logout-all from session2 -> invalidates BOTH session1 and session2
    const logoutAllRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout-all',
      headers: { authorization: `Bearer ${session2Token}` },
    });
    expect(logoutAllRes.statusCode).toBe(200);
    expect(logoutAllRes.json().loggedOutAll).toBe(true);

    const checkSession1 = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${session1Token}` },
    });
    expect(checkSession1.statusCode).toBe(401);

    const checkSession2 = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${session2Token}` },
    });
    expect(checkSession2.statusCode).toBe(401);

    // Log in cleanly again to execute permanent account deletion
    const login3 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: 'lifecycle.student@ananta-test.in',
        password: 'StrongPassword#2026',
      },
    });
    expect(login3.statusCode).toBe(200);
    const session3Token = (login3.json() as { token: string }).token;

    // Wrong confirmation phrase rejected
    const badDel = await app.inject({
      method: 'DELETE',
      url: '/api/v1/auth/account',
      headers: { authorization: `Bearer ${session3Token}` },
      payload: { confirmPhrase: 'WRONG' },
    });
    expect(badDel.statusCode).toBe(400);

    // Valid deletion removes user, profile, and saved opportunities cleanly
    const okDel = await app.inject({
      method: 'DELETE',
      url: '/api/v1/auth/account',
      headers: { authorization: `Bearer ${session3Token}` },
      payload: { confirmPhrase: 'DELETE MY ACCOUNT' },
    });
    expect(okDel.statusCode).toBe(200);
    expect(okDel.json().deleted).toBe(true);

    const [userLeft, savedLeft, profileLeft] = await Promise.all([
      db.query('SELECT user_id FROM users WHERE user_id = $1::uuid', [user.userId]),
      db.query('SELECT opportunity_id FROM saved_opportunities WHERE sync_subject_id = $1::uuid', [
        user.syncSubjectId,
      ]),
      db.query('SELECT sync_subject_id FROM student_profiles WHERE sync_subject_id = $1::uuid', [
        user.syncSubjectId,
      ]),
    ]);
    expect(userLeft.rows).toEqual([]);
    expect(savedLeft.rows).toEqual([]);
    expect(profileLeft.rows).toEqual([]);
  });

  it('rejects malformed or tampered JWT signatures', async () => {
    const authSvc = new AuthService(db, 'test_secret_min_16_chars');
    const bad = await authSvc.verifyToken('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.tampered_sig');
    expect(bad).toBeNull();
  });

  it('enforces Bearer session authentication on owned endpoints when REQUIRE_SESSION_AUTH=true', async () => {
    const env = loadEnv();
    const strictApp = await createServerApp({
      db,
      env: {
        ...env,
        NODE_ENV: 'test',
        REQUIRE_SESSION_AUTH: 'true',
        ADMIN_API_TOKEN: ADMIN_TOKEN,
        CORS_ORIGIN: 'http://localhost:5173',
      },
      supabaseAuthClient: null,
      logger: false,
    });
    try {
      const headerOnlyRes = await strictApp.inject({
        method: 'GET',
        url: '/api/v1/applications',
        headers: { 'x-sync-subject-id': '11111111-1111-4111-8111-111111111111' },
      });
      expect(headerOnlyRes.statusCode).toBe(401);
      expect(headerOnlyRes.json().error).toBe('SESSION_AUTH_REQUIRED');

      const regRes = await strictApp.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: {
          email: 'strict.auth.student@ananta-test.in',
          password: 'StrongPassword#2026',
          displayName: 'Strict Auth Student',
        },
      });
      expect(regRes.statusCode).toBe(201);
      const token = (regRes.json() as { token: string }).token;

      const authedRes = await strictApp.inject({
        method: 'GET',
        url: '/api/v1/applications',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(authedRes.statusCode).toBe(200);
    } finally {
      await strictApp.close();
    }
  });

  it('allows Vercel frontend origin https://ananta-ai-xi.vercel.app in production CORS and preflight', async () => {
    const env = loadEnv();
    const prodApp = await createServerApp({
      db,
      env: {
        ...env,
        NODE_ENV: 'production',
        AUTH_SECRET: 'production_stage2_cors_secret_key_min_32_chars_long',
        ADMIN_API_TOKEN: ADMIN_TOKEN,
        CORS_ORIGIN: 'https://ananta-ai-xi.vercel.app/',
        GOOGLE_REDIRECT_URI: 'https://ananta-ai-xi.vercel.app',
      },
      supabaseAuthClient: null,
      logger: false,
    });
    try {
      const preflight = await prodApp.inject({
        method: 'OPTIONS',
        url: '/api/v1/opportunities',
        headers: {
          origin: 'https://ananta-ai-xi.vercel.app',
          'access-control-request-method': 'GET',
          'access-control-request-headers': 'authorization,content-type',
        },
      });
      expect(preflight.statusCode).toBe(204);
      expect(preflight.headers['access-control-allow-origin']).toBe('https://ananta-ai-xi.vercel.app');

      const healthRes = await prodApp.inject({
        method: 'GET',
        url: '/api/v1/health',
        headers: { origin: 'https://ananta-ai-xi.vercel.app' },
      });
      expect(healthRes.statusCode).toBe(200);
      expect(healthRes.headers['access-control-allow-origin']).toBe('https://ananta-ai-xi.vercel.app');
    } finally {
      await prodApp.close();
    }
  });

  it('rejects alg:none, expired, wrong-issuer, wrong-audience JWTs, and forged syncSubjectId while enforcing 401/403 RBAC', async () => {
    const b64u = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const nowSec = Math.floor(Date.now() / 1000);
    const supaUrl = 'https://verify-project.supabase.co';
    let getUserCalls = 0;

    const authSvc = new AuthService(db, 'stage2_jwt_claim_validation_secret_32_chars', {
      supabaseUrl: supaUrl,
    });
    const fakeSupaClient = {
      auth: {
        getUser: async () => {
          getUserCalls += 1;
          return {
            data: {
              user: {
                id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                email: 'claim.user@ananta-test.in',
              },
            },
            error: null,
          };
        },
      },
    };

    const algNoneToken = `${b64u({ alg: 'none', typ: 'JWT' })}.${b64u({
      sub: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      exp: nowSec + 3600,
    })}.sig`;
    const expiredJwt = `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({
      sub: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      iss: `${supaUrl}/auth/v1`,
      aud: 'authenticated',
      exp: nowSec - 60,
    })}.sig`;
    const wrongIssuerJwt = `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({
      sub: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      iss: 'https://attacker.supabase.co/auth/v1',
      aud: 'authenticated',
      exp: nowSec + 3600,
    })}.sig`;
    const wrongAudJwt = `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({
      sub: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      iss: `${supaUrl}/auth/v1`,
      aud: 'service_role',
      exp: nowSec + 3600,
    })}.sig`;
    const validSupaJwt = `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({
      sub: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      iss: `${supaUrl}/auth/v1`,
      aud: 'authenticated',
      exp: nowSec + 3600,
      iat: nowSec,
    })}.sig`;

    expect(await authSvc.verifySupabaseBearer(algNoneToken, fakeSupaClient)).toBeNull();
    expect(await authSvc.verifySupabaseBearer(expiredJwt, fakeSupaClient)).toBeNull();
    expect(await authSvc.verifySupabaseBearer(wrongIssuerJwt, fakeSupaClient)).toBeNull();
    expect(await authSvc.verifySupabaseBearer(wrongAudJwt, fakeSupaClient)).toBeNull();
    expect(getUserCalls).toBe(0);

    const verifiedSupaUser = await authSvc.verifySupabaseBearer(validSupaJwt, fakeSupaClient);
    expect(verifiedSupaUser?.email).toBe('claim.user@ananta-test.in');
    expect(getUserCalls).toBe(1);

    // Local HMAC wrong-signature / tampered payload rejected cleanly
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'forged.subject.student@ananta-test.in',
        password: 'StrongPassword#2026',
        displayName: 'Subject Student',
        acceptedTermsAndPrivacy: true,
      },
    });
    expect(regRes.statusCode).toBe(201);
    const studentToken = (regRes.json() as { token: string }).token;

    const parts = studentToken.split('.');
    const tamperedPayload = b64u({
      ...JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')),
      role: 'admin',
    });
    const forgedRoleJwt = `${parts[0]}.${tamperedPayload}.${parts[2]}`;
    expect(await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${forgedRoleJwt}` },
    }).then((r) => r.statusCode)).toBe(401);

    // Forged syncSubjectId cannot override authenticated student identity
    const otherSubjectId = '99999999-9999-4999-8999-999999999999';
    const forgedConfirmMeta = await app.inject({
      method: 'POST',
      url: '/api/v1/documents/confirm-metadata',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: {
        syncSubjectId: otherSubjectId,
        docType: 'income_certificate',
        mimeType: 'application/pdf',
        byteSize: 1024,
        userConfirmed: true,
      },
    });
    expect(forgedConfirmMeta.statusCode).toBe(403);
    expect(forgedConfirmMeta.json().error).toBe('FORBIDDEN_SUBJECT_ACCESS');

    const forgedTelemetry = await app.inject({
      method: 'POST',
      url: '/api/v1/telemetry/events',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: {
        syncSubjectId: otherSubjectId,
        opportunityId: '00000000-0000-4000-8000-000000000001',
        eventType: 'consent_granted',
      },
    });
    expect(forgedTelemetry.statusCode).toBe(403);
    expect(forgedTelemetry.json().error).toBe('FORBIDDEN_SUBJECT_ACCESS');
  });
});
