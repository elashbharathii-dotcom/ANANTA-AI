# ANANTA AI — Final Test Evidence & Coverage Report

**Date:** 2026-12-07  
All test metrics below reflect commands executed **after the final code and test edits**.

---

## 1. Latest Executed Check Results

| Check | Command | Passed | Failed | Skipped | Exit Code |
|---|---|---:|---:|---:|---:|
| **Frontend ESLint (Zero Warnings)** | `npm.cmd run lint -- --max-warnings=0` | `0` errors / `0` warnings | 0 | 0 | `0` |
| **Frontend TypeScript Check** | `npx.cmd tsc --noEmit` | Clean (`src/` + `tests/`) | 0 | 0 | `0` |
| **Backend TypeScript Check** | `npm.cmd --prefix server run typecheck` | Clean (`server/src/` + `server/tests/`) | 0 | 0 | `0` |
| **Frontend Production Build** | `npm.cmd run build` | `1,803` modules built in `11.41s` (`0` chunk warnings) | 0 | 0 | `0` |
| **Frontend Vitest + V8 Coverage** | `npm.cmd run test:coverage` | **29 files / 76 tests** (`40.71s`) | 0 | 0 | `0` |
| **Backend Vitest + V8 Coverage (Offline Sandbox)** | `npm.cmd --prefix server run test:coverage` | **30 files / 103 tests** (`200.08s`) | 0 | **2** | `0` |
| **Live Gemini Universal Test (Env API Key)** | `vitest run tests/geminiUniversal.test.ts` (outside sandbox) | **1 file / 6 tests** (`20.13s`, live Gemini `1168ms`) | 0 | 0 | `0` |
| **Root Production Audit** | `npm.cmd audit --omit=dev --audit-level=moderate` | `0` vulnerabilities | 0 | 0 | `0` |
| **Server Production Audit** | `npm.cmd --prefix server audit --omit=dev --audit-level=moderate` | `0` vulnerabilities | 0 | 0 | `0` |

> **Note:** Earlier parallel execution of both V8 coverage suites concurrently on the same host produced one CPU/disk-contention timeout per suite (`tests/stage4DiscoveryFiltersAndPagination.test.tsx` in frontend and `tests/pgliteRecoveryAndLock.test.ts` in backend). Re-running both `npm.cmd run test:coverage` and `npm.cmd --prefix server run test:coverage` cleanly in sequence after the final edit passed `100%` of files with `0` failures.

### Explicitly Disclosed Conditional Skipped Tests in Default Backend Suite (`2 / 105`)
1. `server/tests/stage1SupabaseAuthAndRls.test.ts:438` — `verifies live remote PostgreSQL connection and CRUD roundtrip when DATABASE_URL is set`: skipped because `DATABASE_URL` is unset in the local `.env` environment (PGlite schema, 29 migrations, and 47-table RLS rules execute across the remaining 3 tests in that file).
2. `server/tests/geminiUniversal.test.ts:301` — `connects to live Gemini API when GEMINI_API_KEY is configured in environment`: skips inside the offline sandbox/CI where `process.env.GEMINI_API_KEY` is unset; verified explicitly **passing (`6/6` tests, `0` skipped, `1168ms` live call)** outside the sandbox with `GEMINI_API_KEY` loaded from `server/.env`, and via Render `https://ananta-ai-backend-vujq.onrender.com/api/v1/gemini/status?probe=true` (`CONNECTED`, `742ms`).

---

## 2. Measured Code Coverage (V8)

### 2.1 Overall Totals

| Workspace | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| **Frontend (`coverage/coverage-summary.json`)** | **63.02%** (`3629/5758`) | **57.73%** (`3263/5652`) | **56.31%** (`825/1465`) | **65.11%** (`3424/5258`) |
| **Backend (`server/coverage/coverage-summary.json`)** | **90.08%** (`32095/35626`) | **65.60%** (`3181/4849`) | **90.83%** (`426/469`) | **90.08%** (`32095/35626`) |

### 2.2 Critical Business Logic & Security Module Coverage
- **Backend Core / Security / Engine (`server/coverage/coverage-summary.json`):**
  - `server/src/app/publicResponseCache.ts`: **100%** (Stmts, Branches, Funcs, Lines)
  - `server/src/domain/contracts.ts`, `server/src/gemini/schemas.ts`, `server/src/seed/*`: **99.24% – 100%**
  - `server/src/agents/sevenAgentPipeline.ts`: **95.20%** | `server/src/config/env.ts`: **95.12%**
  - `server/src/repositories/eligibilityRepository.ts`: **94.63%** | `server/src/app/errorHandling.ts`: **94.44%**
  - `server/src/engine/eligibilityEngine.ts`: **93.92%** | `server/src/ingestion/csvImporter.ts`: **93.71%**
  - `server/src/core/anantaCore.ts`: **92.34%** | `server/src/gemini/toolRegistry.ts`: **91.70%**
  - `server/src/ingestion/complianceGate.ts`: **91.52%** (`90.90%` branch) | `server/src/gemini/geminiProvider.ts`: **90.55%**
  - `server/src/security/ssrfGuard.ts`: **85.39%** (`94.02%` branch, `100%` functions) | `server/src/core/aiProvider.ts`: **86.09%**
  - `server/src/auth/authService.ts`: **82.74%** (`100%` functions) | `server/src/app.ts`: **83.12%** (`100%` functions)
- **Frontend Core / Security / UI (`coverage/coverage-summary.json`):**
  - `src/vault/crypto.ts`: **97.64%** | `src/engine/recommendation.ts`: **92.85%**
  - `src/engine/privacyGate.ts`: **92.30%** | `src/config/syncSubject.ts`: **92.30%**
  - `src/engine/eligibility.ts`: **91.25%** | `src/agents/assistanceAgent.ts`: **90.80%**
  - `src/lib/supabaseBrowser.ts`: **82.92%** (`90.90%` functions) | `src/ui/UnifiedGeminiAssistantDrawer.tsx`: **87.17%**
  - `src/engine/onboarding.ts`: **84.70%** | `src/agents/applicationExecutor.ts`: **80.59%**
  - `src/ui/OpportunityRadar.tsx`: **80.00%** | `src/vault/vaultService.ts`: **79.89%**
  - `src/config/api.ts`: **78.26%** | `src/agents/universalClient.ts`: **75.80%**
  - `src/engine/aiAdapter.ts`: **70.66%** | `src/ui/AuthModal.tsx`: **57.57%**
  - Lower-coverage runtime/integration modules (`opfsWorker.ts` 0%, `VoiceAndSpeech.ts` 10.34%, `AdminDashboardPanel.tsx` 57.05%, `App.tsx` 41.73%) rely on native Web Worker / Web Speech APIs or multi-route state transitions not fully exercised in jsdom unit tests.
