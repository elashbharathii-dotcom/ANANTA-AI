import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, withDbRetry, type SqlDatabase } from '../src/db/database.js';
import { seedVerifiedScholarships, VERIFIED_SCHOLARSHIP_SEEDS } from '../src/seed/verifiedScholarships.js';

const STUDENT_A = '11111111-1111-4111-8111-111111111111';
const STUDENT_B = '22222222-2222-4222-8222-222222222222';

describe('Production Upgrade: Migration 012, Supabase RLS Isolation, 250+ Catalog, 7 Agents & Reliability', () => {
  let db: SqlDatabase;
  let app: Awaited<ReturnType<typeof createServerApp>>;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    const env = loadEnv({
      ADMIN_API_TOKEN: 'test_admin_prod_upgrade_16c',
      AUTH_SECRET: 'test_auth_prod_upgrade_16c',
    });
    app = await createServerApp({ db, env, logger: false });
  });

  afterAll(async () => {
    await app.close();
    await db.close();
  });

  it('applies migration 014, expands national catalog >= 300 schemes (with internships, fellowships & education loans), and reports honest DB health', async () => {
    expect(VERIFIED_SCHOLARSHIP_SEEDS.length).toBeGreaterThanOrEqual(300);

    const healthRes = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(healthRes.statusCode).toBe(200);
    const health = healthRes.json();
    expect(health.status).toBe('ok');
    expect(health.migrationsApplied).toBeGreaterThanOrEqual(14);
    expect(health.rlsPoliciesCount).toBeGreaterThanOrEqual(30);
    expect(health.supabaseConfigured).toBe(false);
    expect(health.geminiConfigured).toBe(false);
    expect(health.catalogCount).toBeGreaterThanOrEqual(300);
    expect(health.catalogVerifiedCount).toBeGreaterThanOrEqual(300);

    const oppRes = await app.inject({ method: 'GET', url: '/api/v1/opportunities?limit=1000' });
    expect(oppRes.statusCode).toBe(200);
    const body = oppRes.json();
    expect(body.total).toBeGreaterThanOrEqual(300);
    expect(body.items.some((o: { title: string }) => o.title.includes('PM-Vidyalaxmi'))).toBe(true);
    expect(body.items.some((o: { title: string }) => o.title.includes('TULIP'))).toBe(true);
  });

  it('enforces PostgreSQL Row Level Security isolating student profiles, doc metadata, assessments & rejected records', async () => {
    const oppRow = (await db.query<{ id: string }>(`SELECT id FROM opportunities WHERE verification_status = 'officially_verified' LIMIT 1`)).rows[0]!;

    // Seed private student rows for Student A & Student B as table owner / service role
    await db.query(
      `INSERT INTO student_profiles (sync_subject_id, state_code, domicile_state, annual_household_income_inr, education_level, gender, consent_granted)
       VALUES ($1, 'IN-TN', 'IN-TN', 180000, 'undergraduate', 'female', TRUE),
              ($2, 'IN-MH', 'IN-MH', 350000, 'postgraduate', 'male', TRUE)`,
      [STUDENT_A, STUDENT_B],
    );
    await db.query(
      `INSERT INTO student_document_metadata (sync_subject_id, doc_type, mime_type, byte_size, verified)
       VALUES ($1, 'income_certificate', 'application/pdf', 12040, TRUE),
              ($2, 'caste_certificate', 'application/pdf', 18200, TRUE)`,
      [STUDENT_A, STUDENT_B],
    );
    await db.query(
      `INSERT INTO eligibility_assessments (sync_subject_id, opportunity_id, eligibility_status)
       VALUES ($1, $3, 'eligible'), ($2, $3, 'possibly_eligible')`,
      [STUDENT_A, STUDENT_B, oppRow.id],
    );
    await db.query(
      `INSERT INTO user_applications (sync_subject_id, opportunity_id, stage)
       VALUES ($1, $3, 'ready_to_apply'), ($2, $3, 'submitted')`,
      [STUDENT_A, STUDENT_B, oppRow.id],
    );
    // Insert one rejected opportunity that must remain hidden under anon/student RLS
    await db.query(
      `INSERT INTO opportunities (
         external_source_key, source_id, title, provider, sector, category, region_code,
         geographic_scope_type, who_can_apply, summary, benefit_summary, canonical_source_url,
         verification_status, provenance, dedupe_fingerprint, content_hash
       ) VALUES (
         'rejected_rls_probe', 'nsp_india', 'Rejected Internal Record', 'Test', 'government', 'scholarship',
         'IN', 'national', '{"en":"None"}'::jsonb, 'Internal', 'None', 'https://scholarships.gov.in/rejected',
         'rejected', '{}'::jsonb, 'fp_rej_probe', 'hash_rej_probe'
       )`,
    );

    // 1. Authenticated Student A sees ONLY Student A rows across all private tables & non-rejected opportunities
    await db.withRlsContext({ role: 'authenticated', syncSubjectId: STUDENT_A }, async (tx) => {
      await tx.exec('SET LOCAL ROLE ananta_authenticated');

      const profiles = await tx.query<{ sync_subject_id: string }>('SELECT sync_subject_id FROM student_profiles');
      expect(profiles.rows.map((r) => r.sync_subject_id)).toEqual([STUDENT_A]);

      const docs = await tx.query<{ sync_subject_id: string; doc_type: string }>('SELECT sync_subject_id, doc_type FROM student_document_metadata');
      expect(docs.rows.map((r) => r.sync_subject_id)).toEqual([STUDENT_A]);

      const apps = await tx.query<{ sync_subject_id: string }>('SELECT sync_subject_id FROM user_applications');
      expect(apps.rows.map((r) => r.sync_subject_id)).toEqual([STUDENT_A]);

      // Cross-student mutation blocked silently by RLS
      const crossUpdate = await tx.query(
        `UPDATE student_profiles SET annual_household_income_inr = 1 WHERE sync_subject_id = $1`,
        [STUDENT_B],
      );
      expect(crossUpdate.rowCount).toBe(0);

      // Rejected record hidden under authenticated student RLS
      const rejRead = await tx.query(`SELECT id FROM opportunities WHERE external_source_key = 'rejected_rls_probe'`);
      expect(rejRead.rows.length).toBe(0);
    });

    // 2. Unauthenticated anon role sees verified opportunities ONLY and ZERO private tables
    await db.withRlsContext({ role: 'anon' }, async (tx) => {
      await tx.exec('SET LOCAL ROLE ananta_anon');

      const pubOpps = await tx.query<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM opportunities');
      expect(Number(pubOpps.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(250);

      const rejRead = await tx.query(`SELECT id FROM opportunities WHERE external_source_key = 'rejected_rls_probe'`);
      expect(rejRead.rows.length).toBe(0);

      await expect(tx.query('SELECT * FROM student_profiles')).rejects.toThrow();
      await expect(tx.query('SELECT * FROM student_document_metadata')).rejects.toThrow();
      await expect(tx.query('SELECT * FROM user_applications')).rejects.toThrow();
    });

    // 3. Verify EVERY application table in public schema (except schema_migrations) has RLS enabled
    const unprotectedTables = await db.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables
       WHERE schemaname = 'public'
         AND tablename <> 'schema_migrations'
         AND rowsecurity = FALSE`,
    );
    expect(unprotectedTables.rows.map((r) => r.tablename)).toEqual([]);

    // 4. Verify Supabase PostgREST JSON claim context (request.jwt.claims) isolates universal_sessions cleanly
    const sessA = 'aaaaaaaa-1111-4111-8111-111111111111';
    const sessB = 'bbbbbbbb-2222-4222-8222-222222222222';
    await db.query(
      `INSERT INTO universal_sessions (session_id, sync_subject_id, detected_intent, detected_domain, user_goal)
       VALUES ($1, $3, 'scholarship_search', 'education', 'Goal A'),
              ($2, $4, 'scholarship_search', 'education', 'Goal B')`,
      [sessA, sessB, STUDENT_A, STUDENT_B],
    );
    await db.transaction(async (tx) => {
      await tx.query(
        `SELECT set_config('request.jwt.claims', $1, true)`,
        [JSON.stringify({ sub: STUDENT_A, role: 'authenticated' })],
      );
      await tx.exec('SET LOCAL ROLE ananta_authenticated');
      const visibleSessions = await tx.query<{ session_id: string }>('SELECT session_id FROM universal_sessions');
      expect(visibleSessions.rows.map((r) => r.session_id)).toEqual([sessA]);
    });
  });

  it('retries transient DB failures safely via withDbRetry and rejects non-transient errors immediately', async () => {
    let attempts = 0;
    const recovered = await withDbRetry(
      async () => {
        attempts += 1;
        if (attempts < 2) {
          const err = new Error('transient connection reset') as Error & { code?: string };
          err.code = 'ECONNRESET';
          throw err;
        }
        return 'ok';
      },
      { maxRetries: 2, baseDelayMs: 5 },
    );
    expect(recovered).toBe('ok');
    expect(attempts).toBe(2);

    let permanentAttempts = 0;
    await expect(
      withDbRetry(
        async () => {
          permanentAttempts += 1;
          throw new Error('syntax error');
        },
        { maxRetries: 2, baseDelayMs: 5 },
      ),
    ).rejects.toThrow('syntax error');
    expect(permanentAttempts).toBe(1);
  });

  it('exposes and executes all 7 named production agents cleanly with deterministic matching and activity audit', async () => {
    const archRes = await app.inject({ method: 'GET', url: '/api/v1/agents/architecture' });
    expect(archRes.statusCode).toBe(200);
    const arch = archRes.json();
    expect(arch.totalAgents).toBe(7);
    expect(arch.agents.map((a: { agentName: string }) => a.agentName)).toEqual([
      'ScholarshipDiscoveryAgent',
      'EligibilityMatchingAgent',
      'DeadlineMonitoringAgent',
      'DocumentIntelligenceAgent',
      'GeminiReasoningAgent',
      'SourceVerificationAgent',
      'ApplicationAssistanceAgent',
    ]);

    const pipeRes = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/pipeline',
      payload: {
        query: 'I am a Tamil Nadu girl student pursuing B.E. Computer Science with Rs 2 lakh annual income',
        availableDocTypes: ['income_certificate', 'domicile_certificate'],
        userAuthorized: false,
      },
    });
    expect(pipeRes.statusCode).toBe(200);
    const pipe = pipeRes.json();
    expect(pipe.agentsExecuted).toHaveLength(7);
    expect(pipe.reasoning.geminiConfigured).toBe(false);
    expect(pipe.reasoning.geminiUsed).toBe(false);
    expect(pipe.eligibleCount).toBeGreaterThan(0);
    expect(pipe.checklistResult?.persisted).toBe(false);

    const acts = await db.query<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM agent_activities`);
    expect(Number(acts.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(7);
  });
});
