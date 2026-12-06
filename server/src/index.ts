import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EnterpriseDataIntelligenceSuite } from './agents/dataIntelligenceAgents.js';
import { createServerApp } from './app.js';
import { loadEnv, validateGeminiEnv } from './config/env.js';
import { createDatabase, runMigrations } from './db/database.js';

import {
  createSupabaseAdminClient,
  createSupabaseAuthClient,
} from './db/supabaseClient.js';

import { startIngestionScheduler } from './ingestion/scheduler.js';

import {
  seedHistoricalPragatiBaseline,
  seedVerifiedScholarships,
} from './seed/verifiedScholarships.js';


async function main() {

  console.info('[ANANTA] Starting production backend...');

  const env = loadEnv();

  // Render production configuration
  const PORT = Number(process.env.PORT) || env.PORT;
  const HOST = '0.0.0.0';

  console.info(`[ANANTA] Host: ${HOST}`);
  console.info(`[ANANTA] Port: ${PORT}`);

  // Supabase clients
  console.info('[ANANTA] Initializing Supabase...');

  const supabaseClient = createSupabaseAdminClient(env);
  const supabaseAuthClient = createSupabaseAuthClient(env);

  // Gemini configuration
  const geminiValidation = validateGeminiEnv(env);

  if (!geminiValidation.configured) {
    console.warn(
      '[ANANTA] Gemini API not configured. Using deterministic AI fallback.'
    );
  }

  // Database initialization
  console.info('[ANANTA] Connecting to database...');

  const defaultPgliteDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../.data/pglite'
  );

  const db = await createDatabase({
    databaseUrl: env.DATABASE_URL,
    pgliteDataDir: env.DATABASE_URL
      ? undefined
      : defaultPgliteDir,
    sslMode: env.SUPABASE_DB_SSL,
    poolMax: env.DB_POOL_MAX,
  });

  console.info('[ANANTA] Database connected successfully.');

  // Database migrations
  console.info('[ANANTA] Running database migrations...');

  await runMigrations(db);

  console.info('[ANANTA] Database migrations completed.');

  // Scholarship seeding
  console.info('[ANANTA] Seeding verified scholarships...');

  await seedVerifiedScholarships(db);

  console.info('[ANANTA] Verified scholarships seeded.');

  await seedHistoricalPragatiBaseline(db);

  console.info('[ANANTA] Historical Pragati baseline seeded.');

  // Create application
  console.info('[ANANTA] Creating Fastify application...');

  const app = await createServerApp({
    db,
    env,
    supabaseClient,
    supabaseAuthClient,
  });

  // Start ingestion scheduler
  console.info('[ANANTA] Starting ingestion scheduler...');

  const scheduler = await startIngestionScheduler(db, env);

  // Graceful shutdown
  let shutdownPromise: Promise<void> | null = null;

  const shutdown = (signal: string) => {

    if (shutdownPromise) {
      return shutdownPromise;
    }

    shutdownPromise = (async () => {

      console.info(`[ANANTA] Received ${signal}. Shutting down...`);

      await scheduler.stop().catch(() => { });
      await app.close().catch(() => { });
      await db.close().catch(() => { });

      process.exit(0);

    })();

    return shutdownPromise;
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  // Start HTTP server
  console.info('[ANANTA] Starting HTTP server...');

  await app.listen({
    port: PORT,
    host: HOST,
  });

  console.info('======================================');
  console.info('[ANANTA] BACKEND STARTED SUCCESSFULLY');
  console.info(`[ANANTA] Listening on ${HOST}:${PORT}`);
  console.info('======================================');

  // Background AI ingestion
  const suite = new EnterpriseDataIntelligenceSuite(db);

  void suite.databaseIngestion
    .ingestAllDatasets()
    .then(() => {

      console.info('[ANANTA] Dataset ingestion completed.');

      return suite.runFullMaintenanceSweep({
        performNetworkHeadCheck: false,
      });

    })
    .catch((err) => {

      app.log.error(
        { err },
        '[ANANTA] Background ingestion error'
      );

    });

}


// Application startup
main().catch((err) => {

  console.error('======================================');
  console.error('[ANANTA] FATAL STARTUP ERROR');
  console.error(err);
  console.error('======================================');

  process.exit(1);

});