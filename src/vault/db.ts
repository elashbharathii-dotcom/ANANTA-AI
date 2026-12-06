import Dexie, { type Table } from 'dexie';
import type {
  AgentAuditLog,
  ApplicationDraft,
  ApplicationSubmissionRecord,
  AuditLog,
  ChatMessageRecord,
  ConsentGrant,
  DocumentIndexRecord,
  InAppNotificationRecord,
  NotificationPreferencesRecord,
  Opportunity,
  OpportunityLifecycle,
  ProfileAttribute,
  RecentOpportunityView,
  Reminder,
  SavedOpportunity,
  SmartNotification,
  UserIntent,
  UserPreferences,
  UserRole,
} from '../domain/schemas';
import type { WrappedKeyEnvelope } from './crypto';

export interface VaultMetaRecord {
  id: 'primary';
  lockEnabled: boolean;
  wrappedKey: WrappedKeyEnvelope | null;
  updatedAt: number;
}

export class AnantaDatabase extends Dexie {
  roles!: Table<UserRole, string>;
  profileAttributes!: Table<ProfileAttribute, string>;
  intents!: Table<UserIntent, string>;
  opportunities!: Table<Opportunity, string>;
  lifecycles!: Table<OpportunityLifecycle, string>;
  documents!: Table<DocumentIndexRecord, string>;
  reminders!: Table<Reminder, string>;
  auditLogs!: Table<AuditLog, string>;
  vaultMeta!: Table<VaultMetaRecord, string>;
  savedOpportunities!: Table<SavedOpportunity, string>;
  recentViews!: Table<RecentOpportunityView, string>;
  userPreferences!: Table<UserPreferences, string>;
  consentGrants!: Table<ConsentGrant, string>;
  agentAuditLogs!: Table<AgentAuditLog, string>;
  smartNotifications!: Table<SmartNotification, string>;
  applicationDrafts!: Table<ApplicationDraft, string>;
  applicationSubmissions!: Table<ApplicationSubmissionRecord, string>;
  inAppNotifications!: Table<InAppNotificationRecord, string>;
  notificationPreferences!: Table<NotificationPreferencesRecord, string>;
  chatMessages!: Table<ChatMessageRecord, string>;

  constructor(name = 'ananta-ai-vault') {
    super(name);
    this.version(1).stores({
      roles: 'id, slug, isActive, priority',
      profileAttributes: 'key, category, sensitivity, updatedAt',
      intents: 'id, status, category, targetDate',
      opportunities: 'id, category, sector, regionCode, deadlineAt',
      lifecycles: 'id, opportunityId, intentId, stage, renewalAt, updatedAt',
      documents: 'id, docType, expiresAt, createdAt',
      reminders: 'id, opportunityId, documentId, dueAt, dismissed',
      auditLogs: 'id, timestamp, action',
      vaultMeta: 'id',
    });
    this.version(2)
      .stores({
        roles: 'id, slug, isActive, priority',
        profileAttributes: 'key, category, sensitivity, updatedAt',
        intents: 'id, status, category, targetDate',
        opportunities: 'id, category, sector, regionCode, deadlineAt',
        lifecycles: 'id, opportunityId, intentId, stage, renewalAt, updatedAt',
        documents: 'id, docType, expiresAt, createdAt',
        reminders: 'id, opportunityId, documentId, dueAt, dismissed',
        auditLogs: 'id, timestamp, action',
        vaultMeta: 'id',
      })
      .upgrade(async (tx) => {
        const oppTable = tx.table('opportunities');
        await oppTable.toCollection().modify((opp: Partial<Opportunity>) => {
          if (!opp.verificationStatus) {
            opp.verificationStatus = 'sample_fixture';
            opp.isSampleFixture = true;
            opp.lastVerifiedAt = null;
          }
        });
      });
    this.version(3)
      .stores({
        roles: 'id, slug, isActive, priority',
        profileAttributes: 'key, category, sensitivity, updatedAt',
        intents: 'id, status, category, targetDate',
        opportunities: 'id, category, sector, verificationStatus, regionCode, deadlineAt',
        lifecycles: 'id, opportunityId, intentId, stage, renewalAt, updatedAt',
        documents: 'id, docType, expiresAt, createdAt',
        reminders: 'id, opportunityId, documentId, dueAt, dismissed',
        auditLogs: 'id, timestamp, action',
        vaultMeta: 'id',
        savedOpportunities: 'opportunityId, savedAt',
        recentViews: 'opportunityId, viewedAt',
        userPreferences: 'id',
        consentGrants: 'id, scope, expiresAt',
        agentAuditLogs: 'id, traceId, agent, timestamp',
      })
      .upgrade(async (tx) => {
        const oppTable = tx.table('opportunities');
        const { createSeedOpportunities } = await import('../domain/seed');
        const fresh = createSeedOpportunities();
        const byId = new Map(fresh.map((o: Opportunity) => [o.id, o]));
        await oppTable.toCollection().modify((opp: Partial<Opportunity>) => {
          if (opp.id && byId.has(opp.id) && opp.isSampleFixture !== false) {
            Object.assign(opp, byId.get(opp.id));
          }
        });
      });
    this.version(4).stores({
      roles: 'id, slug, isActive, priority',
      profileAttributes: 'key, category, sensitivity, updatedAt',
      intents: 'id, status, category, targetDate',
      opportunities: 'id, category, sector, verificationStatus, regionCode, deadlineAt',
      lifecycles: 'id, opportunityId, intentId, stage, renewalAt, updatedAt',
      documents: 'id, docType, expiresAt, createdAt',
      reminders: 'id, opportunityId, documentId, dueAt, dismissed',
      auditLogs: 'id, timestamp, action',
      vaultMeta: 'id',
      savedOpportunities: 'opportunityId, savedAt',
      recentViews: 'opportunityId, viewedAt',
      userPreferences: 'id',
      consentGrants: 'id, scope, opportunityId, revokedAt, expiresAt',
      agentAuditLogs: 'id, traceId, agent, timestamp',
      smartNotifications: 'id, opportunityId, status, updatedAt',
      applicationDrafts: 'id, opportunityId, consentId, updatedAt',
      applicationSubmissions: 'id, opportunityId, applicationId, portalStatus, idempotencyKey, updatedAt',
    });
    this.version(5).stores({
      roles: 'id, slug, isActive, priority',
      profileAttributes: 'key, category, sensitivity, updatedAt',
      intents: 'id, status, category, targetDate',
      opportunities: 'id, category, sector, verificationStatus, regionCode, deadlineAt',
      lifecycles: 'id, opportunityId, intentId, stage, renewalAt, updatedAt',
      documents: 'id, docType, expiresAt, createdAt',
      reminders: 'id, opportunityId, documentId, dueAt, dismissed',
      auditLogs: 'id, timestamp, action',
      vaultMeta: 'id',
      savedOpportunities: 'opportunityId, savedAt',
      recentViews: 'opportunityId, viewedAt',
      userPreferences: 'id',
      consentGrants: 'id, scope, opportunityId, revokedAt, expiresAt',
      agentAuditLogs: 'id, traceId, agent, timestamp',
      smartNotifications: 'id, opportunityId, status, updatedAt',
      applicationDrafts: 'id, opportunityId, consentId, updatedAt',
      applicationSubmissions: 'id, opportunityId, applicationId, portalStatus, idempotencyKey, updatedAt',
      inAppNotifications: 'id, notificationType, isRead, createdAt',
      notificationPreferences: 'id',
      chatMessages: 'id, sessionId, createdAt',
    });
  }
}

export const db = new AnantaDatabase();

export async function ensureDatabaseSeeded(targetDb: AnantaDatabase = db): Promise<void> {
  const now = Date.now();
  const [roleCountInit, oppCountInit, intentCountInit] = await Promise.all([
    targetDb.roles.count(),
    targetDb.opportunities.count(),
    targetDb.intents.count(),
  ]);
  const seedMod =
    roleCountInit === 0 || oppCountInit === 0 || intentCountInit === 0
      ? await import('../domain/seed')
      : null;

  await targetDb.transaction(
    'rw',
    [
      targetDb.roles,
      targetDb.opportunities,
      targetDb.intents,
      targetDb.vaultMeta,
      targetDb.auditLogs,
      targetDb.userPreferences,
    ],
    async () => {
      const roleCount = await targetDb.roles.count();
      if (roleCount === 0 && seedMod) {
        await targetDb.roles.bulkAdd(seedMod.createInitialRoles(now));
      }

      const oppCount = await targetDb.opportunities.count();
      if (oppCount === 0 && seedMod) {
        await targetDb.opportunities.bulkAdd(seedMod.createSeedOpportunities(now));
      }

      const intentCount = await targetDb.intents.count();
      if (intentCount === 0 && seedMod) {
        await targetDb.intents.bulkAdd(seedMod.createSampleIntents(now));
      }

      const meta = await targetDb.vaultMeta.get('primary');
      if (!meta) {
        await targetDb.vaultMeta.put({
          id: 'primary',
          lockEnabled: false,
          wrappedKey: null,
          updatedAt: now,
        });
      }

      const prefs = await targetDb.userPreferences.get('primary');
      if (!prefs) {
        await targetDb.userPreferences.put({
          id: 'primary',
          locale: 'en',
          presentationMode: 'simple',
          voiceOutputEnabled: false,
          activeIntentId: 'intent_continuity_starter',
          updatedAt: now,
        });
      }

      const auditCount = await targetDb.auditLogs.count();
      if (auditCount === 0) {
        await targetDb.auditLogs.add({
          id: `audit_${now}`,
          timestamp: now,
          action: 'vault.initialized',
          detail: 'Local-first IndexedDB + OPFS vault initialized.',
        });
      }
    },
  );
}

export interface StorageHealth {
  persisted: boolean | null;
  usageBytes: number | null;
  quotaBytes: number | null;
  opfsSupported: boolean;
}

export async function inspectAndPersistStorage(): Promise<StorageHealth> {
  const opfsSupported =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.storage) &&
    typeof navigator.storage.getDirectory === 'function';

  let persisted: boolean | null = null;
  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;

  if (typeof navigator !== 'undefined' && navigator.storage) {
    try {
      if (typeof navigator.storage.persisted === 'function') {
        const alreadyPersisted = await navigator.storage.persisted();
        if (!alreadyPersisted && typeof navigator.storage.persist === 'function') {
          persisted = await navigator.storage.persist();
        } else {
          persisted = alreadyPersisted;
        }
      }
      if (typeof navigator.storage.estimate === 'function') {
        const estimate = await navigator.storage.estimate();
        usageBytes = typeof estimate.usage === 'number' ? estimate.usage : null;
        quotaBytes = typeof estimate.quota === 'number' ? estimate.quota : null;
      }
    } catch {
      // Storage APIs can reject in restricted contexts; degrade gracefully.
    }
  }

  return {
    persisted,
    usageBytes,
    quotaBytes,
    opfsSupported,
  };
}
