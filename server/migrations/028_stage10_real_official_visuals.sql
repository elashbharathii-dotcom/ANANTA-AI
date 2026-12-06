-- ANANTA AI 3.0 — Migration 028: Official Organization Logos & Scheme Visual Metadata
-- Safe, non-destructive, idempotent across Supabase PostgreSQL 15/16+ and local PGlite.

ALTER TABLE opportunities
    ADD COLUMN IF NOT EXISTS official_logo_url TEXT CHECK (
        official_logo_url IS NULL OR official_logo_url ~ '^https://'
    ),
    ADD COLUMN IF NOT EXISTS official_scheme_image_url TEXT CHECK (
        official_scheme_image_url IS NULL OR official_scheme_image_url ~ '^https://'
    );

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
    o.official_logo_url,
    o.official_scheme_image_url,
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

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        GRANT SELECT ON v_verified_opportunities_public TO anon;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        GRANT SELECT ON v_verified_opportunities_public TO authenticated;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        GRANT ALL PRIVILEGES ON v_verified_opportunities_public TO service_role;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ananta_anon') THEN
        GRANT SELECT ON v_verified_opportunities_public TO ananta_anon;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ananta_authenticated') THEN
        GRANT SELECT ON v_verified_opportunities_public TO ananta_authenticated;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ananta_service_role') THEN
        GRANT ALL PRIVILEGES ON v_verified_opportunities_public TO ananta_service_role;
    END IF;
END $$;
