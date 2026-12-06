import net from 'node:net';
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

async function assertPortAvailable(
  host: string,
  port: number,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const probe = net.createServer();

    probe.once('error', reject);

    probe.once('listening', () => {
      probe.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    probe.listen(port, host);
  });
}

async function main() {
  const env = loadEnv();

  // Render production networking configuration
  const PORT = Number(process.env.PORT) || env.PORT;
  const HOST = '0.0.0.0';

  console.info(`[ananta-server] Starting on ${HOST}:${PORT}`);

  const supabaseClient = createSupabaseAdminClient(env);
  const supabaseAuthClient = createSupabaseAuthClient(env);

  const geminiValidation = validateGeminiEnv(env);

  if (!geminiValidation.configured) {
    console.warn(
      `[ananta-server] ${geminiValidation.errorMessage} Running deterministic grounded AI fallback.`,
    );
  }

  await assertPortAvailable(HOST, PORT);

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

  const app = await createServerApp({
    db,
    env,
    supabaseClient,
    supabaseAuthClient,
  });

  const scheduler = await startIngestionScheduler(db, env);

  let shutdownPromise: Promise<void> | null = null;

  const shutdown = (signal: string) => {
    if (shutdownPromise) return shutdownPromise;

    shutdownPromise = (async () => {
      console.info(
        `[ananta-server] Received ${signal}; shutting down...`,
      );

      await scheduler.stop().catch(() => {});
      await app.close().catch(() => {});
      await db.close().catch(() => {});

      process.exit(0);
    })();

    return shutdownPromise;
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  // IMPORTANT: Listen on Render's public interface
  await app.listen({
    port: PORT,
    host: HOST,
  });

  console.info(
    `[ananta-server] SUCCESS: Listening on ${HOST}:${PORT}`,
  );

  // Background ingestion after the HTTP server starts
  const suite = new EnterpriseDataIntelligenceSuite(db);

  void suite.databaseIngestion
    .ingestAllDatasets()
    .then(() =>
      suite.runFullMaintenanceSweep({
        performNetworkHeadCheck: false,
      }),
    )
    .catch((err) => {
      app.log.error(
        { err },
        '[ananta-server] Background ingestion error',
      );
    });
}

main().catch((err) => {
  console.error('[ananta-server] Fatal startup error:', err);

  process.exit(1);
});