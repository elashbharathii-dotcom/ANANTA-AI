import type { SqlDatabase } from '../db/database.js';
import type { NotificationPreferences } from '../domain/contracts.js';

export type Stage9NotificationType =
  | 'deadline_alert'
  | 'opening_soon'
  | 'saved_reminder'
  | 'application_status'
  | 'missing_document'
  | 'profile_completion'
  | 'new_match'
  | 'official_scheme_update'
  | 'checklist_reminder'
  | 'system';

export interface NotificationItemDTO {
  notificationId: string;
  notificationType: Stage9NotificationType;
  title: string;
  message: string;
  opportunityId: string | null;
  actionUrl: string | null;
  priority: 'urgent' | 'high' | 'normal' | 'low';
  channel: 'in_app' | 'email' | 'push';
  channelsDispatched: string[];
  timezone: string;
  scheduledFor: string | null;
  isRead: boolean;
  readAt: string | null;
  dismissedAt: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ChatSessionDTO {
  sessionId: string;
  title: string;
  consentGranted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessageDTO {
  messageId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

/**
 * Scrubs raw Aadhaar numbers, PAN cards, email addresses, 10-digit mobile numbers,
 * and API bearer tokens before storing consented assistant conversation logs.
 */
export function scrubSensitiveIdentifiers(text: string): string {
  return text
    .replace(/\b\d{4}\s?\d{4}\s?\d{4}\b/g, '[REDACTED_AADHAAR]')
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[REDACTED_PAN]')
    .replace(/\b[6-9]\d{9}\b/g, '[REDACTED_PHONE]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED_TOKEN]');
}

export class NotificationAndChatRepository {
  constructor(private readonly db: SqlDatabase) {}

  async getNotificationPreferences(syncSubjectId: string): Promise<NotificationPreferences> {
    const res = await this.db.query<{
      deadline_alerts: boolean;
      opening_soon_alerts: boolean | null;
      new_match_alerts: boolean;
      missing_doc_alerts: boolean;
      application_status_alerts: boolean;
      saved_reminder_alerts: boolean;
      profile_completion_alerts: boolean | null;
      official_scheme_updates: boolean | null;
      checklist_reminders: boolean | null;
      in_app_enabled: boolean | null;
      email_enabled: boolean | null;
      email_digest_enabled: boolean;
      push_enabled: boolean | null;
      push_subscription: { endpoint: string; keys?: Record<string, string> } | null;
      timezone: string | null;
      lead_days: number | null;
      quiet_hours_start: string | null;
      quiet_hours_end: string | null;
    }>(
      `SELECT deadline_alerts, opening_soon_alerts, new_match_alerts, missing_doc_alerts,
              application_status_alerts, saved_reminder_alerts, profile_completion_alerts,
              official_scheme_updates, checklist_reminders, in_app_enabled, email_enabled,
              email_digest_enabled, push_enabled, push_subscription, timezone, lead_days,
              quiet_hours_start, quiet_hours_end
       FROM notification_preferences WHERE sync_subject_id = $1`,
      [syncSubjectId],
    );
    const row = res.rows[0];
    if (!row) {
      return {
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
        pushSubscription: null,
        timezone: 'Asia/Kolkata',
        leadDays: 14,
        quietHoursStart: null,
        quietHoursEnd: null,
      };
    }
    return {
      deadlineAlerts: Boolean(row.deadline_alerts),
      openingSoonAlerts: row.opening_soon_alerts !== false,
      newMatchAlerts: Boolean(row.new_match_alerts),
      missingDocAlerts: Boolean(row.missing_doc_alerts),
      applicationStatusAlerts: Boolean(row.application_status_alerts),
      savedReminderAlerts: Boolean(row.saved_reminder_alerts),
      profileCompletionAlerts: row.profile_completion_alerts !== false,
      officialSchemeUpdates: row.official_scheme_updates !== false,
      checklistReminders: row.checklist_reminders !== false,
      inAppEnabled: row.in_app_enabled !== false,
      emailEnabled: Boolean(row.email_enabled),
      emailDigestEnabled: Boolean(row.email_digest_enabled),
      pushEnabled: Boolean(row.push_enabled),
      pushSubscription:
        typeof row.push_subscription === 'string'
          ? (JSON.parse(row.push_subscription) as { endpoint: string; keys?: Record<string, string> })
          : (row.push_subscription ?? null),
      timezone: row.timezone ?? 'Asia/Kolkata',
      leadDays: Number(row.lead_days ?? 14),
      quietHoursStart: row.quiet_hours_start ?? null,
      quietHoursEnd: row.quiet_hours_end ?? null,
    };
  }

  async saveNotificationPreferences(
    syncSubjectId: string,
    prefs: NotificationPreferences,
    userId?: string | null,
  ): Promise<NotificationPreferences> {
    await this.db.query(
      `INSERT INTO notification_preferences (
         sync_subject_id, user_id, deadline_alerts, opening_soon_alerts, new_match_alerts,
         missing_doc_alerts, application_status_alerts, saved_reminder_alerts,
         profile_completion_alerts, official_scheme_updates, checklist_reminders,
         in_app_enabled, email_enabled, email_digest_enabled, push_enabled,
         push_subscription, timezone, lead_days, quiet_hours_start, quiet_hours_end, updated_at
       ) VALUES (
         $1, $8, $2, $9, $3,
         $4, $5, $6,
         $10, $11, $12,
         $13, $14, $7, $15,
         $16::jsonb, $17, $18, $19, $20, NOW()
       )
       ON CONFLICT (sync_subject_id) DO UPDATE SET
         user_id = COALESCE(EXCLUDED.user_id, notification_preferences.user_id),
         deadline_alerts = EXCLUDED.deadline_alerts,
         opening_soon_alerts = EXCLUDED.opening_soon_alerts,
         new_match_alerts = EXCLUDED.new_match_alerts,
         missing_doc_alerts = EXCLUDED.missing_doc_alerts,
         application_status_alerts = EXCLUDED.application_status_alerts,
         saved_reminder_alerts = EXCLUDED.saved_reminder_alerts,
         profile_completion_alerts = EXCLUDED.profile_completion_alerts,
         official_scheme_updates = EXCLUDED.official_scheme_updates,
         checklist_reminders = EXCLUDED.checklist_reminders,
         in_app_enabled = EXCLUDED.in_app_enabled,
         email_enabled = EXCLUDED.email_enabled,
         email_digest_enabled = EXCLUDED.email_digest_enabled,
         push_enabled = EXCLUDED.push_enabled,
         push_subscription = COALESCE(EXCLUDED.push_subscription, notification_preferences.push_subscription),
         timezone = EXCLUDED.timezone,
         lead_days = EXCLUDED.lead_days,
         quiet_hours_start = EXCLUDED.quiet_hours_start,
         quiet_hours_end = EXCLUDED.quiet_hours_end,
         updated_at = NOW()`,
      [
        syncSubjectId,
        prefs.deadlineAlerts,
        prefs.newMatchAlerts,
        prefs.missingDocAlerts,
        prefs.applicationStatusAlerts,
        prefs.savedReminderAlerts,
        prefs.emailDigestEnabled,
        userId ?? null,
        prefs.openingSoonAlerts ?? true,
        prefs.profileCompletionAlerts ?? true,
        prefs.officialSchemeUpdates ?? true,
        prefs.checklistReminders ?? true,
        prefs.inAppEnabled ?? true,
        prefs.emailEnabled ?? false,
        prefs.pushEnabled ?? false,
        prefs.pushSubscription ? JSON.stringify(prefs.pushSubscription) : null,
        prefs.timezone ?? 'Asia/Kolkata',
        prefs.leadDays ?? 14,
        prefs.quietHoursStart ?? null,
        prefs.quietHoursEnd ?? null,
      ],
    );
    return prefs;
  }

  async upsertNotification(input: {
    syncSubjectId: string;
    userId?: string | null;
    notificationType: Stage9NotificationType;
    title: string;
    message: string;
    opportunityId?: string | null;
    actionUrl?: string | null;
    dedupeKey: string;
    priority?: 'urgent' | 'high' | 'normal' | 'low';
    channel?: 'in_app' | 'email' | 'push';
    timezone?: string;
    scheduledForIso?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<{ inserted: boolean; notificationId: string | null }> {
    const cleanTitle = scrubSensitiveIdentifiers(input.title);
    const cleanMsg = scrubSensitiveIdentifiers(input.message);
    const res = await this.db.query<{ notification_id: string }>(
      `INSERT INTO in_app_notifications (
         sync_subject_id, user_id, notification_type, title, message,
         opportunity_id, action_url, dedupe_key, priority, channel,
         channels_dispatched, scheduled_for, timezone, metadata
       ) VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, $8, $9, $10,
         $11::jsonb, $12::timestamptz, $13, $14::jsonb
       )
       ON CONFLICT (sync_subject_id, dedupe_key) DO NOTHING
       RETURNING notification_id`,
      [
        input.syncSubjectId,
        input.userId ?? null,
        input.notificationType,
        cleanTitle,
        cleanMsg,
        input.opportunityId ?? null,
        input.actionUrl ?? null,
        input.dedupeKey,
        input.priority ?? 'normal',
        input.channel ?? 'in_app',
        JSON.stringify([input.channel ?? 'in_app']),
        input.scheduledForIso ?? null,
        input.timezone ?? 'Asia/Kolkata',
        JSON.stringify(input.metadata ?? {}),
      ],
    );
    return {
      inserted: res.rows.length > 0,
      notificationId: res.rows[0]?.notification_id ?? null,
    };
  }

  async generateDeadlineAlertsForSubject(syncSubjectId: string): Promise<number> {
    const prefs = await this.getNotificationPreferences(syncSubjectId);
    if (!prefs.deadlineAlerts) return 0;

    const upcoming = await this.db.query<{
      id: string;
      title: string;
      deadline_at: string | Date;
      application_url: string;
    }>(
      `SELECT id, title, deadline_at, application_url
       FROM v_verified_opportunities_public
       WHERE verification_status IN ('officially_verified', 'awaiting_verification')
         AND deadline_at IS NOT NULL
         AND deadline_at >= NOW()
         AND deadline_at <= NOW() + INTERVAL '30 days'
       ORDER BY deadline_at ASC
       LIMIT 15`,
    );

    let created = 0;
    for (const row of upcoming.rows) {
      const daysLeft = Math.max(
        0,
        Math.ceil((new Date(row.deadline_at).getTime() - Date.now()) / (24 * 60 * 60 * 1000)),
      );
      const outcome = await this.upsertNotification({
        syncSubjectId,
        notificationType: 'deadline_alert',
        title: `Deadline approaching: ${row.title}`,
        message: `${row.title} closes in ${daysLeft} day(s). Verify documents and review on official portal.`,
        opportunityId: row.id,
        actionUrl: row.application_url,
        dedupeKey: `deadline_30d_${row.id}`,
      });
      if (outcome.inserted) created += 1;
    }
    return created;
  }

  async listNotifications(syncSubjectId: string, limit = 50): Promise<NotificationItemDTO[]> {
    const res = await this.db.query<{
      notification_id: string;
      notification_type: Stage9NotificationType;
      title: string;
      message: string;
      opportunity_id: string | null;
      action_url: string | null;
      priority: 'urgent' | 'high' | 'normal' | 'low' | null;
      channel: 'in_app' | 'email' | 'push' | null;
      channels_dispatched: string[] | string | null;
      timezone: string | null;
      scheduled_for: string | Date | null;
      is_read: boolean;
      read_at: string | Date | null;
      dismissed_at: string | Date | null;
      metadata: Record<string, unknown> | string | null;
      created_at: string | Date;
    }>(
      `SELECT notification_id, notification_type, title, message, opportunity_id, action_url,
              priority, channel, channels_dispatched, timezone, scheduled_for,
              is_read, read_at, dismissed_at, metadata, created_at
       FROM in_app_notifications
       WHERE sync_subject_id = $1 AND dismissed_at IS NULL
       ORDER BY created_at DESC
       LIMIT $2`,
      [syncSubjectId, Math.min(Math.max(limit, 1), 100)],
    );
    return res.rows.map((r) => ({
      notificationId: r.notification_id,
      notificationType: r.notification_type,
      title: r.title,
      message: r.message,
      opportunityId: r.opportunity_id,
      actionUrl: r.action_url,
      priority: r.priority ?? 'normal',
      channel: r.channel ?? 'in_app',
      channelsDispatched:
        typeof r.channels_dispatched === 'string'
          ? (JSON.parse(r.channels_dispatched) as string[])
          : (r.channels_dispatched ?? ['in_app']),
      timezone: r.timezone ?? 'Asia/Kolkata',
      scheduledFor: r.scheduled_for ? new Date(r.scheduled_for).toISOString() : null,
      isRead: Boolean(r.is_read),
      readAt: r.read_at ? new Date(r.read_at).toISOString() : null,
      dismissedAt: r.dismissed_at ? new Date(r.dismissed_at).toISOString() : null,
      metadata:
        typeof r.metadata === 'string'
          ? (JSON.parse(r.metadata) as Record<string, unknown>)
          : ((r.metadata as Record<string, unknown>) ?? {}),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async markNotificationRead(syncSubjectId: string, notificationId: string): Promise<boolean> {
    const res = await this.db.query<{ notification_id: string }>(
      `UPDATE in_app_notifications
       SET is_read = TRUE, read_at = COALESCE(read_at, NOW())
       WHERE sync_subject_id = $1 AND notification_id = $2
       RETURNING notification_id`,
      [syncSubjectId, notificationId],
    );
    return res.rows.length > 0;
  }

  async dismissNotification(syncSubjectId: string, notificationId: string): Promise<boolean> {
    const res = await this.db.query<{ notification_id: string }>(
      `UPDATE in_app_notifications
       SET dismissed_at = NOW(), is_read = TRUE, read_at = COALESCE(read_at, NOW())
       WHERE sync_subject_id = $1 AND notification_id = $2
       RETURNING notification_id`,
      [syncSubjectId, notificationId],
    );
    return res.rows.length > 0;
  }

  async recordRecentlyViewedOpportunity(input: {
    syncSubjectId: string;
    userId?: string | null;
    opportunityId: string;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO recently_viewed_opportunities (sync_subject_id, user_id, opportunity_id, viewed_at)
       VALUES ($1::uuid, $2, $3::uuid, NOW())
       ON CONFLICT (sync_subject_id, opportunity_id) DO UPDATE SET
         user_id = COALESCE(EXCLUDED.user_id, recently_viewed_opportunities.user_id),
         viewed_at = NOW()`,
      [input.syncSubjectId, input.userId ?? null, input.opportunityId],
    );
  }

  async listRecentlyViewedOpportunities(syncSubjectId: string, limit = 10) {
    const res = await this.db.query<{
      opportunity_id: string;
      title: string;
      provider: string;
      sector: string;
      application_url: string;
      deadline_at: string | Date | null;
      viewed_at: string | Date;
    }>(
      `SELECT rv.opportunity_id, o.title, o.provider, o.sector, o.application_url,
              o.deadline_at, rv.viewed_at
       FROM recently_viewed_opportunities rv
       JOIN v_verified_opportunities_public o ON o.id = rv.opportunity_id
       WHERE rv.sync_subject_id = $1::uuid
       ORDER BY rv.viewed_at DESC
       LIMIT $2`,
      [syncSubjectId, limit],
    );
    return res.rows.map((r) => ({
      opportunityId: r.opportunity_id,
      title: r.title,
      provider: r.provider,
      sector: r.sector,
      applicationUrl: r.application_url,
      deadlineAt: r.deadline_at ? new Date(r.deadline_at).toISOString() : null,
      viewedAt: new Date(r.viewed_at).toISOString(),
    }));
  }

  async createOrGetChatSession(input: {
    syncSubjectId: string;
    userId?: string | null;
    sessionId?: string;
    consentGranted: boolean;
    title?: string;
  }): Promise<ChatSessionDTO> {
    if (input.sessionId) {
      const existing = await this.db.query<{
        session_id: string;
        title: string;
        consent_granted: boolean;
        created_at: string | Date;
        updated_at: string | Date;
      }>(
        `SELECT session_id, title, consent_granted, created_at, updated_at
         FROM chat_sessions WHERE session_id = $1 AND sync_subject_id = $2`,
        [input.sessionId, input.syncSubjectId],
      );
      if (existing.rows[0]) {
        const r = existing.rows[0];
        return {
          sessionId: r.session_id,
          title: r.title,
          consentGranted: Boolean(r.consent_granted),
          createdAt: new Date(r.created_at).toISOString(),
          updatedAt: new Date(r.updated_at).toISOString(),
        };
      }
    }

    const inserted = await this.db.query<{
      session_id: string;
      title: string;
      consent_granted: boolean;
      created_at: string | Date;
      updated_at: string | Date;
    }>(
      `INSERT INTO chat_sessions (sync_subject_id, user_id, title, consent_granted)
       VALUES ($1, $2, $3, $4)
       RETURNING session_id, title, consent_granted, created_at, updated_at`,
      [
        input.syncSubjectId,
        input.userId ?? null,
        input.title ?? 'ANANTA AI Scholarship Assistant',
        input.consentGranted,
      ],
    );
    const r = inserted.rows[0]!;
    return {
      sessionId: r.session_id,
      title: r.title,
      consentGranted: Boolean(r.consent_granted),
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  async appendChatMessage(input: {
    sessionId: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    metadata?: Record<string, unknown>;
  }): Promise<ChatMessageDTO> {
    const cleanContent = scrubSensitiveIdentifiers(input.content);
    const res = await this.db.query<{
      message_id: string;
      role: 'user' | 'assistant' | 'system';
      content: string;
      metadata: unknown;
      created_at: string | Date;
    }>(
      `INSERT INTO chat_messages (session_id, role, content, metadata)
       VALUES ($1, $2, $3, $4::jsonb)
       RETURNING message_id, role, content, metadata, created_at`,
      [input.sessionId, input.role, cleanContent, JSON.stringify(input.metadata ?? {})],
    );
    await this.db.query('UPDATE chat_sessions SET updated_at = NOW() WHERE session_id = $1', [
      input.sessionId,
    ]);
    const r = res.rows[0]!;
    return {
      messageId: r.message_id,
      role: r.role,
      content: r.content,
      metadata:
        typeof r.metadata === 'string'
          ? (JSON.parse(r.metadata) as Record<string, unknown>)
          : ((r.metadata as Record<string, unknown>) ?? {}),
      createdAt: new Date(r.created_at).toISOString(),
    };
  }

  async listChatMessages(syncSubjectId: string, sessionId: string): Promise<ChatMessageDTO[]> {
    const owned = await this.db.query<{ session_id: string }>(
      'SELECT session_id FROM chat_sessions WHERE session_id = $1 AND sync_subject_id = $2',
      [sessionId, syncSubjectId],
    );
    if (owned.rows.length === 0) return [];

    const res = await this.db.query<{
      message_id: string;
      role: 'user' | 'assistant' | 'system';
      content: string;
      metadata: unknown;
      created_at: string | Date;
    }>(
      `SELECT message_id, role, content, metadata, created_at
       FROM chat_messages
       WHERE session_id = $1
       ORDER BY created_at ASC`,
      [sessionId],
    );
    return res.rows.map((r) => ({
      messageId: r.message_id,
      role: r.role,
      content: r.content,
      metadata:
        typeof r.metadata === 'string'
          ? (JSON.parse(r.metadata) as Record<string, unknown>)
          : ((r.metadata as Record<string, unknown>) ?? {}),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }
}
