# ANANTA AI 6.0 — Complete Engineering & Security Project Audit

- **Audit Date**: 2026-12-06
- **Baseline Audited**: ANANTA AI 1.0–5.0 (`main` branch working tree)
- **Verified Suite Baseline Prior to 6.0 Changes (`task-5578`)**:
  - Backend TypeScript (`npm.cmd --prefix server run typecheck`): `0` errors (`exit 0`)
  - Frontend TypeScript (`npx.cmd tsc --noEmit`): `0` errors (`exit 0`)
  - Frontend Tests (`npm.cmd test`): **`25 passed (25)`** files, **`51 passed (51)`** tests (`24.91s`)
  - Backend Tests (`npm.cmd --prefix server test`): **`27 passed (27)`** files, **`85 passed | 2 skipped (87)`** tests (`109.59s`)
  - Production Bundle (`npm.cmd run build`): Built `dist/` in `6.54s` (single JS chunk `1,003.42 kB` raw / `265.90 kB` gzipped)

---

## 1. Inspected Repository Subsystems & Documentation

### 1.1 Documentation Reviewed
- `README.md`, `CHANGELOG.md`, `database/README.md`, `ai/README.md`
- `docs/PROJECT_AUDIT.md`, `docs/PROJECT_PROGRESS.md`, `docs/TESTING.md`, `docs/SETUP.md`, `docs/ARCHITECTURE.md`, `docs/API.md`, `docs/DEPLOYMENT.md`, `docs/ROADMAP.md`
- **Documentation Drift Found**: `README.md`, `CHANGELOG.md`, `database/README.md`, `docs/TESTING.md`, `docs/PROJECT_PROGRESS.md`, and `docs/PROJECT_AUDIT.md` accurately reflect Migrations `001`–`029` and current `25/51` + `27/85` test counts, whereas `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, and `docs/SETUP.md` still reference `001–027`.

### 1.2 Existing Functionality Across ANANTA AI 1.0–5.0
1. **Frontend SPA (`src/`)**: React 19 + TypeScript 5.7 + Tailwind CSS v4 + Vite 6 + Dexie + Web Crypto AES-GCM / OPFS client vault. Includes 13 routed views (`Discover`, `Dashboard`, `Radar`, `Detail Page`, `Universal Workspace`, `Vault`, `Tracker / Continuity Hub`, `Onboarding`, `AI Chat`, `Notifications`, `Admin`, `Data Intelligence`, `Help`).
2. **Backend API (`server/src/`)**: Fastify 5 + `@fastify/helmet` + `@fastify/cors` + `@fastify/rate-limit` + `pg` / `@electric-sql/pglite` (`pg_trgm`) + `pg-boss` (interval fallback locally).
3. **Database Schema (`server/migrations/001`–`029`)**: `47 / 47` tables in `public` with Row Level Security enabled (`58` policies), consolidated in `server/.data/supabase_full_schema.sql`.
4. **Catalog & Ingestion (`server/src/seed/`, `server/src/ingestion/`)**: `538` national/state/private/nonprofit records (`532` verified), SSRF domain-allowlisted source adapters (`NspSourceAdapter`, `TnEdistrictSourceAdapter`, `TnPudhumaiAdapter`, `AicteSourceAdapter`, `UgcSourceAdapter`, `EducationMinistryAdapter`, `MySchemeSourceAdapter`, `MsjeSourceAdapter`, `TribalAffairsAdapter`, `MahaDbtAdapter`, `OdishaStateAdapter`, `KeralaEGrantzAdapter`, `GujaratMysyAdapter`, `DstInspireAdapter`), `data.gov.in` historical statistics connector, and `live` / `cached` / `expired` / `unverified` freshness classification.
5. **Deterministic Eligibility (`server/src/engine/eligibilityEngine.ts`)**: 12-dimension evaluator producing `eligible`, `possibly_eligible`, `more_information_required`, `not_eligible`, and `eligibility_cannot_be_verified` with reassessment match history.
6. **AI Intelligence (`server/src/gemini/`, `server/src/agents/autonomousScholarshipAgent.ts`)**: Unified `GeminiProvider` + 8 specialized agents (`Stage6GeminiAgentHub`), prompt-injection sanitization, Aadhaar/PAN/phone redaction, and 5-intent natural-language discovery/prep/docs/walkthrough routing.
7. **Application Workflow & Evidence (`ScholarshipApplicationModal.tsx`, `ContinuityHub.tsx`, `applicationRepository.ts`)**: Concrete PM-USP CSSS (`scholarships.gov.in`) schema & walkthrough, consent-gated draft preparation, inline document checklist & Vault upload, mandatory accuracy/declaration gates, credential non-storage guard (`SECURITY_CREDENTIAL_STORAGE_BLOCKED`), confirmation-guarded submission evidence (`Submitted — student confirmed` vs `Submitted — integration verified` & `Under review — officially confirmed`), and 10 status labels.

---

## 2. Specific Technical Findings, Risks & Inconsistencies

| ID | Category | Severity | Exact File & Line(s) | Observed Finding |
|---|---|---|---|---|
| **A6-01** | **Security / Authorization** | **High** | `server/src/app.ts:1403-1433` | `resolveOwnedSubject()` allows unauthenticated callers (`user === null`) to read/write private student routes (`/api/v1/student/profile`, `/api/v1/applications`, `/api/v1/documents/vault`, `/api/v1/notifications`) using a raw UUID passed via `x-sync-subject-id` or `?syncSubjectId=`. On public hosting, knowing or guessing a `syncSubjectId` bypasses bearer session authentication unless bearer-only mode is enforced when user accounts are active. |
| **A6-02** | **Duplicated / Divergent Logic** | **High** | `src/engine/eligibility.ts:185-194` vs `server/src/engine/eligibilityEngine.ts:446-479` | Client-side `allowedRegionsFor('IN')` hardcodes only **12** Indian state codes (`IN`, `IN-TN`, `IN-KA`, `IN-KL`, `IN-MH`, `IN-AP`, `IN-TS`, `IN-DL`, `IN-UP`, `IN-WB`, `IN-GJ`, `IN-RJ`), falsely marking students in `IN-AS`, `IN-BR`, `IN-OR`, `IN-PB`, `IN-JH`, UTs, etc. ineligible on offline/client evaluation of national (`IN`) schemes. Client engine also lacks `eligibility_cannot_be_verified`, `institutionType`/`institutionName`, and open-gender (`['female', 'male', 'other']`) bypass parity. |
| **A6-03** | **Local vs Cloud Document Vault Split** | **Medium** | `src/App.tsx:753-770`, `src/ui/DocumentVaultPanel.tsx`, `server/src/app.ts:3081+` | Client Document Upload (`storeDocumentInVault`) stores encrypted binaries in local Dexie/OPFS, while `POST /api/v1/documents/vault/upload` manages Supabase private bucket storage (`student-private-documents`) + malware scan. Authenticated multi-device students need automatic/explicit metadata & private bucket synchronization so continuity checklists and mobile logins see consistent documents. |
| **A6-04** | **Mock / Sample / Demo Surfaces in Production UI** | **Medium** | `src/domain/seed.ts:399-964`, `src/ui/UniversalIntelligenceWorkspace.tsx:346-362`, `server/src/execution/adapters.ts:44` | `seed.ts` injects `dev_fixture` / `isSampleFixture: true` records when API catalog fails or tests initialize empty IndexedDB; `UniversalIntelligenceWorkspace.tsx` renders `"Run Hackathon Sample Demo"` unconditionally in the UI; `MockAuthorizedScholarshipApi` exists in `adapters.ts` (though strictly limited to tests). Production mode should gate demo buttons/fixtures strictly behind dev/explicit preview controls. |
| **A6-05** | **Single-Process Disk PGlite Locking & Operational Fragility** | **Medium** | `server/src/db/database.ts:281-289`, `server/.data/pglite` | Disk-backed `@electric-sql/pglite` aborts (`RuntimeError: Aborted()`) if a CLI command (`migrate` / `backup`) runs while `npm run dev` holds `.data/pglite`, or leaves stale WAL checkpoints if killed mid-write (`server/.env` has `DATABASE_URL=` blank locally). |
| **A6-06** | **Performance / Bundle Size** | **Low** | `vite build` output (`1,003.42 kB`) | Frontend production bundle emits a single monolithic JS chunk exceeding Vite's `500 kB` threshold (`vite.config.ts` has no route-level `React.lazy()` or `manualChunks`). |
| **A6-07** | **Documentation Version Lag** | **Low** | `docs/ARCHITECTURE.md:34,46`, `docs/DEPLOYMENT.md:10`, `docs/SETUP.md:39` | Still reference migrations `001–027` instead of `001–029`. |
| **A6-08** | **External Host Environment Constraints (Verified Blockers)** | **Info** | `server/.env`, Host Chrome | `DATABASE_URL` is blank locally (`pg` remote probe skipped); `ADMIN_API_TOKEN`/`AUTH_SECRET`/`GOOGLE_REDIRECT_URI` use local defaults or blanks; Chrome `DevToolsActivePort` missing in sandbox host (live headless screenshots could not be attached by `browser` subagent); live `GEMINI_API_KEY` network probe skips when offline. |

---

## 3. Verified Non-Issues (Confirmed Clean)

- **Hardcoded Secrets**: Regex scan across `src/**/*.ts*` and `server/src/**/*.ts` returned **0** embedded API keys, JWTs, OAuth client secrets, or database connection strings.
- **Dangerous HTML / XSS Sinks**: Zero `dangerouslySetInnerHTML` usages across `src/`.
- **Empty `onClick={() => {}}` UI Buttons**: Zero nonfunctional empty click handlers found in `src/ui/`.
- **Fake Stock Card / Avatar Images**: Zero stock/AI photos on scholarship cards, avatars, promo sidebar, or discovery track cards (resolved in ANANTA AI 3.0 via `OfficialOrganizationVisual` and dynamic initials monograms).
- **Portal Credential Non-Storage**: `assertNoCredentialFields()` and submission/review guards actively reject passwords, OTPs, PINs, and CAPTCHA-bypass fields (`HTTP 400`).
