import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { MockAuthorizedScholarshipApi } from '../src/execution/adapters.js';
import { OpportunityRepository } from '../src/repositories/opportunityRepository.js';

const ADMIN_TOKEN = 'test_admin_token_stage8_minimum_32_characters_long';

describe('Stage 8 Backend — Complete 8-Step Scholarship Application, Gemini Prep, Evidence & 9-Status Workflow', () => {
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

  it('runs discover -> eligibility -> assist-prepare -> draft -> student review -> official API / guided submit -> evidence -> 9 statuses with security & owner guards', async () => {
    const futureDeadline = new Date(Date.now() + 30 * 86400_000).toISOString();
    const publishedIso = new Date().toISOString();

    const apiOpp = await repo.upsertIngestedDraft(
      {
        externalSourceKey: 'stage8_sandbox_api_merit',
        sourceId: 'data_gov_in',
        title: 'Stage 8 Sandbox Official API Scholarship',
        provider: 'Department of Higher Education Sandbox',
        sector: 'government',
        category: 'scholarship',
        regionCode: 'IN',
        geographicScopeType: 'national',
        targetRoles: ['student'],
        eligibleGroups: ['Undergraduate Students'],
        whoCanApply: { en: 'Undergraduate students across India' },
        summary: 'Test official API sandbox scheme for Stage 8 end-to-end verification.',
        benefitSummary: 'Rs. 50,000 per academic year.',
        canonicalSourceUrl: 'https://data.gov.in/catalog/stage8-sandbox-api',
        applicationUrl: 'https://data.gov.in/catalog/stage8-sandbox-api/apply',
        publishedAtIso: publishedIso,
        integrationMode: 'official_api',
        applicationSchema: {
          schemeCode: 'STAGE8-API-01',
          portalName: 'National Sandbox API Portal',
          fields: [
            { fieldKey: 'fullName', label: 'Student Name', profileKey: 'fullName', fieldType: 'text', required: true, sensitive: false },
            { fieldKey: 'educationLevel', label: 'Education Level', fieldType: 'select', required: true, options: ['undergraduate'], sensitive: false },
          ],
          declarations: ['I affirm all submitted records are accurate.'],
          termsAllowAutomation: false,
        },
        eligibilityRule: {
          type: 'rule',
          id: 'r_stage8_ug',
          field: 'educationLevel',
          operator: 'eq',
          value: 'undergraduate',
          label: 'Enrolled in undergraduate programme',
          isHardRequirement: true,
        },
        ruleSourceCitation: 'https://data.gov.in/catalog/stage8-sandbox-api',
        educationLevels: ['undergraduate'],
        requiredDocuments: [{ docType: 'income_certificate', label: 'Income Certificate', mandatory: true, maxAgeDays: 365 }],
        cycleLabel: 'AY 2026-27',
        deadlineAtIso: futureDeadline,
        renewalCycleDays: 365,
        provenance: {
          connectorId: 'data_gov_in:stage8',
          sourceType: 'central_govt',
          sourceRecordId: 'stage8_sandbox_api_merit',
          fetchedAt: Date.now(),
          verifiedBy: 'human_reviewer',
          termsRespected: true,
        },
      },
      { mode: 'automated_sync' },
    );
    await repo.verifyOrRejectOpportunity(apiOpp.opportunityId, {
      decision: 'officially_verified',
      actorId: 'reviewer_stage8',
      evidenceUrl: 'https://data.gov.in/catalog/stage8-sandbox-api',
    });

    const guidedOpp = await repo.upsertIngestedDraft(
      {
        externalSourceKey: 'stage8_guided_nsp_merit',
        sourceId: 'nsp_india',
        title: 'Stage 8 Guided Official Portal Scholarship',
        provider: 'Tamil Nadu Scholarship Directorate',
        sector: 'government',
        category: 'scholarship',
        regionCode: 'IN-TN',
        geographicScopeType: 'state',
        targetRoles: ['student'],
        eligibleGroups: ['Tamil Nadu Students'],
        whoCanApply: { en: 'Residents of Tamil Nadu' },
        summary: 'Guided portal state scheme requiring student receipt confirmation.',
        benefitSummary: 'Tuition reimbursement grant.',
        canonicalSourceUrl: 'https://scholarships.gov.in/public/stage8-guided',
        applicationUrl: 'https://scholarships.gov.in/public/stage8-guided/apply',
        publishedAtIso: publishedIso,
        integrationMode: 'guided_portal',
        applicationSchema: {
          schemeCode: 'TN-GUIDED-2026',
          portalName: 'TN e-District Scholarship Portal',
          fields: [
            { fieldKey: 'fullName', label: 'Student Name', profileKey: 'fullName', fieldType: 'text', required: true, sensitive: false },
          ],
          declarations: ['I agree to portal terms.'],
          termsAllowAutomation: false,
        },
        eligibilityRule: {
          type: 'rule',
          id: 'r_stage8_tn',
          field: 'regionCode',
          operator: 'in',
          value: ['IN-TN'],
          label: 'Resident of Tamil Nadu',
          isHardRequirement: true,
        },
        ruleSourceCitation: 'https://scholarships.gov.in/public/stage8-guided',
        educationLevels: ['undergraduate'],
        requiredDocuments: [],
        cycleLabel: 'AY 2026-27',
        deadlineAtIso: futureDeadline,
        provenance: {
          connectorId: 'nsp:stage8',
          sourceType: 'state_govt',
          sourceRecordId: 'stage8_guided_nsp_merit',
          fetchedAt: Date.now(),
          verifiedBy: 'human_reviewer',
          termsRespected: true,
        },
      },
      { mode: 'manual_document_import' },
    );
    await repo.verifyOrRejectOpportunity(guidedOpp.opportunityId, {
      decision: 'officially_verified',
      actorId: 'reviewer_stage8',
      evidenceUrl: 'https://scholarships.gov.in/public/stage8-guided',
    });

    const env = loadEnv({
      PORT: '8787',
      GEMINI_API_KEY: '',
      ADMIN_API_TOKEN: ADMIN_TOKEN,
    });
    const app = await createServerApp({
      db,
      env,
      logger: false,
      supabaseAuthClient: null,
      officialApiAdapters: [new MockAuthorizedScholarshipApi(false)],
    });

    // Register two separate students for RLS / owner isolation verification
    const regA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'stage8.studentA@ananta.edu',
        password: 'StrongPassword#2026',
        displayName: 'Ananya Sundaram',
      },
    });
    expect(regA.statusCode).toBe(201);
    const tokenA = regA.json().token as string;
    const subjectA = regA.json().user.syncSubjectId as string;

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'stage8.studentB@ananta.edu',
        password: 'StrongPassword#2026',
        displayName: 'Other Student',
      },
    });
    expect(regB.statusCode).toBe(201);
    const tokenB = regB.json().token as string;

    // 1. Security guardrail: reject portal password or OTP storage attempts
    const credAttempt = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/draft',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        syncSubjectId: subjectA,
        opportunityId: apiOpp.opportunityId,
        portalStatus: 'preparing',
        draftPayload: {
          personalStatement: 'My genuine academic statement.',
          formAnswers: {
            fullName: 'Ananya Sundaram',
            portal_password: 'never_store_this_password',
          },
        },
      },
    });
    expect(credAttempt.statusCode).toBe(400);
    expect(credAttempt.json().error).toBe('SECURITY_CREDENTIAL_STORAGE_BLOCKED');

    // 2. Step 4: Gemini Application Preparation Assistant
    const prepRes = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/assist-prepare',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        syncSubjectId: subjectA,
        opportunityId: apiOpp.opportunityId,
        language: 'en',
        aiConsentGranted: true,
        customGoalsNote: 'research in sustainable water engineering',
      },
    });
    expect(prepRes.statusCode).toBe(200);
    const prepBody = prepRes.json();
    expect(prepBody.submitted).toBe(false);
    expect(prepBody.requiresStudentReview).toBe(true);
    expect(prepBody.personalStatementDraft).toContain('Stage 8 Sandbox Official API Scholarship');
    expect(typeof prepBody.scholarshipEssayDraft).toBe('string');
    expect(prepBody.scholarshipEssayDraft.length).toBeGreaterThan(20);
    expect(typeof prepBody.statementOfPurposeDraft).toBe('string');
    expect(prepBody.statementOfPurposeDraft.length).toBeGreaterThan(20);
    expect(typeof prepBody.financialNeedStatement).toBe('string');
    expect(typeof prepBody.careerGoalsStatement).toBe('string');
    expect(typeof prepBody.achievementSummary).toBe('string');
    expect(typeof prepBody.fallbackUsed).toBe('boolean');
    expect(prepBody.checklistItems.length).toBeGreaterThan(0);
    expect(prepBody.missingInfoDetected.some((m: string) => m.includes('Income Certificate'))).toBe(true);

    // 3. Save clean preparation draft ('preparing')
    const saveDraftRes = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/draft',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        syncSubjectId: subjectA,
        opportunityId: apiOpp.opportunityId,
        portalStatus: 'preparing',
        draftPayload: {
          personalStatement: prepBody.personalStatementDraft,
          applicationDescription: prepBody.applicationDescriptionDraft,
          formAnswers: { fullName: 'Ananya Sundaram', educationLevel: 'undergraduate' },
          checklistItems: prepBody.checklistItems,
        },
      },
    });
    expect(saveDraftRes.statusCode).toBe(201);
    const apiAppId = saveDraftRes.json().applicationId as string;
    expect(saveDraftRes.json().portalStatus).toBe('preparing');
    expect(saveDraftRes.json().submissionMethod).toBe('official_api');

    // 4. Non-fabrication rule: cannot mark submitted/approved without receipt/evidence
    const fakeSubmittedRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/applications/${apiAppId}/status`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { portalStatus: 'submitted' },
    });
    expect(fakeSubmittedRes.statusCode).toBe(422);
    expect(fakeSubmittedRes.json().error).toBe('EVIDENCE_REQUIRED_FOR_SUBMISSION');

    // 4B. Invalid state transition rejected: cannot jump from 'preparing' directly to 'approved'
    const invalidJumpRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/applications/${apiAppId}/status`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        portalStatus: 'approved',
        receiptReference: 'FAKE-JUMP-001',
      },
    });
    expect(invalidJumpRes.statusCode).toBe(422);
    expect(invalidJumpRes.json().error).toBe('INVALID_STATUS_TRANSITION');

    // 5. Step 5: Student Review must be confirmed
    const reviewFail = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/${apiAppId}/review`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { studentConfirmedAccuracy: false },
    });
    expect(reviewFail.statusCode).toBe(422);

    const reviewOk = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/${apiAppId}/review`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        studentConfirmedAccuracy: true,
        reviewedPersonalStatement: `${prepBody.personalStatementDraft} Edited and verified by me.`,
      },
    });
    expect(reviewOk.statusCode).toBe(200);
    expect(reviewOk.json().portalStatus).toBe('ready_for_review');
    expect(reviewOk.json().studentReviewedAt).toBeTruthy();

    // 6A. Official API sandbox submission requires explicit confirmation + declarations
    const unconfirmedSubmit = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/${apiAppId}/submit`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        cycleLabel: 'AY 2026-27',
        explicitFinalConfirmation: false,
        acceptedDeclarations: true,
        mappedFields: { educationLevel: 'undergraduate' },
      },
    });
    expect(unconfirmedSubmit.statusCode).toBe(200);
    expect(unconfirmedSubmit.json().submitted).toBe(false);
    expect(unconfirmedSubmit.json().errorCode).toBe('FINAL_CONFIRMATION_REQUIRED');

    const officialSubmitOk = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/${apiAppId}/submit`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        cycleLabel: 'AY 2026-27',
        explicitFinalConfirmation: true,
        acceptedDeclarations: true,
        mappedFields: { educationLevel: 'undergraduate' },
      },
    });
    expect(officialSubmitOk.statusCode).toBe(200);
    expect(officialSubmitOk.json().submitted).toBe(true);
    expect(officialSubmitOk.json().portalStatus).toBe('submitted');
    expect(officialSubmitOk.json().receiptReference).toMatch(/^MOCK-RCPT-/);
    expect(officialSubmitOk.json().confirmationEvidence.evidenceType).toBe('official_api_receipt');

    // 6C & 7. Guided official portal NEVER pretends to be submitted without manual confirmation evidence
    const guidedDraftRes = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/draft',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        syncSubjectId: subjectA,
        opportunityId: guidedOpp.opportunityId,
        portalStatus: 'draft',
        draftPayload: { personalStatement: 'TN portal application draft' },
      },
    });
    expect(guidedDraftRes.statusCode).toBe(201);
    const guidedAppId = guidedDraftRes.json().applicationId as string;

    const guidedSubmitHandoff = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/${guidedAppId}/submit`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        cycleLabel: 'AY 2026-27',
        explicitFinalConfirmation: true,
        acceptedDeclarations: true,
        mappedFields: { fullName: 'Ananya Sundaram' },
      },
    });
    expect(guidedSubmitHandoff.statusCode).toBe(200);
    expect(guidedSubmitHandoff.json().submitted).toBe(false);
    expect(guidedSubmitHandoff.json().portalStatus).toBe('awaiting_final_confirmation');
    expect(guidedSubmitHandoff.json().requiresHumanGate).toBe('manual_portal_submission');

    // Student records real portal confirmation receipt
    const evidenceRes = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/${guidedAppId}/evidence`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        submissionMethod: 'guided_portal',
        evidence: {
          evidenceType: 'student_receipt_reference',
          receiptReference: 'TN-EDIST-2026-88412',
          providerName: 'TN e-District Scholarship Portal',
        },
      },
    });
    expect(evidenceRes.statusCode).toBe(200);
    expect(evidenceRes.json().portalStatus).toBe('submitted');
    expect(evidenceRes.json().receiptReference).toBe('TN-EDIST-2026-88412');

    // 8. Stage 8 9-status transitions + Audit trail verification
    for (const nextStatus of [
      'under_review',
      'additional_information_required',
      'approved',
    ] as const) {
      const patchRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/applications/${guidedAppId}/status`,
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { portalStatus: nextStatus, notes: `Stage moved to ${nextStatus}` },
      });
      expect(patchRes.statusCode).toBe(200);
      expect(patchRes.json().portalStatus).toBe(nextStatus);
    }

    // Withdrawn allowed cleanly on apiAppId? Check withdraw status
    const withdrawRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/applications/${apiAppId}/status`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { portalStatus: 'withdrawn', notes: 'Chose another fellowship' },
    });
    expect(withdrawRes.statusCode).toBe(200);
    expect(withdrawRes.json().portalStatus).toBe('withdrawn');

    // Audit trail contains full history
    const auditRes = await app.inject({
      method: 'GET',
      url: `/api/v1/applications/${guidedAppId}`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(auditRes.statusCode).toBe(200);
    expect(auditRes.json().application.portalStatus).toBe('approved');
    expect(auditRes.json().history.length).toBeGreaterThanOrEqual(5);

    // Owner isolation: studentB cannot inspect or mutate studentA's application
    const crossRead = await app.inject({
      method: 'GET',
      url: `/api/v1/applications/${guidedAppId}`,
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(crossRead.statusCode).toBe(404);

    const crossPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/applications/${guidedAppId}/status`,
      headers: { authorization: `Bearer ${tokenB}` },
      payload: { portalStatus: 'rejected' },
    });
    expect(crossPatch.statusCode).toBe(404);

    // Approved terminal application cannot be reverted to 'preparing' by a student
    const revertTerminal = await app.inject({
      method: 'PATCH',
      url: `/api/v1/applications/${guidedAppId}/status`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { portalStatus: 'preparing' },
    });
    expect(revertTerminal.statusCode).toBe(422);
    expect(revertTerminal.json().error).toBe('INVALID_STATUS_TRANSITION');

    // Canonical lifecycle status is exposed alongside portalStatus
    const listSubsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/applications',
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(listSubsRes.statusCode).toBe(200);
    const guidedListed = (listSubsRes.json().items as Array<Record<string, unknown>>).find(
      (x) => x.applicationId === guidedAppId,
    );
    expect(guidedListed?.canonicalStatus).toBe('AWARDED');
  });
});
