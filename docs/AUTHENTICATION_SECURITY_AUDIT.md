# ANANTA AI — Authentication Security Audit

**Audit Date:** 2026-12-07  
**Auditor Role:** Senior Application Security Auditor  
**Verdict:** Production strict authentication and authorization remain **intact and strengthened**; one external Render/Vercel env configuration action item remains cleanly guarded against key leakage.

---

## 1. Cryptographic, Token & Identity Controls Audited

| Security Control | Implementation Location | Verified Behavior | Status |
|---|---|---|---|
| **JWT Signature, `alg`, `exp`, `nbf`, `iss`, `aud` Validation** | [authService.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/auth/authService.ts) | `verifySupabaseBearer()` rejects `alg: none`, expired `exp`, future `nbf`, wrong `aud` (requires `'authenticated'`), and wrong `iss` (requires `${SUPABASE_URL}/auth/v1`) before/alongside `supabaseClient.auth.getUser(token)`. Local HMAC tokens validate `alg === 'HS256'`, `timingSafeEqual` signature, `iss: 'ananta-ai'`, `aud: 'ananta-session'`, `exp`, `revoked_tokens`, and `session_revoked_before`. | **Verified** |
| **Zero Client-Supplied Identity Override (`syncSubjectId`)** | [app.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/app.ts) | `resolveOwnedSubject`, `POST /api/v1/documents/confirm-metadata`, `POST /api/v1/telemetry/events`, `POST /api/v1/notifications/preferences`, `POST /api/v1/gemini/research`, `/api/v1/student/*`, `/api/v1/documents/vault/*`, and `/api/v1/continuity/*` reject cross-subject IDs (`403 FORBIDDEN_SUBJECT_ACCESS`) and always derive `syncSubjectId` from verified `user`. | **Verified** |
| **Secret & Service-Role Isolation** | [supabaseClient.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/db/supabaseClient.ts), [supabaseBrowser.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/lib/supabaseBrowser.ts), [app.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/app.ts#L2987-L3045) | `SUPABASE_SERVICE_ROLE_KEY` stays strictly server-side. Both `/api/v1/auth/google/status` (`isSecretInAnonEnv`) and `isSafePublicSupabaseConfig()` block `sb_secret_` and `service_role` JWTs from ever reaching browser storage. | **Verified** |
| **Consistent HTTP `401` / `403` / `503` / `500` Semantics** | [app.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/app.ts#L247-L276), [errorHandling.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/app/errorHandling.ts) | Missing/invalid/expired/revoked bearer -> `401 UNAUTHORIZED` or `401 SESSION_AUTH_REQUIRED`; insufficient role -> `403 FORBIDDEN_ROLE`; cross-subject access -> `403 FORBIDDEN_SUBJECT_ACCESS`; missing production Supabase public auth on login/register -> `503 SUPABASE_AUTH_NOT_CONFIGURED`; unexpected errors masked in production via `registerGlobalErrorHandler`. | **Verified** |
| **OAuth Redirect Allowlisting & Denial Handling** | [authService.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/auth/authService.ts#L112-L145), [remoteCatalogClient.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/src/agents/remoteCatalogClient.ts#L481-L698) | Rejects arbitrary redirect origins (`400 INVALID_REDIRECT_URI`); restricts origins to configured CORS / production Vercel / localhost allowlist; prevents open redirector abuse and handles `error=access_denied` cleanly without loop. | **Verified** |
| **Brute-Force & Abuse Rate Limiting** | [app.ts](file:///c:/Users/Elash%20bharathi/ANANTA%20AI%20project/server/src/app.ts) | Explicit `max: 20, timeWindow: '1 minute'` rate limits on `/api/v1/auth/register`, `/api/v1/auth/login`, `/api/v1/auth/refresh`, `/api/v1/auth/google/url`, `/api/v1/auth/google/callback`, `/api/v1/auth/google/exchange`, and `max: 8` on reset endpoints. | **Verified** |
| **Production Dependency Security** | `npm audit --omit=dev --audit-level=moderate` | **`found 0 vulnerabilities`** in both root frontend and `server/` production dependencies. | **Verified Clean** |

---

## 2. Security Finding & External Configuration Required

- **Render Env Key Check (`SUPABASE_ANON_KEY`):** On live Render (`https://ananta-ai-backend-vujq.onrender.com/api/v1/auth/google/status`), our secret guard intentionally withheld `publicClientConfig: null`. Verify that **Render** `SUPABASE_ANON_KEY` (and **Vercel** `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`) is set exclusively to the public **`anon` / `sb_publishable_...` key** from Supabase Project Settings -> API (never `service_role` / `sb_secret_...`).
- **Institutional Role Safety:** Public sign-up (`/api/v1/auth/register`) and Google OAuth strictly provision `student` accounts (`403 PRIVILEGED_ROLE_REGISTRATION_FORBIDDEN` for role escalation attempts). No developer sandbox login controls exist in production UI (`AuthModal`, `AdminDashboardPanel`).
