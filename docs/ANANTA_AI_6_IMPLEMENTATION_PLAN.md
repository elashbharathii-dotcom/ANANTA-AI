# ANANTA AI 6.0 — Implementation Plan

This plan sequences fixes for every verified gap identified in [`docs/ANANTA_AI_6_AUDIT.md`](./ANANTA_AI_6_AUDIT.md) without breaking existing ANANTA AI 1.0–5.0 functionality, tests, or schema integrity. Remaining detailed objectives from Section 2+ of the ANANTA AI 6.0 specification will be incorporated upon user confirmation.

---

## Workstream 1 — Security & Authorization Hardening (`A6-01`)
1. Add explicit production auth enforcement configuration in `server/src/config/env.ts` & `server/src/app.ts` (`REQUIRE_SESSION_AUTH` / strict `NODE_ENV === 'production'` guard on `resolveOwnedSubject()`), requiring verified bearer sessions on private student routes (`profile`, `applications`, `vault`, `notifications`, `continuity`) in production while retaining local test/anonymous compatibility only where explicitly configured.
2. Add regression security tests verifying unauthenticated subject-header access is rejected when session auth enforcement is enabled, and student-A/student-B isolation passes under both Bearer and RLS contexts.

## Workstream 2 — Client/Server Eligibility Engine Parity (`A6-02`)
1. Align `src/engine/eligibility.ts` with `server/src/engine/eligibilityEngine.ts`:
   - Replace the truncated 12-state `allowedRegionsFor('IN')` list with dynamic `IN` / `IN-*` handling (supporting all 28 Indian States & 8 Union Territories + `IN-TS` <-> `IN-TG` alias normalization).
   - Mirror `verificationStatus === 'awaiting_verification'` (`eligibility_cannot_be_verified`), open-gender pass-through, open-category pass-through, institution checks, and All-India non-domicile (`domicileRequired: false`) handling cleanly so offline React evaluation matches backend PostgreSQL/Fastify decisions.
2. Add Vitest parity tests comparing client and server evaluator outputs for students across non-12-list states (e.g., `IN-AS`, `IN-OR`, `IN-BR`, `IN-JH`) and unverified schemes.

## Workstream 3 — Unified Document Vault Synchronization (`A6-03`)
1. Wire authenticated client uploads (`App.tsx` / `ScholarshipApplicationModal.tsx` / `DocumentVaultPanel.tsx`) so documents encrypted/indexed locally also synchronize metadata/private storage status cleanly with `/api/v1/documents/vault/upload` (when logged in and Vault consent is granted), surfacing real cloud/local sync status without exposing private files.

## Workstream 4 — Production Cleanliness & Sample Fixture Isolation (`A6-04`, `A6-07`)
1. Guard `"Run Hackathon Sample Demo"` in `UniversalIntelligenceWorkspace.tsx` and offline `sample_fixture` fallbacks behind explicit development / offline-fallback indicators so live authenticated users never see sample demo triggers mixed with official schemes.
2. Update `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, and `docs/SETUP.md` to reference sequential migrations `001`–`029` consistently.

## Workstream 5 — Build Performance & Operational Resilience (`A6-05`, `A6-06`)
1. Introduce route-level `React.lazy()` + `<Suspense>` boundaries in `src/App.tsx` and/or `vite.config.ts` chunk splitting (`vendor`, `dexie`, `ui-icons`) to bring the initial JS chunk below Vite's `500 kB` threshold.
2. Document / enforce clean PGlite lockfile handling & shutdown hooks (`server/src/index.ts`) so disk `.data/pglite` flushes cleanly on `SIGINT`/`SIGTERM`.

## Workstream 6 — End-to-End Verification Gate
1. After all edits: run `npm.cmd --prefix server run typecheck`, `npx.cmd tsc --noEmit`, `npm.cmd test`, `npm.cmd --prefix server test`, and `npm.cmd run build`, plus re-run security and parity assertions cleanly.
