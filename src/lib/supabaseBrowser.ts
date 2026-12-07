/// <reference types="vite/client" />
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface PublicSupabaseConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
}

export interface BrowserAuthStateCallbacks {
  onTokenRefreshed?: (session: { access_token: string; refresh_token?: string | null; expires_at?: number }) => void;
  onSignedOut?: () => void;
}

let cachedBrowserClient: SupabaseClient | null = null;
let cachedSupabaseUrl: string | null = null;
let cachedConfigKey: string | null = null;
let cachedRuntimeConfig: PublicSupabaseConfig | null = null;
let boundSubscription: { unsubscribe: () => void } | null = null;
const activeListeners = new Set<BrowserAuthStateCallbacks>();

function attachAuthStateSubscription(client: SupabaseClient): void {
  if (boundSubscription || typeof client.auth?.onAuthStateChange !== 'function') return;
  const {
    data: { subscription },
  } = client.auth.onAuthStateChange((event, session) => {
    for (const cb of activeListeners) {
      if (event === 'SIGNED_OUT') {
        cb.onSignedOut?.();
      } else if ((event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') && session?.access_token) {
        cb.onTokenRefreshed?.(session);
      }
    }
  });
  boundSubscription = subscription;
}

function decodeJwtRole(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json = atob(padded);
    const payload = JSON.parse(json) as { role?: unknown };
    return typeof payload.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

export function isSafePublicSupabaseConfig(
  cfg: Partial<PublicSupabaseConfig> | null | undefined,
): cfg is PublicSupabaseConfig {
  const url = (cfg?.supabaseUrl ?? '').trim();
  const key = (cfg?.supabaseAnonKey ?? '').trim();
  if (!url || !key) return false;
  if (url.includes('your-project-ref') || key.includes('your-supabase-')) return false;
  try {
    const parsed = new URL(url);
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (parsed.protocol !== 'https:' && !isLocalHttp) return false;
  } catch {
    return false;
  }
  // Defense-in-depth: never accept a Supabase service_role JWT or secret key in browser storage.
  if (key.startsWith('sb_secret_') || decodeJwtRole(key) === 'service_role') {
    return false;
  }
  return true;
}

export function setRuntimePublicSupabaseConfig(
  cfg: PublicSupabaseConfig | null,
): void {
  if (isSafePublicSupabaseConfig(cfg)) {
    cachedRuntimeConfig = {
      supabaseUrl: cfg.supabaseUrl.trim().replace(/\/+$/, ''),
      supabaseAnonKey: cfg.supabaseAnonKey.trim(),
    };
  }
}

export function resolvePublicSupabaseConfig(
  explicitConfig?: Partial<PublicSupabaseConfig> | null,
): PublicSupabaseConfig | null {
  if (isSafePublicSupabaseConfig(explicitConfig)) {
    const normalized: PublicSupabaseConfig = {
      supabaseUrl: explicitConfig.supabaseUrl.trim().replace(/\/+$/, ''),
      supabaseAnonKey: explicitConfig.supabaseAnonKey.trim(),
    };
    cachedRuntimeConfig = normalized;
    return normalized;
  }

  const envUrl =
    typeof import.meta.env?.VITE_SUPABASE_URL === 'string'
      ? import.meta.env.VITE_SUPABASE_URL
      : '';
  const envAnon =
    typeof import.meta.env?.VITE_SUPABASE_ANON_KEY === 'string'
      ? import.meta.env.VITE_SUPABASE_ANON_KEY
      : '';
  const envCfg = { supabaseUrl: envUrl, supabaseAnonKey: envAnon };
  if (isSafePublicSupabaseConfig(envCfg)) {
    return {
      supabaseUrl: envCfg.supabaseUrl.trim().replace(/\/+$/, ''),
      supabaseAnonKey: envCfg.supabaseAnonKey.trim(),
    };
  }

  if (isSafePublicSupabaseConfig(cachedRuntimeConfig)) {
    return cachedRuntimeConfig;
  }

  return null;
}

/**
 * Returns the single shared browser Supabase client configured for PKCE OAuth,
 * persistent session storage, auto-refresh, and URL session detection.
 * Calling this multiple times returns the same instance so PKCE verifiers
 * and auth storage are never overwritten across initiation or callback.
 */
export function getBrowserSupabaseClient(
  explicitConfig?: Partial<PublicSupabaseConfig> | null,
): SupabaseClient | null {
  const resolved = resolvePublicSupabaseConfig(explicitConfig);
  if (!resolved) {
    return cachedBrowserClient;
  }

  const nextKey = `${resolved.supabaseUrl}::${resolved.supabaseAnonKey}`;
  if (cachedBrowserClient && (cachedConfigKey === nextKey || cachedSupabaseUrl === resolved.supabaseUrl)) {
    return cachedBrowserClient;
  }

  if (boundSubscription) {
    boundSubscription.unsubscribe();
    boundSubscription = null;
  }
  cachedSupabaseUrl = resolved.supabaseUrl;
  cachedConfigKey = nextKey;
  cachedBrowserClient = createClient(resolved.supabaseUrl, resolved.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'pkce',
    },
  });
  attachAuthStateSubscription(cachedBrowserClient);
  return cachedBrowserClient;
}

export async function syncBrowserSupabaseSession(
  accessToken: string,
  refreshToken?: string | null,
): Promise<void> {
  if (!accessToken.trim() || !refreshToken?.trim()) return;
  const client = getBrowserSupabaseClient();
  if (!client || typeof client.auth?.setSession !== 'function') return;
  try {
    await client.auth.setSession({
      access_token: accessToken.trim(),
      refresh_token: refreshToken.trim(),
    });
  } catch {
    // Ignore when backend uses synthetic/local tokens in non-Supabase test harnesses
  }
}

export function subscribeBrowserAuthStateChanges(callbacks: BrowserAuthStateCallbacks): () => void {
  activeListeners.add(callbacks);
  const client = getBrowserSupabaseClient();
  if (client) {
    attachAuthStateSubscription(client);
  }
  return () => {
    activeListeners.delete(callbacks);
  };
}

export function resetBrowserSupabaseClientForTest(): void {
  if (boundSubscription) {
    boundSubscription.unsubscribe();
    boundSubscription = null;
  }
  activeListeners.clear();
  cachedBrowserClient = null;
  cachedSupabaseUrl = null;
  cachedConfigKey = null;
  cachedRuntimeConfig = null;
}
