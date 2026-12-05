# ANANTA AI — Production Deployment Guide

Detailed step-by-step deployment and backup/recovery procedures are maintained in [`../DEPLOYMENT_AND_RECOVERY.md`](../DEPLOYMENT_AND_RECOVERY.md) alongside cloud infrastructure files:
- Frontend static hosting & HSTS headers: [`../vercel.json`](../vercel.json)
- Backend Node/Fastify service specification: [`../render.yaml`](../render.yaml)
- Backend Docker image: [`../server/Dockerfile`](../server/Dockerfile)
- GitHub Actions verification workflows: [`../.github/workflows/`](../.github/workflows/)

## Quick Deployment Checklist
1. **Supabase**: Apply migrations `001`–`027` via `npm --prefix server run migrate` (with `DATABASE_URL` set) or run `server/.data/supabase_full_schema.sql`; ensure Supabase Storage bucket `student-private-documents` has `public = false`.
2. **Backend (Render / Cloud Run / Docker)**: Set `NODE_ENV=production`, `DATABASE_URL`, `SUPABASE_*`, `AUTH_SECRET`, `ADMIN_API_TOKEN`, `GEMINI_API_KEY`, `GOOGLE_CLIENT_*`, `GOOGLE_REDIRECT_URI`, and exact HTTPS `CORS_ORIGIN`. Verify health at `GET /api/v1/health/production-readiness`.
3. **Frontend (Vercel / Cloudflare Pages)**: Set `VITE_API_BASE_URL` to your backend HTTPS origin and deploy `dist/`.
4. **Google OAuth**: Add production frontend callback URI to both Google Cloud Console & Supabase Auth Redirect URLs.
5. **Backups**: Enable Supabase Daily PITR/Snapshots and schedule `npm --prefix server run backup` + `--verify`.
