# ANANTA AI — Authentication & Security Test Evidence

**Verification Date:** 2026-12-07  
All checks below executed cleanly after the final code & test changes.

---

## 1. Automated Command Results

| Check Suite | Command | Files / Tests | Failed | Skipped | Exit Code |
|---|---|---:|---:|---:|---:|
| **Frontend ESLint (Zero Warnings)** | `npm.cmd run lint -- --max-warnings=0` | All `src/` | 0 | 0 | `0` |
| **Frontend TypeScript Check** | `npx.cmd tsc --noEmit` | All `src/` & `tests/` | 0 | 0 | `0` |
| **Frontend Production Build** | `npm.cmd run build` | `1,803` modules (`9.54s`) | 0 | 0 | `0` |
| **Frontend Complete Test Suite** | `npm.cmd test` | **29 files / 75 tests** (`45.31s`) | 0 | 0 | `0` |
| **Backend TypeScript Check** | `npm.cmd --prefix server run typecheck` | All `server/src/` & `server/tests/` | 0 | 0 | `0` |
| **Backend Complete Test Suite** | `npm.cmd --prefix server test` | **30 files / 102 passed** (`189.80s`) | 0 | **2** | `0` |
| **Root Production Audit** | `npm.cmd audit --omit=dev --audit-level=moderate` | `0` vulnerabilities | 0 | 0 | `0` |
| **Server Production Audit** | `npm.cmd --prefix server audit --omit=dev --audit-level=moderate` | `0` vulnerabilities | 0 | 0 | `0` |

### Disclosed Conditional Backend Skips (`2 / 104`)
1. `server/tests/stage1SupabaseAuthAndRls.test.ts:438`: `DATABASE_URL` unset in local `.env` (PostgreSQL schema, 29 migrations, and 47 RLS tables verified in PGlite across all remaining tests).
2. `server/tests/geminiUniversal.test.ts:301`: `process.env.GEMINI_API_KEY` unset in isolated Vitest sandbox; verified `6/6` passing (`0` skipped) when invoked directly outside sandbox with `server/.env` key loaded.

---

## 2. Scenario-by-Scenario Test Matrix

| Required Auth Scenario | Test File & Assertions | Verified Result |
|---|---|---|
| **Successful student & Google login + API bearer** | `stage1SupabaseAuthAndRls.test.ts`, `oauthPkceFlow.test.tsx`, `ananta2AuthAndCatalog.test.ts` | **Passed** |
| **Invalid credentials (`401 INVALID_CREDENTIALS`)** | `stage1SupabaseAuthAndRls.test.ts`, `authService.login` | **Passed** |
| **Missing bearer token (`401 SESSION_AUTH_REQUIRED` / `UNAUTHORIZED`)** | `stage2ProductionAuth.test.ts`, `geminiResilienceAndSecurity.test.ts` | **Passed** |
| **Invalid JWT (bad sig, `alg: 'none'`, wrong `iss`, wrong `aud`)** | `stage2ProductionAuth.test.ts` (claims validation blocks `alg:none`, attacker `iss`, `aud: service_role`, tampered HMAC `role:admin`) | **Passed** |
| **Expired JWT (`exp <= now`)** | `stage2ProductionAuth.test.ts` (`expiredJwt` blocked before trusting claims) | **Passed** |
| **Forged `syncSubjectId` blocked (`403 FORBIDDEN_SUBJECT_ACCESS`)** | `stage2ProductionAuth.test.ts` (`confirm-metadata`, `telemetry/events`), `stage1SupabaseAuthAndRls.test.ts`, `geminiResilienceAndSecurity.test.ts` | **Passed** |
| **PKCE initiation, verifier persistence & exchange** | `oauthPkceFlow.test.tsx` (verifies matching `code_verifier` in PKCE `/auth/v1/token` POST and backend `/auth/google/exchange`) | **Passed** |
| **Missing PKCE verifier & secret-misconfig refusal** | `oauthPkceFlow.test.tsx` (orphan `?code=` handles `OAUTH_CODE_EXCHANGE_FAILED` cleanly; refuses OAuth launch when `SERVICE_ROLE_KEY_IN_ANON_ENV`) | **Passed** |
| **Duplicate callback / React StrictMode dedupe** | `oauthPkceFlow.test.tsx` (concurrent StrictMode double mounts produce `1` token exchange and `1` backend exchange) | **Passed** |
| **Session persistence & cross-tab `StorageEvent` sync** | `authModalSession.test.tsx`, `oauthPkceFlow.test.tsx` (`subscribeCrossTabAuthSync` syncs login & logout across tabs) | **Passed** |
| **Token refresh on `401` + Supabase fallback** | `authModalSession.test.tsx`, `oauthPkceFlow.test.tsx` (`refreshAuthSession` falls back cleanly to browser Supabase client) | **Passed** |
| **Logout, logout-all & token revocation** | `ananta2AuthAndCatalog.test.ts`, `stage2ProductionAuth.test.ts`, `oauthPkceFlow.test.tsx` | **Passed** |
| **Institutional (`admin`/`data_manager`) RBAC (`403`) & UI login** | `stage2ProductionAuth.test.ts` (`403 FORBIDDEN_ROLE`), `oauthPkceFlow.test.tsx` (`AdminDashboardPanel` rejects student, authenticates `admin`, auto-loads dashboard) | **Passed** |
| **Production strict auth (`NODE_ENV=production`)** | `stage2ProductionAuth.test.ts` (`503 SUPABASE_AUTH_NOT_CONFIGURED` on local fallback register/login, `401 SESSION_AUTH_REQUIRED` on unauthenticated calls) | **Passed** |
