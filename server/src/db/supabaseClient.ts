import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AppEnv } from '../config/env.js';

export interface SupabaseEnvValidation {
  valid: boolean;
  missing: string[];
  invalid: string[];
  errorMessage: string | null;
}

const PLACEHOLDER_TOKENS = new Set([
  'your-supabase-service-role-key',
  'your-project-ref.supabase.co',
  'change-me',
]);

function isPlaceholderOrEmpty(value: string | undefined): boolean {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_TOKENS.has(trimmed.toLowerCase())) return true;
  if (trimmed.includes('your-project-ref')) return true;
  return false;
}

/**
 * Validates required server-side Supabase environment variables without exposing secret values.
 */
export function validateSupabaseEnv(
  env: Pick<AppEnv, 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY'>,
): SupabaseEnvValidation {
  const missing: string[] = [];
  const invalid: string[] = [];

  const rawUrl = (env.SUPABASE_URL ?? '').trim();
  if (isPlaceholderOrEmpty(rawUrl)) {
    missing.push('SUPABASE_URL');
  } else {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:') {
        invalid.push('SUPABASE_URL (must use https://)');
      }
    } catch {
      invalid.push('SUPABASE_URL (must be a valid https:// URL)');
    }
  }

  const rawKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (isPlaceholderOrEmpty(rawKey)) {
    missing.push('SUPABASE_SERVICE_ROLE_KEY');
  }

  if (missing.length === 0 && invalid.length === 0) {
    return { valid: true, missing: [], invalid: [], errorMessage: null };
  }

  const parts: string[] = [];
  if (missing.length > 0) {
    parts.push(`Missing required backend environment variable(s): ${missing.join(', ')}`);
  }
  if (invalid.length > 0) {
    parts.push(`Invalid backend environment variable(s): ${invalid.join(', ')}`);
  }
  parts.push(
    'Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY locally inside server/.env (never expose service-role secrets to React/Vite).',
  );

  return {
    valid: false,
    missing,
    invalid,
    errorMessage: `SUPABASE_ENV_VALIDATION_FAILED: ${parts.join('. ')}`,
  };
}

/**
 * Creates a strictly server-side Supabase admin client using the service-role secret key.
 * Throws a clear configuration error if SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing.
 */
export function createSupabaseAdminClient(
  env: Pick<AppEnv, 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY'>,
): SupabaseClient {
  const validation = validateSupabaseEnv(env);
  if (!validation.valid) {
    throw new Error(validation.errorMessage ?? 'SUPABASE_ENV_VALIDATION_FAILED');
  }

  return createClient(env.SUPABASE_URL.trim(), env.SUPABASE_SERVICE_ROLE_KEY.trim(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    db: {
      schema: 'public',
    },
  });
}

export function createSupabaseAuthClient(
  env: Pick<AppEnv, 'SUPABASE_URL' | 'SUPABASE_ANON_KEY'> & Partial<Pick<AppEnv, 'SUPABASE_SERVICE_ROLE_KEY'>>,
): SupabaseClient | null {
  const rawUrl = (env.SUPABASE_URL ?? '').trim();
  const rawAnon = (env.SUPABASE_ANON_KEY ?? '').trim();
  const rawService = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (isPlaceholderOrEmpty(rawUrl) || isPlaceholderOrEmpty(rawAnon)) {
    return null;
  }
  let anonIsServiceRole = false;
  const parts = rawAnon.split('.');
  if (parts.length === 3 && parts[1]) {
    try {
      const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { role?: unknown };
      anonIsServiceRole = claims.role === 'service_role';
    } catch {
      // Non-JWT publishable token format
    }
  }
  if (rawAnon.startsWith('sb_secret_') || (Boolean(rawService) && rawAnon === rawService) || anonIsServiceRole) {
    console.warn(
      '[ANANTA-AUTH] WARNING: SUPABASE_ANON_KEY contains a secret/service_role key. Server auth remains isolated, while publicClientConfig is withheld from browsers.',
    );
  }
  return createClient(rawUrl, rawAnon, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
    db: {
      schema: 'public',
    },
  });
}

let cachedAdminClient: { url: string; client: SupabaseClient } | null = null;

/**
 * Returns a memoized server-side Supabase admin client, initializing it on first call.
 */
export function getSupabaseAdminClient(
  env: Pick<AppEnv, 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY'>,
): SupabaseClient {
  const validation = validateSupabaseEnv(env);
  if (!validation.valid) {
    throw new Error(validation.errorMessage ?? 'SUPABASE_ENV_VALIDATION_FAILED');
  }

  const normalizedUrl = env.SUPABASE_URL.trim();
  if (cachedAdminClient && cachedAdminClient.url === normalizedUrl) {
    return cachedAdminClient.client;
  }

  const client = createSupabaseAdminClient(env);
  cachedAdminClient = { url: normalizedUrl, client };
  return client;
}

export function resetCachedSupabaseClientForTest(): void {
  cachedAdminClient = null;
}

export interface SupabaseHealthProbeResult {
  reachable: boolean;
  latencyMs: number;
  error: string | null;
}

/**
 * Probes Supabase PostgREST connectivity cleanly using a non-destructive HEAD count query
 * against the public catalog without exposing keys or mutating records.
 */
export async function probeSupabaseHealth(
  client: Pick<SupabaseClient, 'from'>,
): Promise<SupabaseHealthProbeResult> {
  const t0 = performance.now();
  try {
    const res = await client
      .from('opportunities')
      .select('id', { count: 'exact' })
      .limit(1);
    const latencyMs = Math.round((performance.now() - t0) * 100) / 100;
    const status = (res as { status?: number }).status;
    if (res.error || (typeof status === 'number' && status >= 400)) {
      const code = (res.error as { code?: string } | null)?.code;
      const msg = res.error?.message || `Supabase returned HTTP ${status}`;
      return {
        reachable: false,
        latencyMs,
        error: code ? `${code}: ${msg}` : msg,
      };
    }
    return { reachable: true, latencyMs, error: null };
  } catch (err) {
    return {
      reachable: false,
      latencyMs: Math.round((performance.now() - t0) * 100) / 100,
      error: err instanceof Error ? err.message : 'Supabase connectivity probe failed',
    };
  }
}
