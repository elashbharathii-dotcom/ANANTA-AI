-- ANANTA AI 2.0 — Migration 025: Stage 8 Real Scholarship Application & Submission Evidence
-- Safe, non-destructive, idempotent across Supabase PostgreSQL 15/16+ and local PGlite.

-- 1. Extend user_applications with Stage 8 submission channels, review state & confirmation evidence
ALTER TABLE user_applications
    ADD COLUMN IF NOT EXISTS submission_method TEXT,
    ADD COLUMN IF NOT EXISTS confirmation_evidence JSONB,
    ADD COLUMN IF NOT EXISTS draft_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS ai_assistance_notes JSONB,
    ADD COLUMN IF NOT EXISTS student_reviewed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS confirmed_by_provider BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS submitted_provider_response JSONB,
    ADD COLUMN IF NOT EXISTS official_deadline_at TIMESTAMPTZ;

ALTER TABLE user_applications
    DROP CONSTRAINT IF EXISTS user_applications_submission_method_check;
ALTER TABLE user_applications
    ADD CONSTRAINT user_applications_submission_method_check CHECK (
        submission_method IS NULL OR submission_method IN (
            'official_api',
            'authorized_partner',
            'guided_portal',
            'external_link'
        )
    );

-- Safely expand portal_status CHECK constraint (preserving legacy Phase 11 values + adding 9 Stage 8 statuses)
DO $$
DECLARE
    v_constraint_name TEXT;
BEGIN
    SELECT c.conname
      INTO v_constraint_name
      FROM pg_constraint c
      JOIN pg_class t ON c.conrelid = t.oid
     WHERE t.relname = 'user_applications'
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%portal_status%'
     LIMIT 1;

    IF v_constraint_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE user_applications DROP CONSTRAINT %I', v_constraint_name);
    END IF;
END $$;

ALTER TABLE user_applications
    DROP CONSTRAINT IF EXISTS user_applications_portal_status_check;
ALTER TABLE user_applications
    ADD CONSTRAINT user_applications_portal_status_check CHECK (
        portal_status IN (
            -- Legacy Phase 11 statuses (preserved for backward compatibility)
            'drafting',
            'awaiting_final_confirmation',
            'missing_documents',
            'defective_application',
            'institute_verification',
            'department_verification',
            'renewal_due',
            'submission_failed',
            -- Stage 8 standardized 9-status workflow
            'draft',
            'preparing',
            'ready_for_review',
            'submitted',
            'under_review',
            'additional_information_required',
            'approved',
            'rejected',
            'withdrawn'
        )
    );

CREATE INDEX IF NOT EXISTS idx_user_applications_subject_status
    ON user_applications (sync_subject_id, portal_status, client_updated_at DESC);

-- 2. Extend application_status_history with audit evidence metadata
ALTER TABLE application_status_history
    ADD COLUMN IF NOT EXISTS evidence_metadata JSONB;

-- 3. Expand application_prep_events telemetry event types (zero-PII)
DO $$
DECLARE
    v_ev_constraint TEXT;
BEGIN
    SELECT c.conname
      INTO v_ev_constraint
      FROM pg_constraint c
      JOIN pg_class t ON c.conrelid = t.oid
     WHERE t.relname = 'application_prep_events'
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%event_type%'
     LIMIT 1;

    IF v_ev_constraint IS NOT NULL THEN
        EXECUTE format('ALTER TABLE application_prep_events DROP CONSTRAINT %I', v_ev_constraint);
    END IF;
END $$;

ALTER TABLE application_prep_events
    DROP CONSTRAINT IF EXISTS application_prep_events_event_type_check;
ALTER TABLE application_prep_events
    ADD CONSTRAINT application_prep_events_event_type_check CHECK (
        event_type IN (
            'notification_shown',
            'notification_dismissed',
            'consent_granted',
            'consent_revoked',
            'draft_prepared',
            'final_confirmation_pending',
            'submission_succeeded',
            'submission_failed',
            'receipt_recorded',
            'ai_draft_assisted',
            'student_review_completed',
            'external_handoff_opened',
            'evidence_recorded',
            'status_updated'
        )
    );
