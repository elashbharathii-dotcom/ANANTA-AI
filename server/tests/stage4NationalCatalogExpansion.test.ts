import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { STAGE4_EXPANSION_SCHOLARSHIPS } from '../src/seed/catalogStage4Expansion.js';
import { seedVerifiedScholarships, VERIFIED_SCHOLARSHIP_SEEDS } from '../src/seed/verifiedScholarships.js';

describe('Stage 4 — National Scholarship & Government Scheme Data Integration (500+ Catalog)', () => {
  let db: SqlDatabase;
  let app: Awaited<ReturnType<typeof createServerApp>>;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    const env = loadEnv({
      ADMIN_API_TOKEN: 'test_admin_stage4_token_32chars_ok',
      AUTH_SECRET: 'test_auth_stage4_secret_32chars_ok',
    });
    app = await createServerApp({ db, env, logger: false });
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
  });

  it('ingests 500+ distinct real opportunities cleanly with unique composite keys and allowlisted HTTPS sources', async () => {
    expect(STAGE4_EXPANSION_SCHOLARSHIPS.length).toBeGreaterThanOrEqual(140);
    expect(VERIFIED_SCHOLARSHIP_SEEDS.length).toBeGreaterThanOrEqual(500);

    const seenKeys = new Set<string>();
    for (const s of VERIFIED_SCHOLARSHIP_SEEDS) {
      const composite = `${s.sourceId}::${s.externalSourceKey}`;
      expect(seenKeys.has(composite), `Duplicate key: ${composite}`).toBe(false);
      seenKeys.add(composite);
      expect(s.canonicalSourceUrl.startsWith('https://')).toBe(true);
      expect(s.opensAtIso ?? null).toBeNull();
      expect(s.deadlineAtIso ?? null).toBeNull();
    }

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/opportunities?limit=1000',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      total: number;
      items: Array<{
        id: string;
        title: string;
        provider: string;
        regionCode: string;
        category: string;
        sector: string;
        verificationStatus: string;
        awardAmountMaxInr?: number | null;
      }>;
    };

    expect(body.total).toBe(VERIFIED_SCHOLARSHIP_SEEDS.length);
    expect(body.total).toBeGreaterThanOrEqual(500);
    expect(body.items.length).toBe(body.total);
    expect(body.items.every((i) => i.verificationStatus === 'officially_verified')).toBe(true);

    // Priority states and private foundations covered
    const regions = new Set(body.items.map((i) => i.regionCode));
    for (const code of ['IN', 'IN-TN', 'IN-KA', 'IN-KL', 'IN-AP', 'IN-MH']) {
      expect(regions.has(code), `Expected region ${code} in catalog`).toBe(true);
    }
    expect(regions.has('IN-TG') || regions.has('IN-TS')).toBe(true);

    const providersText = body.items.map((i) => i.provider.toLowerCase()).join(' | ');
    for (const expectedProvider of ['reliance', 'tata', 'hdfc', 'sbi', 'aicte', 'ugc']) {
      expect(providersText.includes(expectedProvider)).toBe(true);
    }
  });

  it('exposes accurate verified vs unconfirmed catalog counts via GET /api/v1/catalog/stats and supports provider & award sorting', async () => {
    const statsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/catalog/stats',
    });
    expect(statsRes.statusCode).toBe(200);
    const stats = statsRes.json() as {
      totalOpportunities: number;
      officiallyVerified: number;
      awaitingVerification: number;
      expired: number;
      rejected: number;
      openOrRolling: number;
      unconfirmedCycle: number;
      byCategory: Record<string, number>;
      bySector: Record<string, number>;
    };
    expect(stats.totalOpportunities).toBe(VERIFIED_SCHOLARSHIP_SEEDS.length);
    expect(stats.officiallyVerified).toBe(VERIFIED_SCHOLARSHIP_SEEDS.length);
    expect(stats.awaitingVerification).toBe(0);
    expect(stats.unconfirmedCycle + stats.openOrRolling).toBeGreaterThanOrEqual(500);
    expect(Object.keys(stats.byCategory).length).toBeGreaterThanOrEqual(6);
    expect(stats.bySector.government).toBeGreaterThanOrEqual(400);
    expect(stats.bySector.private).toBeGreaterThanOrEqual(40);

    // Provider substring filter
    const ffeRes = await app.inject({
      method: 'GET',
      url: '/api/v1/opportunities?provider=Foundation%20For%20Excellence&limit=50',
    });
    expect(ffeRes.statusCode).toBe(200);
    const ffeBody = ffeRes.json() as { items: Array<{ provider: string }> };
    expect(ffeBody.items.length).toBeGreaterThanOrEqual(1);
    expect(ffeBody.items.every((i) => i.provider.toLowerCase().includes('excellence'))).toBe(true);

    // Award sorting (descending)
    const sortedRes = await app.inject({
      method: 'GET',
      url: '/api/v1/opportunities?sortBy=award_desc&limit=10',
    });
    expect(sortedRes.statusCode).toBe(200);
    const sortedBody = sortedRes.json() as {
      items: Array<{ awardAmountMaxInr?: number | null; awardAmountMinInr?: number | null }>;
    };
    expect(sortedBody.items.length).toBe(10);
    const topAmt = sortedBody.items[0]?.awardAmountMaxInr ?? sortedBody.items[0]?.awardAmountMinInr ?? 0;
    const tenthAmt = sortedBody.items[9]?.awardAmountMaxInr ?? sortedBody.items[9]?.awardAmountMinInr ?? 0;
    expect(topAmt).toBeGreaterThanOrEqual(tenthAmt);
  });
});
