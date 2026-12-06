import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import type { OpportunityDTO } from '../src/domain/contracts.js';
import { evaluateOpportunityEligibility } from '../src/engine/eligibilityEngine.js';
import { seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

describe('ANANTA AI 5.0 Milestone — Real End-to-End PM-USP CSSS Scholarship Workflow', () => {
  let db: SqlDatabase;
  let app: Awaited<ReturnType<typeof createServerApp>>;
  let csssOpp: OpportunityDTO;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    const env = loadEnv({
      ADMIN_API_TOKEN: 'test_admin_ananta5_token_32chars_ok',
      AUTH_SECRET: 'test_auth_ananta5_secret_32chars_ok',
      CORS_ORIGIN: 'http://localhost:5173',
    });
    app = await createServerApp({ db, env, supabaseAuthClient: null, logger: false });

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/opportunities?limit=1000',
    });
    const listBody = listRes.json() as { items: OpportunityDTO[] };
    const found = listBody.items.find((o) =>
      o.title.includes('PM-USP Central Sector Scheme of Scholarship for College and University Students'),
    );
    if (!found) {
      throw new Error('Expected official PM-USP CSSS record to be seeded.');
    }
    csssOpp = found;
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
  });

  it('validates official PM-USP CSSS rules deterministically across unverified, ineligible, and eligible profiles', async () => {
    expect(csssOpp.sourceUrl).toBe('https://scholarships.gov.in');
    expect(csssOpp.applicationUrl).toBe('https://scholarships.gov.in');
    expect(csssOpp.integrationMode).toBe('guided_portal');
    expect(csssOpp.applicationSchema?.schemeCode).toBe('PM_USP_CSSS');
    expect(csssOpp.applicationSchema?.fields.some((f) => f.fieldKey === 'fullName')).toBe(true);
    expect(csssOpp.applicationSchema?.fields.some((f) => f.fieldKey === 'institutionName')).toBe(true);
    expect(csssOpp.applicationSchema?.fields.some((f) => f.fieldKey === 'annualHouseholdIncomeInr')).toBe(true);

    // 1. Incomplete student -> never marked eligible
    const incomplete = evaluateOpportunityEligibility(csssOpp, {
      regionCode: 'IN-TN',
      educationLevel: 'undergraduate',
    });
    expect(incomplete.status).toBe('more_information_required');
    expect(incomplete.missingFields).toContain('annualHouseholdIncomeInr');
    expect(incomplete.missingFields).toContain('academicScorePercent');

    // 2. Exceeds income cap / below 80% -> not_eligible
    const ineligible = evaluateOpportunityEligibility(csssOpp, {
      regionCode: 'IN-TN',
      educationLevel: 'undergraduate',
      annualHouseholdIncomeInr: 600000,
      academicScorePercent: 72,
    });
    expect(ineligible.status).toBe('not_eligible');
    expect(ineligible.unmetConditions.length).toBeGreaterThanOrEqual(2);
    expect(ineligible.officialSource.sourceUrl).toBe('https://scholarships.gov.in');

    // 3. Qualifying applicant missing Vault docs -> eligible rules, exact missing mandatory documents listed
    const eligibleMissingDocs = evaluateOpportunityEligibility(
      csssOpp,
      {
        regionCode: 'IN-TN',
        educationLevel: 'undergraduate',
        annualHouseholdIncomeInr: 320000,
        academicScorePercent: 88.5,
      },
      ['identity_proof', 'academic_transcript'],
    );
    expect(eligibleMissingDocs.status).toBe('eligible');
    expect(eligibleMissingDocs.missingDocuments.length).toBeGreaterThanOrEqual(2);
    expect(eligibleMissingDocs.missingDocuments.some((d) => d.docType === 'income_certificate')).toBe(true);
    expect(eligibleMissingDocs.missingDocuments.some((d) => d.docType === 'bank_passbook')).toBe(true);
  });

  it('executes full persistence, RLS isolation, preparation, guided handoff, confirmation evidence & student-confirmed tracking on PM-USP CSSS', async () => {
    const regA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'ananya.csss@student.in',
        password: 'StrongPassword#2026',
        displayName: 'Ananya Sundaram',
        acceptTerms: true,
        acceptPrivacy: true,
      },
    });
    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'other.student@student.in',
        password: 'StrongPassword#2026',
        displayName: 'Other Student',
        acceptTerms: true,
        acceptPrivacy: true,
      },
    });
    const authA = regA.json() as { token: string; user: { syncSubjectId: string } };
    const authB = regB.json() as { token: string; user: { syncSubjectId: string } };

    // Save genuine progressive onboarding attributes
    await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${authA.token}` },
      payload: {
        step: 6,
        markComplete: true,
        fullName: 'Ananya Sundaram',
        dateOfBirth: '2007-05-14',
        stateCode: 'IN-TN',
        domicileState: 'IN-TN',
        educationLevel: 'undergraduate',
        courseType: 'engineering',
        institutionName: 'College of Engineering Guindy, Anna University',
        academicScorePercent: 91.2,
        annualHouseholdIncomeInr: 280000,
        consentGranted: true,
      },
    });

    // Step 1: Assist preparation using actual profile
    const prepRes = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/assist-prepare',
      headers: { authorization: `Bearer ${authA.token}` },
      payload: {
        syncSubjectId: authA.user.syncSubjectId,
        opportunityId: csssOpp.id,
        language: 'en',
        aiConsentGranted: true,
      },
    });
    expect(prepRes.statusCode).toBe(200);
    const prepBody = prepRes.json() as {
      submitted: boolean;
      requiresStudentReview: boolean;
      officialPortalUrl: string;
      prefilledFormFields: Array<{ fieldKey: string; suggestedValue: unknown; source: string }>;
    };
    expect(prepBody.submitted).toBe(false);
    expect(prepBody.requiresStudentReview).toBe(true);
    expect(prepBody.officialPortalUrl).toBe('https://scholarships.gov.in');
    const incomeField = prepBody.prefilledFormFields.find(
      (f) => f.fieldKey === 'annualHouseholdIncomeInr',
    );
    expect(incomeField?.suggestedValue).toBe(280000);

    // Step 2: Save draft + complete student review
    const draftRes = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/draft',
      headers: { authorization: `Bearer ${authA.token}` },
      payload: {
        syncSubjectId: authA.user.syncSubjectId,
        opportunityId: csssOpp.id,
        portalStatus: 'preparing',
        draftPayload: {
          personalStatement: 'Meritorious engineering student pursuing regular B.E. programme.',
          formAnswers: {
            fullName: 'Ananya Sundaram',
            regionCode: 'IN-TN',
            educationLevel: 'undergraduate',
            annualHouseholdIncomeInr: 280000,
            academicScorePercent: 91.2,
          },
        },
      },
    });
    expect(draftRes.statusCode).toBe(201);
    const appId = (draftRes.json() as { applicationId: string }).applicationId;

    const reviewRes = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/${appId}/review`,
      headers: { authorization: `Bearer ${authA.token}` },
      payload: { studentConfirmedAccuracy: true },
    });
    expect(reviewRes.statusCode).toBe(200);
    expect(reviewRes.json().portalStatus).toBe('ready_for_review');

    // Step 3: Execute guided official portal handoff (never claims submitted automatically)
    const handoffRes = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/${appId}/submit`,
      headers: { authorization: `Bearer ${authA.token}` },
      payload: {
        cycleLabel: 'AY 2026-27',
        explicitFinalConfirmation: true,
        acceptedDeclarations: true,
        mappedFields: { fullName: 'Ananya Sundaram' },
      },
    });
    expect(handoffRes.statusCode).toBe(200);
    const handoff = handoffRes.json() as {
      submitted: boolean;
      requiresHumanGate: string;
      destinationUrl: string;
    };
    expect(handoff.submitted).toBe(false);
    expect(handoff.requiresHumanGate).toBe('manual_portal_submission');
    expect(handoff.destinationUrl).toBe('https://scholarships.gov.in');

    // Step 4: Cannot fake submitted or under_review before confirmation evidence
    const unconfirmedStatus = await app.inject({
      method: 'PATCH',
      url: `/api/v1/applications/${appId}/status`,
      headers: { authorization: `Bearer ${authA.token}` },
      payload: { portalStatus: 'submitted' },
    });
    expect(unconfirmedStatus.statusCode).toBe(422);

    // Step 5: Record real portal acknowledgement reference + date -> Submitted — student confirmed (confirmedByProvider: false)
    const submittedDateIso = '2026-12-06T00:15:00.000Z';
    const evidenceRes = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/${appId}/evidence`,
      headers: { authorization: `Bearer ${authA.token}` },
      payload: {
        submissionMethod: 'guided_portal',
        evidence: {
          evidenceType: 'student_receipt_reference',
          receiptReference: 'TN20262700194821',
          evidenceUrl: 'https://scholarships.gov.in',
          capturedAtIso: submittedDateIso,
          providerName: csssOpp.provider,
        },
      },
    });
    expect(evidenceRes.statusCode).toBe(200);
    expect(evidenceRes.json().portalStatus).toBe('submitted');

    // Step 6: Verify tracker persistence & distinction between student-confirmed vs integration-verified
    const appsList = await app.inject({
      method: 'GET',
      url: '/api/v1/applications',
      headers: { authorization: `Bearer ${authA.token}` },
    });
    const record = (
      appsList.json() as {
        items: Array<{
          applicationId: string;
          portalStatus: string;
          receiptReference: string;
          confirmedByProvider: boolean;
          submissionMethod: string;
        }>;
      }
    ).items.find((a) => a.applicationId === appId);
    expect(record?.portalStatus).toBe('submitted');
    expect(record?.receiptReference).toBe('TN20262700194821');
    expect(record?.submissionMethod).toBe('guided_portal');
    expect(record?.confirmedByProvider).toBe(false);

    // Step 7: Student B isolation (RLS & API ownership check)
    const crossRead = await app.inject({
      method: 'GET',
      url: `/api/v1/applications/${appId}`,
      headers: { authorization: `Bearer ${authB.token}` },
    });
    expect(crossRead.statusCode).toBe(404);
  });
});
