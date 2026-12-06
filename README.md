<div align="center">

<!-- 1. Project Banner -->
<img src="docs/branding/ananta-banner.svg" alt="ANANTA AI — Dream. Discover. Achieve." width="100%" />

<br /><br />

<!-- 2. Project Logo -->
<img src="docs/branding/ananta-logo.svg" alt="ANANTA AI Logo" width="110" />

<!-- 3. Project Name -->
# ANANTA AI

<!-- 4. Tagline -->
### **Dream. Discover. Achieve.**

<!-- 5. Description -->
**An intelligent, privacy-first unified platform helping Indian students discover verified scholarships, central and state government welfare schemes, private fellowships, internships, and career pathways — backed by deterministic eligibility verification, Google Gemini guidance, a zero-trust Document Vault, and an end-to-end Application Continuity System.**

<!-- 6. GitHub Badges -->
[![CI](https://github.com/elashbharathii-dotcom/ANANTA-AI/actions/workflows/ci.yml/badge.svg)](https://github.com/elashbharathii-dotcom/ANANTA-AI/actions/workflows/ci.yml)
[![Tests](https://github.com/elashbharathii-dotcom/ANANTA-AI/actions/workflows/tests.yml/badge.svg)](https://github.com/elashbharathii-dotcom/ANANTA-AI/actions/workflows/tests.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-1455E8.svg)](./LICENSE)
[![React 19](https://img.shields.io/badge/React-19-2563EB.svg?logo=react&logoColor=white)](https://react.dev/)
[![Fastify 5](https://img.shields.io/badge/Fastify-5-0B2E8A.svg?logo=fastify&logoColor=white)](https://fastify.dev/)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL%20%2B%20Auth-3ECF8E.svg?logo=supabase&logoColor=white)](https://supabase.com/)
[![Google Gemini](https://img.shields.io/badge/Google-Gemini%203.5%20Flash--Lite-4285F4.svg?logo=googlegemini&logoColor=white)](https://ai.google.dev/)

</div>

---

<!-- 7. Table of Contents -->
## Table of Contents

- [Project Overview](#project-overview)
- [Problem Statement](#problem-statement)
- [Proposed Solution](#proposed-solution)
- [Project Objectives](#project-objectives)
- [Key Features](#key-features)
- [Unique Selling Points](#unique-selling-points)
- [Screenshots](#screenshots)
- [Demo GIF / Video](#demo-gif--video)
- [Live Demo Link](#live-demo-link)
- [Technology Stack](#technology-stack)
- [System Architecture](#system-architecture)
- [Architecture Diagram](#architecture-diagram)
- [Data Flow Diagram](#data-flow-diagram)
- [AI Model Architecture](#ai-model-architecture)
- [Folder Structure](#folder-structure)
- [Prerequisites](#prerequisites)
- [Installation Guide](#installation-guide)
- [Environment Variables](#environment-variables)
- [Database Configuration](#database-configuration)
- [API Documentation](#api-documentation)
- [API Endpoints](#api-endpoints)
- [Authentication Guide](#authentication-guide)
- [Usage Instructions](#usage-instructions)
- [Testing Instructions](#testing-instructions)
- [Test Coverage](#test-coverage)
- [Performance Benchmarks](#performance-benchmarks)
- [Deployment Guide](#deployment-guide)
- [Security Features](#security-features)
- [Privacy Policy](#privacy-policy)
- [Known Limitations](#known-limitations)
- [Future Roadmap](#future-roadmap)
- [Project Milestones](#project-milestones)
- [Contributing Guidelines](#contributing-guidelines)
- [Code of Conduct](#code-of-conduct)
- [License](#license)
- [Acknowledgements](#acknowledgements)
- [Contributors](#contributors)
- [Contact Information](#contact-information)
- [Support](#support)

---

## Project Overview

**ANANTA AI** unifies verified opportunity discovery, deterministic scholarship rule evaluation, bilingual AI mentorship (English & Tamil), private encrypted document storage, consent-gated application drafting, and timezone-aware deadline continuity into a single coherent platform built specifically for the Indian education ecosystem.

Unlike generic LLM wrappers that guess scholarship rules or invent deadlines, ANANTA AI strictly separates **verified authoritative records** (in PostgreSQL/Supabase) and **deterministic eligibility computation** (`eligibilityEngine.ts`) from **Google Gemini synthesis** (`GeminiProvider` & 8 specialized agents).

---

## Problem Statement

Indian students across high school, diploma, undergraduate, postgraduate, PhD, and vocational tracks lose crores in unclaimed scholarship funding every year due to:
1. **Severe Fragmentation**: Schemes are scattered across NSP (`scholarships.gov.in`), AICTE, UGC, 35+ state/UT portals (`TN e-District`, `MahaDBT`, `e-Kalyan`, `SSP`, etc.), corporate CSR foundations, and university trusts.
2. **Opaque Eligibility**: Complex income, domicile, marks, social category, and disability conditions leave students unsure whether they truly qualify before investing days gathering certificates.
3. **Document Friction & Privacy Risk**: Sensitive certificates (income, community, Aadhaar-masked records, mark sheets) are frequently misplaced, expired, or uploaded unsafely.
4. **Missed Deadlines & Broken Continuity**: Students abandon applications midway when returning across sessions without saved checklists, recent views, or deadline change alerts.

---

## Proposed Solution

ANANTA AI bridges discovery to confirmed submission via:
- **Verified Catalog Engine**: `535` real records (`529` officially verified across government, CSR, and nonprofit sources) with `100%` `https://` source provenance. See [Problem Statement Alignment](docs/PROBLEM_STATEMENT_ALIGNMENT.md) and [Evaluation Audit](docs/ANANTA_AI_EVALUATION_AUDIT.md).
- **12-Criterion Deterministic Eligibility Engine**: Computes 4 honest statuses (`Eligible`, `Possibly Eligible`, `More Info Required`, `Not Eligible`) with satisfied/unverified/missing conditions and exact missing Vault documents.
- **Unified Gemini Intelligence Platform**: 8 specialized domain agents explaining rules, comparing schemes, extracting document metadata (always gated by student confirmation), and drafting personal statements.
- **Zero-Trust Private Document Vault**: Private storage buckets (`public = false`), magic-byte & EICAR/script malware scanning, short-lived HMAC signed downloads, expiry alerts, and minor guardian safeguards.
- **Real Application Continuity & 9-Status Tracker**: Supports Official API adapters, Authorized Partner integrations, Guided Official Portal handoffs (never storing passwords/OTPs or fabricating submission confirmation), and multi-channel timezone-aware reminders.

---

## Project Objectives

1. Eliminate misinformation by never inventing deadlines, award values, or official portal submission confirmations.
2. Enforce **100% Row Level Security (RLS)** (`47/47` tables in `public` schema, `58` active RLS policies) and strict student data ownership.
3. Respect portal terms of service — guide students through official CAPTCHA/OTP gates rather than bypassing security controls.
4. Preserve seamless cross-session continuity (saved opportunities, consented AI chats, checklists, drafts, eligibility history, notifications, and recently viewed schemes).

---

## Key Features

- **Google OAuth 2.0 + Supabase Auth**: Session persistence, automatic token refresh, global session revocation, account deletion, and protected routes.
- **6-Step Progressive Onboarding**: Profile completion tracking with guardian consent checks for underage minors (`< 18`).
- **Multi-Faceted National Discovery**: Filter by sector, category, state/UT (`35` States/UTs), provider, deadline window, academic year, and sort order (`award_desc`, `deadline_asc`, `verified_recent`).
- **Deterministic Eligibility & Match History**: Automatic re-evaluation when profiles or documents change, persisted in `eligibility_match_history`.
- **Unified Gemini Assistant Drawer**: Contextual guidance across Dashboard, Discover, Vault, Application Prep, and Onboarding (`English` + `Tamil`).
- **Private Student Document Vault**: Encrypted client Vault + server private storage, file validation (`PDF`, `JPEG`, `PNG`, `WEBP`), expiry alerts, replacement history, and checklists.
- **8-Step Application Assistant & 9-Status Tracker**: `Draft` -> `Preparing` -> `Ready for review` -> `Submitted` -> `Under review` -> `Additional information required` -> `Approved` / `Rejected` / `Withdrawn`.
- **9-Type Smart Notification & Continuity Engine**: Deadline reminders, upcoming openings, saved updates, status updates, missing/expiring docs, profile completion, eligible matches, official deadline reverifications, and checklist reminders across In-App, Email (when SMTP configured), and Web Push.

---

## Unique Selling Points

| Capability | Typical Chatbot / Aggregator | ANANTA AI |
|---|---|---|
| Eligibility verdict | LLM guesses ("you might qualify") | Deterministic rule engine evaluates 12 exact criteria + shows unmet/unverified conditions |
| Portal security | Asks for or scrapes external credentials | Explicitly rejects credential fields (`HTTP 400 SECURITY_CREDENTIAL_STORAGE_BLOCKED`) & never bypasses OTP/CAPTCHA |
| Submission honesty | Pretends "Submitted" after form fill | Requires real official API receipt or student-entered official acknowledgement evidence (`HTTP 422` guard) |
| Student privacy | Public URLs or unencrypted blobs | Private Supabase bucket (`public = false`) + HMAC signed URLs + malware scanning + 47/47 RLS tables |
| Continuity | Resets on reload | Full snapshot restoration: saved schemes, consented chats, drafts, checklists, assessments & reminders |

---

## Screenshots

| Campus & Opportunity Discovery Artwork | Glassmorphism AI Assistant Asset | Brand & Institutional Portal Header |
| :---: | :---: | :---: |
| <img src="public/images/hero-student-campus.jpg" alt="ANANTA AI Campus Hero Visual" width="280" /> | <img src="public/images/ai-assistant-robot.jpg" alt="ANANTA AI Assistant Robot" width="280" /> | <img src="docs/branding/ananta-banner.svg" alt="ANANTA AI Architecture & Brand Banner" width="280" /> |

> **Honest Visual QA Note**: Application screens are rendered across 13 verified views in `src/App.tsx` and validated through `25` Vitest + React Testing Library UI suites (`51/51` passing). Live headless Chrome screenshot capture requires starting Chrome with `--remote-debugging-port` enabled (`DevToolsActivePort`), which can be run locally via `npm run dev:all`.

---

## Demo GIF / Video

- Interactive local full-stack walkthrough can be launched immediately with `npm run dev:all` (`http://localhost:5173`).
- A recorded walkthrough video/GIF will be attached in `docs/screenshots/` for final hackathon pitch submission.

---

## Live Demo Link

- Local Development Stack: `http://localhost:5173` (Frontend) proxying `/api/*` -> `http://127.0.0.1:8787` (Fastify API).
- Production Deployment Ready Blueprints included: [`vercel.json`](./vercel.json) (Frontend SPA) and [`render.yaml`](./render.yaml) / [`server/Dockerfile`](./server/Dockerfile) (Backend API). See [Deployment Guide](#deployment-guide).

---

## Technology Stack

- **Frontend**: React 19, TypeScript 5.7, Vite 6.1, Tailwind CSS v4, Lucide Icons, Dexie 4 (IndexedDB) + Web Crypto + OPFS Worker
- **Backend**: Node.js 22 LTS, Fastify 5, Zod 3, `@fastify/helmet`, `@fastify/cors`, `@fastify/rate-limit`, `pg`, `@electric-sql/pglite`, `pg-boss`
- **Database & Auth**: Supabase PostgreSQL 15/16+, Supabase Auth (Google OAuth 2.0 + JWT), Supabase Private Storage
- **AI Engine**: Google Gemini (`@google/genai`, `gemini-3.5-flash-lite`, plus Live API `gemini-3.8-live` on `v1beta`) with centralized guardrail & fallback orchestration
- **Testing & QA**: Vitest 3, React Testing Library, `jsdom`, `fake-indexeddb`, Fastify `app.inject()` integration suite

---

## System Architecture

ANANTA AI employs a layered, security-first full-stack architecture:
1. **Presentation Layer (`src/ui/`)**: Glassmorphism SPA following a locked reference dashboard grid, accessible `StatusBadge`/`Button` primitives, and 13 navigable workspace routes.
2. **Client Vault & Resilience (`src/vault/`)**: Local-first encrypted Dexie store + OPFS file worker paired seamlessly with server synchronization.
3. **API Gateway (`server/src/app.ts`)**: Fastify API enforcing Helmet security headers, strict CORS origin checks, tiered rate limiting, bearer/Supabase JWT verification, `Cache-Control` policies, and structured error envelopes.
4. **Intelligence & Workflow Layer (`server/src/engine/`, `server/src/gemini/`, `server/src/execution/`)**: Deterministic rule evaluator, 8 Gemini agents, sandbox/official portal execution adapters, and timezone-aware notification scheduler.
5. **Persistence Layer (`server/migrations/001–029`)**: PostgreSQL / PGlite schema with 100% RLS coverage across all 47 `public` tables, audit history tables, and checksum-verified backup CLI.

---

## Architecture Diagram

```mermaid
flowchart TB
    User["Student / Applicant Browser"] -->|"HTTPS + OAuth / JWT"| SPA["React 19 + Vite SPA (Vercel)"]
    SPA -->|"Encrypted Local Vault"| OPFS["Dexie + Web Crypto OPFS"]
    SPA -->|"/api/v1/* (REST + SSE)"| API["Fastify 5 API Server (Render / Docker)"]

    subgraph BackendCore["ANANTA AI Backend Core"]
        API --> Auth["AuthService + RBAC"]
        API --> Elig["12-Rule Deterministic Eligibility Engine"]
        API --> AppWF["8-Step Application & Evidence Engine"]
        API --> Notif["Stage 9 Deadline & Continuity Engine"]
        API --> GeminiHub["Unified Gemini Provider + 8 Agents"]
        API --> VaultSvc["Private Document Vault + Malware Scanner"]
    end

    Auth <--> SupabaseAuth["Supabase Auth (Google OAuth 2.0)"]
    VaultSvc <--> Storage["Supabase Private Bucket (public=false)"]
    GeminiHub <--> GoogleGemini["Google Gemini 3.5 Flash-Lite & 3.8 Live API"]
    BackendCore <--> DB[("Supabase PostgreSQL 15/16+ (47 RLS Tables, 29 Migrations)")]
    Notif --> Jobs["pg-boss / Scheduled Maintenance Sweeper"]
```

---

## Data Flow Diagram

```mermaid
sequenceDiagram
    actor Student
    participant UI as React Frontend
    participant API as Fastify API
    participant Engine as Deterministic Rule Engine
    participant Gemini as Gemini Application Agent
    participant DB as PostgreSQL (RLS)

    Student->>UI: Sign in via Google OAuth / Email
    UI->>API: GET /api/v1/continuity/snapshot
    API->>DB: Query saved schemes, drafts, checklists, notifications
    DB-->>UI: Restored Student Continuity Snapshot

    Student->>UI: Select scholarship & click Check Eligibility
    UI->>API: POST /api/v1/eligibility/evaluate
    API->>Engine: Evaluate 12 criteria against DB profile + Vault docs
    Engine-->>API: Deterministic status + verified source citation
    API-->>UI: Eligibility breakdown (never overridden by AI)

    Student->>UI: Click Assist with Gemini
    UI->>API: POST /api/v1/applications/assist-prepare
    API->>Gemini: Draft personal statement (non-PII context)
    Gemini-->>UI: Editable statement + missing doc checklist
    Student->>UI: Confirm accuracy + legal declarations
    UI->>API: POST /api/v1/applications/:id/submit
    API->>DB: Persist channel receipt / evidence + audit history
```

---

## AI Model Architecture

```mermaid
flowchart LR
    Query["Student Prompt / Context"] --> Guard["Prompt-Injection Sanitizer & PII Scrubber"]
    Guard --> Router["Stage6GeminiAgentHub (8 Specialized Agents)"]
    Router --> DBRead["Grounded DB & Eligibility Fetcher"]
    DBRead --> Engine["Deterministic Rules Verdict"]
    Engine -->|"Read-only Truth"| Provider["Unified GeminiProvider (@google/genai)"]
    Query --> Provider
    Provider -->|"Online + Valid Key"| LLM["gemini-3.5-flash-lite / gemini-3.8-live (v1beta)"]
    Provider -->|"Offline / Fallback"| DetFallback["Grounded Deterministic Guidance"]
    LLM --> Audit["gemini_agent_audit_logs (Latency, Model, Consent)"]
    DetFallback --> Audit
```

---

## Folder Structure

```text
ANANTA-AI/
├── .github/
│   ├── workflows/               # CI, automated test suite, and deployment checks
│   ├── ISSUE_TEMPLATE/          # Bug report and feature request YAML templates
│   ├── PULL_REQUEST_TEMPLATE.md
│   └── dependabot.yml
├── ai/                          # AI documentation & architecture guides
├── database/                    # Database guides linking migrations, schemas & seeders
├── docs/
│   ├── branding/                # Vector logo (ananta-logo.svg) & banner (ananta-banner.svg)
│   ├── diagrams/                # Architecture documentation diagrams
│   ├── screenshots/             # Visual preview assets directory
│   ├── PROJECT_AUDIT.md         # Stage 1 comprehensive codebase & security audit
│   ├── PROJECT_PROGRESS.md      # Sequential stage completion tracker
│   ├── ARCHITECTURE.md          # Detailed technical architecture specification
│   ├── API.md                   # Complete REST & SSE endpoint reference
│   ├── TESTING.md               # Test suites, scopes & coverage summary
│   ├── DEPLOYMENT.md            # Production hosting & recovery runbook
│   ├── SETUP.md                 # Local developer onboarding guide
│   └── ROADMAP.md               # Future milestones & production roadmap
├── public/
│   ├── favicon.svg              # Vector ANANTA AI favicon
│   └── images/                  # UI photography and card illustrations
├── scripts/                     # Dev orchestration (dev-all.mjs)
├── server/
│   ├── migrations/              # 29 sequential idempotent SQL migrations (001–029)
│   ├── src/                     # Fastify API, auth, eligibility, Gemini, vault, jobs
│   ├── tests/                   # 27 backend Vitest suites (87 test cases)
│   ├── Dockerfile               # Production container build
│   └── .env.example
├── src/                         # React 19 frontend, encrypted vault, dashboard UI
├── tests/                       # 25 frontend Vitest suites (51 test cases)
├── render.yaml                  # Backend hosting blueprint
├── vercel.json                  # Frontend SPA hosting + HSTS security headers
├── CHANGELOG.md
├── CODE_OF_CONDUCT.md
├── CONTRIBUTING.md
├── LICENSE
├── SECURITY.md
└── README.md
```

---

## Prerequisites

- **Node.js** `20.x` or `22.x` LTS
- **npm** `10+`
- Optional for managed cloud production:
  - **Supabase** project (PostgreSQL + Auth + Private Storage bucket `student-private-documents`)
  - **Google Cloud Console** OAuth 2.0 Web Client
  - **Google AI Studio / Vertex** `GEMINI_API_KEY`

---

## Installation Guide

```bash
# 1. Clone the repository
git clone https://github.com/elashbharathii-dotcom/ANANTA-AI.git
cd ANANTA-AI

# 2. Install frontend and backend dependencies
npm install
npm --prefix server install

# 3. Prepare environment files
cp .env.example .env
cp server/.env.example server/.env

# 4. Run database migrations (uses embedded PGlite if DATABASE_URL is empty)
npm --prefix server run migrate

# 5. Start full-stack dev servers
npm run dev:all
```

---

## Environment Variables

See [`.env.example`](./.env.example) and [`server/.env.example`](./server/.env.example):

| Variable | Scope | Required In Prod | Purpose |
|---|---|---|---|
| `DATABASE_URL` | Backend | **Yes** | Managed Supabase PostgreSQL connection string (`pglite` locally if blank) |
| `SUPABASE_URL` | Backend | **Yes** | Supabase project HTTPS base URL |
| `SUPABASE_ANON_KEY` | Backend | **Yes** | Supabase anon public key for Auth flows |
| `SUPABASE_SERVICE_ROLE_KEY` | Backend | **Yes** | Server-only admin/storage secret (never exposed to browser) |
| `AUTH_SECRET` | Backend | **Yes** | `>= 32`-char secret signing local JWTs & signed vault URLs |
| `ADMIN_API_TOKEN` | Backend | **Yes** | `>= 32`-char bearer secret protecting Admin & Reverify APIs |
| `CORS_ORIGIN` | Backend | **Yes** | Exact allowed HTTPS frontend origin(s) |
| `GEMINI_API_KEY` | Backend | **Yes** | Google Gemini API key (`GEMINI_MODEL=gemini-3.5-flash-lite`, `GEMINI_LIVE_MODEL=gemini-3.8-live`) |
| `GOOGLE_CLIENT_ID` / `SECRET` / `REDIRECT_URI` | Backend | **Yes** | Google OAuth 2.0 credentials & authorized callback URI |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_FROM` | Backend | Optional | Email digest relay (In-App & Push remain active if omitted) |
| `VITE_API_BASE_URL` | Frontend | Production | Deployed HTTPS API origin for Vite production build |

---

## Database Configuration

- **Migrations**: Sequential SQL files [`server/migrations/001_initial_schema.sql`](./server/migrations/001_initial_schema.sql) through [`027_stage10_production_hardening_and_retention.sql`](./server/migrations/027_stage10_production_hardening_and_retention.sql).
- **Consolidated Bundle**: Automatically generated idempotent schema script at `server/.data/supabase_full_schema.sql`.
- **RLS Enforcement**: Every table in `public` (`47/47`) has Row Level Security enabled with `58` strict ownership and access policies.
- **Logical Backup & Checksum Verification**:
  ```bash
  npm --prefix server run backup
  npx --prefix server tsx src/db/backupRestoreCli.ts --verify server/.data/backups/<backup-file>.json
  ```

---

## API Documentation

Full interactive endpoint specifications, payloads, error codes, and auth requirements are documented in [`docs/API.md`](./docs/API.md).

---

## API Endpoints

Key grouped endpoints (all `/api/v1/*`):
- **Health & Monitoring**: `GET /api/v1/health`, `GET /api/v1/health/supabase`, `GET /api/v1/health/production-readiness`
- **Auth & Sessions**: `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `GET /api/v1/auth/google/url`, `POST /api/v1/auth/google/exchange`, `POST /api/v1/auth/refresh`, `POST /api/v1/auth/logout`, `DELETE /api/v1/auth/account`
- **Catalog & Discovery**: `GET /api/v1/opportunities`, `GET /api/v1/opportunities/:id`, `GET /api/v1/catalog/stats`, `POST /api/v1/discovery/query`
- **Student Profile & Eligibility**: `GET /api/v1/student/profile`, `POST /api/v1/student/onboarding`, `POST /api/v1/eligibility/evaluate`, `GET /api/v1/eligibility/history`
- **Gemini AI Hub**: `GET /api/v1/gemini/agents`, `POST /api/v1/gemini/agents/:agentId/run`, `POST /api/v1/gemini/compare`, `POST /api/v1/gemini/assist`
- **Document Vault**: `POST /api/v1/documents/vault/upload`, `GET /api/v1/documents/vault`, `POST /api/v1/documents/vault/:docId/signed-url`, `GET /api/v1/documents/vault/:docId/download`, `DELETE /api/v1/documents/vault/:docId`
- **Applications & Tracking**: `POST /api/v1/applications/assist-prepare`, `POST /api/v1/applications/draft`, `POST /api/v1/applications/:id/review`, `POST /api/v1/applications/:id/submit`, `POST /api/v1/applications/:id/evidence`, `PATCH /api/v1/applications/:id/status`
- **Notifications & Continuity**: `GET /api/v1/notifications`, `POST /api/v1/notifications/preferences`, `POST /api/v1/notifications/dispatch`, `GET /api/v1/continuity/snapshot`, `POST /api/v1/continuity/recently-viewed`

---

## Authentication Guide

1. **Email/Password or Google OAuth**: Students click **Sign In** -> **Continue with Google** (or register with email).
2. **OAuth Exchange**: Redirect callback (`?code=` or `#access_token=`) exchanges cleanly via `/api/v1/auth/google/exchange`.
3. **Protected Routes**: All student-owned endpoints require a valid bearer session and bind access to `owner.syncSubjectId` / RLS claims.
4. **Account Lifecycle**: Automatic token refresh before expiry, global logout (`revoked_tokens`), and permanent account deletion.

---

## Usage Instructions

1. **Sign In & Onboard**: Complete the 6-step Student Profile (basic details, education, income/category only when applicable, goals, consent).
2. **Discover & Check Eligibility**: Browse 529+ verified opportunities by state, sector, or deadline; click any scholarship to view its 12-criterion eligibility breakdown and official `https://` source link.
3. **Upload Required Certificates**: Add mark sheets, income, or community certificates in the **Document Vault** (`AI Extraction` shows suggestions for you to confirm — never auto-verified).
4. **Prepare & Apply**: Open **Prepare Application**, click **Assist with Gemini** to draft a personal statement, complete **Student Accuracy Review**, accept declarations, submit via Official API (if connected) or Guided Official Portal, and record your acknowledgement reference.
5. **Resume Anytime**: Visit **Continuity Hub** & **Notifications** to restore saved scholarships, checklists, drafts, consented AI chats, and timezone-aware reminders.

---

## Testing Instructions

```bash
# TypeScript validation (frontend & backend)
npm run typecheck
npm --prefix server run typecheck

# Frontend unit & UI component suites (Vitest + Testing Library)
npm test

# Backend integration, RLS, security & workflow suites (Vitest + PGlite)
npm --prefix server test

# Production SPA build check
npm run build
```

---

## Test Coverage

Observed results from latest verification suite:
- **Frontend TypeScript (`tsc --noEmit`)**: `0` errors (`exit 0`)
- **Backend TypeScript (`server/tsc --noEmit`)**: `0` errors (`exit 0`)
- **Frontend Test Suite (`npm test`)**: **`25 passed (25)`** files, **`51 passed (51)`** tests
- **Backend Test Suite (`npm --prefix server test`)**: **`27 passed (27)`** files, **`85 passed | 2 skipped (87)`** tests *(2 tests requiring live external `GEMINI_API_KEY` / remote `DATABASE_URL` skip automatically when offline/unset)*
- **Production Bundle (`npm run build`)**: Clean `dist/` production bundle built cleanly (`exit 0`)

---

## Performance Benchmarks

Observed metrics in local environment (never extrapolated):
- **Database Health Probe Latency (`pglite` embedded)**: `~49.7 ms – 64.2 ms` (`migrationsApplied: 29`, `indexes: 131`)
- **API Caching**: `Cache-Control: public, max-age=60, stale-while-revalidate=120` on public catalog/stats endpoints; `no-store, private` strictly enforced on sensitive endpoints.
- **Pagination**: `12` scholarship cards per page in UI discovery (`offset` / `limit` enforced on backend).

---

## Deployment Guide

See [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) and [`DEPLOYMENT_AND_RECOVERY.md`](./DEPLOYMENT_AND_RECOVERY.md) for full step-by-step cloud deployment across **Vercel** (`vercel.json`), **Render / Docker** (`render.yaml`, `server/Dockerfile`), **Supabase**, and disaster recovery checklists.

---

## Security Features

- **100% RLS Coverage**: `47/47` tables in `public` with `58` active RLS policies.
- **No Secret Exposure**: Secret scan verified `0` hardcoded keys across `src/` and `server/src/`.
- **Anti-Credential Guard**: `assertNoCredentialFields()` prevents saving external passwords, OTPs, PINs, or CAPTCHA bypasses.
- **Malware & Magic-Byte Scanning**: Validates PDF/Image file headers and blocks `EICAR`, `MZ`, `ELF`, and `<script>` payloads.
- **HTTP Hardening & Rate Limiting**: `@fastify/helmet`, strict HTTPS CORS, HSTS on Vercel, global `120 req/min` + tight per-route limits (`8–30 req/min`), and SSRF allowlist checks.

---

## Privacy Policy

- **Purpose Limitation & Data Minimization**: Only eligibility-relevant fields are collected during progressive onboarding.
- **Explicit Consented Retention**: AI conversation histories appear in Continuity Hub **only** where `consent_granted = TRUE`.
- **Minor Protection**: Students under 18 require verified guardian consent (`guardian_consent_granted`) before sensitive document processing.
- **Retention Schedule**: Automated policies in `data_retention_policies` (`027_stage10_production_hardening_and_retention.sql`).

---

## Known Limitations

1. **Managed Remote Postgres Not Yet Active Locally**: `DATABASE_URL` in `server/.env` is currently blank, so local runs use embedded PGlite; pushing schema migrations to remote Supabase requires entering `DATABASE_URL` and running `npm --prefix server run migrate`.
2. **External Portal API Coverage**: Most Indian scholarship portals (including NSP) do not expose public submission APIs; those schemes operate strictly via **Guided Official Portal** handoff (`requiresHumanGate`) rather than unverified scraping/automation.
3. **Optional SMTP Relay**: `SMTP_HOST` / `SMTP_FROM` are not configured locally; notification alerts deliver In-App and Web Push cleanly, logging Email status transparently as `skipped_unconfigured`.
4. **Live Chrome DevTools Attach**: Automated browser UI inspection in Chrome requires Chrome launched with remote debugging enabled (`DevToolsActivePort`).
5. **Single Main JS Bundle Chunk**: Frontend Vite build emits a single `~988 kB` JS chunk (`262.74 kB` gzipped); route-level `React.lazy` splitting is slated for the next release.

---

## Future Roadmap

See [`docs/ROADMAP.md`](./docs/ROADMAP.md) for post-hackathon milestones including Digilocker document verification integration, authorized state-portal webhooks, Redis distributed rate-limiting, route-level code splitting, and Hindi UI expansion.

---

## Project Milestones

- **M1 (v1.0.0 Stages 1–3)**: Supabase Schema (`001–021`), Google OAuth 2.0, 6-Step Onboarding & Reference UI
- **M2 (v1.0.0 Stages 4–6)**: `538` National Opportunities (`35` States/UTs), 12-Rule Eligibility Engine, 8 Gemini Agents
- **M3 (v1.0.0 Stages 7–9)**: Zero-Trust Document Vault, 8-Step Application & Evidence Workflow, 9-Alert Continuity Engine
- **M4 (v1.0.0 Stage 10 / ANANTA AI 3.0–4.0)**: Production Hardening, Official Visuals & Real Application Engine (`027–029`), SHA-256 Backup CLI, Official Institutional UI Visuals, 9-Status Confirmation-Guarded Tracker, and 5-Intent NL Assistant

---

## Contributing Guidelines

Contributions are welcome! Please read [`CONTRIBUTING.md`](./CONTRIBUTING.md) before submitting Pull Requests.

---

## Code of Conduct

All contributors must adhere to our [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md).

---

## License

Licensed under the **MIT License** — see [`LICENSE`](./LICENSE).

---

## Acknowledgements

- **Authoritative Data Portals**: National Scholarship Portal (`scholarships.gov.in`), Ministry of Education, AICTE, UGC, `data.gov.in`, and official State/UT welfare & scholarship directorates.
- **Core Open-Source Ecosystem**: React, Fastify, Supabase, PostgreSQL, PGlite, Tailwind CSS, Vitest, and Google `@google/genai`.

---

## Contributors

- **Elash Bharathi** ([@elashbharathii-dotcom](https://github.com/elashbharathii-dotcom)) — Creator, Architect & Lead Developer

---

## Contact Information

- **GitHub Repository**: https://github.com/elashbharathii-dotcom/ANANTA-AI
- **Issues & Bug Reports**: https://github.com/elashbharathii-dotcom/ANANTA-AI/issues
- **Security Disclosures**: https://github.com/elashbharathii-dotcom/ANANTA-AI/security/advisories/new

---

## Support

If ANANTA AI helps students discover verified educational funding, consider starring the repository, reporting broken official scheme links via [Issue Templates](./.github/ISSUE_TEMPLATE/bug_report.yml), or reviewing open roadmap items in [`docs/ROADMAP.md`](./docs/ROADMAP.md).
