import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import {
  createSupabaseAdminClient,
  createSupabaseAuthClient,
  getSupabaseAdminClient,
  probeSupabaseHealth,
  resetCachedSupabaseClientForTest,
  validateSupabaseEnv,
} from '../src/db/supabaseClient.js';

describe('Supabase Backend Environment Configuration & Reusable Admin Client', () => {
  it('fails validation cleanly with a clear non-secret error when SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing or placeholder', () => {
    const missingBoth = validateSupabaseEnv({
      SUPABASE_URL: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
    });
    expect(missingBoth.valid).toBe(false);
    expect(missingBoth.missing).toEqual(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
    expect(missingBoth.errorMessage).toContain('SUPABASE_ENV_VALIDATION_FAILED');

    const missingSecretOnly = validateSupabaseEnv({
      SUPABASE_URL: 'https://rrbnbvywoaydeqendwis.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: '',
    });
    expect(missingSecretOnly.valid).toBe(false);
    expect(missingSecretOnly.missing).toEqual(['SUPABASE_SERVICE_ROLE_KEY']);
    expect(missingSecretOnly.errorMessage).toContain('server/.env');

    const placeholderCheck = validateSupabaseEnv({
      SUPABASE_URL: 'https://your-project-ref.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'your-supabase-service-role-key',
    });
    expect(placeholderCheck.valid).toBe(false);
    expect(placeholderCheck.missing).toEqual(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);

    const badProtocol = validateSupabaseEnv({
      SUPABASE_URL: 'http://rrbnbvywoaydeqendwis.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'unit-test-synthetic-token-value',
    });
    expect(badProtocol.valid).toBe(false);
    expect(badProtocol.invalid[0]).toContain('https://');
    // Must never echo secret key values in error messages
    expect(badProtocol.errorMessage).not.toContain('unit-test-synthetic-token-value');

    expect(() =>
      createSupabaseAdminClient({
        SUPABASE_URL: 'https://rrbnbvywoaydeqendwis.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: '',
      }),
    ).toThrow(/SUPABASE_ENV_VALIDATION_FAILED/);
  });

  it('initializes a reusable server-only SupabaseClient cleanly when valid environment variables are provided', () => {
    resetCachedSupabaseClientForTest();
    const env = loadEnv({
      SUPABASE_URL: 'https://rrbnbvywoaydeqendwis.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'unit-test-synthetic-supabase-service-key',
    });

    const validation = validateSupabaseEnv(env);
    expect(validation.valid).toBe(true);
    expect(validation.errorMessage).toBeNull();

    const clientA = getSupabaseAdminClient(env);
    const clientB = getSupabaseAdminClient(env);
    expect(clientA).toBe(clientB);
    expect(typeof clientA.from).toBe('function');
    expect(typeof clientA.rpc).toBe('function');
    expect(typeof clientA.auth.getUser).toBe('function');
  });

  it('probes Supabase PostgREST connectivity cleanly without exposing credentials', async () => {
    const okClient = {
      from: () => ({
        select: () => ({
          limit: async () => ({ status: 200, error: null }),
        }),
      }),
    } as unknown as Parameters<typeof probeSupabaseHealth>[0];
    const okRes = await probeSupabaseHealth(okClient);
    expect(okRes.reachable).toBe(true);
    expect(okRes.error).toBeNull();
    expect(okRes.latencyMs).toBeGreaterThanOrEqual(0);

    const missingTableClient = {
      from: () => ({
        select: () => ({
          limit: async () => ({
            status: 404,
            error: { code: 'PGRST205', message: "Could not find the table 'public.opportunities'" },
          }),
        }),
      }),
    } as unknown as Parameters<typeof probeSupabaseHealth>[0];
    const errRes = await probeSupabaseHealth(missingTableClient);
    expect(errRes.reachable).toBe(false);
    expect(errRes.error).toContain('PGRST205');

    const throwClient = {
      from: () => {
        throw new Error('fetch failed');
      },
    } as unknown as Parameters<typeof probeSupabaseHealth>[0];
    const throwRes = await probeSupabaseHealth(throwClient);
    expect(throwRes.reachable).toBe(false);
    expect(throwRes.error).toBe('fetch failed');
  });

  it('refuses initializing public supabaseAuthClient with sb_secret_ or matching service_role keys', () => {
    expect(
      createSupabaseAuthClient({
        SUPABASE_URL: 'https://rrbnbvywoaydeqendwis.supabase.co',
        SUPABASE_ANON_KEY: 'sb_secret_accidental_paste_value',
      }),
    ).toBeNull();

    expect(
      createSupabaseAuthClient({
        SUPABASE_URL: 'https://rrbnbvywoaydeqendwis.supabase.co',
        SUPABASE_ANON_KEY: 'shared-secret-token',
        SUPABASE_SERVICE_ROLE_KEY: 'shared-secret-token',
      }),
    ).toBeNull();

    const validPublic = createSupabaseAuthClient({
      SUPABASE_URL: 'https://rrbnbvywoaydeqendwis.supabase.co',
      SUPABASE_ANON_KEY: 'sb_publishable_valid_anon_key',
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_different_server_key',
    });
    expect(validPublic).not.toBeNull();
  });
});
