import { beforeEach, describe, expect, it } from 'vitest';
import {
  assertValidIterations,
  decryptBackupBundle,
  decryptBytes,
  encryptBytes,
  generateVaultKey,
  unwrapVaultKey,
  wrapVaultKey,
} from '../src/vault/crypto';
import { AnantaDatabase, ensureDatabaseSeeded } from '../src/vault/db';
import { clearMemoryFallbackStore } from '../src/vault/opfsClient';
import {
  changeVaultPassphrase,
  enableVaultPassphraseLock,
  exportEncryptedStateBackup,
  readDocumentFromVault,
  removeDocumentFromVault,
  restoreEncryptedStateBackup,
  storeDocumentInVault,
  unlockVaultWithPassphrase,
} from '../src/vault/vaultService';

describe('Encrypted Dexie & OPFS Vault', () => {
  beforeEach(() => {
    clearMemoryFallbackStore();
  });

  it('wraps non-extractable keys, validates PBKDF2 bounds, rejects malformed envelopes, and verifies AAD', async () => {
    expect(() => assertValidIterations(10)).toThrow();
    expect(() => assertValidIterations(10_000_000)).toThrow();

    await expect(
      decryptBackupBundle({ format: 'ananta-e2ee-backup', version: 1 }, 'pass1234'),
    ).rejects.toThrow(/invalid or corrupted/i);

    const vaultKey = await generateVaultKey(true);
    const wrapped = await wrapVaultKey(vaultKey, 'strong-pass-123', 100_000);
    const unwrapped = await unwrapVaultKey('strong-pass-123', wrapped, false);
    expect(unwrapped.extractable).toBe(false);

    const secret = new TextEncoder().encode('Confidential Income Certificate #991');
    const { cipher, ivBase64 } = await encryptBytes(secret, vaultKey, 'doc-1');
    expect(new TextDecoder().decode(cipher)).not.toContain('Confidential');

    await expect(
      decryptBytes(cipher, ivBase64, unwrapped, 'doc-2'),
    ).rejects.toThrow();

    const decrypted = await decryptBytes(cipher, ivBase64, unwrapped, 'doc-1');
    expect(new TextDecoder().decode(decrypted)).toBe(
      'Confidential Income Certificate #991',
    );
  });

  it('prevents locked reads/writes/deletes, rotates passphrases, and restores complete backups', async () => {
    const testDb = new AnantaDatabase(`ananta_test_${Date.now()}`);
    await ensureDatabaseSeeded(testDb);

    // Pre-lock plaintext upload
    const preBytes = new TextEncoder().encode('Pre-lock ID record');
    const preDoc = await storeDocumentInVault(
      {
        title: 'Pre-Lock ID',
        docType: 'identity_proof',
        mimeType: 'text/plain',
        bytes: preBytes,
        issuedAt: Date.now(),
        expiresAt: null,
      },
      null,
      testDb,
    );
    expect(preDoc.encrypted).toBe(false);

    // Enabling lock retroactively encrypts existing plaintext docs
    const key = await enableVaultPassphraseLock('ananta-vault-pass', testDb);
    const upgradedPreDoc = await testDb.documents.get(preDoc.id);
    expect(upgradedPreDoc?.encrypted).toBe(true);

    // Fail closed on locked upload & locked delete
    await expect(
      storeDocumentInVault(
        {
          title: 'Locked Upload',
          docType: 'academic_transcript',
          mimeType: 'text/plain',
          bytes: new TextEncoder().encode('Should fail'),
          issuedAt: Date.now(),
          expiresAt: null,
        },
        null,
        testDb,
      ),
    ).rejects.toThrow(/locked/i);

    await expect(
      removeDocumentFromVault(upgradedPreDoc!, null, testDb),
    ).rejects.toThrow(/locked/i);

    // Upload while unlocked succeeds
    const record = await storeDocumentInVault(
      {
        title: 'Semester Transcript',
        docType: 'academic_transcript',
        mimeType: 'text/plain',
        bytes: new TextEncoder().encode('Verified Marksheet 2026'),
        issuedAt: Date.now(),
        expiresAt: null,
      },
      key,
      testDb,
    );

    // Rotate passphrase and verify old key/new passphrase still decrypts document
    const rotatedKey = await changeVaultPassphrase(
      'ananta-vault-pass',
      'new-strong-pass-456',
      testDb,
    );
    const unlockedNew = await unlockVaultWithPassphrase(
      'new-strong-pass-456',
      testDb,
    );
    const plain = await readDocumentFromVault(record, unlockedNew);
    expect(new TextDecoder().decode(plain)).toBe('Verified Marksheet 2026');

    // Backup export + restore into fresh DB
    const bundle = await exportEncryptedStateBackup('backup-pass-99', rotatedKey, testDb);
    clearMemoryFallbackStore();

    const targetDb = new AnantaDatabase(`ananta_restore_${Date.now()}`);
    await restoreEncryptedStateBackup(bundle, 'backup-pass-99', null, targetDb);
    const restoredDocs = await targetDb.documents.toArray();
    expect(restoredDocs).toHaveLength(2);
    const restoredTranscript = restoredDocs.find(
      (d) => d.title === 'Semester Transcript',
    );
    const restoredPlain = await readDocumentFromVault(restoredTranscript!, null);
    expect(new TextDecoder().decode(restoredPlain)).toBe(
      'Verified Marksheet 2026',
    );

    await testDb.delete();
    await targetDb.delete();
  });
});
