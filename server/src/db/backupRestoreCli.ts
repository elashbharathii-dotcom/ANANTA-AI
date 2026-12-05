import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from './database.js';

export interface LogicalBackupBundle {
  formatVersion: 'ananta_backup_v1';
  createdAtIso: string;
  driver: 'pg' | 'pglite';
  migrationsCount: number;
  counts: Record<string, number>;
  checksumSha256: string;
  tables: {
    official_sources: unknown[];
    opportunities: unknown[];
    deadlines: unknown[];
    student_profiles: unknown[];
    user_applications: unknown[];
    notification_preferences: unknown[];
    data_retention_policies: unknown[];
  };
}

function stableHashPayload(tables: LogicalBackupBundle['tables']): string {
  return crypto.createHash('sha256').update(JSON.stringify(tables)).digest('hex');
}

export async function exportLogicalBackup(
  db: SqlDatabase,
  outputDir: string,
): Promise<{ filePath: string; bundle: LogicalBackupBundle }> {
  const migRes = await db.query<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM schema_migrations');
  const [sources, opportunities, deadlines, profiles, applications, prefs, retention] = await Promise.all([
    db.query('SELECT * FROM official_sources'),
    db.query('SELECT id, source_id, external_source_key, title, provider, sector, category, region_code, verification_status, canonical_source_url, application_url, dedupe_fingerprint, content_hash, created_at, updated_at FROM opportunities'),
    db.query('SELECT * FROM deadlines'),
    db.query('SELECT profile_id, sync_subject_id, state_code, education_level, preferred_language, profile_completion_percent, is_minor, guardian_consent_granted, updated_at FROM student_profiles'),
    db.query('SELECT application_id, sync_subject_id, opportunity_id, stage, portal_status, submission_method, receipt_reference, portal_name, cycle_label, client_updated_at FROM user_applications'),
    db.query('SELECT sync_subject_id, deadline_alerts, opening_soon_alerts, new_match_alerts, missing_doc_alerts, application_status_alerts, saved_reminder_alerts, timezone, lead_days, updated_at FROM notification_preferences'),
    db.query('SELECT * FROM data_retention_policies'),
  ]);

  const tables: LogicalBackupBundle['tables'] = {
    official_sources: sources.rows,
    opportunities: opportunities.rows,
    deadlines: deadlines.rows,
    student_profiles: profiles.rows,
    user_applications: applications.rows,
    notification_preferences: prefs.rows,
    data_retention_policies: retention.rows,
  };

  const bundle: LogicalBackupBundle = {
    formatVersion: 'ananta_backup_v1',
    createdAtIso: new Date().toISOString(),
    driver: db.driver,
    migrationsCount: Number(migRes.rows[0]?.cnt ?? 0),
    counts: {
      official_sources: tables.official_sources.length,
      opportunities: tables.opportunities.length,
      deadlines: tables.deadlines.length,
      student_profiles: tables.student_profiles.length,
      user_applications: tables.user_applications.length,
      notification_preferences: tables.notification_preferences.length,
    },
    checksumSha256: stableHashPayload(tables),
    tables,
  };

  await fs.mkdir(outputDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filePath = path.join(outputDir, `ananta-backup-${stamp}.json`);
  await fs.writeFile(filePath, JSON.stringify(bundle, null, 2), 'utf8');
  return { filePath, bundle };
}

export async function verifyLogicalBackupFile(filePath: string): Promise<{
  valid: boolean;
  expectedChecksum: string;
  computedChecksum: string;
  counts: Record<string, number>;
}> {
  const raw = await fs.readFile(filePath, 'utf8');
  const parsed = JSON.parse(raw) as LogicalBackupBundle;
  const computed = stableHashPayload(parsed.tables);
  return {
    valid: parsed.formatVersion === 'ananta_backup_v1' && computed === parsed.checksumSha256,
    expectedChecksum: parsed.checksumSha256,
    computedChecksum: computed,
    counts: parsed.counts,
  };
}

async function runCli() {
  const args = process.argv.slice(2);
  const verifyIdx = args.indexOf('--verify');
  if (verifyIdx >= 0 && args[verifyIdx + 1]) {
    const verification = await verifyLogicalBackupFile(path.resolve(args[verifyIdx + 1]!));
    console.log('[ananta-backup] Verification:', JSON.stringify(verification));
    if (!verification.valid) process.exit(1);
    return;
  }

  const env = loadEnv();
  const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const db = await createDatabase({
    databaseUrl: env.DATABASE_URL,
    pgliteDataDir: env.DATABASE_URL ? undefined : path.join(serverRoot, '.data/pglite'),
    sslMode: env.SUPABASE_DB_SSL,
    poolMax: env.DB_POOL_MAX,
  });
  try {
    await runMigrations(db);
    const out = await exportLogicalBackup(db, path.join(serverRoot, '.data/backups'));
    console.log(`[ananta-backup] Exported ${out.filePath} (checksum=${out.bundle.checksumSha256})`);
  } finally {
    await db.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void runCli();
}
