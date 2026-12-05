import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { MockAuthorizedScholarshipApi } from '../src/execution/adapters.js';
import { redactSensitiveForLogs } from '../src/repositories/applicationRepository.js';
import { OpportunityRepository } from '../src/repositories/opportunityRepository.js';

const ADMIN_TOKEN = 'test_admin_token_min_32_characters_long_12345';

describe('Phase 11 Backend Auto-Application, Consent Telemetry, Duplicate Guard & Admin Dashboard', () => {
  let db: SqlDatabase;
  let repo: OpportunityRepository;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    repo = new OpportunityRepository(db);
  });

  afterAll(async () => {
    await db.close();
  });

  it('fixes NL discovery over-filtering, enforces final confirmation, supports mock API & guided receipt, blocks duplicates, and tracks Admin metrics', async () => {
    const futureDeadline = new Date(Date.now() + 25 * 86400_000).toISOString();
    const publishedIso = new Date().toISOString();

    // 1. Seed verified government farmer scheme + verified official_api mock scholarship + verified guided NSP scholarship
    const farmerScheme = await repo.upsertIngestedDraft(
      {
        externalSourceKey: 'tn_farmer_solar_test',
        sourceId: 'data_gov_in',
        title: 'Tamil Nadu Farmer Solar Pump Scheme',
        provider: 'Tamil Nadu Agriculture Department',
        sector: 'government',
        category: 'government_scheme',
        regionCode: 'IN-TN',
        geographicScopeType: 'state',
        targetRoles: ['farmer'],
        eligibleGroups: ['Small & Marginal Farmers'],
        whoCanApply: { en: 'Farmers in Tamil Nadu' },
        summary: 'Solar irrigation pump subsidy for small farmers in Tamil Nadu.',
        benefitSummary: 'Subsidy assistance on solar irrigation pump sets.',
        canonicalSourceUrl: 'https://data.gov.in/catalog/tn-solar-pump',
        applicationUrl: 'https://data.gov.in/catalog/tn-solar-pump',
        publishedAtIso: publishedIso,
        integrationMode: 'guided_portal',
        eligibilityRule: {
          type: 'rule',
          id: 'r_farm_tn',
          field: 'regionCode',
          operator: 'in',
          value: ['IN-TN'],
          label: 'Resident of Tamil Nadu',
          isHardRequirement: true,
        },
        ruleSourceCitation: 'https://data.gov.in/catalog/tn-solar-pump',
        educationLevels: [],
        requiredDocuments: [],
        cycleLabel: '2026-27',
        deadlineAtIso: futureDeadline,
        provenance: {
          connectorId: 'data_gov_in:test',
          sourceType: 'state_govt',
          sourceRecordId: 'tn_farmer_solar_test',
          fetchedAt: Date.now(),
          verifiedBy: 'human_reviewer',
          termsRespected: true,
        },
      },
      { mode: 'automated_sync' },
    );
    await repo.verifyOrRejectOpportunity(farmerScheme.opportunityId, {
      decision: 'officially_verified',
      actorId: 'reviewer_01',
      evidenceUrl: 'https://data.gov.in/catalog/tn-solar-pump',
    });

    const apiScholarship = await repo.upsertIngestedDraft(
      {
        externalSourceKey: 'mock_api_scholarship_test',
        sourceId: 'data_gov_in',
        title: 'Sandbox Authorised Merit Scholarship',
        provider: 'Higher Education Sandbox',
        sector: 'government',
        category: 'scholarship',
        regionCode: 'IN',
        geographicScopeType: 'national',
        targetRoles: ['student'],
        eligibleGroups: ['Undergraduate Students'],
        whoCanApply: { en: 'Undergraduate learners' },
        summary: 'Test official_api scholarship for mock sandbox execution verification.',
        benefitSummary: 'Annual academic tuition grant.',
        canonicalSourceUrl: 'https://data.gov.in/catalog/sandbox-merit-scholarship',
        applicationUrl: 'https://data.gov.in/catalog/sandbox-merit-scholarship/apply',
        publishedAtIso: publishedIso,
        integrationMode: 'official_api',
        applicationSchema: {
          schemeCode: 'SANDBOX-MERIT-2026',
          portalName: 'Sandbox Scholarship API',
          fields: [
            { fieldKey: 'educationLevel', label: 'Education Level', fieldType: 'select', required: true, options: ['undergraduate'], sensitive: false },
          ],
          declarations: ['Declaration test'],
          termsAllowAutomation: false,
        },
        eligibilityRule: {
          type: 'rule',
          id: 'r_edu_ug',
          field: 'educationLevel',
          operator: 'eq',
          value: 'undergraduate',
          label: 'Undergraduate student',
          isHardRequirement: true,
        },
        ruleSourceCitation: 'https://data.gov.in/catalog/sandbox-merit-scholarship',
        educationLevels: ['undergraduate'],
        requiredDocuments: [],
        cycleLabel: 'AY 2026-27',
        deadlineAtIso: futureDeadline,
        renewalCycleDays: 365,
        provenance: {
          connectorId: 'data_gov_in:sandbox',
          sourceType: 'central_govt',
          sourceRecordId: 'mock_api_scholarship_test',
          fetchedAt: Date.now(),
          verifiedBy: 'human_reviewer',
          termsRespected: true,
        },
      },
      { mode: 'automated_sync' },
    );
    await repo.verifyOrRejectOpportunity(apiScholarship.opportunityId, {
      decision: 'officially_verified',
      actorId: 'reviewer_01',
      evidenceUrl: 'https://data.gov.in/catalog/sandbox-merit-scholarship',
    });

    const guidedNsp = await repo.upsertIngestedDraft(
      {
        externalSourceKey: 'nsp_guided_test',
        sourceId: 'nsp_india',
        title: 'NSP Guided Portal Circular Scholarship',
        provider: 'National Scholarship Portal',
        sector: 'government',
        category: 'scholarship',
        regionCode: 'IN',
        geographicScopeType: 'national',
        targetRoles: ['student'],
        eligibleGroups: ['Students'],
        whoCanApply: { en: 'Students applying via NSP' },
        summary: 'Guided unsupported-API scholarship requiring direct submission on scholarships.gov.in.',
        benefitSummary: 'Maintenance & fee support.',
        canonicalSourceUrl: 'https://scholarships.gov.in/public/scheme-guided-test',
        applicationUrl: 'https://scholarships.gov.in/ApplicationForm',
        publishedAtIso: publishedIso,
        integrationMode: 'guided_portal',
        eligibilityRule: {
          type: 'rule',
          id: 'r_reg',
          field: 'regionCode',
          operator: 'exists',
          label: 'Region confirmed',
          isHardRequirement: true,
        },
        ruleSourceCitation: 'https://scholarships.gov.in/public/scheme-guided-test',
        educationLevels: [],
        requiredDocuments: [],
        cycleLabel: 'AY 2026-27',
        deadlineAtIso: futureDeadline,
        provenance: {
          connectorId: 'nsp_manual',
          sourceType: 'central_govt',
          sourceRecordId: 'nsp_guided_test',
          fetchedAt: Date.now(),
          verifiedBy: 'human_reviewer',
          termsRespected: true,
        },
      },
      { mode: 'manual_document_import' },
    );
    await repo.verifyOrRejectOpportunity(guidedNsp.opportunityId, {
      decision: 'officially_verified',
      actorId: 'reviewer_01',
      evidenceUrl: 'https://scholarships.gov.in/public/scheme-guided-test',
    });

    const env = loadEnv({ PORT: '8787', ADMIN_API_TOKEN: ADMIN_TOKEN });
    const app = await createServerApp({
      db,
      env,
      logger: false,
      officialApiAdapters: [new MockAuthorizedScholarshipApi(false)],
    });

    // NL Discovery regression fix verification: "solar irrigation pump for farmers in Tamil Nadu"
    const nlRes = await app.inject({
      method: 'POST',
      url: '/api/v1/discovery/query',
      payload: { scrubbedQuery: 'solar irrigation pump for farmers in Tamil Nadu' },
    });
    expect(nlRes.statusCode).toBe(200);
    expect(nlRes.json().data.results.some((r: { opportunity: { id: string } }) => r.opportunity.id === farmerScheme.opportunityId)).toBe(true);

    const subjectId = '22222222-2222-4222-8222-222222222222';

    // Final confirmation guard rejects unconfirmed submission
    const unconfirmed = await app.inject({
      method: 'POST',
      url: '/api/v1/submissions/execute',
      payload: {
        syncSubjectId: subjectId,
        opportunityId: apiScholarship.opportunityId,
        cycleLabel: 'AY 2026-27',
        explicitFinalConfirmation: false,
        acceptedDeclarations: true,
        mappedFields: { educationLevel: 'undergraduate' },
      },
    });
    expect(unconfirmed.statusCode).toBe(200);
    expect(unconfirmed.json().submitted).toBe(false);
    expect(unconfirmed.json().errorCode).toBe('FINAL_CONFIRMATION_REQUIRED');

    // Mock authorized API submission succeeds with receipt
    const okSub = await app.inject({
      method: 'POST',
      url: '/api/v1/submissions/execute',
      payload: {
        syncSubjectId: subjectId,
        opportunityId: apiScholarship.opportunityId,
        cycleLabel: 'AY 2026-27',
        explicitFinalConfirmation: true,
        acceptedDeclarations: true,
        mappedFields: { educationLevel: 'undergraduate' },
      },
    });
    expect(okSub.statusCode).toBe(200);
    expect(okSub.json().submitted).toBe(true);
    expect(okSub.json().receiptReference).toMatch(/^MOCK-RCPT-/);

    // Duplicate submission blocked with HTTP 409
    const dupSub = await app.inject({
      method: 'POST',
      url: '/api/v1/submissions/execute',
      payload: {
        syncSubjectId: subjectId,
        opportunityId: apiScholarship.opportunityId,
        cycleLabel: 'AY 2026-27',
        explicitFinalConfirmation: true,
        acceptedDeclarations: true,
        mappedFields: { educationLevel: 'undergraduate' },
      },
    });
    expect(dupSub.statusCode).toBe(409);
    expect(dupSub.json().duplicateBlocked).toBe(true);

    // Guided portal returns manual submission handoff then records receipt
    const guidedExec = await app.inject({
      method: 'POST',
      url: '/api/v1/submissions/execute',
      payload: {
        syncSubjectId: subjectId,
        opportunityId: guidedNsp.opportunityId,
        cycleLabel: 'AY 2026-27',
        explicitFinalConfirmation: true,
        acceptedDeclarations: true,
        mappedFields: {},
      },
    });
    expect(guidedExec.statusCode).toBe(200);
    expect(guidedExec.json().submitted).toBe(false);
    expect(guidedExec.json().requiresHumanGate).toBe('manual_portal_submission');

    const receiptSave = await app.inject({
      method: 'POST',
      url: '/api/v1/submissions/record-receipt',
      payload: {
        syncSubjectId: subjectId,
        opportunityId: guidedNsp.opportunityId,
        cycleLabel: 'AY 2026-27',
        receiptReference: 'NSP-2026-88412',
        portalName: 'National Scholarship Portal',
      },
    });
    expect(receiptSave.statusCode).toBe(200);
    expect(receiptSave.json().portalStatus).toBe('submitted');

    // Admin Dashboard requires valid token and aggregates zero-PII counts
    const adminNoAuth = await app.inject({ method: 'GET', url: '/api/v1/admin/dashboard' });
    expect(adminNoAuth.statusCode).toBe(401);

    const adminDash = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/dashboard',
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
    });
    expect(adminDash.statusCode).toBe(200);
    expect(adminDash.json().publishedOpportunities.officiallyVerified).toBe(3);
    expect(adminDash.json().applicationPrepAndSubmissions.successfulSubmissions).toBe(2);

    // Failed upstream API must NEVER falsely mark submitted
    const failingApp = await createServerApp({
      db,
      env,
      logger: false,
      officialApiAdapters: [new MockAuthorizedScholarshipApi(true)],
    });
    const failSub = await failingApp.inject({
      method: 'POST',
      url: '/api/v1/submissions/execute',
      payload: {
        syncSubjectId: '33333333-3333-4333-8333-333333333333',
        opportunityId: apiScholarship.opportunityId,
        cycleLabel: 'AY 2026-27',
        explicitFinalConfirmation: true,
        acceptedDeclarations: true,
        mappedFields: { educationLevel: 'undergraduate' },
      },
    });
    expect(failSub.statusCode).toBe(200);
    expect(failSub.json().submitted).toBe(false);
    expect(failSub.json().portalStatus).toBe('submission_failed');

    // Verify PII log redaction strips Aadhaar and bank accounts
    const scrubbed = redactSensitiveForLogs('Aadhaar 1234 5678 9012 account 998877665544 test@example.com');
    expect(scrubbed).not.toContain('1234 5678 9012');
    expect(scrubbed).not.toContain('998877665544');
    expect(scrubbed).not.toContain('test@example.com');

    await failingApp.close();
    await app.close();
  });
});
