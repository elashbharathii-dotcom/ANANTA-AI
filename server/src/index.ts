import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EnterpriseDataIntelligenceSuite } from './agents/dataIntelligenceAgents.js';
import { createServerApp } from './app.js';
import { loadEnv, validateGeminiEnv } from './config/env.js';
import { createDatabase, runMigrations } from './db/database.js';
import { createSupabaseAdminClient, createSupabaseAuthClient } from './db/supabaseClient.js';
import { startIngestionScheduler } from './ingestion/scheduler.js';
import { seedHistoricalPragatiBaseline, seedVerifiedScholarships } from './seed/verifiedScholarships.js';

async function assertPortAvailable(host: string, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        reject(
          new Error(
            `PORT_IN_USE: Port ${port} on ${host} is already bound by another backend instance. Stop the existing server before launching a new one.`,
          ),
        );
      } else {
        reject(err);
      }
    });
    probe.once('listening', () => {
      probe.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolve();
      });
    });
    probe.listen(port, host);
  });
}

async function main() {
  const env = loadEnv();
  const supabaseClient = createSupabaseAdminClient(env);
  const supabaseAuthClient = createSupabaseAuthClient(env);
  const geminiValidation = validateGeminiEnv(env);
  if (!geminiValidation.configured) {
    console.warn(`[ananta-server] ${geminiValidation.errorMessage} Running deterministic grounded AI fallback until GEMINI_API_KEY is added.`);
  }

  // Fail fast before opening PGlite if another server already owns the port
  await assertPortAvailable(env.HOST, env.PORT);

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

  let shutdownPromise: Promise<void> | null = null;
  const shutdown = (signal: string) => {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      console.info(`[ananta-server] Received ${signal}; closing scheduler, HTTP server, and database cleanly...`);
      await scheduler.stop().catch(() => {});
      await app.close().catch(() => {});
      await db.close().catch(() => {});
      process.exit(0);
    })();
    return shutdownPromise;
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: env.PORT, host: env.HOST });
  console.info(`[ananta-server] Listening cleanly on http://${env.HOST}:${env.PORT} (driver=${db.driver}).`);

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
  const msg = err instanceof Error ? err.message : String(err);
  console.error('[ananta-server] Fatal startup error:', msg);
  if (msg.startsWith('PGLITE_') || msg.startsWith('PORT_IN_USE')) {
    console.error('[ananta-server] Action required: ensure only one backend process runs, and use "npm --prefix server run db:recover" if PGlite WAL recovery is needed.');
  } else {
    console.error(err);
  }
  process.exit(1);
});
