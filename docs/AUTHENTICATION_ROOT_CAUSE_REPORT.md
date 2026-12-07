# ANANTA AI — Authentication Root Cause & Fix Report

**Date:** 2026-12-07  
**Scope:** End-to-end authentication audit across React/Vite (`src/`), Supabase PKCE browser client (`src/lib/supabaseBrowser.ts`), Fastify API (`server/src/app.ts`), Supabase/HMAC AuthService (`server/src/auth/authService.ts`), environment templates, and institutional/admin role flows.

---

## 1. Root Causes Identified

1. **`OAUTH_CODE_EXCHANGE_FAILED: PKCE code verifier not found in storage.` (Production Broken Fallback Loop)**
   - **Root Cause A (Missing Browser Client Config on Production):** Root `.env.production` only configured `VITE_API_BASE_URL` (without `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`), while live Render `GET /api/v1/auth/google/status` withheld `publicClientConfig: null` because Render's `SUPABASE_ANON_KEY` failed the secret-leak guard (mirroring a `sb_secret_` / `service_role` key instead of the public `sb_publishable_...` key).
   - **Root Cause B (Server-Side PKCE Initiation With `persistSession: false`):** When browser Supabase config was absent, `startGoogleOAuthFlow()` fell back to `/api/v1/auth/google/url`, which called `this.supabasePublic.auth.signInWithOAuth()` on a stateless server client configured with `persistSession: false` and `flowType: 'pkce'`. That generated a `code_challenge`, discarded the `code_verifier` on the backend, and redirected the user to Google -> Supabase -> callback `?code=...`, causing `exchangeCodeForSession` to fail deterministically with `PKCE code verifier not found in storage`.
   - **Root Cause C (Local Dev Key Mismatch Check):** `server/.env` contains `VITE_SUPABASE_ANON_KEY` (`len=41`, matching `SUPABASE_SERVICE_ROLE_KEY` length rather than the `46`-char `sb_publishable_...` `SUPABASE_ANON_KEY` value). Root `.env.example` also omitted `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` documentation.

2. **`Authenticated bearer session is required in production mode.` Blocking Unauthenticated Student Flows**
   - In production (`NODE_ENV=production` / `REQUIRE_SESSION_AUTH=auto`), backend routes correctly enforce `requireVerifiedSession` (`401 SESSION_AUTH_REQUIRED`).
   - However, `StudentOnboardingWizard` fired `POST /api/v1/student/onboarding` with `token: null` when a guest student progressed through Step 1 -> Step 2, and treated HTTP `401` (`requiresAuth`) as a hard validation blocker even after successfully saving data into the local encrypted Dexie/OPFS vault.

3. **Institutional (`admin` / `data_manager`) Login & RBAC Parity Gap**
   - `AdminDashboardPanel` and `DataIntelligenceDashboard` previously only supported raw server `ADMIN_API_TOKEN` input and did not receive `currentUser` / `authToken` from `src/App.tsx`, nor did `AdminDashboardPanel` offer credential-based institutional sign-in backed by `/api/v1/auth/login`.
   - `requireRoles()` on `server/src/app.ts` returned `503 ADMIN_NOT_CONFIGURED` on unauthenticated calls when `ADMIN_API_TOKEN` was unset, and returned `401` instead of `403` when an authenticated `student` lacked `admin`/`data_manager` role.
   - Note on terminology: no separate `LifelineX` component exists anywhere in the ANANTA AI repository; institutional authorization is implemented via `admin` and `data_manager` accounts across [AdminDashboardPanel.tsx](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/ui/AdminDashboardPanel.tsx), [DataIntelligenceDashboard.tsx](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/ui/DataIntelligenceDashboard.tsx), [AuthModal.tsx](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/ui/AuthModal.tsx), and [app.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/app.ts).

4. **Backend JWT Claims, `syncSubjectId` Derivation & Cross-Tab Synchronization**
   - `verifySupabaseBearer()` relied solely on `supabaseClient.auth.getUser(token)` without pre-rejecting `alg: 'none'`, expired `exp`, future `nbf`, invalid `aud`, or mismatched `iss`.
   - `POST /api/v1/documents/confirm-metadata`, `POST /api/v1/telemetry/events`, `POST /api/v1/notifications/preferences`, and `POST /api/v1/gemini/research` could accept client `syncSubjectId` in non-strict dev mode or pass `d.syncSubjectId` into downstream eligibility re-evaluation instead of strictly pinning to `effectiveSubjectId` derived from the verified JWT.
   - `src/App.tsx` lacked a cross-tab `StorageEvent` + Supabase `onAuthStateChange` listener for multi-tab login/refresh/logout synchronization.

---

## 2. Files Modified & Fixes Implemented

| File | Key Changes Implemented |
|---|---|
| [supabaseBrowser.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/lib/supabaseBrowser.ts) | Single shared browser `SupabaseClient` singleton (`flowType: 'pkce'`, `persistSession: true`, `autoRefreshToken: true`, `detectSessionInUrl: true`), `service_role`/`sb_secret_` rejection, plus `subscribeBrowserAuthStateChanges()` for `TOKEN_REFRESHED` & `SIGNED_OUT`. |
| [remoteCatalogClient.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/agents/remoteCatalogClient.ts) | Updated `startGoogleOAuthFlow()` to block broken server-side PKCE initiation when `publicClientStatusReason` is `SERVICE_ROLE_KEY_IN_ANON_ENV` or `ANON_KEY_MISSING`; added `subscribeCrossTabAuthSync()`; added `requiresAuth` flag to `saveStudentOnboardingStep()`; deduplicated `completeGoogleOAuthRedirectCallback()`. |
| [App.tsx](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/App.tsx) | Wired `subscribeCrossTabAuthSync()`, restored `currentUser` from `/api/v1/auth/me` even for legacy token storage, and passed `currentUser` / `authToken` / `onAuthenticated` props into `AdminDashboardPanel` and `DataIntelligenceDashboard`. |
| [AdminDashboardPanel.tsx](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/ui/AdminDashboardPanel.tsx) & [DataIntelligenceDashboard.tsx](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/ui/DataIntelligenceDashboard.tsx) | Integrated real credential-based institutional sign-in (`loginAccount()` + `admin`/`data_manager` role enforcement), automatic dashboard load with verified institutional bearer token, explicit `403` messages, optional chaining guards on `dataIntel.datasets`/`historicalRecords`, and zero developer/sandbox bypasses. |
| [StudentOnboardingWizard.tsx](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/ui/StudentOnboardingWizard.tsx) | Preserved strict backend `401` enforcement while allowing unauthenticated students to save onboarding drafts locally in encrypted Dexie/OPFS with clear Sign-In cloud-sync prompt. |
| [authService.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/auth/authService.ts) | Added `iss` (`ananta-ai`) and `aud` (`ananta-session`) + `alg: 'HS256'` verification on local HMAC tokens; added `alg !== 'none'`, `exp`, `nbf`, `aud === 'authenticated'`, and `iss === ${supabaseUrl}/auth/v1` pre-validation in `verifySupabaseBearer()`; synced `app_metadata.role` updates safely. |
| [app.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/app.ts) | Unified `requireRoles` (`401 UNAUTHORIZED` when unauthenticated, `403 FORBIDDEN_ROLE` when authenticated without institutional privilege); surfaced `publicClientStatusReason` on `/api/v1/auth/google/status`; enforced authenticated `syncSubjectId` ownership across `confirm-metadata`, `telemetry/events`, `notifications/preferences`, and `gemini/research` (including using `effectiveSubjectId` for downstream re-evaluation). |
| [.env.example](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/.env.example) | Documented safe placeholder `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` template entries. |
