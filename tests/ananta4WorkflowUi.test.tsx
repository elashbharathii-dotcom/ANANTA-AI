import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConsentGrant, Opportunity } from '../src/domain/schemas';
import { ContinuityHub } from '../src/ui/ContinuityHub';
import { ScholarshipApplicationModal } from '../src/ui/ScholarshipApplicationModal';
import { ThemeProvider } from '../src/ui/primitives/ThemeContext';

const now = Date.now();

const realOpp: Opportunity = {
  id: '99999999-9999-4999-8999-999999999999',
  title: 'AICTE Pragati Scholarship Scheme (B.Tech Degree)',
  provider: 'All India Council for Technical Education (AICTE via NSP)',
  sector: 'government',
  category: 'scholarship',
  regionCode: 'IN',
  targetRoles: ['student'],
  summary: 'Merit assistance for girl students in AICTE-approved technical degrees.',
  benefitSummary: '₹50,000 per annum',
  benefitAmountText: '₹50,000 / year',
  sourceUrl: 'https://www.aicte-india.org',
  applicationUrl: 'https://scholarships.gov.in',
  dataFreshnessStatus: 'cached',
  integrationMode: 'guided_portal',
  applicationSchema: {
    schemeCode: 'AICTE-PRAGATI',
    portalName: 'National Scholarship Portal (NSP)',
    fields: [],
    declarations: ['I affirm all submitted details match my originals.'],
    termsAllowAutomation: false,
  },
  verificationStatus: 'officially_verified',
  isSampleFixture: false,
  lastVerifiedAt: now,
  opensAt: now - 86_400_000,
  deadlineAt: now + 30 * 86_400_000,
  renewalCycleDays: 365,
  eligibilityRule: {
    type: 'rule',
    id: 'r_ug',
    field: 'educationLevel',
    operator: 'eq',
    value: 'undergraduate',
    label: 'Undergraduate technical degree',
    isHardRequirement: true,
  },
  educationLevels: ['undergraduate'],
  requiredDocuments: [
    { docType: 'income_certificate', label: 'Family Income Certificate', mandatory: true, maxAgeDays: 365 },
  ],
  steps: [
    'Complete NSP OTR registration on scholarships.gov.in.',
    'Submit application directly on scholarships.gov.in and store receipt ID.',
  ],
};

const activeConsent: ConsentGrant = {
  id: 'consent_ananta4_1',
  scope: 'application_preparation',
  opportunityId: realOpp.id,
  purpose: 'Prepare official application draft and checklist',
  allowedActions: [
    'read_profile_fields',
    'access_required_documents',
    'prepare_application_draft',
    'use_authorised_integration',
  ],
  grantedAt: now - 5_000,
  expiresAt: now + 3_600_000,
  revokedAt: null,
  excludesLegalDeclarations: true,
};

describe('ANANTA AI 4.0 — Real Application Checklist, Official Walkthrough, Honesty & 9-Status Tracker UI', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders personalized document checklist without claiming government verification and saves Application in progress', async () => {
    const draftCalls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/applications/draft')) {
        draftCalls.push(String(init?.body ?? ''));
        return new Response(
          JSON.stringify({
            applicationId: '88888888-8888-4888-8888-888888888888',
            portalStatus: 'in_progress',
            submissionMethod: 'guided_portal',
            officialDeadlineAt: null,
            destinationUrl: realOpp.applicationUrl,
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    render(
      <ScholarshipApplicationModal
        open={true}
        opportunity={realOpp}
        roles={[{ id: 'r1', slug: 'student', label: 'Student', description: 'Student', isCustom: false, isActive: true, priority: 1, updatedAt: now }]}
        attributes={[]}
        intents={[]}
        documents={[]}
        consentGrants={[activeConsent]}
        vaultLocked={false}
        vaultKey={null}
        locale="en"
        presentationMode="detailed"
        onQuickUploadDocument={async () => {}}
        onClose={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Personalized Document Checklist & Completeness Check/i)).toBeInTheDocument();
      expect(screen.getByText(/Checks Vault presence only — portal verifies originals/i)).toBeInTheDocument();
      expect(screen.getByText(/Step-by-Step Official Application Walkthrough/i)).toBeInTheDocument();
      expect(screen.getByText(/CAPTCHA, OTP, and Aadhaar gates are never bypassed/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Save Application in Progress/i }));
    await waitFor(() => {
      expect(draftCalls.length).toBeGreaterThanOrEqual(1);
      expect(draftCalls[0]).toContain('"in_progress"');
    });
  });

  it('displays student-confirmed vs officially confirmed badges across the 9 tracker statuses', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/v1/applications') {
        return new Response(
          JSON.stringify({
            items: [
              {
                applicationId: '77777777-7777-4777-8777-777777777777',
                opportunityId: realOpp.id,
                schemeId: 'AICTE-PRAGATI',
                receiptReference: 'NSP2026-99123',
                portalName: 'National Scholarship Portal (NSP)',
                portalStatus: 'submitted',
                stage: 'submitted',
                submissionMethod: 'guided_portal',
                confirmationEvidence: {
                  evidenceType: 'student_receipt_reference',
                  receiptReference: 'NSP2026-99123',
                  capturedAtIso: new Date().toISOString(),
                },
                draftPayload: {},
                aiAssistanceNotes: null,
                studentReviewedAt: new Date().toISOString(),
                confirmedByProvider: true,
                officialDeadlineAt: null,
                submittedAt: new Date().toISOString(),
                nextActionAt: null,
                renewalAt: null,
                notes: null,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    render(
      <ThemeProvider>
        <ContinuityHub
          roles={[{ id: 'r1', slug: 'student', label: 'Student', description: 'Student', isCustom: false, isActive: true, priority: 1, updatedAt: now }]}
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
      expect(screen.getAllByText('Not started').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('Preparing').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('Ready to apply').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('Application in progress').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('Submitted — student confirmed').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('Under review — officially confirmed').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('Additional information requested').length).toBeGreaterThanOrEqual(1);
    });
  });
});
