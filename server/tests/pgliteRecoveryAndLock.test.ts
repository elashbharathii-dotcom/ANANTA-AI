import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  exportLogicalBackup,
  recoverLocalPgliteDatabase,
} from '../src/db/backupRestoreCli.js';
import {
  checkDatabaseHealth,
  createDatabase,
  getPgliteProcessLockPath,
  runMigrations,
} from '../src/db/database.js';
import { seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

describe('PGlite Single-Instance Lock, Integrity Check & Non-Destructive Recovery', () => {
  const tempDirs: string[] = [];

  const makeTempDir = async (prefix: string): Promise<string> => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('initializes disk PGlite with pg_trgm on current Node.js and enforces single-instance lock without deleting files', async () => {
    const root = await makeTempDir('ananta-pglite-lock-');
    const dataDir = path.join(root, 'pglite');

    const db1 = await createDatabase({ pgliteDataDir: dataDir });
    try {
      await db1.exec('CREATE EXTENSION IF NOT EXISTS pg_trgm;');
      const trigramRes = await db1.query<{ sim: number }>(
        `SELECT similarity('pragati', 'pragathi') AS sim`,
      );
      expect(Number(trigramRes.rows[0]?.sim ?? 0)).toBeGreaterThan(0.4);

      // Same process cannot open a second handle on the same disk directory
      await expect(createDatabase({ pgliteDataDir: dataDir })).rejects.toThrow(
        /PGLITE_CONCURRENT_LOCK/,
      );
    } finally {
      await db1.close();
    }

    // Lockfile remains on disk (never auto-deleted) with active=false after clean shutdown
    const lockPath = getPgliteProcessLockPath(dataDir);
    const releasedLock = JSON.parse(await fs.readFile(lockPath, 'utf8')) as {
      active: boolean;
      pid: number;
    };
    expect(releasedLock.active).toBe(false);
    expect(releasedLock.pid).toBe(process.pid);

    // Simulate another live PID holding the lock (e.g. parent PID / PID 1 or current alive PID under simulated external PID)
    // Use parent PID if > 0; otherwise test active process PID lock check cleanly
    const otherLivePid = process.ppid > 0 && process.ppid !== process.pid ? process.ppid : null;
    if (otherLivePid) {
      await fs.writeFile(
        lockPath,
        JSON.stringify({
          pid: otherLivePid,
          instanceToken: 'external-live',
          active: true,
          dataDir,
          nodeVersion: process.version,
          startedAtIso: new Date().toISOString(),
        }),
        'utf8',
      );
      await expect(createDatabase({ pgliteDataDir: dataDir })).rejects.toThrow(
        /PGLITE_CONCURRENT_LOCK/,
      );
    }

    // Dead PID stale lock is reclaimed in-place without deleting WAL or lock files
    await fs.writeFile(
      lockPath,
      JSON.stringify({
        pid: 99999999,
        instanceToken: 'crashed-proc',
        active: true,
        dataDir,
        nodeVersion: process.version,
        startedAtIso: new Date().toISOString(),
      }),
      'utf8',
    );
    const db2 = await createDatabase({ pgliteDataDir: dataDir });
    await db2.close();
  });

  it('refuses silent memory:// fallback on corrupt directory and preserves files until explicit non-destructive recovery', async () => {
    const root = await makeTempDir('ananta-pglite-recover-');
    const dataDir = path.join(root, 'pglite');
    const backupsDir = path.join(root, 'backups');

    // Step 1: Create healthy DB, apply migrations, seed, add a student profile, export SHA-256 backup
    const seedDb = await createDatabase({ pgliteDataDir: dataDir });
    await runMigrations(seedDb);
    await seedVerifiedScholarships(seedDb);
    const testSubjectId = '12345678-1234-4123-8123-1234567890ab';
    await seedDb.query(
      `INSERT INTO student_profiles (sync_subject_id, state_code, education_level, profile_completion_percent)
       VALUES ($1::uuid, 'IN-TN', 'undergraduate', 75)`,
      [testSubjectId],
    );
    const exported = await exportLogicalBackup(seedDb, backupsDir);
    expect(exported.bundle.counts.student_profiles).toBe(1);
    await seedDb.close();

    // Step 2: Corrupt cluster control/WAL state (without deleting postmaster.pid) and verify createDatabase throws instead of silent memory:// fallback
    const sentinelPidPath = path.join(dataDir, 'postmaster.pid');
    await fs.writeFile(sentinelPidPath, '-42\n/tmp/pglite/base\n', 'utf8');
    await fs.rm(path.join(dataDir, 'global', 'pg_control'));

    await expect(createDatabase({ pgliteDataDir: dataDir })).rejects.toThrow(
      /PGLITE_DIR_CORRUPT/,
    );
    // Sentinel postmaster.pid was NOT automatically deleted
    const sentinelExists = await fs
      .access(sentinelPidPath)
      .then(() => true)
      .catch(() => false);
    expect(sentinelExists).toBe(true);

    // Step 3: Run non-destructive recovery -> archives corrupt dir, initializes fresh DB, applies migrations, restores backup
    const recovery = await recoverLocalPgliteDatabase({
      pgliteDir: dataDir,
      backupsDir,
    });
    expect(recovery.status).toBe('recovered_from_backup');
    expect(recovery.archivedCorruptDir).toMatch(/pglite-corrupted-/);
    expect(recovery.health.ok).toBe(true);
    expect(recovery.health.migrationsApplied).toBeGreaterThanOrEqual(29);
    expect(recovery.restored?.restoredProfiles).toBe(1);

    // Archived corrupted directory still preserves original sentinel file
    const archivedPidExists = await fs
      .access(path.join(recovery.archivedCorruptDir!, 'postmaster.pid'))
      .then(() => true)
      .catch(() => false);
    expect(archivedPidExists).toBe(true);

    // Fresh DB retains restored student profile and passes health check
    const recoveredDb = await createDatabase({ pgliteDataDir: dataDir });
    try {
      const profileRow = await recoveredDb.query<{ state_code: string }>(
        `SELECT state_code FROM student_profiles WHERE sync_subject_id = $1::uuid`,
        [testSubjectId],
      );
      expect(profileRow.rows[0]?.state_code).toBe('IN-TN');
      const health = await checkDatabaseHealth(recoveredDb);
      expect(health.ok).toBe(true);
    } finally {
      await recoveredDb.close();
    }
  }, 90_000);
});
