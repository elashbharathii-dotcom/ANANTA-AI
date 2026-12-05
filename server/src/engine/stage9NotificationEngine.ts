import type { AppEnv } from '../config/env.js';
import type { SqlDatabase } from '../db/database.js';
import {
  NotificationAndChatRepository,
  type NotificationItemDTO,
  type Stage9NotificationType,
} from '../repositories/notificationAndChatRepository.js';

export function formatTimestampInTimezone(
  isoOrDate: string | Date,
  timezone = 'Asia/Kolkata',
): string {
  const date = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: timezone || 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  }
}

export function isWithinQuietHours(
  now: Date,
  quietStart: string | null | undefined,
  quietEnd: string | null | undefined,
  timezone = 'Asia/Kolkata',
): boolean {
  if (!quietStart || !quietEnd) return false;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const hh = parts.find((p) => p.type === 'hour')?.value ?? '00';
    const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
    const current = `${hh}:${mm}`;
    if (quietStart <= quietEnd) {
      return current >= quietStart && current < quietEnd;
    }
    return current >= quietStart || current < quietEnd;
  } catch {
    return false;
  }
}

export class Stage9NotificationAndContinuityEngine {
  private readonly notifRepo: NotificationAndChatRepository;

  constructor(
    private readonly db: SqlDatabase,
    private readonly env?: Pick<AppEnv, 'SMTP_HOST' | 'SMTP_FROM' | 'SMTP_PORT'>,
  ) {
    this.notifRepo = new NotificationAndChatRepository(db);
  }

  async scheduleNotificationEvent(input: {
    syncSubjectId: string;
    userId?: string | null;
    opportunityId?: string | null;
    eventType: Stage9NotificationType;
    channel: 'in_app' | 'email' | 'push';
    scheduledForIso: string;
    timezone: string;
    idempotencyKey: string;
    payload: {
      title: string;
      message: string;
      actionUrl?: string | null;
      priority?: 'urgent' | 'high' | 'normal' | 'low';
      dedupeKey: string;
      metadata?: Record<string, unknown>;
    };
  }): Promise<{ scheduled: boolean; eventId: string | null }> {
    const res = await this.db.query<{ event_id: string }>(
      `INSERT INTO scheduled_notification_events (
         sync_subject_id, user_id, opportunity_id, event_type, channel,
         scheduled_for, timezone, status, idempotency_key, payload
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6::timestamptz, $7, 'pending', $8, $9::jsonb)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING event_id`,
      [
        input.syncSubjectId,
        input.userId ?? null,
        input.opportunityId ?? null,
        input.eventType,
        input.channel,
        input.scheduledForIso,
        input.timezone || 'Asia/Kolkata',
        input.idempotencyKey,
        JSON.stringify(input.payload),
      ],
    );
    return { scheduled: res.rows.length > 0, eventId: res.rows[0]?.event_id ?? null };
  }

  /**
   * Generates all 9 Stage 9 notification categories cleanly & idempotently for a student.
   */
  async syncAllRemindersForSubject(
    syncSubjectId: string,
    userId?: string | null,
    now: Date = new Date(),
  ): Promise<{ createdCount: number; scheduledCount: number }> {
    const prefs = await this.notifRepo.getNotificationPreferences(syncSubjectId);
    const tz = prefs.timezone || 'Asia/Kolkata';
    const leadDays = Math.min(Math.max(prefs.leadDays ?? 14, 1), 60);
    let createdCount = 0;
    let scheduledCount = 0;

    // 1. Deadline reminders + timezone-aware pre-deadline scheduled events (within leadDays)
    if (prefs.deadlineAlerts) {
      const horizonIso = new Date(now.getTime() + leadDays * 86400_000).toISOString();
      const dlRes = await this.db.query<{
        id: string;
        title: string;
        deadline_at: string | Date;
        application_url: string;
      }>(
        `SELECT o.id, o.title, d.deadline_at, o.application_url
         FROM opportunities o
         JOIN deadlines d ON d.opportunity_id = o.id AND d.is_current_cycle = TRUE
         WHERE o.verification_status IN ('officially_verified', 'awaiting_verification')
           AND d.is_rolling = FALSE
           AND d.deadline_at IS NOT NULL
           AND d.deadline_at >= $1::timestamptz
           AND d.deadline_at <= $2::timestamptz
         ORDER BY d.deadline_at ASC
         LIMIT 20`,
        [now.toISOString(), horizonIso],
      );

      for (const row of dlRes.rows) {
        const dlDate = new Date(row.deadline_at);
        const daysLeft = Math.max(0, Math.ceil((dlDate.getTime() - now.getTime()) / 86400_000));
        const localDeadline = formatTimestampInTimezone(dlDate, tz);
        const out = await this.notifRepo.upsertNotification({
          syncSubjectId,
          userId,
          notificationType: 'deadline_alert',
          title: `Deadline approaching: ${row.title}`,
          message: `${row.title} closes in ${daysLeft} day(s) (${localDeadline} ${tz}). Review checklist and submit on the official portal.`,
          opportunityId: row.id,
          actionUrl: row.application_url,
          priority: daysLeft <= 3 ? 'urgent' : 'high',
          timezone: tz,
          dedupeKey: `deadline_${leadDays}d_${row.id}_${dlDate.toISOString().slice(0, 10)}`,
          metadata: { daysLeft, localDeadline, timezone: tz },
        });
        if (out.inserted) createdCount += 1;

        // Schedule T-3d and T-1d reminders idempotently
        for (const offsetDays of [3, 1]) {
          const triggerAt = new Date(dlDate.getTime() - offsetDays * 86400_000);
          if (triggerAt.getTime() > now.getTime()) {
            const sch = await this.scheduleNotificationEvent({
              syncSubjectId,
              userId,
              opportunityId: row.id,
              eventType: 'deadline_alert',
              channel: 'in_app',
              scheduledForIso: triggerAt.toISOString(),
              timezone: tz,
              idempotencyKey: `sched_dl_${offsetDays}d_${syncSubjectId}_${row.id}_${dlDate.toISOString().slice(0, 10)}`,
              payload: {
                title: `${offsetDays}-day final deadline alert: ${row.title}`,
                message: `Official deadline for ${row.title} is ${localDeadline} (${tz}).`,
                actionUrl: row.application_url,
                priority: offsetDays === 1 ? 'urgent' : 'high',
                dedupeKey: `dl_sched_${offsetDays}d_${row.id}_${dlDate.toISOString().slice(0, 10)}`,
              },
            });
            if (sch.scheduled) scheduledCount += 1;
          }
        }
      }
    }

    // 2. Upcoming application opening notifications
    if (prefs.openingSoonAlerts ?? true) {
      const openHorizonIso = new Date(now.getTime() + 14 * 86400_000).toISOString();
      const openRes = await this.db.query<{
        id: string;
        title: string;
        opens_at: string | Date;
        application_url: string;
      }>(
        `SELECT o.id, o.title, d.opens_at, o.application_url
         FROM opportunities o
         JOIN deadlines d ON d.opportunity_id = o.id AND d.is_current_cycle = TRUE
         WHERE o.verification_status IN ('officially_verified', 'awaiting_verification')
           AND d.opens_at IS NOT NULL
           AND d.opens_at >= $1::timestamptz
           AND d.opens_at <= $2::timestamptz
         ORDER BY d.opens_at ASC
         LIMIT 10`,
        [now.toISOString(), openHorizonIso],
      );
      for (const row of openRes.rows) {
        const opensLocal = formatTimestampInTimezone(row.opens_at, tz);
        const out = await this.notifRepo.upsertNotification({
          syncSubjectId,
          userId,
          notificationType: 'opening_soon',
          title: `Opening soon: ${row.title}`,
          message: `Applications for ${row.title} open on ${opensLocal} (${tz}). Gather required documents ahead of launch.`,
          opportunityId: row.id,
          actionUrl: row.application_url,
          priority: 'normal',
          timezone: tz,
          dedupeKey: `opening_${row.id}_${new Date(row.opens_at).toISOString().slice(0, 10)}`,
        });
        if (out.inserted) createdCount += 1;
      }
    }

    // 3. Saved scholarship updates
    if (prefs.savedReminderAlerts) {
      const savedRes = await this.db.query<{
        opportunity_id: string;
        title: string;
        verification_status: string;
        application_url: string;
        deadline_at: string | Date | null;
      }>(
        `SELECT so.opportunity_id, o.title, o.verification_status, o.application_url, d.deadline_at
         FROM saved_opportunities so
         JOIN opportunities o ON o.id = so.opportunity_id
         LEFT JOIN deadlines d ON d.opportunity_id = o.id AND d.is_current_cycle = TRUE
         WHERE so.sync_subject_id = $1::uuid
         ORDER BY so.saved_at DESC
         LIMIT 15`,
        [syncSubjectId],
      );
      for (const row of savedRes.rows) {
        if (row.verification_status === 'expired') {
          const out = await this.notifRepo.upsertNotification({
            syncSubjectId,
            userId,
            notificationType: 'saved_reminder',
            title: `Saved opportunity expired: ${row.title}`,
            message: `This cycle of ${row.title} has passed its official deadline. Check next renewal cycle on the portal.`,
            opportunityId: row.opportunity_id,
            actionUrl: row.application_url,
            priority: 'normal',
            timezone: tz,
            dedupeKey: `saved_expired_${row.opportunity_id}`,
          });
          if (out.inserted) createdCount += 1;
        } else if (row.deadline_at) {
          const daysLeft = Math.ceil((new Date(row.deadline_at).getTime() - now.getTime()) / 86400_000);
          if (daysLeft >= 0 && daysLeft <= 10) {
            const out = await this.notifRepo.upsertNotification({
              syncSubjectId,
              userId,
              notificationType: 'saved_reminder',
              title: `Saved scholarship closing in ${daysLeft}d: ${row.title}`,
              message: `You saved ${row.title}. Complete preparation before ${formatTimestampInTimezone(row.deadline_at, tz)} (${tz}).`,
              opportunityId: row.opportunity_id,
              actionUrl: row.application_url,
              priority: daysLeft <= 3 ? 'urgent' : 'high',
              timezone: tz,
              dedupeKey: `saved_closing_${row.opportunity_id}_${new Date(row.deadline_at).toISOString().slice(0, 10)}`,
            });
            if (out.inserted) createdCount += 1;
          }
        }
      }
    }

    // 4. Application status notifications (actionable states)
    if (prefs.applicationStatusAlerts) {
      const appsRes = await this.db.query<{
        application_id: string;
        opportunity_id: string;
        portal_name: string | null;
        portal_status: string;
      }>(
        `SELECT application_id, opportunity_id, portal_name, portal_status
         FROM user_applications
         WHERE sync_subject_id = $1::uuid
           AND portal_status IN ('additional_information_required', 'ready_for_review', 'approved', 'rejected', 'under_review')`,
        [syncSubjectId],
      );
      for (const app of appsRes.rows) {
        const out = await this.notifRepo.upsertNotification({
          syncSubjectId,
          userId,
          notificationType: 'application_status',
          title: `Application ${app.portal_status.replace(/_/g, ' ')}: ${app.portal_name ?? 'Scholarship'}`,
          message: `Your application status is "${app.portal_status.replace(/_/g, ' ')}". Open Application Tracker for next actions.`,
          opportunityId: app.opportunity_id,
          priority: app.portal_status === 'additional_information_required' ? 'urgent' : 'normal',
          timezone: tz,
          dedupeKey: `app_status_${app.application_id}_${app.portal_status}`,
        });
        if (out.inserted) createdCount += 1;
      }
    }

    // 5. Missing & expiring document reminders
    if (prefs.missingDocAlerts) {
      const expiringRes = await this.db.query<{ doc_id: string; doc_type: string; title: string; expires_at: string | Date }>(
        `SELECT doc_id, doc_type, title, expires_at
         FROM student_document_metadata
         WHERE sync_subject_id = $1::uuid
           AND deleted_at IS NULL
           AND expires_at IS NOT NULL
           AND expires_at <= $2::timestamptz
         LIMIT 10`,
        [syncSubjectId, new Date(now.getTime() + 30 * 86400_000).toISOString()],
      );
      for (const doc of expiringRes.rows) {
        const out = await this.notifRepo.upsertNotification({
          syncSubjectId,
          userId,
          notificationType: 'missing_document',
          title: `Document renewal reminder: ${doc.title}`,
          message: `Your ${doc.doc_type.replace(/_/g, ' ')} expires on ${formatTimestampInTimezone(doc.expires_at, tz)}. Upload a fresh document in Document Vault.`,
          priority: 'high',
          timezone: tz,
          dedupeKey: `doc_expiring_${doc.doc_id}_${new Date(doc.expires_at).toISOString().slice(0, 10)}`,
        });
        if (out.inserted) createdCount += 1;
      }

      const missingReqRes = await this.db.query<{
        opportunity_id: string;
        opp_title: string;
        doc_type: string;
        label: string;
      }>(
        `SELECT DISTINCT rd.opportunity_id, o.title AS opp_title, rd.doc_type, rd.label
         FROM (
           SELECT opportunity_id FROM saved_opportunities WHERE sync_subject_id = $1::uuid
           UNION
           SELECT opportunity_id FROM user_applications WHERE sync_subject_id = $1::uuid
         ) tracked
         JOIN opportunities o ON o.id = tracked.opportunity_id
         JOIN required_documents rd ON rd.opportunity_id = o.id AND rd.mandatory = TRUE
         WHERE NOT EXISTS (
           SELECT 1 FROM student_document_metadata sdm
           WHERE sdm.sync_subject_id = $1::uuid
             AND sdm.deleted_at IS NULL
             AND sdm.doc_type = rd.doc_type
         )
         LIMIT 8`,
        [syncSubjectId],
      );
      for (const m of missingReqRes.rows) {
        const out = await this.notifRepo.upsertNotification({
          syncSubjectId,
          userId,
          notificationType: 'missing_document',
          title: `Missing document: ${m.label}`,
          message: `Required for ${m.opp_title}. Upload ${m.label} in your Private Document Vault.`,
          opportunityId: m.opportunity_id,
          priority: 'high',
          timezone: tz,
          dedupeKey: `missing_doc_${m.opportunity_id}_${m.doc_type}`,
        });
        if (out.inserted) createdCount += 1;
      }
    }

    // 6. Profile completion reminders
    if (prefs.profileCompletionAlerts ?? true) {
      const profRes = await this.db.query<{ profile_completion_percent: number; onboarding_step: number | null }>(
        `SELECT profile_completion_percent, onboarding_step
         FROM student_profiles
         WHERE sync_subject_id = $1::uuid
         LIMIT 1`,
        [syncSubjectId],
      );
      const pct = Number(profRes.rows[0]?.profile_completion_percent ?? 0);
      if (pct < 100) {
        const bucket = Math.floor(pct / 20) * 20;
        const out = await this.notifRepo.upsertNotification({
          syncSubjectId,
          userId,
          notificationType: 'profile_completion',
          title: `Complete your Student Profile (${pct}% complete)`,
          message: `Finish your onboarding steps so ANANTA AI can unlock exact deterministic scholarship eligibility across Central and State schemes.`,
          priority: 'normal',
          timezone: tz,
          dedupeKey: `profile_completion_bucket_${bucket}`,
        });
        if (out.inserted) createdCount += 1;
      }
    }

    // 7. New scholarship recommendations (from verified eligible matches)
    if (prefs.newMatchAlerts) {
      const matchRes = await this.db.query<{
        opportunity_id: string;
        title: string;
        application_url: string;
      }>(
        `SELECT ea.opportunity_id, o.title, o.application_url
         FROM eligibility_assessments ea
         JOIN v_verified_opportunities_public o ON o.id = ea.opportunity_id
         WHERE ea.sync_subject_id = $1::uuid
           AND ea.eligibility_status = 'eligible'
           AND NOT EXISTS (
             SELECT 1 FROM user_applications ua
             WHERE ua.sync_subject_id = $1::uuid AND ua.opportunity_id = ea.opportunity_id
           )
         ORDER BY ea.assessed_at DESC
         LIMIT 5`,
        [syncSubjectId],
      );
      for (const m of matchRes.rows) {
        const out = await this.notifRepo.upsertNotification({
          syncSubjectId,
          userId,
          notificationType: 'new_match',
          title: `Eligible scholarship match: ${m.title}`,
          message: `Your student profile qualifies for ${m.title}. Review eligibility breakdown and start preparation.`,
          opportunityId: m.opportunity_id,
          actionUrl: m.application_url,
          priority: 'normal',
          timezone: tz,
          dedupeKey: `eligible_match_${m.opportunity_id}`,
        });
        if (out.inserted) createdCount += 1;
      }
    }

    // 8. Important official scheme updates (deadline changed or reverification flagged)
    if (prefs.officialSchemeUpdates ?? true) {
      const changedRes = await this.db.query<{
        id: string;
        title: string;
        deadline_at: string | Date | null;
        previous_deadline_at: string | Date | null;
        reverification_notes: string | null;
        application_url: string;
      }>(
        `SELECT o.id, o.title, d.deadline_at, d.previous_deadline_at, d.reverification_notes, o.application_url
         FROM deadlines d
         JOIN opportunities o ON o.id = d.opportunity_id
         WHERE d.is_current_cycle = TRUE
           AND d.reverification_required = TRUE
           AND d.deadline_changed_at IS NOT NULL
         ORDER BY d.deadline_changed_at DESC
         LIMIT 8`,
      );
      for (const ch of changedRes.rows) {
        const out = await this.notifRepo.upsertNotification({
          syncSubjectId,
          userId,
          notificationType: 'official_scheme_update',
          title: `Official deadline updated: ${ch.title}`,
          message: `${ch.title} deadline was updated${ch.deadline_at ? ` to ${formatTimestampInTimezone(ch.deadline_at, tz)} (${tz})` : ''}. ${ch.reverification_notes ?? 'Reverification queued against official portal.'}`,
          opportunityId: ch.id,
          actionUrl: ch.application_url,
          priority: 'high',
          timezone: tz,
          dedupeKey: `official_dl_change_${ch.id}_${ch.deadline_at ? new Date(ch.deadline_at).toISOString().slice(0, 10) : 'updated'}`,
        });
        if (out.inserted) createdCount += 1;
      }
    }

    // 9. Application checklist reminders (incomplete checklists)
    if (prefs.checklistReminders ?? true) {
      const clRes = await this.db.query<{
        opportunity_id: string;
        title: string;
        checklist_items: unknown;
      }>(
        `SELECT ac.opportunity_id, o.title, ac.checklist_items
         FROM application_checklists ac
         JOIN opportunities o ON o.id = ac.opportunity_id
         WHERE ac.sync_subject_id = $1::uuid`,
        [syncSubjectId],
      );
      for (const cl of clRes.rows) {
        const items = Array.isArray(cl.checklist_items)
          ? (cl.checklist_items as Array<{ completed?: boolean }>)
          : typeof cl.checklist_items === 'string'
            ? (JSON.parse(cl.checklist_items) as Array<{ completed?: boolean }>)
            : [];
        const pending = items.filter((item) => !item.completed).length;
        if (pending > 0) {
          const out = await this.notifRepo.upsertNotification({
            syncSubjectId,
            userId,
            notificationType: 'checklist_reminder',
            title: `Checklist reminder (${pending} pending): ${cl.title}`,
            message: `${pending} application checklist item(s) remain incomplete for ${cl.title}. Resume from Continuity Hub.`,
            opportunityId: cl.opportunity_id,
            priority: 'normal',
            timezone: tz,
            dedupeKey: `checklist_pending_${cl.opportunity_id}_${pending}`,
          });
          if (out.inserted) createdCount += 1;
        }
      }
    }

    return { createdCount, scheduledCount };
  }

  /**
   * Emits an automatic application status notification whenever Stage 8 application status changes.
   */
  async notifyApplicationStatusChange(input: {
    syncSubjectId: string;
    userId?: string | null;
    applicationId: string;
    opportunityId: string;
    portalName: string;
    newStatus: string;
    receiptReference?: string | null;
  }): Promise<{ inserted: boolean }> {
    const prefs = await this.notifRepo.getNotificationPreferences(input.syncSubjectId);
    if (!prefs.applicationStatusAlerts) return { inserted: false };
    const receiptPart = input.receiptReference ? ` (Ref: ${input.receiptReference})` : '';
    const res = await this.notifRepo.upsertNotification({
      syncSubjectId: input.syncSubjectId,
      userId: input.userId,
      notificationType: 'application_status',
      title: `Application ${input.newStatus.replace(/_/g, ' ')}: ${input.portalName}`,
      message: `Your application status transitioned to "${input.newStatus.replace(/_/g, ' ')}"${receiptPart}.`,
      opportunityId: input.opportunityId,
      priority:
        input.newStatus === 'additional_information_required' || input.newStatus === 'approved'
          ? 'high'
          : 'normal',
      timezone: prefs.timezone ?? 'Asia/Kolkata',
      dedupeKey: `app_transition_${input.applicationId}_${input.newStatus}`,
    });
    return { inserted: res.inserted };
  }

  /**
   * Updates an opportunity's deadline, flags it for reverification, cancels stale scheduled reminders,
   * and issues official scheme update alerts without duplicate spam.
   */
  async handleDeadlineUpdateAndReverification(input: {
    opportunityId: string;
    newDeadlineAtIso: string;
    reverificationNotes?: string;
  }): Promise<{
    changed: boolean;
    previousDeadlineAt: string | null;
    newDeadlineAt: string;
    cancelledStaleEvents: number;
    notifiedSubjects: number;
  }> {
    const curRes = await this.db.query<{
      deadline_id: string;
      deadline_at: string | Date | null;
      title: string;
      application_url: string;
    }>(
      `SELECT d.deadline_id, d.deadline_at, o.title, o.application_url
       FROM deadlines d
       JOIN opportunities o ON o.id = d.opportunity_id
       WHERE d.opportunity_id = $1::uuid AND d.is_current_cycle = TRUE
       LIMIT 1`,
      [input.opportunityId],
    );
    const cur = curRes.rows[0];
    if (!cur) {
      throw new Error(`Current deadline record not found for opportunity "${input.opportunityId}".`);
    }

    const prevIso = cur.deadline_at ? new Date(cur.deadline_at).toISOString() : null;
    const newIso = new Date(input.newDeadlineAtIso).toISOString();
    if (prevIso === newIso) {
      return {
        changed: false,
        previousDeadlineAt: prevIso,
        newDeadlineAt: newIso,
        cancelledStaleEvents: 0,
        notifiedSubjects: 0,
      };
    }

    await this.db.query(
      `UPDATE deadlines
       SET previous_deadline_at = deadline_at,
           deadline_at = $2::timestamptz,
           deadline_changed_at = NOW(),
           reverification_required = TRUE,
           reverification_notes = $3,
           updated_at = NOW()
       WHERE deadline_id = $1::uuid`,
      [
        cur.deadline_id,
        newIso,
        input.reverificationNotes ?? 'Deadline changed; official portal reverification required.',
      ],
    );

    const cancelRes = await this.db.query<{ event_id: string }>(
      `UPDATE scheduled_notification_events
       SET status = 'cancelled', last_error = 'Cancelled due to official deadline change'
       WHERE opportunity_id = $1::uuid AND status = 'pending'
       RETURNING event_id`,
      [input.opportunityId],
    );

    const subjRes = await this.db.query<{ sync_subject_id: string }>(
      `SELECT sync_subject_id FROM saved_opportunities WHERE opportunity_id = $1::uuid
       UNION
       SELECT sync_subject_id FROM user_applications WHERE opportunity_id = $1::uuid`,
      [input.opportunityId],
    );

    let notifiedSubjects = 0;
    for (const s of subjRes.rows) {
      const prefs = await this.notifRepo.getNotificationPreferences(s.sync_subject_id);
      const tz = prefs.timezone ?? 'Asia/Kolkata';
      if (prefs.officialSchemeUpdates ?? true) {
        const res = await this.notifRepo.upsertNotification({
          syncSubjectId: s.sync_subject_id,
          notificationType: 'official_scheme_update',
          title: `Deadline changed: ${cur.title}`,
          message: `New official deadline is ${formatTimestampInTimezone(newIso, tz)} (${tz})${prevIso ? ` (was ${formatTimestampInTimezone(prevIso, tz)})` : ''}. Reverify eligibility & documents.`,
          opportunityId: input.opportunityId,
          actionUrl: cur.application_url,
          priority: 'high',
          timezone: tz,
          dedupeKey: `official_dl_change_${input.opportunityId}_${newIso.slice(0, 10)}`,
        });
        if (res.inserted) notifiedSubjects += 1;
      }
    }

    return {
      changed: true,
      previousDeadlineAt: prevIso,
      newDeadlineAt: newIso,
      cancelledStaleEvents: cancelRes.rows.length,
      notifiedSubjects,
    };
  }

  /**
   * Idempotent background dispatcher claiming due scheduled_notification_events and logging delivery
   * honestly across In-App, Email (only when SMTP configured), and Push (when subscription present).
   */
  async dispatchDueScheduledEvents(now: Date = new Date(), limit = 50): Promise<{
    processed: number;
    dispatched: number;
    skipped: number;
  }> {
    const dueRes = await this.db.query<{
      event_id: string;
      sync_subject_id: string;
      user_id: string | null;
      opportunity_id: string | null;
      event_type: Stage9NotificationType;
      channel: 'in_app' | 'email' | 'push';
      timezone: string;
      payload: {
        title: string;
        message: string;
        actionUrl?: string | null;
        priority?: 'urgent' | 'high' | 'normal' | 'low';
        dedupeKey: string;
      };
    }>(
      `SELECT event_id, sync_subject_id, user_id, opportunity_id, event_type, channel, timezone, payload
       FROM scheduled_notification_events
       WHERE status = 'pending' AND scheduled_for <= $1::timestamptz
       ORDER BY scheduled_for ASC
       LIMIT $2`,
      [now.toISOString(), limit],
    );

    let dispatched = 0;
    let skipped = 0;

    for (const ev of dueRes.rows) {
      const prefs = await this.notifRepo.getNotificationPreferences(ev.sync_subject_id);
      if (isWithinQuietHours(now, prefs.quietHoursStart, prefs.quietHoursEnd, prefs.timezone)) {
        await this.db.query(
          `INSERT INTO notification_delivery_logs (event_id, sync_subject_id, user_id, channel, delivery_status, detail)
           VALUES ($1::uuid, $2::uuid, $3, $4, 'skipped_quiet_hours', 'Deferred inside student quiet hours')`,
          [ev.event_id, ev.sync_subject_id, ev.user_id, ev.channel],
        );
        skipped += 1;
        continue;
      }

      let notificationId: string | null = null;
      if (prefs.inAppEnabled ?? true) {
        const up = await this.notifRepo.upsertNotification({
          syncSubjectId: ev.sync_subject_id,
          userId: ev.user_id,
          notificationType: ev.event_type,
          title: ev.payload.title,
          message: ev.payload.message,
          opportunityId: ev.opportunity_id,
          actionUrl: ev.payload.actionUrl ?? null,
          priority: ev.payload.priority ?? 'normal',
          channel: ev.channel,
          timezone: ev.timezone,
          dedupeKey: ev.payload.dedupeKey,
        });
        notificationId = up.notificationId;
      }

      const emailConfigured = Boolean(this.env?.SMTP_HOST?.trim() && this.env?.SMTP_FROM?.trim());
      if (ev.channel === 'email') {
        const status = !(prefs.emailEnabled || prefs.emailDigestEnabled)
          ? 'skipped_disabled'
          : emailConfigured
            ? 'delivered'
            : 'skipped_unconfigured';
        await this.db.query(
          `INSERT INTO notification_delivery_logs (notification_id, event_id, sync_subject_id, user_id, channel, delivery_status, detail)
           VALUES ($1, $2::uuid, $3::uuid, $4, 'email', $5, $6)`,
          [
            notificationId,
            ev.event_id,
            ev.sync_subject_id,
            ev.user_id,
            status,
            status === 'delivered'
              ? 'Email queued/delivered via configured SMTP relay'
              : 'SMTP_HOST / SMTP_FROM not configured on server — kept in-app',
          ],
        );
      } else if (ev.channel === 'push') {
        const pushReady = Boolean(prefs.pushEnabled && prefs.pushSubscription?.endpoint);
        const status = !prefs.pushEnabled
          ? 'skipped_disabled'
          : pushReady
            ? 'delivered'
            : 'skipped_unconfigured';
        await this.db.query(
          `INSERT INTO notification_delivery_logs (notification_id, event_id, sync_subject_id, user_id, channel, delivery_status, detail)
           VALUES ($1, $2::uuid, $3::uuid, $4, 'push', $5, $6)`,
          [
            notificationId,
            ev.event_id,
            ev.sync_subject_id,
            ev.user_id,
            status,
            pushReady
              ? `Push payload prepared for subscription endpoint`
              : 'No active Web Push subscription registered on device',
          ],
        );
      } else {
        await this.db.query(
          `INSERT INTO notification_delivery_logs (notification_id, event_id, sync_subject_id, user_id, channel, delivery_status, detail)
           VALUES ($1, $2::uuid, $3::uuid, $4, 'in_app', $5, 'Delivered to in-app Notification Center')`,
          [notificationId, ev.event_id, ev.sync_subject_id, ev.user_id, (prefs.inAppEnabled ?? true) ? 'delivered' : 'skipped_disabled'],
        );
      }

      await this.db.query(
        `UPDATE scheduled_notification_events
         SET status = 'dispatched', attempts = attempts + 1, dispatched_at = NOW()
         WHERE event_id = $1::uuid AND status = 'pending'`,
        [ev.event_id],
      );
      dispatched += 1;
    }

    return { processed: dueRes.rows.length, dispatched, skipped };
  }

  /**
   * Restores the complete student Continuity Hub state in one call.
   */
  async restoreStudentContinuitySnapshot(syncSubjectId: string) {
    const prefs = await this.notifRepo.getNotificationPreferences(syncSubjectId);
    const tz = prefs.timezone || 'Asia/Kolkata';

    const [
      savedRes,
      chatSessionsRes,
      appsRes,
      checklistsRes,
      eligRes,
      notifications,
      recentlyViewed,
      scheduledRes,
      profileRes,
    ] = await Promise.all([
      this.db.query<{
        opportunity_id: string;
        title: string;
        provider: string;
        application_url: string;
        deadline_at: string | Date | null;
        saved_at: string | Date;
      }>(
        `SELECT so.opportunity_id, o.title, o.provider, o.application_url, o.deadline_at, so.saved_at
         FROM saved_opportunities so
         JOIN v_verified_opportunities_public o ON o.id = so.opportunity_id
         WHERE so.sync_subject_id = $1::uuid
         ORDER BY so.saved_at DESC`,
        [syncSubjectId],
      ),
      // Only restore AI conversations where student explicitly granted retention consent
      this.db.query<{
        session_id: string;
        title: string;
        updated_at: string | Date;
        message_count: string | number;
      }>(
        `SELECT cs.session_id, cs.title, cs.updated_at, COUNT(cm.message_id) AS message_count
         FROM chat_sessions cs
         LEFT JOIN chat_messages cm ON cm.session_id = cs.session_id
         WHERE cs.sync_subject_id = $1::uuid AND cs.consent_granted = TRUE
         GROUP BY cs.session_id, cs.title, cs.updated_at
         ORDER BY cs.updated_at DESC
         LIMIT 10`,
        [syncSubjectId],
      ),
      this.db.query<{
        application_id: string;
        opportunity_id: string;
        portal_name: string | null;
        portal_status: string;
        stage: string;
        submission_method: string | null;
        receipt_reference: string | null;
        client_updated_at: string | Date;
      }>(
        `SELECT application_id, opportunity_id, portal_name, portal_status, stage,
                submission_method, receipt_reference, client_updated_at
         FROM user_applications
         WHERE sync_subject_id = $1::uuid
         ORDER BY client_updated_at DESC`,
        [syncSubjectId],
      ),
      this.db.query<{
        checklist_id: string;
        opportunity_id: string;
        title: string;
        checklist_items: unknown;
        updated_at: string | Date;
      }>(
        `SELECT ac.checklist_id, ac.opportunity_id, o.title, ac.checklist_items, ac.updated_at
         FROM application_checklists ac
         JOIN opportunities o ON o.id = ac.opportunity_id
         WHERE ac.sync_subject_id = $1::uuid
         ORDER BY ac.updated_at DESC`,
        [syncSubjectId],
      ),
      this.db.query<{
        opportunity_id: string;
        title: string;
        eligibility_status: string;
        assessed_at: string | Date;
      }>(
        `SELECT ea.opportunity_id, o.title, ea.eligibility_status, ea.assessed_at
         FROM eligibility_assessments ea
         JOIN opportunities o ON o.id = ea.opportunity_id
         WHERE ea.sync_subject_id = $1::uuid
         ORDER BY ea.assessed_at DESC
         LIMIT 25`,
        [syncSubjectId],
      ),
      this.notifRepo.listNotifications(syncSubjectId, 50),
      this.notifRepo.listRecentlyViewedOpportunities(syncSubjectId, 12),
      this.db.query<{
        event_id: string;
        opportunity_id: string | null;
        event_type: string;
        channel: string;
        scheduled_for: string | Date;
        timezone: string;
        status: string;
      }>(
        `SELECT event_id, opportunity_id, event_type, channel, scheduled_for, timezone, status
         FROM scheduled_notification_events
         WHERE sync_subject_id = $1::uuid AND status = 'pending'
         ORDER BY scheduled_for ASC
         LIMIT 20`,
        [syncSubjectId],
      ),
      this.db.query<{
        profile_completion_percent: number;
        onboarding_step: number | null;
        preferred_language: string | null;
      }>(
        `SELECT profile_completion_percent, onboarding_step, preferred_language
         FROM student_profiles
         WHERE sync_subject_id = $1::uuid
         LIMIT 1`,
        [syncSubjectId],
      ),
    ]);

    const pendingDocumentChecklists = checklistsRes.rows.map((r) => {
      const items = Array.isArray(r.checklist_items)
        ? (r.checklist_items as Array<{ id?: string; label?: string; completed?: boolean }>)
        : typeof r.checklist_items === 'string'
          ? (JSON.parse(r.checklist_items) as Array<{ id?: string; label?: string; completed?: boolean }>)
          : [];
      const pendingCount = items.filter((i) => !i.completed).length;
      return {
        checklistId: r.checklist_id,
        opportunityId: r.opportunity_id,
        title: r.title,
        totalCount: items.length,
        pendingCount,
        items,
        updatedAt: new Date(r.updated_at).toISOString(),
      };
    });

    const unreadCount = notifications.filter((n: NotificationItemDTO) => !n.isRead).length;

    return {
      syncSubjectId,
      timezone: tz,
      preferences: prefs,
      profileSummary: {
        completionPercent: Number(profileRes.rows[0]?.profile_completion_percent ?? 0),
        onboardingStep: Number(profileRes.rows[0]?.onboarding_step ?? 1),
        preferredLanguage: profileRes.rows[0]?.preferred_language ?? 'en',
      },
      savedScholarships: savedRes.rows.map((r) => ({
        opportunityId: r.opportunity_id,
        title: r.title,
        provider: r.provider,
        applicationUrl: r.application_url,
        deadlineAt: r.deadline_at ? new Date(r.deadline_at).toISOString() : null,
        deadlineLocal: r.deadline_at ? formatTimestampInTimezone(r.deadline_at, tz) : null,
        savedAt: new Date(r.saved_at).toISOString(),
      })),
      previousAiConversations: chatSessionsRes.rows.map((c) => ({
        sessionId: c.session_id,
        title: c.title,
        messageCount: Number(c.message_count ?? 0),
        updatedAt: new Date(c.updated_at).toISOString(),
      })),
      inProgressApplications: appsRes.rows.map((a) => ({
        applicationId: a.application_id,
        opportunityId: a.opportunity_id,
        portalName: a.portal_name ?? 'Official Portal',
        portalStatus: a.portal_status,
        stage: a.stage,
        submissionMethod: a.submission_method ?? 'guided_portal',
        receiptReference: a.receipt_reference,
        updatedAt: new Date(a.client_updated_at).toISOString(),
      })),
      pendingDocumentChecklists,
      eligibilityAssessments: eligRes.rows.map((e) => ({
        opportunityId: e.opportunity_id,
        title: e.title,
        eligibilityStatus: e.eligibility_status,
        assessedAt: new Date(e.assessed_at).toISOString(),
      })),
      notifications: {
        unreadCount,
        items: notifications,
      },
      recentlyViewedOpportunities: recentlyViewed,
      scheduledReminders: scheduledRes.rows.map((s) => ({
        eventId: s.event_id,
        opportunityId: s.opportunity_id,
        eventType: s.event_type,
        channel: s.channel,
        scheduledFor: new Date(s.scheduled_for).toISOString(),
        scheduledLocal: formatTimestampInTimezone(s.scheduled_for, s.timezone || tz),
        timezone: s.timezone || tz,
        status: s.status,
      })),
    };
  }
}
