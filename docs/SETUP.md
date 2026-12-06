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
- Configure Gemini models (defaults verified against `@google/genai`):
  - `GEMINI_MODEL=gemini-3.5-flash-lite` (standard `generateContent`, JSON extraction, and tool calling)
  - `GEMINI_LIVE_MODEL=gemini-3.8-live` (real-time bidirectional audio over `v1beta` `bidiGenerateContent`)
  - `GEMINI_TIMEOUT_MS=20000` (optional request timeout; never place `GEMINI_API_KEY` in frontend `VITE_*` variables)

### Gemini Connectivity & Live API Verification
- Check live Gemini status and model availability without exposing API credentials:
  ```bash
  curl -s "http://127.0.0.1:8787/api/v1/gemini/status?probe=true&refresh=true"
  ```
- **Error Classifications**: `CONNECTED`, `API_KEY_MISSING`, `INVALID_API_KEY`, `MODEL_NOT_FOUND`, `MODEL_NOT_SUPPORTED`, `QUOTA_EXCEEDED`, `RATE_LIMITED`, `NETWORK_UNAVAILABLE`, `REQUEST_TIMEOUT`, `SERVICE_UNAVAILABLE`.
- **Live Voice Note**: Browser voice search uses `Web Speech API` (`SpeechRecognition` / `webkitSpeechRecognition`) and `MediaRecorder` audio notes uploaded to the backend Gemini transcription endpoint. Server-side Gemini Live sessions (`GeminiService.connectLiveSession`) connect via `@google/genai` with `httpOptions.apiVersion = 'v1beta'` so `gemini-3.8-live` resolves cleanly rather than hitting `v1` 404.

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
