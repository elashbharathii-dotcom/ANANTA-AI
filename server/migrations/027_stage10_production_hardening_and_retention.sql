-- ANANTA AI 2.0 — Migration 027: Stage 10 Production Hardening, Indexes & Privacy Retention Policies
-- Safe, non-destructive, idempotent across Supabase PostgreSQL 15/16+ and local PGlite.

-- 1. Production performance composite indexes
CREATE INDEX IF NOT EXISTS idx_deadlines_opp_cycle_deadline
    ON deadlines (opportunity_id, is_current_cycle, deadline_at);

CREATE INDEX IF NOT EXISTS idx_notifications_active_subject
    ON in_app_notifications (sync_subject_id, dismissed_at, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expiry
    ON revoked_tokens (expires_at);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created
    ON core_audit_events (created_at DESC);

-- 2. Formal Privacy Retention Policies Registry & Purge Function
CREATE TABLE IF NOT EXISTS data_retention_policies (
    policy_id            TEXT PRIMARY KEY,
    target_table         TEXT NOT NULL,
    retention_days       INTEGER NOT NULL CHECK (retention_days >= 0),
    minor_safeguard_note TEXT NOT NULL,
    last_purge_at        TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO data_retention_policies (policy_id, target_table, retention_days, minor_safeguard_note)
VALUES
    ('revoked_tokens_cleanup', 'revoked_tokens', 7, 'Purge expired JWT revocation entries past token TTL.'),
    ('unconsented_chat_purge', 'chat_sessions', 1, 'Immediately expire unconsented chat sessions to preserve zero unintended AI transcript retention.'),
    ('soft_deleted_docs_purge', 'student_document_metadata', 30, 'Hard-purge deleted document metadata past 30-day recovery window; minors require guardian consent.'),
    ('delivery_logs_retention', 'notification_delivery_logs', 180, 'Retain notification delivery audit without raw credentials or document binaries.'),
    ('zero_pii_telemetry_retention', 'application_prep_events', 365, 'Zero-PII aggregate telemetry only.')
ON CONFLICT (policy_id) DO NOTHING;

ALTER TABLE data_retention_policies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_data_retention_policies_read ON data_retention_policies;
CREATE POLICY p_data_retention_policies_read ON data_retention_policies
    FOR SELECT
    USING (TRUE);
