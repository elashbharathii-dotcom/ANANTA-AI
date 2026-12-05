-- ANANTA AI — Migration 011: Allow 'upcoming' in opportunities.application_status

DO $$
DECLARE
  c_name TEXT;
BEGIN
  SELECT conname INTO c_name
  FROM pg_constraint
  WHERE conrelid = 'opportunities'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%application_status%';

  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE opportunities DROP CONSTRAINT %I', c_name);
  END IF;
END $$;

ALTER TABLE opportunities
  ADD CONSTRAINT chk_opportunities_application_status
  CHECK (application_status IN (
    'open', 'upcoming', 'closing_soon', 'rolling', 'verify_portal', 'closed', 'expired', 'information_incomplete'
  ));
