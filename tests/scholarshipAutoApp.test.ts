import { beforeEach, describe, expect, it } from 'vitest';
import { AnantaCoreOrchestrator } from '../src/agents/anantaCore';
import {
  confirmAndExecuteScholarshipSubmission,
  recordManualOfficialReceipt,
} from '../src/agents/applicationExecutor';
import { computeSmartScholarshipNotifications } from '../src/agents/continuityAgent';
import type { DocumentIndexRecord, Opportunity, ProfileAttribute } from '../src/domain/schemas';
import { createInitialRoles, createSampleIntents } from '../src/domain/seed';
import { buildContinuityAssessments } from '../src/engine/continuity';
import { evaluateEligibility } from '../src/engine/eligibility';
import { generateVaultKey } from '../src/vault/crypto';
import { AnantaDatabase, ensureDatabaseSeeded } from '../src/vault/db';
import {
  decryptStructuredDraftPayload,
  grantApplicationConsent,
  revokeApplicationConsent,
} from '../src/vault/vaultService';

function createSyntheticScholarship(now = Date.now()): Opportunity {
  return {
    id: 'opp_test_merit_scholarship',
    title: 'Synthetic Merit Scholarship for Engineering',
    provider: 'Test Education Directorate',
    sector: 'government',
    category: 'scholarship',
    regionCode: 'IN-TN',
    targetRoles: ['student'],
    summary: 'Synthetic automated test scholarship verifying 4-state eligibility and consent prep.',
    benefitSummary: 'Annual tuition stipend.',
    benefitAmountText: 'Rs. 25,000 / year',
    sourceUrl: 'https://scholarships.gov.in/test-synthetic',
    applicationUrl: 'https://scholarships.gov.in/apply-synthetic',
    publishedAt: now - 86_400_000,
    integrationMode: 'guided_portal',
    applicationSchema: {
      schemeCode: 'TEST-SCHOLAR-01',
      portalName: 'Test Scholarship Portal',
      fields: [
        { fieldKey: 'educationLevel', label: 'Education Level', fieldType: 'select', required: true, options: ['undergraduate'], sensitive: false },
        { fieldKey: 'academicScorePercent', label: 'Marks (%)', fieldType: 'number', required: true, sensitive: false },
        { fieldKey: 'annualHouseholdIncomeUsd', label: 'Annual Family Income', fieldType: 'number', required: true, sensitive: true },
      ],
      declarations: ['I affirm accuracy of submitted academic records.'],
      termsAllowAutomation: false,
    },
    verificationStatus: 'officially_verified',
    isSampleFixture: false,
    lastVerifiedAt: now,
    opensAt: now - 86_400_000,
    deadlineAt: now + 15 * 86_400_000,
    renewalCycleDays: 365,
    eligibilityRule: {
      type: 'and',
      rules: [
        {
          type: 'rule',
          id: 'r_edu',
          field: 'educationLevel',
          operator: 'eq',
          value: 'undergraduate',
          label: 'Enrolled in undergraduate study',
          isHardRequirement: true,
        },
        {
          type: 'rule',
          id: 'r_income',
          field: 'annualHouseholdIncomeUsd',
          operator: 'lte',
          value: 6000,
          label: 'Family income within limit',
          isHardRequirement: true,
        },
        {
          type: 'rule',
          id: 'r_merit_soft',
          field: 'academicScorePercent',
          operator: 'gte',
          value: 75,
          label: 'Recommended 75%+ merit score',
          isHardRequirement: false,
        },
      ],
    },
    requiredDocuments: [
      { docType: 'income_certificate', label: 'Income Certificate', mandatory: true, maxAgeDays: 365 },
    ],
    steps: ['Prepare draft', 'Confirm on official portal'],
  };
}

describe('Phase 11 Frontend Scholarship Auto-Application Workflow', () => {
  let testDb: AnantaDatabase;

  beforeEach(async () => {
    testDb = new AnantaDatabase(`ananta_test_auto_${Date.now()}_${Math.random()}`);
    await ensureDatabaseSeeded(testDb);
  });

  it('evaluates 4 deterministic eligibility states and computes smart notifications without fabricating matches', () => {
    const opp = createSyntheticScholarship();
    const now = Date.now();
    const attr = (key: string, value: ProfileAttribute['value']): ProfileAttribute => ({
      key,
      label: key,
      value,
      category: 'education',
      source: 'user_entered',
      sensitivity: 'public_predicate',
      verifiedAt: now,
      expiresAt: null,
      updatedAt: now,
    });

    // 1. INSUFFICIENT_INFORMATION when fields are missing
    const insufficient = evaluateEligibility(opp.eligibilityRule, {
      regionCode: attr('regionCode', 'IN-TN'),
    });
    expect(insufficient.decision).toBe('INSUFFICIENT_INFORMATION');
    expect(insufficient.missingFields).toContain('educationLevel');

    // 2. NOT_ELIGIBLE when hard income fails
    const notEligible = evaluateEligibility(opp.eligibilityRule, {
      regionCode: attr('regionCode', 'IN-TN'),
      educationLevel: attr('educationLevel', 'undergraduate'),
      annualHouseholdIncomeUsd: attr('annualHouseholdIncomeUsd', 12000),
      academicScorePercent: attr('academicScorePercent', 85),
    });
    expect(notEligible.decision).toBe('NOT_ELIGIBLE');

    // 3. POTENTIALLY_ELIGIBLE when hard pass & soft fails
    const potentially = evaluateEligibility(opp.eligibilityRule, {
      regionCode: attr('regionCode', 'IN-TN'),
      educationLevel: attr('educationLevel', 'undergraduate'),
      annualHouseholdIncomeUsd: attr('annualHouseholdIncomeUsd', 3000),
      academicScorePercent: attr('academicScorePercent', 68),
    });
    expect(potentially.decision).toBe('POTENTIALLY_ELIGIBLE');

    // 4. ELIGIBLE when all pass
    const eligible = evaluateEligibility(opp.eligibilityRule, {
      regionCode: attr('regionCode', 'IN-TN'),
      educationLevel: attr('educationLevel', 'undergraduate'),
      annualHouseholdIncomeUsd: attr('annualHouseholdIncomeUsd', 3000),
      academicScorePercent: attr('academicScorePercent', 85),
    });
    expect(eligible.decision).toBe('ELIGIBLE');

    const assessments = buildContinuityAssessments(
      [opp],
      {
        regionCode: attr('regionCode', 'IN-TN'),
        educationLevel: attr('educationLevel', 'undergraduate'),
        annualHouseholdIncomeUsd: attr('annualHouseholdIncomeUsd', 3000),
        academicScorePercent: attr('academicScorePercent', 85),
      },
      [],
      [],
      ['student'],
    );
    const notifs = computeSmartScholarshipNotifications({
      assessments,
      existingNotifications: [],
      existingSubmissions: [],
    });
    expect(notifs).toHaveLength(1);
    expect(notifs[0]?.missingDocuments).toEqual(['Income Certificate']);
    expect(notifs[0]?.applicationMethod).toBe('Guided Official Portal');
  });

  it('enforces revocable consent, AES-GCM draft encryption, missing-info prompting, final confirmation & receipt duplicate lock', async () => {
    const opp = createSyntheticScholarship();
    const now = Date.now();
    const roles = createInitialRoles(now);
    const intents = createSampleIntents(now);
    const vaultKey = await generateVaultKey(true);
    const core = new AnantaCoreOrchestrator();

    const doc: DocumentIndexRecord = {
      id: 'doc_inc_1',
      docType: 'income_certificate',
      title: '2026 Family Income Certificate',
      mimeType: 'application/pdf',
      byteSize: 1024,
      opfsPath: 'doc_inc_1.enc',
      encrypted: true,
      ivBase64: 'iv',
      aadVersion: 1,
      storageBackend: 'opfs-worker',
      issuedAt: now - 10 * 86_400_000,
      expiresAt: now + 300 * 86_400_000,
      createdAt: now,
      updatedAt: now,
    };

    const consent = await grantApplicationConsent(
      {
        opportunityId: opp.id,
        opportunityTitle: opp.title,
        allowedActions: [
          'read_profile_fields',
          'access_required_documents',
          'prepare_application_draft',
        ],
      },
      testDb,
    );
    expect(consent.excludesLegalDeclarations).toBe(true);

    // Partial profile (missing academicScorePercent) -> agent asks rather than inventing
    const partialRes = await core.prepareScholarshipApplication({
      input: {
        opportunity: opp,
        roles,
        attributes: [
          {
            key: 'educationLevel',
            label: 'Education Level',
            value: 'undergraduate',
            category: 'education',
            source: 'user_entered',
            sensitivity: 'public_predicate',
            verifiedAt: now,
            expiresAt: null,
            updatedAt: now,
          },
          {
            key: 'annualHouseholdIncomeUsd',
            label: 'Income',
            value: 3500,
            category: 'financial',
            source: 'user_entered',
            sensitivity: 'pii_restricted',
            verifiedAt: now,
            expiresAt: null,
            updatedAt: now,
          },
        ],
        intents,
        documents: [doc],
        vaultLocked: false,
        vaultKey,
      },
      consent,
    });
    expect(partialRes.ok).toBe(true);
    expect(partialRes.data?.draft.readyForConfirmation).toBe(false);
    expect(partialRes.data?.draft.missingFields.length).toBe(1);
    // Sensitive fields must NOT sit in plaintext when vaultKey is active
    expect(partialRes.data?.draft.plaintextFields).toBeNull();
    expect(partialRes.data?.draft.encryptedBlob).not.toBeNull();

    // Provide user-entered academic score -> decrypts & validates cleanly
    const readyRes = await core.prepareScholarshipApplication({
      input: {
        opportunity: opp,
        roles,
        attributes: [
          {
            key: 'educationLevel',
            label: 'Education Level',
            value: 'undergraduate',
            category: 'education',
            source: 'user_entered',
            sensitivity: 'public_predicate',
            verifiedAt: now,
            expiresAt: null,
            updatedAt: now,
          },
          {
            key: 'annualHouseholdIncomeUsd',
            label: 'Income',
            value: 3500,
            category: 'financial',
            source: 'user_entered',
            sensitivity: 'pii_restricted',
            verifiedAt: now,
            expiresAt: null,
            updatedAt: now,
          },
        ],
        intents,
        documents: [doc],
        vaultLocked: false,
        vaultKey,
        userProvidedFields: { academicScorePercent: 88 },
      },
      consent,
    });
    expect(readyRes.data?.draft.readyForConfirmation).toBe(true);
    const decrypted = await decryptStructuredDraftPayload(
      vaultKey,
      readyRes.data!.draft.id,
      readyRes.data!.draft.encryptedBlob!,
    );
    expect(decrypted.academicScorePercent).toBe(88);

    // Final confirmation check + guided portal handoff + receipt persistence + duplicate guard
    await expect(
      confirmAndExecuteScholarshipSubmission(
        {
          opportunity: opp,
          draft: readyRes.data!.draft,
          consent,
          mappedFields: readyRes.data!.mappedFields,
          explicitFinalConfirmation: false,
          acceptedDeclarations: true,
        },
        testDb,
      ),
    ).rejects.toThrow(/Final submission cancelled/);

    const exec = await confirmAndExecuteScholarshipSubmission(
      {
        opportunity: opp,
        draft: readyRes.data!.draft,
        consent,
        mappedFields: readyRes.data!.mappedFields,
        explicitFinalConfirmation: true,
        acceptedDeclarations: true,
      },
      testDb,
    );
    expect(exec.submitted).toBe(false);
    expect(exec.requiresHumanGate).toBe('manual_portal_submission');

    const recorded = await recordManualOfficialReceipt(
      { opportunity: opp, receiptReference: 'TN-SCH-9910' },
      testDb,
    );
    expect(recorded.portalStatus).toBe('submitted');
    expect(recorded.receiptReference).toBe('TN-SCH-9910');

    const dupAttempt = await confirmAndExecuteScholarshipSubmission(
      {
        opportunity: opp,
        draft: readyRes.data!.draft,
        consent,
        mappedFields: readyRes.data!.mappedFields,
        explicitFinalConfirmation: true,
        acceptedDeclarations: true,
      },
      testDb,
    );
    expect(dupAttempt.duplicateBlocked).toBe(true);

    // Revoking consent immediately wipes drafts & blocks preparation
    await revokeApplicationConsent(consent.id, opp.id, testDb);
    const storedConsent = await testDb.consentGrants.get(consent.id);
    const blockedAfterRevoke = await core.prepareScholarshipApplication({
      input: {
        opportunity: opp,
        roles,
        attributes: [],
        intents,
        documents: [doc],
        vaultLocked: false,
        vaultKey,
      },
      consent: storedConsent ?? null,
    });
    expect(blockedAfterRevoke.ok).toBe(false);
    expect(blockedAfterRevoke.error?.code).toBe('CONSENT_REQUIRED');
  });

  it('blocks sample and unverified opportunities from submission and receipt tracking', async () => {
    const sample = {
      ...createSyntheticScholarship(),
      isSampleFixture: true,
      verificationStatus: 'sample_fixture' as const,
    };

    await expect(
      confirmAndExecuteScholarshipSubmission(
        {
          opportunity: sample,
          draft: {} as never,
          consent: null,
          mappedFields: {},
          explicitFinalConfirmation: true,
          acceptedDeclarations: true,
        },
        testDb,
      ),
    ).rejects.toThrow(/sample or has not been officially verified/);

    await expect(
      recordManualOfficialReceipt(
        { opportunity: sample, receiptReference: 'FAKE-RECEIPT-001' },
        testDb,
      ),
    ).rejects.toThrow(/sample or has not been officially verified/);
  });

});
