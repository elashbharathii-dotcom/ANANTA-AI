import { useEffect, useState } from 'react';
import { Bell, Check, Clock, ExternalLink, Mail, RefreshCw, Settings2, Smartphone, Trash2 } from 'lucide-react';
import {
  dismissBackendNotification,
  fetchBackendNotifications,
  fetchNotificationDeliveryLogs,
  markBackendNotificationRead,
  saveBackendNotificationPreferences,
  triggerBackendNotificationDispatch,
  type NotificationDeliveryLogDTO,
  type RemoteNotificationDTO,
} from '../agents/remoteCatalogClient';
import type {
  DocumentIndexRecord,
  NotificationPreferencesRecord,
} from '../domain/schemas';
import { isSafeHttpUrl, type OpportunityAssessment } from '../engine/continuity';
import { db } from '../vault/db';
import { Button } from './primitives/Button';
import { StatusBadge } from './primitives/StatusBadge';

interface NotificationsPanelProps {
  syncSubjectId: string;
  authToken: string | null;
  assessments: OpportunityAssessment[];
  documents: DocumentIndexRecord[];
  onOpenDetail: (opportunityId: string) => void;
}

const DEFAULT_PREFS: Omit<NotificationPreferencesRecord, 'id' | 'updatedAt'> = {
  deadlineAlerts: true,
  openingSoonAlerts: true,
  newMatchAlerts: true,
  missingDocAlerts: true,
  applicationStatusAlerts: true,
  savedReminderAlerts: true,
  profileCompletionAlerts: true,
  officialSchemeUpdates: true,
  checklistReminders: true,
  inAppEnabled: true,
  emailEnabled: false,
  emailDigestEnabled: false,
  pushEnabled: false,
  timezone: 'Asia/Kolkata',
  leadDays: 14,
};

export function NotificationsPanel({
  syncSubjectId,
  authToken,
  assessments,
  documents,
  onOpenDetail,
}: NotificationsPanelProps) {
  const [remoteItems, setRemoteItems] = useState<RemoteNotificationDTO[]>([]);
  const [prefs, setPrefs] = useState(DEFAULT_PREFS);
  const [emailConfigured, setEmailConfigured] = useState(false);
  const [backendAvailable, setBackendAvailable] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [dispatchNotice, setDispatchNotice] = useState<string | null>(null);
  const [deliveryLogs, setDeliveryLogs] = useState<NotificationDeliveryLogDTO[]>([]);
  const [localReadIds, setLocalReadIds] = useState<Set<string>>(new Set());

  const reloadAll = async () => {
    const [notifRes, logsRes] = await Promise.all([
      fetchBackendNotifications({ syncSubjectId, token: authToken }),
      fetchNotificationDeliveryLogs(authToken),
    ]);
    setBackendAvailable(notifRes.available);
    setEmailConfigured(notifRes.emailConfigured);
    if (notifRes.available) {
      setRemoteItems(notifRes.items);
      if (notifRes.preferences) setPrefs({ ...DEFAULT_PREFS, ...notifRes.preferences });
    }
    if (logsRes.available) {
      setDeliveryLogs(logsRes.logs);
    }
  };

  useEffect(() => {
    let active = true;
    void fetchBackendNotifications({ syncSubjectId, token: authToken }).then((res) => {
      if (!active) return;
      setBackendAvailable(res.available);
      setEmailConfigured(res.emailConfigured);
      if (res.available) {
        setRemoteItems(res.items);
        if (res.preferences) setPrefs({ ...DEFAULT_PREFS, ...res.preferences });
      }
    });
    void fetchNotificationDeliveryLogs(authToken).then((logsRes) => {
      if (active && logsRes.available) {
        setDeliveryLogs(logsRes.logs);
      }
    });
    return () => {
      active = false;
    };
  }, [syncSubjectId, authToken]);

  const persistPrefs = async (next: typeof DEFAULT_PREFS) => {
    setPrefs(next);
    setSavingPrefs(true);
    try {
      await db.notificationPreferences.put({
        id: 'primary',
        ...next,
        updatedAt: Date.now(),
      });
      await saveBackendNotificationPreferences({
        syncSubjectId,
        token: authToken,
        preferences: next,
      });
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleTogglePref = async (key: keyof typeof DEFAULT_PREFS) => {
    const current = Boolean(prefs[key]);
    if (key === 'pushEnabled' && !current && typeof window !== 'undefined' && 'Notification' in window) {
      if (window.Notification.permission === 'default') {
        await window.Notification.requestPermission().catch(() => undefined);
      }
    }
    const next = { ...prefs, [key]: !current };
    await persistPrefs(next);
  };

  const handleDispatchNow = async () => {
    setDispatching(true);
    setDispatchNotice(null);
    try {
      const res = await triggerBackendNotificationDispatch(authToken);
      if (res.ok) {
        setDispatchNotice(
          `Synced ${res.syncStats?.createdCount ?? 0} new alert(s), scheduled ${res.syncStats?.scheduledCount ?? 0}, dispatched ${res.dispatchStats?.dispatched ?? 0}.`,
        );
        await reloadAll();
      } else {
        setDispatchNotice('Sign in to sync and dispatch scheduled background notifications.');
      }
    } finally {
      setDispatching(false);
    }
  };

  // Derive truthful local missing-doc & new-match alerts alongside server deadline alerts
  const derivedAlerts: RemoteNotificationDTO[] = [];

  if (prefs.newMatchAlerts) {
    const eligibleReal = assessments.filter(
      (a) => !a.opportunity.isSampleFixture && a.eligibility.status === 'eligible',
    );
    for (const a of eligibleReal.slice(0, 3)) {
      derivedAlerts.push({
        notificationId: `local_match_${a.opportunity.id}`,
        notificationType: 'new_match',
        title: `Eligible match: ${a.opportunity.title}`,
        message: `You meet the verified criteria (${a.opportunity.benefitAmountText ?? a.opportunity.benefitSummary}).`,
        opportunityId: a.opportunity.id,
        actionUrl: a.opportunity.applicationUrl ?? a.opportunity.sourceUrl,
        isRead: localReadIds.has(`local_match_${a.opportunity.id}`),
        createdAt: new Date().toISOString(),
      });
    }
  }

  if (prefs.missingDocAlerts) {
    const expiringDocs = documents.filter(
      (d) => d.expiresAt !== null && d.expiresAt - Date.now() <= 30 * 86_400_000,
    );
    for (const doc of expiringDocs.slice(0, 3)) {
      derivedAlerts.push({
        notificationId: `local_doc_${doc.id}`,
        notificationType: 'missing_document',
        title: `Document renewal check: ${doc.title}`,
        message: 'Uploaded document is expired or expiring within 30 days.',
        opportunityId: null,
        actionUrl: null,
        isRead: localReadIds.has(`local_doc_${doc.id}`),
        createdAt: new Date().toISOString(),
      });
    }
  }

  const combined = [...remoteItems, ...derivedAlerts];

  const handleMarkRead = async (item: RemoteNotificationDTO) => {
    if (item.notificationId.startsWith('local_')) {
      setLocalReadIds((prev) => new Set(prev).add(item.notificationId));
      return;
    }
    setRemoteItems((prev) =>
      prev.map((r) =>
        r.notificationId === item.notificationId ? { ...r, isRead: true } : r,
      ),
    );
    await markBackendNotificationRead({
      notificationId: item.notificationId,
      syncSubjectId,
      token: authToken,
    });
  };

  return (
    <div className="space-y-6">
      <section className="glass-strip rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--color-fg)]">
            <Settings2 className="h-4 w-4 text-[var(--color-primary)]" aria-hidden="true" />
            Notification Preferences
          </h2>
          <StatusBadge tone={backendAvailable ? 'success' : 'neutral'}>
            {backendAvailable ? 'Synced with Server' : 'Local Alerts Mode'}
          </StatusBadge>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
          {(
            [
              ['deadlineAlerts', '1. Deadline Alerts'],
              ['openingSoonAlerts', '2. Upcoming Application Openings'],
              ['savedReminderAlerts', '3. Saved Scholarship Updates'],
              ['applicationStatusAlerts', '4. Application Status Updates'],
              ['missingDocAlerts', '5. Missing / Expiring Documents'],
              ['profileCompletionAlerts', '6. Profile Completion Reminders'],
              ['newMatchAlerts', '7. New Scholarship Matches'],
              ['officialSchemeUpdates', '8. Official Scheme & Deadline Changes'],
              ['checklistReminders', '9. Application Checklist Reminders'],
              ['inAppEnabled', 'Channel: In-App Alerts'],
              ['emailDigestEnabled', 'Channel: Email Notifications (SMTP)'],
              ['pushEnabled', 'Channel: Browser Push Notifications'],
            ] as Array<[keyof typeof DEFAULT_PREFS, string]>
          ).map(([key, label]) => (
            <label
              key={key}
              className="flex cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2.5 text-[var(--color-fg)]"
            >
              <span>{label}</span>
              <input
                type="checkbox"
                checked={Boolean(prefs[key])}
                disabled={savingPrefs}
                onChange={() => void handleTogglePref(key)}
                className="h-4 w-4 accent-[var(--color-primary)]"
              />
            </label>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-2 text-[var(--color-fg)]">
            <Clock className="h-3.5 w-3.5 text-[var(--color-primary)]" aria-hidden="true" />
            <span>Timezone:</span>
            <select
              aria-label="Notification timezone"
              value={prefs.timezone ?? 'Asia/Kolkata'}
              onChange={(e) => void persistPrefs({ ...prefs, timezone: e.target.value })}
              className="rounded border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2 py-1 text-xs"
            >
              <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
              <option value="UTC">UTC</option>
              <option value="Asia/Dubai">Asia/Dubai</option>
              <option value="Europe/London">Europe/London</option>
              <option value="America/New_York">America/New_York</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-[var(--color-fg)]">
            <span>Lead window:</span>
            <select
              aria-label="Deadline lead days"
              value={prefs.leadDays ?? 14}
              onChange={(e) => void persistPrefs({ ...prefs, leadDays: Number(e.target.value) })}
              className="rounded border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2 py-1 text-xs"
            >
              <option value={7}>7 days before</option>
              <option value={14}>14 days before</option>
              <option value={30}>30 days before</option>
            </select>
          </label>
          <Button size="sm" variant="secondary" loading={dispatching} onClick={() => void handleDispatchNow()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Sync &amp; Dispatch Reminders
          </Button>
        </div>

        {dispatchNotice && (
          <p role="status" className="mt-2.5 text-xs font-medium text-[var(--color-primary)]">
            {dispatchNotice}
          </p>
        )}

        <div className="mt-3 space-y-1 text-xs text-[var(--color-fg-muted)]">
          <p className="flex items-center gap-1.5">
            <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {emailConfigured
              ? 'SMTP relay configured: email notifications are delivered when enabled.'
              : 'Email SMTP transport is not configured on this server (SMTP_HOST / SMTP_FROM); alerts remain active in-app.'}
          </p>
          <p className="flex items-center gap-1.5">
            <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {typeof window !== 'undefined' && 'Notification' in window
              ? `Browser Push API supported (Permission: ${window.Notification.permission}).`
              : 'Browser Push API unavailable in this environment; in-app alerts remain active.'}
          </p>
        </div>
      </section>

      <section className="glass-panel rounded-2xl p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--color-fg)]">
          <Bell className="h-4 w-4 text-[var(--color-primary)]" aria-hidden="true" />
          Active Alerts ({combined.length})
        </h2>

        {combined.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--color-fg-muted)]">
            No pending alerts. As scholarships match your profile or approach deadlines, notifications will appear here without duplicates.
          </p>
        ) : (
          <div className="mt-4 space-y-2.5">
            {combined.map((item) => (
              <div
                key={item.notificationId}
                className={`flex flex-wrap items-start justify-between gap-3 rounded-[var(--radius-sm)] border p-3.5 text-xs ${
                  item.isRead
                    ? 'border-[var(--color-border)] bg-[var(--color-bg)] opacity-75'
                    : 'border-[var(--color-primary)] bg-[var(--color-primary-subtle)]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone="neutral">{item.notificationType.replace(/_/g, ' ')}</StatusBadge>
                    <p className="font-semibold text-[var(--color-fg)]">{item.title}</p>
                  </div>
                  <p className="mt-1 text-[var(--color-fg-muted)]">{item.message}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {item.opportunityId && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => onOpenDetail(item.opportunityId!)}
                    >
                      Open Scheme
                    </Button>
                  )}
                  {item.actionUrl && isSafeHttpUrl(item.actionUrl) && (
                    <a
                      href={item.actionUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] px-2.5 py-1 text-xs font-medium text-[var(--color-primary)] hover:underline"
                    >
                      Portal
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                  {!item.isRead && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void handleMarkRead(item)}
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Mark Read
                    </Button>
                  )}
                  {!item.notificationId.startsWith('local_') && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        setRemoteItems((prev) =>
                          prev.filter((r) => r.notificationId !== item.notificationId),
                        );
                        await dismissBackendNotification({
                          notificationId: item.notificationId,
                          syncSubjectId,
                          token: authToken,
                        });
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Dismiss
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {deliveryLogs.length > 0 && (
        <section className="glass-strip rounded-2xl p-5 sm:p-6">
          <h3 className="text-sm font-semibold text-[var(--color-fg)]">
            Multi-Channel Delivery Audit ({deliveryLogs.length})
          </h3>
          <div className="mt-3 space-y-2 text-xs">
            {deliveryLogs.slice(0, 8).map((log) => (
              <div
                key={log.logId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2"
              >
                <span className="font-medium text-[var(--color-fg)]">
                  [{log.channel.toUpperCase()}] {log.detail ?? log.deliveryStatus}
                </span>
                <StatusBadge tone={log.deliveryStatus === 'delivered' ? 'success' : 'neutral'}>
                  {log.deliveryStatus.replace(/_/g, ' ')}
                </StatusBadge>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
