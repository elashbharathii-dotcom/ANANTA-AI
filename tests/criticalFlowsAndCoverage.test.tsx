import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentIndexRecord } from '../src/domain/schemas';
import {
  createInitialRoles,
  createSampleIntents,
  createSeedOpportunities,
} from '../src/domain/seed';
import { LocalDeterministicGuidanceAdapter } from '../src/engine/aiAdapter';
import { buildContinuityAssessments } from '../src/engine/continuity';
import { toProfileMap } from '../src/engine/eligibility';
import { AiChatWorkspace } from '../src/ui/AiChatWorkspace';
import { DocumentVaultPanel } from '../src/ui/DocumentVaultPanel';
import { DashboardHeader } from '../src/ui/dashboard/DashboardHeader';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('LocalDeterministicGuidanceAdapter — All Branch & Privacy Paths', () => {
  it('handles expiry, missing docs, deadlines, eligibility explanations, and PII-scrubbed fallback cleanly', async () => {
    const adapter = new LocalDeterministicGuidanceAdapter();
    const now = Date.now();
    const roles = createInitialRoles(now);
    const intents = createSampleIntents(now);
    const opps = createSeedOpportunities(now);

    const expiredDoc: DocumentIndexRecord = {
      id: 'doc-1',
      title: 'Old Income Certificate',
      docType: 'income_certificate',
      mimeType: 'text/plain',
      byteSize: 256,
      storageBackend: 'memory-fallback',
      opfsPath: 'opfs://doc-1',
      ivBase64: 'AAAAAAAAAAAAAAA=',
      encrypted: true,
      issuedAt: now - 400 * 86_400_000,
      expiresAt: now - 10 * 86_400_000,
      createdAt: now - 400 * 86_400_000,
      updatedAt: now - 400 * 86_400_000,
    };

    const upcomingDoc: DocumentIndexRecord = {
      ...expiredDoc,
      id: 'doc-2',
      title: 'FY2026 Caste Certificate',
      docType: 'caste_certificate',
      expiresAt: now + 30 * 86_400_000,
    };

    const assessments = buildContinuityAssessments(
      opps,
      toProfileMap([]),
      [upcomingDoc],
      [],
      ['student'],
    );
    const firstAssessment = assessments[0]!;

    const noExpOut = await adapter.generateGuidance({
      question: 'When does my document expire?',
      roles,
      attributes: [],
      intents,
      documents: [],
      assessment: null,
    });
    expect(noExpOut.answer).toContain('No uploaded documents');
    expect(noExpOut.isGenerativeAi).toBe(false);

    const expiredOut = await adapter.generateGuidance({
      question: 'Which document expired first?',
      roles,
      attributes: [],
      intents,
      documents: [expiredDoc, upcomingDoc],
      assessment: firstAssessment,
    });
    expect(expiredOut.answer).toContain('already expired');

    const upcomingOut = await adapter.generateGuidance({
      question: 'When do I need to renew?',
      roles,
      attributes: [],
      intents,
      documents: [upcomingDoc],
      assessment: firstAssessment,
    });
    expect(upcomingOut.answer).toContain('expires on');

    const missingDocsOut = await adapter.generateGuidance({
      question: 'Which documents are missing?',
      roles,
      attributes: [],
      intents,
      documents: [upcomingDoc],
      assessment: null,
    });
    expect(missingDocsOut.answer).toContain('1 document(s)');

    const assessedDocsOut = await adapter.generateGuidance({
      question: 'Check my missing upload requirements',
      roles,
      attributes: [],
      intents,
      documents: [upcomingDoc],
      assessment: firstAssessment,
    });
    expect(assessedDocsOut.answer).toContain(firstAssessment.opportunity.title);

    const rollingAssessment = {
      ...firstAssessment,
      daysUntilDeadline: null,
    };
    const rollingDeadline = await adapter.generateGuidance({
      question: 'When is the deadline due?',
      roles,
      attributes: [],
      intents,
      documents: [upcomingDoc],
      assessment: rollingAssessment,
    });
    expect(rollingDeadline.answer).toContain('rolling intake');

    const closedDeadline = await adapter.generateGuidance({
      question: 'When is the application due?',
      roles,
      attributes: [],
      intents,
      documents: [upcomingDoc],
      assessment: { ...firstAssessment, daysUntilDeadline: -5 },
    });
    expect(closedDeadline.answer).toContain('passed 5 day(s) ago');

    const eligQuestion = await adapter.generateGuidance({
      question: 'Why am I eligible or missing criteria?',
      roles,
      attributes: [],
      intents,
      documents: [upcomingDoc],
      assessment: firstAssessment,
    });
    expect(eligQuestion.answer).toBeTruthy();

    const piiScrubbedOpen = await adapter.generateGuidance({
      question: 'Contact raj@example.com or 9876543210 for custom advice',
      roles,
      attributes: [],
      intents,
      documents: [],
      assessment: null,
    });
    expect(piiScrubbedOpen.answer).toContain('[redacted-email]');
    expect(piiScrubbedOpen.answer).not.toContain('raj@example.com');
  });
});

describe('AiChatWorkspace & DashboardHeader Interactive Coverage', () => {
  it('renders AiChatWorkspace, submits natural-language prompts, and resets conversation', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/gemini/status')) {
        return new Response(
          JSON.stringify({
            configured: true,
            connected: true,
            status: 'CONNECTED',
            model: 'gemini-3.5-flash-lite',
            liveModel: 'gemini-3.8-live',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/assistant/chat')) {
        return new Response(
          JSON.stringify({
            reply: 'Grounded match summary for Tamil Nadu engineering student.',
            geminiUsed: true,
            geminiModel: 'gemini-3.5-flash-lite',
            matchedOpportunities: [],
            citations: ['https://scholarships.gov.in'],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const opps = createSeedOpportunities(Date.now());
    const assessments = buildContinuityAssessments(
      opps,
      toProfileMap([]),
      [],
      [],
      ['student'],
    );

    render(
      <AiChatWorkspace
        locale="en"
        attributes={[]}
        documents={[]}
        assessments={assessments}
        syncSubjectId="11111111-1111-4111-8111-111111111111"
        currentUser={null}
        authToken={null}
        onOpenDetail={vi.fn()}
        onNavigateProfile={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText(/Gemini gemini-3.5-flash-lite Active/i)).toBeInTheDocument(),
    );

    const consentCheckbox = screen.getByLabelText(/Use non-PII profile context/i);
    fireEvent.click(consentCheckbox);
    fireEvent.click(consentCheckbox);

    const input = screen.getByLabelText(/Ask ANANTA AI about scholarships/i);
    fireEvent.change(input, { target: { value: 'Find merit scholarships in Tamil Nadu' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send$/i }));

    await waitFor(() =>
      expect(screen.getByText(/Find merit scholarships in Tamil Nadu/i)).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole('button', { name: /^Reset$/i }));
    await waitFor(() =>
      expect(
        screen.queryByText(/Find merit scholarships in Tamil Nadu/i),
      ).not.toBeInTheDocument(),
    );
  });

  it('triggers DashboardHeader search, quick actions, and profile dropdown menu items', () => {
    const onSearchChange = vi.fn();
    const onSearchSubmit = vi.fn();
    const onToggleLocale = vi.fn();
    const onTogglePresentationMode = vi.fn();
    const onOpenMobileMenu = vi.fn();
    const onNavigate = vi.fn();
    const onOpenAuthModal = vi.fn();
    const onOpenGuidanceDrawer = vi.fn();
    const onSignOut = vi.fn();

    render(
      <DashboardHeader
        searchQuery="NSP"
        onSearchChange={onSearchChange}
        onSearchSubmit={onSearchSubmit}
        geminiActive={true}
        geminiModel="gemini-3.5-flash-lite"
        unreadCount={4}
        currentUser={{
          userId: 'u-1',
          email: 'ananya@example.com',
          displayName: 'Ananya S',
          role: 'student',
          syncSubjectId: '11111111-1111-4111-8111-111111111111',
        }}
        studentName="Ananya S"
        locale="en"
        presentationMode="simple"
        onToggleLocale={onToggleLocale}
        onTogglePresentationMode={onTogglePresentationMode}
        onOpenMobileMenu={onOpenMobileMenu}
        onNavigate={onNavigate}
        onOpenAuthModal={onOpenAuthModal}
        onOpenGuidanceDrawer={onOpenGuidanceDrawer}
        onSignOut={onSignOut}
      />,
    );

    const searchBox = screen.getByLabelText(/Global scholarship and scheme search/i);
    fireEvent.change(searchBox, { target: { value: 'AICTE Pragati' } });
    expect(onSearchChange).toHaveBeenCalledWith('AICTE Pragati');
    fireEvent.submit(searchBox.closest('form')!);
    expect(onSearchSubmit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Switch language between English and Tamil/i }));
    expect(onToggleLocale).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /^Notifications$/i }));
    expect(onNavigate).toHaveBeenCalledWith('notifications');

    fireEvent.click(screen.getByRole('button', { name: /Guided Assistant/i }));
    expect(onOpenGuidanceDrawer).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Ananya S/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Student Profile & Onboarding/i }));
    expect(onNavigate).toHaveBeenCalledWith('roles');

    fireEvent.click(screen.getByRole('button', { name: /Ananya S/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Simple Mode/i }));
    expect(onTogglePresentationMode).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Ananya S/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Admin Operations/i }));
    expect(onNavigate).toHaveBeenCalledWith('admin');
  });
});

describe('DocumentVaultPanel — Validation, Local Save, Preview & Delete', () => {
  it('validates title input, saves local record, previews decrypted text, and confirms deletion', async () => {
    const onUploadDocument = vi.fn().mockResolvedValue(undefined);
    const onReadDocument = vi
      .fn()
      .mockResolvedValue(new TextEncoder().encode('Verified Income Certificate Content'));
    const onDeleteDocument = vi.fn().mockResolvedValue(undefined);
    const onNavigatePrivacy = vi.fn();

    const doc: DocumentIndexRecord = {
      id: 'local-doc-1',
      title: 'Income Certificate 2026',
      docType: 'income_certificate',
      mimeType: 'text/plain',
      byteSize: 2048,
      storageBackend: 'opfs-worker',
      opfsPath: 'opfs://local-doc-1',
      ivBase64: 'AAAAAAAAAAAAAAA=',
      encrypted: true,
      issuedAt: null,
      expiresAt: Date.now() - 86_400_000,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    const { rerender } = render(
      <DocumentVaultPanel
        documents={[doc]}
        vaultLocked={true}
        hasVaultKey={true}
        onUploadDocument={onUploadDocument}
        onReadDocument={onReadDocument}
        onDeleteDocument={onDeleteDocument}
        onNavigatePrivacy={onNavigatePrivacy}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Vault Locked — Unlock/i }));
    expect(onNavigatePrivacy).toHaveBeenCalledTimes(1);

    rerender(
      <DocumentVaultPanel
        documents={[doc]}
        vaultLocked={false}
        hasVaultKey={true}
        onUploadDocument={onUploadDocument}
        onReadDocument={onReadDocument}
        onDeleteDocument={onDeleteDocument}
        onNavigatePrivacy={onNavigatePrivacy}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Save to Local Vault/i }));
    expect(screen.getByText(/Enter a descriptive document title/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Document Title/i), {
      target: { value: 'NSP Bonafide Certificate' },
    });
    fireEvent.change(screen.getByLabelText(/Or Store Reference \/ Certificate Note Locally/i), {
      target: { value: 'Signed by Principal Anna University' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save to Local Vault/i }));
    await waitFor(() => expect(onUploadDocument).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /^Inspect$/i }));
    await waitFor(() =>
      expect(screen.getByText(/Verified Income Certificate Content/i)).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole('button', { name: /Close Preview/i }));
    expect(
      screen.queryByText(/Verified Income Certificate Content/i),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Delete$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Delete Document$/i }));
    await waitFor(() => expect(onDeleteDocument).toHaveBeenCalledWith(doc));
  });
});
