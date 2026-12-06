import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  executeUniversalToolAction,
  fetchUniversalStatus,
  runUniversalHackathonDemo,
  runUniversalStream,
} from '../src/agents/universalClient';
import {
  createInitialRoles,
  createSampleIntents,
  createSeedOpportunities,
} from '../src/domain/seed';
import { buildContinuityAssessments } from '../src/engine/continuity';
import { toProfileMap } from '../src/engine/eligibility';
import type { MinimizedAiContext } from '../src/engine/privacyGate';
import { AdminDashboardPanel } from '../src/ui/AdminDashboardPanel';
import { OpportunityRadar } from '../src/ui/OpportunityRadar';
import { PrivacyVaultPanel } from '../src/ui/PrivacyVaultPanel';
import { RoleProfilePanel } from '../src/ui/RoleProfilePanel';
import { HelpSupportPanel } from '../src/ui/dashboard/HelpSupportPanel';
import { ConfirmDialog } from '../src/ui/primitives/ConfirmDialog';
import { ErrorBoundary } from '../src/ui/primitives/ErrorBoundary';
import { ToastRegion } from '../src/ui/primitives/ToastRegion';

function ThrowOnce({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error('Simulated render crash');
  }
  return <p>Recovered child content</p>;
}

const SAMPLE_MINIMIZED_CONTEXT: MinimizedAiContext = {
  activeRoleLabels: ['Student'],
  activeIntentTitles: ['Secure engineering scholarship'],
  safeAttributes: { country: 'India', educationLevel: 'undergraduate' },
  redactedAttributeKeys: ['annualHouseholdIncomeUsd'],
  scrubbedFreeTextCount: 1,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('UI Panels, Primitives & Interactive Flows', () => {
  it('routes HelpSupportPanel navigation cards and guidance drawer button', () => {
    const onNavigate = vi.fn();
    const onOpenGuidanceDrawer = vi.fn();
    render(
      <HelpSupportPanel
        onNavigate={onNavigate}
        onOpenGuidanceDrawer={onOpenGuidanceDrawer}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Step-by-Step Guided Assistant/i }));
    fireEvent.click(screen.getByRole('button', { name: /Ask Gemini AI Assistant/i }));
    fireEvent.click(screen.getByRole('button', { name: /Privacy & Vault Security/i }));

    expect(onOpenGuidanceDrawer).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledTimes(2);
  });

  it('exercises PrivacyVaultPanel lock, unlock, rotate, and encrypted backup actions', async () => {
    const onEnableLock = vi.fn().mockResolvedValue(undefined);
    const onRotatePassphrase = vi.fn().mockResolvedValue(undefined);
    const onUnlock = vi.fn().mockResolvedValue(undefined);
    const onLockNow = vi.fn();
    const onExportBackup = vi.fn().mockResolvedValue({
      version: 1,
      salt: 'salt',
      iv: 'iv',
      ciphertext: 'cipher',
      createdAt: Date.now(),
    });
    const onRestoreBackup = vi.fn().mockResolvedValue(undefined);

    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: vi.fn(() => 'blob:test-backup'),
        revokeObjectURL: vi.fn(),
      }),
    );

    const { rerender } = render(
      <PrivacyVaultPanel
        storageHealth={{ persisted: true, opfsSupported: true, quotaBytes: 1024, usageBytes: 64 }}
        lockEnabled={false}
        isUnlocked={true}
        minimizedContext={SAMPLE_MINIMIZED_CONTEXT}
        auditLogs={[
          {
            id: 'log-1',
            timestamp: Date.now(),
            action: 'vault_initialized',
            detail: 'Initialized local OPFS vault',
          },
        ]}
        onEnableLock={onEnableLock}
        onRotatePassphrase={onRotatePassphrase}
        onUnlock={onUnlock}
        onLockNow={onLockNow}
        onExportBackup={onExportBackup}
        onRestoreBackup={onRestoreBackup}
      />,
    );

    const passInput = screen.getByLabelText(/Set Vault Passphrase/i);
    fireEvent.change(passInput, { target: { value: 'StrongPass#123' } });
    fireEvent.click(screen.getByRole('button', { name: /Show passphrase/i }));
    fireEvent.click(screen.getByRole('button', { name: /Enable Lock/i }));
    await waitFor(() => expect(onEnableLock).toHaveBeenCalledWith('StrongPass#123'));

    fireEvent.change(screen.getByLabelText(/^Backup passphrase \(min\. 8 characters\)/i), {
      target: { value: 'BackupPass#456' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Export Encrypted Backup/i }));
    await waitFor(() => expect(onExportBackup).toHaveBeenCalledWith('BackupPass#456'));

    rerender(
      <PrivacyVaultPanel
        storageHealth={{ persisted: false, opfsSupported: false, quotaBytes: 0, usageBytes: 0 }}
        lockEnabled={true}
        isUnlocked={false}
        minimizedContext={SAMPLE_MINIMIZED_CONTEXT}
        auditLogs={[]}
        onEnableLock={onEnableLock}
        onRotatePassphrase={onRotatePassphrase}
        onUnlock={onUnlock}
        onLockNow={onLockNow}
        onExportBackup={onExportBackup}
        onRestoreBackup={onRestoreBackup}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Enter Vault Passphrase to unlock/i), {
      target: { value: 'StrongPass#123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Unlock$/i }));
    await waitFor(() => expect(onUnlock).toHaveBeenCalledWith('StrongPass#123'));

    rerender(
      <PrivacyVaultPanel
        storageHealth={null}
        lockEnabled={true}
        isUnlocked={true}
        minimizedContext={SAMPLE_MINIMIZED_CONTEXT}
        auditLogs={[]}
        onEnableLock={onEnableLock}
        onRotatePassphrase={onRotatePassphrase}
        onUnlock={onUnlock}
        onLockNow={onLockNow}
        onExportBackup={onExportBackup}
        onRestoreBackup={onRestoreBackup}
      />,
    );

    fireEvent.change(screen.getByLabelText('Current vault passphrase'), {
      target: { value: 'StrongPass#123' },
    });
    fireEvent.change(screen.getByLabelText('New vault passphrase'), {
      target: { value: 'RotatedPass#789' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Rotate$/i }));
    await waitFor(() =>
      expect(onRotatePassphrase).toHaveBeenCalledWith('StrongPass#123', 'RotatedPass#789'),
    );

    fireEvent.click(screen.getByRole('button', { name: /Lock Vault Now/i }));
    expect(onLockNow).toHaveBeenCalledTimes(1);
  });

  it('validates and dispatches RoleProfilePanel role, custom role, and intent handlers', async () => {
    const now = Date.now();
    const roles = createInitialRoles(now);
    const intents = createSampleIntents(now);
    const onToggleRole = vi.fn().mockResolvedValue(undefined);
    const onAddCustomRole = vi.fn().mockResolvedValue(undefined);
    const onSaveAttribute = vi.fn().mockResolvedValue(undefined);
    const onClearAttribute = vi.fn().mockResolvedValue(undefined);
    const onAddIntent = vi.fn().mockResolvedValue(undefined);
    const onToggleIntentStatus = vi.fn().mockResolvedValue(undefined);

    render(
      <RoleProfilePanel
        roles={roles}
        attributes={[]}
        intents={intents}
        assessments={[]}
        onToggleRole={onToggleRole}
        onAddCustomRole={onAddCustomRole}
        onSaveAttribute={onSaveAttribute}
        onClearAttribute={onClearAttribute}
        onAddIntent={onAddIntent}
        onToggleIntentStatus={onToggleIntentStatus}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: new RegExp(roles[0]!.label, 'i') }));
    await waitFor(() => expect(onToggleRole).toHaveBeenCalledWith(roles[0]!));

    fireEvent.click(screen.getByRole('button', { name: /^Add Role$/i }));
    expect(screen.getByRole('alert')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Custom role name/i), {
      target: { value: 'Research Fellow' },
    });
    fireEvent.change(screen.getByLabelText(/Description \(optional\)/i), {
      target: { value: 'STEM graduate applicant' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Add Role$/i }));
    await waitFor(() =>
      expect(onAddCustomRole).toHaveBeenCalledWith('Research Fellow', 'STEM graduate applicant'),
    );

    fireEvent.change(screen.getByLabelText(/Goal or intent/i), {
      target: { value: 'Apply for NSP Post-Matric Scholarship' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Add Intent$/i }));
    await waitFor(() =>
      expect(onAddIntent).toHaveBeenCalledWith('Apply for NSP Post-Matric Scholarship', 'scholarship'),
    );

    const statusBtn = screen.getAllByRole('button', { name: /Mark Completed|Reopen/i })[0]!;
    fireEvent.click(statusBtn);
    await waitFor(() => expect(onToggleIntentStatus).toHaveBeenCalledTimes(1));
  });

  it('renders OpportunityRadar buckets and dispatches start-tracking and guidance callbacks', async () => {
    const now = Date.now();
    const opps = createSeedOpportunities(now);
    const assessments = buildContinuityAssessments(
      opps,
      toProfileMap([]),
      [],
      [],
      ['student'],
    );
    const onStartTracking = vi.fn().mockResolvedValue(undefined);
    const onOpenGuidance = vi.fn();

    render(
      <OpportunityRadar
        assessments={assessments}
        onStartTracking={onStartTracking}
        onOpenGuidance={onOpenGuidance}
      />,
    );

    const guidanceButtons = screen.getAllByRole('button', { name: /Guide Me/i });
    expect(guidanceButtons.length).toBeGreaterThan(0);
    fireEvent.click(guidanceButtons[0]!);
    expect(onOpenGuidance).toHaveBeenCalledTimes(1);

    const detailButtons = screen.getAllByRole('button', { name: /Eligibility & Docs/i });
    fireEvent.click(detailButtons[0]!);
    expect(screen.getByRole('button', { name: /Hide Breakdown/i })).toBeInTheDocument();

    const trackButtons = screen.queryAllByRole('button', { name: /Track in Continuity/i });
    if (trackButtons.length > 0) {
      fireEvent.click(trackButtons[0]!);
      await waitFor(() => expect(onStartTracking).toHaveBeenCalledTimes(1));
    }
  });

  it('loads AdminDashboardPanel metrics and processes verification queue approvals', async () => {
    let queueApproved = false;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/admin/dashboard')) {
        return new Response(
          JSON.stringify({
            generatedAt: new Date().toISOString(),
            publishedOpportunities: {
              totalCatalog: 535,
              officiallyVerified: 529,
              awaitingVerification: 1,
              expired: 0,
            },
            notificationsAndConsent: {
              notificationsShown: 12,
              consentsGranted: 8,
              consentsRevoked: 1,
            },
            applicationPrepAndSubmissions: {
              draftsPrepared: 5,
              pendingUserConfirmations: 2,
              successfulSubmissions: 3,
              failedSubmissions: 0,
              portalStatusBreakdown: { submitted: 3 },
            },
            trackedApplications: [
              {
                applicationId: 'app-1234567890ab',
                opportunityId: 'opp-1',
                schemeId: 'NSP-101',
                portalName: 'National Scholarship Portal',
                portalStatus: 'submitted',
                receiptReference: 'NSP-2026-8891',
                submittedAt: new Date().toISOString(),
                nextActionAt: null,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/admin/data-intelligence')) {
        return new Response(
          JSON.stringify({ apiKeyConfigured: true, datasets: [], historicalRecords: [] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/admin/verification-queue') && !url.includes('/verify')) {
        return new Response(
          JSON.stringify({
            items: queueApproved
              ? []
              : [
                  {
                    id: 'q-1',
                    title: 'AICTE Pragati Scheme',
                    provider: 'AICTE',
                    sourceId: 'src-aicte',
                    canonicalSourceUrl: 'https://www.aicte-india.org',
                    verificationStatus: 'awaiting_verification',
                  },
                ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/verify')) {
        queueApproved = true;
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true, count: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    render(<AdminDashboardPanel />);
    const tokenInput = screen.getByLabelText('Admin Bearer Token');
    fireEvent.change(tokenInput, { target: { value: 'valid-admin-token-12345' } });
    fireEvent.click(screen.getByRole('button', { name: /Load Dashboard/i }));

    await waitFor(() => expect(screen.getByText('529')).toBeInTheDocument());
    expect(screen.getByText('AICTE Pragati Scheme')).toBeInTheDocument();
    expect(screen.getByText('NSP-2026-8891')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Approve$/i }));
    await waitFor(() => expect(screen.queryByText('AICTE Pragati Scheme')).not.toBeInTheDocument());
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('handles ConfirmDialog, ErrorBoundary recovery, and ToastRegion dismiss', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const onDismiss = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const { rerender } = render(
      <div>
        <ConfirmDialog
          open={true}
          title="Delete record?"
          description="This removes the selected file."
          confirmLabel="Delete"
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
        <ToastRegion
          toasts={[{ id: 't-1', message: 'Saved profile preferences' }]}
          onDismiss={onDismiss}
        />
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Delete$/i }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Dismiss notification/i }));
    expect(onDismiss).toHaveBeenCalledWith('t-1');

    let shouldThrow = true;
    const boundaryView = render(
      <ErrorBoundary sectionName="Scholarship Feed">
        <ThrowOnce shouldThrow={shouldThrow} />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/Unable to render Scholarship Feed/i)).toBeInTheDocument();
    shouldThrow = false;
    boundaryView.rerender(
      <ErrorBoundary sectionName="Scholarship Feed">
        <ThrowOnce shouldThrow={false} />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Try recovering view/i }));
    expect(screen.getByText('Recovered child content')).toBeInTheDocument();
    rerender(<div />);
  });
});

describe('universalClient SSE, Tool Execution & HTML Error Guards', () => {
  it('parses SSE stage events and final result from runUniversalStream', async () => {
    const mockResult = {
      sessionId: 'sess-1',
      traceId: 'trace-1',
      geminiUsed: true,
      geminiModel: 'gemini-3.5-flash-lite',
      geminiConfigured: true,
      documentConsentApplied: true,
      understanding: {
        intent: 'scholarship_discovery',
        domain: 'education',
        user_goal: 'Find scholarships',
        input_summary: 'Engineering student in Tamil Nadu',
        extracted_entities: [],
        extracted_facts: [],
        relevant_dates: [],
        financial_information: [],
        eligibility_requirements: [],
        missing_information: [],
        risk_flags: [],
        recommended_actions: [],
        required_tools: [],
        source_requirements: [],
        confidence: 0.92,
        requires_user_confirmation: false,
      },
      agentTasks: [],
      toolExecutions: [],
      scholarshipMatches: [],
      sourceReferences: [],
      finalSynthesis: 'Matched 3 scholarships.',
      isSampleDemo: false,
    };

    const ssePayload = [
      'event: stage\ndata: {"stageOrder":1,"agentName":"understanding","status":"completed","label":"Understanding","detail":"Parsed goal"}\n\n',
      `event: final\ndata: ${JSON.stringify(mockResult)}\n\n`,
    ].join('');

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(ssePayload));
        controller.close();
      },
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      }),
    );

    const stages: string[] = [];
    const result = await runUniversalStream({
      text: 'Check scholarship eligibility for raj@example.com',
      files: [],
      language: 'en',
      documentConsentGranted: true,
      aiConsentGranted: true,
      persistSession: false,
      syncSubjectId: '11111111-1111-4111-8111-111111111111',
      onStageEvent: (evt) => stages.push(evt.agentName),
    });

    expect(stages).toEqual(['understanding']);
    expect(result.traceId).toBe('trace-1');
    expect(result.geminiUsed).toBe(true);
  });

  it('guards HTML responses and invokes demo/tool/status endpoints', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('<!doctype html><html><body>Fallback</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            available: true,
            geminiConfigured: true,
            model: 'gemini-3.5-flash-lite',
            liveModel: 'gemini-3.8-live',
            tools: ['scholarship_search'],
            domains: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            toolName: 'scholarship_search',
            executed: true,
            confirmationRequired: false,
            result: { matched: 4 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            demoBanner: 'Hackathon Demo',
            demoStudent: 'Ananya',
            result: { traceId: 'demo-1', isSampleDemo: true },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

    await expect(
      runUniversalStream({
        text: 'Find scholarship',
        files: [],
        language: 'en',
        documentConsentGranted: false,
        aiConsentGranted: true,
        persistSession: false,
        onStageEvent: () => undefined,
      }),
    ).rejects.toThrow();

    const status = await fetchUniversalStatus(false);
    expect(status.model).toBe('gemini-3.5-flash-lite');

    const toolRes = await executeUniversalToolAction({
      toolName: 'scholarship_search',
      args: { query: 'NSP' },
      userConfirmed: true,
      syncSubjectId: '11111111-1111-4111-8111-111111111111',
    });
    expect(toolRes.executed).toBe(true);

    const demo = await runUniversalHackathonDemo({
      syncSubjectId: '11111111-1111-4111-8111-111111111111',
    });
    expect(demo.result.isSampleDemo).toBe(true);
  });
});
