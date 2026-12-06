const SYNC_SUBJECT_STORAGE_KEY = 'ananta_sync_subject_id';
const LEGACY_SYNC_SUBJECT_STORAGE_KEY = 'ananta_sync_subject_uuid';
const FALLBACK_GUEST_SUBJECT_ID = '00000000-0000-4000-8000-000000000001';

/**
 * Resolves or initializes the client's local pseudonymous sync subject UUID.
 * Shared across Vault, Application Executor, and App continuity flows.
 */
export function getOrCreateLocalSyncSubjectId(): string {
  if (typeof window === 'undefined') return FALLBACK_GUEST_SUBJECT_ID;
  try {
    const existing =
      window.localStorage.getItem(SYNC_SUBJECT_STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_SYNC_SUBJECT_STORAGE_KEY);
    if (existing && /^[0-9a-f-]{36}$/i.test(existing)) {
      window.localStorage.setItem(SYNC_SUBJECT_STORAGE_KEY, existing);
      return existing;
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : FALLBACK_GUEST_SUBJECT_ID;
    window.localStorage.setItem(SYNC_SUBJECT_STORAGE_KEY, generated);
    return generated;
  } catch {
    return FALLBACK_GUEST_SUBJECT_ID;
  }
}
