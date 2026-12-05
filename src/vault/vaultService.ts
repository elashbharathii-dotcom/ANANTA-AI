import { z } from 'zod';
import {
  ApplicationDraftSchema,
  ConsentGrantSchema,
  DocumentIndexRecordSchema,
  OpportunityLifecycleSchema,
  ProfileAttributeSchema,
  ReminderSchema,
  UserIntentSchema,
  UserRoleSchema,
  type ApplicationDraft,
  type AttributeValue,
  type ConsentAllowedAction,
  type ConsentGrant,
  type DocumentIndexRecord,
  type DocumentType,
  type OpportunityLifecycle,
  type ProfileAttribute,
  type Reminder,
  type UserIntent,
  type UserRole,
} from '../domain/schemas';
import {
  base64ToBytes,
  bytesToBase64,
  createEncryptedBackupBundle,
  decryptBackupBundle,
  decryptBytes,
  encryptBytes,
  generateVaultKey,
  MIN_PASSPHRASE_LENGTH,
  unwrapVaultKey,
  wrapVaultKey,
  type EncryptedBackupBundle,
} from './crypto';
import { db, type AnantaDatabase } from './db';
import {
  deleteVaultBinary,
  readVaultBinary,
  writeVaultBinary,
} from './opfsClient';

export interface StoreDocumentInput {
  title: string;
  docType: DocumentType;
  mimeType: string;
  bytes: Uint8Array;
  issuedAt: number | null;
  expiresAt: number | null;
  extractedMeta?: DocumentIndexRecord['extractedMeta'];
}

const BackupDocumentPayloadSchema = z.object({
  id: z.string().min(1),
  base64: z.string(),
});

const PlainBackupPayloadSchema = z.object({
  exportedAt: z.number().int().nonnegative(),
  roles: z.array(UserRoleSchema),
  profileAttributes: z.array(ProfileAttributeSchema),
  intents: z.array(UserIntentSchema),
  lifecycles: z.array(OpportunityLifecycleSchema),
  documents: z.array(DocumentIndexRecordSchema),
  reminders: z.array(ReminderSchema),
  documentPayloads: z.array(BackupDocumentPayloadSchema).optional(),
});

export type PlainBackupPayload = {
  exportedAt: number;
  roles: UserRole[];
  profileAttributes: ProfileAttribute[];
  intents: UserIntent[];
  lifecycles: OpportunityLifecycle[];
  documents: DocumentIndexRecord[];
  reminders: Reminder[];
  documentPayloads?: Array<{ id: string; base64: string }>;
};

function sanitizePath(path: string): string {
  return path.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function docAad(docId: string, opfsPath: string): string {
  return `ananta-doc-v1:${docId}:${sanitizePath(opfsPath)}`;
}

export async function enableVaultPassphraseLock(
  passphrase: string,
  targetDb: AnantaDatabase = db,
): Promise<CryptoKey> {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(
      `Passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`,
    );
  }

  const existingMeta = await targetDb.vaultMeta.get('primary');
  if (existingMeta?.lockEnabled && existingMeta.wrappedKey) {
    throw new Error(
      'Vault lock is already enabled. Unlock or rotate your passphrase instead.',
    );
  }

  // Generate extractable temporarily only to wrap, then re-import non-extractable.
  const tempKey = await generateVaultKey(true);
  const wrapped = await wrapVaultKey(tempKey, passphrase);
  const runtimeKey = await unwrapVaultKey(passphrase, wrapped, false);
  const now = Date.now();

  // Persist vaultMeta FIRST so if any migration step fails, key is never lost.
  await targetDb.vaultMeta.put({
    id: 'primary',
    lockEnabled: true,
    wrappedKey: wrapped,
    updatedAt: now,
  });

  // Retroactively encrypt any pre-existing plaintext documents in the vault.
  const existingDocs = await targetDb.documents.toArray();
  let migratedCount = 0;
  for (const doc of existingDocs) {
    if (!doc.encrypted) {
      const plainBytes = await readVaultBinary(doc.opfsPath, doc.storageBackend);
      const aad = docAad(doc.id, doc.opfsPath);
      const { cipher, ivBase64 } = await encryptBytes(plainBytes, runtimeKey, aad);
      const writeRes = await writeVaultBinary(doc.opfsPath, cipher);
      await targetDb.documents.update(doc.id, {
        encrypted: true,
        ivBase64,
        aadVersion: 1,
        storageBackend: writeRes.backend,
        updatedAt: now,
      });
      migratedCount += 1;
    }
  }

  await targetDb.auditLogs.add({
    id: `audit_${now}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: now,
    action: 'vault.lock_enabled',
    detail: `Enabled AES-GCM-256 + PBKDF2-SHA256 vault lock${migratedCount > 0 ? ` and encrypted ${migratedCount} existing file(s)` : ''}.`,
  });

  return runtimeKey;
}

export async function changeVaultPassphrase(
  currentPassphrase: string,
  newPassphrase: string,
  targetDb: AnantaDatabase = db,
): Promise<CryptoKey> {
  if (newPassphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(
      `New passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`,
    );
  }
  const meta = await targetDb.vaultMeta.get('primary');
  if (!meta?.lockEnabled || !meta.wrappedKey) {
    throw new Error('Vault lock is not configured.');
  }

  // Unwrap temporarily as extractable solely to re-wrap with the new passphrase.
  const extractableKey = await unwrapVaultKey(
    currentPassphrase,
    meta.wrappedKey,
    true,
  );
  const newWrapped = await wrapVaultKey(extractableKey, newPassphrase);
  const runtimeKey = await unwrapVaultKey(newPassphrase, newWrapped, false);
  const now = Date.now();

  await targetDb.vaultMeta.put({
    id: 'primary',
    lockEnabled: true,
    wrappedKey: newWrapped,
    updatedAt: now,
  });

  await targetDb.auditLogs.add({
    id: `audit_${now}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: now,
    action: 'vault.passphrase_rotated',
    detail: 'Rotated Vault wrapping passphrase without re-encrypting file blobs.',
  });

  return runtimeKey;
}

export async function unlockVaultWithPassphrase(
  passphrase: string,
  targetDb: AnantaDatabase = db,
): Promise<CryptoKey> {
  const meta = await targetDb.vaultMeta.get('primary');
  if (!meta?.lockEnabled || !meta.wrappedKey) {
    throw new Error('Vault lock is not configured.');
  }
  return unwrapVaultKey(passphrase, meta.wrappedKey, false);
}

export async function storeDocumentInVault(
  input: StoreDocumentInput,
  vaultKey: CryptoKey | null,
  targetDb: AnantaDatabase = db,
): Promise<DocumentIndexRecord> {
  const meta = await targetDb.vaultMeta.get('primary');
  if (meta?.lockEnabled && !vaultKey) {
    throw new Error(
      'Vault is locked. Unlock your vault before storing new documents.',
    );
  }

  const now = Date.now();
  const id = `doc_${now}_${Math.random().toString(36).slice(2, 7)}`;
  const rawPath = `${id}.bin`;

  let payloadToWrite = input.bytes;
  let encrypted = false;
  let ivBase64: string | null = null;
  let aadVersion: number | undefined;

  if (vaultKey) {
    const res = await encryptBytes(
      input.bytes,
      vaultKey,
      docAad(id, rawPath),
    );
    payloadToWrite = res.cipher;
    encrypted = true;
    ivBase64 = res.ivBase64;
    aadVersion = 1;
  }

  const writeRes = await writeVaultBinary(rawPath, payloadToWrite);

  const record: DocumentIndexRecord = DocumentIndexRecordSchema.parse({
    id,
    docType: input.docType,
    title: input.title.trim(),
    mimeType: input.mimeType || 'application/octet-stream',
    byteSize: input.bytes.byteLength,
    opfsPath: writeRes.path,
    encrypted,
    ivBase64,
    aadVersion,
    storageBackend: writeRes.backend,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
    extractedMeta: input.extractedMeta,
    createdAt: now,
    updatedAt: now,
  });

  await targetDb.documents.add(record);
  await targetDb.auditLogs.add({
    id: `audit_${now}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: now,
    action: 'document.stored',
    detail: `Stored [${record.docType}] via ${record.storageBackend}${record.encrypted ? ' [AES-GCM]' : ''}.`,
  });

  return record;
}

export async function readDocumentFromVault(
  record: DocumentIndexRecord,
  vaultKey: CryptoKey | null,
): Promise<Uint8Array> {
  const stored = await readVaultBinary(record.opfsPath, record.storageBackend);
  if (!record.encrypted) {
    return stored;
  }
  if (!vaultKey || !record.ivBase64) {
    throw new Error('Vault is locked. Unlock your vault to decrypt this document.');
  }

  if (record.aadVersion === 1) {
    return decryptBytes(
      stored,
      record.ivBase64,
      vaultKey,
      docAad(record.id, record.opfsPath),
    );
  }

  try {
    return await decryptBytes(
      stored,
      record.ivBase64,
      vaultKey,
      docAad(record.id, record.opfsPath),
    );
  } catch {
    return decryptBytes(stored, record.ivBase64, vaultKey);
  }
}

export async function removeDocumentFromVault(
  record: DocumentIndexRecord,
  vaultKey: CryptoKey | null,
  targetDb: AnantaDatabase = db,
): Promise<void> {
  const meta = await targetDb.vaultMeta.get('primary');
  if (meta?.lockEnabled && !vaultKey) {
    throw new Error(
      'Vault is locked. Unlock your vault before deleting documents.',
    );
  }

  await deleteVaultBinary(record.opfsPath);
  await targetDb.documents.delete(record.id);
  const now = Date.now();
  await targetDb.auditLogs.add({
    id: `audit_${now}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: now,
    action: 'document.deleted',
    detail: `Removed [${record.docType}] document from local vault.`,
  });
}

export async function exportEncryptedStateBackup(
  passphrase: string,
  vaultKey: CryptoKey | null = null,
  targetDb: AnantaDatabase = db,
): Promise<EncryptedBackupBundle> {
  const [roles, profileAttributes, intents, lifecycles, documents, reminders] =
    await Promise.all([
      targetDb.roles.toArray(),
      targetDb.profileAttributes.toArray(),
      targetDb.intents.toArray(),
      targetDb.lifecycles.toArray(),
      targetDb.documents.toArray(),
      targetDb.reminders.toArray(),
    ]);

  const hasEncryptedDocs = documents.some((d) => d.encrypted);
  if (hasEncryptedDocs && !vaultKey) {
    throw new Error(
      'Unlock your vault before exporting a backup that includes encrypted documents.',
    );
  }

  const documentPayloads: Array<{ id: string; base64: string }> = [];
  for (const doc of documents) {
    const plain = await readDocumentFromVault(doc, vaultKey);
    documentPayloads.push({
      id: doc.id,
      base64: bytesToBase64(plain),
    });
  }

  const payload: PlainBackupPayload = {
    exportedAt: Date.now(),
    roles,
    profileAttributes,
    intents,
    lifecycles,
    documents,
    reminders,
    documentPayloads,
  };

  return createEncryptedBackupBundle(payload, passphrase);
}

export async function restoreEncryptedStateBackup(
  bundle: unknown,
  passphrase: string,
  vaultKey: CryptoKey | null = null,
  targetDb: AnantaDatabase = db,
): Promise<PlainBackupPayload> {
  const meta = await targetDb.vaultMeta.get('primary');
  if (meta?.lockEnabled && !vaultKey) {
    throw new Error(
      'Vault is locked. Unlock your vault before restoring a backup.',
    );
  }

  const rawPayload = await decryptBackupBundle<unknown>(bundle, passphrase);
  const payload = PlainBackupPayloadSchema.parse(rawPayload);

  const payloadMap = new Map<string, Uint8Array>();
  for (const item of payload.documentPayloads ?? []) {
    payloadMap.set(item.id, base64ToBytes(item.base64));
  }

  for (const doc of payload.documents) {
    if (!payloadMap.has(doc.id)) {
      throw new Error(
        `Backup is incomplete: missing binary payload for document "${doc.title}".`,
      );
    }
  }

  const previousDocs = await targetDb.documents.toArray();
  const restoredDocuments: DocumentIndexRecord[] = [];
  const writtenPaths: string[] = [];

  try {
    for (const doc of payload.documents) {
      const rawBytes = payloadMap.get(doc.id)!;
      const safePath = sanitizePath(doc.opfsPath);

      if (vaultKey) {
        const aad = docAad(doc.id, safePath);
        const { cipher, ivBase64 } = await encryptBytes(rawBytes, vaultKey, aad);
        const writeRes = await writeVaultBinary(safePath, cipher);
        writtenPaths.push(writeRes.path);
        restoredDocuments.push({
          ...doc,
          opfsPath: writeRes.path,
          encrypted: true,
          ivBase64,
          aadVersion: 1,
          storageBackend: writeRes.backend,
        });
      } else {
        const writeRes = await writeVaultBinary(safePath, rawBytes);
        writtenPaths.push(writeRes.path);
        restoredDocuments.push({
          ...doc,
          opfsPath: writeRes.path,
          encrypted: false,
          ivBase64: null,
          aadVersion: undefined,
          storageBackend: writeRes.backend,
        });
      }
    }

    await targetDb.transaction(
      'rw',
      [
        targetDb.roles,
        targetDb.profileAttributes,
        targetDb.intents,
        targetDb.lifecycles,
        targetDb.documents,
        targetDb.reminders,
        targetDb.auditLogs,
      ],
      async () => {
        await Promise.all([
          targetDb.roles.clear(),
          targetDb.profileAttributes.clear(),
          targetDb.intents.clear(),
          targetDb.lifecycles.clear(),
          targetDb.documents.clear(),
          targetDb.reminders.clear(),
        ]);

        if (payload.roles.length) await targetDb.roles.bulkPut(payload.roles);
        if (payload.profileAttributes.length) {
          await targetDb.profileAttributes.bulkPut(payload.profileAttributes);
        }
        if (payload.intents.length) await targetDb.intents.bulkPut(payload.intents);
        if (payload.lifecycles.length) {
          await targetDb.lifecycles.bulkPut(payload.lifecycles);
        }
        if (restoredDocuments.length) {
          await targetDb.documents.bulkPut(restoredDocuments);
        }
        if (payload.reminders.length) {
          await targetDb.reminders.bulkPut(payload.reminders);
        }

        const now = Date.now();
        await targetDb.auditLogs.add({
          id: `audit_${now}`,
          timestamp: now,
          action: 'vault.backup_restored',
          detail: `Restored encrypted snapshot (${restoredDocuments.length} document payload(s)).`,
        });
      },
    );

    // Clean up stale OPFS files from replaced records
    const newPathSet = new Set(restoredDocuments.map((d) => d.opfsPath));
    for (const oldDoc of previousDocs) {
      if (!newPathSet.has(oldDoc.opfsPath)) {
        await deleteVaultBinary(oldDoc.opfsPath);
      }
    }
  } catch (err) {
    // Roll back newly written paths if transaction failed
    for (const p of writtenPaths) {
      if (!previousDocs.some((d) => d.opfsPath === p)) {
        await deleteVaultBinary(p);
      }
    }
    throw err;
  }

  return payload;
}

const DEFAULT_APPLICATION_CONSENT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function draftAad(draftId: string): string {
  return `ananta-draft-v1:${sanitizePath(draftId)}`;
}

export async function encryptStructuredDraftPayload(
  key: CryptoKey,
  draftId: string,
  fields: Record<string, AttributeValue>,
): Promise<{ ciphertextBase64: string; ivBase64: string; aad: string }> {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(fields));
  const aad = draftAad(draftId);
  const { cipher, ivBase64 } = await encryptBytes(jsonBytes, key, aad);
  return {
    ciphertextBase64: bytesToBase64(cipher),
    ivBase64,
    aad,
  };
}

export async function decryptStructuredDraftPayload(
  key: CryptoKey,
  draftId: string,
  blob: { ciphertextBase64: string; ivBase64: string; aad: string },
): Promise<Record<string, AttributeValue>> {
  const expectedAad = draftAad(draftId);
  if (blob.aad !== expectedAad) {
    throw new Error('Application draft AAD integrity mismatch.');
  }
  const plainBytes = await decryptBytes(
    base64ToBytes(blob.ciphertextBase64),
    blob.ivBase64,
    key,
    expectedAad,
  );
  return JSON.parse(new TextDecoder().decode(plainBytes)) as Record<string, AttributeValue>;
}

export function isApplicationConsentValid(
  consent: ConsentGrant | null | undefined,
  opportunityId: string,
  requiredActions: ConsentAllowedAction[] = [
    'read_profile_fields',
    'access_required_documents',
    'prepare_application_draft',
  ],
  now = Date.now(),
): { valid: boolean; reason?: string } {
  if (!consent) {
    return { valid: false, reason: 'No consent grant present for this application.' };
  }
  if (consent.revokedAt !== null && consent.revokedAt !== undefined) {
    return { valid: false, reason: 'Consent for this application has been revoked.' };
  }
  if (consent.expiresAt < now) {
    return { valid: false, reason: 'Consent grant has expired. Please re-authorise.' };
  }
  if (
    consent.scope !== 'application_preparation' &&
    consent.scope !== 'application_submission_handoff'
  ) {
    return { valid: false, reason: `Invalid consent scope "${consent.scope}".` };
  }
  if (consent.opportunityId && consent.opportunityId !== opportunityId) {
    return { valid: false, reason: 'Consent grant does not match this opportunity.' };
  }
  if (consent.excludesLegalDeclarations !== true) {
    return {
      valid: false,
      reason: 'Consent must explicitly exclude automated acceptance of legal declarations.',
    };
  }
  const granted = new Set(consent.allowedActions ?? []);
  for (const act of requiredActions) {
    if (!granted.has(act)) {
      return { valid: false, reason: `Missing required consent action "${act}".` };
    }
  }
  return { valid: true };
}

export async function grantApplicationConsent(
  input: {
    opportunityId: string;
    opportunityTitle: string;
    allowedActions: ConsentAllowedAction[];
    ttlMs?: number;
  },
  targetDb: AnantaDatabase = db,
): Promise<ConsentGrant> {
  const now = Date.now();
  const grant = ConsentGrantSchema.parse({
    id: `consent_app_${input.opportunityId}_${now}`,
    scope: 'application_preparation',
    opportunityId: input.opportunityId,
    allowedActions: input.allowedActions,
    excludesLegalDeclarations: true,
    revokedAt: null,
    grantedAt: now,
    expiresAt: now + (input.ttlMs ?? DEFAULT_APPLICATION_CONSENT_TTL_MS),
    purpose: `Consent to read profile, documents, and prepare draft for "${input.opportunityTitle}" (excludes legal declarations and final submission).`,
  });

  await targetDb.transaction(
    'rw',
    [targetDb.consentGrants, targetDb.auditLogs],
    async () => {
      await targetDb.consentGrants.put(grant);
      await targetDb.auditLogs.add({
        id: `audit_${now}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: now,
        action: 'consent.application_granted',
        detail: `Granted scoped preparation consent for opportunity ${input.opportunityId} (actions: ${input.allowedActions.join(', ')}).`,
      });
    },
  );
  return grant;
}

export async function revokeApplicationConsent(
  consentId: string,
  opportunityId: string,
  targetDb: AnantaDatabase = db,
): Promise<void> {
  const now = Date.now();
  await targetDb.transaction(
    'rw',
    [targetDb.consentGrants, targetDb.applicationDrafts, targetDb.auditLogs],
    async () => {
      const existing = await targetDb.consentGrants.get(consentId);
      if (existing) {
        await targetDb.consentGrants.put({
          ...existing,
          revokedAt: now,
        });
      }
      // Wipe transient unsubmitted draft fields on consent revocation
      const drafts = await targetDb.applicationDrafts
        .where('opportunityId')
        .equals(opportunityId)
        .toArray();
      for (const draft of drafts) {
        await targetDb.applicationDrafts.delete(draft.id);
      }
      await targetDb.auditLogs.add({
        id: `audit_${now}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: now,
        action: 'consent.application_revoked',
        detail: `Revoked consent ${consentId} for opportunity ${opportunityId} and wiped local draft cache.`,
      });
    },
  );
}

export async function saveApplicationDraftToVault(
  draft: ApplicationDraft,
  targetDb: AnantaDatabase = db,
): Promise<void> {
  const parsed = ApplicationDraftSchema.parse(draft);
  await targetDb.applicationDrafts.put(parsed);
}
