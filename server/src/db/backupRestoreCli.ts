import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadEnv } from '../config/env.js';
import { seedHistoricalPragatiBaseline, seedVerifiedScholarships } from '../seed/verifiedScholarships.js';
import {
  checkDatabaseHealth,
  createDatabase,
  getPgliteProcessLockPath,
  isProcessAlive,
  runMigrations,
  type PgliteLockRecord,
  type SqlDatabase,
} from './database.js';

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
  bundle: LogicalBackupBundle;
}> {
  const raw = await fs.readFile(filePath, 'utf8');
  const parsed = JSON.parse(raw) as LogicalBackupBundle;
  const computed = stableHashPayload(parsed.tables);
  return {
    valid: parsed.formatVersion === 'ananta_backup_v1' && computed === parsed.checksumSha256,
    expectedChecksum: parsed.checksumSha256,
    computedChecksum: computed,
    counts: parsed.counts,
    bundle: parsed,
  };
}

export async function restoreLogicalBackup(
  db: SqlDatabase,
  bundle: LogicalBackupBundle,
): Promise<{
  restoredProfiles: number;
  restoredApplications: number;
  restoredNotificationPrefs: number;
  restoredRetentionPolicies: number;
}> {
  let restoredProfiles = 0;
  let restoredApplications = 0;
  let restoredNotificationPrefs = 0;
  let restoredRetentionPolicies = 0;

  await db.transaction(async (tx) => {
    for (const rawProfile of bundle.tables.student_profiles ?? []) {
      const p = rawProfile as Record<string, unknown>;
      if (!p.sync_subject_id) continue;
      const res = await tx.query(
        `INSERT INTO student_profiles (
           profile_id, sync_subject_id, state_code, education_level,
           preferred_language, profile_completion_percent, is_minor,
           guardian_consent_granted, updated_at
         ) VALUES (
           COALESCE($1::uuid, gen_random_uuid()), $2::uuid, $3, $4,
           COALESCE($5, 'en'), COALESCE($6::integer, 0), COALESCE($7::boolean, FALSE),
           COALESCE($8::boolean, FALSE), COALESCE($9::timestamptz, NOW())
         )
         ON CONFLICT (sync_subject_id) DO NOTHING`,
        [
          p.profile_id ?? null,
          p.sync_subject_id,
          p.state_code ?? null,
          p.education_level ?? null,
          p.preferred_language ?? 'en',
          p.profile_completion_percent ?? 0,
          p.is_minor ?? false,
          p.guardian_consent_granted ?? false,
          p.updated_at ?? null,
        ],
      );
      restoredProfiles += res.rowCount;
    }

    for (const rawApp of bundle.tables.user_applications ?? []) {
      const a = rawApp as Record<string, unknown>;
      if (!a.sync_subject_id || !a.opportunity_id || !a.stage) continue;
      const oppExists = await tx.query('SELECT 1 FROM opportunities WHERE id = $1::uuid', [
        a.opportunity_id,
      ]);
      if (oppExists.rowCount === 0) continue;
      const res = await tx.query(
        `INSERT INTO user_applications (
           application_id, sync_subject_id, opportunity_id, stage,
           portal_status, submission_method, receipt_reference,
           portal_name, cycle_label, client_updated_at
         ) VALUES (
           COALESCE($1::uuid, gen_random_uuid()), $2::uuid, $3::uuid, $4,
           $5, $6, $7, $8, $9, COALESCE($10::timestamptz, NOW())
         )
         ON CONFLICT (sync_subject_id, opportunity_id) DO NOTHING`,
        [
          a.application_id ?? null,
          a.sync_subject_id,
          a.opportunity_id,
          a.stage,
          a.portal_status ?? null,
          a.submission_method ?? null,
          a.receipt_reference ?? null,
          a.portal_name ?? null,
          a.cycle_label ?? null,
          a.client_updated_at ?? null,
        ],
      );
      restoredApplications += res.rowCount;
    }

    for (const rawPref of bundle.tables.notification_preferences ?? []) {
      const np = rawPref as Record<string, unknown>;
      if (!np.sync_subject_id) continue;
      const res = await tx.query(
        `INSERT INTO notification_preferences (
           sync_subject_id, deadline_alerts, opening_soon_alerts,
           new_match_alerts, missing_doc_alerts, application_status_alerts,
           saved_reminder_alerts, timezone, lead_days, updated_at
         ) VALUES (
           $1::uuid, COALESCE($2::boolean, TRUE), COALESCE($3::boolean, TRUE),
           COALESCE($4::boolean, TRUE), COALESCE($5::boolean, TRUE), COALESCE($6::boolean, TRUE),
           COALESCE($7::boolean, TRUE), COALESCE($8, 'Asia/Kolkata'),
           COALESCE($9::integer, 7), COALESCE($10::timestamptz, NOW())
         )
         ON CONFLICT (sync_subject_id) DO NOTHING`,
        [
          np.sync_subject_id,
          np.deadline_alerts ?? true,
          np.opening_soon_alerts ?? true,
          np.new_match_alerts ?? true,
          np.missing_doc_alerts ?? true,
          np.application_status_alerts ?? true,
          np.saved_reminder_alerts ?? true,
          np.timezone ?? 'Asia/Kolkata',
          np.lead_days ?? 7,
          np.updated_at ?? null,
        ],
      );
      restoredNotificationPrefs += res.rowCount;
    }

    for (const rawPol of bundle.tables.data_retention_policies ?? []) {
      const rp = rawPol as Record<string, unknown>;
      if (!rp.policy_id || !rp.target_table) continue;
      const res = await tx.query(
        `INSERT INTO data_retention_policies (
           policy_id, target_table, retention_days, minor_safeguard_note
         ) VALUES ($1, $2, COALESCE($3::integer, 30), COALESCE($4, 'Standard retention policy'))
         ON CONFLICT (policy_id) DO NOTHING`,
        [rp.policy_id, rp.target_table, rp.retention_days ?? 30, rp.minor_safeguard_note ?? ''],
      );
      restoredRetentionPolicies += res.rowCount;
    }
  });

  return {
    restoredProfiles,
    restoredApplications,
    restoredNotificationPrefs,
    restoredRetentionPolicies,
  };
}

export async function findLatestValidBackupFile(backupsDir: string): Promise<string | null> {
  if (!fsSync.existsSync(backupsDir)) return null;
  const files = (await fs.readdir(backupsDir))
    .filter((f) => f.startsWith('ananta-backup-') && f.endsWith('.json'))
    .sort((a, b) => b.localeCompare(a));
  for (const file of files) {
    const candidate = path.join(backupsDir, file);
    try {
      const check = await verifyLogicalBackupFile(candidate);
      if (check.valid) return candidate;
    } catch {
      // skip invalid/corrupted backup files
    }
  }
  return null;
}

/**
 * Non-destructive PGlite recovery:
 * - Refuses to run if a live process holds the PGlite lock.
 * - Verifies existing SHA-256 logical backup BEFORE changing the cluster directory.
 * - Archives (renames) any corrupted/unbootable cluster to `<dir>-corrupted-<stamp>` (never deletes files).
 * - Initializes a fresh PGlite cluster, applies all migrations, seeds verified datasets, and restores user backup state.
 */
export async function recoverLocalPgliteDatabase(options: {
  pgliteDir: string;
  backupsDir: string;
  backupFilePath?: string;
  forceRecover?: boolean;
}): Promise<{
  status: 'already_healthy' | 'recovered_from_backup' | 'initialized_seed_only';
  pgliteDir: string;
  archivedCorruptDir: string | null;
  backupFileUsed: string | null;
  migrationsAppliedCount: number;
  restored: {
    restoredProfiles: number;
    restoredApplications: number;
    restoredNotificationPrefs: number;
    restoredRetentionPolicies: number;
  } | null;
  health: Awaited<ReturnType<typeof checkDatabaseHealth>>;
}> {
  const resolvedDir = path.resolve(options.pgliteDir);
  const lockPath = getPgliteProcessLockPath(resolvedDir);
  if (fsSync.existsSync(lockPath)) {
    const raw = await fs.readFile(lockPath, 'utf8').catch(() => '');
    const parsed = raw ? (JSON.parse(raw) as Partial<PgliteLockRecord>) : null;
    if (parsed?.active !== false && typeof parsed?.pid === 'number' && isProcessAlive(parsed.pid)) {
      throw new Error(
        `PGLITE_RECOVERY_BLOCKED: Active process pid=${parsed.pid} currently holds "${resolvedDir}". Stop it before running recovery.`,
      );
    }
  }

  let backupFileUsed: string | null = options.backupFilePath ? path.resolve(options.backupFilePath) : null;
  let verifiedBundle: LogicalBackupBundle | null = null;
  if (backupFileUsed) {
    const check = await verifyLogicalBackupFile(backupFileUsed);
    if (!check.valid) {
      throw new Error(`BACKUP_CHECKSUM_INVALID: Backup "${backupFileUsed}" failed SHA-256 verification.`);
    }
    verifiedBundle = check.bundle;
  } else {
    backupFileUsed = await findLatestValidBackupFile(options.backupsDir);
    if (backupFileUsed) {
      verifiedBundle = (await verifyLogicalBackupFile(backupFileUsed)).bundle;
    }
  }

  // Test whether the current cluster boots cleanly in an isolated child process
  // so aborted WASM/NODEFS file handles cannot linger in this process before archival rename.
  if (!options.forceRecover && fsSync.existsSync(resolvedDir)) {
    const entries = await fs.readdir(resolvedDir).catch(() => []);
    if (entries.length > 0) {
      const execFileAsync = promisify(execFile);
      const dbModuleUrl = fsSync.existsSync(new URL('./database.js', import.meta.url))
        ? new URL('./database.js', import.meta.url).href
        : new URL('./database.ts', import.meta.url).href;
      const probeOk = await execFileAsync(
        process.execPath,
        [
          ...process.execArgv,
          '--input-type=module',
          '-e',
          `import { createDatabase, checkDatabaseHealth } from ${JSON.stringify(dbModuleUrl)};
           const db = await createDatabase({ pgliteDataDir: ${JSON.stringify(resolvedDir)} });
           try { const h = await checkDatabaseHealth(db); if (!h.ok) process.exit(2); } finally { await db.close(); }`,
        ],
        { timeout: 15_000 },
      )
        .then(() => true)
        .catch(() => false);

      if (probeOk) {
        const probeDb = await createDatabase({ pgliteDataDir: resolvedDir });
        try {
          const health = await checkDatabaseHealth(probeDb);
          if (health.ok) {
            return {
              status: 'already_healthy',
              pgliteDir: resolvedDir,
              archivedCorruptDir: null,
              backupFileUsed: null,
              migrationsAppliedCount: health.migrationsApplied,
              restored: null,
              health,
            };
          }
        } finally {
          await probeDb.close();
        }
      }
    }
  }

  let archivedCorruptDir: string | null = null;
  if (fsSync.existsSync(resolvedDir)) {
    const entries = await fs.readdir(resolvedDir).catch(() => []);
    if (entries.length > 0) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      archivedCorruptDir = `${resolvedDir}-corrupted-${stamp}`;
      let renamed = false;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await fs.rename(resolvedDir, archivedCorruptDir);
          renamed = true;
          break;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if ((code === 'EPERM' || code === 'EBUSY') && attempt < 2) {
            await new Promise((r) => setTimeout(r, 250));
            continue;
          }
          throw err;
        }
      }
      if (!renamed) {
        throw new Error(`Unable to archive "${resolvedDir}" to "${archivedCorruptDir}".`);
      }
    }
  }

  const freshDb = await createDatabase({ pgliteDataDir: resolvedDir });
  try {
    await runMigrations(freshDb);
    await seedVerifiedScholarships(freshDb);
    await seedHistoricalPragatiBaseline(freshDb);

    const restored = verifiedBundle ? await restoreLogicalBackup(freshDb, verifiedBundle) : null;
    const health = await checkDatabaseHealth(freshDb);

    return {
      status: verifiedBundle ? 'recovered_from_backup' : 'initialized_seed_only',
      pgliteDir: resolvedDir,
      archivedCorruptDir,
      backupFileUsed,
      migrationsAppliedCount: health.migrationsApplied,
      restored,
      health,
    };
  } finally {
    await freshDb.close();
  }
}

async function runCli() {
  const args = process.argv.slice(2);
  const verifyIdx = args.indexOf('--verify');
  if (verifyIdx >= 0 && args[verifyIdx + 1]) {
    const verification = await verifyLogicalBackupFile(path.resolve(args[verifyIdx + 1]!));
    console.log('[ananta-backup] Verification:', JSON.stringify({
      valid: verification.valid,
      expectedChecksum: verification.expectedChecksum,
      computedChecksum: verification.computedChecksum,
      counts: verification.counts,
    }));
    if (!verification.valid) process.exit(1);
    return;
  }

  const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  if (args.includes('--recover')) {
    const backupIdx = args.indexOf('--backup');
    const backupFilePath = backupIdx >= 0 && args[backupIdx + 1] ? args[backupIdx + 1] : undefined;
    const result = await recoverLocalPgliteDatabase({
      pgliteDir: path.join(serverRoot, '.data/pglite'),
      backupsDir: path.join(serverRoot, '.data/backups'),
      backupFilePath,
      forceRecover: args.includes('--force'),
    });
    console.log('[ananta-db-recover]', JSON.stringify(result, null, 2));
    if (!result.health.ok) process.exit(1);
    return;
  }

  const env = loadEnv();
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
