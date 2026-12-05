-- ANANTA AI 2.0 — Migration 020: Complete 6-Step Student Onboarding, Document Readiness & Consent Granularity
-- Safe, non-destructive, idempotent & repeatable across managed Supabase PostgreSQL 15/16+ and local embedded PGlite.

-- 1. Extend student_profiles with Stage 3 onboarding fields
ALTER TABLE student_profiles
    ADD COLUMN IF NOT EXISTS preferred_language TEXT NOT NULL DEFAULT 'en',
    ADD COLUMN IF NOT EXISTS contact_phone TEXT,
    ADD COLUMN IF NOT EXISTS academic_year TEXT,
    ADD COLUMN IF NOT EXISTS board_or_university TEXT,
    ADD COLUMN IF NOT EXISTS family_circumstances TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS document_readiness JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS data_processing_consent BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS ai_assistance_consent BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS document_processing_consent BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS profile_completion_percent INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_student_profiles_preferred_language'
  ) THEN
    ALTER TABLE student_profiles
      ADD CONSTRAINT chk_student_profiles_preferred_language
      CHECK (preferred_language IN ('en', 'ta', 'hi'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_student_profiles_completion_pct'
  ) THEN
    ALTER TABLE student_profiles
      ADD CONSTRAINT chk_student_profiles_completion_pct
      CHECK (profile_completion_percent >= 0 AND profile_completion_percent <= 100);
  END IF;
END $$;

DO $$
DECLARE
  v_step_con TEXT;
BEGIN
  SELECT c.conname INTO v_step_con
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'student_profiles'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%onboarding_step%'
  LIMIT 1;

  IF v_step_con IS NOT NULL AND v_step_con <> 'chk_student_profiles_onboarding_step' THEN
    EXECUTE format('ALTER TABLE student_profiles DROP CONSTRAINT IF EXISTS %I', v_step_con);
  END IF;
END $$;

ALTER TABLE student_profiles
    DROP CONSTRAINT IF EXISTS chk_student_profiles_onboarding_step,
    ADD CONSTRAINT chk_student_profiles_onboarding_step CHECK (onboarding_step >= 1 AND onboarding_step <= 6);

-- 2. Refresh relational module views cleanly
DROP VIEW IF EXISTS student_profiles_view;
CREATE VIEW student_profiles_view AS SELECT * FROM student_profiles;

DROP VIEW IF EXISTS student_education_details;
CREATE VIEW student_education_details AS
SELECT
    profile_id,
    sync_subject_id,
    user_id,
    education_level,
    course_type,
    course_name,
    academic_year,
    board_or_university,
    institution_name,
    academic_score_percent,
    updated_at
FROM student_profiles;

DROP VIEW IF EXISTS student_family_details;
CREATE VIEW student_family_details AS
SELECT
    profile_id,
    sync_subject_id,
    user_id,
    is_minor,
    guardian_consent_granted,
    guardian_consent_at,
    guardian_relation,
    guardian_occupation,
    family_members_count,
    family_circumstances,
    annual_household_income_inr,
    family_income_range,
    consent_granted,
    data_processing_consent,
    updated_at
FROM student_profiles;

GRANT SELECT ON student_education_details, student_family_details TO ananta_authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT ON student_education_details, student_family_details TO authenticated;
  END IF;
END $$;
