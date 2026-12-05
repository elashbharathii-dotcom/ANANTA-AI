import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  extractDocumentMetadataLocally,
  validateDocumentUpload,
} from '../src/agents/documentAgent';
import { runApplicationTrackingAgent } from '../src/agents/trackingAgent';
import { createOrchestratorBudget } from '../src/agents/contracts';
import type {
  ApplicationSubmissionRecord,
  Opportunity,
  OpportunityLifecycle,
} from '../src/domain/schemas';
import { buildContinuityAssessments } from '../src/engine/continuity';
import { toProfileMap } from '../src/engine/eligibility';
import { rankRecommendedScholarships } from '../src/engine/recommendation';
import { AiChatWorkspace } from '../src/ui/AiChatWorkspace';
import { AuthModal } from '../src/ui/AuthModal';
import { OpportunityDiscovery } from '../src/ui/OpportunityDiscovery';
import { ThemeProvider } from '../src/ui/primitives/ThemeContext';

const VERIFIED_PRAGATI: Opportunity = {
  id: 'opp_pragati_test',
  title: 'AICTE Pragati Scholarship Scheme for Girl Students (Degree)',
  provider: 'AICTE via NSP',
  sector: 'government',
  category: 'scholarship',
  regionCode: 'IN',
  targetRoles: ['student'],
  summary: 'Support for female technical degree students.',
  benefitSummary: '₹50,000 per year',
  awardAmountMinInr: 50000,
  awardAmountMaxInr: 50000,
  maxFamilyIncomeInr: 800000,
  allowedGenders: ['female'],
  courseTypes: ['engineering'],
  educationLevels: ['undergraduate'],
  sourceUrl: 'https://scholarships.gov.in',
  applicationUrl: 'https://scholarships.gov.in',
  verificationStatus: 'officially_verified',
  isSampleFixture: false,
  lastVerifiedAt: Date.now(),
  deadlineAt: null,
  renewalCycleDays: 365,
  eligibilityRule: {
    type: 'and',
    rules: [
      { type: 'rule', id: 'g', field: 'gender', operator: 'eq', value: 'female', label: 'Girl student', isHardRequirement: true },
      { type: 'rule', id: 'inc', field: 'annualHouseholdIncomeInr', operator: 'lt', value: 800000, label: 'Income < 8L', isHardRequirement: true },
    ],
  },
  requiredDocuments: [
    { docType: 'income_certificate', label: 'Income Certificate', mandatory: true, maxAgeDays: 365 },
  ],
  steps: ['Apply via NSP OTR'],
};

const FIXTURE_SCHOLARSHIP: Opportunity = {
  ...VERIFIED_PRAGATI,
  id: 'opp_fixture_test',
  title: 'Sample Fixture Scholarship',
  verificationStatus: 'sample_fixture',
  isSampleFixture: true,
  lastVerifiedAt: null,
};

describe('ANANTA AI 2.0 — Recommendation Engine, Vault Validation, 7-Stage Tracker & Chat UI', () => {
  it('ranks verified eligible opportunities cleanly above fixtures with explainable reasons', () => {
    const now = Date.now();
    const profileMap = toProfileMap([
      { key: 'gender', label: 'Gender', value: 'female', category: 'demographics', source: 'user_entered', sensitivity: 'public_predicate', verifiedAt: now, expiresAt: null, updatedAt: now },
      { key: 'annualHouseholdIncomeInr', label: 'Income', value: 300000, category: 'financial', source: 'user_entered', sensitivity: 'pii_restricted', verifiedAt: now, expiresAt: null, updatedAt: now },
      { key: 'courseType', label: 'Course', value: 'engineering', category: 'education', source: 'user_entered', sensitivity: 'public_predicate', verifiedAt: now, expiresAt: null, updatedAt: now },
      { key: 'educationLevel', label: 'Education', value: 'undergraduate', category: 'education', source: 'user_entered', sensitivity: 'public_predicate', verifiedAt: now, expiresAt: null, updatedAt: now },
      { key: 'regionCode', label: 'Region', value: 'IN-TN', category: 'demographics', source: 'user_entered', sensitivity: 'public_predicate', verifiedAt: now, expiresAt: null, updatedAt: now },
    ]);
    const assessments = buildContinuityAssessments(
      [FIXTURE_SCHOLARSHIP, VERIFIED_PRAGATI],
      profileMap,
      [],
      [],
      ['student'],
    );
    const ranked = rankRecommendedScholarships({
      assessments,
      profileMap,
      savedIds: new Set(['opp_pragati_test']),
    });
    expect(ranked.length).toBe(1);
    expect(ranked[0]?.assessment.opportunity.id).toBe('opp_pragati_test');
    expect(ranked[0]?.eligibilityClassification).toBe('Eligible');
    expect(ranked[0]?.fitReasons.some((r) => r.includes('Officially verified'))).toBe(true);
  });

  it('validates uploaded file MIME/size limits and extracts local PDF keywords without fabricating image OCR', () => {
    expect(
      validateDocumentUpload({ fileName: 'malware.exe', mimeType: 'application/x-msdownload', byteSize: 512 }).valid,
    ).toBe(false);
    expect(
      validateDocumentUpload({ fileName: 'huge.pdf', mimeType: 'application/pdf', byteSize: 20 * 1024 * 1024 }).valid,
    ).toBe(false);
    expect(
      validateDocumentUpload({ fileName: 'income.pdf', mimeType: 'application/pdf', byteSize: 2048 }).valid,
    ).toBe(true);

    const pdfBytes = new TextEncoder().encode('%PDF-1.4 Tamil Nadu Income Certificate Scholarship 2025');
    const pdfMeta = extractDocumentMetadataLocally({
      bytes: pdfBytes,
      mimeType: 'application/pdf',
      fileName: 'income.pdf',
      docType: 'income_certificate',
    });
    expect(pdfMeta.method).toBe('local_pdf_text_scan');
    expect(pdfMeta.extractedKeywords).toContain('income');

    const imgMeta = extractDocumentMetadataLocally({
      bytes: new Uint8Array([0xff, 0xd8, 0xff]),
      mimeType: 'image/jpeg',
      fileName: 'photo.jpg',
      docType: 'identity_proof',
    });
    expect(imgMeta.method).toBe('image_metadata_only');
    expect(imgMeta.textSnippet).toBeNull();
  });

  it('maps applications accurately across the 7 student tracker stages', async () => {
    const lcPreparing: OpportunityLifecycle = {
      id: 'lc_1',
      opportunityId: 'opp_pragati_test',
      intentId: null,
      stage: 'gathering_documents',
      notes: '',
      completedStepIndices: [],
      submittedAt: null,
      renewalAt: null,
      updatedAt: Date.now(),
    };
    const subApproved: ApplicationSubmissionRecord = {
      id: 'sub_1',
      opportunityId: 'opp_fixture_test',
      applicationId: 'lc_2',
      schemeId: 'TEST',
      receiptReference: 'NSP-2025-1234',
      submittedAt: Date.now(),
      portalName: 'NSP',
      portalStatus: 'approved',
      verificationStatus: 'approved',
      nextActionAt: null,
      renewalAt: null,
      cycleLabel: '2025',
      idempotencyKey: 'idem_1',
      lastError: null,
      updatedAt: Date.now(),
    };

    const res = await runApplicationTrackingAgent({
      traceId: 'trace_test',
      caller: 'ananta_core',
      targetAgent: 'application_tracking',
      locale: 'en',
      presentationMode: 'simple',
      budget: createOrchestratorBudget(),
      payload: {
        opportunities: [VERIFIED_PRAGATI, FIXTURE_SCHOLARSHIP],
        savedIds: new Set<string>(),
        lifecycles: [lcPreparing],
        drafts: [],
        submissions: [subApproved],
      },
    });
    expect(res.ok).toBe(true);
    expect(res.data?.stageCounts.Preparing).toBe(1);
    expect(res.data?.stageCounts.Approved).toBe(1);
  });

  it('renders AiChatWorkspace and AuthModal cleanly', () => {
    render(
      <ThemeProvider>
        <AiChatWorkspace
          locale="en"
          attributes={[]}
          documents={[]}
          assessments={[]}
          syncSubjectId="11111111-1111-4111-8111-111111111111"
          currentUser={null}
          authToken={null}
          onOpenDetail={() => {}}
          onNavigateProfile={() => {}}
        />
        <AuthModal
          open={true}
          currentUser={null}
          authToken={null}
          onClose={() => {}}
          onAuthenticated={() => {}}
          onLoggedOut={() => {}}
        />
      </ThemeProvider>,
    );
    expect(screen.getByText(/ANANTA AI Conversational Scholarship Assistant/i)).toBeInTheDocument();
    expect(screen.getByText(/Sign In to ANANTA AI/i)).toBeInTheDocument();
  });

  it('renders premium glass Discover sections, India Explorer, Planner, FAQ accordion, and AI quick actions cleanly', () => {
    const onOpenChat = vi.fn();
    const assessments = buildContinuityAssessments([VERIFIED_PRAGATI], {}, [], [], ['student']);
    render(
      <ThemeProvider>
        <OpportunityDiscovery
          assessments={assessments}
          locale="en"
          presentationMode="simple"
          savedIds={new Set()}
          recentIds={[]}
          sourceCount={9}
          onToggleSave={async () => {}}
          onOpenDetail={() => {}}
          onStartTracking={async () => {}}
          onOpenGuidance={() => {}}
          onOpenChat={onOpenChat}
        />
      </ThemeProvider>,
    );

    expect(
      screen.getByRole('heading', {
        name: /Your Future\. Your Opportunities\. One Intelligent Platform\./i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Let's Discover What You're Eligible For/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Your Personal Opportunity Intelligence Agent/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Central & State Scholarship Coverage Across India/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Your Next Opportunity Starts Here\./i }),
    ).toBeInTheDocument();

    // Test AI quick-action trigger routes cleanly
    fireEvent.click(screen.getByRole('button', { name: /Find missing documents/i }));
    expect(onOpenChat).toHaveBeenCalledWith(
      expect.stringContaining('mandatory documents'),
    );

    // Test FAQ accordion toggle
    const faqBtn = screen.getByRole('button', { name: /Is the platform free to use\?/i });
    fireEvent.click(faqBtn);
    expect(faqBtn).toHaveAttribute('aria-expanded', 'true');
  });
});
