import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { MASSIVE_NATIONAL_EXPANSION_SCHEMES } from '../src/seed/catalogMassiveNationalExpansion.js';
import { seedVerifiedScholarships, VERIFIED_SCHOLARSHIP_SEEDS } from '../src/seed/verifiedScholarships.js';

describe('National Scholarship & Government Scheme Database Expansion (Migration 015)', () => {
  let db: SqlDatabase;
  let app: Awaited<ReturnType<typeof createServerApp>>;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    const env = loadEnv({
      ADMIN_API_TOKEN: 'test_admin_expansion_token_32chars',
      AUTH_SECRET: 'test_auth_expansion_secret_32chars',
    });
    app = await createServerApp({ db, env, logger: false });
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
  });

  it('registers 60+ brand-new verified records with unique source keys and verified official URLs', () => {
    expect(MASSIVE_NATIONAL_EXPANSION_SCHEMES.length).toBeGreaterThanOrEqual(60);
    expect(VERIFIED_SCHOLARSHIP_SEEDS.length).toBeGreaterThanOrEqual(370);

    const seenKeys = new Set<string>();
    for (const s of VERIFIED_SCHOLARSHIP_SEEDS) {
      const composite = `${s.sourceId}::${s.externalSourceKey}`;
      expect(seenKeys.has(composite), `Duplicate composite key found: ${composite}`).toBe(false);
      seenKeys.add(composite);
      expect(s.canonicalSourceUrl.startsWith('https://')).toBe(true);
      expect(s.opensAtIso ?? null).toBeNull();
      expect(s.deadlineAtIso ?? null).toBeNull();
    }
  });

  it('expands Agricultural, Business/Entrepreneurship, University, State Welfare, Skilling & PhD coverage cleanly', async () => {
    const catRes = await db.query<{ category: string; cnt: string }>(
      `SELECT category, COUNT(*)::text AS cnt
       FROM opportunities
       WHERE verification_status = 'officially_verified' AND archived_duplicate_of IS NULL
       GROUP BY category`,
    );
    const counts = new Map(catRes.rows.map((r) => [r.category, Number(r.cnt)]));

    expect(counts.get('agricultural_scheme') ?? 0).toBeGreaterThanOrEqual(12);
    expect(counts.get('business_grant') ?? 0).toBeGreaterThanOrEqual(5);
    expect(counts.get('entrepreneurship') ?? 0).toBeGreaterThanOrEqual(7);
    expect(counts.get('scholarship') ?? 0).toBeGreaterThanOrEqual(160);
    expect(counts.get('government_scheme') ?? 0).toBeGreaterThanOrEqual(25);
    expect(counts.get('private_scholarship') ?? 0).toBeGreaterThanOrEqual(35);
    expect(counts.get('financial_assistance') ?? 0).toBeGreaterThanOrEqual(14);
    expect((counts.get('skill_development') ?? 0) + (counts.get('training_programme') ?? 0)).toBeGreaterThanOrEqual(18);

    const uniRes = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM opportunities
       WHERE source_id = 'university_scholarship_pages' AND verification_status = 'officially_verified'`,
    );
    expect(Number(uniRes.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(18);
  });

  it('serves full >370 verified catalog cleanly via /api/v1/opportunities?limit=600 and filters categories', async () => {
    const allRes = await app.inject({
      method: 'GET',
      url: '/api/v1/opportunities?limit=600',
    });
    expect(allRes.statusCode).toBe(200);
    const body = allRes.json() as { items: Array<{ id: string; category: string }>; total: number };
    expect(body.total).toBeGreaterThanOrEqual(370);
    expect(body.items.length).toBeGreaterThanOrEqual(370);

    const agriRes = await app.inject({
      method: 'GET',
      url: '/api/v1/opportunities?category=agricultural_scheme&limit=100',
    });
    expect(agriRes.statusCode).toBe(200);
    const agriBody = agriRes.json() as { items: Array<{ category: string; title: string }>; total: number };
    expect(agriBody.total).toBeGreaterThanOrEqual(12);
    expect(agriBody.items.some((x) => x.title.includes('PM-KISAN'))).toBe(true);

    const startupRes = await app.inject({
      method: 'GET',
      url: '/api/v1/opportunities?category=entrepreneurship&limit=100',
    });
    expect(startupRes.statusCode).toBe(200);
    const startupBody = startupRes.json() as { items: Array<{ title: string }>; total: number };
    expect(startupBody.total).toBeGreaterThanOrEqual(7);
    expect(startupBody.items.some((x) => x.title.includes('Seed Fund'))).toBe(true);
  });
});
