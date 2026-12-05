-- ANANTA AI — Phase 1 PostgreSQL 16+ Schema Migration
-- Strictly separates verified opportunity catalog, provenance, and source registry
-- from client-local encrypted PII / OPFS personal documents.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Track applied SQL migrations
CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1. Opportunity Sources (Trusted Source Registry)
CREATE TABLE IF NOT EXISTS opportunity_sources (
    source_id                   TEXT PRIMARY KEY,
    organisation_name           TEXT NOT NULL,
    official_url                TEXT NOT NULL CHECK (official_url ~ '^https://'),
    allowed_domains             TEXT[] NOT NULL DEFAULT '{}',
    source_category             TEXT NOT NULL CHECK (source_category IN (
        'scholarship_portal', 'government_scheme_portal', 'open_government_data',
        'employment_portal', 'state_portal', 'university_institutional', 'nonprofit_verified'
    )),
    access_method               TEXT NOT NULL CHECK (access_method IN (
        'api', 'permitted_web_extraction', 'feed', 'manual_document'
    )),
    access_permission_and_terms TEXT NOT NULL,
    permission_verified_at      TIMESTAMPTZ,
    update_frequency            TEXT NOT NULL,
    last_successful_sync        TIMESTAMPTZ,
    source_reliability_status   TEXT NOT NULL DEFAULT 'paused_terms_review' CHECK (source_reliability_status IN (
        'trusted_active', 'degraded', 'paused_terms_review', 'manual_only', 'blocked_or_deprecated'
    )),
    rate_limit_rpm              INTEGER NOT NULL DEFAULT 30 CHECK (rate_limit_rpm > 0),
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Opportunities (Authoritative Catalog — Zero sample_fixture records)
CREATE TABLE IF NOT EXISTS opportunities (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    external_source_key         TEXT NOT NULL,
    source_id                   TEXT NOT NULL REFERENCES opportunity_sources(source_id),
    title                       TEXT NOT NULL,
    simple_title                JSONB,
    provider                    TEXT NOT NULL,
    sector                      TEXT NOT NULL CHECK (sector IN ('government', 'private', 'nonprofit')),
    category                    TEXT NOT NULL CHECK (category IN (
        'scholarship', 'government_scheme', 'private_scholarship', 'job',
        'internship', 'skill_development', 'business_grant', 'entrepreneurship',
        'agricultural_scheme', 'financial_assistance', 'training_program', 'other_verified'
    )),
    region_code                 TEXT NOT NULL,
    geographic_scope_type       TEXT NOT NULL CHECK (geographic_scope_type IN (
        'national', 'state', 'district', 'institutional', 'global'
    )),
    geographic_scope            JSONB,
    target_roles                TEXT[] NOT NULL DEFAULT '{}',
    eligible_groups             TEXT[] NOT NULL DEFAULT '{}',
    who_can_apply               JSONB NOT NULL,
    summary                     TEXT NOT NULL,
    simple_summary              JSONB,
    benefit_summary             TEXT NOT NULL,
    benefit_amount_text         TEXT,
    canonical_source_url        TEXT NOT NULL CHECK (canonical_source_url ~ '^https://'),
    verification_status         TEXT NOT NULL DEFAULT 'awaiting_verification' CHECK (verification_status IN (
        'officially_verified', 'awaiting_verification', 'expired', 'rejected'
    )),
    last_verified_at            TIMESTAMPTZ,
    last_url_check_at           TIMESTAMPTZ,
    last_url_http_status        INTEGER,
    steps                       JSONB NOT NULL DEFAULT '[]',
    simple_steps                JSONB NOT NULL DEFAULT '[]',
    common_questions            JSONB NOT NULL DEFAULT '[]',
    provenance                  JSONB NOT NULL,
    dedupe_fingerprint          TEXT NOT NULL,
    content_hash                TEXT NOT NULL,
    search_tsv                  TSVECTOR GENERATED ALWAYS AS (
        to_tsvector('english',
            coalesce(title, '') || ' ' ||
            coalesce(simple_title->>'en', '') || ' ' ||
            coalesce(provider, '') || ' ' ||
            coalesce(who_can_apply->>'en', '') || ' ' ||
            coalesce(summary, '')
        )
    ) STORED,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (source_id, external_source_key)
);

CREATE INDEX IF NOT EXISTS idx_opportunities_search_tsv ON opportunities USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS idx_opportunities_title_trgm ON opportunities USING GIN (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_opportunities_filter ON opportunities (verification_status, category, region_code);
CREATE INDEX IF NOT EXISTS idx_opportunities_dedupe ON opportunities (dedupe_fingerprint);

-- 3. Eligibility Rules
CREATE TABLE IF NOT EXISTS eligibility_rules (
    rule_id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    opportunity_id              UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    rule_version                INTEGER NOT NULL DEFAULT 1,
    is_active                   BOOLEAN NOT NULL DEFAULT TRUE,
    predicate_json              JSONB NOT NULL,
    min_age                     INTEGER,
    max_age                     INTEGER,
    max_annual_income_inr       BIGINT,
    education_levels            TEXT[] NOT NULL DEFAULT '{}',
    allowed_region_codes        TEXT[] NOT NULL DEFAULT '{}',
    rule_source_citation        TEXT NOT NULL,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_eligibility_active ON eligibility_rules (opportunity_id) WHERE is_active = TRUE;

-- 4. Required Documents
CREATE TABLE IF NOT EXISTS required_documents (
    req_doc_id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    opportunity_id              UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    doc_type                    TEXT NOT NULL,
    label                       TEXT NOT NULL,
    mandatory                   BOOLEAN NOT NULL DEFAULT TRUE,
    validity_window_days        INTEGER CHECK (validity_window_days IS NULL OR validity_window_days > 0),
    issuing_authority           TEXT,
    notes                       TEXT,
    sort_order                  INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_req_docs_opp ON required_documents (opportunity_id);

-- 5. Deadlines
CREATE TABLE IF NOT EXISTS deadlines (
    deadline_id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    opportunity_id              UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    cycle_label                 TEXT NOT NULL,
    opens_at                    TIMESTAMPTZ,
    deadline_at                 TIMESTAMPTZ,
    renewal_cycle_days          INTEGER CHECK (renewal_cycle_days IS NULL OR renewal_cycle_days > 0),
    is_rolling                  BOOLEAN NOT NULL DEFAULT FALSE,
    is_current_cycle            BOOLEAN NOT NULL DEFAULT TRUE,
    source_notice_url           TEXT CHECK (source_notice_url IS NULL OR source_notice_url ~ '^https://'),
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (opens_at IS NULL OR deadline_at IS NULL OR opens_at <= deadline_at)
);

CREATE INDEX IF NOT EXISTS idx_deadlines_active ON deadlines (deadline_at) WHERE is_current_cycle = TRUE;

-- 6. Verification History (Immutable Audit Trail)
CREATE TABLE IF NOT EXISTS verification_history (
    verification_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    opportunity_id              UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    previous_status             TEXT,
    new_status                  TEXT NOT NULL CHECK (new_status IN (
        'officially_verified', 'awaiting_verification', 'expired', 'rejected'
    )),
    actor_type                  TEXT NOT NULL CHECK (actor_type IN ('human_reviewer', 'automated_link_check', 'deadline_sweeper', 'ingestion_pipeline')),
    actor_id                    TEXT NOT NULL,
    evidence_url                TEXT NOT NULL CHECK (evidence_url ~ '^https://'),
    content_hash_at_review      TEXT NOT NULL,
    notes                       TEXT,
    verified_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_verification_opp_time ON verification_history (opportunity_id, verified_at DESC);

-- 7. Source Synchronization Logs
CREATE TABLE IF NOT EXISTS source_sync_logs (
    sync_id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_id                   TEXT NOT NULL REFERENCES opportunity_sources(source_id),
    started_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at                 TIMESTAMPTZ,
    sync_status                 TEXT NOT NULL CHECK (sync_status IN (
        'running', 'succeeded', 'partial_quarantined', 'failed', 'skipped_compliance_gate'
    )),
    records_fetched             INTEGER NOT NULL DEFAULT 0,
    records_inserted            INTEGER NOT NULL DEFAULT 0,
    records_updated             INTEGER NOT NULL DEFAULT 0,
    records_quarantined         INTEGER NOT NULL DEFAULT 0,
    http_status                 INTEGER,
    error_summary               TEXT
);

CREATE INDEX IF NOT EXISTS idx_sync_logs_source_time ON source_sync_logs (source_id, started_at DESC);

-- 8. Saved Opportunities (Optional Consented Pseudonymous Sync Only)
CREATE TABLE IF NOT EXISTS saved_opportunities (
    sync_subject_id             UUID NOT NULL,
    opportunity_id              UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    saved_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    client_updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (sync_subject_id, opportunity_id)
);

-- 9. User Applications (Optional Consented Pseudonymous Sync Only — Lifecycle stages aligned with frontend)
CREATE TABLE IF NOT EXISTS user_applications (
    application_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_subject_id             UUID NOT NULL,
    opportunity_id              UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    stage                       TEXT NOT NULL CHECK (stage IN (
        'discovered', 'eligibility_evaluated', 'document_gap_check',
        'gathering_documents', 'ready_to_apply', 'in_progress', 'submitted',
        'outcome_pending', 'awarded_or_active', 'rejected_or_archived', 'renewal_watch'
    )),
    cycle_label                 TEXT,
    applied_at                  TIMESTAMPTZ,
    next_action_due_at          TIMESTAMPTZ,
    client_updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (sync_subject_id, opportunity_id)
);

-- 10. ANANTA CORE Audit Events (Zero PII stored)
CREATE TABLE IF NOT EXISTS core_audit_events (
    audit_id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    trace_id                    TEXT NOT NULL,
    route                       TEXT NOT NULL,
    agent_name                  TEXT NOT NULL,
    provider_id                 TEXT NOT NULL,
    execution_mode              TEXT NOT NULL CHECK (execution_mode IN ('deterministic_local', 'ai_model', 'degraded_deterministic')),
    fallback_used               BOOLEAN NOT NULL DEFAULT FALSE,
    result_count                INTEGER NOT NULL DEFAULT 0,
    latency_ms                  INTEGER NOT NULL DEFAULT 0,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Public Read-Only Grounded Discovery View (excludes rejected drafts)
CREATE OR REPLACE VIEW v_verified_opportunities_public AS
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
