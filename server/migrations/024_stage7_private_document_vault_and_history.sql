-- ANANTA AI 2.0 — Migration 024: Stage 7 Secure Student Document Vault & History
-- Safe, non-destructive, idempotent across Supabase PostgreSQL 15/16+ and local PGlite.

-- 1. Expand student_document_metadata for private Supabase Storage references, malware scan & retention
ALTER TABLE student_document_metadata
    ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT 'Student Document',
    ADD COLUMN IF NOT EXISTS original_file_name TEXT,
    ADD COLUMN IF NOT EXISTS storage_bucket TEXT NOT NULL DEFAULT 'student-private-documents',
    ADD COLUMN IF NOT EXISTS storage_object_path TEXT,
    ADD COLUMN IF NOT EXISTS storage_backend TEXT NOT NULL DEFAULT 'local_private_vault',
    ADD COLUMN IF NOT EXISTS sha256_checksum TEXT,
    ADD COLUMN IF NOT EXISTS malware_scan_status TEXT NOT NULL DEFAULT 'clean',
    ADD COLUMN IF NOT EXISTS malware_scan_engine TEXT,
    ADD COLUMN IF NOT EXISTS malware_scanned_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS category_group TEXT NOT NULL DEFAULT 'general',
    ADD COLUMN IF NOT EXISTS extraction_verified_by_ai BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS retention_until TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS guardian_consent_verified BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS replaced_by_doc_id UUID;

CREATE INDEX IF NOT EXISTS idx_student_doc_meta_active
    ON student_document_metadata (sync_subject_id, deleted_at, updated_at DESC);

-- 2. Immutable Upload & Access Audit History (zero sensitive binary or raw PII logged)
CREATE TABLE IF NOT EXISTS document_upload_history (
    history_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    doc_id               UUID,
    sync_subject_id      UUID NOT NULL,
    user_id              UUID REFERENCES users(user_id) ON DELETE CASCADE,
    event_type           TEXT NOT NULL CHECK (event_type IN (
        'uploaded', 'replaced', 'metadata_extracted', 'metadata_confirmed',
        'signed_download_issued', 'downloaded', 'deleted', 'malware_blocked'
    )),
    doc_type             TEXT NOT NULL,
    file_name_sanitized  TEXT,
    byte_size            INTEGER,
    scan_status          TEXT,
    storage_backend      TEXT,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_doc_upload_history_subject
    ON document_upload_history (sync_subject_id, created_at DESC);

-- 3. Enable strict Row Level Security & owner isolation on document_upload_history
ALTER TABLE document_upload_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_doc_upload_history_owner_isolation ON document_upload_history;
CREATE POLICY p_doc_upload_history_owner_isolation ON document_upload_history
    FOR ALL
    USING (ananta_owns_subject(sync_subject_id, user_id))
    WITH CHECK (ananta_owns_subject(sync_subject_id, user_id));

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON document_upload_history TO authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ananta_authenticated') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON document_upload_history TO ananta_authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ananta_service_role') THEN
        GRANT ALL PRIVILEGES ON document_upload_history TO ananta_service_role;
    END IF;
END $$;
