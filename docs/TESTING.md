# ANANTA AI — Testing & Quality Assurance Guide

## 1. Test Commands

```bash
# TypeScript static analysis
npm run typecheck
npm --prefix server run typecheck

# Frontend unit & component suites (Vitest + jsdom + fake-indexeddb)
npm test

# Backend integration, RLS, security & API suites (Vitest + PGlite)
npm --prefix server test

# Production build check
npm run build
```

## 2. Verified Baseline (`2026-12-05`)

| Check | Command | Latest Observed Result |
|---|---|---|
| Frontend TypeScript | `npx.cmd tsc --noEmit` | Passed (`0` errors) |
| Backend TypeScript | `npm.cmd --prefix server run typecheck` | Passed (`0` errors) |
| Frontend Test Suite | `npm.cmd test` | **`22 passed (22)`** files, **`45 passed (45)`** tests |
| Backend Test Suite | `npm.cmd --prefix server test` | **`25 passed (25)`** files, **`80 passed \| 2 skipped (82)`** tests |
| Production Build | `npm.cmd run build` | Passed (`dist/` built in `9.00s`) |

> **Skipped Tests Explained Honestly**:
> - `server/tests/geminiUniversal.test.ts` includes `1` live external `GEMINI_API_KEY` network probe skipped when offline.
> - `server/tests/stage1SupabaseAuthAndRls.test.ts` includes `1` remote `DATABASE_URL` test skipped when `DATABASE_URL` is blank.

## 3. Suite Coverage Areas
- **Authentication & RBAC**: Registration, login, Google OAuth status, token refresh, logout revocation, permanent deletion, cross-student isolation (`stage2ProductionAuth.test.ts`).
- **Database, Migrations & RLS**: `001`–`027` migration execution, `47/47` public RLS tables, `58` policies, checksum-verified backups (`stage10ProductionReadiness.test.ts`).
- **Catalog & Eligibility**: `538` records (`532` verified), 12-criterion eligibility engine, reassessment history (`stage4NationalCatalogExpansion.test.ts`, `stage5EligibilityEngine.test.ts`).
- **Gemini AI & Document Vault**: 8 specialized agents, prompt-injection & PII redaction, private bucket creation, malware/magic-byte rejection, minor guardian consent (`stage6GeminiIntelligencePlatform.test.ts`, `stage7DocumentVaultStorage.test.ts`).
- **Application Workflow & Notifications**: 8-step application flow, credential non-storage enforcement, mock Official API sandbox vs guided portal receipt enforcement, 9 notification types, timezone scheduling, deadline reverification, and continuity snapshot (`stage8ApplicationWorkflow.test.ts`, `stage9NotificationAndContinuity.test.ts`).
- **Frontend UI & Navigation**: Reference dashboard fidelity, onboarding wizard, modal review gates, tracker statuses, and 10-tab sidebar + mobile drawer (`referenceDashboard.test.tsx`, `studentOnboardingWizard.test.tsx`, `stage8ApplicationUi.test.tsx`, `stage9NotificationAndContinuityUi.test.tsx`, `stage10NavigationAndResponsiveUi.test.tsx`).
