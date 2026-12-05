import type {
  DocumentIndexRecord,
  DocumentType,
  Opportunity,
} from '../domain/schemas';
import {
  analyzeDocumentReadiness,
  type DocumentReadinessResult,
} from '../engine/continuity';
import type { AgentRequest, AgentResponse } from './contracts';

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'text/plain',
] as const;

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB

export function validateDocumentUpload(input: {
  fileName: string;
  mimeType: string;
  byteSize: number;
}): { valid: true } | { valid: false; reason: string } {
  if (input.byteSize <= 0) {
    return { valid: false, reason: 'Document file is empty.' };
  }
  if (input.byteSize > MAX_DOCUMENT_BYTES) {
    return { valid: false, reason: 'Document exceeds 10 MB security limit.' };
  }
  const normalizedMime = input.mimeType.trim().toLowerCase();
  const ext = input.fileName.toLowerCase().split('.').pop() ?? '';
  const validMime = (ALLOWED_DOCUMENT_MIME_TYPES as readonly string[]).includes(normalizedMime);
  const validExt = ['pdf', 'jpg', 'jpeg', 'png', 'txt'].includes(ext);
  if (!validMime && !validExt) {
    return {
      valid: false,
      reason: 'Unsupported file format. Only PDF, JPG, JPEG, PNG, or TXT notes are permitted.',
    };
  }
  return { valid: true };
}

const KNOWN_SCHOLARSHIP_KEYWORDS = [
  'income',
  'certificate',
  'bonafide',
  'marksheet',
  'tamil nadu',
  'udid',
  'disability',
  'passbook',
  'ifsc',
  'institute',
  'aicte',
  'nsp',
  'ugc',
  'scholarship',
  'admission',
  'emis',
];

export function extractDocumentMetadataLocally(input: {
  bytes: Uint8Array;
  mimeType: string;
  fileName?: string;
  docType: DocumentType;
}): NonNullable<DocumentIndexRecord['extractedMeta']> {
  const mime = input.mimeType.toLowerCase();
  const isPdf = mime.includes('pdf') || Boolean(input.fileName?.toLowerCase().endsWith('.pdf'));
  const isText = mime.startsWith('text/');

  if (!isPdf && !isText) {
    return {
      method: 'image_metadata_only',
      extractedKeywords: [input.docType.replace(/_/g, ' ')],
      textSnippet: null,
      extractedAt: Date.now(),
    };
  }

  const slice = input.bytes.subarray(0, Math.min(input.bytes.byteLength, 32_768));
  let decoded = '';
  try {
    decoded = new TextDecoder('utf-8', { fatal: false }).decode(slice);
  } catch {
    decoded = '';
  }

  // Extract printable ASCII runs without claiming visual OCR on compressed PDFs
  const readableRuns = decoded.match(/[A-Za-z0-9.,:/()\-\s]{6,}/g) ?? [];
  const joined = readableRuns
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const lower = joined.toLowerCase();

  const keywords = KNOWN_SCHOLARSHIP_KEYWORDS.filter((kw) => lower.includes(kw));
  const snippet = joined ? joined.slice(0, 220) : null;

  return {
    method: isPdf ? 'local_pdf_text_scan' : 'plain_text',
    extractedKeywords: keywords.length > 0 ? keywords : [input.docType.replace(/_/g, ' ')],
    textSnippet: snippet,
    extractedAt: Date.now(),
  };
}

export interface DocumentIntelligenceInput {
  opportunity: Opportunity;
  vaultDocuments: DocumentIndexRecord[];
  vaultLocked: boolean;
  interpretContentRequested?: boolean;
}

export interface DocumentIntelligenceResult {
  readiness: DocumentReadinessResult;
  missingLabels: string[];
  expiredLabels: string[];
  contentInterpretationNote: string | null;
}

export async function runDocumentIntelligenceAgent(
  req: AgentRequest<DocumentIntelligenceInput>,
): Promise<AgentResponse<DocumentIntelligenceResult>> {
  const start = performance.now();
  const { opportunity, vaultDocuments, vaultLocked, interpretContentRequested } =
    req.payload;

  if (interpretContentRequested) {
    if (vaultLocked) {
      return {
        traceId: req.traceId,
        agent: 'document_intelligence',
        ok: false,
        executionMode: 'deterministic_local',
        durationMs: Math.round(performance.now() - start),
        error: {
          code: 'VAULT_LOCKED',
          message: 'Unlock your Vault before interpreting document contents.',
        },
      };
    }
    if (!req.consent || req.consent.scope !== 'document_ocr' || req.consent.expiresAt < Date.now()) {
      return {
        traceId: req.traceId,
        agent: 'document_intelligence',
        ok: false,
        executionMode: 'deterministic_local',
        durationMs: Math.round(performance.now() - start),
        error: {
          code: 'CONSENT_REQUIRED',
          message: 'Explicit user consent is required before interpreting document contents.',
        },
      };
    }
  }

  const readiness = analyzeDocumentReadiness(
    opportunity.requiredDocuments,
    vaultDocuments,
  );

  const missingLabels = readiness.items
    .filter((i) => i.status === 'missing' && i.spec.mandatory)
    .map((i) => i.spec.label);
  const expiredLabels = readiness.items
    .filter((i) => i.status === 'expired' && i.spec.mandatory)
    .map((i) => i.spec.label);

  return {
    traceId: req.traceId,
    agent: 'document_intelligence',
    ok: true,
    executionMode: 'deterministic_local',
    durationMs: Math.round(performance.now() - start),
    data: {
      readiness,
      missingLabels,
      expiredLabels,
      contentInterpretationNote: interpretContentRequested
        ? 'Consent verified. Local metadata readiness evaluated; OCR model not attached.'
        : null,
    },
  };
}
