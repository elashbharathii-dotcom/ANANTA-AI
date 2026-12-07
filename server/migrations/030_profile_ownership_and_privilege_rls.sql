-- ANANTA AI — Migration 030: Strict Profile Ownership, GUC Forgery Resistance & Privilege Escalation Protection
-- Safe, non-destructive & idempotent across managed Supabase PostgreSQL 15/16+ and local embedded PGlite.

-- 1. Allow current connection role to switch into ananta_authenticated / ananta_anon safely inside RLS transactions
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ananta_authenticated') THEN
    EXECUTE format('GRANT ananta_authenticated TO %I', CURRENT_USER);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ananta_anon') THEN
    EXECUTE format('GRANT ananta_anon TO %I', CURRENT_USER);
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- 2. Harden RLS Context Helpers so untrusted database roles cannot forge admin/service GUCs
CREATE OR REPLACE FUNCTION public.ananta_current_role()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_role TEXT;
  v_claims_raw TEXT;
BEGIN
  -- Untrusted client roles can never elevate themselves to service_role/admin via custom app.* GUCs
  IF CURRENT_USER IN ('anon', 'ananta_anon') THEN
    RETURN 'anon';
  END IF;
  IF CURRENT_USER IN ('authenticated', 'ananta_authenticated') THEN
    RETURN 'authenticated';
  END IF;

  v_claims_raw := NULLIF(current_setting('request.jwt.claims', true), '');
  IF v_claims_raw IS NOT NULL THEN
    v_role := NULLIF(v_claims_raw::jsonb ->> 'role', '');
  END IF;

  IF v_role IS NULL OR v_role = '' THEN
    v_role := COALESCE(
      NULLIF(current_setting('request.jwt.claim.role', true), ''),
      NULLIF(current_setting('app.current_role', true), ''),
      CURRENT_USER
    );
  END IF;

  RETURN COALESCE(v_role, CURRENT_USER);
EXCEPTION WHEN OTHERS THEN
  RETURN CURRENT_USER;
END;
$$;

CREATE OR REPLACE FUNCTION public.ananta_is_service_or_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT CURRENT_USER NOT IN ('anon', 'ananta_anon', 'authenticated', 'ananta_authenticated')
     AND public.ananta_current_role() IN ('service_role', 'admin', 'ananta_service_role', 'postgres');
$$;

CREATE OR REPLACE FUNCTION public.ananta_current_subject_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_sub TEXT;
  v_claims_raw TEXT;
BEGIN
  -- Prefer PostgREST-verified JWT claims over custom app.* GUCs when present
  v_claims_raw := NULLIF(current_setting('request.jwt.claims', true), '');
  IF v_claims_raw IS NOT NULL THEN
    v_sub := NULLIF(v_claims_raw::jsonb ->> 'sub', '');
  END IF;

  IF v_sub IS NULL OR v_sub = '' THEN
    v_sub := COALESCE(
      NULLIF(current_setting('request.jwt.claim.sub', true), ''),
      NULLIF(current_setting('app.current_sync_subject_id', true), '')
    );
  END IF;

  IF v_sub IS NULL OR v_sub = '' THEN
    RETURN NULL;
  END IF;
  RETURN v_sub::uuid;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.ananta_current_user_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_uid TEXT;
BEGIN
  v_uid := NULLIF(current_setting('app.current_user_id', true), '');
  IF v_uid IS NULL OR v_uid = '' THEN
    RETURN NULL;
  END IF;
  RETURN v_uid::uuid;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

-- 3. Semantic Profile Ownership Helper mapping sync_subject_id, users.user_id, and users.supabase_user_id cleanly
CREATE OR REPLACE FUNCTION public.ananta_owns_student_profile(
  p_sync_subject_id UUID,
  p_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_sub UUID;
  v_uid UUID;
BEGIN
  IF public.ananta_is_service_or_admin() THEN
    RETURN TRUE;
  END IF;

  v_sub := public.ananta_current_subject_id();
  v_uid := public.ananta_current_user_id();
  IF v_sub IS NULL AND v_uid IS NULL THEN
    RETURN FALSE;
  END IF;

  -- When profile carries an explicit users.user_id FK, verify BOTH sync_subject_id and user_id belong to the same authenticated user row
  IF p_user_id IS NOT NULL THEN
    RETURN EXISTS (
      SELECT 1
      FROM users u
      WHERE u.user_id = p_user_id
        AND u.sync_subject_id = p_sync_subject_id
        AND (
          (v_uid IS NOT NULL AND u.user_id = v_uid)
          OR (
            v_sub IS NOT NULL
            AND (
              u.sync_subject_id = v_sub
              OR (u.supabase_user_id IS NOT NULL AND u.supabase_user_id = v_sub)
            )
          )
        )
    );
  END IF;

  -- Legacy/unlinked profile row (user_id IS NULL): must match exact verified subject (never matched against unrelated user_id)
  RETURN (
    (v_sub IS NOT NULL AND p_sync_subject_id = v_sub)
    OR EXISTS (
      SELECT 1
      FROM users u
      WHERE u.sync_subject_id = p_sync_subject_id
        AND (
          (v_uid IS NOT NULL AND u.user_id = v_uid)
          OR (v_sub IS NOT NULL AND u.supabase_user_id IS NOT NULL AND u.supabase_user_id = v_sub)
        )
    )
  );
EXCEPTION WHEN OTHERS THEN
  RETURN FALSE;
END;
$$;

-- 4. Harden student_profiles RLS using explicit semantic ownership verification on USING & WITH CHECK
DROP POLICY IF EXISTS rls_student_profiles_self ON student_profiles;
CREATE POLICY rls_student_profiles_self ON student_profiles
  FOR ALL
  USING (public.ananta_owns_student_profile(sync_subject_id, user_id))
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR (
      public.ananta_owns_student_profile(sync_subject_id, user_id)
      AND (public.ananta_current_user_id() IS NULL OR user_id = public.ananta_current_user_id())
    )
  );

-- 5. Prevent authenticated (non-service/non-admin) SQL roles from elevating role, verification status, or ownership IDs in public.users
CREATE OR REPLACE FUNCTION public.ananta_protect_user_privileged_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF public.ananta_is_service_or_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'PRIVILEGED_ACCOUNT_INSERT_FORBIDDEN: Authenticated client roles cannot insert account records directly.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.sync_subject_id IS DISTINCT FROM OLD.sync_subject_id
     OR NEW.supabase_user_id IS DISTINCT FROM OLD.supabase_user_id
     OR NEW.email_verified IS DISTINCT FROM OLD.email_verified
     OR NEW.auth_provider IS DISTINCT FROM OLD.auth_provider
     OR NEW.last_oauth_provider IS DISTINCT FROM OLD.last_oauth_provider
     OR NEW.session_revoked_before IS DISTINCT FROM OLD.session_revoked_before THEN
    RAISE EXCEPTION 'PRIVILEGED_COLUMN_UPDATE_FORBIDDEN: Students cannot modify role, verification status, or account ownership identifiers.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_protect_privileged_columns ON users;
CREATE TRIGGER trg_users_protect_privileged_columns
  BEFORE INSERT OR UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION public.ananta_protect_user_privileged_columns();

DROP POLICY IF EXISTS rls_users_self ON users;
DROP POLICY IF EXISTS rls_users_self_select ON users;
DROP POLICY IF EXISTS rls_users_self_update ON users;
DROP POLICY IF EXISTS rls_users_service_insert ON users;
DROP POLICY IF EXISTS rls_users_service_delete ON users;

CREATE POLICY rls_users_self_select ON users
  FOR SELECT
  USING (
    public.ananta_is_service_or_admin()
    OR (
      (
        public.ananta_current_subject_id() IS NOT NULL
        AND (
          sync_subject_id = public.ananta_current_subject_id()
          OR (supabase_user_id IS NOT NULL AND supabase_user_id = public.ananta_current_subject_id())
        )
      )
      OR (
        public.ananta_current_user_id() IS NOT NULL
        AND user_id = public.ananta_current_user_id()
      )
    )
  );

CREATE POLICY rls_users_self_update ON users
  FOR UPDATE
  USING (
    public.ananta_is_service_or_admin()
    OR (
      (
        public.ananta_current_subject_id() IS NOT NULL
        AND (
          sync_subject_id = public.ananta_current_subject_id()
          OR (supabase_user_id IS NOT NULL AND supabase_user_id = public.ananta_current_subject_id())
        )
      )
      OR (
        public.ananta_current_user_id() IS NOT NULL
        AND user_id = public.ananta_current_user_id()
      )
    )
  )
  WITH CHECK (
    public.ananta_is_service_or_admin()
    OR (
      (
        public.ananta_current_subject_id() IS NOT NULL
        AND (
          sync_subject_id = public.ananta_current_subject_id()
          OR (supabase_user_id IS NOT NULL AND supabase_user_id = public.ananta_current_subject_id())
        )
      )
      OR (
        public.ananta_current_user_id() IS NOT NULL
        AND user_id = public.ananta_current_user_id()
      )
    )
  );

CREATE POLICY rls_users_service_insert ON users
  FOR INSERT
  WITH CHECK (public.ananta_is_service_or_admin());

CREATE POLICY rls_users_service_delete ON users
  FOR DELETE
  USING (public.ananta_is_service_or_admin());
