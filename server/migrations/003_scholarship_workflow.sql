-- ANANTA AI — Phase 3 Migration: Scholarship Auto-Application & Tracking Workflow
-- Extends existing PostgreSQL/PGlite tables cleanly without duplicating infrastructure.

-- Allow both 'training_programme' (client schema) and legacy 'training_program'
ALTER TABLE opportunities DROP CONSTRAINT IF EXISTS opportunities_category_check;
ALTER TABLE opportunities
    ADD CONSTRAINT opportunities_category_check CHECK (category IN (
        'scholarship', 'government_scheme', 'private_scholarship', 'job',
        'internship', 'skill_development', 'business_grant', 'entrepreneurship',
        'agricultural_scheme', 'financial_assistance', 'training_programme', 'training_program',
        'other_verified'
    ));

ALTER TABLE opportunities
    ADD COLUMN IF NOT EXISTS application_url TEXT CHECK (application_url IS NULL OR application_url ~ '^https://'),
    ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS integration_mode TEXT NOT NULL DEFAULT 'guided_portal' CHECK (
        integration_mode IN ('official_api', 'authorised_portal', 'guided_portal')
    ),
    ADD COLUMN IF NOT EXISTS application_schema JSONB;

-- Extend user_applications for official receipt & verification lifecycle tracking
ALTER TABLE user_applications
    ADD COLUMN IF NOT EXISTS scheme_id TEXT,
    ADD COLUMN IF NOT EXISTS receipt_reference TEXT,
    ADD COLUMN IF NOT EXISTS portal_name TEXT,
    ADD COLUMN IF NOT EXISTS portal_status TEXT NOT NULL DEFAULT 'drafting' CHECK (
        portal_status IN (
            'drafting', 'awaiting_final_confirmation', 'submitted',
            'missing_documents', 'defective_application',
            'institute_verification', 'department_verification',
            'approved', 'rejected', 'renewal_due', 'submission_failed'
        )
    ),
    ADD COLUMN IF NOT EXISTS verification_notes TEXT,
    ADD COLUMN IF NOT EXISTS next_action_date TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS renewal_date TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_applications_idempotency
    ON user_applications (idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- Zero-PII operational telemetry for Admin Dashboard metrics (Phase 10)
CREATE TABLE IF NOT EXISTS application_prep_events (
    event_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_subject_id     TEXT NOT NULL, -- pseudonymous device/session subject token
    opportunity_id      UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    event_type          TEXT NOT NULL CHECK (event_type IN (
        'notification_shown', 'notification_dismissed', 'consent_granted',
        'consent_revoked', 'draft_prepared', 'final_confirmation_pending',
        'submission_succeeded', 'submission_failed', 'receipt_recorded'
    )),
    integration_mode    TEXT CHECK (integration_mode IN ('official_api', 'authorised_portal', 'guided_portal')),
    error_code          TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_prep_events_opp_type
    ON application_prep_events (opportunity_id, event_type, created_at DESC);

-- Recreate public grounded view including application_url, published_at, integration_mode & application_schema
DROP VIEW IF EXISTS v_verified_opportunities_public;
CREATE VIEW v_verified_opportunities_public AS
SELECT
    o.id,
    o.external_source_key,
    o.source_id,
    o.title,
    o.simple_title,
    o.provider,
    o.sector,
    o.category,
    o.region_code,
    o.geographic_scope_type,
    o.geographic_scope,
    o.target_roles,
    o.eligible_groups,
    o.who_can_apply,
    o.summary,
    o.simple_summary,
    o.benefit_summary,
    o.benefit_amount_text,
    o.canonical_source_url,
    COALESCE(o.application_url, o.canonical_source_url) AS application_url,
    o.published_at,
    o.integration_mode,
    o.application_schema,
    o.verification_status,
    o.last_verified_at,
    o.steps,
    o.simple_steps,
    o.common_questions,
    o.provenance,
    o.search_tsv,
    s.organisation_name AS source_organisation_name,
    s.source_reliability_status,
    er.predicate_json AS eligibility_predicate,
    d.cycle_label,
    d.opens_at,
    d.deadline_at,
    d.renewal_cycle_days,
    d.is_rolling
FROM opportunities o
JOIN opportunity_sources s ON s.source_id = o.source_id
LEFT JOIN LATERAL (
    SELECT predicate_json
    FROM eligibility_rules er_inner
    WHERE er_inner.opportunity_id = o.id AND er_inner.is_active = TRUE
    ORDER BY er_inner.rule_version DESC
    LIMIT 1
) er ON TRUE
LEFT JOIN LATERAL (
    SELECT cycle_label, opens_at, deadline_at, renewal_cycle_days, is_rolling
    FROM deadlines d_inner
    WHERE d_inner.opportunity_id = o.id AND d_inner.is_current_cycle = TRUE
    ORDER BY d_inner.created_at DESC
    LIMIT 1
) d ON TRUE
WHERE o.verification_status <> 'rejected';
