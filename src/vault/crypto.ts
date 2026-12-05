import { z } from 'zod';

const PBKDF2_DEFAULT_ITERATIONS = 600_000;
export const PBKDF2_MIN_ITERATIONS = 100_000;
export const PBKDF2_MAX_ITERATIONS = 5_000_000;
export const MIN_PASSPHRASE_LENGTH = 8;

export interface WrappedKeyEnvelope {
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltBase64: string;
  ivBase64: string;
  wrappedKeyBase64: string;
}

export const EncryptedBackupBundleSchema = z.object({
  format: z.literal('ananta-e2ee-backup'),
  version: z.literal(1),
  createdAt: z.number().int().nonnegative(),
  envelope: z.object({
    kdf: z.literal('PBKDF2-SHA256'),
    iterations: z
      .number()
      .int()
      .min(PBKDF2_MIN_ITERATIONS)
      .max(PBKDF2_MAX_ITERATIONS),
    saltBase64: z.string().min(1),
    ivBase64: z.string().min(1),
  }),
  ciphertextBase64: z.string().min(1),
});

export type EncryptedBackupBundle = z.infer<typeof EncryptedBackupBundleSchema>;

function getWebCrypto(): Crypto {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    return globalThis.crypto;
  }
  throw new Error('Web Crypto API is unavailable in this environment.');
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function assertValidPassphrase(passphrase: string): void {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(
      `Passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`,
    );
  }
}

export function assertValidIterations(iterations: number): void {
  if (
    !Number.isInteger(iterations) ||
    iterations < PBKDF2_MIN_ITERATIONS ||
    iterations > PBKDF2_MAX_ITERATIONS
  ) {
    throw new Error(
      `PBKDF2 iterations must be between ${PBKDF2_MIN_ITERATIONS} and ${PBKDF2_MAX_ITERATIONS}.`,
    );
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function generateVaultKey(extractable = true): Promise<CryptoKey> {
  const webCrypto = getWebCrypto();
  return webCrypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt'],
  );
}

export async function deriveAesKeyFromPassphrase(
  passphrase: string,
  salt: Uint8Array,
  iterations = PBKDF2_DEFAULT_ITERATIONS,
): Promise<CryptoKey> {
  assertValidIterations(iterations);
  const webCrypto = getWebCrypto();
  const encoder = new TextEncoder();
  const baseKey = await webCrypto.subtle.importKey(
    'raw',
    toArrayBuffer(encoder.encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return webCrypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function keyWrapAad(iterations: number): ArrayBuffer {
  return toArrayBuffer(
    new TextEncoder().encode(`ananta-keywrap-v1:${iterations}`),
  );
}

function backupAad(iterations: number, createdAt: number): ArrayBuffer {
  return toArrayBuffer(
    new TextEncoder().encode(`ananta-backup-v1:${iterations}:${createdAt}`),
  );
}

export async function wrapVaultKey(
  vaultKey: CryptoKey,
  passphrase: string,
  iterations = PBKDF2_DEFAULT_ITERATIONS,
): Promise<WrappedKeyEnvelope> {
  assertValidPassphrase(passphrase);
  assertValidIterations(iterations);
  const webCrypto = getWebCrypto();
  const salt = webCrypto.getRandomValues(new Uint8Array(16));
  const iv = webCrypto.getRandomValues(new Uint8Array(12));
  const wrappingKey = await deriveAesKeyFromPassphrase(passphrase, salt, iterations);
  const rawVaultKey = new Uint8Array(
    await webCrypto.subtle.exportKey('raw', vaultKey),
  );

  const encrypted = await webCrypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: keyWrapAad(iterations),
    },
    wrappingKey,
    toArrayBuffer(rawVaultKey),
  );

  rawVaultKey.fill(0);

  return {
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations,
    saltBase64: bytesToBase64(salt),
    ivBase64: bytesToBase64(iv),
    wrappedKeyBase64: bytesToBase64(new Uint8Array(encrypted)),
  };
}

export async function unwrapVaultKey(
  passphrase: string,
  envelope: WrappedKeyEnvelope,
  extractable = false,
): Promise<CryptoKey> {
  assertValidIterations(envelope.iterations);
  const webCrypto = getWebCrypto();
  const salt = base64ToBytes(envelope.saltBase64);
  const iv = base64ToBytes(envelope.ivBase64);
  const wrapped = base64ToBytes(envelope.wrappedKeyBase64);
  const wrappingKey = await deriveAesKeyFromPassphrase(
    passphrase,
    salt,
    envelope.iterations,
  );

  const rawKey = await webCrypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: keyWrapAad(envelope.iterations),
    },
    wrappingKey,
    toArrayBuffer(wrapped),
  );

  return webCrypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptBytes(
  plain: Uint8Array,
  key: CryptoKey,
  aadText?: string,
): Promise<{ cipher: Uint8Array; ivBase64: string }> {
  const webCrypto = getWebCrypto();
  const iv = webCrypto.getRandomValues(new Uint8Array(12));
  const algorithm: AesGcmParams = aadText
    ? {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(new TextEncoder().encode(aadText)),
      }
    : { name: 'AES-GCM', iv: toArrayBuffer(iv) };

  const encrypted = await webCrypto.subtle.encrypt(
    algorithm,
    key,
    toArrayBuffer(plain),
  );

  return {
    cipher: new Uint8Array(encrypted),
    ivBase64: bytesToBase64(iv),
  };
}

export async function decryptBytes(
  cipher: Uint8Array,
  ivBase64: string,
  key: CryptoKey,
  aadText?: string,
): Promise<Uint8Array> {
  const webCrypto = getWebCrypto();
  const iv = base64ToBytes(ivBase64);
  const algorithm: AesGcmParams = aadText
    ? {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(new TextEncoder().encode(aadText)),
      }
    : { name: 'AES-GCM', iv: toArrayBuffer(iv) };

  const decrypted = await webCrypto.subtle.decrypt(
    algorithm,
    key,
    toArrayBuffer(cipher),
  );

  return new Uint8Array(decrypted);
}

export async function createEncryptedBackupBundle(
  payload: unknown,
  passphrase: string,
  iterations = PBKDF2_DEFAULT_ITERATIONS,
): Promise<EncryptedBackupBundle> {
  assertValidPassphrase(passphrase);
  assertValidIterations(iterations);
  const webCrypto = getWebCrypto();
  const createdAt = Date.now();
  const salt = webCrypto.getRandomValues(new Uint8Array(16));
  const iv = webCrypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKeyFromPassphrase(passphrase, salt, iterations);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));

  const encrypted = await webCrypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: backupAad(iterations, createdAt),
    },
    key,
    toArrayBuffer(encoded),
  );

  return {
    format: 'ananta-e2ee-backup',
    version: 1,
    createdAt,
    envelope: {
      kdf: 'PBKDF2-SHA256',
      iterations,
      saltBase64: bytesToBase64(salt),
      ivBase64: bytesToBase64(iv),
    },
    ciphertextBase64: bytesToBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptBackupBundle<T = unknown>(
  rawBundle: unknown,
  passphrase: string,
): Promise<T> {
  const parsedResult = EncryptedBackupBundleSchema.safeParse(rawBundle);
  if (!parsedResult.success) {
    throw new Error('Invalid or corrupted backup bundle envelope.');
  }
  const bundle = parsedResult.data;
  assertValidIterations(bundle.envelope.iterations);

  const webCrypto = getWebCrypto();
  const salt = base64ToBytes(bundle.envelope.saltBase64);
  const iv = base64ToBytes(bundle.envelope.ivBase64);
  const key = await deriveAesKeyFromPassphrase(
    passphrase,
    salt,
    bundle.envelope.iterations,
  );
  const cipher = base64ToBytes(bundle.ciphertextBase64);
  const plain = await webCrypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: backupAad(bundle.envelope.iterations, bundle.createdAt),
    },
    key,
    toArrayBuffer(cipher),
  );

  return JSON.parse(new TextDecoder().decode(new Uint8Array(plain))) as T;
}
