import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { exportLogicalBackup, verifyLogicalBackupFile } from '../src/db/backupRestoreCli.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { MockAuthorizedScholarshipApi } from '../src/execution/adapters.js';
import { OpportunityRepository } from '../src/repositories/opportunityRepository.js';
import { seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

const ADMIN_TOKEN = 'stage10_admin_token_at_least_32_characters_long_secure';
const AUTH_SECRET = 'stage10_auth_signing_secret_at_least_32_characters_long';

describe('Stage 10 — Production Launch Readiness, E2E Student Journey, RLS, Caching & Backup Verification', () => {
  let db: SqlDatabase;
  let repo: OpportunityRepository;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    repo = new OpportunityRepository(db);
  });

  afterAll(async () => {
    await db.close();
  });

  it('verifies all 27 migrations, 100% RLS coverage, security headers, production readiness probe, backup integrity, and complete student acceptance journey', async () => {
    // 1. Verify RLS enabled across every single table in public schema
    const rlsRes = await db.query<{ tablename: string; rowsecurity: boolean }>(
      `SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public'`,
    );
    const nonRls = rlsRes.rows.filter((r) => !r.rowsecurity).map((r) => r.tablename);
    expect(nonRls).toEqual([]);
    expect(rlsRes.rows.length).toBeGreaterThanOrEqual(45);

    // Seed an official_api test scheme for full acceptance E2E execution
    const futureDeadline = new Date(Date.now() + 25 * 86400_000).toISOString();
    const apiScheme = await repo.upsertIngestedDraft(
      {
        externalSourceKey: 'stage10_e2e_api_scholarship',
        sourceId: 'data_gov_in',
        title: 'Stage 10 Acceptance Official API Merit Scholarship',
        provider: 'Higher Education Acceptance Sandbox',
        sector: 'government',
        category: 'scholarship',
        regionCode: 'IN-TN',
        geographicScopeType: 'state',
        targetRoles: ['student'],
        eligibleGroups: ['Undergraduate Students'],
        whoCanApply: { en: 'Undergraduate students in Tamil Nadu' },
        summary: 'Verified Stage 10 acceptance scheme.',
        benefitSummary: 'Rs. 45,000 / year tuition support',
        canonicalSourceUrl: 'https://data.gov.in/catalog/stage10-acceptance',
        applicationUrl: 'https://data.gov.in/catalog/stage10-acceptance/apply',
        publishedAtIso: new Date().toISOString(),
        integrationMode: 'official_api',
        applicationSchema: {
          schemeCode: 'STAGE10-API-01',
          portalName: 'National Acceptance Sandbox Portal',
          fields: [
            { fieldKey: 'educationLevel', label: 'Education Level', fieldType: 'select', required: true, options: ['undergraduate'], sensitive: false },
          ],
          declarations: ['I confirm all submitted records are authentic.'],
          termsAllowAutomation: false,
        },
        eligibilityRule: {
          type: 'rule',
          id: 'r_s10_tn',
          field: 'regionCode',
          operator: 'in',
          value: ['IN-TN'],
          label: 'Resident of Tamil Nadu',
          isHardRequirement: true,
        },
        ruleSourceCitation: 'https://data.gov.in/catalog/stage10-acceptance',
        educationLevels: ['undergraduate'],
        requiredDocuments: [],
        cycleLabel: 'AY 2026-27',
        deadlineAtIso: futureDeadline,
        provenance: {
          connectorId: 'data_gov_in:stage10',
          sourceType: 'state_govt',
          sourceRecordId: 'stage10_e2e_api_scholarship',
          fetchedAt: Date.now(),
          verifiedBy: 'human_reviewer',
          termsRespected: true,
        },
      },
      { mode: 'automated_sync' },
    );
    await repo.verifyOrRejectOpportunity(apiScheme.opportunityId, {
      decision: 'officially_verified',
      actorId: 'reviewer_s10',
      evidenceUrl: 'https://data.gov.in/catalog/stage10-acceptance',
    });

    const env = loadEnv({
      PORT: '8787',
      CORS_ORIGIN: 'https://ananta.example.org',
      ADMIN_API_TOKEN: ADMIN_TOKEN,
      AUTH_SECRET: AUTH_SECRET,
      GEMINI_API_KEY: '',
    });
    const app = await createServerApp({
      db,
      env,
      logger: false,
      supabaseAuthClient: null,
      officialApiAdapters: [new MockAuthorizedScholarshipApi(false)],
    });

    // 2. Check /api/v1/health/production-readiness & Helmet / Cache-Control headers
    const readinessRes = await app.inject({ method: 'GET', url: '/api/v1/health/production-readiness' });
    expect(readinessRes.statusCode).toBe(200);
    const readiness = readinessRes.json();
    expect(readiness.database.migrationsApplied).toBeGreaterThanOrEqual(27);
    expect(readiness.security.helmetEnabled).toBe(true);
    expect(readiness.security.adminTokenConfigured).toBe(true);
    expect(readiness.security.authSecretConfigured).toBe(true);
    expect(readiness.security.corsHttpsConfigured).toBe(true);
    expect(readiness.security.retentionPoliciesCount).toBeGreaterThanOrEqual(5);

    const statsRes = await app.inject({ method: 'GET', url: '/api/v1/catalog/stats' });
    expect(statsRes.statusCode).toBe(200);
    expect(statsRes.headers['cache-control']).toContain('public, max-age=60');
    expect(statsRes.headers['x-content-type-options']).toBe('nosniff');

    // Unauthorized admin request rejected cleanly
    const adminNoAuth = await app.inject({ method: 'GET', url: '/api/v1/admin/verification-queue' });
    expect(adminNoAuth.statusCode).toBe(401);

    // 3. Complete Public-User Acceptance Flow: Register -> Onboard -> Discover -> Eligibility -> Prepare -> Review -> Official Submit -> Track -> Continuity
    const regA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'acceptance.student@ananta.edu',
        password: 'StrongPassword#2026',
        displayName: 'Divya Krishnan',
      },
    });
    expect(regA.statusCode).toBe(201);
    const tokenA = regA.json().token as string;
    const subjectA = regA.json().user.syncSubjectId as string;

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'other.student@ananta.edu',
        password: 'StrongPassword#2026',
        displayName: 'Rohan Mehta',
      },
    });
    expect(regB.statusCode).toBe(201);
    const tokenB = regB.json().token as string;

    // Sensitive endpoint enforces private no-store header
    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.headers['cache-control']).toBe('no-store, private');

    // Student Onboarding (consent + academic profile)
    const saveProfile = await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        step: 6,
        markComplete: true,
        fullName: 'Divya Krishnan',
        age: 19,
        stateCode: 'IN-TN',
        educationLevel: 'undergraduate',
        courseType: 'B.E. Computer Science',
        academicScorePercent: 89,
        annualHouseholdIncomeInr: 220000,
        preferredLanguage: 'en',
        consentGranted: true,
        dataProcessingConsent: true,
        aiAssistanceConsent: true,
      },
    });
    expect(saveProfile.statusCode).toBe(200);

    // Eligibility assessment runs deterministically
    const eligRes = await app.inject({
      method: 'POST',
      url: '/api/v1/eligibility/evaluate',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { opportunityId: apiScheme.opportunityId },
    });
    expect(eligRes.statusCode).toBe(200);
    expect(eligRes.json().counts.eligible).toBe(1);

    // Prepare application + Gemini Assist + Draft + Student Review + Official API Submit
    const prepRes = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/assist-prepare',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        syncSubjectId: subjectA,
        opportunityId: apiScheme.opportunityId,
        language: 'en',
        aiConsentGranted: true,
      },
    });
    expect(prepRes.statusCode).toBe(200);

    const draftRes = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/draft',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        syncSubjectId: subjectA,
        opportunityId: apiScheme.opportunityId,
        portalStatus: 'preparing',
        draftPayload: { personalStatement: prepRes.json().personalStatementDraft },
      },
    });
    expect(draftRes.statusCode).toBe(201);
    const appId = draftRes.json().applicationId as string;

    const reviewRes = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/${appId}/review`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { studentConfirmedAccuracy: true },
    });
    expect(reviewRes.statusCode).toBe(200);

    const submitRes = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/${appId}/submit`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        cycleLabel: 'AY 2026-27',
        explicitFinalConfirmation: true,
        acceptedDeclarations: true,
        mappedFields: { educationLevel: 'undergraduate' },
      },
    });
    expect(submitRes.statusCode).toBe(200);
    expect(submitRes.json().submitted).toBe(true);
    expect(submitRes.json().receiptReference).toMatch(/^MOCK-RCPT-/);

    // Continuity snapshot includes submitted application & notification
    const snapRes = await app.inject({
      method: 'GET',
      url: '/api/v1/continuity/snapshot',
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(snapRes.statusCode).toBe(200);
    expect(snapRes.json().inProgressApplications.some((a: { applicationId: string }) => a.applicationId === appId)).toBe(true);

    // Cross-account access rejection (studentB cannot view studentA's application or onboarding profile)
    const crossApp = await app.inject({
      method: 'GET',
      url: `/api/v1/applications/${appId}`,
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(crossApp.statusCode).toBe(404);

    // 4. Backup & SHA-256 verification
    const tmpBackupDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ananta-s10-backup-'));
    const backup = await exportLogicalBackup(db, tmpBackupDir);
    const verified = await verifyLogicalBackupFile(backup.filePath);
    expect(verified.valid).toBe(true);
    expect(verified.expectedChecksum).toBe(verified.computedChecksum);
    await fs.rm(tmpBackupDir, { recursive: true, force: true });
  });
});
