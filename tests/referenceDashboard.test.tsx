import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Opportunity, ProfileAttribute } from '../src/domain/schemas';
import { buildContinuityAssessments } from '../src/engine/continuity';
import { AppSidebar } from '../src/ui/dashboard/AppSidebar';
import { DashboardHeader } from '../src/ui/dashboard/DashboardHeader';
import { DashboardView } from '../src/ui/dashboard/DashboardView';

function makeOpp(overrides: Partial<Opportunity>): Opportunity {
  return {
    id: overrides.id ?? 'opp_1',
    title: overrides.title ?? 'Central Sector Scheme of Scholarship',
    provider: overrides.provider ?? 'Ministry of Education, GOI',
    sector: 'government',
    category: overrides.category ?? 'scholarship',
    regionCode: 'IN',
    targetRoles: ['student'],
    summary: 'Merit scholarship scheme.',
    benefitSummary: '₹10,000 – ₹20,000 / year',
    benefitAmountText: '₹10,000 – ₹20,000 / year',
    sourceUrl: 'https://scholarships.gov.in',
    applicationUrl: 'https://scholarships.gov.in',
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

describe('Reference Dashboard Components & Visual Architecture', () => {
  it('renders AppSidebar with exact 10 navigation items in order and bottom promo card', () => {
    const onNavigate = vi.fn();
    render(
      <AppSidebar
        activeTab="dashboard"
        unreadNotifications={3}
        seeded={true}
        backendStatus="connected"
        mobileOpen={false}
        onCloseMobile={() => {}}
        onNavigate={onNavigate}
      />,
    );

    const nav = screen.getByRole('navigation', { name: /Main menu/i });
    const buttons = Array.from(nav.querySelectorAll('button')).map((b) =>
      b.textContent?.replace(/New|3$/, '').trim(),
    );
    expect(buttons).toEqual([
      'Dashboard',
      'Discover',
      'AI Assistant',
      'Document Vault',
      'Application Tracker',
      'Continuity Hub',
      'Notifications',
      'Profile',
      'Settings',
      'Help & Support',
    ]);

    expect(screen.getByText('Dream • Discover • Achieve')).toBeInTheDocument();
    expect(screen.getByText('Your Future Awaits!')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Application Tracker/i }));
    expect(onNavigate).toHaveBeenCalledWith('tracker');
  });

  it('renders DashboardHeader search, Gemini status, bell badge, and profile dropdown', () => {
    const onSearchSubmit = vi.fn();
    render(
      <DashboardHeader
        searchQuery="Pragati"
        onSearchChange={() => {}}
        onSearchSubmit={onSearchSubmit}
        geminiActive={true}
        geminiModel="gemini-3.5-flash-lite"
        unreadCount={4}
        currentUser={null}
        studentName="Priya Sharma"
        locale="en"
        presentationMode="simple"
        onToggleLocale={() => {}}
        onTogglePresentationMode={() => {}}
        onOpenMobileMenu={() => {}}
        onNavigate={() => {}}
        onOpenAuthModal={() => {}}
        onOpenGuidanceDrawer={() => {}}
        onSignOut={() => {}}
      />,
    );

    expect(
      screen.getByPlaceholderText('Search scholarships, schemes or ask anything...'),
    ).toBeInTheDocument();
    expect(screen.getByText('Gemini AI Active')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();

    const form = screen.getByRole('searchbox', { name: /Global scholarship and scheme search/i }).closest('form')!;
    fireEvent.submit(form);
    expect(onSearchSubmit).toHaveBeenCalledWith('Pragati');
  });

  it('renders DashboardView with real DB statistics, 4 scholarship cards, AI Assistant, 6 features, and promo card', () => {
    const opps = [
      makeOpp({ id: 'opp_csss', title: 'Central Sector Scholarship Scheme' }),
      makeOpp({ id: 'opp_pragati', title: 'AICTE Pragati Scholarship Scheme' }),
      makeOpp({ id: 'opp_ugc', title: 'UGC NET Research Fellowship' }),
      makeOpp({ id: 'opp_kisan', title: 'PM-KISAN Agricultural Scheme', category: 'agricultural_scheme' }),
    ];
    const assessments = buildContinuityAssessments(opps, {}, [], [], ['student']);
    const attrs: ProfileAttribute[] = [
      { key: 'fullName', label: 'Name', value: 'Priya Sharma', category: 'demographics', source: 'user_entered', sensitivity: 'pii_restricted', verifiedAt: 1, expiresAt: null, updatedAt: 1 },
      { key: 'regionCode', label: 'State', value: 'IN-TN', category: 'demographics', source: 'user_entered', sensitivity: 'public_predicate', verifiedAt: 1, expiresAt: null, updatedAt: 1 },
      { key: 'familyIncomeRange', label: 'Income Range', value: '2_5_to_5_lakh', category: 'financial', source: 'user_entered', sensitivity: 'pii_restricted', verifiedAt: 1, expiresAt: null, updatedAt: 1 },
    ];
    const onOpenDetail = vi.fn();
    const onOpenChat = vi.fn();

    render(
      <DashboardView
        assessments={assessments}
        attributes={attrs}
        currentUser={null}
        sourceCount={42}
        onNavigate={() => {}}
        onOpenDetail={onOpenDetail}
        onOpenChat={onOpenChat}
        onOpenGuidanceDrawer={() => {}}
      />,
    );

    expect(screen.getByRole('heading', { name: /Welcome to ANANTA AI/i })).toBeInTheDocument();
    expect(screen.getByText('4+')).toBeInTheDocument();
    expect(screen.getByText('4 Verified')).toBeInTheDocument();
    expect(screen.queryByText('50K+')).not.toBeInTheDocument();
    expect(screen.getByText('Priya Sharma')).toBeInTheDocument();
    expect(screen.getByText('Tamil Nadu')).toBeInTheDocument();
    expect(screen.getByText('₹2.5L – ₹5L')).toBeInTheDocument();
    expect(screen.getByText('Together towards a brighter future')).toBeInTheDocument();
    expect(screen.getByText('Smart Discovery')).toBeInTheDocument();
    expect(screen.getByText('Track Progress')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: /View Details/i })[0]!);
    expect(onOpenDetail).toHaveBeenCalledWith('opp_csss');

    fireEvent.click(screen.getByRole('button', { name: /Check eligibility/i }));
    expect(onOpenChat).toHaveBeenCalled();
  });
});
