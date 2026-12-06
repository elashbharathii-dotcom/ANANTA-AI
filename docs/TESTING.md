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
| Frontend Test Suite | `npm.cmd test` | **`25 passed (25)`** files, **`51 passed (51)`** tests |
| Backend Test Suite | `npm.cmd --prefix server test` | **`27 passed (27)`** files, **`85 passed \| 2 skipped (87)`** tests |
| Production Build | `npm.cmd run build` | Passed (`dist/` production bundle built cleanly) |

> **Skipped Tests Explained Honestly**:
> - `server/tests/geminiUniversal.test.ts` includes `1` live external `GEMINI_API_KEY` network probe skipped when offline.
> - `server/tests/stage1SupabaseAuthAndRls.test.ts` includes `1` remote `DATABASE_URL` test skipped when `DATABASE_URL` is blank.

## 3. Suite Coverage Areas
- **Authentication & RBAC**: Registration, login, Google OAuth status, token refresh, logout revocation, permanent deletion, cross-student isolation (`stage2ProductionAuth.test.ts`).
- **Database, Migrations & RLS**: `001`–`029` migration execution, `47/47` public RLS tables, `58` policies, checksum-verified backups (`stage10ProductionReadiness.test.ts`, `ananta4RealApplicationEngine.test.ts`).
- **Catalog & Eligibility**: `538` records (`532` verified), 12-criterion eligibility engine, reassessment history (`stage4NationalCatalogExpansion.test.ts`, `stage5EligibilityEngine.test.ts`).
- **Gemini AI & Document Vault**: 8 specialized agents, prompt-injection & PII redaction, private bucket creation, malware/magic-byte rejection, minor guardian consent (`stage6GeminiIntelligencePlatform.test.ts`, `stage7DocumentVaultStorage.test.ts`).
- **Application Workflow & Notifications**: 8-step application flow, real PM-USP CSSS (`scholarships.gov.in`) end-to-end milestone, credential non-storage enforcement, mock Official API sandbox vs guided portal receipt enforcement, 9/10-status tracker (`Submitted — student confirmed` vs `Submitted — integration verified` & `Under review — officially confirmed`), timezone scheduling, deadline reverification, and continuity snapshot (`stage8ApplicationWorkflow.test.ts`, `ananta5RealScholarshipMilestone.test.ts`, `stage9NotificationAndContinuity.test.ts`).
- **Frontend UI & Navigation**: Reference dashboard fidelity, official institutional visuals & verification honesty, ANANTA AI 4.0 inline application checklist & 9-status tracker, ANANTA AI 5.0 PM-USP CSSS E2E UI, onboarding wizard, modal review gates, and 10-tab sidebar + mobile drawer (`referenceDashboard.test.tsx`, `stage10OfficialVisualsAndHonesty.test.tsx`, `ananta4WorkflowUi.test.tsx`, `ananta5CsssEndToEndUi.test.tsx`, `studentOnboardingWizard.test.tsx`, `stage8ApplicationUi.test.tsx`, `stage9NotificationAndContinuityUi.test.tsx`, `stage10NavigationAndResponsiveUi.test.tsx`).
