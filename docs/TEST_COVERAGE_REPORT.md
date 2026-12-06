# ANANTA AI — Test Coverage & Quality Verification Report

All metrics below come directly from test commands executed **after the final code and test edits**.

---

## 1. Test Execution Summary

| Suite | Command | Test Files | Tests | Result |
|---|---|---|---|---|
| Frontend (Vitest + JSDOM + V8) | `npm.cmd run test:coverage` | **27 / 27 passed** | **66 passed** (`0` failed, `0` skipped) | **Passed (Exit 0)** |
| Backend (Vitest + PGlite + V8) | `npm.cmd --prefix server run test:coverage` | **30 / 30 passed** | **98 passed \| 2 skipped** (`100` total) | **Passed (Exit 0)** |
| Frontend Accessibility (`axe-core`) | `tests/accessibility.test.tsx` (included above) | **1 / 1 passed** | **4 passed** (`0` WCAG A/AA/2.1/2.2 violations) | **Passed (`color-contrast` disabled in jsdom)** |
| Backend Typecheck | `npm.cmd --prefix server run typecheck` | N/A | `0` TS errors | **Passed (Exit 0)** |
| Frontend ESLint + Typecheck + Vite Build | `npm.cmd run lint`, `npm.cmd run build` | N/A | `0` ESLint errors, `0` TS errors, `0` >500 kB chunk warnings | **Passed (Exit 0)** |

### Skipped Tests (Disclosed Explicitly)
1. `server/tests/stage1SupabaseAuthAndRls.test.ts:438` — `verifies live remote PostgreSQL connection and CRUD roundtrip when DATABASE_URL is set`: skipped because `DATABASE_URL` is unset in local test environment (PGlite local/in-memory DB ran all other RLS & migration assertions).
2. `server/tests/geminiUniversal.test.ts:301` — `connects to live Gemini API when GEMINI_API_KEY is configured in environment`: skipped inside Vitest because `GEMINI_API_KEY` lives in `server/.env` rather than shell `process.env` during isolated unit runs (live Gemini connectivity was verified independently against `127.0.0.1:8787/api/v1/gemini/status?probe=true` and live Render `/assistant/chat` + `/gemini/research`).

---

## 2. Coverage Breakdown (V8 Coverage Summary)

### 2.1 Overall Totals

| Workspace | Statements | Branches | Functions | Lines |
|---|---|---|---|---|
| **Frontend (`coverage/coverage-summary.json`)** | **58.93%** (`3210/5447`) | **54.26%** (`2909/5361`) | **52.72%** (`754/1430`) | **60.81%** (`3019/4964`) |
| **Backend (`server/coverage/coverage-summary.json`)** | **89.75%** (`31848/35484`) | **64.63%** (`3052/4722`) | **89.97%** (`422/469`) | **89.75%** (`31848/35484`) |

### 2.2 Selected Frontend Module Line Coverage
- `src/domain/schemas.ts`, `src/domain/seed.ts`, `src/i18n/translations.ts`, `src/ui/CategoryVisuals.tsx`, `HelpSupportPanel.tsx`, `ErrorBoundary.tsx`, `ToastRegion.tsx`, `Button.tsx`, `StatusBadge.tsx`: **100%**
- `src/vault/crypto.ts`: **97.64%**
- `src/engine/recommendation.ts`: **92.85%**
- `src/config/syncSubject.ts`: **92.30%**
- `src/engine/privacyGate.ts`: **92.30%**
- `src/engine/eligibility.ts`: **91.25%**
- `src/agents/assistanceAgent.ts`: **90.80%**
- `src/ui/UnifiedGeminiAssistantDrawer.tsx`: **87.17%**
- `src/engine/onboarding.ts`: **84.70%**
- `src/agents/applicationExecutor.ts`: **80.59%**
- `src/ui/OpportunityRadar.tsx`: **80.00%**
- `src/vault/vaultService.ts`: **79.89%**
- `src/config/api.ts`: **78.26%**
- `src/ui/StudentOnboardingWizard.tsx`: **78.23%**
- `src/agents/universalClient.ts`: **75.80%** (up from `27.41%` baseline)
- `src/ui/ContinuityHub.tsx`: **70.79%**
- `src/ui/PrivacyVaultPanel.tsx`: **69.41%** (up from `0%` baseline)
- `src/ui/NotificationsPanel.tsx`: **65.55%**
- `src/ui/RoleProfilePanel.tsx`: **60.65%** (up from `0%` baseline)
- `src/ui/AdminDashboardPanel.tsx`: **43.26%** (up from `0%` baseline)
- Lower coverage areas (`<35%`): `src/ui/VoiceAndSpeech.ts` (`10.34%`, Web Speech API), `src/vault/opfsWorker.ts` (`0%`, Web Worker), `src/ui/DocumentVaultPanel.tsx` (`29.41%`), `src/ui/AiChatWorkspace.tsx` (`29.41%`).

### 2.3 Selected Backend Module Line Coverage
- `src/domain/contracts.ts` & `src/gemini/schemas.ts`: **100%**
- `src/seed/*`: **99.24% – 100%**
- `src/agents/sevenAgentPipeline.ts`: **95.20%**
- `src/config/env.ts`: **95.12%**
- `src/repositories/eligibilityRepository.ts`: **94.63%**
- `src/engine/eligibilityEngine.ts`: **93.92%**
- `src/ingestion/csvImporter.ts`: **93.71%**
- `src/core/anantaCore.ts`: **92.34%**
- `src/agents/dataIntelligenceAgents.ts`: **92.03%**
- `src/repositories/applicationRepository.ts`: **91.83%**
- `src/gemini/toolRegistry.ts`: **91.70%**
- `src/gemini/geminiProvider.ts`: **90.55%**
- `src/gemini/universalOrchestrator.ts`: **89.37%**
- `src/auth/authService.ts`: **83.71%**
- `src/app.ts`: **82.27%**
- `0%` uncovered entrypoints/schedulers executed via process startup rather than `app.inject`: `src/index.ts` (verified via live daemon startup on port `8787`), `src/db/migrateCli.ts`, `src/ingestion/scheduler.ts`.
