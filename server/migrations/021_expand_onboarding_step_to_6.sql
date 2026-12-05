-- ANANTA AI 2.0 — Migration 021: Ensure onboarding_step supports Steps 1..6 idempotently on existing DBs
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
