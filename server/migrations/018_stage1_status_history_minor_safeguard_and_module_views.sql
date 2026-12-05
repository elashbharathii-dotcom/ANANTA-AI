-- ANANTA AI 2.0 — Migration 018: Application Status History, Underage Guardian Safeguards, Unified User Ownership FKs/RLS & Complete Module Views
-- Safe, non-destructive, idempotent & repeatable across managed Supabase PostgreSQL 15/16+ and local embedded PGlite.

-- 1. Unified Ownership Helper supporting sync_subject_id, public.users.user_id, and Supabase Auth UUID (supabase_user_id)
CREATE OR REPLACE FUNCTION public.ananta_owns_subject(
    p_sync_subject_id UUID,
    p_user_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_sub UUID;
BEGIN
  IF public.ananta_is_service_or_admin() THEN
    RETURN TRUE;
  END IF;

  v_sub := public.ananta_current_subject_id();
  IF v_sub IS NULL THEN
    RETURN FALSE;
  END IF;

  IF p_sync_subject_id = v_sub THEN
    RETURN TRUE;
  END IF;

  IF p_user_id IS NOT NULL AND p_user_id = v_sub THEN
    RETURN TRUE;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM users u
    WHERE u.supabase_user_id = v_sub
      AND (
        u.sync_subject_id = p_sync_subject_id
        OR (p_user_id IS NOT NULL AND u.user_id = p_user_id)
      )
  );
EXCEPTION WHEN OTHERS THEN
  RETURN FALSE;
END;
$$;

-- 2. Underage / Minor Safeguard & Normalized Education/Family Support Columns on student_profiles
ALTER TABLE student_profiles
    ADD COLUMN IF NOT EXISTS is_minor BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS guardian_consent_granted BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS guardian_consent_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS guardian_relation TEXT,
    ADD COLUMN IF NOT EXISTS guardian_occupation TEXT,
    ADD COLUMN IF NOT EXISTS family_members_count INTEGER,
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_student_profiles_guardian_relation'
  ) THEN
    ALTER TABLE student_profiles
      ADD CONSTRAINT chk_student_profiles_guardian_relation
      CHECK (guardian_relation IS NULL OR guardian_relation IN ('parent', 'legal_guardian', 'institution_warden'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_student_profiles_family_members'
  ) THEN
    ALTER TABLE student_profiles
      ADD CONSTRAINT chk_student_profiles_family_members
      CHECK (family_members_count IS NULL OR (family_members_count >= 1 AND family_members_count <= 30));
  END IF;
END $$;

-- Backfill is_minor safely for existing rows with recorded age < 18
UPDATE student_profiles
SET is_minor = TRUE
WHERE age IS NOT NULL AND age < 18 AND is_minor = FALSE;

-- 3. Add nullable user_id FK + indexes across student-owned tables so every student record links cleanly to users
ALTER TABLE saved_opportunities
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(user_id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_saved_opps_user_id
    ON saved_opportunities (user_id, saved_at DESC) WHERE user_id IS NOT NULL;

ALTER TABLE user_applications
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX IF NOT EXISTS idx_user_apps_user_id
    ON user_applications (user_id, client_updated_at DESC) WHERE user_id IS NOT NULL;

ALTER TABLE application_checklists
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(user_id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_app_checklists_user_id
    ON application_checklists (user_id, updated_at DESC) WHERE user_id IS NOT NULL;

ALTER TABLE eligibility_assessments
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(user_id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_elig_assess_user_id
    ON eligibility_assessments (user_id, assessed_at DESC) WHERE user_id IS NOT NULL;

ALTER TABLE in_app_notifications
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(user_id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_in_app_notif_user_id
    ON in_app_notifications (user_id, created_at DESC) WHERE user_id IS NOT NULL;

ALTER TABLE notification_preferences
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(user_id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_notif_prefs_user_id
    ON notification_preferences (user_id) WHERE user_id IS NOT NULL;

ALTER TABLE chat_sessions
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(user_id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_id
    ON chat_sessions (user_id, updated_at DESC) WHERE user_id IS NOT NULL;

ALTER TABLE universal_sessions
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(user_id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_universal_sessions_user_id
    ON universal_sessions (user_id, created_at DESC) WHERE user_id IS NOT NULL;

-- 4. Application Status History (Immutable Stage & Portal Status Transition Log)
CREATE TABLE IF NOT EXISTS application_status_history (
    history_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id          UUID NOT NULL REFERENCES user_applications(application_id) ON DELETE CASCADE,
    opportunity_id          UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    sync_subject_id         UUID NOT NULL,
    user_id                 UUID REFERENCES users(user_id) ON DELETE SET NULL,
    previous_stage          TEXT,
    new_stage               TEXT NOT NULL,
    previous_portal_status  TEXT,
    new_portal_status       TEXT NOT NULL,
    actor_type              TEXT NOT NULL DEFAULT 'system' CHECK (actor_type IN (
        'student', 'admin', 'agent', 'system', 'portal_webhook'
    )),
    actor_id                TEXT,
    notes                   TEXT,
    changed_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_status_history_app
    ON application_status_history (application_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_status_history_subject
    ON application_status_history (sync_subject_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_status_history_user
    ON application_status_history (user_id, changed_at DESC) WHERE user_id IS NOT NULL;

-- Non-destructive baseline backfill for existing applications lacking history rows
INSERT INTO application_status_history (
    application_id, opportunity_id, sync_subject_id, user_id,
    previous_stage, new_stage, previous_portal_status, new_portal_status,
    actor_type, actor_id, notes, changed_at
)
SELECT
    ua.application_id,
    ua.opportunity_id,
    ua.sync_subject_id,
    ua.user_id,
    NULL,
    ua.stage,
    NULL,
    COALESCE(ua.portal_status, 'drafting'),
    'system',
    'migration_018_backfill',
    ua.verification_notes,
    COALESCE(ua.applied_at, ua.client_updated_at, NOW())
FROM user_applications ua
WHERE NOT EXISTS (
    SELECT 1 FROM application_status_history ash WHERE ash.application_id = ua.application_id
);

ALTER TABLE application_status_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_app_status_history_self ON application_status_history;
CREATE POLICY rls_app_status_history_self ON application_status_history
  FOR ALL
  USING (public.ananta_owns_subject(sync_subject_id, user_id))
  WITH CHECK (public.ananta_owns_subject(sync_subject_id, user_id));

GRANT SELECT, INSERT ON application_status_history TO ananta_authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT ON application_status_history TO authenticated;
  END IF;
END $$;

-- 5. AI Usage Records Attribution (universal_execution_logs + ai_usage_records view)
ALTER TABLE universal_execution_logs
    ADD COLUMN IF NOT EXISTS sync_subject_id UUID,
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(user_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_universal_exec_logs_subject
    ON universal_execution_logs (sync_subject_id, created_at DESC) WHERE sync_subject_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_universal_exec_logs_user
    ON universal_execution_logs (user_id, created_at DESC) WHERE user_id IS NOT NULL;

DROP POLICY IF EXISTS rls_universal_exec_logs_service ON universal_execution_logs;
CREATE POLICY rls_universal_exec_logs_self_or_service ON universal_execution_logs
  FOR SELECT
  USING (
    public.ananta_is_service_or_admin()
    OR (
      (sync_subject_id IS NOT NULL OR user_id IS NOT NULL)
      AND public.ananta_owns_subject(COALESCE(sync_subject_id, user_id), user_id)
    )
  );

DROP POLICY IF EXISTS rls_universal_exec_logs_service_write ON universal_execution_logs;
CREATE POLICY rls_universal_exec_logs_service_write ON universal_execution_logs
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

-- 6. Upgrade Student-Owned RLS Policies across ALL student tables to support user_id + supabase_user_id + sync_subject_id
DROP POLICY IF EXISTS rls_saved_opps_self ON saved_opportunities;
CREATE POLICY rls_saved_opps_self ON saved_opportunities
  FOR ALL
  USING (public.ananta_owns_subject(sync_subject_id, user_id))
  WITH CHECK (public.ananta_owns_subject(sync_subject_id, user_id));

DROP POLICY IF EXISTS rls_user_apps_self ON user_applications;
CREATE POLICY rls_user_apps_self ON user_applications
  FOR ALL
  USING (public.ananta_owns_subject(sync_subject_id, user_id))
  WITH CHECK (public.ananta_owns_subject(sync_subject_id, user_id));

DROP POLICY IF EXISTS rls_checklists_self ON application_checklists;
CREATE POLICY rls_checklists_self ON application_checklists
  FOR ALL
  USING (public.ananta_owns_subject(sync_subject_id, user_id))
  WITH CHECK (public.ananta_owns_subject(sync_subject_id, user_id));

DROP POLICY IF EXISTS rls_elig_assess_self ON eligibility_assessments;
CREATE POLICY rls_elig_assess_self ON eligibility_assessments
  FOR ALL
  USING (public.ananta_owns_subject(sync_subject_id, user_id))
  WITH CHECK (public.ananta_owns_subject(sync_subject_id, user_id));

DROP POLICY IF EXISTS rls_notif_prefs_self ON notification_preferences;
CREATE POLICY rls_notif_prefs_self ON notification_preferences
  FOR ALL
  USING (public.ananta_owns_subject(sync_subject_id, user_id))
  WITH CHECK (public.ananta_owns_subject(sync_subject_id, user_id));

DROP POLICY IF EXISTS rls_in_app_notif_self ON in_app_notifications;
CREATE POLICY rls_in_app_notif_self ON in_app_notifications
  FOR ALL
  USING (public.ananta_owns_subject(sync_subject_id, user_id))
  WITH CHECK (public.ananta_owns_subject(sync_subject_id, user_id));

DROP POLICY IF EXISTS rls_chat_sessions_self ON chat_sessions;
CREATE POLICY rls_chat_sessions_self ON chat_sessions
  FOR ALL
  USING (public.ananta_owns_subject(sync_subject_id, user_id))
  WITH CHECK (public.ananta_owns_subject(sync_subject_id, user_id));

DROP POLICY IF EXISTS rls_chat_messages_self ON chat_messages;
CREATE POLICY rls_chat_messages_self ON chat_messages
  FOR ALL
  USING (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM chat_sessions cs
      WHERE cs.session_id = chat_messages.session_id
        AND public.ananta_owns_subject(cs.sync_subject_id, cs.user_id)
    )
  )
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM chat_sessions cs
      WHERE cs.session_id = chat_messages.session_id
        AND public.ananta_owns_subject(cs.sync_subject_id, cs.user_id)
    )
  );

DROP POLICY IF EXISTS rls_universal_sessions_self ON universal_sessions;
CREATE POLICY rls_universal_sessions_self ON universal_sessions
  FOR ALL
  USING (public.ananta_owns_subject(sync_subject_id, user_id))
  WITH CHECK (public.ananta_owns_subject(sync_subject_id, user_id));

-- 7. Normalized Module Relational Views (Education, Family, Gov Schemes, Private Scholarships, AI Usage)
DROP VIEW IF EXISTS student_profiles_view;
CREATE VIEW student_profiles_view AS SELECT * FROM student_profiles;

CREATE OR REPLACE VIEW student_education_details AS
SELECT
    profile_id,
    sync_subject_id,
    user_id,
    education_level,
    course_type,
    course_name,
    institution_name,
    academic_score_percent,
    updated_at
FROM student_profiles;

CREATE OR REPLACE VIEW student_family_details AS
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
    annual_household_income_inr,
    family_income_range,
    consent_granted,
    updated_at
FROM student_profiles;

DROP VIEW IF EXISTS government_schemes;
CREATE VIEW government_schemes AS
SELECT *
FROM opportunities
WHERE (sector = 'government' OR category IN ('government_scheme', 'agricultural_scheme', 'financial_assistance', 'business_grant'))
  AND verification_status <> 'rejected'
  AND archived_duplicate_of IS NULL;

DROP VIEW IF EXISTS private_scholarships;
CREATE VIEW private_scholarships AS
SELECT *
FROM opportunities
WHERE (sector = 'private' OR category = 'private_scholarship')
  AND verification_status <> 'rejected'
  AND archived_duplicate_of IS NULL;

CREATE OR REPLACE VIEW ai_usage_records AS
SELECT
    log_id,
    trace_id,
    sync_subject_id,
    user_id,
    provider,
    model_name,
    operation,
    status,
    prompt_tokens,
    output_tokens,
    latency_ms,
    error_code,
    created_at
FROM universal_execution_logs;

GRANT SELECT ON government_schemes, private_scholarships TO ananta_anon, ananta_authenticated;
GRANT SELECT ON student_education_details, student_family_details, ai_usage_records TO ananta_authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    GRANT SELECT ON government_schemes, private_scholarships TO anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT ON government_schemes, private_scholarships, student_education_details, student_family_details, ai_usage_records TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
  END IF;
END $$;
