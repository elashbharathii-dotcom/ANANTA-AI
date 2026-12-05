-- ANANTA AI 2.0 — Migration 026: Stage 9 Smart Notification Channels, Timezone Scheduling, Deadline Reverification & Continuity
-- Safe, non-destructive, idempotent across Supabase PostgreSQL 15/16+ and local PGlite.

-- 1. Expand notification_preferences for all 9 notification categories, channels, timezone & lead days
ALTER TABLE notification_preferences
    ADD COLUMN IF NOT EXISTS opening_soon_alerts BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS profile_completion_alerts BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS official_scheme_updates BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS checklist_reminders BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS in_app_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS email_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS push_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS push_subscription JSONB,
    ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    ADD COLUMN IF NOT EXISTS quiet_hours_start TEXT,
    ADD COLUMN IF NOT EXISTS quiet_hours_end TEXT,
    ADD COLUMN IF NOT EXISTS lead_days INTEGER NOT NULL DEFAULT 14;

-- 2. Expand in_app_notifications with all 9 Stage 9 alert types, priority, channels & timezone scheduling
DO $$
DECLARE
    v_notif_constraint TEXT;
BEGIN
    SELECT c.conname
      INTO v_notif_constraint
      FROM pg_constraint c
      JOIN pg_class t ON c.conrelid = t.oid
     WHERE t.relname = 'in_app_notifications'
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%notification_type%'
     LIMIT 1;

    IF v_notif_constraint IS NOT NULL THEN
        EXECUTE format('ALTER TABLE in_app_notifications DROP CONSTRAINT %I', v_notif_constraint);
    END IF;
END $$;

ALTER TABLE in_app_notifications
    DROP CONSTRAINT IF EXISTS in_app_notifications_notification_type_check;
ALTER TABLE in_app_notifications
    ADD CONSTRAINT in_app_notifications_notification_type_check CHECK (
        notification_type IN (
            'deadline_alert',
            'opening_soon',
            'saved_reminder',
            'application_status',
            'missing_document',
            'profile_completion',
            'new_match',
            'official_scheme_update',
            'checklist_reminder',
            'system'
        )
    );

ALTER TABLE in_app_notifications
    ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'normal',
    ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'in_app',
    ADD COLUMN IF NOT EXISTS channels_dispatched JSONB NOT NULL DEFAULT '["in_app"]'::jsonb,
    ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS dismissed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 3. Track deadline changes for automatic reverification & student notifications
ALTER TABLE deadlines
    ADD COLUMN IF NOT EXISTS previous_deadline_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deadline_changed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reverification_required BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS reverification_notes TEXT,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 4. Scheduled Notification Events Queue (Idempotent & Timezone-Aware)
CREATE TABLE IF NOT EXISTS scheduled_notification_events (
    event_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_subject_id  UUID NOT NULL,
    user_id          UUID REFERENCES users(user_id) ON DELETE CASCADE,
    opportunity_id   UUID REFERENCES opportunities(id) ON DELETE CASCADE,
    event_type       TEXT NOT NULL,
    channel          TEXT NOT NULL CHECK (channel IN ('in_app', 'email', 'push')),
    scheduled_for    TIMESTAMPTZ NOT NULL,
    timezone         TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    status           TEXT NOT NULL DEFAULT 'pending' CHECK (
        status IN ('pending', 'dispatched', 'skipped', 'failed', 'cancelled')
    ),
    idempotency_key  TEXT NOT NULL UNIQUE,
    attempts         INTEGER NOT NULL DEFAULT 0,
    last_error       TEXT,
    payload          JSONB NOT NULL DEFAULT '{}'::jsonb,
    dispatched_at    TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sched_notif_due
    ON scheduled_notification_events (status, scheduled_for ASC);
CREATE INDEX IF NOT EXISTS idx_sched_notif_subject
    ON scheduled_notification_events (sync_subject_id, status, scheduled_for ASC);

-- 5. Multi-Channel Notification Delivery Logs
CREATE TABLE IF NOT EXISTS notification_delivery_logs (
    log_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    notification_id  UUID REFERENCES in_app_notifications(notification_id) ON DELETE CASCADE,
    event_id         UUID REFERENCES scheduled_notification_events(event_id) ON DELETE SET NULL,
    sync_subject_id  UUID NOT NULL,
    user_id          UUID REFERENCES users(user_id) ON DELETE CASCADE,
    channel          TEXT NOT NULL CHECK (channel IN ('in_app', 'email', 'push')),
    delivery_status  TEXT NOT NULL CHECK (
        delivery_status IN ('delivered', 'skipped_unconfigured', 'skipped_disabled', 'skipped_quiet_hours', 'failed')
    ),
    detail           TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notif_delivery_subject
    ON notification_delivery_logs (sync_subject_id, created_at DESC);

-- 6. Recently Viewed Opportunities (For Seamless Application Continuity Restore)
CREATE TABLE IF NOT EXISTS recently_viewed_opportunities (
    view_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_subject_id  UUID NOT NULL,
    user_id          UUID REFERENCES users(user_id) ON DELETE CASCADE,
    opportunity_id   UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    viewed_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (sync_subject_id, opportunity_id)
);

CREATE INDEX IF NOT EXISTS idx_recently_viewed_subject
    ON recently_viewed_opportunities (sync_subject_id, viewed_at DESC);

-- 7. Strict Row Level Security & owner isolation on Stage 9 tables
ALTER TABLE scheduled_notification_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_delivery_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE recently_viewed_opportunities ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_sched_notif_owner_isolation ON scheduled_notification_events;
CREATE POLICY p_sched_notif_owner_isolation ON scheduled_notification_events
    FOR ALL
    USING (ananta_owns_subject(sync_subject_id, user_id))
    WITH CHECK (ananta_owns_subject(sync_subject_id, user_id));

DROP POLICY IF EXISTS p_notif_delivery_owner_isolation ON notification_delivery_logs;
CREATE POLICY p_notif_delivery_owner_isolation ON notification_delivery_logs
    FOR ALL
    USING (ananta_owns_subject(sync_subject_id, user_id))
    WITH CHECK (ananta_owns_subject(sync_subject_id, user_id));

DROP POLICY IF EXISTS p_recently_viewed_owner_isolation ON recently_viewed_opportunities;
CREATE POLICY p_recently_viewed_owner_isolation ON recently_viewed_opportunities
    FOR ALL
    USING (ananta_owns_subject(sync_subject_id, user_id))
    WITH CHECK (ananta_owns_subject(sync_subject_id, user_id));

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON scheduled_notification_events TO authenticated;
        GRANT SELECT, INSERT, UPDATE, DELETE ON notification_delivery_logs TO authenticated;
        GRANT SELECT, INSERT, UPDATE, DELETE ON recently_viewed_opportunities TO authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ananta_authenticated') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON scheduled_notification_events TO ananta_authenticated;
        GRANT SELECT, INSERT, UPDATE, DELETE ON notification_delivery_logs TO ananta_authenticated;
        GRANT SELECT, INSERT, UPDATE, DELETE ON recently_viewed_opportunities TO ananta_authenticated;
    END IF;
END $$;
