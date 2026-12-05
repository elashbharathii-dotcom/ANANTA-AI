-- ANANTA AI 2.0 — Migration 019: Role-Based Account Types (Student, Admin, Authorized Data Manager) & Global Session Revocation
-- Non-destructive, idempotent & repeatable across managed Supabase PostgreSQL 15/16+ and local embedded PGlite.

-- 1. Expand users.role to support student, admin, and authorized data_manager accounts
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  SELECT c.conname INTO v_conname
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'users'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%role%'
  LIMIT 1;

  IF v_conname IS NOT NULL AND v_conname <> 'chk_users_role' THEN
    EXECUTE format('ALTER TABLE users DROP CONSTRAINT IF EXISTS %I', v_conname);
  END IF;
END $$;

ALTER TABLE users
    DROP CONSTRAINT IF EXISTS chk_users_role,
    ADD CONSTRAINT chk_users_role CHECK (role IN ('student', 'admin', 'data_manager'));

-- 2. Add global session revocation timestamp & terms/privacy acceptance metadata on users
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS session_revoked_before TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS privacy_accepted_at TIMESTAMPTZ;

-- 3. Refresh users_view cleanly
DROP VIEW IF EXISTS users_view;
CREATE VIEW users_view AS SELECT * FROM users;

-- 4. Helper for authorized data managers & admins in RLS/operational context
CREATE OR REPLACE FUNCTION public.ananta_is_data_manager_or_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT public.ananta_is_service_or_admin()
      OR public.ananta_current_role() IN ('data_manager');
$$;
