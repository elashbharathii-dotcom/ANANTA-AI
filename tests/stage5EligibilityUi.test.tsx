import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Opportunity } from '../src/domain/schemas';
import { buildContinuityAssessments } from '../src/engine/continuity';
import { toProfileMap } from '../src/engine/eligibility';
import { OpportunityDetailPage } from '../src/ui/OpportunityDetailPage';
import { StudentOnboardingWizard } from '../src/ui/StudentOnboardingWizard';
import { ThemeProvider } from '../src/ui/primitives/ThemeContext';

describe('Stage 5 — Eligibility Explainability, Reassessment & Match History UI', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('displays deterministic breakdown, Reassess All Rules CTA, and Match History on Student Profile Dashboard', async () => {
    const mockFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/student/profile')) {
        return new Response(
          JSON.stringify({
            profile: {
              fullName: 'Priya Sharma',
              dateOfBirth: '2006-05-14',
              stateCode: 'IN-TN',
              domicileState: 'IN-TN',
              district: 'Chennai',
              preferredLanguage: 'en',
              contactPhone: '+91 9840012345',
              educationLevel: 'undergraduate',
              courseType: 'engineering',
              courseName: 'B.E. Computer Science',
              academicYear: '2nd Year',
              boardOrUniversity: 'Anna University',
              institutionName: 'CEG Guindy',
              academicScorePercent: 91,
              familyIncomeRange: '1L_to_2.5L',
              annualHouseholdIncomeInr: 200000,
              familyCircumstances: [],
              socialCategory: 'general',
              eligibilityCategories: [],
              scholarshipInterests: ['engineering'],
              documentReadiness: {
                income_certificate: 'ready',
                caste_or_category_certificate: 'missing',
                academic_transcript: 'ready',
                identity_proof: 'ready',
                bank_passbook: 'ready',
              },
              gender: 'female',
              disabilityStatus: false,
              disabilityPercent: null,
              disabilityType: null,
              consentGranted: true,
              dataProcessingConsent: true,
              aiAssistanceConsent: true,
              documentProcessingConsent: true,
              guardianConsentGranted: false,
              onboardingCompleted: true,
              onboardingStep: 6,
              profileCompletionPercent: 100,
              isMinor: false,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/student/recommendations')) {
        return new Response(
          JSON.stringify({
            onboardingRequired: false,
            onboardingCompleted: true,
            onboardingStep: 6,
            profileCompletionPercent: 100,
            eligibleCount: 1,
            possiblyEligibleCount: 0,
            recommendations: [
              {
                opportunityId: 'opp_pragati_1',
                title: 'AICTE Pragati Scholarship (Degree)',
                provider: 'AICTE',
                category: 'scholarship',
                sector: 'government',
                benefitSummary: '₹50,000 / year',
                officialApplicationUrl: 'https://scholarships.gov.in',
                eligibilityStatus: 'eligible',
                eligibilityLabel: 'Eligible',
                whyQualifies: 'Matches all checked criteria',
                eligibilityReasons: ['Met: Income <= ₹8L'],
                missingProfileFields: [],
                missingDocumentTypes: [],
                score: 96,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/eligibility/assessments')) {
        return new Response(
          JSON.stringify({
            counts: {
              eligible: 14,
              possibly_eligible: 5,
              more_information_required: 3,
              not_eligible: 10,
            },
            items: [
              {
                assessmentId: 'ass_1',
                syncSubjectId: '11111111-1111-4111-8111-111111111111',
                opportunityId: 'opp_pragati_1',
                title: 'AICTE Pragati Scholarship (Degree)',
                provider: 'AICTE',
                category: 'scholarship',
                regionCode: 'IN',
                benefitSummary: '₹50,000 / year',
                eligibilityStatus: 'eligible',
                eligibilityLabel: 'Eligible',
                whyQualifies: 'Matches all criteria',
                satisfiedConditions: ['Met: Gender female'],
                unmetConditions: [],
                unverifiedConditions: [],
                missingFields: [],
                missingDocuments: [],
                applicationPeriodStatus: 'rolling_or_unconfirmed',
                officialSource: { sourceUrl: 'https://www.aicte-india.org' },
                officialApplicationUrl: 'https://scholarships.gov.in',
                explanationText: 'Matches all criteria',
                reassessmentReason: 'profile_updated',
                matchScore: 96,
                assessedAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/eligibility/history')) {
        return new Response(
          JSON.stringify({
            history: [
              {
                historyId: 'hist_1',
                opportunityId: 'opp_pragati_1',
                title: 'AICTE Pragati Scholarship (Degree)',
                provider: 'AICTE',
                previousStatus: 'more_information_required',
                newStatus: 'eligible',
                triggerEvent: 'profile_updated',
                satisfiedConditions: [],
                unmetConditions: [],
                unverifiedConditions: [],
                missingDocuments: [],
                applicationPeriodStatus: 'rolling_or_unconfirmed',
                assessedAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/eligibility/evaluate')) {
        return new Response(
          JSON.stringify({
            assessedCount: 529,
            historyRecordedCount: 1,
            counts: {
              eligible: 14,
              possibly_eligible: 5,
              more_information_required: 3,
              not_eligible: 10,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    render(
      <ThemeProvider>
        <StudentOnboardingWizard
          currentUser={{
            userId: 'u_1',
            email: 'priya@ananta.test',
            displayName: 'Priya Sharma',
            role: 'student',
            syncSubjectId: '11111111-1111-4111-8111-111111111111',
          }}
          syncSubjectId="11111111-1111-4111-8111-111111111111"
          authToken="test_jwt_token"
          attributes={[]}
          assessments={[]}
          onSaveAttribute={vi.fn(async () => {})}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Deterministic Eligibility Breakdown & Match History')).toBeInTheDocument();
      expect(screen.getByText('Recent Assessment Changes')).toBeInTheDocument();
      expect(screen.getByText(/profile_updated/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Reassess All Rules' }));
    await waitFor(() => {
      expect(screen.getByText(/Reassessed 529 schemes/i)).toBeInTheDocument();
    });
    expect(mockFetch).toHaveBeenCalled();
  });

  it('renders Satisfied / Unverified / Missing Docs breakdown and invokes Explain Result on OpportunityDetailPage', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          explanation: 'You qualify deterministically based on Tamil Nadu domicile and undergraduate engineering enrolment.',
          geminiUsed: true,
          geminiModel: 'gemini-3.5-flash-lite',
          status: 'eligible',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const opp: Opportunity = {
      id: '00000000-0000-4000-8000-000000000555',
      title: 'Tamil Nadu Pudhumai Penn Monthly Scholarship',
      provider: 'Govt of Tamil Nadu',
      sector: 'government',
      category: 'scholarship',
      regionCode: 'IN-TN',
      targetRoles: ['student'],
      summary: 'Monthly ₹1,000 grant for women UG students from government schools.',
      benefitSummary: '₹12,000 / year',
      sourceUrl: 'https://penkalvi.tn.gov.in',
      applicationUrl: 'https://penkalvi.tn.gov.in',
      verificationStatus: 'officially_verified',
      isSampleFixture: false,
      lastVerifiedAt: Date.now(),
      deadlineAt: null,
      renewalCycleDays: 365,
      eligibilityRule: {
        type: 'rule',
        id: 'r_gender',
        field: 'gender',
        operator: 'eq',
        value: 'female',
        label: 'Female student',
        isHardRequirement: true,
      },
      requiredDocuments: [
        { docType: 'income_certificate', label: 'Income Certificate', mandatory: true, maxAgeDays: 365 },
      ],
      steps: ['Verify via college nodal officer'],
    };

    const assessments = buildContinuityAssessments([opp], toProfileMap([]), [], [], ['student']);

    render(
      <ThemeProvider>
        <OpportunityDetailPage
          assessment={assessments[0]!}
          roles={[]}
          attributes={[]}
          intents={[]}
          documents={[]}
          vaultLocked={false}
          locale="en"
          presentationMode="detailed"
          isSaved={false}
          onChangeMode={vi.fn(async () => {})}
          onToggleSave={vi.fn(async () => {})}
          onSaveAttribute={vi.fn(async () => {})}
          onStartTracking={vi.fn(async () => {})}
          onOpenGuidance={vi.fn()}
          onBack={vi.fn()}
        />
      </ThemeProvider>,
    );

    expect(screen.getByText(/Satisfied:/i)).toBeInTheDocument();
    expect(screen.getByText(/Unverified:/i)).toBeInTheDocument();
    expect(screen.getByText(/Missing Docs:/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Explain Result/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/You qualify deterministically based on Tamil Nadu domicile/i),
      ).toBeInTheDocument();
    });
  });
});
