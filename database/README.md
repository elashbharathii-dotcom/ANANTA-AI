# Database Layer (`ANANTA AI`)

ANANTA AI uses **Supabase PostgreSQL 15/16+** in production with embedded **PGlite** (`@electric-sql/pglite`) as a zero-setup local fallback when `DATABASE_URL` is blank.

## Canonical Source Paths
To keep runtime scripts and container builds deterministic, executable SQL assets live in:
- **Sequential Migrations (`001`–`027`)**: [`../server/migrations/`](../server/migrations/)
- **Consolidated Full Schema Bundle**: [`../server/.data/supabase_full_schema.sql`](../server/.data/supabase_full_schema.sql) (generated from migrations `001`–`027`; ignored from git commits, regenerated via `npm --prefix server run migrate`)
- **Verified Opportunity Seeders**: [`../server/src/seed/`](../server/src/seed/) (`verifiedScholarships.ts`, `catalogCentralAndMinistries.ts`, `catalogAllStatesAndUTs.ts`, `catalogPrivateFoundations.ts`, `catalogInternshipsAndBenefits.ts`, `catalogStage3NationalExpansion.ts`, `catalogStage4Expansion.ts`)
- **Migration & Backup CLIs**: [`../server/src/db/migrateCli.ts`](../server/src/db/migrateCli.ts) and [`../server/src/db/backupRestoreCli.ts`](../server/src/db/backupRestoreCli.ts)

## Observed Schema & Security Inventory (Verified)
- **Applied Migrations**: `27` (`001` through `027`)
- **RLS Enabled Tables**: `47 / 47` (`100%` of `public` schema tables)
- **Active RLS Policies**: `58`
- **Indexes**: `131`
- **Backup Verification**: `npm --prefix server run backup` produces a SHA-256 verified logical export excluding raw auth secrets.
