import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConsentGrant, Opportunity } from '../src/domain/schemas';
import { ContinuityHub } from '../src/ui/ContinuityHub';
import { ScholarshipApplicationModal } from '../src/ui/ScholarshipApplicationModal';
import { ThemeProvider } from '../src/ui/primitives/ThemeContext';

const now = Date.now();

const sampleOpportunity: Opportunity = {
  id: '33333333-3333-4333-8333-333333333333',
  title: 'AICTE Pragati Scholarship (Stage 8 UI Test)',
  provider: 'AICTE India',
  sector: 'government',
  category: 'scholarship',
  regionCode: 'IN',
  targetRoles: ['student'],
  summary: 'Merit assistance for undergraduate degree students.',
  benefitSummary: 'Rs. 50,000 per annum.',
  benefitAmountText: 'Rs. 50,000 / year',
  sourceUrl: 'https://scholarships.gov.in/pragati',
  applicationUrl: 'https://scholarships.gov.in/pragati/apply',
  publishedAt: now - 86_400_000,
  integrationMode: 'guided_portal',
  applicationSchema: {
    schemeCode: 'AICTE-PRAGATI-2026',
    portalName: 'National Scholarship Portal (NSP)',
    fields: [
      {
        fieldKey: 'educationLevel',
        label: 'Education Level',
        fieldType: 'select',
        required: true,
        options: ['undergraduate'],
        sensitive: false,
      },
    ],
    declarations: ['I affirm all submitted records are accurate.'],
    termsAllowAutomation: false,
  },
  verificationStatus: 'officially_verified',
  isSampleFixture: false,
  lastVerifiedAt: now,
  opensAt: now - 86_400_000,
  deadlineAt: now + 20 * 86_400_000,
  renewalCycleDays: 365,
  eligibilityRule: {
    type: 'rule',
    id: 'r_edu',
    field: 'educationLevel',
    operator: 'eq',
    value: 'undergraduate',
    label: 'Undergraduate student',
    isHardRequirement: true,
  },
  educationLevels: ['undergraduate'],
  requiredDocuments: [],
  steps: ['Submit on NSP and verify OTP to save acknowledgement ID.'],
};

const activeConsent: ConsentGrant = {
  id: 'consent_stage8_ui_1',
  scope: 'application_preparation',
  opportunityId: sampleOpportunity.id,
  purpose: 'Stage 8 test draft preparation',
  allowedActions: [
    'read_profile_fields',
    'access_required_documents',
    'prepare_application_draft',
    'use_authorised_integration',
  ],
  grantedAt: now - 10_000,
  expiresAt: now + 3_600_000,
  revokedAt: null,
  excludesLegalDeclarations: true,
};

describe('Stage 8 UI — 8-Step Application Modal, Gemini Personal Statement & 9-Status Tracker', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders Stage 8 modal progress bar, triggers Gemini Assist personal statement, and requires student accuracy confirmation before submission', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/applications/assist-prepare')) {
        return new Response(
          JSON.stringify({
            agent: 'application_preparation',
            opportunityId: sampleOpportunity.id,
            title: sampleOpportunity.title,
            provider: sampleOpportunity.provider,
            officialDeadlineAt: new Date(now + 20 * 86_400_000).toISOString(),
            officialPortalUrl: sampleOpportunity.applicationUrl,
            eligibilityStatus: 'eligible',
            eligibilityLabel: 'Eligible',
            personalStatementDraft:
              'AI Draft: Applying for AICTE Pragati Scholarship to complete B.E. studies.',
            applicationDescriptionDraft: 'Prepared application package for AICTE Pragati Scholarship.',
            prefilledFormFields: [],
            checklistItems: [{ id: 'income_certificate', label: 'Income Certificate', required: true, completed: false, statusLabel: 'Upload needed' }],
            missingInfoDetected: ['Missing required document in Vault: Income Certificate'],
            requiresStudentReview: true,
            submitted: false,
            aiDraftNotice: 'AI-assisted draft — review and confirm before submission.',
            geminiUsed: false,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/applications/draft')) {
        return new Response(
          JSON.stringify({
            applicationId: '44444444-4444-4444-8444-444444444444',
            portalStatus: 'preparing',
            submissionMethod: 'guided_portal',
            officialDeadlineAt: null,
            destinationUrl: sampleOpportunity.applicationUrl,
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    render(
      <ThemeProvider>
        <ScholarshipApplicationModal
          open={true}
          opportunity={sampleOpportunity}
          roles={[
            {
              id: 'r1',
              slug: 'student',
              label: 'Student',
              description: 'Student role',
              isCustom: false,
              isActive: true,
              priority: 1,
              updatedAt: now,
            },
          ]}
          attributes={[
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
          ]}
          intents={[]}
          documents={[]}
          consentGrants={[activeConsent]}
          vaultLocked={false}
          vaultKey={null}
          locale="en"
          presentationMode="detailed"
          onClose={() => {}}
        />
      </ThemeProvider>,
    );

    // Visual 4-phase Stage 8 stepper visible
    expect(screen.getByText(/1\. Eligibility & Consent/i)).toBeInTheDocument();
    expect(screen.getByText(/2\. Prepare & Gemini/i)).toBeInTheDocument();
    expect(screen.getByText(/3\. Student Review/i)).toBeInTheDocument();
    expect(screen.getByText(/4\. Submit & Evidence/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Assist with Gemini/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Assist with Gemini/i }));
    await waitFor(() => {
      expect(
        screen.getByDisplayValue(/AI Draft: Applying for AICTE Pragati Scholarship/i),
      ).toBeInTheDocument();
      expect(screen.getByText(/Missing info detected:/i)).toBeInTheDocument();
    });

    // Advance to Student Review
    fireEvent.click(screen.getByRole('button', { name: /Review Final Confirmation/i }));

    await waitFor(() => {
      expect(screen.getByText(/Student Accuracy Review/i)).toBeInTheDocument();
    });

    // Submit button must remain disabled until all 3 checkboxes (accuracy review + declarations + final confirmation) are ticked
    const executeBtn = screen.getByRole('button', { name: /Confirm & Execute Application Step/i });
    expect(executeBtn).toBeDisabled();

    const checkboxes = screen.getAllByRole('checkbox');
    checkboxes.forEach((cb) => fireEvent.click(cb));
    expect(executeBtn).not.toBeDisabled();
  });

  it('displays 9-status Stage 8 pipeline strip and blocks invalid submitted status updates without confirmation evidence', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/v1/applications' && (!init || !init.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                applicationId: '55555555-5555-4555-8555-555555555555',
                opportunityId: sampleOpportunity.id,
                schemeId: 'AICTE-PRAGATI-2026',
                receiptReference: null,
                portalName: 'National Scholarship Portal (NSP)',
                portalStatus: 'ready_for_review',
                stage: 'ready_to_apply',
                submissionMethod: 'guided_portal',
                confirmationEvidence: null,
                draftPayload: { personalStatement: 'Verified statement draft.' },
                aiAssistanceNotes: null,
                studentReviewedAt: new Date().toISOString(),
                confirmedByProvider: false,
                officialDeadlineAt: null,
                submittedAt: null,
                nextActionAt: null,
                renewalAt: null,
                notes: null,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/status') && init?.method === 'PATCH') {
        return new Response(
          JSON.stringify({
            error: 'EVIDENCE_REQUIRED_FOR_SUBMISSION',
            message: 'Cannot transition to submitted without an official receipt reference.',
          }),
          { status: 422, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    render(
      <ThemeProvider>
        <ContinuityHub
          roles={[
            {
              id: 'r1',
              slug: 'student',
              label: 'Student',
              description: 'Student role',
              isCustom: false,
              isActive: true,
              priority: 1,
              updatedAt: now,
            },
          ]}
          intents={[]}
          activeIntentId={null}
          documents={[]}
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
      expect(screen.getByText(/9-Status Official Pipeline/i)).toBeInTheDocument();
      expect(screen.getByText(/National Scholarship Portal \(NSP\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Pending official portal confirmation/i)).toBeInTheDocument();
    });

    const select = screen.getByLabelText(/Update status for National Scholarship Portal/i);
    fireEvent.change(select, { target: { value: 'submitted' } });

    await waitFor(() => {
      expect(
        screen.getByText(/Cannot transition to submitted without an official receipt reference/i),
      ).toBeInTheDocument();
    });
  });
});
