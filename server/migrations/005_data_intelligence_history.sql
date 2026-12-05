-- ANANTA AI — Data Intelligence Import History, Rejected Record Audit & Schema Enrichment

ALTER TABLE education_statistics
    ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'open_government_data',
    ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'officially_verified'
        CHECK (verification_status IN ('officially_verified', 'awaiting_verification', 'discrepancy_flagged'));

ALTER TABLE dataset_sync_status
    ADD COLUMN IF NOT EXISTS records_updated INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS next_scheduled_sync TIMESTAMPTZ;

UPDATE dataset_sync_status
SET next_scheduled_sync = COALESCE(next_scheduled_sync, NOW() + INTERVAL '12 hours')
WHERE resource_id = 'a689cec4-0da9-4af1-bf3d-928837bdf640';

CREATE TABLE IF NOT EXISTS dataset_import_history (
    import_id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    resource_id              TEXT NOT NULL REFERENCES dataset_sync_status(resource_id) ON DELETE CASCADE,
    started_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at              TIMESTAMPTZ,
    sync_status              TEXT NOT NULL CHECK (
        sync_status IN ('running', 'succeeded', 'partial_rejected', 'failed')
    ),
    http_status              INTEGER,
    total_records_retrieved  INTEGER NOT NULL DEFAULT 0,
    records_inserted         INTEGER NOT NULL DEFAULT 0,
    records_updated          INTEGER NOT NULL DEFAULT 0,
    duplicate_records        INTEGER NOT NULL DEFAULT 0,
    rejected_records         INTEGER NOT NULL DEFAULT 0,
    rejected_details         JSONB NOT NULL DEFAULT '[]',
    reference_discrepancies  JSONB NOT NULL DEFAULT '[]',
    error_details            TEXT
);

CREATE INDEX IF NOT EXISTS idx_import_history_res_time
    ON dataset_import_history (resource_id, started_at DESC);
