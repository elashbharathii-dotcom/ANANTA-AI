-- ANANTA AI 4.0 — Migration 029: Real Application Workflow Statuses & Eligibility Verification State
-- Safe, non-destructive, idempotent across Supabase PostgreSQL 15/16+ and local PGlite.

-- 1. Expand user_applications.portal_status CHECK constraint cleanly to add not_started & in_progress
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
            'not_started',
            'in_progress',
            'drafting',
            'awaiting_final_confirmation',
            'missing_documents',
            'defective_application',
            'institute_verification',
            'department_verification',
            'renewal_due',
            'submission_failed',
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

-- 2. Allow eligibility_cannot_be_verified in eligibility_assessments and eligibility_match_history
DO $$
DECLARE
    v_ea_con TEXT;
    v_eh_con TEXT;
BEGIN
    SELECT c.conname INTO v_ea_con
      FROM pg_constraint c
      JOIN pg_class t ON c.conrelid = t.oid
     WHERE t.relname = 'eligibility_assessments'
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%eligibility_status%'
     LIMIT 1;
    IF v_ea_con IS NOT NULL THEN
        EXECUTE format('ALTER TABLE eligibility_assessments DROP CONSTRAINT %I', v_ea_con);
    END IF;

    SELECT c.conname INTO v_eh_con
      FROM pg_constraint c
      JOIN pg_class t ON c.conrelid = t.oid
     WHERE t.relname = 'eligibility_match_history'
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%new_status%'
     LIMIT 1;
    IF v_eh_con IS NOT NULL THEN
        EXECUTE format('ALTER TABLE eligibility_match_history DROP CONSTRAINT %I', v_eh_con);
    END IF;
END $$;

ALTER TABLE eligibility_assessments
    DROP CONSTRAINT IF EXISTS eligibility_assessments_eligibility_status_check;
ALTER TABLE eligibility_assessments
    ADD CONSTRAINT eligibility_assessments_eligibility_status_check CHECK (
        eligibility_status IN (
            'eligible',
            'possibly_eligible',
            'more_information_required',
            'not_eligible',
            'eligibility_cannot_be_verified'
        )
    );

ALTER TABLE eligibility_match_history
    DROP CONSTRAINT IF EXISTS eligibility_match_history_new_status_check;
ALTER TABLE eligibility_match_history
    ADD CONSTRAINT eligibility_match_history_new_status_check CHECK (
        new_status IN (
            'eligible',
            'possibly_eligible',
            'more_information_required',
            'not_eligible',
            'eligibility_cannot_be_verified'
        )
    );
