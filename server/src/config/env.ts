import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(8787),
  HOST: z.string().default('127.0.0.1'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().optional().default(''),
  SUPABASE_URL: z.string().optional().default(''),
  SUPABASE_ANON_KEY: z.string().optional().default(''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().default(''),
  SUPABASE_DB_SSL: z.enum(['auto', 'require', 'disable']).default('auto'),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  ADMIN_API_TOKEN: z.string().default(''),
  AUTH_SECRET: z.string().default(''),
  REQUIRE_SESSION_AUTH: z.enum(['auto', 'true', 'false']).default('auto'),
  DATA_GOV_IN_API_KEY: z.string().default(''),
  DATA_GOV_IN_RESOURCE_IDS: z.string().default(''),
  API_SETU_CLIENT_ID: z.string().default(''),
  API_SETU_API_KEY: z.string().default(''),
  AI_PROVIDER_MODE: z.enum(['auto', 'gemini', 'deterministic', 'openai_compatible']).default('auto'),
  AI_OPENAI_COMPAT_BASE_URL: z.string().default(''),
  AI_OPENAI_COMPAT_API_KEY: z.string().default(''),
  AI_OPENAI_COMPAT_MODEL: z.string().default(''),
  AI_TIMEOUT_MS: z.coerce.number().int().min(500).max(15000).default(3500),
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GEMINI_API_BASE_URL: z.string().optional().default(''),
  GEMINI_LIVE_MODEL: z.string().default('gemini-3.8-live'),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(20000),
  GOOGLE_CLIENT_ID: z.string().optional().default(''),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(''),
  GOOGLE_REDIRECT_URI: z.string().optional().default(''),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_FROM: z.string().default(''),
});

export type AppEnv = z.infer<typeof EnvSchema>;

function parseDotEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, 'utf8');
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export function loadEnv(source?: Record<string, string | undefined>): AppEnv {
  if (source) {
    return EnvSchema.parse(source);
  }
  const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const dotEnv = parseDotEnvFile(path.join(serverRoot, '.env'));
  const merged: Record<string, string | undefined> = { ...dotEnv };
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) merged[k] = v;
  }
  return EnvSchema.parse(merged);
}

export function isSupabaseConfigured(env: AppEnv): boolean {
  const hasSdkCreds = Boolean(env.SUPABASE_URL.trim() && env.SUPABASE_SERVICE_ROLE_KEY.trim());
  const url = env.DATABASE_URL.trim();
  const hasPgSupabaseUrl = url.includes('supabase.') || url.includes('pooler.supabase.com');
  return hasSdkCreds || hasPgSupabaseUrl;
}

const GEMINI_PLACEHOLDER_VALUES = new Set([
  'your-gemini-api-key',
  'your_gemini_api_key',
  'change-me',
  'replace-me',
]);

export interface GeminiEnvValidation {
  valid: boolean;
  configured: boolean;
  missing: string[];
  invalid: string[];
  errorMessage: string | null;
}

/**
 * Validates server-side Gemini configuration without ever echoing credential characters.
 */
export function validateGeminiEnv(
  env: Pick<AppEnv, 'GEMINI_API_KEY' | 'GEMINI_MODEL' | 'GEMINI_API_BASE_URL'> &
    Partial<Pick<AppEnv, 'GEMINI_LIVE_MODEL'>>,
): GeminiEnvValidation {
  const missing: string[] = [];
  const invalid: string[] = [];

  const apiKey = (env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey || GEMINI_PLACEHOLDER_VALUES.has(apiKey.toLowerCase())) {
    missing.push('GEMINI_API_KEY');
  }

  const model = (env.GEMINI_MODEL ?? '').trim();
  if (!model || !/^[a-z0-9][a-z0-9._-]{2,64}$/i.test(model)) {
    invalid.push('GEMINI_MODEL');
  }

  if (env.GEMINI_LIVE_MODEL !== undefined) {
    const liveModel = env.GEMINI_LIVE_MODEL.trim();
    if (!liveModel || !/^[a-z0-9][a-z0-9._-]{2,64}$/i.test(liveModel)) {
      invalid.push('GEMINI_LIVE_MODEL');
    }
  }

  const baseUrl = (env.GEMINI_API_BASE_URL ?? '').trim();
  if (baseUrl) {
    try {
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== 'https:') {
        invalid.push('GEMINI_API_BASE_URL (must use https://)');
      }
    } catch {
      invalid.push('GEMINI_API_BASE_URL (invalid URL)');
    }
  }

  const configured = missing.length === 0 && invalid.length === 0;
  if (configured) {
    return { valid: true, configured: true, missing: [], invalid: [], errorMessage: null };
  }

  const parts: string[] = [];
  if (missing.length) parts.push(`Missing ${missing.join(', ')}`);
  if (invalid.length) parts.push(`Invalid ${invalid.join(', ')}`);
  return {
    valid: false,
    configured: false,
    missing,
    invalid,
    errorMessage: `GEMINI_ENV_VALIDATION_FAILED: ${parts.join('. ')}. Set GEMINI_API_KEY locally inside server/.env.`,
  };
}

export function validateGoogleOAuthEnv(
  env: Pick<AppEnv, 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET' | 'GOOGLE_REDIRECT_URI'> &
    Partial<Pick<AppEnv, 'SUPABASE_URL' | 'SUPABASE_ANON_KEY'>>,
): {
  configured: boolean;
  supabaseOAuthReady: boolean;
  missing: string[];
  redirectValid: boolean;
} {
  const missing: string[] = [];
  if (!(env.GOOGLE_CLIENT_ID ?? '').trim()) missing.push('GOOGLE_CLIENT_ID');
  if (!(env.GOOGLE_CLIENT_SECRET ?? '').trim()) missing.push('GOOGLE_CLIENT_SECRET');
  const redirect = (env.GOOGLE_REDIRECT_URI ?? '').trim();
  let redirectValid = true;
  if (redirect) {
    try {
      const u = new URL(redirect);
      redirectValid = u.protocol === 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    } catch {
      redirectValid = false;
    }
  }
  const supabaseOAuthReady = Boolean((env.SUPABASE_URL ?? '').trim() && (env.GOOGLE_CLIENT_ID ?? '').trim());
  return {
    configured: missing.length === 0 && redirectValid,
    supabaseOAuthReady,
    missing,
    redirectValid,
  };
}

export function getMissingSupabaseEnvKeys(
  env: Pick<AppEnv, 'DATABASE_URL' | 'SUPABASE_URL' | 'SUPABASE_ANON_KEY' | 'SUPABASE_SERVICE_ROLE_KEY' | 'GOOGLE_REDIRECT_URI'>,
): string[] {
  const missing: string[] = [];
  if (!(env.DATABASE_URL ?? '').trim()) missing.push('DATABASE_URL');
  if (!(env.SUPABASE_URL ?? '').trim()) missing.push('SUPABASE_URL');
  if (!(env.SUPABASE_ANON_KEY ?? '').trim()) missing.push('SUPABASE_ANON_KEY');
  if (!(env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!(env.GOOGLE_REDIRECT_URI ?? '').trim()) missing.push('GOOGLE_REDIRECT_URI');
  return missing;
}
