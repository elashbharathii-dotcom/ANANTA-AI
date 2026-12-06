import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConsentGrant, DocumentIndexRecord, Opportunity, ProfileAttribute } from '../src/domain/schemas';
import { ContinuityHub } from '../src/ui/ContinuityHub';
import { ScholarshipApplicationModal } from '../src/ui/ScholarshipApplicationModal';
import { ThemeProvider } from '../src/ui/primitives/ThemeContext';

const now = Date.now();

const csssRealOpportunity: Opportunity = {
  id: 'aaaa1111-2222-4333-8444-555566667777',
  title: 'PM-USP Central Sector Scheme of Scholarship for College and University Students (CSSS)',
  provider: 'Department of Higher Education, Ministry of Education (NSP)',
  sector: 'government',
  category: 'scholarship',
  regionCode: 'IN',
  targetRoles: ['student'],
  summary:
    'PM-USP Central Sector Scheme administered on scholarships.gov.in for regular UG/PG students above the 80th percentile in Class 12 with family income <= ₹4.5L.',
  benefitSummary: '₹12,000/year during UG; ₹20,000/year at PG/4th-5th year',
  benefitAmountText: '₹12,000 – ₹20,000 / year',
  sourceUrl: 'https://scholarships.gov.in',
  applicationUrl: 'https://scholarships.gov.in',
  integrationMode: 'guided_portal',
  applicationSchema: {
    schemeCode: 'PM_USP_CSSS',
    portalName: 'National Scholarship Portal (scholarships.gov.in)',
    termsAllowAutomation: false,
    declarations: [
      'I passed Class XII without taking a gap year and am enrolled in a regular full-time course.',
    ],
    fields: [
      { fieldKey: 'fullName', label: 'Applicant Full Name (as per Class X/XII & Aadhaar)', profileKey: 'fullName', fieldType: 'text', required: true, sensitive: false },
      { fieldKey: 'dateOfBirth', label: 'Date of Birth (Class X Certificate)', profileKey: 'dateOfBirth', fieldType: 'date', required: true, sensitive: false },
      { fieldKey: 'otrId', label: 'NSP 14-Digit One Time Registration (OTR) ID', profileKey: 'otrId', fieldType: 'text', pattern: '^[A-Za-z0-9-]{8,24}$', required: true, sensitive: true },
      { fieldKey: 'regionCode', label: 'Domicile State / UT Code (e.g. IN-TN)', profileKey: 'regionCode', fieldType: 'text', required: true, sensitive: false },
      { fieldKey: 'educationLevel', label: 'Regular Full-Time Degree Level', profileKey: 'educationLevel', fieldType: 'select', options: ['undergraduate', 'postgraduate'], required: true, sensitive: false },
      { fieldKey: 'courseOrStream', label: 'Course / Stream (Regular UG/PG/Professional)', profileKey: 'courseType', fieldType: 'text', required: true, sensitive: false },
      { fieldKey: 'institutionName', label: 'Recognized College / University Name', profileKey: 'institutionName', fieldType: 'text', required: true, sensitive: false },
      { fieldKey: 'academicScorePercent', label: 'Class XII Qualifying Score (>= 80%)', profileKey: 'academicScorePercent', fieldType: 'number', required: true, sensitive: false },
      { fieldKey: 'annualHouseholdIncomeInr', label: 'Annual Family Income in INR (<= 450000)', profileKey: 'annualHouseholdIncomeInr', fieldType: 'number', required: true, sensitive: true },
      { fieldKey: 'bankPassbookReady', label: 'NPCI / Aadhaar-Seeded Bank Account Ready', profileKey: 'bankPassbookReady', fieldType: 'boolean', required: true, sensitive: true },
    ],
  },
  verificationStatus: 'officially_verified',
  isSampleFixture: false,
  lastVerifiedAt: now,
  opensAt: null,
  deadlineAt: null,
  renewalCycleDays: 365,
  eligibilityRule: {
    type: 'and',
    rules: [
      { type: 'rule', id: 'csss_edu', field: 'educationLevel', operator: 'in', value: ['undergraduate', 'postgraduate'], label: 'Enrolled in regular UG or PG degree', isHardRequirement: true },
      { type: 'rule', id: 'csss_income', field: 'annualHouseholdIncomeInr', operator: 'lte', value: 450000, label: 'Family income <= ₹4.5L', isHardRequirement: true },
      { type: 'rule', id: 'csss_marks', field: 'academicScorePercent', operator: 'gte', value: 80, label: 'Class 12 >= 80%', isHardRequirement: true },
    ],
  },
  requiredDocuments: [
    { docType: 'identity_proof', label: 'Aadhaar Card & 14-Digit NSP OTR Verification', mandatory: true, maxAgeDays: null },
    { docType: 'academic_transcript', label: 'Class XII Marksheet (>= 80th Percentile)', mandatory: true, maxAgeDays: null },
    { docType: 'income_certificate', label: 'Family Income Certificate (<= ₹4.5L)', mandatory: true, maxAgeDays: 365 },
    { docType: 'enrollment_proof', label: 'Institute Bonafide Student Certificate', mandatory: true, maxAgeDays: 365 },
    { docType: 'bank_passbook', label: 'Aadhaar-Seeded Bank Passbook', mandatory: true, maxAgeDays: null },
  ],
  steps: [
    'Generate 14-digit OTR via AadhaarFaceRD FaceAuth on scholarships.gov.in.',
    'Submit PM-USP CSSS Fresh application and obtain official NSP Application ID.',
  ],
};

const studentAttributes: ProfileAttribute[] = [
  { key: 'fullName', label: 'Full Name', value: 'Ananya Sundaram', category: 'demographics', sensitivity: 'pii_restricted', source: 'user_entered', verifiedAt: null, updatedAt: now, expiresAt: null },
  { key: 'dateOfBirth', label: 'Date of Birth', value: '2007-05-14', category: 'demographics', sensitivity: 'pii_restricted', source: 'user_entered', verifiedAt: null, updatedAt: now, expiresAt: null },
  { key: 'otrId', label: 'NSP OTR ID', value: '20269988776655', category: 'demographics', sensitivity: 'pii_restricted', source: 'user_entered', verifiedAt: null, updatedAt: now, expiresAt: null },
  { key: 'regionCode', label: 'State', value: 'IN-TN', category: 'demographics', sensitivity: 'public_predicate', source: 'user_entered', verifiedAt: null, updatedAt: now, expiresAt: null },
  { key: 'educationLevel', label: 'Education Level', value: 'undergraduate', category: 'education', sensitivity: 'public_predicate', source: 'user_entered', verifiedAt: null, updatedAt: now, expiresAt: null },
  { key: 'courseType', label: 'Course', value: 'engineering', category: 'education', sensitivity: 'public_predicate', source: 'user_entered', verifiedAt: null, updatedAt: now, expiresAt: null },
  { key: 'institutionName', label: 'Institution', value: 'Anna University CEG', category: 'education', sensitivity: 'public_predicate', source: 'user_entered', verifiedAt: null, updatedAt: now, expiresAt: null },
  { key: 'academicScorePercent', label: 'Class XII %', value: 91, category: 'education', sensitivity: 'public_predicate', source: 'user_entered', verifiedAt: null, updatedAt: now, expiresAt: null },
  { key: 'annualHouseholdIncomeInr', label: 'Family Income', value: 280000, category: 'financial', sensitivity: 'pii_restricted', source: 'user_entered', verifiedAt: null, updatedAt: now, expiresAt: null },
  { key: 'bankPassbookReady', label: 'DBT Ready', value: true, category: 'financial', sensitivity: 'pii_restricted', source: 'user_entered', verifiedAt: null, updatedAt: now, expiresAt: null },
];

const readyDocs: DocumentIndexRecord[] = [
  { id: 'd1', title: 'Aadhaar OTR', docType: 'identity_proof', mimeType: 'application/pdf', byteSize: 1024, encrypted: false, ivBase64: null, storageBackend: 'memory-fallback', opfsPath: 'opfs/d1.pdf', issuedAt: now, expiresAt: null, createdAt: now, updatedAt: now },
  { id: 'd2', title: 'Class 12 Marksheet', docType: 'academic_transcript', mimeType: 'application/pdf', byteSize: 1024, encrypted: false, ivBase64: null, storageBackend: 'memory-fallback', opfsPath: 'opfs/d2.pdf', issuedAt: now, expiresAt: null, createdAt: now, updatedAt: now },
  { id: 'd3', title: 'Income Certificate', docType: 'income_certificate', mimeType: 'application/pdf', byteSize: 1024, encrypted: false, ivBase64: null, storageBackend: 'memory-fallback', opfsPath: 'opfs/d3.pdf', issuedAt: now, expiresAt: now + 86_400_000, createdAt: now, updatedAt: now },
  { id: 'd4', title: 'Bonafide Certificate', docType: 'enrollment_proof', mimeType: 'application/pdf', byteSize: 1024, encrypted: false, ivBase64: null, storageBackend: 'memory-fallback', opfsPath: 'opfs/d4.pdf', issuedAt: now, expiresAt: now + 86_400_000, createdAt: now, updatedAt: now },
  { id: 'd5', title: 'Bank Passbook', docType: 'bank_passbook', mimeType: 'application/pdf', byteSize: 1024, encrypted: false, ivBase64: null, storageBackend: 'memory-fallback', opfsPath: 'opfs/d5.pdf', issuedAt: now, expiresAt: null, createdAt: now, updatedAt: now },
];

const consent: ConsentGrant = {
  id: 'consent_ananta5_csss',
  scope: 'application_preparation',
  opportunityId: csssRealOpportunity.id,
  purpose: 'PM-USP CSSS real workflow preparation',
  allowedActions: ['read_profile_fields', 'access_required_documents', 'prepare_application_draft', 'use_authorised_integration'],
  grantedAt: now - 5_000,
  expiresAt: now + 3_600_000,
  revokedAt: null,
  excludesLegalDeclarations: true,
};

describe('ANANTA AI 5.0 Milestone UI — Complete PM-USP CSSS Guided Workflow & Confirmation Evidence', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('maps personal/academic/income/domicile fields, hands off to scholarships.gov.in, requires confirmation before saving reference ID & date, and updates tracker honestly', async () => {
    const appId = 'bbbb1111-2222-4333-8444-555566667777';
    let evidenceRecorded = false;
    let recordedRef = '';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/applications/draft')) {
        return new Response(
          JSON.stringify({
            applicationId: appId,
            portalStatus: 'ready_for_review',
            submissionMethod: 'guided_portal',
            officialDeadlineAt: null,
            destinationUrl: 'https://scholarships.gov.in',
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/review')) {
        return new Response(
          JSON.stringify({ applicationId: appId, portalStatus: 'ready_for_review', studentReviewedAt: new Date().toISOString() }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/submissions/execute')) {
        return new Response(
          JSON.stringify({
            submitted: false,
            portalStatus: 'awaiting_final_confirmation',
            requiresHumanGate: 'manual_portal_submission',
            destinationUrl: 'https://scholarships.gov.in',
            message: 'Guided official portal handoff ready. Submit directly on scholarships.gov.in.',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/submissions/record-receipt') || url.includes('/evidence')) {
        evidenceRecorded = true;
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          receiptReference?: string;
          evidence?: { receiptReference?: string };
        };
        recordedRef = body.receiptReference ?? body.evidence?.receiptReference ?? '';
        return new Response(
          JSON.stringify({ applicationId: appId, portalStatus: 'submitted', receiptReference: recordedRef }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === '/api/v1/applications') {
        return new Response(
          JSON.stringify({
            items: evidenceRecorded
              ? [
                  {
                    applicationId: appId,
                    opportunityId: csssRealOpportunity.id,
                    schemeId: 'PM_USP_CSSS',
                    receiptReference: recordedRef,
                    portalName: 'National Scholarship Portal (scholarships.gov.in)',
                    portalStatus: 'submitted',
                    stage: 'submitted',
                    submissionMethod: 'guided_portal',
                    confirmationEvidence: {
                      evidenceType: 'student_receipt_reference',
                      receiptReference: recordedRef,
                      capturedAtIso: new Date().toISOString(),
                    },
                    draftPayload: {},
                    aiAssistanceNotes: null,
                    studentReviewedAt: new Date().toISOString(),
                    confirmedByProvider: false,
                    officialDeadlineAt: null,
                    submittedAt: new Date().toISOString(),
                    nextActionAt: null,
                    renewalAt: null,
                    notes: null,
                  },
                ]
              : [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const onComplete = vi.fn();
    render(
      <ThemeProvider>
        <ScholarshipApplicationModal
          open={true}
          opportunity={csssRealOpportunity}
          roles={[{ id: 'r1', slug: 'student', label: 'Student', description: 'Student', isCustom: false, isActive: true, priority: 1, updatedAt: now }]}
          attributes={studentAttributes}
          intents={[]}
          documents={readyDocs}
          consentGrants={[consent]}
          vaultLocked={false}
          vaultKey={null}
          locale="en"
          presentationMode="detailed"
          onClose={() => {}}
          onSubmissionComplete={onComplete}
        />
      </ThemeProvider>,
    );

    // Confirm mapped Personal, Academic, Income & Domicile fields + Draft Ready
    await waitFor(() => {
      expect(screen.getByText(/Draft complete — ready for final review/i)).toBeInTheDocument();
      expect(screen.getByDisplayValue('Ananya Sundaram')).toBeInTheDocument();
      expect(screen.getByDisplayValue('Anna University CEG')).toBeInTheDocument();
    });

    // Review -> Accept Declarations -> Execute Guided Handoff
    fireEvent.click(screen.getByRole('button', { name: /Review Final Confirmation/i }));
    await waitFor(() => {
      expect(screen.getByText(/Student Accuracy Review/i)).toBeInTheDocument();
    });
    screen.getAllByRole('checkbox').forEach((cb) => fireEvent.click(cb));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & Execute Application Step/i }));

    // Guided Portal Handoff (NEVER claims automatically submitted)
    await waitFor(() => {
      expect(screen.getByText(/Ready on Official Portal/i)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Open Official Portal/i })).toHaveAttribute(
        'href',
        'https://scholarships.gov.in',
      );
    });

    const saveReceiptBtn = screen.getByRole('button', { name: /Record Official Receipt/i });
    expect(saveReceiptBtn).toBeDisabled();

    // Student enters Reference ID WITHOUT confirmation checkbox -> button must stay disabled
    fireEvent.change(screen.getByPlaceholderText(/NSP-TN-2026-88412/i), {
      target: { value: 'TN20262700194821' },
    });
    expect(saveReceiptBtn).toBeDisabled();

    // Confirm personal submission & save evidence
    fireEvent.click(screen.getByRole('checkbox'));
    expect(saveReceiptBtn).not.toBeDisabled();
    fireEvent.click(saveReceiptBtn);

    await waitFor(() => {
      expect(screen.getByText(/Tracker updated to/i)).toBeInTheDocument();
      expect(evidenceRecorded).toBe(true);
      expect(recordedRef).toBe('TN20262700194821');
    });

    // Render ContinuityHub Tracker and verify honest status label "Submitted — student confirmed"
    render(
      <ThemeProvider>
        <ContinuityHub
          roles={[{ id: 'r1', slug: 'student', label: 'Student', description: 'Student', isCustom: false, isActive: true, priority: 1, updatedAt: now }]}
          intents={[]}
          activeIntentId={null}
          documents={readyDocs}
          reminders={[]}
          assessments={[]}
          onSelectActiveIntent={async () => {}}
          onAdvanceStage={async () => {}}
          onStartTracking={async () => {}}
          onOpenDetail={() => {}}
          onOpenGuidance={() => {}}
          onNavigateTab={() => {}}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Submitted — student confirmed').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText('TN20262700194821')).toBeInTheDocument();
    });
  });
});
