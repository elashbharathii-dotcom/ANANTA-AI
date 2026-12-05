export type OpfsBackendKind = 'opfs-worker' | 'opfs-async' | 'memory-fallback';

export interface OpfsWriteResult {
  backend: OpfsBackendKind;
  path: string;
}

const WORKER_TIMEOUT_MS = 10_000;
const memoryFallbackStore = new Map<string, Uint8Array>();

let workerInstance: Worker | null = null;
const pendingRequests = new Map<
  string,
  {
    resolve: (val: { bytes?: ArrayBuffer; backend: 'opfs-worker' }) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();

function sanitizeFilename(path: string): string {
  return path.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined' || typeof window === 'undefined') {
    return null;
  }
  if (!workerInstance) {
    try {
      workerInstance = new Worker(new URL('./opfsWorker.ts', import.meta.url), {
        type: 'module',
      });
      workerInstance.onmessage = (event: MessageEvent) => {
        const msg = event.data as
          | { id: string; ok: true; bytes?: ArrayBuffer; backend: 'opfs-worker' }
          | { id: string; ok: false; error: string };
        const pending = pendingRequests.get(msg.id);
        if (!pending) return;
        clearTimeout(pending.timer);
        pendingRequests.delete(msg.id);
        if (msg.ok) {
          pending.resolve({ bytes: msg.bytes, backend: msg.backend });
        } else {
          pending.reject(new Error(msg.error));
        }
      };
      workerInstance.onerror = () => {
        for (const [id, pending] of pendingRequests.entries()) {
          clearTimeout(pending.timer);
          pending.reject(new Error('OPFS worker crashed or is unavailable.'));
          pendingRequests.delete(id);
        }
        workerInstance = null;
      };
    } catch {
      return null;
    }
  }
  return workerInstance;
}

function callWorker(
  op: 'write' | 'read' | 'delete',
  path: string,
  bytes?: Uint8Array,
): Promise<{ bytes?: ArrayBuffer; backend: 'opfs-worker' }> {
  const worker = getWorker();
  if (!worker) {
    return Promise.reject(new Error('Web Worker unavailable'));
  }

  return new Promise((resolve, reject) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const timer = setTimeout(() => {
      pendingRequests.delete(id);
      reject(new Error(`OPFS worker timed out after ${WORKER_TIMEOUT_MS}ms.`));
    }, WORKER_TIMEOUT_MS);

    pendingRequests.set(id, { resolve, reject, timer });

    if (op === 'write' && bytes) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      worker.postMessage({ id, op, path, bytes: copy.buffer }, [copy.buffer]);
    } else {
      worker.postMessage({ id, op, path });
    }
  });
}

async function getAsyncOpfsDir(): Promise<FileSystemDirectoryHandle | null> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.getDirectory !== 'function'
  ) {
    return null;
  }
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('ananta-vault', { create: true });
}

export async function writeVaultBinary(
  path: string,
  bytes: Uint8Array,
): Promise<OpfsWriteResult> {
  const safePath = sanitizeFilename(path);

  try {
    const res = await callWorker('write', safePath, bytes);
    return { backend: res.backend, path: safePath };
  } catch {
    // Fall back to main-thread async OPFS if Worker is blocked/unsupported.
  }

  try {
    const dir = await getAsyncOpfsDir();
    if (dir) {
      const handle = await dir.getFileHandle(safePath, { create: true });
      const writable = await handle.createWritable();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      await writable.write(copy);
      await writable.close();
      return { backend: 'opfs-async', path: safePath };
    }
  } catch {
    // Fall back to in-memory store in test/restricted environments.
  }

  memoryFallbackStore.set(safePath, new Uint8Array(bytes));
  return { backend: 'memory-fallback', path: safePath };
}

export async function readVaultBinary(
  path: string,
  preferredBackend?: OpfsBackendKind,
): Promise<Uint8Array> {
  const safePath = sanitizeFilename(path);

  if (preferredBackend === 'memory-fallback') {
    const mem = memoryFallbackStore.get(safePath);
    if (!mem) throw new Error(`File not found in vault: ${safePath}`);
    return new Uint8Array(mem);
  }

  try {
    const res = await callWorker('read', safePath);
    if (res.bytes) return new Uint8Array(res.bytes);
  } catch {
    // Continue to async OPFS / memory fallback.
  }

  try {
    const dir = await getAsyncOpfsDir();
    if (dir) {
      const handle = await dir.getFileHandle(safePath);
      const file = await handle.getFile();
      return new Uint8Array(await file.arrayBuffer());
    }
  } catch {
    // Continue to memory fallback.
  }

  const mem = memoryFallbackStore.get(safePath);
  if (!mem) {
    throw new Error(`File not found in vault: ${safePath}`);
  }
  return new Uint8Array(mem);
}

export async function deleteVaultBinary(path: string): Promise<void> {
  const safePath = sanitizeFilename(path);
  memoryFallbackStore.delete(safePath);

  try {
    await callWorker('delete', safePath);
    return;
  } catch {
    // Try async OPFS.
  }

  try {
    const dir = await getAsyncOpfsDir();
    if (dir) {
      await dir.removeEntry(safePath);
    }
  } catch {
    // Ignore missing entry.
  }
}

export function clearMemoryFallbackStore(): void {
  memoryFallbackStore.clear();
}
