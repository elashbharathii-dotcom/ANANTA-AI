# ANANTA AI — Final Test Evidence & Coverage Report

All test metrics below reflect commands executed **after the final code and test edits**.

---

## 1. Latest Executed Check Results

| Check | Command | Passed | Failed | Skipped | Exit Code |
|---|---|---:|---:|---:|---:|
| **Frontend ESLint (Zero Warnings)** | `npm.cmd run lint -- --max-warnings=0` | `0` errors / `0` warnings | 0 | 0 | `0` |
| **Frontend TypeScript Check** | `npx.cmd tsc --noEmit` | Clean (`src/` + `tests/`) | 0 | 0 | `0` |
| **Backend TypeScript Check** | `npm.cmd --prefix server run typecheck` | Clean (`server/src/` + `server/tests/`) | 0 | 0 | `0` |
| **Frontend Production Build** | `npm.cmd run build` | `1,759` modules built in `8.05s` | 0 | 0 | `0` |
| **Frontend Vitest + V8 Coverage** | `npm.cmd run test:coverage` | **28 files / 70 tests** | 0 | 0 | `0` |
| **Backend Vitest + V8 Coverage** | `npm.cmd --prefix server run test:coverage` | **30 files / 99 tests** | 0 | **2** | `0` |
| **Root Production Audit** | `npm.cmd audit --omit=dev --audit-level=moderate` | `0` vulnerabilities | 0 | 0 | `0` |
| **Server Production Audit** | `npm.cmd --prefix server audit --omit=dev --audit-level=moderate` | `0` vulnerabilities | 0 | 0 | `0` |

### Explicitly Disclosed Skipped Backend Tests (`2 / 101`)
1. `server/tests/stage1SupabaseAuthAndRls.test.ts:438` — `verifies live remote PostgreSQL connection and CRUD roundtrip when DATABASE_URL is set`: skipped because `DATABASE_URL` is unset in local test environment (PGlite schema/RLS/migrations run across the other 3 tests in that file and across 29+ migration suites).
2. `server/tests/geminiUniversal.test.ts:301` — `connects to live Gemini API when GEMINI_API_KEY is configured in environment`: skipped inside isolated Vitest when `GEMINI_API_KEY` is in `server/.env` rather than shell `process.env`; live Gemini connectivity is verified directly via `http://127.0.0.1:8787/api/v1/gemini/status?probe=true` (`CONNECTED`, `685ms`) and live Render `/assistant/chat` + `/gemini/research`.

---

## 2. Measured Code Coverage (V8)

### 2.1 Overall Totals

| Workspace | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| **Frontend (`coverage/coverage-summary.json`)** | **61.26%** (`3337/5447`) | **56.40%** (`3024/5361`) | **54.82%** (`784/1430`) | **63.19%** (`3137/4964`) |
| **Backend (`server/coverage/coverage-summary.json`)** | **89.97%** (`31927/35484`) | **64.87%** (`3079/4746`) | **90.61%** (`425/469`) | **89.97%** (`31927/35484`) |

### 2.2 Critical Business Logic & Security Module Coverage
- **Backend Core / Security / Engine:**
  - `server/src/domain/contracts.ts`, `server/src/gemini/schemas.ts`, `server/src/seed/*`: **99.24% – 100%**
  - `server/src/agents/sevenAgentPipeline.ts`: **95.20%** | `server/src/config/env.ts`: **95.12%**
  - `server/src/repositories/eligibilityRepository.ts`: **94.63%** | `server/src/app/errorHandling.ts`: **94.44%**
  - `server/src/engine/eligibilityEngine.ts`: **93.92%** | `server/src/ingestion/csvImporter.ts`: **93.71%**
  - `server/src/core/anantaCore.ts`: **92.34%** | `server/src/gemini/toolRegistry.ts`: **91.70%**
  - `server/src/gemini/geminiProvider.ts`: **90.55%** | `server/src/core/aiProvider.ts`: **86.09%**
  - `server/src/auth/authService.ts`: **83.71%** | `server/src/app.ts`: **82.99%**
- **Frontend Core / Security / UI:**
  - `src/vault/crypto.ts`: **97.64%** | `src/engine/recommendation.ts`: **92.85%**
  - `src/engine/privacyGate.ts`: **92.30%** | `src/config/syncSubject.ts`: **92.30%**
  - `src/engine/eligibility.ts`: **91.25%** | `src/agents/assistanceAgent.ts`: **90.80%**
  - `src/ui/UnifiedGeminiAssistantDrawer.tsx`: **87.17%** | `src/engine/onboarding.ts`: **84.70%**
  - `src/agents/applicationExecutor.ts`: **80.59%** | `src/ui/OpportunityRadar.tsx`: **80.00%**
  - `src/vault/vaultService.ts`: **79.89%** | `src/config/api.ts`: **78.26%**
  - `src/agents/universalClient.ts`: **75.80%** | `src/engine/aiAdapter.ts`: **70.66%**
  - Remaining lower-coverage modules (`opfsWorker.ts` 0%, `VoiceAndSpeech.ts` 10.34%, `AuthModal.tsx` 37.19%, `App.tsx` 42.30%) reflect browser Web Worker / Web Speech APIs or multi-route container orchestration.
