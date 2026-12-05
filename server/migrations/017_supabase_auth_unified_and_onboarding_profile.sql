-- ANANTA AI 2.0 — Migration 017: Unified Supabase Auth Identity, Google OAuth Metadata & Complete Student Onboarding Profile
-- Safe, idempotent & repeatable across both managed Supabase PostgreSQL 15/16+ and local embedded PGlite.

-- 1. Link public.users cleanly to primary Supabase Auth identity (eliminating dual competing auth stores)
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS supabase_user_id UUID UNIQUE,
    ADD COLUMN IF NOT EXISTS auth_provider TEXT NOT NULL DEFAULT 'supabase',
    ADD COLUMN IF NOT EXISTS last_oauth_provider TEXT;

CREATE INDEX IF NOT EXISTS idx_users_supabase_user_id
    ON users (supabase_user_id) WHERE supabase_user_id IS NOT NULL;

-- 2. Complete Student Onboarding Profile Columns (Name, Email, DOB, State, District, Education, Stream, College, Marks, Income Range, Categories, Interests)
ALTER TABLE student_profiles
    ADD COLUMN IF NOT EXISTS full_name TEXT,
    ADD COLUMN IF NOT EXISTS email TEXT,
    ADD COLUMN IF NOT EXISTS date_of_birth DATE,
    ADD COLUMN IF NOT EXISTS district TEXT,
    ADD COLUMN IF NOT EXISTS family_income_range TEXT,
    ADD COLUMN IF NOT EXISTS eligibility_categories TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS scholarship_interests TEXT[] NOT NULL DEFAULT '{}';

-- 3. Strengthen RLS on users & student_profiles so Supabase Auth JWT `sub` matches supabase_user_id OR user_id OR sync_subject_id
DROP POLICY IF EXISTS rls_users_self ON users;
CREATE POLICY rls_users_self ON users
  FOR ALL
  USING (
    public.ananta_is_service_or_admin()
    OR sync_subject_id = public.ananta_current_subject_id()
    OR user_id = public.ananta_current_subject_id()
    OR (supabase_user_id IS NOT NULL AND supabase_user_id = public.ananta_current_subject_id())
  )
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR sync_subject_id = public.ananta_current_subject_id()
    OR user_id = public.ananta_current_subject_id()
    OR (supabase_user_id IS NOT NULL AND supabase_user_id = public.ananta_current_subject_id())
  );

DROP POLICY IF EXISTS rls_student_profiles_self ON student_profiles;
CREATE POLICY rls_student_profiles_self ON student_profiles
  FOR ALL
  USING (
    public.ananta_is_service_or_admin()
    OR sync_subject_id = public.ananta_current_subject_id()
    OR (user_id IS NOT NULL AND user_id = public.ananta_current_subject_id())
    OR EXISTS (
      SELECT 1 FROM users u
      WHERE u.user_id = student_profiles.user_id
        AND u.supabase_user_id = public.ananta_current_subject_id()
    )
  )
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR sync_subject_id = public.ananta_current_subject_id()
    OR (user_id IS NOT NULL AND user_id = public.ananta_current_subject_id())
    OR EXISTS (
      SELECT 1 FROM users u
      WHERE u.user_id = student_profiles.user_id
        AND u.supabase_user_id = public.ananta_current_subject_id()
    )
  );

-- 4. Refresh compatibility views & ensure schema_migrations has RLS enabled (service/admin only)
CREATE OR REPLACE VIEW users_view AS SELECT * FROM users;
CREATE OR REPLACE VIEW student_profiles_view AS SELECT * FROM student_profiles;

ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_schema_migrations_service ON schema_migrations;
CREATE POLICY rls_schema_migrations_service ON schema_migrations
  FOR ALL
  USING (public.ananta_is_service_or_admin())
  WITH CHECK (public.ananta_is_service_or_admin());
