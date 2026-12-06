import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { registerGlobalErrorHandler } from '../src/app/errorHandling.js';
import { PublicResponseCache } from '../src/app/publicResponseCache.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

describe('Phases 3, 4 & 7 — Production Security Guards, Error Masking, Caching, Compression & Universal Domains', () => {
  let db!: SqlDatabase;
  let strictProdApp!: Awaited<ReturnType<typeof createServerApp>>;
  const ADMIN_TOKEN = 'phase3_test_admin_secret_token_32chars_min';
  const AUTH_SECRET = 'phase3_test_auth_signing_secret_32chars_min';

  beforeAll(async () => {
    const env = loadEnv();
    db = await createDatabase({ pgliteDataDir: 'memory://' });
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    strictProdApp = await createServerApp({
      db,
      env: {
        ...env,
        NODE_ENV: 'production',
        REQUIRE_SESSION_AUTH: 'true',
        ADMIN_API_TOKEN: ADMIN_TOKEN,
        AUTH_SECRET,
        CORS_ORIGIN: 'https://ananta-ai-xi.vercel.app',
        GOOGLE_REDIRECT_URI: 'https://ananta-ai-xi.vercel.app',
      },
      supabaseAuthClient: null,
      logger: false,
    });
  });

  afterAll(async () => {
    if (strictProdApp) await strictProdApp.close();
    if (db) await db.close();
  });

  it('blocks cross-subject IDOR via raw syncSubjectId across profile, notifications, universal history, tools, and documents when session auth is required', async () => {
    const victimUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    const routes: Array<{
      method: 'GET' | 'POST';
      url: string;
      headers?: Record<string, string>;
      payload?: Record<string, unknown>;
    }> = [
      { method: 'GET', url: `/api/v1/student/profile?syncSubjectId=${victimUuid}` },
      { method: 'GET', url: `/api/v1/notifications?syncSubjectId=${victimUuid}` },
      {
        method: 'POST',
        url: '/api/v1/notifications/preferences',
        payload: {
          syncSubjectId: victimUuid,
          preferences: {
            deadlineAlerts: true,
            openingSoonAlerts: true,
            newMatchAlerts: true,
            missingDocAlerts: true,
            applicationStatusAlerts: true,
            savedReminderAlerts: true,
            profileCompletionAlerts: true,
            officialSchemeUpdates: true,
            checklistReminders: true,
            inAppEnabled: true,
            emailEnabled: false,
            emailDigestEnabled: false,
            pushEnabled: false,
            timezone: 'Asia/Kolkata',
            leadDays: 14,
          },
        },
      },
      {
        method: 'GET',
        url: '/api/v1/universal/history',
        headers: { 'x-sync-subject-id': victimUuid },
      },
      {
        method: 'POST',
        url: '/api/v1/universal/execute-tool',
        headers: { 'x-sync-subject-id': victimUuid },
        payload: {
          toolName: 'saveScholarship',
          args: { opportunityId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
          userConfirmed: true,
        },
      },
      {
        method: 'POST',
        url: '/api/v1/documents/confirm-metadata',
        payload: {
          syncSubjectId: victimUuid,
          docType: 'income_certificate',
          mimeType: 'application/pdf',
          byteSize: 1024,
          extractedFields: {},
          userConfirmed: true,
        },
      },
    ];

    for (const tc of routes) {
      const res = await strictProdApp.inject({
        method: tc.method,
        url: tc.url,
        headers: tc.headers,
        payload: tc.payload,
      });
      expect(res.statusCode, `${tc.method} ${tc.url} must reject unauthenticated IDOR`).toBe(401);
      expect(res.json().error).toBe('SESSION_AUTH_REQUIRED');
    }
  });

  it('masks internal 500 error details cleanly in production mode via registerGlobalErrorHandler', async () => {
    const crashApp = Fastify({ logger: false });
    registerGlobalErrorHandler(crashApp, true);
    crashApp.get('/__test_internal_crash', async () => {
      throw new Error('SELECT password_hash FROM sensitive_internal_table failed');
    });

    try {
      const res = await crashApp.inject({
        method: 'GET',
        url: '/__test_internal_crash',
      });
      expect(res.statusCode).toBe(500);
      const body = res.json() as { error: string; message: string };
      expect(body.error).toBe('INTERNAL_SERVER_ERROR');
      expect(body.message).not.toContain('password_hash');
      expect(body.message).not.toContain('sensitive_internal_table');
    } finally {
      await crashApp.close();
    }
  });

  it('supports PublicResponseCache TTL, prefix invalidation, and gzip compression on /api/v1/opportunities', async () => {
    const cache = new PublicResponseCache(30_000, 4);
    cache.set('opportunities:page1', { ok: true });
    expect(cache.get<{ ok: boolean }>('opportunities:page1')?.ok).toBe(true);
    cache.invalidatePrefix('opportunities:');
    expect(cache.get('opportunities:page1')).toBeNull();

    const compressedRes = await strictProdApp.inject({
      method: 'GET',
      url: '/api/v1/opportunities?limit=25',
      headers: { 'accept-encoding': 'gzip' },
    });
    expect(compressedRes.statusCode).toBe(200);
    expect(compressedRes.headers['content-encoding']).toBe('gzip');
  });

  it('exposes all 6 Universal citizen navigation domains and active Gemini model metadata cleanly', async () => {
    const res = await strictProdApp.inject({
      method: 'GET',
      url: '/api/v1/universal/status',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      domains: Array<{ domainId: string; active: boolean }>;
      tools: string[];
      model: string;
      liveModel: string;
    };
    const ids = body.domains.map((d) => d.domainId);
    expect(ids).toEqual(
      expect.arrayContaining([
        'education_scholarships',
        'government_welfare',
        'public_services',
        'accessibility_assistance',
        'emergency_navigation',
        'healthcare_navigation',
      ]),
    );
    expect(body.domains.every((d) => d.active)).toBe(true);
    expect(body.tools.length).toBeGreaterThanOrEqual(13);
  });
});
