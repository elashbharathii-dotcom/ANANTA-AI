import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { checkDatabaseHealth, createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

describe('Stage 1 — Complete 19-Module Schema, Minor Safeguards, RLS & Test-Account CRUD', () => {
  let db!: SqlDatabase;
  let app!: Awaited<ReturnType<typeof createServerApp>>;

  beforeAll(async () => {
    const env = loadEnv();
    db = await createDatabase({ pgliteDataDir: 'memory://' });
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    app = await createServerApp({
      db,
      env: {
        ...env,
        ADMIN_API_TOKEN: 'stage1_test_admin_secret_token_2026',
      },
      supabaseAuthClient: null,
      logger: false,
    });
  });

  afterAll(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  it('verifies all 19 Stage 1 modules, 100% public-table RLS coverage, and migration 018', async () => {
    const migRes = await db.query<{ version: string }>(
      `SELECT version FROM schema_migrations WHERE version LIKE '018%'`,
    );
    expect(migRes.rows.length).toBe(1);

    const health = await checkDatabaseHealth(db);
    expect(health.ok).toBe(true);
    expect(health.requiredModulesTotal).toBe(19);
    expect(health.requiredModulesPresent).toBe(19);
    expect(health.missingModules).toEqual([]);
    expect(health.rlsEnabledTablesCount).toBeGreaterThanOrEqual(41);
    expect(health.rlsPoliciesCount).toBeGreaterThanOrEqual(50);

    // Every regular table in public schema must have RLS enabled (no exposed unprotected tables)
    const unprotected = await db.query<{ relname: string }>(
      `SELECT c.relname
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity = FALSE`,
    );
    expect(unprotected.rows).toEqual([]);

    const supaHealthRes = await app.inject({ method: 'GET', url: '/api/v1/health/supabase' });
    expect(supaHealthRes.statusCode).toBe(200);
    const supaBody = supaHealthRes.json();
    expect(supaBody.requiredModulesTotal).toBe(19);
    expect(supaBody.requiredModulesPresent).toBe(19);
    expect(supaBody.missingModules).toEqual([]);
  });

  it('projects verified government_schemes, private_scholarships, eligibility_rules, and sources', async () => {
    const [govRes, privRes, rulesRes, docsRes, srcRes, verRes] = await Promise.all([
      db.query<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM government_schemes'),
      db.query<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM private_scholarships'),
      db.query<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM eligibility_rules'),
      db.query<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM required_documents'),
      db.query<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM opportunity_sources'),
      db.query<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM verification_history'),
    ]);

    expect(Number(govRes.rows[0]?.cnt ?? 0)).toBeGreaterThan(0);
    expect(Number(privRes.rows[0]?.cnt ?? 0)).toBeGreaterThan(0);
    expect(Number(rulesRes.rows[0]?.cnt ?? 0)).toBeGreaterThan(0);
    expect(Number(docsRes.rows[0]?.cnt ?? 0)).toBeGreaterThan(0);
    expect(Number(srcRes.rows[0]?.cnt ?? 0)).toBeGreaterThan(0);
    expect(Number(verRes.rows[0]?.cnt ?? 0)).toBeGreaterThan(0);
  });

  it('enforces underage guardian consent safeguards and runs full CRUD + RLS isolation across two test accounts', async () => {
    // 1. Register two distinct student accounts
    const regA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'minor.student.a@ananta-test.in',
        password: 'StrongPassword#2026A',
        displayName: 'Kavya Minor Test',
      },
    });
    expect(regA.statusCode).toBe(201);
    const studentA = regA.json() as {
      token: string;
      user: { userId: string; syncSubjectId: string; email: string };
    };

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'adult.student.b@ananta-test.in',
        password: 'StrongPassword#2026B',
        displayName: 'Arjun Test B',
      },
    });
    expect(regB.statusCode).toBe(201);
    const studentB = regB.json() as {
      token: string;
      user: { userId: string; syncSubjectId: string; email: string };
    };

    // 2. Underage safeguard: age 16 submitting sensitive family income without guardianConsentGranted -> 403
    const blockedMinor = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${studentA.token}` },
      payload: {
        step: 3,
        markComplete: true,
        consentGranted: true,
        guardianConsentGranted: false,
        age: 16,
        stateCode: 'TN',
        educationLevel: 'class_11_12',
        annualHouseholdIncomeInr: 180000,
        familyMembersCount: 4,
        socialCategory: 'OBC',
      },
    });
    expect(blockedMinor.statusCode).toBe(403);
    expect(blockedMinor.json().error).toBe('GUARDIAN_CONSENT_REQUIRED');

    // 3. Underage onboarding WITH guardianConsentGranted -> 200 and normalized views populated
    const allowedMinor = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${studentA.token}` },
      payload: {
        step: 5,
        markComplete: true,
        consentGranted: true,
        guardianConsentGranted: true,
        guardianRelation: 'parent',
        guardianOccupation: 'Teacher',
        familyMembersCount: 4,
        age: 16,
        stateCode: 'TN',
        district: 'Chennai',
        educationLevel: 'class_11_12',
        courseType: 'school_higher_secondary',
        institutionName: 'Govt Higher Secondary School Chennai',
        academicScorePercent: 91.5,
        annualHouseholdIncomeInr: 180000,
        familyIncomeRange: '1L_2.5L',
        socialCategory: 'OBC',
      },
    });
    expect(allowedMinor.statusCode).toBe(200);
    expect(allowedMinor.json().isMinor).toBe(true);
    expect(allowedMinor.json().guardianConsentGranted).toBe(true);

    // Verify normalized student_education_details & student_family_details relational views
    const [eduRow, famRow] = await Promise.all([
      db.query<{ education_level: string; academic_score_percent: string | number }>(
        `SELECT education_level, academic_score_percent FROM student_education_details WHERE sync_subject_id = $1`,
        [studentA.user.syncSubjectId],
      ),
      db.query<{ is_minor: boolean; guardian_consent_granted: boolean; guardian_relation: string; family_members_count: number }>(
        `SELECT is_minor, guardian_consent_granted, guardian_relation, family_members_count FROM student_family_details WHERE sync_subject_id = $1`,
        [studentA.user.syncSubjectId],
      ),
    ]);
    expect(eduRow.rows[0]?.education_level).toBe('class_11_12');
    expect(Number(eduRow.rows[0]?.academic_score_percent)).toBe(91.5);
    expect(famRow.rows[0]?.is_minor).toBe(true);
    expect(famRow.rows[0]?.guardian_consent_granted).toBe(true);
    expect(famRow.rows[0]?.guardian_relation).toBe('parent');
    expect(famRow.rows[0]?.family_members_count).toBe(4);

    // Verify GET profile returns guardian fields
    const profRes = await app.inject({
      method: 'GET',
      url: '/api/v1/student/profile',
      headers: { authorization: `Bearer ${studentA.token}` },
    });
    expect(profRes.statusCode).toBe(200);
    expect(profRes.json().profile.isMinor).toBe(true);
    expect(profRes.json().profile.guardianConsentGranted).toBe(true);
    expect(profRes.json().profile.familyMembersCount).toBe(4);

    // 4. Pick a verified opportunity ID from the catalog
    const oppRes = await db.query<{ id: string }>(
      `SELECT id FROM v_verified_opportunities_public WHERE verification_status = 'officially_verified' LIMIT 1`,
    );
    const oppId = oppRes.rows[0]!.id;

    // 5. Saved Opportunities CRUD for Student A
    const saveCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/student/saved-opportunities',
      headers: { authorization: `Bearer ${studentA.token}` },
      payload: { opportunityId: oppId },
    });
    expect(saveCreate.statusCode).toBe(201);

    const saveListA = await app.inject({
      method: 'GET',
      url: '/api/v1/student/saved-opportunities',
      headers: { authorization: `Bearer ${studentA.token}` },
    });
    expect(saveListA.statusCode).toBe(200);
    expect(saveListA.json().items.length).toBe(1);
    expect(saveListA.json().items[0].opportunityId).toBe(oppId);

    // Student B must NOT see Student A's saved opportunities
    const saveListB = await app.inject({
      method: 'GET',
      url: '/api/v1/student/saved-opportunities',
      headers: { authorization: `Bearer ${studentB.token}` },
    });
    expect(saveListB.statusCode).toBe(200);
    expect(saveListB.json().items.length).toBe(0);

    // Student B attempting to pass Student A's syncSubjectId must get 403
    const crossTenantForbidden = await app.inject({
      method: 'GET',
      url: `/api/v1/student/saved-opportunities?syncSubjectId=${studentA.user.syncSubjectId}`,
      headers: { authorization: `Bearer ${studentB.token}` },
    });
    expect(crossTenantForbidden.statusCode).toBe(403);

    // Delete saved opportunity for Student A
    const saveDel = await app.inject({
      method: 'DELETE',
      url: `/api/v1/student/saved-opportunities/${oppId}`,
      headers: { authorization: `Bearer ${studentA.token}` },
    });
    expect(saveDel.statusCode).toBe(200);
    expect(saveDel.json().deleted).toBe(true);

    // 6. Applications CREATE -> UPDATE -> READ HISTORY -> DELETE for Student A
    const appCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/student/applications',
      headers: { authorization: `Bearer ${studentA.token}` },
      payload: {
        opportunityId: oppId,
        stage: 'gathering_documents',
        portalStatus: 'drafting',
        cycleLabel: '2026-27',
        notes: 'Initial application draft created',
      },
    });
    expect(appCreate.statusCode).toBe(201);
    const createdApp = appCreate.json() as { applicationId: string; stage: string; portalStatus: string };
    expect(createdApp.applicationId).toMatch(/^[0-9a-f-]{36}$/);

    const appUpdate = await app.inject({
      method: 'PATCH',
      url: `/api/v1/student/applications/${createdApp.applicationId}`,
      headers: { authorization: `Bearer ${studentA.token}` },
      payload: {
        portalStatus: 'institute_verification',
        notes: 'Submitted bonafide certificate to nodal officer',
      },
    });
    expect(appUpdate.statusCode).toBe(200);
    expect(appUpdate.json().portalStatus).toBe('institute_verification');

    const histRes = await app.inject({
      method: 'GET',
      url: `/api/v1/student/applications/${createdApp.applicationId}/history`,
      headers: { authorization: `Bearer ${studentA.token}` },
    });
    expect(histRes.statusCode).toBe(200);
    const histBody = histRes.json() as {
      history: Array<{ previousPortalStatus: string | null; newPortalStatus: string; actorType: string }>;
    };
    expect(histBody.history.length).toBeGreaterThanOrEqual(2);
    expect(histBody.history.some((h) => h.newPortalStatus === 'drafting')).toBe(true);
    expect(
      histBody.history.some(
        (h) => h.previousPortalStatus === 'drafting' && h.newPortalStatus === 'institute_verification',
      ),
    ).toBe(true);

    // Cross-user isolation on PostgreSQL RLS directly (SET LOCAL ROLE ananta_authenticated)
    await db.withRlsContext(
      { role: 'authenticated', syncSubjectId: studentB.user.syncSubjectId, userId: studentB.user.userId },
      async (tx) => {
        await tx.exec('SET LOCAL ROLE ananta_authenticated');
        const leakedApps = await tx.query<{ application_id: string }>('SELECT application_id FROM user_applications');
        expect(leakedApps.rows).toEqual([]);
        const leakedHistory = await tx.query<{ history_id: string }>(
          'SELECT history_id FROM application_status_history',
        );
        expect(leakedHistory.rows).toEqual([]);
        const leakedProfiles = await tx.query<{ sync_subject_id: string }>(
          `SELECT sync_subject_id FROM student_profiles WHERE sync_subject_id = '${studentA.user.syncSubjectId}'`,
        );
        expect(leakedProfiles.rows).toEqual([]);
      },
    );

    // Owner delete
    const appDel = await app.inject({
      method: 'DELETE',
      url: `/api/v1/student/applications/${createdApp.applicationId}`,
      headers: { authorization: `Bearer ${studentA.token}` },
    });
    expect(appDel.statusCode).toBe(200);
    expect(appDel.json().deleted).toBe(true);

    const listAfterDel = await app.inject({
      method: 'GET',
      url: '/api/v1/student/applications',
      headers: { authorization: `Bearer ${studentA.token}` },
    });
    expect(listAfterDel.statusCode).toBe(200);
    expect(listAfterDel.json().items).toEqual([]);
  });
});
