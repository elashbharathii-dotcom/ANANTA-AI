import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { Pool, type PoolClient, type PoolConfig } from 'pg';

export interface QueryResultRow {
  [column: string]: unknown;
}

export interface SqlQueryResult<T extends QueryResultRow = QueryResultRow> {
  rows: T[];
  rowCount: number;
}

export interface SqlExecutor {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<SqlQueryResult<T>>;
  exec(sql: string): Promise<void>;
}

export interface RlsSessionContext {
  role: 'anon' | 'authenticated' | 'service_role' | 'admin';
  syncSubjectId?: string | null;
  userId?: string | null;
}

export interface DatabaseHealthReport {
  ok: boolean;
  driver: 'pg' | 'pglite';
  latencyMs: number;
  migrationsApplied: number;
  rlsEnabledTablesCount: number;
  rlsPoliciesCount: number;
  requiredModulesTotal: number;
  requiredModulesPresent: number;
  missingModules: string[];
  error: string | null;
}

const STAGE1_REQUIRED_RELATIONS = [
  'users',
  'student_profiles',
  'student_education_details',
  'student_family_details',
  'opportunities',
  'government_schemes',
  'private_scholarships',
  'eligibility_rules',
  'required_documents',
  'saved_opportunities',
  'user_applications',
  'application_checklists',
  'application_status_history',
  'in_app_notifications',
  'chat_sessions',
  'universal_execution_logs',
  'opportunity_sources',
  'verification_history',
  'core_audit_events',
] as const;

export interface SqlDatabase extends SqlExecutor {
  readonly driver: 'pg' | 'pglite';
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  withRlsContext<T>(ctx: RlsSessionContext, fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const TRANSIENT_DB_CODES = new Set([
  '40001', // serialization_failure
  '40P01', // deadlock_detected
  '08000',
  '08003',
  '08006',
  '57P01',
  'ECONNRESET',
  'ETIMEDOUT',
]);

export function isTransientDbError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code ?? '');
  const msg = String((err as { message?: unknown }).message ?? '').toLowerCase();
  return (
    TRANSIENT_DB_CODES.has(code) ||
    msg.includes('connection terminated unexpectedly') ||
    msg.includes('timeout exceeded when trying to connect')
  );
}

/**
 * Retries transient database connection / serialization errors cleanly with bounded backoff.
 */
export async function withDbRetry<T>(
  operation: () => Promise<T>,
  options?: { maxRetries?: number; baseDelayMs?: number },
): Promise<T> {
  const maxRetries = Math.min(Math.max(options?.maxRetries ?? 2, 0), 4);
  const baseDelayMs = options?.baseDelayMs ?? 100;
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isTransientDbError(err)) {
        await new Promise((r) => setTimeout(r, baseDelayMs * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function applyRlsSettings(tx: SqlExecutor, ctx: RlsSessionContext): Promise<void> {
  await tx.query(
    `SELECT
       set_config('app.current_role', $1, true),
       set_config('app.current_sync_subject_id', $2, true),
       set_config('app.current_user_id', $3, true)`,
    [ctx.role, ctx.syncSubjectId ?? '', ctx.userId ?? ''],
  );
}

function buildPgPoolConfig(
  connectionString: string,
  options?: { sslMode?: 'auto' | 'require' | 'disable'; poolMax?: number },
): PoolConfig {
  const mode = options?.sslMode ?? 'auto';
  const isSupabaseOrSsl =
    connectionString.includes('supabase.') ||
    connectionString.includes('sslmode=require') ||
    connectionString.includes('pooler.supabase.com');

  const useSsl = mode === 'require' || (mode === 'auto' && isSupabaseOrSsl);

  return {
    connectionString,
    max: options?.poolMax ?? 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 8_000,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
  };
}

class PgPoolDatabase implements SqlDatabase {
  readonly driver = 'pg' as const;
  private readonly pool: Pool;

  constructor(
    connectionString: string,
    options?: { sslMode?: 'auto' | 'require' | 'disable'; poolMax?: number },
  ) {
    this.pool = new Pool(buildPgPoolConfig(connectionString, options));
  }

  async query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<SqlQueryResult<T>> {
    return withDbRetry(async () => {
      const res = await this.pool.query<T>(text, params);
      return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
    });
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const executor: SqlExecutor = {
        query: async <R extends QueryResultRow = QueryResultRow>(
          text: string,
          params: unknown[] = [],
        ) => {
          const res = await client.query<R>(text, params);
          return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
        },
        exec: async (sql: string) => {
          await client.query(sql);
        },
      };
      const out = await fn(executor);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async withRlsContext<T>(ctx: RlsSessionContext, fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    return this.transaction(async (tx) => {
      await applyRlsSettings(tx, ctx);
      return fn(tx);
    });
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

class PGliteDatabase implements SqlDatabase {
  readonly driver = 'pglite' as const;
  private readonly db: PGlite;

  constructor(db: PGlite) {
    this.db = db;
  }

  async query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<SqlQueryResult<T>> {
    return withDbRetry(async () => {
      const res = await this.db.query<T>(text, params);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    });
  }

  async exec(sql: string): Promise<void> {
    await this.db.exec(sql);
  }

  async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    return this.db.transaction(async (pgTx) => {
      const executor: SqlExecutor = {
        query: async <R extends QueryResultRow = QueryResultRow>(
          text: string,
          params: unknown[] = [],
        ) => {
          const res = await pgTx.query<R>(text, params);
          return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
        },
        exec: async (sql: string) => {
          await pgTx.exec(sql);
        },
      };
      return fn(executor);
    });
  }

  async withRlsContext<T>(ctx: RlsSessionContext, fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    return this.transaction(async (tx) => {
      await applyRlsSettings(tx, ctx);
      return fn(tx);
    });
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}

export async function createDatabase(options?: {
  databaseUrl?: string;
  pgliteDataDir?: string;
  sslMode?: 'auto' | 'require' | 'disable';
  poolMax?: number;
}): Promise<SqlDatabase> {
  const databaseUrl = options?.databaseUrl?.trim();
  if (databaseUrl) {
    return new PgPoolDatabase(databaseUrl, {
      sslMode: options?.sslMode,
      poolMax: options?.poolMax,
    });
  }

  const dataDir = options?.pgliteDataDir ?? 'memory://';
  if (dataDir !== 'memory://' && !dataDir.startsWith('memory://')) {
    await fs.mkdir(dataDir, { recursive: true });
  }
  const pg = await PGlite.create({
    dataDir: dataDir === 'memory://' ? undefined : dataDir,
    extensions: { pg_trgm },
  });
  return new PGliteDatabase(pg);
}

export async function checkDatabaseHealth(db: SqlDatabase): Promise<DatabaseHealthReport> {
  const t0 = performance.now();
  try {
    await db.query<{ ok: number }>('SELECT 1 AS ok');
    const [migRes, rlsTablesRes, rlsRes, relationsRes] = await Promise.all([
      db.query<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM schema_migrations'),
      db
        .query<{ cnt: string | number }>(
          `SELECT COUNT(*) AS cnt
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity = TRUE`,
        )
        .catch(() => ({ rows: [{ cnt: 0 }], rowCount: 1 })),
      db
        .query<{ cnt: string | number }>(
          `SELECT COUNT(*) AS cnt FROM pg_policies WHERE schemaname = 'public'`,
        )
        .catch(() => ({ rows: [{ cnt: 0 }], rowCount: 1 })),
      db
        .query<{ relname: string }>(
          `SELECT c.relname
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public'
             AND c.relkind IN ('r', 'v')
             AND c.relname = ANY($1::text[])`,
          [[...STAGE1_REQUIRED_RELATIONS]],
        )
        .catch(() => ({ rows: [] as Array<{ relname: string }>, rowCount: 0 })),
    ]);
    const presentSet = new Set(relationsRes.rows.map((r) => r.relname));
    const missingModules = STAGE1_REQUIRED_RELATIONS.filter((rel) => !presentSet.has(rel));
    return {
      ok: true,
      driver: db.driver,
      latencyMs: Math.round((performance.now() - t0) * 100) / 100,
      migrationsApplied: Number(migRes.rows[0]?.cnt ?? 0),
      rlsEnabledTablesCount: Number(rlsTablesRes.rows[0]?.cnt ?? 0),
      rlsPoliciesCount: Number(rlsRes.rows[0]?.cnt ?? 0),
      requiredModulesTotal: STAGE1_REQUIRED_RELATIONS.length,
      requiredModulesPresent: STAGE1_REQUIRED_RELATIONS.length - missingModules.length,
      missingModules,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      driver: db.driver,
      latencyMs: Math.round((performance.now() - t0) * 100) / 100,
      migrationsApplied: 0,
      rlsEnabledTablesCount: 0,
      rlsPoliciesCount: 0,
      requiredModulesTotal: STAGE1_REQUIRED_RELATIONS.length,
      requiredModulesPresent: 0,
      missingModules: [...STAGE1_REQUIRED_RELATIONS],
      error: err instanceof Error ? err.message : 'Database connectivity failure',
    };
  }
}

const DEFAULT_MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../migrations',
);

export async function runMigrations(
  db: SqlDatabase,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<string[]> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const appliedRes = await db.query<{ version: string }>('SELECT version FROM schema_migrations');
  const appliedSet = new Set(appliedRes.rows.map((r) => r.version));

  const files = (await fs.readdir(migrationsDir))
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const newlyApplied: string[] = [];
  for (const file of files) {
    if (appliedSet.has(file)) continue;
    const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
    });
    newlyApplied.push(file);
  }
  return newlyApplied;
}
