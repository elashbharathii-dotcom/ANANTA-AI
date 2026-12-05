import PgBoss from 'pg-boss';
import { EnterpriseDataIntelligenceSuite } from '../agents/dataIntelligenceAgents.js';
import type { AppEnv } from '../config/env.js';
import type { SqlDatabase } from '../db/database.js';
import { Stage9NotificationAndContinuityEngine } from '../engine/stage9NotificationEngine.js';
import { IngestionPipeline } from './pipeline.js';

export interface SchedulerHandle {
  mode: 'pg_boss' | 'interval_fallback';
  stop(): Promise<void>;
}

/**
 * Starts scheduled compliant sync, daily deadline monitoring, and data quality audits.
 * Uses pg-boss when running against direct PostgreSQL (`DATABASE_URL`), or interval timers on PGlite / poolers.
 */
export async function startIngestionScheduler(
  db: SqlDatabase,
  env: AppEnv,
): Promise<SchedulerHandle> {
  const pipeline = new IngestionPipeline(db);
  const suite = new EnterpriseDataIntelligenceSuite(db);
  const stage9 = new Stage9NotificationAndContinuityEngine(db, env);

  if (db.driver === 'pg' && env.DATABASE_URL.trim() && !env.DATABASE_URL.includes('pgbouncer=true')) {
    try {
      const boss = new PgBoss({
        connectionString: env.DATABASE_URL,
        ssl: env.DATABASE_URL.includes('supabase.') ? { rejectUnauthorized: false } : undefined,
      });
      await boss.start();

      await boss.schedule('ananta-sweep-expired-deadlines', '0 1 * * *');
      await boss.work('ananta-sweep-expired-deadlines', async () => {
        await suite.deadlineMonitoring.monitorAndNotify();
        await stage9.dispatchDueScheduledEvents(new Date(), 100);
      });

      await boss.schedule('ananta-stage9-dispatch-reminders', '*/15 * * * *');
      await boss.work('ananta-stage9-dispatch-reminders', async () => {
        await stage9.dispatchDueScheduledEvents(new Date(), 100);
      });

      await boss.schedule('ananta-data-quality-audit', '0 3 * * *');
      await boss.work('ananta-data-quality-audit', async () => {
        await suite.runFullMaintenanceSweep({ performNetworkHeadCheck: false });
      });

      await boss.schedule('ananta-sync-data-gov-in', '0 */12 * * *');
      await boss.work('ananta-sync-data-gov-in', async () => {
        const resourceIds = env.DATA_GOV_IN_RESOURCE_IDS.split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        await pipeline.syncDataGovIn({
          apiKey: env.DATA_GOV_IN_API_KEY,
          resourceIds,
        });
      });

      return {
        mode: 'pg_boss',
        stop: () => boss.stop(),
      };
    } catch (err) {
      console.warn('[ananta-scheduler] Falling back to timer scheduler (pg-boss unavailable):', err instanceof Error ? err.message : err);
    }
  }

  // Local embedded PGlite or PgBouncer pooler fallback: periodic deadline & Stage 9 reminder dispatch
  const timer = setInterval(() => {
    void suite.runFullMaintenanceSweep({ performNetworkHeadCheck: false });
    void stage9.dispatchDueScheduledEvents(new Date(), 100);
  }, 6 * 60 * 60 * 1000);
  timer.unref();

  return {
    mode: 'interval_fallback',
    stop: async () => {
      clearInterval(timer);
    },
  };
}
