# ANANTA AI — Technical Explanation of Google Gemini Integration

**SDK:** `@google/genai` (server-side only — API key never exposed to client bundle)  
**Primary Model:** `gemini-3.5-flash-lite`  
**Live Audio / Realtime Model:** `gemini-3.8-live` (`v1beta`)  
**Core Files:** [geminiProvider.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/gemini/geminiProvider.ts), [aiProvider.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/core/aiProvider.ts), [geminiService.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/gemini/geminiService.ts), [stage6SpecializedAgents.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/gemini/stage6SpecializedAgents.ts), [universalOrchestrator.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/gemini/universalOrchestrator.ts), [toolRegistry.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/gemini/toolRegistry.ts).

---

## 1. Why Deterministic Rules + Google Gemini Are Combined

Indian scholarships fail students when pure LLM chatbots hallucinate deadlines or eligibility ("LLM guesswork"), and pure keyword filters fail when students ask messy multilingual questions or upload scanned certificates. ANANTA AI separates **truth** from **synthesis**:

1. **Authoritative Truth Layer (`PostgreSQL` + `eligibilityEngine.ts`)**: Stores `535` catalog records (`529` officially verified with HTTPS provenance) and evaluates 12 exact criteria deterministically. Gemini **never** invents schemes, awards, URLs, or portal submission confirmations.
2. **Google Gemini Intelligence Layer (`GeminiProvider`)**: Bridges human ambiguity to structured action:
   - **Natural-Language Discovery Parsing (`GeminiDiscoveryProvider`)**: Converts queries like *"I am studying B.Tech in Tamil Nadu with 1.8L family income"* via structured JSON schema (`GEMINI_DISCOVERY_RESPONSE_SCHEMA`) into strict catalog filters (`keywords`, `categories`, `regionCode`, `deadlineFilter`).
   - **Bilingual Conversational Assistant & Specialized Agents (`POST /api/v1/assistant/chat`, `/api/v1/gemini/research`, `/eligibility-explain`, `/compare`, `/assist`)**: Explains why deterministic rules matched or failed, compares 2–4 schemes side-by-side, and drafts editable application essays/SOPs/personal statements in English & Tamil.
   - **Universal Multimodal Orchestrator & SSE Streaming (`POST /api/v1/universal/process/stream`)**: Coordinates 8 specialized agents across PDF/DOCX/TXT/image uploads + voice transcripts across 6 citizen navigation domains (`education_scholarships`, `government_welfare`, `public_services`, `accessibility_assistance`, `emergency_navigation`, `healthcare_navigation`) with `13` confirmation-gated tools.
   - **Consent-Gated Document Extraction (`POST /api/v1/documents/extract-metadata`)**: Extracts certificate fields strictly after explicit student consent and requires student confirmation (`POST /api/v1/documents/confirm-metadata`) before saving profile updates.

---

## 2. Safety, Privacy, Error Recovery & Honesty Guarantees

1. **Zero-PII Egress (`scrubFreeTextPii` / `scrubSensitiveIdentifiers`):** Emails, phone numbers, Aadhaar-length numeric identifiers, and PAN strings are scrubbed prior to Gemini API calls.
2. **Prompt-Injection Guardrail (`detectAndSanitizePromptInjection`):** Detects and neutralizes instruction overrides, system-prompt exfiltration, credential requests (`GEMINI_API_KEY`, `AUTH_SECRET`), eligibility bypass, and unconfirmed auto-submission prompts (`blockedByGuardrail: true`, `geminiUsed: false`).
3. **Structured Schemas & Rate Limits:** All structured outputs validate against Zod / `@google/genai` `Type.OBJECT` response schemas, and AI endpoints enforce per-route `@fastify/rate-limit` quotas (`20–30 req/min`).
4. **Honest Degraded Fallback (`degraded_deterministic`):** When Gemini is unconfigured, times out (`GEMINI_TIMEOUT`), or hits quota limits (`HTTP 429 RESOURCE_EXHAUSTED`), ANANTA AI explicitly sets `geminiUsed: false`, `fallbackUsed: true`, `executionMode: 'degraded_deterministic'`, and returns safe deterministic guidance—never masquerading fallback output as AI-generated (`geminiResilienceAndSecurity.test.ts`).
5. **Credential Sanitization:** `sanitizeGeminiErrorMessage` strips `key=...`, `AIza...`, and `AQ....` substrings from errors and diagnostic telemetry.
