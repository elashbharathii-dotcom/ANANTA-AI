import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../config/env.js';
import { createDatabase, runMigrations } from './database.js';

async function main() {
  const env = loadEnv();
  const defaultDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../.data/pglite',
  );
  const db = await createDatabase({
    databaseUrl: env.DATABASE_URL,
    pgliteDataDir: env.DATABASE_URL ? undefined : defaultDir,
    sslMode: env.SUPABASE_DB_SSL,
    poolMax: env.DB_POOL_MAX,
  });
  try {
    const applied = await runMigrations(db);
    console.log(
      `[ananta-server] Migrations complete (${db.driver}). Applied: ${
        applied.length ? applied.join(', ') : 'none (up to date)'
      }`,
    );
  } finally {
    await db.close();
  }
}

void main();
