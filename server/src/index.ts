import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EnterpriseDataIntelligenceSuite } from './agents/dataIntelligenceAgents.js';
import { createServerApp } from './app.js';
import { loadEnv, validateGeminiEnv } from './config/env.js';
import { createDatabase, runMigrations } from './db/database.js';
import { createSupabaseAdminClient, createSupabaseAuthClient } from './db/supabaseClient.js';
import { startIngestionScheduler } from './ingestion/scheduler.js';
import { seedHistoricalPragatiBaseline, seedVerifiedScholarships } from './seed/verifiedScholarships.js';

async function main() {
  const env = loadEnv();
  const supabaseClient = createSupabaseAdminClient(env);
  const supabaseAuthClient = createSupabaseAuthClient(env);
  const geminiValidation = validateGeminiEnv(env);
  if (!geminiValidation.configured) {
    console.warn(`[ananta-server] ${geminiValidation.errorMessage} Running deterministic grounded AI fallback until GEMINI_API_KEY is added.`);
  }

  const defaultPgliteDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../.data/pglite',
  );

  const db = await createDatabase({
    databaseUrl: env.DATABASE_URL,
    pgliteDataDir: env.DATABASE_URL ? undefined : defaultPgliteDir,
    sslMode: env.SUPABASE_DB_SSL,
    poolMax: env.DB_POOL_MAX,
  });

  await runMigrations(db);
  await seedVerifiedScholarships(db);
  await seedHistoricalPragatiBaseline(db);

  const app = await createServerApp({ db, env, supabaseClient, supabaseAuthClient });
  const scheduler = await startIngestionScheduler(db, env);

  const shutdown = async () => {
    await scheduler.stop();
    await app.close();
    await db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  await app.listen({ port: env.PORT, host: env.HOST });

  // Run non-blocking startup ingestion & maintenance after port binds so Vite proxy connects immediately
  const suite = new EnterpriseDataIntelligenceSuite(db);
  void suite.databaseIngestion
    .ingestAllDatasets()
    .then(() => suite.runFullMaintenanceSweep({ performNetworkHeadCheck: false }))
    .catch((err) => {
      app.log.error({ err }, '[ananta-server] Background startup ingestion/maintenance error');
    });
}

main().catch((err) => {
  console.error('[ananta-server] Fatal startup error:', err);
  process.exit(1);
});
