import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Opportunity } from '../src/domain/schemas';
import { buildContinuityAssessments } from '../src/engine/continuity';
import { toProfileMap } from '../src/engine/eligibility';
import { OpportunityDiscovery } from '../src/ui/OpportunityDiscovery';
import { ThemeProvider } from '../src/ui/primitives/ThemeContext';

function makeOpp(idx: number, overrides: Partial<Opportunity> = {}): Opportunity {
  return {
    id: `opp_stage4_${idx}`,
    title: `Verified Opportunity Scheme ${idx}`,
    provider: idx <= 4 ? 'Foundation For Excellence (FFE)' : idx <= 8 ? 'Govt of Tamil Nadu' : 'Tata Trusts',
    sector: idx <= 8 && idx > 4 ? 'government' : 'private',
    category: idx <= 8 && idx > 4 ? 'scholarship' : 'private_scholarship',
    regionCode: idx <= 6 ? 'IN-TN' : 'IN',
    targetRoles: ['student'],
    summary: `Support programme ${idx} for Indian learners.`,
    benefitSummary: `₹${idx * 10000} per year`,
    awardAmountMinInr: idx * 10000,
    awardAmountMaxInr: idx * 10000,
    maxFamilyIncomeInr: idx % 2 === 0 ? 300000 : 800000,
    allowedGenders: ['all'],
    courseTypes: ['engineering', 'undergraduate'],
    educationLevels: ['undergraduate'],
    sourceUrl: 'https://scholarships.gov.in',
    applicationUrl: 'https://scholarships.gov.in',
    verificationStatus: 'officially_verified',
    isSampleFixture: false,
    lastVerifiedAt: Date.now() - idx * 1000,
    deadlineAt: null,
    renewalCycleDays: 365,
    eligibilityRule: {
      type: 'rule',
      id: `r_${idx}`,
      field: 'regionCode',
      operator: 'exists',
      label: 'Region provided',
      isHardRequirement: false,
    },
    requiredDocuments: [],
    steps: ['Verify eligibility and apply online'],
    ...overrides,
  };
}

describe('Stage 4 — Discovery Page Provider Filter, Expanded State Filters, Sorting & Pagination', () => {
  it('paginates results 12 per page and filters by provider, state, and award sort order', async () => {
    const opps: Opportunity[] = Array.from({ length: 18 }, (_, i) => makeOpp(i + 1));
    const assessments = buildContinuityAssessments(
      opps,
      toProfileMap([]),
      [],
      [],
      ['student'],
    );

    render(
      <ThemeProvider>
        <OpportunityDiscovery
          assessments={assessments}
          locale="en"
          presentationMode="detailed"
          savedIds={new Set()}
          recentIds={[]}
          backendStatus="connected"
          onToggleSave={vi.fn(async () => {})}
          onOpenDetail={vi.fn()}
          onStartTracking={vi.fn(async () => {})}
          onOpenGuidance={vi.fn()}
        />
      </ThemeProvider>,
    );

    // Wait for initial async discovery agent render
    await waitFor(() => {
      expect(screen.getByLabelText('Opportunity catalog pagination')).toBeInTheDocument();
      const grid = screen.getByTestId('discovery-cards-grid');
      expect(within(grid).getByText('Verified Opportunity Scheme 1')).toBeInTheDocument();
    });

    // Only 12 cards on page 1; scheme 13 should be on page 2
    expect(
      within(screen.getByTestId('discovery-cards-grid')).queryByText('Verified Opportunity Scheme 13'),
    ).not.toBeInTheDocument();

    // Navigate to Page 2
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      const grid = screen.getByTestId('discovery-cards-grid');
      expect(within(grid).getByText('Verified Opportunity Scheme 13')).toBeInTheDocument();
      expect(within(grid).getByText('Verified Opportunity Scheme 18')).toBeInTheDocument();
    });

    // Quick Sort: Highest Award first -> Scheme 18 (180000) moves to Page 1 / top!
    fireEvent.change(screen.getByLabelText('Sort:'), { target: { value: 'award_desc' } });
    await waitFor(() => {
      const grid = screen.getByTestId('discovery-cards-grid');
      expect(within(grid).getByText('Verified Opportunity Scheme 18')).toBeInTheDocument();
    });

    // State Filter: Kerala (IN-KL) keeps All-India ('IN') schemes and excludes TN-only ('IN-TN') schemes 1..6
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'IN-KL' } });
    await waitFor(() => {
      const grid = screen.getByTestId('discovery-cards-grid');
      expect(within(grid).queryByText('Verified Opportunity Scheme 1')).not.toBeInTheDocument();
      expect(within(grid).getByText('Verified Opportunity Scheme 18')).toBeInTheDocument();
    });

    // Open More Filters & filter by Provider
    fireEvent.click(screen.getByRole('button', { name: 'More Filters' }));
    fireEvent.change(screen.getByLabelText('Provider / Ministry / Trust'), {
      target: { value: 'Tata Trusts' },
    });
    await waitFor(() => {
      const grid = screen.getByTestId('discovery-cards-grid');
      expect(within(grid).getByText('Verified Opportunity Scheme 18')).toBeInTheDocument();
      expect(within(grid).queryByText('Verified Opportunity Scheme 7')).not.toBeInTheDocument();
    });
  }, 15000);
});
