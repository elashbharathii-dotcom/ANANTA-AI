import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContinuityHub } from '../src/ui/ContinuityHub';
import { NotificationsPanel } from '../src/ui/NotificationsPanel';
import { ThemeProvider } from '../src/ui/primitives/ThemeContext';

const now = Date.now();

describe('Stage 9 UI — Smart Notification Preferences, Multi-Channel Delivery Audit & Continuity Snapshot', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders all 9 notification toggles, multi-channel controls, timezone selector, and triggers manual dispatch', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/notifications/dispatch') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            syncStats: { createdCount: 3, scheduledCount: 2 },
            dispatchStats: { processed: 2, dispatched: 2, skipped: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/notifications/delivery-logs')) {
        return new Response(
          JSON.stringify({
            logs: [
              {
                logId: 'log_1',
                channel: 'in_app',
                deliveryStatus: 'delivered',
                detail: 'Delivered to in-app Notification Center',
                createdAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/notifications')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                notificationId: '11111111-1111-4111-8111-111111111111',
                notificationType: 'official_scheme_update',
                title: 'Official deadline updated: Pragati Scholarship',
                message: 'Extended to 31 May 2026.',
                opportunityId: '22222222-2222-4222-8222-222222222222',
                actionUrl: 'https://scholarships.gov.in/',
                priority: 'high',
                isRead: false,
                createdAt: new Date().toISOString(),
              },
            ],
            preferences: {
              deadlineAlerts: true,
              openingSoonAlerts: true,
              savedReminderAlerts: true,
              applicationStatusAlerts: true,
              missingDocAlerts: true,
              profileCompletionAlerts: true,
              newMatchAlerts: true,
              officialSchemeUpdates: true,
              checklistReminders: true,
              inAppEnabled: true,
              emailEnabled: false,
              emailDigestEnabled: false,
              pushEnabled: false,
              timezone: 'Asia/Kolkata',
              leadDays: 14,
            },
            emailConfigured: false,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    render(
      <ThemeProvider>
        <NotificationsPanel
          syncSubjectId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
          authToken="test_token"
          assessments={[]}
          documents={[]}
          onOpenDetail={() => {}}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/1\. Deadline Alerts/i)).toBeInTheDocument();
      expect(screen.getByText(/2\. Upcoming Application Openings/i)).toBeInTheDocument();
      expect(screen.getByText(/6\. Profile Completion Reminders/i)).toBeInTheDocument();
      expect(screen.getByText(/8\. Official Scheme & Deadline Changes/i)).toBeInTheDocument();
      expect(screen.getByText(/9\. Application Checklist Reminders/i)).toBeInTheDocument();
      expect(screen.getByText(/Channel: Browser Push Notifications/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Notification timezone/i)).toBeInTheDocument();
      expect(screen.getByText(/Multi-Channel Delivery Audit/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Sync & Dispatch Reminders/i }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        /Synced 3 new alert\(s\), scheduled 2, dispatched 2/i,
      );
    });
  });

  it('restores complete Returning Student Continuity Snapshot inside ContinuityHub', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/continuity/snapshot')) {
        return new Response(
          JSON.stringify({
            syncSubjectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            timezone: 'Asia/Kolkata',
            profileSummary: { completionPercent: 85, onboardingStep: 5, preferredLanguage: 'en' },
            savedScholarships: [
              {
                opportunityId: 'opp_1',
                title: 'Central Sector Merit Scheme',
                provider: 'MOE',
                applicationUrl: 'https://scholarships.gov.in',
                deadlineAt: new Date(now + 10 * 86_400_000).toISOString(),
                deadlineLocal: '15 Dec 2026, 8:30 pm',
                savedAt: new Date().toISOString(),
              },
            ],
            previousAiConversations: [
              {
                sessionId: 'chat_1',
                title: 'NSP Eligibility Help Session',
                messageCount: 6,
                updatedAt: new Date().toISOString(),
              },
            ],
            inProgressApplications: [],
            pendingDocumentChecklists: [
              {
                checklistId: 'cl_1',
                opportunityId: 'opp_1',
                title: 'Central Sector Merit Scheme',
                totalCount: 3,
                pendingCount: 2,
                updatedAt: new Date().toISOString(),
              },
            ],
            eligibilityAssessments: [
              {
                opportunityId: 'opp_1',
                title: 'Central Sector Merit Scheme',
                eligibilityStatus: 'eligible',
                assessedAt: new Date().toISOString(),
              },
            ],
            notifications: { unreadCount: 2, items: [] },
            recentlyViewedOpportunities: [
              {
                opportunityId: 'opp_2',
                title: 'AICTE Pragati Scholarship',
                provider: 'AICTE',
                deadlineAt: null,
                viewedAt: new Date().toISOString(),
              },
            ],
            scheduledReminders: [
              {
                eventId: 'ev_1',
                opportunityId: 'opp_1',
                eventType: 'deadline_alert',
                channel: 'in_app',
                scheduledFor: new Date(now + 86_400_000).toISOString(),
                scheduledLocal: '6 Dec 2026, 8:30 pm',
                timezone: 'Asia/Kolkata',
                status: 'pending',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/applications')) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    render(
      <ThemeProvider>
        <ContinuityHub
          roles={[
            {
              id: 'r1',
              slug: 'student',
              label: 'Student',
              description: 'Student role',
              isCustom: false,
              isActive: true,
              priority: 1,
              updatedAt: now,
            },
          ]}
          intents={[]}
          activeIntentId={null}
          documents={[]}
          reminders={[]}
          assessments={[]}
          onSelectActiveIntent={async () => {}}
          onAdvanceStage={async () => {}}
          onStartTracking={async () => {}}
          onOpenDetail={() => {}}
          onOpenGuidance={() => {}}
          onNavigateTab={() => {}}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Returning Student Continuity Snapshot/i)).toBeInTheDocument();
      expect(screen.getByText(/85%/i)).toBeInTheDocument();
      expect(screen.getByText(/NSP Eligibility Help Session/i)).toBeInTheDocument();
      expect(screen.getByText(/2 pending/i)).toBeInTheDocument();
      expect(screen.getByText(/AICTE Pragati Scholarship/i)).toBeInTheDocument();
      expect(screen.getByText(/6 Dec 2026, 8:30 pm/i)).toBeInTheDocument();
    });
  });
});
