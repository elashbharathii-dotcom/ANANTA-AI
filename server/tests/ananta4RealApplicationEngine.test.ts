import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { checkDatabaseHealth, createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import type { OpportunityDTO } from '../src/domain/contracts.js';
import { evaluateOpportunityEligibility } from '../src/engine/eligibilityEngine.js';
import { EligibilityAssessmentRepository } from '../src/repositories/eligibilityRepository.js';
import { OpportunityRepository } from '../src/repositories/opportunityRepository.js';
import { seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

describe('ANANTA AI 4.0 — Real Official Portals, Eligibility Verification, Guided Submission, 9-Status Tracker & NL AI', () => {
  let db: SqlDatabase;
  let app: Awaited<ReturnType<typeof createServerApp>>;
  let repo: OpportunityRepository;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    repo = new OpportunityRepository(db);
    const env = loadEnv({
      ADMIN_API_TOKEN: 'test_admin_ananta4_token_32chars_ok',
      AUTH_SECRET: 'test_auth_ananta4_secret_32chars_ok',
      CORS_ORIGIN: 'http://localhost:5173',
    });
    app = await createServerApp({ db, env, supabaseAuthClient: null, logger: false });
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
  });

  it('applies Migration 029 cleanly, exposes official portal capabilities honestly, and classifies data freshness', async () => {
    const health = await checkDatabaseHealth(db);
    expect(health.migrationsApplied).toBeGreaterThanOrEqual(29);

    const portalsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/sources/portals',
    });
    expect(portalsRes.statusCode).toBe(200);
    const portalsBody = portalsRes.json() as {
      portals: Array<{ sourceId: string; officialUrl: string; authorizedApiAvailable: boolean }>;
      registeredSourcesCount: number;
    };
    expect(portalsBody.registeredSourcesCount).toBeGreaterThanOrEqual(10);
    expect(portalsBody.portals.some((p) => p.sourceId === 'nsp_india' && !p.authorizedApiAvailable)).toBe(true);
    expect(portalsBody.portals.some((p) => p.sourceId === 'tn_edistrict' && p.officialUrl.includes('edistrict.tn.gov.in'))).toBe(true);

    // Confirm catalog records expose explicit live / cached / expired / unverified freshness status
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/opportunities?limit=50',
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as { items: OpportunityDTO[] };
    expect(listBody.items.length).toBeGreaterThan(10);
    expect(
      listBody.items.every((o) =>
        ['live', 'cached', 'expired', 'unverified'].includes(o.dataFreshnessStatus ?? ''),
      ),
    ).toBe(true);
  });

  it('distinguishes eligibility_cannot_be_verified for unverified schemes and enforces institution rules', async () => {
    const baseOpp: OpportunityDTO = {
      id: '00000000-0000-4000-8000-000000004001',
      title: 'Pending Verification State Engineering Scheme',
      provider: 'Directorate of Technical Education',
      sector: 'government',
      category: 'scholarship',
      regionCode: 'IN-TN',
      targetRoles: ['student'],
      summary: 'Applicable to Government College engineering students.',
      benefitSummary: 'Tuition waiver for verified applicants.',
      sourceUrl: 'https://edistrict.tn.gov.in',
      applicationUrl: 'https://edistrict.tn.gov.in',
      verificationStatus: 'awaiting_verification',
      isSampleFixture: false,
      lastVerifiedAt: null,
      deadlineAt: null,
      renewalCycleDays: 365,
      eligibilityRule: {
        type: 'rule',
        id: 'r_ug',
        field: 'educationLevel',
        operator: 'eq',
        value: 'undergraduate',
        label: 'Undergraduate degree student',
        isHardRequirement: true,
      },
      educationLevels: ['undergraduate'],
      requiredDocuments: [
        { docType: 'income_certificate', label: 'Income Certificate', mandatory: true, maxAgeDays: 365 },
      ],
      steps: ['Verify rules on edistrict.tn.gov.in'],
    };

    const unverifiedRes = evaluateOpportunityEligibility(
      baseOpp,
      {
        regionCode: 'IN-TN',
        educationLevel: 'undergraduate',
        institutionType: 'government',
        institutionName: 'Anna University CEG',
      },
      ['income_certificate'],
    );
    expect(unverifiedRes.status).toBe('eligibility_cannot_be_verified');
    expect(unverifiedRes.label).toBe('Eligibility cannot be verified');
    expect(unverifiedRes.officialSource.sourceUrl).toBe('https://edistrict.tn.gov.in');

    // Institution mismatch when verified scheme explicitly targets government colleges
    const verifiedGovtCollegeOpp: OpportunityDTO = {
      ...baseOpp,
      verificationStatus: 'officially_verified',
      lastVerifiedAt: Date.now(),
    };
    const privateCollegeRes = evaluateOpportunityEligibility(
      verifiedGovtCollegeOpp,
      {
        regionCode: 'IN-TN',
        educationLevel: 'undergraduate',
        institutionType: 'private',
      },
      ['income_certificate'],
    );
    expect(privateCollegeRes.status).toBe('not_eligible');
    expect(privateCollegeRes.unmetConditions.some((u) => u.includes('Government'))).toBe(true);

    // Persisting eligibility_cannot_be_verified succeeds in PostgreSQL/PGlite with Migration 029
    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'ananta4.elig@test.in',
        password: 'StrongPassword#2026',
        displayName: 'Karthik M',
        acceptTerms: true,
        acceptPrivacy: true,
      },
    });
    const { user } = reg.json() as { user: { syncSubjectId: string } };
    await repo.upsertIngestedDraft(
      {
        externalSourceKey: 'ananta4_unverified_tn_ug_test',
        sourceId: 'nsp_india',
        title: 'Ananta 4 Unverified State Engineering Aid',
        provider: 'Tamil Nadu Unverified Test Board',
        sector: 'government',
        category: 'scholarship',
        regionCode: 'IN-TN',
        geographicScopeType: 'state',
        targetRoles: ['student'],
        eligibleGroups: ['Undergraduate students'],
        whoCanApply: { en: 'Undergraduate students in Tamil Nadu' },
        summary: 'Awaiting official verification for ANANTA AI 4.0 DB persistence test.',
        benefitSummary: 'Pending verification benefit details.',
        canonicalSourceUrl: 'https://scholarships.gov.in/pending-test',
        educationLevels: ['undergraduate'],
        eligibilityRule: {
          type: 'rule',
          id: 'r_ananta4_tn_ug',
          field: 'educationLevel',
          operator: 'eq',
          value: 'undergraduate',
          label: 'Undergraduate student',
          isHardRequirement: true,
        },
        ruleSourceCitation: 'https://scholarships.gov.in/pending-test',
        requiredDocuments: [],
        steps: ['Verify notice on official portal'],
        provenance: {
          connectorId: 'nsp_pending',
          sourceType: 'state_govt',
          sourceRecordId: 'ananta4_unverified_tn_ug_test',
          fetchedAt: Date.now(),
          verifiedBy: 'none',
          termsRespected: true,
        },
      },
      { mode: 'manual_document_import' },
    );
    const eligRepo = new EligibilityAssessmentRepository(db);
    const saved = await eligRepo.evaluateAndPersistForStudent({
      syncSubjectId: user.syncSubjectId,
      profileOverride: { regionCode: 'IN-TN', educationLevel: 'undergraduate' },
      triggerEvent: 'manual_evaluation',
    });
    expect(saved.assessedCount).toBeGreaterThan(0);
    expect(saved.results.some((r) => r.evaluation.status === 'eligibility_cannot_be_verified')).toBe(true);
  });

  it('enforces not_started/in_progress -> under_review official confirmation guard & handles real Phase 6 NL prompts', async () => {
    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'ananta4.student@test.in',
        password: 'StrongPassword#2026',
        displayName: 'Priya Dharshini',
        acceptTerms: true,
        acceptPrivacy: true,
      },
    });
    const { token, user } = reg.json() as { token: string; user: { syncSubjectId: string } };

    // Locate an officially verified scheme from catalog
    const catalogRes = await app.inject({
      method: 'GET',
      url: '/api/v1/opportunities?verifiedOnly=true&limit=10',
    });
    const firstOpp = (catalogRes.json() as { items: OpportunityDTO[] }).items[0]!;

    // Save draft as not_started -> transition to in_progress
    const draftRes = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/draft',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        syncSubjectId: user.syncSubjectId,
        opportunityId: firstOpp.id,
        portalStatus: 'not_started',
        draftPayload: { personalStatement: 'Initial draft narrative.' },
      },
    });
    expect(draftRes.statusCode).toBe(201);
    const appId = (draftRes.json() as { applicationId: string }).applicationId;

    const inProgRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/applications/${appId}/status`,
      headers: { authorization: `Bearer ${token}` },
      payload: { portalStatus: 'in_progress' },
    });
    expect(inProgRes.statusCode).toBe(200);

    // Attempting under_review WITHOUT official confirmation receipt MUST fail
    const fakeUnderReview = await app.inject({
      method: 'PATCH',
      url: `/api/v1/applications/${appId}/status`,
      headers: { authorization: `Bearer ${token}` },
      payload: { portalStatus: 'under_review' },
    });
    expect(fakeUnderReview.statusCode).toBe(422);
    expect(fakeUnderReview.json().error).toBe('EVIDENCE_REQUIRED_FOR_SUBMISSION');

    // Recording student receipt unlocks submitted -> under_review
    const evRes = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/${appId}/evidence`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        submissionMethod: 'guided_portal',
        evidence: {
          evidenceType: 'student_receipt_reference',
          receiptReference: 'NSP-TN-2026-44019',
          providerName: firstOpp.provider,
        },
      },
    });
    expect(evRes.statusCode).toBe(200);
    expect(evRes.json().portalStatus).toBe('submitted');

    const realUnderReview = await app.inject({
      method: 'PATCH',
      url: `/api/v1/applications/${appId}/status`,
      headers: { authorization: `Bearer ${token}` },
      payload: { portalStatus: 'under_review' },
    });
    expect(realUnderReview.statusCode).toBe(200);
    expect(realUnderReview.json().portalStatus).toBe('under_review');

    // Phase 6 Natural Language Assistant checks
    const btechTnChat = await app.inject({
      method: 'POST',
      url: '/api/v1/assistant/chat',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        message: 'I am studying B.Tech in Tamil Nadu. Find scholarships for which I qualify.',
        language: 'en',
        aiConsentGranted: false,
      },
    });
    expect(btechTnChat.statusCode).toBe(200);
    const nl1 = btechTnChat.json() as {
      reply: string;
      extractedSignals: Record<string, unknown>;
      matchedOpportunities: Array<{ opportunity: OpportunityDTO }>;
      citations: string[];
    };
    expect(nl1.extractedSignals.regionCode).toBe('IN-TN');
    expect(nl1.extractedSignals.courseType).toBe('engineering');
    expect(nl1.matchedOpportunities.length).toBeGreaterThan(0);
    expect(nl1.citations.every((u) => u.startsWith('https://'))).toBe(true);

    const activeCheckChat = await app.inject({
      method: 'POST',
      url: '/api/v1/assistant/chat',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        message: 'Check whether I can apply for this scholarship and tell me which documents I am missing.',
        activeOpportunityId: firstOpp.id,
        language: 'en',
        aiConsentGranted: false,
        scrubbedProfileSummary: {
          regionCode: 'IN-TN',
          educationLevel: 'undergraduate',
          courseType: 'engineering',
          availableDocTypes: ['identity_proof'],
        },
      },
    });
    expect(activeCheckChat.statusCode).toBe(200);
    const nl2 = activeCheckChat.json() as { reply: string };
    expect(nl2.reply).toContain(firstOpp.title);
    expect(nl2.reply).toContain('Deterministic Verdict');

    const guideChat = await app.inject({
      method: 'POST',
      url: '/api/v1/assistant/chat',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        message: 'Help me prepare my application and guide me through the official application process.',
        activeOpportunityId: firstOpp.id,
        language: 'en',
        aiConsentGranted: false,
      },
    });
    expect(guideChat.statusCode).toBe(200);
    const nl3 = guideChat.json() as { reply: string };
    expect(nl3.reply).toContain('Official Application Process Guide');
    expect(nl3.reply).toContain('Application Preparation Brief');
  });
});
