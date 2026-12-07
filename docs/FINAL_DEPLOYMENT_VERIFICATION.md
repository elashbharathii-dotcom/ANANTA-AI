# ANANTA AI — Final Live Deployment Verification Report

**Verification Date:** 2026-12-07T09:08Z (`14:38 IST`)  
**Verified Git Commit:** `f2d7241` (`main` pushed to `origin/main`)  
**Live Frontend (Vercel):** `https://ananta-ai-xi.vercel.app/`  
**Live Backend (Render):** `https://ananta-ai-backend-vujq.onrender.com`

---

## 1. Live Vercel & Render Endpoint Verification

| Target / Endpoint | Method | HTTP Status | Observed Verification Evidence | Status |
|---|---|---:|---|---|
| **Vercel Root App (`/`)** | `GET` | **200** | Served chunked Vite assets `assets/index-CHZvQeZ9.js`, `assets/vendor-react-Cfgd4N0N.js`, `assets/vendor-dexie-D3pK1Ihe.js`, `assets/vendor-validation-CnaPC1XE.js`, `assets/vendor-supabase-ptLrTJHV.js`, `assets/vendor-icons-tRnVOPCg.js`; `HSTS: max-age=63072000; includeSubDomains; preload`; `X-Frame-Options: DENY`; `X-Content-Type-Options: nosniff`; CSP `connect-src` includes `https://*.supabase.co wss://*.supabase.co` & `frame-ancestors 'none'` | **Verified** |
| **Live Headless Edge Browser Hydration (`https://ananta-ai-xi.vercel.app/`)** | `msedge.exe --headless=new --dump-dom` | `EXIT=0` | `50,891` chars hydrated DOM; `HAS_TITLE=True`, `HAS_UI=True`, `HAS_ERR=False` (no ErrorBoundary) | **Verified** |
| **Vercel Proxy `/api/v1/opportunities?limit=5`** | `GET` | **200** | `content-type: application/json; charset=utf-8`, `itemsCount: 5` (valid JSON, not HTML) | **Verified** |
| **Render `/api/v1/health`** | `GET` | **200** | `acao: https://ananta-ai-xi.vercel.app`, `content-encoding: br`, `referrer-policy: strict-origin-when-cross-origin`, `corp: cross-origin`; `dbDriver: "pg"`, `remotePostgresConnected: true`, `dbLatencyMs: 251.82`, `migrationsApplied: 29`, `rlsEnabledTablesCount: 47`, `rlsPoliciesCount: 58`, `requiredModulesPresent: 19`, `productionStrictMode: true`, `aiProvider: "google_genai:gemini-3.5-flash-lite"`, `geminiLiveModel: "gemini-3.8-live"`, `catalogCount: 529`, `catalogVerifiedCount: 529`, `missingEnvVars: []` | **Verified** |
| **Render `/api/v1/gemini/status?probe=true`** | `GET` | **200** | `status: "CONNECTED"`, `model: "gemini-3.5-flash-lite"`, `liveModel: "gemini-3.8-live"`, `liveApiVersion: "v1beta"`, `liveSupported: true`, `latencyMs: 1439` | **Verified** |
| **Render `/api/v1/discovery/query`** | `POST` | **200** | `acao: https://ananta-ai-xi.vercel.app`, grounded results returned cleanly (`executionMode: "deterministic_local"` when catalog filter matched without AI call) | **Verified** |
| **Render `/api/v1/assistant/chat`** (`aiConsentGranted: true`) | `POST` | **200** | `geminiUsed: true`, `geminiModel: "gemini-3.5-flash-lite"`, `executionMode: "ai_model"`, `fallbackUsed: false`, `matchedCount: 6` | **Verified** |
| **Render `/api/v1/auth/google/url`** | `GET` | **200** | `x-ratelimit-limit: 20`, `x-ratelimit-remaining: 18` | **Verified** |
| **Render Unauthenticated Admin/IDOR Guards** | `GET` / `POST` | **401** | `/api/v1/admin/dashboard` -> `401`; `/api/v1/student/applications` -> `401`; `POST /api/v1/student/onboarding` -> `401 SESSION_AUTH_REQUIRED` | **Verified** |

---

## 2. Production OAuth Configuration Finding & Action Item

- On local backend (`http://127.0.0.1:8787/api/v1/auth/google/status`), `publicClientConfig` returns `{ supabaseUrl, supabaseAnonKey: "sb_publishable_..." }` cleanly and `Tests` verify end-to-end PKCE singleton state.
- On live Render (`https://ananta-ai-backend-vujq.onrender.com/api/v1/auth/google/status`):
  - `status: 200`, `containsSecretPrefix: false`, `redirectValid: true`, `defaultRedirectUri: "https://ananta-ai-backend-vujq.onrender.com/api/v1/auth/google/callback"`.
  - **Observed Production Config Gap:** `publicClientConfig` returned `null` while `/api/v1/health` showed `missingEnvVars: []` (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` non-empty), and `missing` reported `["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]`. Because `server/src/app.ts` refuses to expose `SUPABASE_ANON_KEY` if it starts with `sb_secret_`, carries a `service_role` JWT claim, or matches `SUPABASE_SERVICE_ROLE_KEY`, Render's `SUPABASE_ANON_KEY` env var currently mirrors a secret/service key rather than the public `sb_publishable_...` / `anon` key — so the backend intentionally blocked leaking it.
- **Required Render / Vercel / Supabase Dashboard Action (Secret-Safe):**
  1. Set **Render** `SUPABASE_ANON_KEY` (and optionally **Vercel** `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY`) to the public **anon / publishable (`sb_publishable_...`)** key only.
  2. Optionally set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` in Render if server-side direct OAuth status checks should report `configured: true`, and ensure **Supabase Dashboard -> Authentication -> URL Configuration** includes `https://ananta-ai-xi.vercel.app` and `https://ananta-ai-xi.vercel.app/**`.
