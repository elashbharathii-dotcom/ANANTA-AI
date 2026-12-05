-- ANANTA AI — Migration 012: Supabase PostgreSQL Compatibility, Normalized Metadata & Row Level Security
-- Safe & idempotent across both Supabase PostgreSQL 15/16+ and local embedded PGlite.

-- 1. Normalized Encrypted-Reference Document Metadata (Zero raw PII or binary files stored in DB)
CREATE TABLE IF NOT EXISTS student_document_metadata (
    doc_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_subject_id UUID NOT NULL,
    user_id         UUID REFERENCES users(user_id) ON DELETE SET NULL,
    doc_type        TEXT NOT NULL,
    mime_type       TEXT NOT NULL,
    byte_size       INTEGER NOT NULL CHECK (byte_size >= 0),
    issued_at       TIMESTAMPTZ,
    expires_at      TIMESTAMPTZ,
    verified        BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_student_doc_meta_subject
    ON student_document_metadata (sync_subject_id, doc_type);

-- 2. Performance Indexes on Student-Owned Foreign/RLS Filter Columns
CREATE INDEX IF NOT EXISTS idx_saved_opps_subject ON saved_opportunities (sync_subject_id, saved_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_apps_subject ON user_applications (sync_subject_id, client_updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_matches_subject ON user_opportunity_matches (sync_subject_id, match_score DESC);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_subject ON chat_sessions (sync_subject_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_req_docs_opp ON required_documents (opportunity_id);
CREATE INDEX IF NOT EXISTS idx_deadlines_opp_cycle ON deadlines (opportunity_id, is_current_cycle);

-- 3. Non-Superuser Application Roles for Strict RLS Enforcement (Supabase & Local Postgres)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ananta_anon') THEN
    CREATE ROLE ananta_anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ananta_authenticated') THEN
    CREATE ROLE ananta_authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ananta_service_role') THEN
    CREATE ROLE ananta_service_role NOLOGIN;
  END IF;
END $$;

-- 4. RLS Session Context Helpers (Compatible with both backend GUC claims & Supabase JWT claims)
CREATE OR REPLACE FUNCTION public.ananta_current_subject_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_sub TEXT;
BEGIN
  v_sub := COALESCE(
    NULLIF(current_setting('app.current_sync_subject_id', true), ''),
    NULLIF(current_setting('request.jwt.claim.sub', true), '')
  );
  IF v_sub IS NULL OR v_sub = '' THEN
    RETURN NULL;
  END IF;
  RETURN v_sub::uuid;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.ananta_current_role()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    NULLIF(current_setting('app.current_role', true), ''),
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    CURRENT_USER
  );
$$;

CREATE OR REPLACE FUNCTION public.ananta_is_service_or_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT public.ananta_current_role() IN ('service_role', 'admin', 'ananta_service_role', 'postgres');
$$;

-- 5. Privileges for Supabase / PostgreSQL Roles
GRANT USAGE ON SCHEMA public TO ananta_anon, ananta_authenticated, ananta_service_role;

GRANT SELECT ON
  opportunity_sources,
  opportunities,
  v_verified_opportunities_public,
  eligibility_rules,
  required_documents,
  scholarship_benefits,
  deadlines,
  education_statistics,
  historical_csv_statistics
TO ananta_anon, ananta_authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  users,
  student_profiles,
  student_document_metadata,
  eligibility_assessments,
  user_opportunity_matches,
  saved_opportunities,
  user_applications,
  application_checklists,
  notification_preferences,
  in_app_notifications,
  chat_sessions,
  chat_messages,
  agent_activities
TO ananta_authenticated;

GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO ananta_service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO ananta_service_role;

-- 6. Enable Row Level Security on Private Student & Public Catalog Tables
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_document_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE eligibility_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_opportunity_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE saved_opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE application_checklists ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE in_app_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;

ALTER TABLE opportunity_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE eligibility_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE required_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE scholarship_benefits ENABLE ROW LEVEL SECURITY;
ALTER TABLE deadlines ENABLE ROW LEVEL SECURITY;
ALTER TABLE education_statistics ENABLE ROW LEVEL SECURITY;
ALTER TABLE historical_csv_statistics ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_sync_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE verification_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE duplicate_resolution_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE opportunity_change_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE data_quality_issues ENABLE ROW LEVEL SECURITY;

-- 7. Private Student-Owned RLS Policies (Self-Access Only + Backend Service Role)
DROP POLICY IF EXISTS rls_users_self ON users;
CREATE POLICY rls_users_self ON users
  FOR ALL
  USING (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id())
  WITH CHECK (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id());

DROP POLICY IF EXISTS rls_student_profiles_self ON student_profiles;
CREATE POLICY rls_student_profiles_self ON student_profiles
  FOR ALL
  USING (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id())
  WITH CHECK (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id());

DROP POLICY IF EXISTS rls_student_doc_meta_self ON student_document_metadata;
CREATE POLICY rls_student_doc_meta_self ON student_document_metadata
  FOR ALL
  USING (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id())
  WITH CHECK (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id());

DROP POLICY IF EXISTS rls_elig_assess_self ON eligibility_assessments;
CREATE POLICY rls_elig_assess_self ON eligibility_assessments
  FOR ALL
  USING (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id())
  WITH CHECK (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id());

DROP POLICY IF EXISTS rls_user_matches_self ON user_opportunity_matches;
CREATE POLICY rls_user_matches_self ON user_opportunity_matches
  FOR ALL
  USING (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id())
  WITH CHECK (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id());

DROP POLICY IF EXISTS rls_saved_opps_self ON saved_opportunities;
CREATE POLICY rls_saved_opps_self ON saved_opportunities
  FOR ALL
  USING (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id())
  WITH CHECK (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id());

DROP POLICY IF EXISTS rls_user_apps_self ON user_applications;
CREATE POLICY rls_user_apps_self ON user_applications
  FOR ALL
  USING (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id())
  WITH CHECK (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id());

DROP POLICY IF EXISTS rls_checklists_self ON application_checklists;
CREATE POLICY rls_checklists_self ON application_checklists
  FOR ALL
  USING (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id())
  WITH CHECK (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id());

DROP POLICY IF EXISTS rls_notif_prefs_self ON notification_preferences;
CREATE POLICY rls_notif_prefs_self ON notification_preferences
  FOR ALL
  USING (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id())
  WITH CHECK (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id());

DROP POLICY IF EXISTS rls_in_app_notif_self ON in_app_notifications;
CREATE POLICY rls_in_app_notif_self ON in_app_notifications
  FOR ALL
  USING (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id())
  WITH CHECK (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id());

DROP POLICY IF EXISTS rls_chat_sessions_self ON chat_sessions;
CREATE POLICY rls_chat_sessions_self ON chat_sessions
  FOR ALL
  USING (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id())
  WITH CHECK (public.ananta_is_service_or_admin() OR sync_subject_id = public.ananta_current_subject_id());

DROP POLICY IF EXISTS rls_chat_messages_self ON chat_messages;
CREATE POLICY rls_chat_messages_self ON chat_messages
  FOR ALL
  USING (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM chat_sessions cs
      WHERE cs.session_id = chat_messages.session_id
        AND cs.sync_subject_id = public.ananta_current_subject_id()
    )
  )
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM chat_sessions cs
      WHERE cs.session_id = chat_messages.session_id
        AND cs.sync_subject_id = public.ananta_current_subject_id()
    )
  );

-- 8. Public Catalog & Verified Opportunity Publication RLS Policies
DROP POLICY IF EXISTS rls_opportunities_public_read ON opportunities;
CREATE POLICY rls_opportunities_public_read ON opportunities
  FOR SELECT
  USING (
    public.ananta_is_service_or_admin()
    OR (
      verification_status IN ('officially_verified', 'awaiting_verification', 'expired')
      AND archived_duplicate_of IS NULL
    )
  );

DROP POLICY IF EXISTS rls_opportunities_service_write ON opportunities;
CREATE POLICY rls_opportunities_service_write ON opportunities
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_elig_rules_public_read ON eligibility_rules;
CREATE POLICY rls_elig_rules_public_read ON eligibility_rules
  FOR SELECT
  USING (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM opportunities o
      WHERE o.id = eligibility_rules.opportunity_id
        AND o.verification_status IN ('officially_verified', 'awaiting_verification', 'expired')
        AND o.archived_duplicate_of IS NULL
    )
  );

DROP POLICY IF EXISTS rls_elig_rules_service_write ON eligibility_rules;
CREATE POLICY rls_elig_rules_service_write ON eligibility_rules
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_req_docs_public_read ON required_documents;
CREATE POLICY rls_req_docs_public_read ON required_documents
  FOR SELECT
  USING (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM opportunities o
      WHERE o.id = required_documents.opportunity_id
        AND o.verification_status IN ('officially_verified', 'awaiting_verification', 'expired')
        AND o.archived_duplicate_of IS NULL
    )
  );

DROP POLICY IF EXISTS rls_req_docs_service_write ON required_documents;
CREATE POLICY rls_req_docs_service_write ON required_documents
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_benefits_public_read ON scholarship_benefits;
CREATE POLICY rls_benefits_public_read ON scholarship_benefits
  FOR SELECT
  USING (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM opportunities o
      WHERE o.id = scholarship_benefits.opportunity_id
        AND o.verification_status IN ('officially_verified', 'awaiting_verification', 'expired')
        AND o.archived_duplicate_of IS NULL
    )
  );

DROP POLICY IF EXISTS rls_benefits_service_write ON scholarship_benefits;
CREATE POLICY rls_benefits_service_write ON scholarship_benefits
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_deadlines_public_read ON deadlines;
CREATE POLICY rls_deadlines_public_read ON deadlines
  FOR SELECT
  USING (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM opportunities o
      WHERE o.id = deadlines.opportunity_id
        AND o.verification_status IN ('officially_verified', 'awaiting_verification', 'expired')
        AND o.archived_duplicate_of IS NULL
    )
  );

DROP POLICY IF EXISTS rls_deadlines_service_write ON deadlines;
CREATE POLICY rls_deadlines_service_write ON deadlines
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

-- 9. Sources & Public Statistics RLS
DROP POLICY IF EXISTS rls_sources_public_read ON opportunity_sources;
CREATE POLICY rls_sources_public_read ON opportunity_sources
  FOR SELECT
  USING (TRUE);

DROP POLICY IF EXISTS rls_sources_service_write ON opportunity_sources;
CREATE POLICY rls_sources_service_write ON opportunity_sources
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_ed_stats_public_read ON education_statistics;
CREATE POLICY rls_ed_stats_public_read ON education_statistics
  FOR SELECT
  USING (TRUE);

DROP POLICY IF EXISTS rls_ed_stats_service_write ON education_statistics;
CREATE POLICY rls_ed_stats_service_write ON education_statistics
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_hist_csv_public_read ON historical_csv_statistics;
CREATE POLICY rls_hist_csv_public_read ON historical_csv_statistics
  FOR SELECT
  USING (TRUE);

DROP POLICY IF EXISTS rls_hist_csv_service_write ON historical_csv_statistics;
CREATE POLICY rls_hist_csv_service_write ON historical_csv_statistics
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

-- 10. Operational Audit & Agent Activities RLS
DROP POLICY IF EXISTS rls_agent_activities_access ON agent_activities;
CREATE POLICY rls_agent_activities_access ON agent_activities
  FOR SELECT
  USING (
    public.ananta_is_service_or_admin()
    OR (sync_subject_id IS NOT NULL AND sync_subject_id = public.ananta_current_subject_id())
  );

DROP POLICY IF EXISTS rls_agent_activities_service_write ON agent_activities;
CREATE POLICY rls_agent_activities_service_write ON agent_activities
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_sync_logs_service_only ON source_sync_logs;
CREATE POLICY rls_sync_logs_service_only ON source_sync_logs
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_verification_history_service_only ON verification_history;
CREATE POLICY rls_verification_history_service_only ON verification_history
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_dup_res_logs_service_only ON duplicate_resolution_logs;
CREATE POLICY rls_dup_res_logs_service_only ON duplicate_resolution_logs
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_opp_change_logs_service_only ON opportunity_change_logs;
CREATE POLICY rls_opp_change_logs_service_only ON opportunity_change_logs
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_dq_issues_service_only ON data_quality_issues;
CREATE POLICY rls_dq_issues_service_only ON data_quality_issues
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());
