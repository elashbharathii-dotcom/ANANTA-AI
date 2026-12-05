-- ANANTA AI — Universal Gemini Intelligence Engine Persistence & Audit Schema
-- Stores consented session metadata, structured multimodal understanding,
-- 8-agent execution trace logs, tool execution audits, and user-confirmed actions.

CREATE TABLE IF NOT EXISTS universal_sessions (
    session_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_subject_id     UUID NOT NULL,
    detected_intent     TEXT NOT NULL,
    detected_domain     TEXT NOT NULL,
    user_goal           TEXT NOT NULL,
    gemini_used         BOOLEAN NOT NULL DEFAULT FALSE,
    gemini_model        TEXT,
    confidence          NUMERIC(4,3) NOT NULL DEFAULT 0.000,
    requires_confirmation BOOLEAN NOT NULL DEFAULT TRUE,
    document_consent    BOOLEAN NOT NULL DEFAULT FALSE,
    ai_consent          BOOLEAN NOT NULL DEFAULT FALSE,
    persist_consent     BOOLEAN NOT NULL DEFAULT FALSE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_universal_sessions_subject
    ON universal_sessions (sync_subject_id, created_at DESC);

CREATE TABLE IF NOT EXISTS universal_requests (
    request_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id          UUID NOT NULL REFERENCES universal_sessions(session_id) ON DELETE CASCADE,
    input_summary       TEXT NOT NULL,
    has_text            BOOLEAN NOT NULL DEFAULT FALSE,
    has_voice           BOOLEAN NOT NULL DEFAULT FALSE,
    file_metadata       JSONB NOT NULL DEFAULT '[]'::jsonb,
    language            TEXT NOT NULL DEFAULT 'en',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS universal_extractions (
    extraction_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id          UUID NOT NULL REFERENCES universal_sessions(session_id) ON DELETE CASCADE,
    structured_output   JSONB NOT NULL,
    explicit_facts      JSONB NOT NULL DEFAULT '[]'::jsonb,
    ai_interpretations  JSONB NOT NULL DEFAULT '[]'::jsonb,
    unverified_items    JSONB NOT NULL DEFAULT '[]'::jsonb,
    missing_items       JSONB NOT NULL DEFAULT '[]'::jsonb,
    source_references   JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS universal_agent_tasks (
    task_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id          UUID NOT NULL REFERENCES universal_sessions(session_id) ON DELETE CASCADE,
    agent_name          TEXT NOT NULL,
    stage_order         INTEGER NOT NULL,
    status              TEXT NOT NULL CHECK (status IN ('pending', 'running', 'completed', 'blocked', 'failed')),
    summary             TEXT NOT NULL,
    output_payload      JSONB NOT NULL DEFAULT '{}'::jsonb,
    duration_ms         INTEGER NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_universal_agent_tasks_session
    ON universal_agent_tasks (session_id, stage_order ASC);

CREATE TABLE IF NOT EXISTS universal_tool_executions (
    execution_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id          UUID NOT NULL REFERENCES universal_sessions(session_id) ON DELETE CASCADE,
    tool_name           TEXT NOT NULL,
    sanitized_args      JSONB NOT NULL DEFAULT '{}'::jsonb,
    confirmation_required BOOLEAN NOT NULL DEFAULT FALSE,
    user_confirmed      BOOLEAN NOT NULL DEFAULT FALSE,
    execution_status    TEXT NOT NULL CHECK (execution_status IN ('executed', 'awaiting_confirmation', 'denied', 'failed')),
    result_payload      JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS universal_execution_logs (
    log_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    trace_id            TEXT NOT NULL,
    provider            TEXT NOT NULL,
    model_name          TEXT NOT NULL,
    operation           TEXT NOT NULL,
    status              TEXT NOT NULL CHECK (status IN ('ok', 'error', 'not_configured', 'timeout')),
    prompt_tokens       INTEGER,
    output_tokens       INTEGER,
    latency_ms          INTEGER NOT NULL DEFAULT 0,
    error_code          TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
