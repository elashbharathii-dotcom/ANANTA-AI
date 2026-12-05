import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileLock2,
  FilePlus2,
  HardDrive,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  confirmDocumentMetadataRemote,
  confirmPrivateVaultExtraction,
  deletePrivateVaultDocument,
  extractDocumentMetadataRemote,
  fetchApplicationDocChecklists,
  fetchRemoteVaultDocuments,
  fetchVaultUploadHistory,
  requestSignedVaultDownloadUrl,
  uploadToPrivateVault,
  type ApplicationChecklistRemoteDTO,
  type VaultDocumentRemoteDTO,
  type VaultUploadHistoryDTO,
} from '../agents/remoteCatalogClient';
import {
  extractDocumentMetadataLocally,
  validateDocumentUpload,
} from '../agents/documentAgent';
import type { DocumentIndexRecord, DocumentType } from '../domain/schemas';
import { Button } from './primitives/Button';
import { ConfirmDialog } from './primitives/ConfirmDialog';
import { StatusBadge } from './primitives/StatusBadge';

interface DocumentVaultPanelProps {
  documents: DocumentIndexRecord[];
  vaultLocked: boolean;
  hasVaultKey: boolean;
  syncSubjectId?: string;
  authToken?: string | null;
  onUploadDocument: (input: {
    title: string;
    docType: DocumentType;
    mimeType: string;
    bytes: Uint8Array;
    issuedAt: number | null;
    expiresAt: number | null;
    extractedMeta?: DocumentIndexRecord['extractedMeta'];
  }) => Promise<void>;
  onReadDocument: (record: DocumentIndexRecord) => Promise<Uint8Array>;
  onDeleteDocument: (record: DocumentIndexRecord) => Promise<void>;
  onNavigatePrivacy: () => void;
}

const DOC_TYPE_OPTIONS: Array<{ value: DocumentType; label: string }> = [
  { value: 'income_certificate', label: 'Income Certificate' },
  { value: 'caste_certificate', label: 'Community / Caste Certificate' },
  { value: 'academic_transcript', label: 'Academic Transcript / Marksheet' },
  { value: 'identity_proof', label: 'Identity Document (Aadhaar / ID)' },
  { value: 'disability_certificate', label: 'Disability / UDID Certificate' },
  { value: 'bank_passbook', label: 'Bank Account / Passbook Document' },
  { value: 'domicile_certificate', label: 'Domicile / Nativity Certificate' },
  { value: 'land_record', label: 'Agricultural Land Record' },
  { value: 'business_registration', label: 'Business / MSME Registration' },
  { value: 'age_proof', label: 'Age Proof' },
  { value: 'residency_proof', label: 'Residency Proof' },
  { value: 'other', label: 'Other Scheme-Specific Document' },
];

export function DocumentVaultPanel({
  documents,
  vaultLocked,
  hasVaultKey,
  syncSubjectId,
  authToken,
  onUploadDocument,
  onReadDocument,
  onDeleteDocument,
  onNavigatePrivacy,
}: DocumentVaultPanelProps) {
  const [title, setTitle] = useState('');
  const [docType, setDocType] = useState<DocumentType>('identity_proof');
  const [expiresDate, setExpiresDate] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [noteContent, setNoteContent] = useState('');
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState<string | null>(null);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [metaSyncStatus, setMetaSyncStatus] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DocumentIndexRecord | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);

  // Stage 7 Supabase Private Cloud Vault state
  const [cloudDocs, setCloudDocs] = useState<VaultDocumentRemoteDTO[]>([]);
  const [expiringSoonCount, setExpiringSoonCount] = useState(0);
  const [expiredCount, setExpiredCount] = useState(0);
  const [uploadHistory, setUploadHistory] = useState<VaultUploadHistoryDTO[]>([]);
  const [checklists, setChecklists] = useState<ApplicationChecklistRemoteDTO[]>([]);
  const [cloudConsent, setCloudConsent] = useState(true);
  const [extractWithGemini, setExtractWithGemini] = useState(true);
  const [replacingDocId, setReplacingDocId] = useState<string | null>(null);
  const [pendingConfirmDoc, setPendingConfirmDoc] = useState<VaultDocumentRemoteDTO | null>(null);
  const [signedDownloadNotice, setSignedDownloadNotice] = useState<string | null>(null);

  const errorSummaryRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshCloudVault = useCallback(async () => {
    if (!syncSubjectId) return;
    const [docsRes, histRes, chkRes] = await Promise.all([
      fetchRemoteVaultDocuments({ syncSubjectId, token: authToken }),
      fetchVaultUploadHistory({ syncSubjectId, token: authToken }),
      fetchApplicationDocChecklists({ syncSubjectId, token: authToken }),
    ]);
    if (docsRes.available) {
      setCloudDocs(docsRes.items);
      setExpiringSoonCount(docsRes.expiringSoonCount);
      setExpiredCount(docsRes.expiredCount);
    }
    if (histRes.available) setUploadHistory(histRes.history);
    if (chkRes.available) setChecklists(chkRes.checklists);
  }, [syncSubjectId, authToken]);

  useEffect(() => {
    void refreshCloudVault();
  }, [refreshCloudVault]);

  useEffect(() => {
    if (vaultLocked) {
      setPreviewText(null);
      setPreviewTitle(null);
    }
  }, [vaultLocked]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (vaultLocked) {
      setFormError(
        'Vault is locked. Unlock your vault in Privacy & Backup before adding documents.',
      );
      errorSummaryRef.current?.focus();
      return;
    }

    if (!title.trim()) {
      setTitleError('Enter a descriptive document title.');
      setFormError('Please fix the highlighted field below.');
      errorSummaryRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      let bytes: Uint8Array;
      let mimeType = 'text/plain';
      if (selectedFile) {
        const validation = validateDocumentUpload({
          fileName: selectedFile.name,
          mimeType: selectedFile.type || 'application/octet-stream',
          byteSize: selectedFile.size,
        });
        if (!validation.valid) {
          setFormError(validation.reason);
          setSubmitting(false);
          return;
        }
        bytes = new Uint8Array(await selectedFile.arrayBuffer());
        mimeType = selectedFile.type || 'application/octet-stream';
      } else {
        const content =
          noteContent.trim() ||
          `ANANTA Vault Metadata Record: ${title.trim()} (${docType})`;
        bytes = new TextEncoder().encode(content);
      }

      const extractedMeta = extractDocumentMetadataLocally({
        bytes,
        mimeType,
        fileName: selectedFile?.name,
        docType,
      });

      const expiresAt = expiresDate
        ? new Date(`${expiresDate}T23:59:59`).getTime()
        : null;
      await onUploadDocument({
        title: title.trim(),
        docType,
        mimeType,
        bytes,
        issuedAt: Date.now(),
        expiresAt,
        extractedMeta,
      });

      setTitle('');
      setTitleError(null);
      setExpiresDate('');
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setNoteContent('');
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to store document.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleExtractAndConfirmRemote = async () => {
    if (!selectedFile || !syncSubjectId) return;
    setFormError(null);
    setMetaSyncStatus(null);
    setSubmitting(true);
    try {
      const buf = new Uint8Array(await selectedFile.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 1) bin += String.fromCharCode(buf[i]!);
      const base64Content = btoa(bin);
      const extRes = await extractDocumentMetadataRemote({
        fileName: selectedFile.name,
        mimeType: selectedFile.type || 'application/octet-stream',
        base64Content,
        consentGranted: true,
        docTypeHint: docType,
      });
      if (!extRes.ok || !extRes.extraction) {
        setFormError(extRes.error ?? 'Failed to extract document metadata.');
        return;
      }
      const confirmRes = await confirmDocumentMetadataRemote({
        syncSubjectId,
        token: authToken,
        docType: extRes.extraction.docType,
        mimeType: selectedFile.type || 'application/octet-stream',
        byteSize: selectedFile.size,
        expiresAtIso: expiresDate ? new Date(expiresDate).toISOString() : null,
        extractedFields: extRes.extraction.extractedFields,
        extractionSource: extRes.extraction.extractionSource,
        ocrConfidence: extRes.extraction.ocrConfidence,
        userConfirmed: true,
      });
      setMetaSyncStatus(
        confirmRes.ok
          ? `Extracted (${extRes.extraction.docType.replace(/_/g, ' ')}) & confirmed safely without uploading raw binary.`
          : confirmRes.error ?? 'Extracted locally.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloudVaultUpload = async () => {
    if (!selectedFile || !syncSubjectId) return;
    setFormError(null);
    setMetaSyncStatus(null);
    const validation = validateDocumentUpload({
      fileName: selectedFile.name,
      mimeType: selectedFile.type || 'application/octet-stream',
      byteSize: selectedFile.size,
    });
    if (!validation.valid) {
      setFormError(validation.reason);
      return;
    }
    setSubmitting(true);
    try {
      const buf = new Uint8Array(await selectedFile.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 1) bin += String.fromCharCode(buf[i]!);
      const base64Content = btoa(bin);
      const res = await uploadToPrivateVault({
        syncSubjectId,
        token: authToken,
        title: title.trim() || selectedFile.name,
        docType,
        fileName: selectedFile.name,
        mimeType: selectedFile.type || 'application/octet-stream',
        base64Content,
        expiresAtIso: expiresDate ? new Date(`${expiresDate}T23:59:59`).toISOString() : null,
        consentGranted: cloudConsent,
        extractWithGemini,
        replaceDocId: replacingDocId ?? undefined,
      });
      if (!res.ok || !res.document) {
        setFormError(res.error ?? 'Private Vault upload failed.');
        return;
      }
      if (res.requiresUserConfirmation) {
        setPendingConfirmDoc(res.document);
        setMetaSyncStatus(
          'AI metadata extracted — review and confirm below. AI extraction is never treated as officially verified.',
        );
      } else {
        setMetaSyncStatus(
          replacingDocId
            ? `Replaced document in Private Vault (${res.document.malwareScanStatus}).`
            : `Uploaded securely to Private Vault (${res.document.storageBackend}).`,
        );
      }
      setReplacingDocId(null);
      setTitle('');
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await refreshCloudVault();
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmPendingAiDoc = async () => {
    if (!pendingConfirmDoc || !syncSubjectId) return;
    setSubmitting(true);
    try {
      const res = await confirmPrivateVaultExtraction({
        syncSubjectId,
        token: authToken,
        docId: pendingConfirmDoc.docId,
        docType: pendingConfirmDoc.docType,
        confirmedFields: pendingConfirmDoc.extractedFields,
        expiresAtIso: pendingConfirmDoc.expiresAt,
      });
      if (res.ok) {
        setPendingConfirmDoc(null);
        setMetaSyncStatus('Confirmed extracted document details cleanly.');
        await refreshCloudVault();
      } else {
        setFormError(res.error ?? 'Confirmation failed.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignedDownload = async (doc: VaultDocumentRemoteDTO) => {
    if (!syncSubjectId) return;
    setFormError(null);
    const res = await requestSignedVaultDownloadUrl({
      syncSubjectId,
      token: authToken,
      docId: doc.docId,
    });
    if (!res.ok || !res.signedUrl) {
      setFormError(res.error ?? 'Could not issue signed download URL.');
      return;
    }
    setSignedDownloadNotice(
      `Issued private signed URL for "${doc.title}" (expires at ${
        res.expiresAt ? new Date(res.expiresAt).toLocaleTimeString() : '120s'
      }).`,
    );
    await refreshCloudVault();
  };

  const handleDeleteCloudDoc = async (doc: VaultDocumentRemoteDTO) => {
    if (!syncSubjectId) return;
    const res = await deletePrivateVaultDocument({
      syncSubjectId,
      token: authToken,
      docId: doc.docId,
    });
    if (res.ok) {
      setMetaSyncStatus(`Deleted "${doc.title}" and purged private storage object.`);
      await refreshCloudVault();
    } else {
      setFormError(res.error ?? 'Delete failed.');
    }
  };

  const handlePreview = async (doc: DocumentIndexRecord) => {
    setFormError(null);
    try {
      const bytes = await onReadDocument(doc);
      setPreviewTitle(doc.title);
      if (doc.mimeType.startsWith('text/') || doc.mimeType === 'application/json') {
        setPreviewText(new TextDecoder().decode(bytes));
      } else {
        setPreviewText(
          `Binary payload decrypted (${bytes.byteLength} bytes, ${doc.mimeType}).`,
        );
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to read document.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await onDeleteDocument(pendingDelete);
      if (previewTitle === pendingDelete.title) {
        setPreviewText(null);
        setPreviewTitle(null);
      }
      setPendingDelete(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to delete document.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <section
        aria-labelledby="vault-form-heading"
        className="glass-strip rounded-2xl p-5 sm:p-6"
      >
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="vault-form-heading"
              className="flex items-center gap-2 text-lg font-semibold text-[var(--color-fg)]"
            >
              <FileLock2
                className="h-5 w-5 text-[var(--color-accent)]"
                aria-hidden="true"
              />
              Local OPFS Document Vault
            </h2>
            <p className="mt-1 max-w-[68ch] text-sm text-[var(--color-fg-muted)]">
              Files are stored in your browser&apos;s Origin Private File System
              (OPFS) via Web Worker.{' '}
              {hasVaultKey
                ? 'AES-GCM-256 encryption with record AAD is active.'
                : 'Enable Vault Passphrase Lock in Privacy & Backup to encrypt files at rest.'}
            </p>
          </div>
          {vaultLocked && (
            <Button variant="secondary" size="sm" onClick={onNavigatePrivacy}>
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Vault Locked — Unlock
            </Button>
          )}
        </div>

        {formError && (
          <div
            ref={errorSummaryRef}
            role="alert"
            tabIndex={-1}
            className="mb-4 rounded-[var(--radius-md)] border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] p-4 text-sm text-[var(--color-danger-fg)]"
          >
            <p className="font-semibold">There is a problem</p>
            <p className="mt-1 text-xs">{formError}</p>
            {titleError && (
              <a
                href="#vault-doc-title"
                onClick={(e) => {
                  e.preventDefault();
                  titleInputRef.current?.focus();
                }}
                className="mt-1 inline-block text-xs font-medium underline"
              >
                Go to Document Title
              </a>
            )}
          </div>
        )}

        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="grid gap-4 md:grid-cols-2"
          noValidate
        >
          <div>
            <label
              htmlFor="vault-doc-title"
              className="mb-1.5 block text-xs font-medium text-[var(--color-fg)]"
            >
              Document Title <span aria-hidden="true">*</span>
            </label>
            <input
              ref={titleInputRef}
              id="vault-doc-title"
              type="text"
              required
              aria-invalid={Boolean(titleError)}
              aria-describedby={titleError ? 'vault-title-err' : 'vault-title-help'}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (titleError && e.target.value.trim()) setTitleError(null);
              }}
              onBlur={() => {
                if (title.trim() === '' && formError) {
                  setTitleError('Enter a descriptive document title.');
                }
              }}
              placeholder="e.g. FY2026 Household Income Certificate"
              className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)] placeholder:text-[var(--color-fg-muted)]"
            />
            {titleError ? (
              <p
                id="vault-title-err"
                className="mt-1 text-xs text-[var(--color-danger-fg)]"
              >
                {titleError}
              </p>
            ) : (
              <p
                id="vault-title-help"
                className="mt-1 text-xs text-[var(--color-fg-muted)]"
              >
                Used locally to match opportunity document checklists.
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="vault-doc-type"
              className="mb-1.5 block text-xs font-medium text-[var(--color-fg)]"
            >
              Document Type
            </label>
            <select
              id="vault-doc-type"
              value={docType}
              onChange={(e) => setDocType(e.target.value as DocumentType)}
              className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
            >
              {DOC_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="vault-doc-file"
              className="mb-1.5 block text-xs font-medium text-[var(--color-fg)]"
            >
              Attach File (PDF / Image / Text — Optional)
            </label>
            <input
              ref={fileInputRef}
              id="vault-doc-file"
              type="file"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-1.5 text-sm text-[var(--color-fg-muted)] file:mr-3 file:rounded-[var(--radius-xs)] file:border-0 file:bg-[var(--color-surface-subtle)] file:px-3 file:py-1 file:text-xs file:font-medium file:text-[var(--color-fg)]"
            />
          </div>

          <div>
            <label
              htmlFor="vault-doc-expiry"
              className="mb-1.5 block text-xs font-medium text-[var(--color-fg)]"
            >
              Expiry Date (Optional — enables renewal alerts)
            </label>
            <input
              id="vault-doc-expiry"
              type="date"
              value={expiresDate}
              onChange={(e) => setExpiresDate(e.target.value)}
              className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
            />
          </div>

          {!selectedFile && (
            <div className="md:col-span-2">
              <label
                htmlFor="vault-doc-note"
                className="mb-1.5 block text-xs font-medium text-[var(--color-fg)]"
              >
                Or Store Reference / Certificate Note Locally
              </label>
              <input
                id="vault-doc-note"
                type="text"
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="Optional reference details stored inside OPFS vault"
                className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)] placeholder:text-[var(--color-fg-muted)]"
              />
            </div>
          )}

          <div className="md:col-span-2 flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              variant="primary"
              loading={submitting}
              loadingLabel="Saving to Vault…"
            >
              <FilePlus2 className="h-4 w-4" aria-hidden="true" />
              Save to Local Vault
            </Button>
            {selectedFile && syncSubjectId && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={submitting}
                  onClick={() => void handleCloudVaultUpload()}
                >
                  <UploadCloud className="h-4 w-4" aria-hidden="true" />
                  {replacingDocId ? 'Upload Replacement to Private Cloud Vault' : 'Upload to Private Cloud Vault'}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={submitting}
                  onClick={() => void handleExtractAndConfirmRemote()}
                >
                  Extract &amp; Confirm Metadata (Zero Raw Upload)
                </Button>
              </>
            )}
          </div>
          {syncSubjectId && (
            <div className="md:col-span-2 flex flex-wrap items-center gap-4 text-xs text-[var(--color-fg-muted)]">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={cloudConsent}
                  onChange={(e) => setCloudConsent(e.target.checked)}
                  className="accent-[var(--color-primary)]"
                />
                <span>Private Bucket &amp; Malware Scan Consent</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={extractWithGemini}
                  onChange={(e) => setExtractWithGemini(e.target.checked)}
                  className="accent-[var(--color-primary)]"
                />
                <span>Use Gemini AI Extraction (Requires Student Confirmation)</span>
              </label>
              {replacingDocId && (
                <button
                  type="button"
                  onClick={() => setReplacingDocId(null)}
                  className="cursor-pointer font-semibold text-amber-700 underline"
                >
                  Cancel Replacement Mode
                </button>
              )}
            </div>
          )}
          {metaSyncStatus && (
            <p role="status" className="md:col-span-2 text-xs font-medium text-[var(--color-primary)]">
              {metaSyncStatus}
            </p>
          )}
        </form>
      </section>

      {previewText !== null && (
        <div
          role="region"
          aria-label="Decrypted vault preview"
          className="glass-panel rounded-2xl p-4 sm:p-5"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[var(--color-fg)]">
              Vault Preview: {previewTitle}
            </h3>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPreviewText(null)}
            >
              Close Preview
            </Button>
          </div>
          <pre className="font-mono-data wrap-anywhere max-h-48 overflow-auto whitespace-pre-wrap rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3 text-xs text-[var(--color-fg)]">
            {previewText}
          </pre>
        </div>
      )}

      <section
        aria-labelledby="vault-list-heading"
        className="glass-panel rounded-2xl p-5 sm:p-6"
      >
        <h3
          id="vault-list-heading"
          className="mb-4 text-base font-semibold text-[var(--color-fg)]"
        >
          Stored Documents (<span className="tabular-nums">{documents.length}</span>)
        </h3>
        {documents.length === 0 ? (
          <p className="text-sm text-[var(--color-fg-muted)]">
            No local OPFS documents stored yet. Add documents above to verify locally or upload to your Private Cloud Vault below.
          </p>
        ) : (
          <div className="space-y-3">
            {documents.map((doc) => {
              const isExpired =
                doc.expiresAt !== null && doc.expiresAt < Date.now();
              return (
                <div
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-bg)] p-4"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-[var(--color-fg)]">
                        {doc.title}
                      </span>
                      <StatusBadge tone="neutral">
                        {doc.docType.replace(/_/g, ' ')}
                      </StatusBadge>
                      <StatusBadge
                        tone={
                          doc.storageBackend === 'memory-fallback'
                            ? 'warning'
                            : 'accent'
                        }
                        icon={
                          <HardDrive
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        }
                      >
                        {doc.storageBackend}
                      </StatusBadge>
                      {doc.encrypted && (
                        <StatusBadge tone="success">AES-GCM</StatusBadge>
                      )}
                      {isExpired && <StatusBadge tone="danger">Expired</StatusBadge>}
                    </div>
                    <p className="tabular-nums mt-1 text-xs text-[var(--color-fg-muted)]">
                      {(doc.byteSize / 1024).toFixed(1)} KB • Added{' '}
                      {new Date(doc.createdAt).toLocaleDateString()}
                      {doc.expiresAt
                        ? ` • Expires ${new Date(doc.expiresAt).toLocaleDateString()}`
                        : ''}
                    </p>
                    {doc.extractedMeta && (
                      <p className="mt-1 text-[11px] text-[var(--color-fg-muted)]">
                        Index tags ({doc.extractedMeta.method.replace(/_/g, ' ')}):{' '}
                        {doc.extractedMeta.extractedKeywords.join(', ')}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handlePreview(doc)}
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Inspect
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={vaultLocked}
                      onClick={() => setPendingDelete(doc)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Stage 7 — Private Cloud Document Vault (Supabase Storage + Signed URLs + Expiry + History + Checklists) */}
      {syncSubjectId && (
        <div className="space-y-6">
          {pendingConfirmDoc && (
            <section
              role="region"
              aria-label="Confirm Gemini extracted metadata"
              className="glass-strip rounded-2xl border-2 border-amber-300/80 bg-amber-50/70 p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-bold text-amber-950">
                    <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
                    Confirm AI-Extracted Document Information
                  </h3>
                  <p className="mt-1 text-xs text-amber-900">
                    AI-extracted details are never treated as officially verified. Review extracted fields for{' '}
                    <strong>{pendingConfirmDoc.title}</strong> and confirm accuracy:
                  </p>
                </div>
                <Button variant="primary" size="sm" onClick={() => void handleConfirmPendingAiDoc()}>
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Confirm Extracted Details
                </Button>
              </div>
              <pre className="mt-3 overflow-x-auto rounded-xl border border-amber-200 bg-white/90 p-3 text-xs text-slate-800">
                {JSON.stringify(pendingConfirmDoc.extractedFields, null, 2)}
              </pre>
            </section>
          )}

          <section
            aria-labelledby="private-cloud-vault-heading"
            className="glass-strip rounded-2xl p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3
                  id="private-cloud-vault-heading"
                  className="flex items-center gap-2 text-base font-semibold text-[var(--color-fg)]"
                >
                  <ShieldCheck className="h-5 w-5 text-[#2563EB]" aria-hidden="true" />
                  Private Student Cloud Vault ({cloudDocs.length})
                </h3>
                <p className="mt-0.5 text-xs text-[var(--color-fg-muted)]">
                  Private bucket isolation • Malware &amp; magic-byte verified • Short-lived signed URLs • Expiring soon:{' '}
                  <strong>{expiringSoonCount}</strong> • Expired: <strong>{expiredCount}</strong>
                </p>
              </div>
            </div>

            {signedDownloadNotice && (
              <div
                role="status"
                className="mt-3 rounded-xl border border-blue-200 bg-blue-50/80 px-3.5 py-2 text-xs font-medium text-[#1E3A8A]"
              >
                {signedDownloadNotice}
              </div>
            )}

            {cloudDocs.length === 0 ? (
              <p className="mt-3 text-xs text-[var(--color-fg-muted)]">
                No private cloud vault documents uploaded yet. Attach a PDF, JPEG, PNG, WebP, DOCX, or TXT file above to store securely.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {cloudDocs.map((cd) => (
                  <div
                    key={cd.docId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/90 bg-white/90 p-4"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#101D3A]">{cd.title}</span>
                        <StatusBadge tone="accent">{cd.categoryGroup}</StatusBadge>
                        <StatusBadge tone="neutral">{cd.docType.replace(/_/g, ' ')}</StatusBadge>
                        <StatusBadge tone="success">{cd.malwareScanStatus}</StatusBadge>
                        {cd.expiryStatus === 'expired' && <StatusBadge tone="danger">Expired</StatusBadge>}
                        {cd.expiryStatus === 'expiring_soon' && (
                          <StatusBadge tone="warning">Expires in {cd.daysUntilExpiry}d</StatusBadge>
                        )}
                        {!cd.userConfirmed && <StatusBadge tone="warning">Needs Student Confirmation</StatusBadge>}
                      </div>
                      <p className="mt-1 text-xs text-[#5C6E8E]">
                        {(cd.byteSize / 1024).toFixed(1)} KB • {cd.storageBackend}
                        {cd.expiresAt ? ` • Expires ${new Date(cd.expiresAt).toLocaleDateString()}` : ''}
                        {cd.retentionUntil ? ` • Retained until ${new Date(cd.retentionUntil).toLocaleDateString()}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="secondary" size="sm" onClick={() => void handleSignedDownload(cd)}>
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        Signed URL
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setReplacingDocId(cd.docId);
                          setDocType(cd.docType as DocumentType);
                          setTitle(cd.title);
                          fileInputRef.current?.focus();
                        }}
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        Replace
                      </Button>
                      <Button variant="danger" size="sm" onClick={() => void handleDeleteCloudDoc(cd)}>
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Delete
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Application-Specific Document Checklists & Upload History */}
          {(checklists.length > 0 || uploadHistory.length > 0) && (
            <div className="grid gap-5 lg:grid-cols-2">
              {checklists.length > 0 && (
                <section className="glass-panel rounded-2xl p-5">
                  <h4 className="text-sm font-bold text-[#101D3A]">
                    Application-Specific Document Checklists
                  </h4>
                  <div className="mt-3 space-y-3">
                    {checklists.slice(0, 4).map((chk) => (
                      <div key={chk.opportunityId} className="rounded-xl border border-slate-200 bg-white/80 p-3 text-xs">
                        <p className="font-semibold text-[#101D3A]">{chk.title}</p>
                        <p className="mt-0.5 text-[11px] text-[#5C6E8E]">
                          Ready: <strong>{chk.readyCount}</strong> • Missing Mandatory:{' '}
                          <strong>{chk.missingMandatoryCount}</strong> • Expired: <strong>{chk.expiredCount}</strong>
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {uploadHistory.length > 0 && (
                <section className="glass-panel rounded-2xl p-5">
                  <h4 className="text-sm font-bold text-[#101D3A]">Vault Upload &amp; Access History</h4>
                  <div className="mt-3 space-y-2">
                    {uploadHistory.slice(0, 6).map((h) => (
                      <div
                        key={h.historyId}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white/80 px-3 py-2 text-xs"
                      >
                        <span className="font-medium capitalize text-[#101D3A]">
                          {h.eventType.replace(/_/g, ' ')} • {h.docType.replace(/_/g, ' ')}
                        </span>
                        <span className="text-[11px] text-[#5C6E8E]">
                          {new Date(h.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete document from local Vault?"
        description={
          pendingDelete
            ? `Permanently delete "${pendingDelete.title}" and remove its binary payload from OPFS? This cannot be undone.`
            : ''
        }
        confirmLabel="Delete Document"
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
