-- ANANTA AI — Phase 9 Continuity Architecture, Normalized Entities & Historical Baseline
-- Extends existing PostgreSQL/PGlite database without duplicating catalogs or leaking PII.

-- 1. Extend opportunities with rich Phase 1 metadata
ALTER TABLE opportunities
    ADD COLUMN IF NOT EXISTS department TEXT,
    ADD COLUMN IF NOT EXISTS notification_url TEXT CHECK (notification_url IS NULL OR notification_url ~ '^https://'),
    ADD COLUMN IF NOT EXISTS min_family_income_inr BIGINT CHECK (min_family_income_inr IS NULL OR min_family_income_inr >= 0),
    ADD COLUMN IF NOT EXISTS payment_frequency TEXT NOT NULL DEFAULT 'annual'
        CHECK (payment_frequency IN ('monthly', 'annual', 'semester', 'one_time', 'variable')),
    ADD COLUMN IF NOT EXISTS renewal_conditions TEXT,
    ADD COLUMN IF NOT EXISTS domicile_required BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS disability_percent_min INTEGER
        CHECK (disability_percent_min IS NULL OR (disability_percent_min >= 0 AND disability_percent_min <= 100));

-- 2. Refresh public discovery view with Phase 1 columns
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

-- 3. Phase 2 Official Sources: Ministry of Education, University Scholarship Pages, ICMR & ONGC Foundation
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
    'education_gov_in',
    'Ministry of Education (Department of Higher Education & SE&L)',
    'https://www.education.gov.in',
    ARRAY['www.education.gov.in', 'education.gov.in', 'scholarships.gov.in'],
    'government_scheme_portal',
    'manual_document',
    'Official Ministry of Education circulars & PM-USP scholarship guidelines.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'university_scholarship_pages',
    'Official Central & State University Scholarship Portals',
    'https://www.ugc.gov.in',
    ARRAY['www.ugc.gov.in', 'scholarships.gov.in', 'du.ac.in', 'annauniv.edu', 'iitm.ac.in'],
    'university_institutional',
    'manual_document',
    'Curated exclusively from official institutional PDF notifications and statutory merit-cum-means circulars.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'icmr_india',
    'Indian Council of Medical Research (ICMR)',
    'https://www.icmr.gov.in',
    ARRAY['www.icmr.gov.in', 'sts.icmr.org.in'],
    'government_scheme_portal',
    'manual_document',
    'Official ICMR Short Term Studentship (STS) for undergraduate medical & dental research.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'ongc_foundation',
    'ONGC Foundation (Public Sector CSR Scholarship Program)',
    'https://ongcscholar.org',
    ARRAY['ongcscholar.org', 'www.ongcindia.com'],
    'nonprofit_verified',
    'manual_document',
    'Official ONGC Foundation scholarship portal for Engineering, MBBS, MBA & Geology/Geophysics students.',
    NOW(),
    'manual',
    'manual_only',
    10
)
ON CONFLICT (source_id) DO NOTHING;

-- 4. Phase 4 Normalized Entities (StudentProfiles, EligibilityAssessments, ApplicationChecklists, AgentActivities)
CREATE TABLE IF NOT EXISTS student_profiles (
    profile_id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_subject_id             UUID NOT NULL UNIQUE,
    user_id                     UUID REFERENCES users(user_id) ON DELETE SET NULL,
    age                         INTEGER CHECK (age IS NULL OR (age >= 5 AND age <= 100)),
    state_code                  TEXT,
    domicile_state              TEXT,
    annual_household_income_inr BIGINT CHECK (annual_household_income_inr IS NULL OR annual_household_income_inr >= 0),
    education_level             TEXT,
    course_type                 TEXT,
    institution_name            TEXT,
    social_category             TEXT,
    gender                      TEXT,
    academic_score_percent      NUMERIC(5,2) CHECK (academic_score_percent IS NULL OR (academic_score_percent >= 0 AND academic_score_percent <= 100)),
    disability_status           BOOLEAN,
    disability_percent          INTEGER CHECK (disability_percent IS NULL OR (disability_percent >= 0 AND disability_percent <= 100)),
    consent_granted             BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS eligibility_assessments (
    assessment_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_subject_id          UUID NOT NULL,
    opportunity_id           UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    eligibility_status       TEXT NOT NULL CHECK (eligibility_status IN (
        'eligible', 'possibly_eligible', 'more_information_required', 'not_eligible'
    )),
    reasons                  JSONB NOT NULL DEFAULT '[]',
    missing_fields           JSONB NOT NULL DEFAULT '[]',
    required_documents       JSONB NOT NULL DEFAULT '[]',
    official_application_url TEXT,
    assessed_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (sync_subject_id, opportunity_id)
);

CREATE INDEX IF NOT EXISTS idx_elig_assess_subject ON eligibility_assessments (sync_subject_id, assessed_at DESC);

CREATE TABLE IF NOT EXISTS application_checklists (
    checklist_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_subject_id   UUID NOT NULL,
    opportunity_id    UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    checklist_items   JSONB NOT NULL DEFAULT '[]',
    user_authorized   BOOLEAN NOT NULL DEFAULT FALSE,
    authorized_at     TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (sync_subject_id, opportunity_id)
);

CREATE TABLE IF NOT EXISTS agent_activities (
    activity_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_name            TEXT NOT NULL,
    capability            TEXT NOT NULL,
    sync_subject_id       UUID,
    opportunity_id        UUID REFERENCES opportunities(id) ON DELETE SET NULL,
    input_summary         JSONB NOT NULL DEFAULT '{}',
    outcome_summary       JSONB NOT NULL DEFAULT '{}',
    user_authorized       BOOLEAN NOT NULL DEFAULT FALSE,
    blocked_by_auth_guard BOOLEAN NOT NULL DEFAULT FALSE,
    status                TEXT NOT NULL CHECK (status IN ('completed', 'blocked', 'failed')),
    latency_ms            INTEGER NOT NULL DEFAULT 0,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_activities_time ON agent_activities (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_activities_cap ON agent_activities (capability, created_at DESC);

-- 5. Compatibility Relational Views aligned with Phase 4 Entities
CREATE OR REPLACE VIEW users_view AS SELECT * FROM users;
CREATE OR REPLACE VIEW student_profiles_view AS SELECT * FROM student_profiles;
CREATE OR REPLACE VIEW scholarship_eligibility_rules AS SELECT * FROM eligibility_rules;
CREATE OR REPLACE VIEW scholarship_documents AS SELECT * FROM required_documents;
CREATE OR REPLACE VIEW data_sources AS SELECT * FROM opportunity_sources;
CREATE OR REPLACE VIEW data_source_sync_logs AS SELECT * FROM source_sync_logs;
CREATE OR REPLACE VIEW historical_statistics AS
SELECT
    stat_id AS id,
    source_id,
    resource_id AS dataset_ref,
    dataset_title,
    financial_year,
    scheme_name,
    degree_beneficiaries,
    degree_amount_crore,
    diploma_beneficiaries,
    diploma_amount_crore,
    retrieved_at
FROM education_statistics;

