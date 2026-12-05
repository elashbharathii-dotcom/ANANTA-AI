-- ANANTA AI 2.0 Migration: Structured Scholarship Filters, Auth/RBAC, Notifications & Consented Chat
-- Preserves existing schema and keeps curated scholarships strictly separate from historical education statistics.

ALTER TABLE opportunities
    ADD COLUMN IF NOT EXISTS award_amount_min_inr BIGINT,
    ADD COLUMN IF NOT EXISTS award_amount_max_inr BIGINT,
    ADD COLUMN IF NOT EXISTS max_family_income_inr BIGINT,
    ADD COLUMN IF NOT EXISTS min_marks_percent NUMERIC(5,2),
    ADD COLUMN IF NOT EXISTS allowed_genders TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS allowed_categories TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS course_types TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS education_levels TEXT[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_opportunities_structured_filters
    ON opportunities (sector, max_family_income_inr, award_amount_max_inr);

-- Refresh public grounded view with structured scholarship attributes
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
    o.award_amount_min_inr,
    o.award_amount_max_inr,
    o.max_family_income_inr,
    o.min_marks_percent,
    o.allowed_genders,
    o.allowed_categories,
    o.course_types,
    o.education_levels,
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

-- Additional official curated portal source entries (manual_document / guided_portal; zero unauthorized scraping)
INSERT INTO opportunity_sources (
    source_id,
    organisation_name,
    official_url,
    allowed_domains,
    source_category,
    access_method,
    access_permission_and_terms,
    permission_verified_at,
    update_frequency,
    source_reliability_status,
    rate_limit_rpm
) VALUES
(
    'aicte_india',
    'All India Council for Technical Education (AICTE)',
    'https://www.aicte-india.org',
    ARRAY['www.aicte-india.org', 'scholarships.gov.in'],
    'scholarship_portal',
    'manual_document',
    'Official AICTE Pragati/Saksham/Swanath guidelines administered via National Scholarship Portal (scholarships.gov.in); no automated scraping.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'tn_pudhumai_penn',
    'Department of Social Welfare & Women Empowerment, Govt of Tamil Nadu',
    'https://penkalvi.tn.gov.in',
    ARRAY['penkalvi.tn.gov.in', 'www.tn.gov.in'],
    'state_portal',
    'manual_document',
    'Official Tamil Nadu Moovalur Ramamirtham Ammaiyar Higher Education Assurance (Pudhumai Penn) portal; institutional verification required.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'reliance_foundation',
    'Reliance Foundation Scholarships',
    'https://scholarships.reliancefoundation.org',
    ARRAY['scholarships.reliancefoundation.org', 'www.reliancefoundation.org'],
    'nonprofit_verified',
    'manual_document',
    'Official verified private philanthropic scholarship portal; direct online application on reliancefoundation.org with Aptitude Test.',
    NOW(),
    'manual',
    'manual_only',
    10
)
ON CONFLICT (source_id) DO NOTHING;

UPDATE opportunity_sources
SET allowed_domains = array_append(allowed_domains, 'scholarships.gov.in')
WHERE source_id = 'ugc_aicte_institutional'
  AND NOT ('scholarships.gov.in' = ANY(allowed_domains));

-- User Accounts & Role-Based Access Control
CREATE TABLE IF NOT EXISTS users (
    user_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email           TEXT NOT NULL UNIQUE,
    display_name    TEXT NOT NULL,
    password_hash   TEXT NOT NULL,
    role            TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin')),
    sync_subject_id UUID NOT NULL DEFAULT gen_random_uuid(),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_login_at   TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);

CREATE TABLE IF NOT EXISTS revoked_tokens (
    token_jti       TEXT PRIMARY KEY,
    expires_at      TIMESTAMPTZ NOT NULL,
    revoked_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Notification Preferences & Deduplicated In-App Notifications
CREATE TABLE IF NOT EXISTS notification_preferences (
    sync_subject_id             UUID PRIMARY KEY,
    deadline_alerts             BOOLEAN NOT NULL DEFAULT TRUE,
    new_match_alerts            BOOLEAN NOT NULL DEFAULT TRUE,
    missing_doc_alerts          BOOLEAN NOT NULL DEFAULT TRUE,
    application_status_alerts   BOOLEAN NOT NULL DEFAULT TRUE,
    saved_reminder_alerts       BOOLEAN NOT NULL DEFAULT TRUE,
    email_digest_enabled        BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS in_app_notifications (
    notification_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_subject_id     UUID NOT NULL,
    notification_type   TEXT NOT NULL CHECK (notification_type IN (
        'deadline_alert', 'new_match', 'missing_document', 'application_status', 'saved_reminder', 'system'
    )),
    title               TEXT NOT NULL,
    message             TEXT NOT NULL,
    opportunity_id      UUID REFERENCES opportunities(id) ON DELETE CASCADE,
    action_url          TEXT,
    dedupe_key          TEXT NOT NULL,
    is_read             BOOLEAN NOT NULL DEFAULT FALSE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (sync_subject_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_in_app_notifications_subject
    ON in_app_notifications (sync_subject_id, is_read, created_at DESC);

-- Consent-Gated Conversational Chat History (Scrubbed of raw Aadhaar / secret tokens)
CREATE TABLE IF NOT EXISTS chat_sessions (
    session_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_subject_id UUID NOT NULL,
    title           TEXT NOT NULL DEFAULT 'ANANTA AI Assistant',
    consent_granted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_messages (
    message_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id      UUID NOT NULL REFERENCES chat_sessions(session_id) ON DELETE CASCADE,
    role            TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content         TEXT NOT NULL,
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_session_time
    ON chat_messages (session_id, created_at ASC);
