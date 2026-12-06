import { fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { createInitialRoles, createSampleIntents, createSeedOpportunities } from '../src/domain/seed';
import { buildContinuityAssessments } from '../src/engine/continuity';
import { toProfileMap } from '../src/engine/eligibility';
import { AuthModal } from '../src/ui/AuthModal';
import { GuidanceDrawer } from '../src/ui/GuidanceDrawer';
import { ScholarshipApplicationModal } from '../src/ui/ScholarshipApplicationModal';
import { AppSidebar } from '../src/ui/dashboard/AppSidebar';
import { DashboardHeader } from '../src/ui/dashboard/DashboardHeader';
import { DashboardView } from '../src/ui/dashboard/DashboardView';

async function expectNoAxeViolations(container: HTMLElement) {
  const results = await axe.run(container, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    },
    rules: {
      // jsdom does not compute CSS background-image/gradient styles accurately
      'color-contrast': { enabled: false },
    },
  });
  expect(
    results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length} node(s))`),
  ).toEqual([]);
}

describe('Phase 6 — Automated WCAG 2.2 AA Accessibility & Keyboard Audit (axe-core)', () => {
  it('passes WCAG 2.2 AA checks on AppSidebar, DashboardHeader, and DashboardView', async () => {
    const now = Date.now();
    const opps = createSeedOpportunities(now);
    const assessments = buildContinuityAssessments(opps, toProfileMap([]), [], [], ['student']);

    const { container } = render(
      <div>
        <AppSidebar
          activeTab="dashboard"
          unreadNotifications={2}
          seeded={true}
          backendStatus="connected"
          mobileOpen={false}
          onCloseMobile={vi.fn()}
          onNavigate={vi.fn()}
        />
        <DashboardHeader
          searchQuery=""
          onSearchChange={vi.fn()}
          onSearchSubmit={vi.fn()}
          geminiActive={true}
          geminiModel="gemini-3.5-flash-lite"
          unreadCount={2}
          currentUser={null}
          studentName="Aarav Kumar"
          locale="en"
          presentationMode="simple"
          onToggleLocale={vi.fn()}
          onTogglePresentationMode={vi.fn()}
          onOpenMobileMenu={vi.fn()}
          onNavigate={vi.fn()}
          onOpenAuthModal={vi.fn()}
          onOpenGuidanceDrawer={vi.fn()}
          onSignOut={vi.fn()}
        />
        <main id="main-content">
          <h1>Dashboard Overview</h1>
          <DashboardView
            assessments={assessments}
            attributes={[]}
            currentUser={null}
            sourceCount={9}
            onNavigate={vi.fn()}
            onOpenDetail={vi.fn()}
            onOpenChat={vi.fn()}
            onOpenGuidanceDrawer={vi.fn()}
          />
        </main>
      </div>,
    );

    await expectNoAxeViolations(container);
  });

  it('passes WCAG 2.2 AA checks on AuthModal and supports Escape key dismissal', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ configured: false, supabaseOAuthReady: false, missing: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const onClose = vi.fn();
    const { container } = render(
      <AuthModal
        open={true}
        currentUser={null}
        authToken={null}
        onClose={onClose}
        onAuthenticated={vi.fn()}
        onLoggedOut={vi.fn()}
      />,
    );

    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
    await expectNoAxeViolations(container);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it('passes WCAG 2.2 AA checks on GuidanceDrawer and ScholarshipApplicationModal', async () => {
    const now = Date.now();
    const opp = createSeedOpportunities(now)[0]!;
    const roles = createInitialRoles(now);
    const intents = createSampleIntents(now);
    const assessment = buildContinuityAssessments([opp], toProfileMap([]), [], [], ['student'])[0]!;
    const onCloseDrawer = vi.fn();
    const onCloseModal = vi.fn();

    const drawerView = render(
      <GuidanceDrawer
        open={true}
        onClose={onCloseDrawer}
        roles={roles}
        attributes={[]}
        intents={intents}
        documents={[]}
        assessment={assessment}
        locale="en"
        presentationMode="simple"
        vaultLocked={false}
      />,
    );
    await expectNoAxeViolations(drawerView.container);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCloseDrawer).toHaveBeenCalledTimes(1);
    drawerView.unmount();

    const modalView = render(
      <ScholarshipApplicationModal
        open={true}
        opportunity={opp}
        roles={roles}
        attributes={[]}
        intents={intents}
        documents={[]}
        consentGrants={[]}
        vaultLocked={false}
        vaultKey={null}
        locale="en"
        presentationMode="simple"
        onQuickUploadDocument={vi.fn()}
        onClose={onCloseModal}
      />,
    );
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
    await expectNoAxeViolations(modalView.container);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCloseModal).toHaveBeenCalledTimes(1);
  });
});
