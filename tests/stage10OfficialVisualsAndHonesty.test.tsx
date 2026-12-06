import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Opportunity } from '../src/domain/schemas';
import { buildContinuityAssessments } from '../src/engine/continuity';
import { OpportunityDetailPage } from '../src/ui/OpportunityDetailPage';
import { ScholarshipCard } from '../src/ui/dashboard/ScholarshipCard';
import { StudentProfileCard } from '../src/ui/dashboard/StudentProfileCard';
import { OfficialOrganizationVisual } from '../src/ui/primitives/OfficialOrganizationVisual';

function makeOpp(overrides: Partial<Opportunity>): Opportunity {
  return {
    id: overrides.id ?? 'opp_real_1',
    title: overrides.title ?? 'AICTE Pragati Scholarship Scheme',
    provider: overrides.provider ?? 'All India Council for Technical Education',
    sector: 'government',
    category: 'scholarship',
    regionCode: 'IN',
    targetRoles: ['student'],
    summary: 'Merit tuition grant.',
    benefitSummary: '₹50,000 / year',
    benefitAmountText: '₹50,000 / year',
    sourceUrl: 'https://scholarships.gov.in/pragati',
    applicationUrl: 'https://scholarships.gov.in/pragati/apply',
    verificationStatus: 'officially_verified',
    isSampleFixture: false,
    lastVerifiedAt: Date.now(),
    deadlineAt: null,
    renewalCycleDays: 365,
    eligibilityRule: {
      type: 'rule',
      id: 'r1',
      field: 'educationLevel',
      operator: 'in',
      value: ['undergraduate'],
      label: 'UG student',
      isHardRequirement: true,
    },
    requiredDocuments: [],
    steps: ['Apply on NSP'],
    ...overrides,
  };
}

describe('ANANTA AI 3.0 — Official Organization Crests, Monogram Avatars & Verification Honesty', () => {
  it('renders institutional domain crest without AI stock photos when officialLogoUrl is omitted, and renders official HTTPS logo when present', () => {
    const withoutLogo = makeOpp({ officialLogoUrl: null, officialSchemeImageUrl: null });
    const { container, rerender } = render(
      <OfficialOrganizationVisual opportunity={withoutLogo} />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('NSP')).toBeInTheDocument();
    expect(screen.getByText('scholarships.gov.in')).toBeInTheDocument();

    const withOfficialLogo = makeOpp({
      officialLogoUrl: 'https://scholarships.gov.in/assets/nsp-emblem.png',
    });
    rerender(<OfficialOrganizationVisual opportunity={withOfficialLogo} />);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('https://scholarships.gov.in/assets/nsp-emblem.png');
  });

  it('displays dynamic student initials monogram in StudentProfileCard instead of hardcoded stock girl photo', () => {
    const { container } = render(
      <StudentProfileCard
        name="Karthik Raman"
        verified={true}
        degreeCourse="B.E. Mechanical"
        completionPercent={80}
        locationLabel="Tamil Nadu"
        incomeLabel="₹1L – ₹2.5L"
        onEditProfile={() => {}}
      />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('KR')).toBeInTheDocument();
  });

  it('displays Verification pending (never Sample Fixture) on awaiting_verification schemes', () => {
    const pendingOpp = makeOpp({
      id: 'opp_pending_1',
      title: 'State Fellowship Pending Verification',
      verificationStatus: 'awaiting_verification',
      isSampleFixture: false,
      lastVerifiedAt: null,
    });
    const assessment = buildContinuityAssessments([pendingOpp], {}, [], [], ['student'])[0]!;

    render(
      <>
        <ScholarshipCard
          opportunity={pendingOpp}
          badgeLabel="Verification pending"
          badgeTone="amber"
          onViewDetails={vi.fn()}
        />
        <OpportunityDetailPage
          assessment={assessment}
          roles={[]}
          attributes={[]}
          intents={[]}
          documents={[]}
          vaultLocked={false}
          locale="en"
          presentationMode="simple"
          isSaved={false}
          onChangeMode={async () => {}}
          onToggleSave={async () => {}}
          onSaveAttribute={async () => {}}
          onStartTracking={async () => {}}
          onOpenGuidance={() => {}}
          onBack={() => {}}
        />
      </>,
    );

    expect(screen.getAllByText('Verification pending').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/Sample Fixture/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Official Source Website/i })).toHaveAttribute(
      'href',
      'https://scholarships.gov.in/pragati',
    );
  });
});
