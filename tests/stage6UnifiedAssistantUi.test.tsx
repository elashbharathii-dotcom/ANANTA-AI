import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Opportunity } from '../src/domain/schemas';
import { buildContinuityAssessments } from '../src/engine/continuity';
import { toProfileMap } from '../src/engine/eligibility';
import { UnifiedGeminiAssistantDrawer } from '../src/ui/UnifiedGeminiAssistantDrawer';

function makeOpp(id: string, title: string): Opportunity {
  return {
    id,
    title,
    provider: 'Ministry of Education',
    sector: 'government',
    category: 'scholarship',
    regionCode: 'IN',
    targetRoles: ['student'],
    summary: 'Verified central scholarship',
    benefitSummary: '₹50,000 / year',
    sourceUrl: 'https://scholarships.gov.in',
    applicationUrl: 'https://scholarships.gov.in',
    verificationStatus: 'officially_verified',
    isSampleFixture: false,
    lastVerifiedAt: Date.now(),
    deadlineAt: null,
    renewalCycleDays: 365,
    eligibilityRule: {
      type: 'rule',
      id: `r_${id}`,
      field: 'regionCode',
      operator: 'exists',
      label: 'Resident of India',
      isHardRequirement: true,
    },
    requiredDocuments: [],
    steps: ['Apply on NSP portal'],
  };
}

describe('Stage 6 — Unified Gemini Assistant Experience Across Workspaces', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('switches workspace context across Vault/Discover, invokes specialized agents, and runs scholarship comparison', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/gemini/usage')) {
        return new Response(
          JSON.stringify({
            configured: true,
            model: 'gemini-3.5-flash-lite',
            totalRequests: 5,
            successfulRequests: 5,
            errorOrTimeoutRequests: 0,
            totalPromptTokens: 420,
            totalOutputTokens: 210,
            averageLatencyMs: 310,
            totalAgentInvocations: 12,
            blockedGuardEvents: 0,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/gemini/assist')) {
        return new Response(
          JSON.stringify({
            agent: 'document_analysis',
            blockedByGuardrail: false,
            reply: 'Audit complete: 2 mandatory certificates verified and 1 missing.',
            geminiUsed: true,
            geminiModel: 'gemini-3.5-flash-lite',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/gemini/compare')) {
        return new Response(
          JSON.stringify({
            summary: 'Compared 2 verified scholarships cleanly side-by-side.',
            geminiUsed: true,
            comparison: [
              {
                opportunityId: '11111111-1111-4111-8111-111111111101',
                title: 'AICTE Pragati Scheme',
                provider: 'AICTE',
                sector: 'government',
                regionCode: 'IN',
                benefitText: '₹50,000 / year',
                awardMaxInr: 50000,
                maxFamilyIncomeInr: 800000,
                minMarksPercent: null,
                eligibilityStatus: 'eligible',
                eligibilityLabel: 'Eligible',
                missingDocumentsCount: 0,
                applicationPeriodStatus: 'rolling_or_unconfirmed',
                applicationPeriodSummary: 'Annual cycle',
                officialUrl: 'https://scholarships.gov.in',
                verificationStatus: 'officially_verified',
              },
              {
                opportunityId: '11111111-1111-4111-8111-111111111102',
                title: 'CSSS Merit Scholarship',
                provider: 'MoE',
                sector: 'government',
                regionCode: 'IN',
                benefitText: '₹12,000 / year',
                awardMaxInr: 12000,
                maxFamilyIncomeInr: 450000,
                minMarksPercent: 80,
                eligibilityStatus: 'possibly_eligible',
                eligibilityLabel: 'Potentially eligible',
                missingDocumentsCount: 1,
                applicationPeriodStatus: 'rolling_or_unconfirmed',
                applicationPeriodSummary: 'Annual cycle',
                officialUrl: 'https://scholarships.gov.in',
                verificationStatus: 'officially_verified',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const opps = [
      makeOpp('11111111-1111-4111-8111-111111111101', 'AICTE Pragati Scheme'),
      makeOpp('11111111-1111-4111-8111-111111111102', 'CSSS Merit Scholarship'),
    ];
    const assessments = buildContinuityAssessments(opps, toProfileMap([]), [], [], ['student']);

    render(
      <UnifiedGeminiAssistantDrawer
        activeTab="vault"
        locale="en"
        assessments={assessments}
        syncSubjectId="11111111-1111-4111-8111-111111111999"
        authToken="test_token"
        onOpenDetail={vi.fn()}
      />,
    );

    const launcher = screen.getByRole('button', { name: 'Open Unified Gemini Assistant' });
    expect(launcher).toHaveTextContent(/vault/i);
    fireEvent.click(launcher);

    await waitFor(() => {
      expect(screen.getByText('ANANTA Gemini Intelligence')).toBeInTheDocument();
      expect(screen.getByText(/Model: gemini-3\.5-flash-lite/i)).toBeInTheDocument();
    });

    // Run Vault quick starter prompt
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Audit my document readiness checklist against mandatory schemes',
      }),
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Audit complete: 2 mandatory certificates verified and 1 missing\./i),
      ).toBeInTheDocument();
    });

    // Compare 2 scholarships
    const checkboxes = screen.getAllByRole('checkbox');
    // checkboxes[0] is Gemini Synthesis Consent; [1] and [2] are the 2 scholarships
    fireEvent.click(checkboxes[1]!);
    fireEvent.click(checkboxes[2]!);
    fireEvent.click(screen.getByRole('button', { name: /Compare \(2\/2\)/i }));

    await waitFor(() => {
      expect(screen.getByText(/Compared 2 verified scholarships cleanly side-by-side\./i)).toBeInTheDocument();
      expect(screen.getByText('Eligible')).toBeInTheDocument();
      expect(screen.getByText('Potentially eligible')).toBeInTheDocument();
    });
  });
});
