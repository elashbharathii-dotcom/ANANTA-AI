import { useState } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  Unlock,
  Upload,
} from 'lucide-react';
import type { AuditLog } from '../domain/schemas';
import type { MinimizedAiContext } from '../engine/privacyGate';
import type { EncryptedBackupBundle } from '../vault/crypto';
import type { StorageHealth } from '../vault/db';
import { Button } from './primitives/Button';
import { ConfirmDialog } from './primitives/ConfirmDialog';

interface PrivacyVaultPanelProps {
  storageHealth: StorageHealth | null;
  lockEnabled: boolean;
  isUnlocked: boolean;
  minimizedContext: MinimizedAiContext;
  auditLogs: AuditLog[];
  onEnableLock: (passphrase: string) => Promise<void>;
  onRotatePassphrase: (currentPass: string, newPass: string) => Promise<void>;
  onUnlock: (passphrase: string) => Promise<void>;
  onLockNow: () => void;
  onExportBackup: (passphrase: string) => Promise<EncryptedBackupBundle>;
  onRestoreBackup: (
    bundle: EncryptedBackupBundle,
    passphrase: string,
  ) => Promise<void>;
}

export function PrivacyVaultPanel({
  storageHealth,
  lockEnabled,
  isUnlocked,
  minimizedContext,
  auditLogs,
  onEnableLock,
  onRotatePassphrase,
  onUnlock,
  onLockNow,
  onExportBackup,
  onRestoreBackup,
}: PrivacyVaultPanelProps) {
  const [passphrase, setPassphrase] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [showBackupPass, setShowBackupPass] = useState(false);
  const [lockBusy, setLockBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pendingRestoreBundle, setPendingRestoreBundle] =
    useState<EncryptedBackupBundle | null>(null);

  const handleLockAction = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);
    setLockBusy(true);
    try {
      if (!lockEnabled) {
        await onEnableLock(passphrase);
        setStatusMessage(
          'Vault Passphrase Lock enabled (PBKDF2 600k + AES-GCM-256).',
        );
      } else {
        await onUnlock(passphrase);
        setStatusMessage(
          'Vault unlocked with a non-extractable session key (auto-locks after 15m idle).',
        );
      }
      setPassphrase('');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Vault action failed.');
    } finally {
      setLockBusy(false);
    }
  };

  const handleDownloadBackup = async () => {
    setStatusMessage(null);
    setErrorMessage(null);
    setBackupBusy(true);
    try {
      const bundle = await onExportBackup(backupPassphrase);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `ananta-backup-${new Date().toISOString().slice(0, 10)}.ananta.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setBackupPassphrase('');
      setStatusMessage(
        'Encrypted .ananta.json backup exported with full document payloads.',
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleSelectRestoreFile = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as EncryptedBackupBundle;
      setPendingRestoreBundle(parsed);
    } catch {
      setErrorMessage('Selected file is not valid JSON.');
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestoreBundle) return;
    setBackupBusy(true);
    try {
      await onRestoreBackup(pendingRestoreBundle, backupPassphrase);
      setBackupPassphrase('');
      setPendingRestoreBundle(null);
      setStatusMessage(
        'Encrypted backup validated and restored to IndexedDB & OPFS.',
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Invalid passphrase or corrupted backup bundle.',
      );
      setPendingRestoreBundle(null);
    } finally {
      setBackupBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {(statusMessage || errorMessage) && (
        <div
          role={errorMessage ? 'alert' : 'status'}
          className={`rounded-[var(--radius-md)] border px-4 py-3 text-sm ${
            errorMessage
              ? 'border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] text-[var(--color-danger-fg)]'
              : 'border-[var(--color-success-border)] bg-[var(--color-success-bg)] text-[var(--color-success-fg)]'
          }`}
        >
          {errorMessage ?? statusMessage}
        </div>
      )}

      {/* Appearance & Unified White Contrast Standard */}
      <section
        aria-labelledby="appearance-heading"
        className="glass-panel rounded-[var(--radius-md)] p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2
              id="appearance-heading"
              className="text-base font-semibold text-[var(--color-fg)]"
            >
              Appearance &amp; Display Contrast
            </h2>
            <p className="mt-1 text-sm text-[var(--color-fg-muted)]">
              Unified Pure White SaaS surface (#FFFFFF canvas, #FAFBFD frosted panels, and WCAG AA charcoal ink) is active across every ANANTA AI workspace.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 py-1 text-xs font-semibold text-[var(--color-fg)]">
            Pure White System Active
          </span>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section
          aria-labelledby="vault-crypto-heading"
          className="glass-strip rounded-2xl p-5 sm:p-6"
        >
          <h2
            id="vault-crypto-heading"
            className="flex items-center gap-2 text-lg font-semibold text-[var(--color-fg)]"
          >
            <KeyRound
              className="h-5 w-5 text-[var(--color-primary)]"
              aria-hidden="true"
            />
            Vault Encryption & Storage Persistence
          </h2>

          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
              <dt className="text-xs text-[var(--color-fg-muted)]">
                IndexedDB Persistence
              </dt>
              <dd className="mt-1 font-medium text-[var(--color-fg)]">
                {storageHealth?.persisted === true
                  ? 'Guaranteed Persistent'
                  : storageHealth?.persisted === false
                    ? 'Best-Effort (Browser Managed)'
                    : 'Checking…'}
              </dd>
            </div>
            <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
              <dt className="text-xs text-[var(--color-fg-muted)]">
                OPFS File System
              </dt>
              <dd className="mt-1 font-medium text-[var(--color-fg)]">
                {storageHealth?.opfsSupported
                  ? 'Supported (Origin Private)'
                  : 'Unavailable (Volatile Fallback)'}
              </dd>
            </div>
          </dl>

          <form
            onSubmit={(e) => void handleLockAction(e)}
            className="mt-4 space-y-3"
          >
            <label
              htmlFor="vault-passphrase-input"
              className="block text-xs font-medium text-[var(--color-fg)]"
            >
              {!lockEnabled
                ? 'Set Vault Passphrase (min. 8 characters — encrypts OPFS documents with AES-GCM-256)'
                : isUnlocked
                  ? 'Vault is currently unlocked (non-extractable session key active)'
                  : 'Enter Vault Passphrase to unlock'}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {(!lockEnabled || !isUnlocked) && (
                <div className="relative min-w-48 flex-1">
                  <input
                    id="vault-passphrase-input"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] py-2 pl-3 pr-10 text-sm text-[var(--color-fg)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label={showPass ? 'Hide passphrase' : 'Show passphrase'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer rounded p-1 text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
                  >
                    {showPass ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              )}
              {!lockEnabled ? (
                <Button
                  type="submit"
                  variant="primary"
                  loading={lockBusy}
                  loadingLabel="Deriving key…"
                >
                  <Lock className="h-4 w-4" aria-hidden="true" />
                  Enable Lock
                </Button>
              ) : isUnlocked ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={onLockNow}
                >
                  <Lock className="h-4 w-4" aria-hidden="true" />
                  Lock Vault Now
                </Button>
              ) : (
                <Button
                  type="submit"
                  variant="primary"
                  loading={lockBusy}
                  loadingLabel="Unlocking…"
                >
                  <Unlock className="h-4 w-4" aria-hidden="true" />
                  Unlock
                </Button>
              )}
            </div>
          </form>

          {lockEnabled && isUnlocked && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setStatusMessage(null);
                setErrorMessage(null);
                setLockBusy(true);
                void onRotatePassphrase(passphrase, newPassphrase)
                  .then(() => {
                    setPassphrase('');
                    setNewPassphrase('');
                    setStatusMessage('Vault wrapping passphrase rotated safely.');
                  })
                  .catch((err) =>
                    setErrorMessage(
                      err instanceof Error
                        ? err.message
                        : 'Passphrase rotation failed.',
                    ),
                  )
                  .finally(() => setLockBusy(false));
              }}
              className="mt-4 space-y-2 border-t border-[var(--color-border)] pt-4"
            >
              <p className="text-xs font-medium text-[var(--color-fg)]">
                Rotate Vault Passphrase
              </p>
              <div className="flex flex-wrap gap-2">
                <input
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Current passphrase"
                  aria-label="Current vault passphrase"
                  className="min-h-[38px] min-w-40 flex-1 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-1.5 text-xs text-[var(--color-fg)]"
                />
                <input
                  type="password"
                  value={newPassphrase}
                  onChange={(e) => setNewPassphrase(e.target.value)}
                  placeholder="New passphrase (min. 8 chars)"
                  aria-label="New vault passphrase"
                  className="min-h-[38px] min-w-40 flex-1 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-1.5 text-xs text-[var(--color-fg)]"
                />
                <Button
                  type="submit"
                  variant="secondary"
                  size="sm"
                  loading={lockBusy}
                >
                  Rotate
                </Button>
              </div>
            </form>
          )}
        </section>

        <section
          aria-labelledby="backup-heading"
          className="glass-panel rounded-2xl p-5 sm:p-6"
        >
          <h2
            id="backup-heading"
            className="flex items-center gap-2 text-lg font-semibold text-[var(--color-fg)]"
          >
            <ShieldCheck
              className="h-5 w-5 text-[var(--color-accent)]"
              aria-hidden="true"
            />
            Encrypted Portable Backup (.ananta.json)
          </h2>
          <p className="mt-1 text-sm text-[var(--color-fg-muted)]">
            Export or restore roles, profile facts, intents, continuity
            lifecycles, and Vault document payloads with PBKDF2 + AES-GCM
            authentication.
          </p>

          <div className="mt-4 space-y-3">
            <div>
              <label
                htmlFor="backup-passphrase-input"
                className="mb-1 block text-xs font-medium text-[var(--color-fg)]"
              >
                Backup passphrase (min. 8 characters)
              </label>
              <div className="relative">
                <input
                  id="backup-passphrase-input"
                  type={showBackupPass ? 'text' : 'password'}
                  value={backupPassphrase}
                  onChange={(e) => setBackupPassphrase(e.target.value)}
                  placeholder="Enter backup encryption / decryption passphrase"
                  className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] py-2 pl-3 pr-10 text-sm text-[var(--color-fg)]"
                />
                <button
                  type="button"
                  onClick={() => setShowBackupPass((v) => !v)}
                  aria-label={
                    showBackupPass
                      ? 'Hide backup passphrase'
                      : 'Show backup passphrase'
                  }
                  className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer rounded p-1 text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
                >
                  {showBackupPass ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-3">
              <Button
                variant="primary"
                loading={backupBusy}
                loadingLabel="Encrypting…"
                onClick={() => void handleDownloadBackup()}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Export Encrypted Backup
              </Button>
              <label className="inline-flex min-h-[44px] sm:min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-4 py-2 text-sm font-medium text-[var(--color-fg)] hover:bg-[var(--color-surface-subtle)]">
                <Upload className="h-4 w-4" aria-hidden="true" />
                Restore Backup
                <input
                  type="file"
                  accept=".json"
                  onChange={(e) => void handleSelectRestoreFile(e)}
                  className="sr-only"
                />
              </label>
            </div>
          </div>
        </section>
      </div>

      <section
        aria-labelledby="privacy-gate-heading"
        className="glass-panel rounded-2xl p-5 sm:p-6"
      >
        <h3
          id="privacy-gate-heading"
          className="text-base font-semibold text-[var(--color-fg)]"
        >
          Privacy Minimization Gate Inspector
        </h3>
        <p className="mt-1 text-sm text-[var(--color-fg-muted)]">
          Raw PII fields (
          {minimizedContext.redactedAttributeKeys.length > 0
            ? minimizedContext.redactedAttributeKeys.join(', ')
            : 'none currently set'}
          ) are stripped or generalized client-side, and free-text emails/IDs are
          scrubbed ({minimizedContext.scrubbedFreeTextCount} scrubbed):
        </p>
        <pre className="font-mono-data wrap-anywhere mt-3 max-h-64 overflow-auto rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-4 text-xs text-[var(--color-accent)]">
          {JSON.stringify(minimizedContext, null, 2)}
        </pre>
      </section>

      <section
        aria-labelledby="audit-log-heading"
        className="glass-panel rounded-2xl p-5 sm:p-6"
      >
        <h3
          id="audit-log-heading"
          className="mb-3 text-base font-semibold text-[var(--color-fg)]"
        >
          Local Vault Audit Log (Redacted Filenames)
        </h3>
        <div className="max-h-48 space-y-2 overflow-auto">
          {auditLogs.slice(0, 15).map((log) => (
            <div
              key={log.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs"
            >
              <span className="font-mono-data text-[var(--color-primary)]">
                {log.action}
              </span>
              <span className="flex-1 text-[var(--color-fg)]">{log.detail}</span>
              <span className="tabular-nums text-[var(--color-fg-muted)]">
                {new Date(log.timestamp).toLocaleTimeString()}
              </span>
            </div>
          ))}
        </div>
      </section>

      <ConfirmDialog
        open={pendingRestoreBundle !== null}
        title="Restore encrypted backup and replace local state?"
        description="Restoring this backup will overwrite your current local roles, profile attributes, intents, tracked lifecycles, and stored Vault documents."
        confirmLabel="Restore & Replace"
        busy={backupBusy}
        onConfirm={handleConfirmRestore}
        onCancel={() => setPendingRestoreBundle(null)}
      />
    </div>
  );
}
