/// <reference lib="webworker" />

type WorkerRequest =
  | { id: string; op: 'write'; path: string; bytes: ArrayBuffer }
  | { id: string; op: 'read'; path: string }
  | { id: string; op: 'delete'; path: string };

type WorkerResponse =
  | { id: string; ok: true; bytes?: ArrayBuffer; backend: 'opfs-worker' }
  | { id: string; ok: false; error: string };

async function getVaultDirectory(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('ananta-vault', { create: true });
}

function sanitizeFilename(path: string): string {
  return path.replace(/[^a-zA-Z0-9._-]/g, '_');
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    const dir = await getVaultDirectory();
    const safeName = sanitizeFilename(req.path);

    if (req.op === 'write') {
      const handle = await dir.getFileHandle(safeName, { create: true });
      const data = new Uint8Array(req.bytes);
      const handleWithSync = handle as FileSystemFileHandle & {
        createSyncAccessHandle?: () => Promise<{
          truncate(newSize: number): void;
          write(buffer: ArrayBufferView, options?: { at?: number }): number;
          flush(): void;
          close(): void;
        }>;
      };

      if (typeof handleWithSync.createSyncAccessHandle === 'function') {
        const sync = await handleWithSync.createSyncAccessHandle();
        try {
          sync.truncate(0);
          sync.write(data, { at: 0 });
          sync.flush();
        } finally {
          sync.close();
        }
      } else {
        const writable = await handle.createWritable();
        await writable.write(data);
        await writable.close();
      }

      const resp: WorkerResponse = { id: req.id, ok: true, backend: 'opfs-worker' };
      self.postMessage(resp);
      return;
    }

    if (req.op === 'read') {
      const handle = await dir.getFileHandle(safeName);
      const file = await handle.getFile();
      const buffer = await file.arrayBuffer();
      const resp: WorkerResponse = {
        id: req.id,
        ok: true,
        bytes: buffer,
        backend: 'opfs-worker',
      };
      self.postMessage(resp, [buffer]);
      return;
    }

    if (req.op === 'delete') {
      await dir.removeEntry(safeName);
      const resp: WorkerResponse = { id: req.id, ok: true, backend: 'opfs-worker' };
      self.postMessage(resp);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'OPFS worker error';
    const resp: WorkerResponse = { id: req.id, ok: false, error: message };
    self.postMessage(resp);
  }
};
