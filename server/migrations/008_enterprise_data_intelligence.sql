-- ANANTA AI — Phase 8 Enterprise Data Intelligence & Comprehensive Scholarship Database
-- Strictly preserves existing tables, curated baseline, and zero-PII boundaries.

-- 1. Extend opportunities with academic year, structured application status, scholarship sub-category & completeness metrics
ALTER TABLE opportunities
    ADD COLUMN IF NOT EXISTS academic_year TEXT NOT NULL DEFAULT '2025-26',
    ADD COLUMN IF NOT EXISTS application_status TEXT NOT NULL DEFAULT 'verify_portal'
        CHECK (application_status IN (
            'open', 'closing_soon', 'rolling', 'verify_portal', 'closed', 'expired', 'information_incomplete'
        )),
    ADD COLUMN IF NOT EXISTS scholarship_sub_category TEXT,
    ADD COLUMN IF NOT EXISTS data_completeness_score NUMERIC(5,2) NOT NULL DEFAULT 100.0,
    ADD COLUMN IF NOT EXISTS source_snapshot_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_opportunities_enterprise_facets
    ON opportunities (verification_status, application_status, academic_year, scholarship_sub_category);

-- 2. Extend opportunity_sources with safe retry & snapshot failure telemetry
ALTER TABLE opportunity_sources
    ADD COLUMN IF NOT EXISTS last_error_details TEXT,
    ADD COLUMN IF NOT EXISTS consecutive_failures INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_snapshot_hash TEXT;

-- 3. Normalized Scholarship Benefits
CREATE TABLE IF NOT EXISTS scholarship_benefits (
    benefit_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    opportunity_id     UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    benefit_type       TEXT NOT NULL CHECK (benefit_type IN (
        'tuition_fee', 'maintenance_stipend', 'book_grant', 'disability_allowance',
        'research_fellowship', 'hostel_food_allowance', 'overseas_grant', 'comprehensive'
    )),
    amount_min_inr     BIGINT CHECK (amount_min_inr IS NULL OR amount_min_inr >= 0),
    amount_max_inr     BIGINT CHECK (amount_max_inr IS NULL OR amount_max_inr >= 0),
    frequency          TEXT NOT NULL DEFAULT 'annual' CHECK (frequency IN ('monthly', 'annual', 'one_time', 'semester', 'variable')),
    disbursement_mode  TEXT NOT NULL DEFAULT 'dbt_aadhaar_seeded',
    notes              TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (opportunity_id, benefit_type)
);

CREATE INDEX IF NOT EXISTS idx_scholarship_benefits_opp ON scholarship_benefits (opportunity_id);

-- 4. CSV Dataset Imports Registry & Provenance
CREATE TABLE IF NOT EXISTS dataset_imports (
    import_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    file_name            TEXT NOT NULL,
    file_hash            TEXT NOT NULL,
    detected_schema_type TEXT NOT NULL CHECK (detected_schema_type IN (
        'district_year_matrix_stats',
        'municipal_scheme_disbursement',
        'rajya_sabha_statistics',
        'opportunity_catalog_csv',
        'non_scholarship_dataset',
        'unknown'
    )),
    classification       TEXT NOT NULL CHECK (classification IN (
        'historical_statistics',
        'live_opportunities',
        'mixed_stats_and_scheme_refs',
        'duplicate_dataset',
        'rejected_non_scholarship'
    )),
    source_id            TEXT REFERENCES opportunity_sources(source_id),
    detected_columns     JSONB NOT NULL DEFAULT '[]',
    field_mapping        JSONB NOT NULL DEFAULT '{}',
    total_rows           INTEGER NOT NULL DEFAULT 0,
    inserted_rows        INTEGER NOT NULL DEFAULT 0,
    updated_rows         INTEGER NOT NULL DEFAULT 0,
    duplicate_rows       INTEGER NOT NULL DEFAULT 0,
    historical_stat_rows INTEGER NOT NULL DEFAULT 0,
    quarantined_rows     INTEGER NOT NULL DEFAULT 0,
    incomplete_rows      INTEGER NOT NULL DEFAULT 0,
    status               TEXT NOT NULL CHECK (status IN ('succeeded', 'partial_incomplete', 'duplicate_skipped', 'rejected_non_scholarship', 'failed')),
    import_report        JSONB NOT NULL DEFAULT '{}',
    imported_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dataset_imports_hash ON dataset_imports (file_hash);
CREATE INDEX IF NOT EXISTS idx_dataset_imports_time ON dataset_imports (imported_at DESC);

-- 5. Historical CSV Statistics (Strictly separated from live `opportunities`)
CREATE TABLE IF NOT EXISTS historical_csv_statistics (
    record_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    import_id            UUID NOT NULL REFERENCES dataset_imports(import_id) ON DELETE CASCADE,
    source_id            TEXT REFERENCES opportunity_sources(source_id),
    classification       TEXT NOT NULL DEFAULT 'historical_education_statistics'
                         CHECK (classification = 'historical_education_statistics'),
    dataset_name         TEXT NOT NULL,
    file_name            TEXT NOT NULL,
    metric_category      TEXT NOT NULL,
    state_name           TEXT,
    district_name        TEXT,
    academic_year        TEXT,
    level_or_scheme      TEXT NOT NULL,
    beneficiaries_count  BIGINT CHECK (beneficiaries_count IS NULL OR beneficiaries_count >= 0),
    amount_value         NUMERIC(18, 2) CHECK (amount_value IS NULL OR amount_value >= 0),
    amount_unit          TEXT,
    is_summary_row       BOOLEAN NOT NULL DEFAULT FALSE,
    row_hash             TEXT NOT NULL UNIQUE,
    raw_row              JSONB NOT NULL,
    imported_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hist_csv_stats_dataset_year
    ON historical_csv_statistics (dataset_name, academic_year);

-- 6. Source Snapshot Verification History (Phase 6 Refresh Audit)
CREATE TABLE IF NOT EXISTS source_snapshots (
    snapshot_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_id        TEXT NOT NULL REFERENCES opportunity_sources(source_id) ON DELETE CASCADE,
    snapshot_hash    TEXT,
    http_status      INTEGER,
    accessible       BOOLEAN NOT NULL DEFAULT FALSE,
    detected_changes JSONB NOT NULL DEFAULT '[]',
    error_message    TEXT,
    checked_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_source_snapshots_src_time ON source_snapshots (source_id, checked_at DESC);

-- 7. Deterministic Eligibility Match Cache (Zero PII)
CREATE TABLE IF NOT EXISTS user_opportunity_matches (
    match_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_subject_id    UUID NOT NULL,
    opportunity_id     UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    eligibility_status TEXT NOT NULL CHECK (eligibility_status IN (
        'eligible', 'possibly_eligible', 'more_info_required', 'not_eligible'
    )),
    match_score        NUMERIC(5,2) NOT NULL DEFAULT 0,
    reasons            JSONB NOT NULL DEFAULT '[]',
    missing_fields     JSONB NOT NULL DEFAULT '[]',
    missing_documents  JSONB NOT NULL DEFAULT '[]',
    evaluated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (sync_subject_id, opportunity_id)
);

CREATE INDEX IF NOT EXISTS idx_user_opp_matches_subject ON user_opportunity_matches (sync_subject_id, evaluated_at DESC);

-- 8. Data Quality Monitoring Issues (Agent 10)
CREATE TABLE IF NOT EXISTS data_quality_issues (
    issue_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_type TEXT NOT NULL CHECK (entity_type IN ('opportunity', 'source', 'csv_import')),
    entity_id   TEXT NOT NULL,
    severity    TEXT NOT NULL CHECK (severity IN ('critical', 'warning', 'info')),
    issue_code  TEXT NOT NULL,
    description TEXT NOT NULL,
    resolved    BOOLEAN NOT NULL DEFAULT FALSE,
    detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ,
    UNIQUE (entity_type, entity_id, issue_code)
);

CREATE INDEX IF NOT EXISTS idx_dq_issues_open ON data_quality_issues (resolved, severity, detected_at DESC);

-- 9. Compatibility Relational Views over authoritative tables (zero data duplication)
CREATE OR REPLACE VIEW scholarships AS
SELECT * FROM opportunities WHERE category IN ('scholarship', 'private_scholarship');

CREATE OR REPLACE VIEW government_schemes AS
SELECT * FROM opportunities WHERE category IN ('government_scheme', 'agricultural_scheme', 'financial_assistance', 'business_grant');

CREATE OR REPLACE VIEW application_deadlines AS
SELECT * FROM deadlines;

CREATE OR REPLACE VIEW official_sources AS
SELECT * FROM opportunity_sources;

CREATE OR REPLACE VIEW source_verification_history AS
SELECT * FROM verification_history;

CREATE OR REPLACE VIEW application_tracking AS
SELECT * FROM user_applications;

-- 10. Refresh Public Grounded Discovery View with new enterprise columns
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
    o.scholarship_sub_category,
    o.academic_year,
    o.application_status,
    o.data_completeness_score,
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
    o.last_url_check_at,
    o.last_url_http_status,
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

-- 11. Seed Expanded Official Source Registry (Strict official portals & authorized foundations)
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
    'msje_india',
    'Ministry of Social Justice and Empowerment (Govt of India)',
    'https://socialjustice.gov.in',
    ARRAY['socialjustice.gov.in', 'scholarships.gov.in', 'nosmsje.gov.in', 'pmyasasvi.dosje.gov.in'],
    'government_scheme_portal',
    'manual_document',
    'Official MSJE Post-Matric, Top Class, National Fellowship (NFSC), PM-YASASVI & National Overseas Scholarship (NOS) guidelines via NSP / MSJE portals.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'tribal_affairs_india',
    'Ministry of Tribal Affairs (Govt of India)',
    'https://tribal.nic.in',
    ARRAY['tribal.nic.in', 'scholarships.gov.in'],
    'government_scheme_portal',
    'manual_document',
    'Official ST Post-Matric and Top Class Education guidelines administered on NSP / state tribal portals.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'minority_affairs_india',
    'Ministry of Minority Affairs (Govt of India)',
    'https://www.minorityaffairs.gov.in',
    ARRAY['www.minorityaffairs.gov.in', 'scholarships.gov.in'],
    'government_scheme_portal',
    'manual_document',
    'Official Pre-Matric, Post-Matric & Merit-cum-Means Minority scholarship notifications via NSP.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'depwd_india',
    'Department of Empowerment of Persons with Disabilities (DEPwD)',
    'https://depwd.gov.in',
    ARRAY['depwd.gov.in', 'scholarships.gov.in', 'swavlambancard.gov.in'],
    'government_scheme_portal',
    'manual_document',
    'Official Pre-Matric, Post-Matric & Top Class Scholarship for Students with Disabilities via NSP with UDID verification.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'dst_inspire',
    'Department of Science & Technology (INSPIRE Program)',
    'https://online-inspire.gov.in',
    ARRAY['online-inspire.gov.in', 'dst.gov.in'],
    'government_scheme_portal',
    'manual_document',
    'Official DST INSPIRE Scholarship for Higher Education (SHE) and Research Fellowship portal.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'karnataka_ssp',
    'Karnataka State Scholarship Portal & Backward Classes Welfare Dept (SSP / Vidyasiri)',
    'https://ssp.postmatric.karnataka.gov.in',
    ARRAY['ssp.postmatric.karnataka.gov.in', 'bcwd.karnataka.gov.in', 'karnataka.gov.in'],
    'state_portal',
    'manual_document',
    'Official Karnataka Post-Matric and Vidyasiri food & accommodation assistance portal; backed by OGD district statistics.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'mahadbt_maharashtra',
    'MahaDBT Portal (Government of Maharashtra)',
    'https://mahadbt.maharashtra.gov.in',
    ARRAY['mahadbt.maharashtra.gov.in', 'maharashtra.gov.in'],
    'state_portal',
    'manual_document',
    'Official Maharashtra Direct Benefit Transfer scholarship portal; no unauthorized scraping.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'navi_mumbai_mc',
    'Navi Mumbai Municipal Corporation (Education & Welfare OGD)',
    'https://www.nmmc.gov.in',
    ARRAY['www.nmmc.gov.in', 'data.gov.in'],
    'state_portal',
    'manual_document',
    'Official NMMC municipal student welfare disbursement records published via Open Government Data.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'cbse_india',
    'Central Board of Secondary Education (CBSE)',
    'https://www.cbse.gov.in',
    ARRAY['www.cbse.gov.in'],
    'scholarship_portal',
    'manual_document',
    'Official CBSE Single Girl Child Merit Scholarship circulars.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'sbi_foundation',
    'SBI Foundation (SBIF Asha Scholarship)',
    'https://www.sbifoundation.in',
    ARRAY['www.sbifoundation.in', 'www.sbiashascholarship.org'],
    'nonprofit_verified',
    'manual_document',
    'Official SBI Foundation philanthropic scholarship program guidelines.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'hdfc_parivartan',
    'HDFC Bank Parivartan CSR Education Program',
    'https://www.hdfcbank.com',
    ARRAY['www.hdfcbank.com', 'www.buddy4study.com'],
    'nonprofit_verified',
    'manual_document',
    'Official HDFC Bank Parivartan Educational Crisis Scholarship Support (ECSS) CSR notices.',
    NOW(),
    'manual',
    'manual_only',
    10
)
ON CONFLICT (source_id) DO NOTHING;
