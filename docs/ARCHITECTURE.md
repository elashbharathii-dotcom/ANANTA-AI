# ANANTA AI — Technical Architecture

## 1. Architectural Principles

1. **Deterministic Truth, AI Explanation**: Official scholarship facts, deadlines, and 12-criterion eligibility decisions reside deterministically in PostgreSQL (`opportunities`, `deadlines`, `eligibility_rules`, `eligibilityEngine.ts`). Google Gemini strictly explains, compares, translates, and drafts within guardrails without overriding official verdicts.
2. **Defense-in-Depth Security**: All `47/47` tables in `public` enable PostgreSQL Row Level Security (`58` policies). Authenticated student routes enforce bearer verification, `no-store` cache headers, rate limits, and `assertNoCredentialFields()`.
3. **Resilient Dual Storage**: Local-first encrypted Dexie/OPFS vault on client + server Private Document Vault supporting Supabase Storage private buckets (`public = false`) with local private vault fallback.
4. **Honest Submission Separation**: Never fabricates third-party portal submissions (`MockAuthorizedScholarshipApi` strictly reserved for test suites; Guided Official Portals require student-entered acknowledgement receipts).

## 2. System Component Layers

```mermaid
flowchart LR
    subgraph Client["Frontend SPA (React 19 + Vite)"]
        Dash["Dashboard & Discover UI"]
        AuthUI["Auth & 6-Step Onboarding"]
        VaultUI["Private Document Vault UI"]
        AppUI["8-Step Application Modal & 9-Status Tracker"]
        NotifUI["Notifications & Continuity Hub"]
        Dexie["Encrypted Dexie + OPFS Vault"]
    end

    subgraph Server["Backend API (Fastify 5)"]
        Auth["AuthService (Google OAuth + JWT)"]
        Catalog["Opportunity & Ingestion Repositories"]
        Elig["Deterministic Eligibility Engine"]
        Gemini["Unified GeminiProvider + 8 Agents"]
        DocSvc["DocumentVaultRepository + Malware Scanner"]
        AppRepo["ApplicationRepository + Execution Adapters"]
        NotifEng["Stage9NotificationAndContinuityEngine"]
    end

    subgraph Infra["External & Storage Infrastructure"]
        PG[("PostgreSQL / PGlite (001-027 Migrations)")]
        Supa["Supabase Auth & Private Storage"]
        GenAI["Google Gemini 3.5 Flash Lite / 3.8 Live (v1beta)"]
    end

    Client --> Server
    Server --> PG
    Auth --> Supa
    DocSvc --> Supa
    Gemini --> GenAI
```

## 3. Core Database Subsystems (`001`–`027`)

- **Core Identity & Student Data**: `users`, `revoked_tokens`, `student_profiles`, `student_education_details`, `student_family_details`, `student_document_metadata`, `document_upload_history`.
- **Opportunity & Ingestion Registry**: `official_sources`, `opportunity_sources`, `opportunities`, `deadlines`, `eligibility_rules`, `required_documents`, `scholarship_benefits`, `source_sync_logs`, `verification_history`, `data_quality_issues`, `duplicate_resolution_logs`.
- **Application & Continuity State**: `saved_opportunities`, `user_applications`, `application_checklists`, `application_status_history`, `application_prep_events`, `eligibility_assessments`, `eligibility_match_history`, `recently_viewed_opportunities`, `chat_sessions`, `chat_messages`.
- **Notifications, Security & Audit**: `notification_preferences`, `in_app_notifications`, `scheduled_notification_events`, `notification_delivery_logs`, `gemini_agent_audit_logs`, `core_audit_events`, `data_retention_policies`.
