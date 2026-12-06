# ANANTA AI — Final Engineering & Quality Evaluation Report

**Date:** 2026-12-06  
**Repository:** `https://github.com/elashbharathii-dotcom/ANANTA-AI`  
**Frontend URL:** `https://ananta-ai-xi.vercel.app/`  
**Backend URL:** `https://ananta-ai-backend-vujq.onrender.com`

---

## 1. Original External Evaluation Baseline
| Category | Baseline Score |
|---|---:|
| Code Quality | 13 / 100 |
| Security | 45 / 100 |
| Efficiency | 0 / 100 |
| Testing | 13 / 100 |
| Accessibility | 0 / 100 |
| Problem Statement Alignment | 0 / 100 |
| **Overall** | **11.32 / 100** |

---

## 2. Root Causes Discovered
1. **Bundle & Runtime Efficiency**: `vite build` produced a monolithic **`1,053.26 kB`** (`283.06 kB` gzip) single JS bundle with zero code splitting, eager imports of all 14+ views/modals, eager static loading of 1,038-line fallback `seed.ts` fixtures, duplicated startup Gemini status requests, zero Fastify HTTP compression, and uncached public catalog/overview queries.
2. **Security & Dependencies**: `server/` carried a **High severity Zod CVE** (`zod < 4.6.6`, `GHSA-mrhx-c7xc-m3w5`); subject-scoped endpoints (`GET /api/v1/student/profile`, `resolveNotificationSubject`, `POST /api/v1/notifications/preferences`, `resolveUniversalSubject`, `GET /api/v1/universal/history`, `POST /api/v1/universal/execute-tool`, `POST /api/v1/gemini/research`, `POST /api/v1/documents/confirm-metadata`) accepted raw `syncSubjectId` inputs even when `REQUIRE_SESSION_AUTH` was enabled; `server/src/app.ts` lacked a global `setErrorHandler`; `vercel.json` lacked an HTTP `Content-Security-Policy` response header; `/api/v1/gemini/research` and `/api/v1/gemini/eligibility-explain` lacked per-route rate limits.
3. **Accessibility (WCAG 2.2 AA)**: Contrast failures on `.promo-gradient-card` (`#FFFFFF` on `#648BFF`/`#A684FE` ~2.7–3.3:1), `ScholarshipCard` status badges (`#FFFFFF` on `#10B981`/`#14B8A6`/`#7C6DFB`/`#D97706`), `--color-fg-muted` (`#60718F` on `#EAF1FF` ~4.32:1), and `text-slate-400` labels; 6 Stage 8 draft inputs lacking `htmlFor`/`id`; clickable `<article>` without semantic control; non-trapped focus across `AuthModal`, `ScholarshipApplicationModal`, and mobile drawer.
4. **Code Quality & Testing**: No ESLint / `jsx-a11y` enforcement; duplicated `getOrCreateSyncSubjectId` helpers using inconsistent `localStorage` keys (`ananta_sync_subject_id` vs `ananta_sync_subject_uuid`); unused `supabase` CLI devDependency; zero `@vitest/coverage-v8` or `axe-core` accessibility tests.
5. **Problem Alignment & Docs**: `README.md` cited outdated `Gemini 2.5 Flash` and `538`/`532` numbers instead of `gemini-3.5-flash-lite` + `gemini-3.8-live` and `535` (`529` verified); lacked a traceability matrix mapping requirements to code, Gemini, and tests.

---

## 3. Changes Implemented & Files Modified

### New Files
- [src/config/syncSubject.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/config/syncSubject.ts) — Shared pseudonymous sync-subject helper unifying legacy `ananta_sync_subject_uuid` & `ananta_sync_subject_id`.
- [src/ui/hooks/useAccessibleModal.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/ui/hooks/useAccessibleModal.ts) — Reusable WCAG 2.2 AA focus trap, `Escape` dismissal, and opener focus restoration hook.
- [server/src/app/errorHandling.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/app/errorHandling.ts) — Production-safe Fastify global error handler sanitizing 5xx details.
- [server/src/app/publicResponseCache.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/app/publicResponseCache.ts) — Bounded 30s TTL cache strictly for public unauthenticated catalog/overview reads with write invalidation.
- [eslint.config.mjs](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/eslint.config.mjs) — Flat ESLint config enforcing `@typescript-eslint/no-explicit-any` and `eslint-plugin-jsx-a11y`.
- [tests/accessibility.test.tsx](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/tests/accessibility.test.tsx) — Automated `axe-core` WCAG 2.2 AA & keyboard test suite.
- [server/tests/phase3SecurityAndPerformance.test.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/tests/phase3SecurityAndPerformance.test.ts) — Cross-subject IDOR blocking, 500 error masking, `PublicResponseCache`, gzip compression, and 6-domain tests.
- [docs/ANANTA_AI_EVALUATION_AUDIT.md](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/docs/ANANTA_AI_EVALUATION_AUDIT.md) & [docs/PROBLEM_STATEMENT_ALIGNMENT.md](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/docs/PROBLEM_STATEMENT_ALIGNMENT.md).

### Key Modified Files
- **Security & Dependencies**: `server/package.json` (`zod@4.6.7`, `@fastify/compress@8.0.1`, `@vitest/coverage-v8@3.2.7`), `package.json` (removed unused `supabase` CLI; added `@vitest/coverage-v8@5.1.2`, `axe-core@4.10.2`, ESLint/`jsx-a11y`, `lint`, `test:coverage`), `server/src/app.ts`, `server/src/domain/contracts.ts`, `server/src/gemini/schemas.ts`, `server/src/gemini/toolRegistry.ts`, `vercel.json`.
- **Performance**: `vite.config.ts` (`manualChunks` for `vendor-react`, `vendor-dexie`, `vendor-validation`, `vendor-icons`), `src/App.tsx` (`React.lazy()` + `Suspense` across 14 secondary views/modals + `syncInFlightRef` deduplication), `src/vault/db.ts` (dynamic `import('../domain/seed')`), `src/agents/remoteCatalogClient.ts` (concurrent `fetchGeminiStatus` coalescing).
- **Accessibility**: `src/styles/tokens.css`, `src/index.css`, `src/ui/dashboard/ScholarshipCard.tsx`, `src/ui/dashboard/AppSidebar.tsx`, `src/ui/AuthModal.tsx`, `src/ui/ScholarshipApplicationModal.tsx`, `src/ui/DocumentVaultPanel.tsx`, `src/ui/StudentOnboardingWizard.tsx`, `src/ui/UnifiedGeminiAssistantDrawer.tsx`.
- **Documentation**: `README.md`, `CHANGELOG.md`.

---

## 4. Security Improvements Verified
- **Dependency Audit (`npm audit --omit=dev --audit-level=moderate`)**: **`found 0 vulnerabilities`** in both root and `server/` (resolved High severity `zod < 4.6.6` CVE).
- **IDOR Prevention**: Verified `401 SESSION_AUTH_REQUIRED` on unauthenticated `syncSubjectId` spoofing attempts across `/api/v1/student/profile`, `/api/v1/notifications`, `/api/v1/notifications/preferences`, `/api/v1/universal/history`, `/api/v1/universal/execute-tool`, and `/api/v1/documents/confirm-metadata` when session auth is required.
- **Error Sanitization**: Verified `registerGlobalErrorHandler` returns `{ error: 'INTERNAL_SERVER_ERROR', message: 'An unexpected internal server error occurred.' }` in production mode without SQL/stack exposure.
- **HTTP Headers & Rate Limits**: Added HTTP `Content-Security-Policy` in `vercel.json` (`frame-ancestors 'none'`, explicit `connect-src` for Render & Gemini) and `20/min` rate limits on `/api/v1/gemini/research` and `/api/v1/gemini/eligibility-explain`.

---

## 5. Performance Benchmarks (Before vs After)
| Metric | Before | After (Measured) | Improvement |
|---|---:|---:|---:|
| Main JS entry bundle (`npm run build`) | `1,053.26 kB` raw (`283.06 kB` gzip) | `359.35 kB` raw (`107.15 kB` gzip) | **-65.9% raw / -62.1% gzip** |
| Chunks exceeding Vite 500 kB warning | 1 (`index` 1,053 kB) | **0** | Eliminated oversized bundle warning |
| Backend HTTP compression | None (`identity`) | `gzip` (`content-encoding: gzip`) via `@fastify/compress` | Enabled on responses >= 1 KB |
| Public catalog/overview caching | Uncached DB reads per request | 30s TTL `PublicResponseCache` invalidated on writes | Repeat reads served from memory |

---

## 6. Accessibility Improvements (WCAG 2.2 AA)
- **ESLint `jsx-a11y`**: `npm run lint` (`eslint src`) passed with **0 errors, 0 warnings**.
- **Automated `axe-core` (`tests/accessibility.test.tsx`)**: `3/3` test suites passed with **0 violations** across `AppSidebar`, `DashboardHeader`, `DashboardView`, `AuthModal`, `GuidanceDrawer`, and `ScholarshipApplicationModal` (keyboard `Escape` verified; note jsdom `color-contrast` rule is excluded in `axe.run` because jsdom does not compute CSS gradients, while token contrast ratios were audited directly).
- **Fixed Contrast & Controls**: Updated `--color-fg-muted` (`#4E5E7A`), `.promo-gradient-card` (`#1E40AF -> #4338CA -> #5B21B6`), `ScholarshipCard` badges (`>= 5.0:1`), replaced `text-slate-400` labels with `text-slate-600`, associated all 6 Stage 8 draft textareas/inputs via `htmlFor`/`id`, converted `ScholarshipCard` click target to an accessible button overlay, and added `useAccessibleModal` focus trapping.

---

## 7. Test Results & Real Coverage Report (Executed After Final Code Edits)
- **ESLint (`npm.cmd run lint`)**: **Passed** (`0` errors, `0` warnings).
- **Backend TypeScript (`npm.cmd --prefix server run typecheck`)**: **Passed** (`exit 0`).
- **Frontend Production Build (`npm.cmd run build`)**: **Passed** (`exit 0` in `6.28s`).
- **Frontend Tests & V8 Coverage (`npm.cmd run test:coverage`)**:
  - **26 test files passed (26/26), 57 tests passed (57/57)** (`0` failed, `0` skipped).
  - Measured Coverage: **Lines `56.22%`** (`2,791/4,964`), **Statements `54.48%`** (`2,968/5,447`), **Branches `50.06%`** (`2,684/5,361`), **Functions `47.20%`** (`675/1,430`).
- **Backend Tests & V8 Coverage (`npm.cmd --prefix server run test:coverage`)**:
  - **29 test files passed (29/29), 95 tests passed | 2 skipped (97 total)** (`0` failed; the 2 skipped tests are environment-gated live Supabase & sandbox-gated `GEMINI_API_KEY` tests).
  - Measured Coverage: **Lines `89.73%`** (`31,841/35,482`), **Statements `89.73%`**, **Functions `89.97%`** (`422/469`), **Branches `64.43%`** (`3,033/4,707`).

---

## 8. Live Production & Local Verification
- **Live Render (`https://ananta-ai-backend-vujq.onrender.com/api/v1/opportunities?limit=10`)**: `200 OK`, `application/json`, `access-control-allow-origin: https://ananta-ai-xi.vercel.app`.
- **Live Vercel (`https://ananta-ai-xi.vercel.app/api/v1/opportunities?limit=10`)**: `200 OK`, `application/json`, valid `40,848`-byte JSON catalog response (not HTML); `https://ananta-ai-xi.vercel.app/` serves `text/html`.
- **Local Restarted Stack (`127.0.0.1:8787` + `localhost:5173`)**:
  - `/api/v1/health`: `200 OK`, `aiProvider: "google_genai:gemini-3.5-flash-lite"`, `catalogCount: 535`, `catalogVerifiedCount: 529`.
  - `/api/v1/gemini/status?probe=true&refresh=true`: `200 OK`, `status: "CONNECTED"`, `liveModel: "gemini-3.8-live"`, `liveApiVersion: "v1beta"`.
  - `/api/v1/universal/status`: `200 OK`, `13` tools, `6` active domains.
  - `/api/v1/opportunities?limit=25`: `200 OK`, `content-encoding: gzip`, `cache-control: public, max-age=60, stale-while-revalidate=120`.

---

## 9. Remaining Limitations & Honest Notes
1. **Pending Git Push & Redeploy for Latest Workspace Improvements**: While Render (`access-control-allow-origin`) and Vercel (`/api/v1/opportunities` JSON) are responding cleanly from the prior push, the newest local optimizations (bundle splitting, Zod 4.6.7 CVE patch, `@fastify/compress`, `PublicResponseCache`, IDOR `requireVerifiedSession` hardening, and WCAG contrast/focus updates) must be committed, pushed, and redeployed to Vercel & Render to take effect on the live URLs.
2. **Frontend UI Coverage Gaps**: Overall frontend line coverage is `56.22%`; `AdminDashboardPanel.tsx`, `OpportunityRadar.tsx`, `PrivacyVaultPanel.tsx`, `RoleProfilePanel.tsx`, `HelpSupportPanel.tsx`, and `opfsWorker.ts` currently have `0%` direct Vitest UI execution coverage.
3. **Runtime Browser Contrast & Real Portal Integration**: Automated `axe-core` ran in `jsdom` (with `color-contrast` disabled due to jsdom CSS limitation); full headless Chromium Lighthouse/Playwright scans against the live URLs remain recommended post-deploy. Official government portals (`scholarships.gov.in`, `TN e-District`) still operate via guided official handoff + student receipt confirmation because no public submission APIs exist.
4. **Fastify Minor Log Warning (`FSTWRN004`)**: Backend test startup still logs `FSTWRN004` from plugin error-handler scoping inside Vitest (`allowErrorHandlerOverride` default) with zero functional impact.
