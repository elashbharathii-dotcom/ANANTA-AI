# ANANTA AI — Comprehensive Phase 1 Engineering & Evaluation Audit

**Audit Date:** 2026-12-06  
**Repository:** `https://github.com/elashbharathii-dotcom/ANANTA-AI`  
**Live Frontend:** `https://ananta-ai-xi.vercel.app/`  
**Live Backend:** `https://ananta-ai-backend-vujq.onrender.com`

## 1. Baseline External Evaluation Scores
| Category | Baseline Score | Key Verified Root Causes in Codebase & Live Deployment |
|---|---:|---|
| **Code Quality** | **13 / 100** | Monolithic modules (`server/src/app.ts` 3,643 lines, `src/agents/remoteCatalogClient.ts` 2,393 lines, `src/App.tsx` 1,315 lines); duplicated `getOrCreateSyncSubjectId` helpers; unused `supabase` CLI devDependency; zero static lint/complexity script (`eslint`). |
| **Security** | **45 / 100** | **1 HIGH CVE** in `server` (`zod < 4.6.6`, `GHSA-mrhx-c7xc-m3w5`); permissive subject resolution (`resolveNotificationSubject`, `resolveUniversalSubject`, `/api/v1/gemini/research`) trusting caller-supplied `syncSubjectId` even when `REQUIRE_SESSION_AUTH` is enforced; missing global `setErrorHandler` error sanitization; missing per-route rate limits on `/api/v1/gemini/research` and `/api/v1/gemini/eligibility-explain`; missing HTTP `Content-Security-Policy` header in `vercel.json`. |
| **Efficiency** | **0 / 100** | Single monolithic `1,053.26 kB` (`283.06 kB` gzip) frontend JS bundle (`vite.config.ts` had zero `manualChunks` and `App.tsx` eagerly imported all 13 tabs + modals + 1,038-line `seed.ts`); zero HTTP compression (`@fastify/compress`) on backend responses (~2 MB uncompressed catalog JSON); uncached public `/api/v1/opportunities` & `/api/v1/intelligence/overview` queries; un-deduplicated client startup/status fetches. |
| **Testing** | **13 / 100** | No `@vitest/coverage-v8` code coverage instrumentation or thresholds; zero automated WCAG/axe accessibility scans; zero negative IDOR tests on `resolveUniversalSubject`/`resolveNotificationSubject` or global error handler sanitization tests. |
| **Accessibility** | **0 / 100** | Contrast violations on `.promo-gradient-card` (`#FFFFFF` on `#648BFF`/`#A684FE` ~2.7:1–3.3:1 < 4.5:1 AA), `text-slate-400` on white (`2.56:1`), and `--color-fg-muted` (`#60718F` on `#EAF1FF` ~4.32:1); inconsistent focus trapping / Escape / opener focus restoration across `AuthModal`, `ScholarshipApplicationModal`, `UniversalIntelligenceWorkspace` confirmation dialog, and mobile sidebar drawer; no automated `axe-core` verification. |
| **Problem Statement Alignment** | **0 / 100** | Live Vercel deployment served `index.html` on `/api/v1/opportunities` prior to latest deployment; `README.md` cited stale `Gemini 2.5 Flash` & `538` counts vs actual `gemini-3.5-flash-lite` / `gemini-3.8-live` & `529` verified DB catalog; missing structured Problem-to-Feature-to-Gemini-to-Evidence alignment matrix. |
| **Overall** | **11.32 / 100** | Deployment disconnect + monolithic bundling + missing coverage/a11y/security gates severely depressed automated scoring despite strong core backend logic. |

---

## 2. Prioritized Remediation Roadmap

1. **Security & Dependency Hardening (Phase 3)**:
   - Upgrade `server` `zod` to `>=4.6.6` (resolving `GHSA-mrhx-c7xc-m3w5`), verify `npm audit`.
   - Enforce `requireVerifiedSession` (`REQUIRE_SESSION_AUTH`) across `resolveNotificationSubject`, `resolveUniversalSubject`, `/api/v1/notifications/preferences`, and `/api/v1/gemini/research` (closing cross-subject IDOR).
   - Add Fastify global `setErrorHandler` preventing internal stack/SQL detail leakage in production.
   - Add per-route rate limits on `/api/v1/gemini/research`, `/api/v1/gemini/eligibility-explain`, and `/api/v1/applications/assist-prepare`.
   - Add HTTP `Content-Security-Policy` header to `vercel.json`.
2. **Performance & Efficiency (Phase 4)**:
   - Lazy-load all non-default tabs, `AuthModal`, `GuidanceDrawer`, `ScholarshipApplicationModal`, `UnifiedGeminiAssistantDrawer`, and `src/domain/seed.ts` in `App.tsx` using `React.lazy()` + `Suspense`.
   - Add Rollup `manualChunks` in `vite.config.ts` (`react-vendor`, `dexie-storage`, `validation`, `icons`).
   - Enable `@fastify/compress` (gzip/brotli) in `server/src/app.ts` and add a safe short-TTL in-memory cache (strictly for public read endpoints `/api/v1/opportunities` & `/api/v1/intelligence/overview`, invalidated cleanly on ingestion/verification writes — zero private user caching) + client request deduplication in `remoteCatalogClient.ts`.
3. **Code Quality & Modularity (Phase 2)**:
   - Extract shared `getOrCreateLocalSyncSubjectId` into `src/config/syncSubject.ts` (eliminating duplicate definitions).
   - Modularize `server/src/app.ts` (`server/src/app/errorHandling.ts` & `server/src/app/publicResponseCache.ts`) and split `src/agents/remoteCatalogClient.ts` domain types/helpers cleanly while preserving backward-compatible exports.
   - Add root `eslint.config.mjs` (TypeScript + `react-hooks` + `jsx-a11y`) & `lint` scripts, and remove unused `"supabase"` CLI devDependency.
4. **WCAG 2.2 AA Accessibility (Phase 6)**:
   - Fix `.promo-gradient-card` contrast (`> 7.5:1`), darken `--color-fg-muted` (`#52627E`), replace `text-slate-400` labels with WCAG-compliant `text-slate-600`/`--color-fg-muted`.
   - Add reusable `useAccessibleModal` hook (focus trap, `Escape`, focus restoration) and apply across `AuthModal`, `ScholarshipApplicationModal`, `UniversalIntelligenceWorkspace` confirmation dialog, and `AppSidebar` mobile drawer.
   - Add automated `axe-core` WCAG 2.2 AA test suite (`tests/accessibility.test.tsx`).
5. **Comprehensive Testing, Coverage & Problem Alignment (Phases 5, 7, 8, 9, 10)**:
   - Install `@vitest/coverage-v8` across frontend and backend with explicit `test:coverage` scripts.
   - Add regression tests for security (IDOR, rate limits, global error masking, HTML/XSS guards), caching/compression, and all 12 Gemini/Universal capabilities.
   - Update `README.md` and create `docs/PROBLEM_STATEMENT_ALIGNMENT.md` & `docs/FINAL_EVALUATION_REPORT.md` with strictly verified numbers and live probes.
