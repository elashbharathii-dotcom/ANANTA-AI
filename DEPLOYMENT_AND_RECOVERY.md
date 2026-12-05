# ANANTA AI — Production Deployment, Security & Recovery Runbook

## 1. Environment Configuration

### Backend (`server/.env` / Cloud Secrets Manager)
Required in production (`NODE_ENV=production`):
- `DATABASE_URL`: Managed Supabase PostgreSQL connection string (`?sslmode=require` or session/transaction pooler URI)
- `SUPABASE_URL`: `https://<project-ref>.supabase.co`
- `SUPABASE_ANON_KEY`: Supabase public anon key
- `SUPABASE_SERVICE_ROLE_KEY`: Supabase service-role secret (server-side only; never exposed to browser)
- `AUTH_SECRET`: Unique cryptographically random secret (`>= 32` characters) for signing session tokens & Document Vault signed download URLs
- `ADMIN_API_TOKEN`: Unique cryptographically random secret (`>= 32` characters) for admin RBAC & deadline reverification endpoints
- `CORS_ORIGIN`: Exact production HTTPS frontend origin(s), comma-separated (e.g. `https://app.ananta-ai.org`)
- `GEMINI_API_KEY` & `GEMINI_MODEL=gemini-2.5-flash`
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (matching Google Cloud Console & Supabase Auth Redirect URLs)
- Optional SMTP email relay: `SMTP_HOST`, `SMTP_PORT=587`, `SMTP_FROM`

### Frontend (Vercel / Static Host Build Env)
- `VITE_API_BASE_URL`: Production HTTPS backend origin (e.g. `https://api.ananta-ai.org`)

## 2. Database Migration & Supabase Rollout
1. Run incremental migrations against managed Supabase PostgreSQL:
   ```bash
   npm --prefix server run migrate
   ```
   Or apply the consolidated idempotent schema bundle [server/.data/supabase_full_schema.sql](server/.data/supabase_full_schema.sql) via Supabase SQL Editor / `psql "$DATABASE_URL" -f server/.data/supabase_full_schema.sql`.
2. Verify Row Level Security (RLS), 19/19 modules, and connection health:
   ```bash
   curl -s https://api.ananta-ai.org/api/v1/health/production-readiness
   ```

## 3. Hosting Architecture
- **Frontend SPA**: Deploy root directory with `npm run build` (`dist/`) on Vercel (`vercel.json` enforces HSTS, `nosniff`, `DENY` framing, SPA fallback, immutable hashed asset caching).
- **Backend API**: Deploy `server/` on Render (`render.yaml`) or container platform (`server/Dockerfile`) running `npm run migrate && npm start` with health probe at `/api/v1/health`.

## 4. Backup & Disaster Recovery Procedures
1. **Managed Supabase PITR / Daily Snapshots**: Enable Supabase Daily Backups / Point-in-Time Recovery in Supabase Project Settings -> Database -> Backups.
2. **Logical Verified Export CLI**:
   ```bash
   npm --prefix server run backup
   ```
   Writes a checksum-verified snapshot (`SHA-256`) to `server/.data/backups/ananta-backup-<timestamp>.json` (excluding raw passwords and OAuth secrets).
3. **Backup Integrity Verification**:
   ```bash
   npx --prefix server tsx src/db/backupRestoreCli.ts --verify .data/backups/<file>.json
   ```
4. **Private Document Vault Storage**: Keep the Supabase Storage bucket `student-private-documents` strictly `public = false` with cross-bucket replication/lifecycle backup enabled on Supabase.
