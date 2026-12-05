-- ANANTA AI — Historical Education Statistics & Data Intelligence Centre
-- Strictly segregated from `opportunities` so historical statistical reports
-- are never misclassified as active scholarship opportunities.

CREATE TABLE IF NOT EXISTS education_statistics (
    stat_id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_id                TEXT NOT NULL REFERENCES opportunity_sources(source_id),
    resource_id              TEXT NOT NULL,
    classification           TEXT NOT NULL DEFAULT 'historical_education_statistics'
                             CHECK (classification = 'historical_education_statistics'),
    dataset_title            TEXT NOT NULL,
    publisher                TEXT NOT NULL,
    official_dataset_url     TEXT NOT NULL CHECK (official_dataset_url ~ '^https://'),
    original_source_doc      TEXT NOT NULL,
    original_source_doc_url  TEXT CHECK (original_source_doc_url IS NULL OR original_source_doc_url ~ '^https://'),
    publication_date         TEXT,
    financial_year           TEXT NOT NULL CHECK (financial_year ~ '^\d{4}-\d{2}$'),
    scheme_name              TEXT NOT NULL,
    degree_beneficiaries     INTEGER NOT NULL CHECK (degree_beneficiaries >= 0),
    degree_amount_crore      NUMERIC(12, 2) NOT NULL CHECK (degree_amount_crore >= 0),
    diploma_beneficiaries    INTEGER NOT NULL CHECK (diploma_beneficiaries >= 0),
    diploma_amount_crore     NUMERIC(12, 2) NOT NULL CHECK (diploma_amount_crore >= 0),
    retrieved_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    content_hash             TEXT NOT NULL,
    raw_record               JSONB NOT NULL,
    UNIQUE (resource_id, financial_year)
);

CREATE INDEX IF NOT EXISTS idx_edu_stats_resource_year
    ON education_statistics (resource_id, financial_year ASC);

CREATE TABLE IF NOT EXISTS dataset_sync_status (
    resource_id              TEXT PRIMARY KEY,
    source_id                TEXT NOT NULL REFERENCES opportunity_sources(source_id),
    dataset_title            TEXT NOT NULL,
    classification           TEXT NOT NULL DEFAULT 'historical_education_statistics',
    official_dataset_url     TEXT NOT NULL CHECK (official_dataset_url ~ '^https://'),
    original_source_doc      TEXT NOT NULL,
    connection_status        TEXT NOT NULL DEFAULT 'not_configured' CHECK (
        connection_status IN (
            'not_configured', 'connected', 'auth_error',
            'invalid_resource', 'rate_limited', 'error'
        )
    ),
    last_tested_at           TIMESTAMPTZ,
    last_successful_sync     TIMESTAMPTZ,
    last_http_status         INTEGER,
    total_records_retrieved  INTEGER NOT NULL DEFAULT 0,
    records_inserted         INTEGER NOT NULL DEFAULT 0,
    duplicate_records        INTEGER NOT NULL DEFAULT 0,
    rejected_records         INTEGER NOT NULL DEFAULT 0,
    last_error_details       TEXT,
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO dataset_sync_status (
    resource_id,
    source_id,
    dataset_title,
    classification,
    official_dataset_url,
    original_source_doc,
    connection_status
) VALUES (
    'a689cec4-0da9-4af1-bf3d-928837bdf640',
    'data_gov_in',
    'Year-wise Number of Beneficiaries and Amount Released in Respect of the AICTE Pragati Scholarship Scheme (Degree) for Girl Students from 2021-22 to 2023-24',
    'historical_education_statistics',
    'https://www.data.gov.in/resource/year-wise-number-beneficiaries-and-amount-released-respect-aicte-pragati-scholarship',
    'Rajya Sabha Unstarred Question No. 3577, answered 2 April 2025.',
    'not_configured'
)
ON CONFLICT (resource_id) DO NOTHING;
