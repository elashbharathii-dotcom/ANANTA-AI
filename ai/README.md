# AI & Gemini Intelligence Platform (`ANANTA AI`)

ANANTA AI integrates **Google Gemini (`@google/genai`, `gemini-3.5-flash-lite`, plus Live API `gemini-3.8-live` over `v1beta`)** through a single unified backend provider with deterministic safety guardrails.

## Core Architecture
- **Unified Provider & Security Guardrails**: [`../server/src/gemini/geminiProvider.ts`](../server/src/gemini/geminiProvider.ts) (`detectAndSanitizePromptInjection`, PII scrubbing, rate telemetry, audit logs in `gemini_agent_audit_logs`)
- **8 Specialized Agents (`Stage6GeminiAgentHub`)**: [`../server/src/gemini/stage6SpecializedAgents.ts`](../server/src/gemini/stage6SpecializedAgents.ts)
  1. `scholarship_research` — Grounded scheme discovery
  2. `government_scheme` — Central & State welfare scheme intelligence
  3. `private_scholarship` — Foundation & CSR scholarship guidance
  4. `eligibility_explanation` — Explains deterministic rule outcomes (cannot override them)
  5. `student_guidance` — Personalized multilingual academic guidance (`en` / `ta`)
  6. `document_analysis` — Consent-gated document metadata extraction & checklists (`extractionVerifiedByAi: false` until student confirms)
  7. `application_preparation` — Personal statement drafts, form pre-fill & missing-info detection
  8. `deadline_monitoring` — Official closing-soon & upcoming window reporting
- **Deterministic Eligibility Rule Engine**: [`../server/src/engine/eligibilityEngine.ts`](../server/src/engine/eligibilityEngine.ts)
- **Verified Catalog Datasets & Seeders**: [`../server/src/seed/`](../server/src/seed/) and [`../server/src/ingestion/connectors/dataGovInConnector.ts`](../server/src/ingestion/connectors/dataGovInConnector.ts)

## Non-Negotiable AI Safety Guarantees
1. **Gemini Never Overrides Eligibility**: Official `eligible` / `possibly_eligible` / `more_information_required` / `not_eligible` verdicts come strictly from deterministic rules backed by DB predicates and official source citations.
2. **Never Invents Deadlines or Award Amounts**: Missing dates render honestly as *"Verify official portal"* / unconfirmed cycles.
3. **Consent & Credential Isolation**: Prompt-injection inputs are neutralized, sensitive Aadhaar/PAN/phone strings are scrubbed, and portal passwords/OTPs are never accepted or stored.
