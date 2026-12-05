-- ANANTA AI — Migration 013: Full Supabase Auth JWT Claims, Built-in Role Grants & Complete Public RLS Coverage
-- Safe & idempotent across both managed Supabase PostgreSQL 15/16+ and local embedded PGlite.

-- 1. Upgrade RLS context helpers to support:
--    a) Backend transaction GUCs (app.current_sync_subject_id, app.current_role)
--    b) Legacy PostgREST GUCs (request.jwt.claim.sub, request.jwt.claim.role)
--    c) Modern Supabase PostgREST JSON claims (request.jwt.claims::jsonb)
CREATE OR REPLACE FUNCTION public.ananta_current_subject_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_sub TEXT;
  v_claims_raw TEXT;
BEGIN
  v_sub := COALESCE(
    NULLIF(current_setting('app.current_sync_subject_id', true), ''),
    NULLIF(current_setting('request.jwt.claim.sub', true), '')
  );

  IF v_sub IS NULL OR v_sub = '' THEN
    v_claims_raw := NULLIF(current_setting('request.jwt.claims', true), '');
    IF v_claims_raw IS NOT NULL THEN
      v_sub := NULLIF(v_claims_raw::jsonb ->> 'sub', '');
    END IF;
  END IF;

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
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_role TEXT;
  v_claims_raw TEXT;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('app.current_role', true), ''),
    NULLIF(current_setting('request.jwt.claim.role', true), '')
  );

  IF v_role IS NULL OR v_role = '' THEN
    v_claims_raw := NULLIF(current_setting('request.jwt.claims', true), '');
    IF v_claims_raw IS NOT NULL THEN
      v_role := NULLIF(v_claims_raw::jsonb ->> 'role', '');
    END IF;
  END IF;

  RETURN COALESCE(v_role, CURRENT_USER);
EXCEPTION WHEN OTHERS THEN
  RETURN CURRENT_USER;
END;
$$;

-- 2. Additional Indexes for Foreign Keys & Student RLS Lookup Performance
CREATE INDEX IF NOT EXISTS idx_student_profiles_user_id
    ON student_profiles (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_student_doc_meta_user_id
    ON student_document_metadata (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_app_prep_events_subject
    ON application_prep_events (sync_subject_id, created_at DESC);

-- 3. Conditional Least-Privilege Grants for Native Supabase Roles (anon, authenticated, service_role)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    GRANT USAGE ON SCHEMA public TO anon;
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
    TO anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT USAGE ON SCHEMA public TO authenticated;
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
    TO authenticated;

    GRANT SELECT, INSERT, UPDATE, DELETE ON
      users,
      student_profiles,
      student_document_metadata,
      eligibility_assessments,
      user_opportunity_matches,
      saved_opportunities,
      user_applications,
      application_checklists,
      application_prep_events,
      notification_preferences,
      in_app_notifications,
      chat_sessions,
      chat_messages,
      universal_sessions,
      universal_requests,
      universal_extractions,
      universal_agent_tasks,
      universal_tool_executions,
      agent_activities
    TO authenticated;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT USAGE ON SCHEMA public TO service_role;
    GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
    GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  application_prep_events,
  universal_sessions,
  universal_requests,
  universal_extractions,
  universal_agent_tasks,
  universal_tool_executions
TO ananta_authenticated;

-- 4. Support Both sync_subject_id AND Supabase Auth user_id on Core Identity Tables
DROP POLICY IF EXISTS rls_users_self ON users;
CREATE POLICY rls_users_self ON users
  FOR ALL
  USING (
    public.ananta_is_service_or_admin()
    OR sync_subject_id = public.ananta_current_subject_id()
    OR user_id = public.ananta_current_subject_id()
  )
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR sync_subject_id = public.ananta_current_subject_id()
    OR user_id = public.ananta_current_subject_id()
  );

DROP POLICY IF EXISTS rls_student_profiles_self ON student_profiles;
CREATE POLICY rls_student_profiles_self ON student_profiles
  FOR ALL
  USING (
    public.ananta_is_service_or_admin()
    OR sync_subject_id = public.ananta_current_subject_id()
    OR (user_id IS NOT NULL AND user_id = public.ananta_current_subject_id())
  )
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR sync_subject_id = public.ananta_current_subject_id()
    OR (user_id IS NOT NULL AND user_id = public.ananta_current_subject_id())
  );

DROP POLICY IF EXISTS rls_student_doc_meta_self ON student_document_metadata;
CREATE POLICY rls_student_doc_meta_self ON student_document_metadata
  FOR ALL
  USING (
    public.ananta_is_service_or_admin()
    OR sync_subject_id = public.ananta_current_subject_id()
    OR (user_id IS NOT NULL AND user_id = public.ananta_current_subject_id())
  )
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR sync_subject_id = public.ananta_current_subject_id()
    OR (user_id IS NOT NULL AND user_id = public.ananta_current_subject_id())
  );

-- 5. Enable RLS & Enforce Strict Policies on Remaining Public-Schema Tables
ALTER TABLE application_prep_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE universal_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE universal_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE universal_extractions ENABLE ROW LEVEL SECURITY;
ALTER TABLE universal_agent_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE universal_tool_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE universal_execution_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE revoked_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE dataset_sync_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE dataset_import_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE dataset_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_app_prep_events_self ON application_prep_events;
CREATE POLICY rls_app_prep_events_self ON application_prep_events
  FOR ALL
  USING (
    public.ananta_is_service_or_admin()
    OR sync_subject_id = public.ananta_current_subject_id()::text
  )
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR sync_subject_id = public.ananta_current_subject_id()::text
  );

DROP POLICY IF EXISTS rls_universal_sessions_self ON universal_sessions;
CREATE POLICY rls_universal_sessions_self ON universal_sessions
  FOR ALL
  USING (
    public.ananta_is_service_or_admin()
    OR sync_subject_id = public.ananta_current_subject_id()
  )
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR sync_subject_id = public.ananta_current_subject_id()
  );

DROP POLICY IF EXISTS rls_universal_requests_self ON universal_requests;
CREATE POLICY rls_universal_requests_self ON universal_requests
  FOR ALL
  USING (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM universal_sessions us
      WHERE us.session_id = universal_requests.session_id
        AND us.sync_subject_id = public.ananta_current_subject_id()
    )
  )
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM universal_sessions us
      WHERE us.session_id = universal_requests.session_id
        AND us.sync_subject_id = public.ananta_current_subject_id()
    )
  );

DROP POLICY IF EXISTS rls_universal_extractions_self ON universal_extractions;
CREATE POLICY rls_universal_extractions_self ON universal_extractions
  FOR ALL
  USING (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM universal_sessions us
      WHERE us.session_id = universal_extractions.session_id
        AND us.sync_subject_id = public.ananta_current_subject_id()
    )
  )
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM universal_sessions us
      WHERE us.session_id = universal_extractions.session_id
        AND us.sync_subject_id = public.ananta_current_subject_id()
    )
  );

DROP POLICY IF EXISTS rls_universal_agent_tasks_self ON universal_agent_tasks;
CREATE POLICY rls_universal_agent_tasks_self ON universal_agent_tasks
  FOR ALL
  USING (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM universal_sessions us
      WHERE us.session_id = universal_agent_tasks.session_id
        AND us.sync_subject_id = public.ananta_current_subject_id()
    )
  )
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM universal_sessions us
      WHERE us.session_id = universal_agent_tasks.session_id
        AND us.sync_subject_id = public.ananta_current_subject_id()
    )
  );

DROP POLICY IF EXISTS rls_universal_tool_exec_self ON universal_tool_executions;
CREATE POLICY rls_universal_tool_exec_self ON universal_tool_executions
  FOR ALL
  USING (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM universal_sessions us
      WHERE us.session_id = universal_tool_executions.session_id
        AND us.sync_subject_id = public.ananta_current_subject_id()
    )
  )
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR EXISTS (
      SELECT 1 FROM universal_sessions us
      WHERE us.session_id = universal_tool_executions.session_id
        AND us.sync_subject_id = public.ananta_current_subject_id()
    )
  );

-- Operational & Ingestion Audit Tables (Service/Admin Only)
DROP POLICY IF EXISTS rls_universal_exec_logs_service ON universal_execution_logs;
CREATE POLICY rls_universal_exec_logs_service ON universal_execution_logs
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_core_audit_events_service ON core_audit_events;
CREATE POLICY rls_core_audit_events_service ON core_audit_events
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_revoked_tokens_service ON revoked_tokens;
CREATE POLICY rls_revoked_tokens_service ON revoked_tokens
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_dataset_sync_status_service ON dataset_sync_status;
CREATE POLICY rls_dataset_sync_status_service ON dataset_sync_status
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_dataset_import_history_service ON dataset_import_history;
CREATE POLICY rls_dataset_import_history_service ON dataset_import_history
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_dataset_imports_service ON dataset_imports;
CREATE POLICY rls_dataset_imports_service ON dataset_imports
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());

DROP POLICY IF EXISTS rls_source_snapshots_service ON source_snapshots;
CREATE POLICY rls_source_snapshots_service ON source_snapshots
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());
