# ANANTA AI — Setup & Local Development Guide

## 1. Prerequisites
- **Node.js**: `v20.x` or `v22.x` LTS (`node -v`)
- **npm**: `v10+` (`npm -v`)
- **Supabase Project** (optional for local offline dev since embedded PGlite works out of the box; required for managed remote PostgreSQL & Google OAuth production)
- **Google Gemini API Key** (optional locally — deterministic fallback runs automatically when offline/unconfigured; required for live Gemini responses)

## 2. Clone & Install

```bash
git clone https://github.com/elashbharathii-dotcom/ANANTA-AI.git
cd ANANTA-AI

npm install
npm --prefix server install
```

## 3. Environment Configuration

Copy templates without committing real credentials:

```bash
cp .env.example .env
cp server/.env.example server/.env
```

Edit `server/.env`:
- Leave `DATABASE_URL=` blank for local embedded PGlite (`server/.data/pglite`), **or** set your managed Supabase Postgres URI for remote PostgreSQL.
- Set `ADMIN_API_TOKEN` & `AUTH_SECRET` (`>= 32` characters each).
- Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (e.g. `http://localhost:5173`), and `GEMINI_API_KEY`.

## 4. Database Migrations & Seed

```bash
npm --prefix server run migrate
```

This applies sequential migrations `001` through `027` cleanly and idempotently.

## 5. Run Full-Stack Locally

```bash
npm run dev:all
```

- Frontend Vite UI: `http://localhost:5173`
- Backend Fastify API (proxied via `/api`): `http://127.0.0.1:8787`
- Health Probe: `http://127.0.0.1:8787/api/v1/health`

## 6. Run Verification Checks

```bash
npm run typecheck
npm --prefix server run typecheck
npm test
npm --prefix server test
npm run build
```
