import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SqlDatabase } from '../db/database.js';
import { GeminiDocumentAnalyzer } from '../gemini/geminiPlatformServices.js';
import { EligibilityAssessmentRepository } from './eligibilityRepository.js';
import { OpportunityRepository } from './opportunityRepository.js';

export const PRIVATE_VAULT_BUCKET = 'student-private-documents';
export const MAX_VAULT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
]);

const EICAR_SIGNATURE = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

export interface VaultDocumentRecord {
  docId: string;
  syncSubjectId: string;
  title: string;
  originalFileName: string | null;
  docType: string;
  categoryGroup: string;
  mimeType: string;
  byteSize: number;
  storageBucket: string;
  storageObjectPath: string | null;
  storageBackend: 'supabase_storage' | 'local_private_vault';
  sha256Checksum: string | null;
  malwareScanStatus: string;
  malwareScanEngine: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  expiryStatus: 'valid' | 'expiring_soon' | 'expired' | 'no_expiry';
  daysUntilExpiry: number | null;
  retentionUntil: string | null;
  extractedFields: Record<string, string | number | boolean | null>;
  userConfirmed: boolean;
  extractionVerifiedByAi: boolean;
  extractionSource: string;
  ocrConfidence: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentUploadHistoryEntry {
  historyId: string;
  docId: string | null;
  eventType: string;
  docType: string;
  fileNameSanitized: string | null;
  byteSize: number | null;
  scanStatus: string | null;
  storageBackend: string | null;
  createdAt: string;
}

export function sanitizeFileName(raw: string): string {
  const base = path.basename(raw || 'document.bin').replace(/[^a-zA-Z0-9._-]/g, '_');
  return base.slice(0, 120) || 'document.bin';
}

export function resolveDocumentCategoryGroup(docType: string): string {
  switch (docType) {
    case 'income_certificate':
      return 'income';
    case 'caste_certificate':
    case 'caste_or_category_certificate':
      return 'community';
    case 'academic_transcript':
    case 'enrollment_proof':
      return 'academic';
    case 'identity_proof':
    case 'age_proof':
      return 'identity';
    case 'disability_certificate':
      return 'disability';
    case 'bank_passbook':
      return 'banking';
    case 'domicile_certificate':
    case 'residency_proof':
      return 'residency';
    case 'land_record':
    case 'business_registration':
      return 'scheme_specific';
    default:
      return 'general';
  }
}

export function computeExpiryStatus(
  expiresAt: string | Date | null,
  nowMs = Date.now(),
): { status: VaultDocumentRecord['expiryStatus']; daysUntilExpiry: number | null } {
  if (!expiresAt) return { status: 'no_expiry', daysUntilExpiry: null };
  const expMs = new Date(expiresAt).getTime();
  if (Number.isNaN(expMs)) return { status: 'no_expiry', daysUntilExpiry: null };
  const diffDays = Math.ceil((expMs - nowMs) / 86_400_000);
  if (diffDays < 0) return { status: 'expired', daysUntilExpiry: diffDays };
  if (diffDays <= 30) return { status: 'expiring_soon', daysUntilExpiry: diffDays };
  return { status: 'valid', daysUntilExpiry: diffDays };
}

export function validateAndScanDocumentBuffer(input: {
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}): {
  safe: boolean;
  reason?: string;
  scanStatus: 'clean' | 'quarantined';
  scanEngine: string;
  sha256: string;
} {
  const sha256 = crypto.createHash('sha256').update(input.buffer).digest('hex');
  const engine = 'ananta_magic_and_eicar_scanner_v1';

  if (input.buffer.byteLength < 4) {
    return {
      safe: false,
      reason: 'File is empty or too small.',
      scanStatus: 'quarantined',
      scanEngine: engine,
      sha256,
    };
  }
  if (input.buffer.byteLength > MAX_VAULT_FILE_BYTES) {
    return {
      safe: false,
      reason: `File exceeds maximum allowed limit (${MAX_VAULT_FILE_BYTES / (1024 * 1024)} MB).`,
      scanStatus: 'quarantined',
      scanEngine: engine,
      sha256,
    };
  }
  if (!ALLOWED_MIME_TYPES.has(input.mimeType)) {
    return {
      safe: false,
      reason: `Unsupported file MIME type "${input.mimeType}". Allowed: PDF, JPEG, PNG, WebP, DOCX, TXT.`,
      scanStatus: 'quarantined',
      scanEngine: engine,
      sha256,
    };
  }

  // Executable & Script Polyglot Signatures
  const headHex = input.buffer.subarray(0, 8).toString('hex');
  if (headHex.startsWith('4d5a') || headHex.startsWith('7f454c46')) {
    return {
      safe: false,
      reason: 'Malware safeguard: executable binary headers (MZ/ELF) are strictly blocked.',
      scanStatus: 'quarantined',
      scanEngine: engine,
      sha256,
    };
  }

  const headText = input.buffer.subarray(0, 4096).toString('utf8');
  if (headText.includes(EICAR_SIGNATURE)) {
    return {
      safe: false,
      reason: 'Malware scan detected EICAR/malicious payload signature.',
      scanStatus: 'quarantined',
      scanEngine: engine,
      sha256,
    };
  }
  if (/<script\b|javascript:/i.test(headText) && input.mimeType !== 'text/plain') {
    return {
      safe: false,
      reason: 'Malware safeguard: embedded script markup detected inside binary document.',
      scanStatus: 'quarantined',
      scanEngine: engine,
      sha256,
    };
  }

  // Magic-byte validation per MIME type
  if (input.mimeType === 'application/pdf' && !input.buffer.subarray(0, 5).toString('ascii').startsWith('%PDF')) {
    return {
      safe: false,
      reason: 'Invalid PDF header signature (%PDF missing).',
      scanStatus: 'quarantined',
      scanEngine: engine,
      sha256,
    };
  }
  if (
    input.mimeType === 'image/png' &&
    headHex !== '89504e470d0a1a0a'
  ) {
    return {
      safe: false,
      reason: 'Invalid PNG magic-byte header.',
      scanStatus: 'quarantined',
      scanEngine: engine,
      sha256,
    };
  }
  if (
    input.mimeType === 'image/jpeg' &&
    !headHex.startsWith('ffd8ff')
  ) {
    return {
      safe: false,
      reason: 'Invalid JPEG magic-byte header.',
      scanStatus: 'quarantined',
      scanEngine: engine,
      sha256,
    };
  }

  return {
    safe: true,
    scanStatus: 'clean',
    scanEngine: engine,
    sha256,
  };
}

export class DocumentVaultRepository {
  private readonly signingSecret: string;
  private readonly privateVaultDir: string;
  private readonly memoryBlobStore = new Map<string, { buffer: Buffer; mimeType: string; fileName: string }>();
  private readonly supabaseAdmin: SupabaseClient | null;
  private readonly eligRepo: EligibilityAssessmentRepository;
  private readonly oppRepo: OpportunityRepository;

  constructor(
    private readonly db: SqlDatabase,
    opts?: {
      supabaseAdmin?: SupabaseClient | null;
      signingSecret?: string;
      privateVaultDir?: string;
    },
  ) {
    this.supabaseAdmin = opts?.supabaseAdmin ?? null;
    this.signingSecret = (opts?.signingSecret ?? crypto.randomBytes(32).toString('hex')).trim();
    this.privateVaultDir =
      opts?.privateVaultDir ?? path.resolve(process.cwd(), '.data', 'private_vault');
    this.eligRepo = new EligibilityAssessmentRepository(db);
    this.oppRepo = new OpportunityRepository(db);
  }

  private async ensurePrivateBucket(): Promise<boolean> {
    if (!this.supabaseAdmin) return false;
    try {
      const { data: bucket } = await this.supabaseAdmin.storage.getBucket(PRIVATE_VAULT_BUCKET);
      if (bucket) {
        if (bucket.public) {
          await this.supabaseAdmin.storage.updateBucket(PRIVATE_VAULT_BUCKET, {
            public: false,
            fileSizeLimit: MAX_VAULT_FILE_BYTES,
          });
        }
        return true;
      }
      const { error } = await this.supabaseAdmin.storage.createBucket(PRIVATE_VAULT_BUCKET, {
        public: false,
        fileSizeLimit: MAX_VAULT_FILE_BYTES,
        allowedMimeTypes: Array.from(ALLOWED_MIME_TYPES),
      });
      return !error;
    } catch {
      return false;
    }
  }

  private signDownloadToken(payload: { docId: string; syncSubjectId: string; exp: number }): string {
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', this.signingSecret).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  verifyDownloadToken(token: string): { docId: string; syncSubjectId: string; exp: number } | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    if (!body || !sig) return null;
    const expected = crypto.createHmac('sha256', this.signingSecret).update(body).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
        docId: string;
        syncSubjectId: string;
        exp: number;
      };
      if (!parsed.docId || !parsed.syncSubjectId || parsed.exp <= Math.floor(Date.now() / 1000)) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private async storeFileObject(
    syncSubjectId: string,
    objectPath: string,
    fileName: string,
    mimeType: string,
    buffer: Buffer,
  ): Promise<'supabase_storage' | 'local_private_vault'> {
    if (this.supabaseAdmin) {
      const bucketOk = await this.ensurePrivateBucket();
      if (bucketOk) {
        try {
          const { error } = await this.supabaseAdmin.storage
            .from(PRIVATE_VAULT_BUCKET)
            .upload(objectPath, buffer, {
              contentType: mimeType,
              upsert: true,
            });
          if (!error) {
            return 'supabase_storage';
          }
        } catch {
          // Offline / unreachable Supabase fallback strictly to private encrypted-path vault
        }
      }
    }

    // Store strictly inside private non-public Vault directory + memory cache for `:memory:` tests
    this.memoryBlobStore.set(objectPath, { buffer, mimeType, fileName });
    try {
      const targetPath = path.resolve(this.privateVaultDir, syncSubjectId, path.basename(objectPath));
      if (targetPath.startsWith(this.privateVaultDir)) {
        await fs.mkdir(path.dirname(targetPath), { recursive: true });
        await fs.writeFile(targetPath, buffer);
      }
    } catch {
      // Non-fatal in ephemeral read-only environments when memory cache holds object
    }
    return 'local_private_vault';
  }

  private async deleteFileObject(
    syncSubjectId: string,
    objectPath: string | null,
    storageBackend: string,
  ): Promise<void> {
    if (!objectPath) return;
    if (storageBackend === 'supabase_storage' && this.supabaseAdmin) {
      try {
        await this.supabaseAdmin.storage.from(PRIVATE_VAULT_BUCKET).remove([objectPath]);
      } catch {
        // Non-fatal removal guard
      }
    }
    this.memoryBlobStore.delete(objectPath);
    try {
      const targetPath = path.resolve(this.privateVaultDir, syncSubjectId, path.basename(objectPath));
      if (targetPath.startsWith(this.privateVaultDir)) {
        await fs.unlink(targetPath).catch(() => {});
      }
    } catch {
      // Ignore missing local file
    }
  }

  async readLocalPrivateBlob(
    syncSubjectId: string,
    objectPath: string,
    fallbackName: string,
    fallbackMime: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string } | null> {
    const inMem = this.memoryBlobStore.get(objectPath);
    if (inMem) return inMem;
    try {
      const targetPath = path.resolve(this.privateVaultDir, syncSubjectId, path.basename(objectPath));
      if (!targetPath.startsWith(this.privateVaultDir)) return null;
      const buf = await fs.readFile(targetPath);
      return { buffer: buf, mimeType: fallbackMime, fileName: fallbackName };
    } catch {
      return null;
    }
  }

  private async assertMinorGuardianSafe(syncSubjectId: string): Promise<boolean> {
    const res = await this.db.query<{
      is_minor: boolean | null;
      guardian_consent_granted: boolean | null;
    }>(
      `SELECT is_minor, guardian_consent_granted
       FROM student_profiles
       WHERE sync_subject_id = $1::uuid
       LIMIT 1`,
      [syncSubjectId],
    );
    const prof = res.rows[0];
    if (prof?.is_minor && !prof.guardian_consent_granted) {
      throw new Error(
        'GUARDIAN_CONSENT_REQUIRED: Students under 18 require verified parent/guardian consent before uploading documents.',
      );
    }
    return Boolean(prof?.guardian_consent_granted);
  }

  private async recordUploadHistory(entry: {
    docId?: string | null;
    syncSubjectId: string;
    userId?: string | null;
    eventType:
      | 'uploaded'
      | 'replaced'
      | 'metadata_extracted'
      | 'metadata_confirmed'
      | 'signed_download_issued'
      | 'downloaded'
      | 'deleted'
      | 'malware_blocked';
    docType: string;
    fileName?: string | null;
    byteSize?: number | null;
    scanStatus?: string | null;
    storageBackend?: string | null;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO document_upload_history (
         doc_id, sync_subject_id, user_id, event_type, doc_type,
         file_name_sanitized, byte_size, scan_status, storage_backend
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9)`,
      [
        entry.docId ?? null,
        entry.syncSubjectId,
        entry.userId ?? null,
        entry.eventType,
        entry.docType,
        entry.fileName ? sanitizeFileName(entry.fileName) : null,
        entry.byteSize ?? null,
        entry.scanStatus ?? null,
        entry.storageBackend ?? null,
      ],
    );
  }

  private async syncProfileDocumentReadiness(syncSubjectId: string): Promise<void> {
    const activeRes = await this.db.query<{ doc_type: string; expires_at: string | Date | null }>(
      `SELECT doc_type, expires_at
       FROM student_document_metadata
       WHERE sync_subject_id = $1::uuid AND deleted_at IS NULL`,
      [syncSubjectId],
    );
    const patch: Record<string, string> = {};
    for (const r of activeRes.rows) {
      const exp = computeExpiryStatus(r.expires_at);
      patch[r.doc_type] = exp.status === 'expired' ? 'in_progress' : 'ready';
    }
    if (Object.keys(patch).length > 0) {
      await this.db.query(
        `UPDATE student_profiles
         SET document_readiness = document_readiness || $2::jsonb,
             updated_at = NOW()
         WHERE sync_subject_id = $1::uuid`,
        [syncSubjectId, JSON.stringify(patch)],
      );
    }
  }

  async uploadDocument(input: {
    syncSubjectId: string;
    userId?: string | null;
    title: string;
    docType: string;
    fileName: string;
    mimeType: string;
    base64Content: string;
    issuedAtIso?: string | null;
    expiresAtIso?: string | null;
    retentionDays?: number;
    consentGranted: boolean;
    extractWithGemini?: boolean;
    docAnalyzer?: GeminiDocumentAnalyzer;
    replaceDocId?: string;
  }): Promise<{
    document: VaultDocumentRecord;
    requiresUserConfirmation: boolean;
    extractedCandidateFields: Record<string, string | number | boolean | null>;
  }> {
    if (!input.consentGranted) {
      throw new Error('DOCUMENT_CONSENT_REQUIRED: Explicit consent required to upload to private Document Vault.');
    }
    const guardianVerified = await this.assertMinorGuardianSafe(input.syncSubjectId);

    const buffer = Buffer.from(input.base64Content, 'base64');
    const safeName = sanitizeFileName(input.fileName);
    const scan = validateAndScanDocumentBuffer({
      fileName: safeName,
      mimeType: input.mimeType,
      buffer,
    });

    if (!scan.safe) {
      await this.recordUploadHistory({
        syncSubjectId: input.syncSubjectId,
        userId: input.userId,
        eventType: 'malware_blocked',
        docType: input.docType,
        fileName: safeName,
        byteSize: buffer.byteLength,
        scanStatus: scan.scanStatus,
        storageBackend: 'rejected',
      });
      throw new Error(`UNSAFE_DOCUMENT_BLOCKED: ${scan.reason ?? 'Blocked by malware/type validation.'}`);
    }

    const docId = crypto.randomUUID();
    const objectPath = `${input.syncSubjectId}/${docId}_${safeName}`;
    const storageBackend = await this.storeFileObject(
      input.syncSubjectId,
      objectPath,
      safeName,
      input.mimeType,
      buffer,
    );

    let extractedFields: Record<string, string | number | boolean | null> = {};
    let extractionSource = 'manual';
    let ocrConfidence: number | null = null;
    let resolvedDocType = input.docType;

    if (input.extractWithGemini && input.docAnalyzer) {
      const aiOut = await input.docAnalyzer.analyzeDocument({
        traceId: `vault_ext_${Date.now()}`,
        file: {
          name: safeName,
          mimeType: input.mimeType,
          base64: input.base64Content,
          byteSize: buffer.byteLength,
        },
        consentGranted: true,
        docTypeHint: input.docType,
      });
      extractedFields = aiOut.extractedFields;
      extractionSource = aiOut.extractionSource;
      ocrConfidence = aiOut.ocrConfidence;
      if (input.docType === 'other' && aiOut.docType) {
        resolvedDocType = aiOut.docType;
      }
    }

    const retentionDays = Math.min(Math.max(input.retentionDays ?? 1825, 30), 3650);
    const retentionUntilIso = new Date(Date.now() + retentionDays * 86_400_000).toISOString();
    const categoryGroup = resolveDocumentCategoryGroup(resolvedDocType);

    // IMPORTANT: Never mark AI-extracted info as officially verified (`extraction_verified_by_ai = FALSE`, `verified = FALSE`)
    const userConfirmed = !input.extractWithGemini;

    await this.db.query(
      `INSERT INTO student_document_metadata (
         doc_id, sync_subject_id, user_id, title, original_file_name,
         doc_type, category_group, mime_type, byte_size,
         storage_bucket, storage_object_path, storage_backend, sha256_checksum,
         malware_scan_status, malware_scan_engine, malware_scanned_at,
         issued_at, expires_at, retention_until, guardian_consent_verified,
         verified, user_confirmed, extraction_verified_by_ai,
         extracted_fields, extraction_source, ocr_confidence,
         confirmed_at
       ) VALUES (
         $1::uuid, $2::uuid, $3::uuid, $4, $5,
         $6, $7, $8, $9,
         $10, $11, $12, $13,
         $14, $15, NOW(),
         $16, $17, $18, $19,
         FALSE, $20, FALSE,
         $21::jsonb, $22, $23,
         CASE WHEN $20 THEN NOW() ELSE NULL END
       )`,
      [
        docId,
        input.syncSubjectId,
        input.userId ?? null,
        input.title.trim().slice(0, 140),
        safeName,
        resolvedDocType,
        categoryGroup,
        input.mimeType,
        buffer.byteLength,
        PRIVATE_VAULT_BUCKET,
        objectPath,
        storageBackend,
        scan.sha256,
        scan.scanStatus,
        scan.scanEngine,
        input.issuedAtIso ?? null,
        input.expiresAtIso ?? null,
        retentionUntilIso,
        guardianVerified,
        userConfirmed,
        JSON.stringify(extractedFields),
        extractionSource,
        ocrConfidence,
      ],
    );

    if (input.replaceDocId) {
      const oldRes = await this.db.query<{
        doc_id: string;
        storage_object_path: string | null;
        storage_backend: string;
        doc_type: string;
      }>(
        `SELECT doc_id, storage_object_path, storage_backend, doc_type
         FROM student_document_metadata
         WHERE doc_id = $1::uuid AND sync_subject_id = $2::uuid AND deleted_at IS NULL`,
        [input.replaceDocId, input.syncSubjectId],
      );
      const oldDoc = oldRes.rows[0];
      if (oldDoc) {
        await this.deleteFileObject(input.syncSubjectId, oldDoc.storage_object_path, oldDoc.storage_backend);
        await this.db.query(
          `UPDATE student_document_metadata
           SET deleted_at = NOW(), replaced_by_doc_id = $3::uuid, extracted_fields = '{}'::jsonb, updated_at = NOW()
           WHERE doc_id = $1::uuid AND sync_subject_id = $2::uuid`,
          [oldDoc.doc_id, input.syncSubjectId, docId],
        );
        await this.recordUploadHistory({
          docId,
          syncSubjectId: input.syncSubjectId,
          userId: input.userId,
          eventType: 'replaced',
          docType: resolvedDocType,
          fileName: safeName,
          byteSize: buffer.byteLength,
          scanStatus: scan.scanStatus,
          storageBackend,
        });
      }
    } else {
      await this.recordUploadHistory({
        docId,
        syncSubjectId: input.syncSubjectId,
        userId: input.userId,
        eventType: 'uploaded',
        docType: resolvedDocType,
        fileName: safeName,
        byteSize: buffer.byteLength,
        scanStatus: scan.scanStatus,
        storageBackend,
      });
    }

    await this.syncProfileDocumentReadiness(input.syncSubjectId);
    await this.eligRepo.evaluateAndPersistForStudent({
      syncSubjectId: input.syncSubjectId,
      userId: input.userId ?? null,
      triggerEvent: 'document_updated',
    });

    const list = await this.listDocuments(input.syncSubjectId);
    const created = list.items.find((d) => d.docId === docId)!;
    return {
      document: created,
      requiresUserConfirmation: !userConfirmed,
      extractedCandidateFields: extractedFields,
    };
  }

  async confirmExtractedMetadata(input: {
    syncSubjectId: string;
    userId?: string | null;
    docId: string;
    docType?: string;
    confirmedFields: Record<string, string | number | boolean | null>;
    expiresAtIso?: string | null;
  }): Promise<VaultDocumentRecord | null> {
    const existing = await this.db.query<{ doc_id: string; doc_type: string }>(
      `SELECT doc_id, doc_type
       FROM student_document_metadata
       WHERE doc_id = $1::uuid AND sync_subject_id = $2::uuid AND deleted_at IS NULL`,
      [input.docId, input.syncSubjectId],
    );
    if (existing.rows.length === 0) return null;

    const finalDocType = input.docType ?? existing.rows[0]!.doc_type;
    await this.db.query(
      `UPDATE student_document_metadata
       SET doc_type = $3,
           category_group = $4,
           extracted_fields = $5::jsonb,
           expires_at = COALESCE($6, expires_at),
           user_confirmed = TRUE,
           confirmed_at = NOW(),
           updated_at = NOW()
       WHERE doc_id = $1::uuid AND sync_subject_id = $2::uuid`,
      [
        input.docId,
        input.syncSubjectId,
        finalDocType,
        resolveDocumentCategoryGroup(finalDocType),
        JSON.stringify(input.confirmedFields),
        input.expiresAtIso ?? null,
      ],
    );

    await this.recordUploadHistory({
      docId: input.docId,
      syncSubjectId: input.syncSubjectId,
      userId: input.userId,
      eventType: 'metadata_confirmed',
      docType: finalDocType,
    });

    await this.syncProfileDocumentReadiness(input.syncSubjectId);
    await this.eligRepo.evaluateAndPersistForStudent({
      syncSubjectId: input.syncSubjectId,
      userId: input.userId ?? null,
      triggerEvent: 'document_updated',
    });

    const list = await this.listDocuments(input.syncSubjectId);
    return list.items.find((d) => d.docId === input.docId) ?? null;
  }

  async createSignedDownloadUrl(input: {
    syncSubjectId: string;
    userId?: string | null;
    docId: string;
    expiresInSeconds?: number;
  }): Promise<{
    signedUrl: string;
    expiresAt: string;
    expiresInSeconds: number;
    storageBackend: string;
  } | null> {
    const res = await this.db.query<{
      doc_id: string;
      doc_type: string;
      storage_bucket: string;
      storage_object_path: string | null;
      storage_backend: string;
    }>(
      `SELECT doc_id, doc_type, storage_bucket, storage_object_path, storage_backend
       FROM student_document_metadata
       WHERE doc_id = $1::uuid AND sync_subject_id = $2::uuid AND deleted_at IS NULL
       LIMIT 1`,
      [input.docId, input.syncSubjectId],
    );
    const doc = res.rows[0];
    if (!doc) return null;

    const ttl = Math.min(Math.max(input.expiresInSeconds ?? 120, 30), 600);
    const expiresAtIso = new Date(Date.now() + ttl * 1000).toISOString();
    let signedUrl: string | null = null;

    if (doc.storage_backend === 'supabase_storage' && doc.storage_object_path && this.supabaseAdmin) {
      try {
        const { data } = await this.supabaseAdmin.storage
          .from(doc.storage_bucket || PRIVATE_VAULT_BUCKET)
          .createSignedUrl(doc.storage_object_path, ttl);
        if (data?.signedUrl) signedUrl = data.signedUrl;
      } catch {
        // Fallback below issues authenticated token endpoint
      }
    }

    if (!signedUrl) {
      const expSec = Math.floor(Date.now() / 1000) + ttl;
      const token = this.signDownloadToken({
        docId: doc.doc_id,
        syncSubjectId: input.syncSubjectId,
        exp: expSec,
      });
      signedUrl = `/api/v1/documents/vault/${doc.doc_id}/download?token=${encodeURIComponent(token)}`;
    }

    await this.recordUploadHistory({
      docId: doc.doc_id,
      syncSubjectId: input.syncSubjectId,
      userId: input.userId,
      eventType: 'signed_download_issued',
      docType: doc.doc_type,
      storageBackend: doc.storage_backend,
    });

    return {
      signedUrl,
      expiresAt: expiresAtIso,
      expiresInSeconds: ttl,
      storageBackend: doc.storage_backend,
    };
  }

  async resolveDownloadBySignedToken(
    docId: string,
    token: string,
    requestingSubjectId?: string | null,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string } | 'forbidden' | null> {
    const verified = this.verifyDownloadToken(token);
    if (!verified || verified.docId !== docId) return 'forbidden';
    if (requestingSubjectId && requestingSubjectId !== verified.syncSubjectId) return 'forbidden';

    const res = await this.db.query<{
      doc_id: string;
      doc_type: string;
      original_file_name: string | null;
      mime_type: string;
      storage_object_path: string | null;
      storage_backend: string;
    }>(
      `SELECT doc_id, doc_type, original_file_name, mime_type, storage_object_path, storage_backend
       FROM student_document_metadata
       WHERE doc_id = $1::uuid AND sync_subject_id = $2::uuid AND deleted_at IS NULL
       LIMIT 1`,
      [docId, verified.syncSubjectId],
    );
    const row = res.rows[0];
    if (!row || !row.storage_object_path) return null;

    const blob = await this.readLocalPrivateBlob(
      verified.syncSubjectId,
      row.storage_object_path,
      row.original_file_name ?? 'document.bin',
      row.mime_type,
    );
    if (!blob) return null;

    await this.recordUploadHistory({
      docId: row.doc_id,
      syncSubjectId: verified.syncSubjectId,
      eventType: 'downloaded',
      docType: row.doc_type,
      fileName: blob.fileName,
      byteSize: blob.buffer.byteLength,
      storageBackend: row.storage_backend,
    });

    return blob;
  }

  async deleteVaultDocument(
    syncSubjectId: string,
    docId: string,
    userId?: string | null,
  ): Promise<boolean> {
    const existing = await this.db.query<{
      doc_id: string;
      doc_type: string;
      storage_object_path: string | null;
      storage_backend: string;
    }>(
      `SELECT doc_id, doc_type, storage_object_path, storage_backend
       FROM student_document_metadata
       WHERE doc_id = $1::uuid AND sync_subject_id = $2::uuid AND deleted_at IS NULL
       LIMIT 1`,
      [docId, syncSubjectId],
    );
    const doc = existing.rows[0];
    if (!doc) return false;

    await this.deleteFileObject(syncSubjectId, doc.storage_object_path, doc.storage_backend);

    // Scrub extracted metadata upon deletion to honor retention/deletion policy cleanly
    await this.db.query(
      `UPDATE student_document_metadata
       SET deleted_at = NOW(), extracted_fields = '{}'::jsonb, updated_at = NOW()
       WHERE doc_id = $1::uuid AND sync_subject_id = $2::uuid`,
      [docId, syncSubjectId],
    );

    await this.recordUploadHistory({
      docId,
      syncSubjectId,
      userId,
      eventType: 'deleted',
      docType: doc.doc_type,
      storageBackend: doc.storage_backend,
    });

    await this.syncProfileDocumentReadiness(syncSubjectId);
    await this.eligRepo.evaluateAndPersistForStudent({
      syncSubjectId,
      userId: userId ?? null,
      triggerEvent: 'document_updated',
    });

    return true;
  }

  async listDocuments(syncSubjectId: string): Promise<{
    items: VaultDocumentRecord[];
    expiringSoonCount: number;
    expiredCount: number;
  }> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM student_document_metadata
       WHERE sync_subject_id = $1::uuid AND deleted_at IS NULL
       ORDER BY updated_at DESC`,
      [syncSubjectId],
    );

    let expiringSoonCount = 0;
    let expiredCount = 0;

    const items: VaultDocumentRecord[] = res.rows.map((r) => {
      const exp = computeExpiryStatus(r.expires_at as string | Date | null);
      if (exp.status === 'expiring_soon') expiringSoonCount += 1;
      else if (exp.status === 'expired') expiredCount += 1;

      const parsedFields =
        typeof r.extracted_fields === 'string'
          ? (JSON.parse(r.extracted_fields) as Record<string, string | number | boolean | null>)
          : ((r.extracted_fields as Record<string, string | number | boolean | null>) ?? {});

      return {
        docId: String(r.doc_id),
        syncSubjectId: String(r.sync_subject_id),
        title: String(r.title ?? r.doc_type ?? 'Student Document'),
        originalFileName: r.original_file_name ? String(r.original_file_name) : null,
        docType: String(r.doc_type),
        categoryGroup: String(r.category_group ?? resolveDocumentCategoryGroup(String(r.doc_type))),
        mimeType: String(r.mime_type),
        byteSize: Number(r.byte_size ?? 0),
        storageBucket: String(r.storage_bucket ?? PRIVATE_VAULT_BUCKET),
        storageObjectPath: r.storage_object_path ? String(r.storage_object_path) : null,
        storageBackend: (r.storage_backend as VaultDocumentRecord['storageBackend']) ?? 'local_private_vault',
        sha256Checksum: r.sha256_checksum ? String(r.sha256_checksum) : null,
        malwareScanStatus: String(r.malware_scan_status ?? 'clean'),
        malwareScanEngine: r.malware_scan_engine ? String(r.malware_scan_engine) : null,
        issuedAt: r.issued_at ? new Date(r.issued_at as string | Date).toISOString() : null,
        expiresAt: r.expires_at ? new Date(r.expires_at as string | Date).toISOString() : null,
        expiryStatus: exp.status,
        daysUntilExpiry: exp.daysUntilExpiry,
        retentionUntil: r.retention_until ? new Date(r.retention_until as string | Date).toISOString() : null,
        extractedFields: parsedFields,
        userConfirmed: Boolean(r.user_confirmed),
        extractionVerifiedByAi: Boolean(r.extraction_verified_by_ai),
        extractionSource: String(r.extraction_source ?? 'manual'),
        ocrConfidence: r.ocr_confidence !== null && r.ocr_confidence !== undefined ? Number(r.ocr_confidence) : null,
        createdAt: new Date(r.created_at as string | Date).toISOString(),
        updatedAt: new Date(r.updated_at as string | Date).toISOString(),
      };
    });

    return { items, expiringSoonCount, expiredCount };
  }

  async listUploadHistory(syncSubjectId: string, limit = 50): Promise<DocumentUploadHistoryEntry[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT history_id, doc_id, event_type, doc_type, file_name_sanitized,
              byte_size, scan_status, storage_backend, created_at
       FROM document_upload_history
       WHERE sync_subject_id = $1::uuid
       ORDER BY created_at DESC
       LIMIT $2`,
      [syncSubjectId, Math.min(Math.max(limit, 1), 200)],
    );
    return res.rows.map((r) => ({
      historyId: String(r.history_id),
      docId: r.doc_id ? String(r.doc_id) : null,
      eventType: String(r.event_type),
      docType: String(r.doc_type),
      fileNameSanitized: r.file_name_sanitized ? String(r.file_name_sanitized) : null,
      byteSize: r.byte_size !== null && r.byte_size !== undefined ? Number(r.byte_size) : null,
      scanStatus: r.scan_status ? String(r.scan_status) : null,
      storageBackend: r.storage_backend ? String(r.storage_backend) : null,
      createdAt: new Date(r.created_at as string | Date).toISOString(),
    }));
  }

  async buildApplicationChecklists(
    syncSubjectId: string,
    opportunityId?: string,
  ): Promise<
    Array<{
      opportunityId: string;
      title: string;
      provider: string;
      readyCount: number;
      missingMandatoryCount: number;
      expiredCount: number;
      items: Array<{
        docType: string;
        label: string;
        mandatory: boolean;
        status: 'ready' | 'expired' | 'missing';
        matchedDocTitle: string | null;
      }>;
    }>
  > {
    const [{ items: docs }, targetIdsRes] = await Promise.all([
      this.listDocuments(syncSubjectId),
      opportunityId
        ? Promise.resolve({ rows: [{ opportunity_id: opportunityId }] })
        : this.db.query<{ opportunity_id: string }>(
            `SELECT DISTINCT opportunity_id
             FROM (
               SELECT opportunity_id FROM saved_opportunities WHERE sync_subject_id = $1::uuid
               UNION
               SELECT opportunity_id FROM user_applications WHERE sync_subject_id = $1::uuid
             ) sub
             LIMIT 10`,
            [syncSubjectId],
          ),
    ]);

    const ids = targetIdsRes.rows.map((r) => r.opportunity_id);
    if (ids.length === 0) {
      const top = await this.oppRepo.listOpportunities({ verifiedOnly: true, limit: 4 });
      top.items.forEach((o) => ids.push(o.id));
    }

    const opps = await this.oppRepo.hydrateOpportunityRows(ids);
    const docsByType = new Map<string, VaultDocumentRecord>();
    for (const d of docs) {
      if (!docsByType.has(d.docType)) docsByType.set(d.docType, d);
    }

    return opps.map((opp) => {
      let readyCount = 0;
      let missingMandatoryCount = 0;
      let expiredCount = 0;

      const items = opp.requiredDocuments.map((spec) => {
        const match =
          docsByType.get(spec.docType) ??
          (spec.docType === 'residency_proof' ? docsByType.get('domicile_certificate') : undefined) ??
          (spec.docType === 'income_certificate' ? docsByType.get('income_certificate') : undefined);

        let status: 'ready' | 'expired' | 'missing' = 'missing';
        if (match) {
          if (match.expiryStatus === 'expired') {
            status = 'expired';
            expiredCount += 1;
          } else {
            status = 'ready';
            readyCount += 1;
          }
        } else if (spec.mandatory) {
          missingMandatoryCount += 1;
        }

        return {
          docType: spec.docType,
          label: spec.label,
          mandatory: spec.mandatory,
          status,
          matchedDocTitle: match?.title ?? null,
        };
      });

      return {
        opportunityId: opp.id,
        title: opp.title,
        provider: opp.provider,
        readyCount,
        missingMandatoryCount,
        expiredCount,
        items,
      };
    });
  }
}
