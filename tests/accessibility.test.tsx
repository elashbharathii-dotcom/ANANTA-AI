import { fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { createInitialRoles, createSampleIntents, createSeedOpportunities } from '../src/domain/seed';
import { buildContinuityAssessments } from '../src/engine/continuity';
import { toProfileMap } from '../src/engine/eligibility';
import { AuthModal } from '../src/ui/AuthModal';
import { ContinuityHub } from '../src/ui/ContinuityHub';
import { DataIntelligenceDashboard } from '../src/ui/DataIntelligenceDashboard';
import { DocumentVaultPanel } from '../src/ui/DocumentVaultPanel';
import { GuidanceDrawer } from '../src/ui/GuidanceDrawer';
import { NotificationsPanel } from '../src/ui/NotificationsPanel';
import { OpportunityRadar } from '../src/ui/OpportunityRadar';
import { PrivacyVaultPanel } from '../src/ui/PrivacyVaultPanel';
import { RoleProfilePanel } from '../src/ui/RoleProfilePanel';
import { ScholarshipApplicationModal } from '../src/ui/ScholarshipApplicationModal';
import { UniversalIntelligenceWorkspace } from '../src/ui/UniversalIntelligenceWorkspace';
import { AppSidebar } from '../src/ui/dashboard/AppSidebar';
import { DashboardHeader } from '../src/ui/dashboard/DashboardHeader';
import { DashboardView } from '../src/ui/dashboard/DashboardView';
import { HelpSupportPanel } from '../src/ui/dashboard/HelpSupportPanel';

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
    modalView.unmount();
  });

  it('passes WCAG 2.2 AA checks across RoleProfile, OpportunityRadar, PrivacyVault, DocumentVault, ContinuityHub, Notifications, DataIntelligence, UniversalWorkspace, and HelpSupport panels', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/intelligence/overview')) {
        return new Response(
          JSON.stringify({
            totals: {
              totalOpportunities: 535,
              verifiedOpportunities: 529,
              activeOpportunities: 490,
              upcomingOpportunities: 12,
              pendingVerification: 6,
              expiredOpportunities: 0,
              upcomingDeadlinesCount: 25,
              governmentSourcesCount: 15,
              duplicateRecordsDetected: 0,
              incompleteOpportunities: 0,
              historicalCsvRows: 42,
              educationStatisticsRows: 12,
              openQualityIssues: 0,
            },
            datasetImports: [],
            sources: [],
            verificationQueue: [],
            educationDatasets: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/universal/status')) {
        return new Response(
          JSON.stringify({
            available: true,
            geminiConfigured: true,
            model: 'gemini-3.5-flash-lite',
            liveModel: 'gemini-3.8-live',
            tools: ['scholarship_search'],
            domains: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ items: [], logs: [], datasets: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const now = Date.now();
    const opps = createSeedOpportunities(now);
    const roles = createInitialRoles(now);
    const intents = createSampleIntents(now);
    const assessments = buildContinuityAssessments(opps, toProfileMap([]), [], [], ['student']);
    const noopAsync = vi.fn().mockResolvedValue(undefined);

    const panels = [
      <main id="p-help">
        <h1>Help</h1>
        <HelpSupportPanel onNavigate={vi.fn()} onOpenGuidanceDrawer={vi.fn()} />
      </main>,
      <main id="p-roles">
        <h1>Roles</h1>
        <RoleProfilePanel
          roles={roles}
          attributes={[]}
          intents={intents}
          assessments={assessments}
          onToggleRole={noopAsync}
          onAddCustomRole={noopAsync}
          onSaveAttribute={noopAsync}
          onClearAttribute={noopAsync}
          onAddIntent={noopAsync}
          onToggleIntentStatus={noopAsync}
        />
      </main>,
      <main id="p-radar">
        <h1>Radar</h1>
        <OpportunityRadar
          assessments={assessments}
          onStartTracking={noopAsync}
          onOpenGuidance={vi.fn()}
        />
      </main>,
      <main id="p-privacy">
        <h1>Privacy</h1>
        <PrivacyVaultPanel
          storageHealth={{ persisted: true, opfsSupported: true, quotaBytes: 1024, usageBytes: 64 }}
          lockEnabled={false}
          isUnlocked={true}
          minimizedContext={{
            activeRoleLabels: ['Student'],
            activeIntentTitles: ['Scholarship'],
            safeAttributes: {},
            redactedAttributeKeys: [],
            scrubbedFreeTextCount: 0,
          }}
          auditLogs={[]}
          onEnableLock={noopAsync}
          onRotatePassphrase={noopAsync}
          onUnlock={noopAsync}
          onLockNow={vi.fn()}
          onExportBackup={vi.fn().mockResolvedValue({})}
          onRestoreBackup={noopAsync}
        />
      </main>,
      <main id="p-vault">
        <h1>Document Vault</h1>
        <DocumentVaultPanel
          documents={[]}
          vaultLocked={false}
          hasVaultKey={false}
          onUploadDocument={noopAsync}
          onReadDocument={vi.fn().mockResolvedValue(new Uint8Array())}
          onDeleteDocument={noopAsync}
          onNavigatePrivacy={vi.fn()}
        />
      </main>,
      <main id="p-continuity">
        <h1>Continuity Hub</h1>
        <ContinuityHub
          roles={roles}
          intents={intents}
          activeIntentId={intents[0]?.id ?? null}
          documents={[]}
          reminders={[]}
          assessments={assessments}
          onSelectActiveIntent={noopAsync}
          onAdvanceStage={noopAsync}
          onStartTracking={noopAsync}
          onOpenDetail={vi.fn()}
          onOpenGuidance={vi.fn()}
          onNavigateTab={vi.fn()}
        />
      </main>,
      <main id="p-notifications">
        <h1>Notifications</h1>
        <NotificationsPanel
          syncSubjectId="11111111-1111-4111-8111-111111111111"
          authToken={null}
          assessments={assessments}
          documents={[]}
          onOpenDetail={vi.fn()}
        />
      </main>,
      <main id="p-intel">
        <h1>Data Intelligence</h1>
        <DataIntelligenceDashboard />
      </main>,
      <main id="p-universal">
        <h1>Universal Intelligence</h1>
        <UniversalIntelligenceWorkspace
          locale="en"
          attributes={[]}
          documents={[]}
          syncSubjectId="11111111-1111-4111-8111-111111111111"
          currentUser={null}
          authToken={null}
          onOpenDetail={vi.fn()}
          onToast={vi.fn()}
        />
      </main>,
    ];

    for (const panel of panels) {
      const view = render(panel);
      await expectNoAxeViolations(view.container);
      view.unmount();
    }
    vi.restoreAllMocks();
  }, 15000);
});
