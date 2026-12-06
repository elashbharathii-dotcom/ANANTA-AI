# ANANTA AI — API Reference (`/api/v1/*`)

Base URL (local dev): `http://127.0.0.1:8787` (proxied from `http://localhost:5173/api`).

## 1. Health & Diagnostics
| Method | Endpoint | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/health` | Public | DB driver (`pg`/`pglite`), migrations count, RLS counts, catalog totals |
| `GET` | `/api/v1/health/supabase` | Public | Supabase env validation, OAuth config check, live probe |
| `GET` | `/api/v1/health/production-readiness` | Public | Full launch readiness JSON (no secrets exposed) |

## 2. Authentication & Session Lifecycle
| Method | Endpoint | Rate Limit | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/auth/register` | `10/min` | Register student user & receive session token |
| `POST` | `/api/v1/auth/login` | `10/min` | Email/password login |
| `GET` | `/api/v1/auth/google/url` | Public | Generate Google OAuth PKCE authorization URL |
| `POST` | `/api/v1/auth/google/exchange` | Public | Exchange OAuth `?code=` / token into session |
| `POST` | `/api/v1/auth/refresh` | `15/min` | Rotate access token cleanly |
| `GET` | `/api/v1/auth/me` | Bearer | Current authenticated user profile (`no-store`) |
| `POST` | `/api/v1/auth/logout` | Bearer | Revoke current or all user sessions (`revoked_tokens`) |
| `DELETE` | `/api/v1/auth/account` | Bearer | Permanent account & private record deletion |

## 3. Opportunities, Catalog & Discovery
| Method | Endpoint | Caching / Notes |
|---|---|---|
| `GET` | `/api/v1/opportunities` | `Cache-Control: public, max-age=60`; supports `provider`, `regionCode`, `sector`, `category`, `sortBy`, `limit`, `offset` |
| `GET` | `/api/v1/opportunities/:id` | Detailed scheme record, eligibility predicates, benefits, deadlines, official links |
| `GET` | `/api/v1/catalog/stats` | Live total, verified, govt/private/nonprofit & source counts |
| `POST` | `/api/v1/discovery/query` | Natural language + multi-facet deterministic discovery |

## 4. Onboarding & Deterministic Eligibility Engine
| Method | Endpoint | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/student/profile` | Bearer | Load onboarding state, completion %, consent flags |
| `POST` | `/api/v1/student/onboarding` | Bearer | Persist progressive Steps 1–6 & re-evaluate matches |
| `POST` | `/api/v1/eligibility/evaluate` | Bearer | Evaluate 1 or all schemes deterministically |
| `GET` | `/api/v1/eligibility/history` | Bearer | Immutable match reassessment audit trail |

## 5. Google Gemini Intelligence Platform
| Method | Endpoint | Rate Limit | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/gemini/status` | Public | Classified live Gemini & `v1beta` Live model connectivity diagnostic (`?probe=true&refresh=true`, cached 60s) |
| `GET` | `/api/v1/gemini/agents` | Public | Metadata for all 8 specialized Gemini agents |
| `POST` | `/api/v1/gemini/agents/:agentId/run` | `30/min` | Execute specific agent (`scholarship_research`, `eligibility_explanation`, etc.) |
| `POST` | `/api/v1/gemini/compare` | `30/min` | Structured comparison across selected schemes |
| `POST` | `/api/v1/gemini/assist` | `30/min` | Contextual Workspace Drawer assistant (`en` / `ta`) |

## 6. Private Document Vault
| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/v1/documents/vault/upload` | Validate MIME/magic-bytes/malware, store in private bucket |
| `GET` | `/api/v1/documents/vault` | List owner's active documents + expiry status |
| `POST` | `/api/v1/documents/vault/:docId/signed-url` | Issue short-lived HMAC-signed download token |
| `GET` | `/api/v1/documents/vault/:docId/download` | Verify signed token & stream attachment (`nosniff`) |
| `DELETE` | `/api/v1/documents/vault/:docId` | Soft/permanent document deletion + audit log |

## 7. Application Workflow & Tracking
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/v1/applications` | List student applications & evidence |
| `GET` | `/api/v1/applications/:applicationId` | Full application + checklist + status audit timeline |
| `POST` | `/api/v1/applications/assist-prepare` | Gemini draft personal statement, pre-fill & missing info |
| `POST` | `/api/v1/applications/draft` | Save draft (rejects password/OTP fields with `400`) |
| `POST` | `/api/v1/applications/:applicationId/review` | Record explicit student review confirmation (`ready_for_review`) |
| `POST` | `/api/v1/applications/:applicationId/submit` | Submit via Official API or return honest Guided Portal handoff |
| `POST` | `/api/v1/applications/:applicationId/evidence` | Record student official receipt / confirmation evidence |
| `PATCH` | `/api/v1/applications/:applicationId/status` | Update 9-status workflow (requires evidence for `submitted`/`approved`/`rejected`) |

## 8. Notifications & Continuity Snapshot
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/v1/notifications` | Sync 9 alert types & list active unread/read notifications |
| `POST` | `/api/v1/notifications/preferences` | Configure category toggles, channels, timezone & lead days |
| `POST` | `/api/v1/notifications/dispatch` | Idempotent manual reminder sync & multi-channel dispatch |
| `GET` | `/api/v1/notifications/delivery-logs` | View honest In-App / Email / Push delivery outcomes |
| `POST` | `/api/v1/deadlines/:opportunityId/reverify` | Admin RBAC: update deadline, cancel stale jobs & notify users |
| `GET` | `/api/v1/continuity/snapshot` | Full returning-student state snapshot |
| `POST` | `/api/v1/continuity/recently-viewed` | Record viewed scholarship into continuity history |
