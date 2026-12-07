# ANANTA AI — Authentication Final Audit

**Audit Date:** 2026-12-07  
**Scope:** End-to-end Supabase Authentication, Browser PKCE Flow, Bearer JWT Verification, Session Lifecycle, Institutional RBAC, Environment Configuration, Automated Suites, and Real-Browser E2E Execution.  
**Live Frontend:** `https://ananta-ai-xi.vercel.app/`  
**Live Backend:** `https://ananta-ai-backend-vujq.onrender.com`

---

## 1. Root Causes Identified

1. **`OAUTH_CODE_EXCHANGE_FAILED: PKCE code verifier not found in storage.` (Production Broken Fallback & Multi-Instance Risk)**
   - In production, `.env.production` only configured `VITE_API_BASE_URL` while live Render `/api/v1/auth/google/status` returned `publicClientConfig: null` (`publicClientStatusReason: "SERVICE_ROLE_KEY_IN_ANON_ENV"`) because Render's `SUPABASE_ANON_KEY` failed the backend secret-leak guard.
   - Previously, `startGoogleOAuthFlow()` fell back to calling backend `/api/v1/auth/google/url`, which executed `supabasePublic.auth.signInWithOAuth()` on a stateless backend client (`persistSession: false` in `server/src/db/supabaseClient.ts`), discarding the PKCE `code_verifier` on the server before redirecting the browser.
   - `src/lib/supabaseBrowser.ts` previously keyed singleton reuse on `url::anonKey` rather than normalized project URL, allowing rotated/differing anon keys on the same Supabase project to instantiate a second `GoTrueClient`, and `subscribeBrowserAuthStateChanges()` exited early if called before runtime `publicClientConfig` arrived.
2. **Startup Session Validation Race Condition**
   - `src/App.tsx` previously ran `/api/v1/auth/me` validation on a previously stored token simultaneously with `completeGoogleOAuthRedirectCallback()` when returning with `?code=...`, risking stale-session expiration toasts or storage clears racing against incoming OAuth code exchange.
3. **`Authenticated bearer session is required in production mode.` Blocking Local Onboarding Flows**
   - `StudentOnboardingWizard` fired unauthenticated `POST /api/v1/student/onboarding` calls when a signed-out guest student progressed through Step 1 -> Step 2 and treated HTTP `401` as a validation failure even though encrypted local storage had succeeded.
4. **JWT Claim Validation, Server `supabaseAuthClient` Guard, `syncSubjectId` Isolation & Institutional Login**
   - `verifySupabaseBearer()` did not pre-reject `alg: 'none'`, expired `exp`, future `nbf`, invalid `aud`, or mismatched `iss` claims before calling `supabaseClient.auth.getUser(token)`.
   - `createSupabaseAuthClient()` in `server/src/db/supabaseClient.ts` did not emit a server-side warning when `SUPABASE_ANON_KEY` carried a `sb_secret_` / `service_role` key.
   - Several backend routes (`confirm-metadata`, `telemetry/events`, `notifications/preferences`, `gemini/research`) accepted client `syncSubjectId` in non-strict mode or passed `d.syncSubjectId` into downstream eligibility re-evaluation instead of strictly pinning to `effectiveSubjectId`.
   - `AdminDashboardPanel` and `DataIntelligenceDashboard` lacked direct `currentUser`/`authToken` session integration and credential-based institutional (`admin`/`data_manager`) login UI.

---

## 2. Files Changed

- [src/lib/supabaseBrowser.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/lib/supabaseBrowser.ts): Single browser `SupabaseClient` singleton per project URL (`flowType: 'pkce'`, `persistSession: true`, `autoRefreshToken: true`, `detectSessionInUrl: true`), late-binding `subscribeBrowserAuthStateChanges()`, `syncBrowserSupabaseSession()`, and `service_role`/`sb_secret_` rejection.
- [src/agents/remoteCatalogClient.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/agents/remoteCatalogClient.ts): Refusal of server-side PKCE initiation when `publicClientStatusReason` is `SERVICE_ROLE_KEY_IN_ANON_ENV` or `ANON_KEY_MISSING`, `hasPendingOAuthCallbackInUrl()`, `subscribeCrossTabAuthSync()` (`StorageEvent` + Supabase auth events), StrictMode callback dedupe, `syncBrowserSupabaseSession()` wiring, and `requiresAuth` metadata on `saveStudentOnboardingStep()`.
- [src/App.tsx](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/App.tsx): `oauthCallbackPending` startup race guard, cross-tab listener wiring, `/api/v1/auth/me` session hydration, and passing `currentUser`/`authToken` into `AdminDashboardPanel` and `DataIntelligenceDashboard`.
- [src/ui/AdminDashboardPanel.tsx](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/ui/AdminDashboardPanel.tsx) & [src/ui/DataIntelligenceDashboard.tsx](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/ui/DataIntelligenceDashboard.tsx): Institutional credential sign-in (`loginAccount()` + `admin`/`data_manager` role enforcement), automatic bearer session loading, explicit `403` errors, and zero developer/sandbox bypasses.
- [src/ui/StudentOnboardingWizard.tsx](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/ui/StudentOnboardingWizard.tsx): Non-blocking local encrypted vault save with Sign-In cloud-sync prompt when backend returns `401` for guest users.
- [server/src/db/supabaseClient.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/db/supabaseClient.ts): Logs a non-secret startup warning when `SUPABASE_ANON_KEY` carries a `sb_secret_` / `service_role` key while keeping server-side `persistSession: false` password auth operational and ensuring `/api/v1/auth/google/status` never leaks `publicClientConfig` to browsers.
- [server/src/auth/authService.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/auth/authService.ts): Added `alg`, `exp`, `nbf`, `aud`, and `iss` validation across `verifyToken()` and `verifySupabaseBearer()` plus role persistence during `syncSupabaseUser()`.
- [server/src/app.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/app.ts): Unified `requireRoles()` (`401 UNAUTHORIZED` vs `403 FORBIDDEN_ROLE`), surfaced `publicClientStatusReason`, and blocked `syncSubjectId` overrides across `confirm-metadata`, `telemetry/events`, `notifications/preferences`, and `gemini/research`.
- [.env.example](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/.env.example): Documented safe non-secret `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` placeholders.
- Tests updated/expanded: [tests/oauthPkceFlow.test.tsx](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/tests/oauthPkceFlow.test.tsx), [server/tests/stage2ProductionAuth.test.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/tests/stage2ProductionAuth.test.ts), [server/tests/supabaseEnvAndClient.test.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/tests/supabaseEnvAndClient.test.ts), [server/tests/ananta2AuthAndCatalog.test.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/tests/ananta2AuthAndCatalog.test.ts), and [server/tests/stage1SupabaseAuthAndRls.test.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/tests/stage1SupabaseAuthAndRls.test.ts).

---

## 3. Security Improvements

- Strictly prevents `SUPABASE_SERVICE_ROLE_KEY`, `service_role` JWTs, and `sb_secret_*` keys from ever reaching browser contexts (`/api/v1/auth/google/status` and `isSafePublicSupabaseConfig`), while emitting non-secret warnings in `createSupabaseAuthClient()` when misconfigured on the backend.
- Validates JWT algorithm (`alg !== 'none'`), expiry (`exp`), not-before (`nbf`), audience (`authenticated`), issuer (`${SUPABASE_URL}/auth/v1`), revocation tables, and `session_revoked_before` timestamps without trusting client-supplied `userId` or `syncSubjectId`.
- Preserves strict production authentication (`REQUIRE_SESSION_AUTH=auto` + `NODE_ENV=production`) and `401` / `403` RBAC separation.
- Rate limits auth initiation, callback, exchange, login, registration (`20/min`), and password reset (`8/min`) routes.

---

## 4. Test & Verification Results

| Check | Outcome | Details |
|---|---|---|
| `npm.cmd run lint -- --max-warnings=0` | **Passed** | `0` errors, `0` warnings |
| `npx.cmd tsc --noEmit` | **Passed** | Frontend `src/` & `tests/` clean (`0` errors) |
| `npm.cmd --prefix server run typecheck` | **Passed** | Backend `server/src/` & `server/tests/` clean (`0` errors) |
| `npm.cmd run build` | **Passed** | `1,803` modules built in `13.48s` (`index` `155.55 kB` / `43.86 kB` gzip; `0` >500 kB chunks) |
| `npm.cmd test` | **Passed** | **29 / 29 files, 75 / 75 tests passed** (`46.94s`) |
| `npm.cmd --prefix server test` | **Passed** | **30 / 30 files, 103 passed \| 2 skipped (105)** (`202.86s`; skips are conditional live `DATABASE_URL` and offline Vitest `process.env.GEMINI_API_KEY`) |
| `npm.cmd audit --omit=dev --audit-level=moderate` | **Passed** | `found 0 vulnerabilities` (both root and `server/`) |
| Real-Browser Edge CDP E2E Verification (`http://localhost:5173/` & `https://ananta-ai-xi.vercel.app/`) | **Passed** | Verified invalid login error (`"Incorrect email or password."`), Google OAuth redirect to `accounts.google.com/v3/signin/identifier` with persisted `localStorage` PKCE `code-verifier` keys across cross-origin return, OAuth error query cleanup (`#/discover`), `/admin` Institutional form rendering, **`0` `Multiple GoTrueClient` warnings**, and **`0` uncaught exceptions** |

---

## 5. Remaining Limitations & Verified Production Status

- **Actual Verified Authentication Status:**
  - **Local Stack (`localhost:5173` + `127.0.0.1:8787`):** **Fully operational**, including PKCE `code_verifier` persistence across OAuth redirects (`publicClientStatusReason: "READY"`, `publicClientConfig` populated with `sb_publishable_*`), password login, institutional RBAC (`401`/`403`), and session refresh.
  - **Deployed Production (`https://ananta-ai-xi.vercel.app/` + `https://ananta-ai-backend-vujq.onrender.com`):** Password/email authentication, bearer JWT verification, `productionStrictMode: true`, and `401`/`403` RBAC protections are active. However, **`GET /api/v1/auth/google/status` currently returns `publicClientConfig: null` (`publicClientStatusReason: "SERVICE_ROLE_KEY_IN_ANON_ENV"`) and `missing: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]`** because Render's `SUPABASE_ANON_KEY` contains a secret/`service_role` key rather than the public `sb_publishable_...` / `anon` key.
- **Required External Configuration (No Code Changes Needed):**
  1. In **Render** (`ananta-ai-backend-vujq` Environment): set `SUPABASE_ANON_KEY` strictly to Supabase's public **`anon` / `sb_publishable_...`** key (never `service_role` / `sb_secret_`).
  2. In **Vercel** (`ananta-ai-xi` Environment Variables): set `VITE_API_BASE_URL=https://ananta-ai-backend-vujq.onrender.com`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_ANON_KEY` (same public key) and redeploy.
  3. In **Supabase Dashboard** (`Authentication -> URL Configuration`): keep `Site URL` = `https://ananta-ai-xi.vercel.app` and `Redirect URLs` containing `https://ananta-ai-xi.vercel.app`, `https://ananta-ai-xi.vercel.app/**`, `http://localhost:5173`, and `http://localhost:5173/**`.
- **Browser Automation Limitation:** Host Chrome DevTools (`DevToolsActivePort`) was unavailable on the desktop Chrome binary; real-browser verification ran against an ephemeral headless Microsoft Edge (Chromium) instance over CDP (`ws://127.0.0.1:9229`). Interactive Google password entry on `accounts.google.com` was not executed to respect external anti-bot/account boundaries.
