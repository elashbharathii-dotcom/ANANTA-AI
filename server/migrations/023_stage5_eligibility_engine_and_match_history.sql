-- ANANTA AI 2.0 — Migration 023: Stage 5 Scholarship Eligibility Intelligence Engine & Match History
-- Safe, non-destructive, idempotent across Supabase PostgreSQL 15/16+ and local PGlite.

-- 1. Upgrade v_verified_opportunities_public to expose min_age and max_age from active eligibility_rules
DROP VIEW IF EXISTS v_verified_opportunities_public;
CREATE VIEW v_verified_opportunities_public AS
SELECT
    o.id,
    o.external_source_key,
    o.source_id,
    o.title,
    o.simple_title,
    o.provider,
    o.department,
    o.sector,
    o.category,
    o.scholarship_sub_category,
    o.academic_year,
    o.application_status,
    o.data_completeness_score,
    o.region_code,
    o.geographic_scope_type,
    o.geographic_scope,
    o.domicile_required,
    o.target_roles,
    o.eligible_groups,
    o.who_can_apply,
    o.summary,
    o.simple_summary,
    o.benefit_summary,
    o.benefit_amount_text,
    o.award_amount_min_inr,
    o.award_amount_max_inr,
    o.payment_frequency,
    o.min_family_income_inr,
    o.max_family_income_inr,
    o.min_marks_percent,
    o.disability_percent_min,
    o.allowed_genders,
    o.allowed_categories,
    o.course_types,
    o.education_levels,
    o.canonical_source_url,
    COALESCE(o.application_url, o.canonical_source_url) AS application_url,
    o.notification_url,
    o.published_at,
    o.integration_mode,
    o.application_schema,
    o.verification_status,
    o.last_verified_at,
    o.last_url_check_at,
    o.last_url_http_status,
    o.renewal_conditions,
    o.steps,
    o.simple_steps,
    o.common_questions,
    o.provenance,
    o.search_tsv,
    s.organisation_name AS source_organisation_name,
    s.source_reliability_status,
    er.predicate_json AS eligibility_predicate,
    er.min_age,
    er.max_age,
    d.cycle_label,
    d.opens_at,
    d.deadline_at,
    d.renewal_deadline_at,
    d.deadline_source,
    d.deadline_verified_at,
    d.renewal_cycle_days,
    d.is_rolling
FROM opportunities o
JOIN opportunity_sources s ON s.source_id = o.source_id
LEFT JOIN LATERAL (
    SELECT predicate_json, min_age, max_age
    FROM eligibility_rules er_inner
    WHERE er_inner.opportunity_id = o.id AND er_inner.is_active = TRUE
    ORDER BY er_inner.rule_version DESC
    LIMIT 1
) er ON TRUE
LEFT JOIN LATERAL (
    SELECT cycle_label, opens_at, deadline_at, renewal_deadline_at, deadline_source, deadline_verified_at, renewal_cycle_days, is_rolling
    FROM deadlines d_inner
    WHERE d_inner.opportunity_id = o.id AND d_inner.is_current_cycle = TRUE
    ORDER BY d_inner.created_at DESC
    LIMIT 1
) d ON TRUE
WHERE o.verification_status <> 'rejected'
  AND o.archived_duplicate_of IS NULL;

-- 2. Expand eligibility_assessments for full 12-criterion explainable storage & student ownership
ALTER TABLE eligibility_assessments
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(user_id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS satisfied_conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS unmet_conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS unverified_conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS missing_documents JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS application_period_status TEXT NOT NULL DEFAULT 'rolling_or_unconfirmed',
    ADD COLUMN IF NOT EXISTS official_source JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS explanation_text TEXT,
    ADD COLUMN IF NOT EXISTS profile_snapshot_hash TEXT,
    ADD COLUMN IF NOT EXISTS reassessment_reason TEXT,
    ADD COLUMN IF NOT EXISTS match_score NUMERIC(5,2) NOT NULL DEFAULT 0;

-- 3. Create immutable eligibility_match_history table for profile-change reassessments & auditability
CREATE TABLE IF NOT EXISTS eligibility_match_history (
    history_id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_subject_id           UUID NOT NULL,
    user_id                   UUID REFERENCES users(user_id) ON DELETE CASCADE,
    opportunity_id            UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    previous_status           TEXT,
    new_status                TEXT NOT NULL CHECK (new_status IN (
        'eligible', 'possibly_eligible', 'more_information_required', 'not_eligible'
    )),
    trigger_event             TEXT NOT NULL DEFAULT 'manual_evaluation',
    satisfied_conditions      JSONB NOT NULL DEFAULT '[]'::jsonb,
    unmet_conditions          JSONB NOT NULL DEFAULT '[]'::jsonb,
    unverified_conditions     JSONB NOT NULL DEFAULT '[]'::jsonb,
    missing_documents         JSONB NOT NULL DEFAULT '[]'::jsonb,
    application_period_status TEXT NOT NULL DEFAULT 'rolling_or_unconfirmed',
    official_source           JSONB NOT NULL DEFAULT '{}'::jsonb,
    profile_snapshot_hash     TEXT,
    assessed_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_elig_history_subject_time
    ON eligibility_match_history (sync_subject_id, assessed_at DESC);

CREATE INDEX IF NOT EXISTS idx_elig_history_subject_opp
    ON eligibility_match_history (sync_subject_id, opportunity_id, assessed_at DESC);

-- 4. Enable Row Level Security & owner isolation across both tables + preserve view SELECT grants
ALTER TABLE eligibility_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE eligibility_match_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_elig_assess_owner_isolation ON eligibility_assessments;
CREATE POLICY p_elig_assess_owner_isolation ON eligibility_assessments
    FOR ALL
    USING (ananta_owns_subject(sync_subject_id, user_id))
    WITH CHECK (ananta_owns_subject(sync_subject_id, user_id));

DROP POLICY IF EXISTS p_elig_history_owner_isolation ON eligibility_match_history;
CREATE POLICY p_elig_history_owner_isolation ON eligibility_match_history
    FOR ALL
    USING (ananta_owns_subject(sync_subject_id, user_id))
    WITH CHECK (ananta_owns_subject(sync_subject_id, user_id));

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        GRANT SELECT ON v_verified_opportunities_public TO anon;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        GRANT SELECT ON v_verified_opportunities_public TO authenticated;
        GRANT SELECT, INSERT, UPDATE, DELETE ON eligibility_assessments, eligibility_match_history TO authenticated;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ananta_anon') THEN
        GRANT SELECT ON v_verified_opportunities_public TO ananta_anon;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ananta_authenticated') THEN
        GRANT SELECT ON v_verified_opportunities_public TO ananta_authenticated;
        GRANT SELECT, INSERT, UPDATE, DELETE ON eligibility_assessments, eligibility_match_history TO ananta_authenticated;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ananta_service_role') THEN
        GRANT ALL PRIVILEGES ON v_verified_opportunities_public, eligibility_assessments, eligibility_match_history TO ananta_service_role;
    END IF;
END $$;
