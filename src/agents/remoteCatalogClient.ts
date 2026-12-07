import {
  type AuthUser,
  type DocumentType,
  type NotificationPreferencesRecord,
  OpportunitySchema,
  type Opportunity,
  type OpportunityCategory,
} from '../domain/schemas';
import { apiUrl, isHtmlContentType, safeParseJsonResponse } from '../config/api';
import { scrubFreeTextPii } from '../engine/privacyGate';
import {
  getBrowserSupabaseClient,
  setRuntimePublicSupabaseConfig,
  subscribeBrowserAuthStateChanges,
  syncBrowserSupabaseSession,
  type PublicSupabaseConfig,
} from '../lib/supabaseBrowser';
import type { DeadlineFilter } from './discoveryAgent';

export interface RemoteDiscoveryMatch {
  opportunity: Opportunity;
  matchScore: number;
  matchReasons: string[];
}

export interface RemoteDiscoveryResponse {
  available: boolean;
  traceId?: string;
  executionMode?: 'deterministic_local' | 'ai_model' | 'degraded_deterministic';
  appliedFilters?: {
    keywords: string[];
    categories: string[];
    regionCode: string | null;
    deadlineFilter: string;
  };
  results: RemoteDiscoveryMatch[];
  emptyStateGuidance?: {
    message: string;
    suggestedRelaxations: string[];
  };
}

export async function fetchVerifiedCatalogFromBackend(
  limit = 1000,
): Promise<{ available: boolean; items: Opportunity[]; error?: string }> {
  try {
    const res = await fetch(apiUrl(`/api/v1/opportunities?limit=${limit}`), {
      method: 'GET',
      headers: { accept: 'application/json' },
    });
    if (!res.ok || isHtmlContentType(res)) {
      return {
        available: false,
        items: [],
        error: isHtmlContentType(res)
          ? 'API returned HTML instead of JSON.'
          : `HTTP ${res.status}`,
      };
    }
    const body = await safeParseJsonResponse<{ items?: unknown[] }>(res);
    const validated: Opportunity[] = [];
    for (const raw of Array.isArray(body.items) ? body.items : []) {
      const parsed = OpportunitySchema.safeParse(raw);
      if (parsed.success && !parsed.data.isSampleFixture) {
        validated.push(parsed.data);
      }
    }
    return { available: true, items: validated };
  } catch (err) {
    return {
      available: false,
      items: [],
      error: err instanceof Error ? err.message : 'Backend unreachable',
    };
  }
}

/**
 * Queries the backend ANANTA CORE OpportunityDiscoveryAgent endpoint using a scrubbed,
 * PII-minimized payload. Never sends raw ProfileAttribute values or OPFS document data.
 */
export async function queryRemoteDiscovery(input: {
  query: string;
  category: OpportunityCategory | 'all';
  regionCode: string;
  targetRoles: string[];
  deadlineFilter: DeadlineFilter;
  aiConsentGranted?: boolean;
  sector?: 'all' | 'government' | 'private' | 'nonprofit';
  gender?: 'all' | 'female' | 'male' | 'other';
  socialCategory?: string;
  courseType?: string;
  educationLevel?: string;
  maxFamilyIncomeInr?: number | null;
  minAwardAmountInr?: number | null;
}): Promise<RemoteDiscoveryResponse> {
  const { cleaned } = scrubFreeTextPii(input.query);
  try {
    const res = await fetch(apiUrl('/api/v1/discovery/query'), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        scrubbedQuery: cleaned,
        regionCode: input.regionCode === 'all' ? undefined : input.regionCode,
        categories: input.category === 'all' ? undefined : [input.category],
        targetRoles: input.targetRoles.length > 0 ? input.targetRoles : undefined,
        sector: input.sector && input.sector !== 'all' ? input.sector : undefined,
        gender: input.gender && input.gender !== 'all' ? input.gender : undefined,
        socialCategory:
          input.socialCategory && input.socialCategory !== 'all'
            ? input.socialCategory
            : undefined,
        courseType:
          input.courseType && input.courseType !== 'all' ? input.courseType : undefined,
        educationLevel:
          input.educationLevel && input.educationLevel !== 'all'
            ? input.educationLevel
            : undefined,
        maxFamilyIncomeInr: input.maxFamilyIncomeInr ?? undefined,
        minAwardAmountInr: input.minAwardAmountInr ?? undefined,
        deadlineFilter: input.deadlineFilter,
        includePendingVerification: true,
        includeExpired: input.deadlineFilter === 'closed',
        aiConsentGranted: Boolean(input.aiConsentGranted),
      }),
    });

    if (!res.ok || isHtmlContentType(res)) {
      return { available: false, results: [] };
    }

    const json = await safeParseJsonResponse<{
      traceId?: string;
      executionMode?: RemoteDiscoveryResponse['executionMode'];
      data?: {
        appliedFilters?: RemoteDiscoveryResponse['appliedFilters'];
        results?: Array<{
          opportunity: unknown;
          matchScore: number;
          matchReasons: string[];
        }>;
        emptyStateGuidance?: RemoteDiscoveryResponse['emptyStateGuidance'];
      };
    }>(res);

    const validatedResults: RemoteDiscoveryMatch[] = [];
    for (const row of json.data?.results ?? []) {
      const parsed = OpportunitySchema.safeParse(row.opportunity);
      if (parsed.success && !parsed.data.isSampleFixture) {
        validatedResults.push({
          opportunity: parsed.data,
          matchScore: Number(row.matchScore ?? 0),
          matchReasons: Array.isArray(row.matchReasons) ? row.matchReasons.map(String) : [],
        });
      }
    }

    return {
      available: true,
      traceId: json.traceId,
      executionMode: json.executionMode,
      appliedFilters: json.data?.appliedFilters,
      results: validatedResults,
      emptyStateGuidance: json.data?.emptyStateGuidance,
    };
  } catch {
    return { available: false, results: [] };
  }
}

export interface AuthSessionResponse {
  user: AuthUser;
  token: string;
  refreshToken?: string | null;
  expiresAt: string;
  authProvider?: 'supabase' | 'google' | 'local_test';
  emailVerified?: boolean;
  emailVerificationRequired?: boolean;
}

const AUTH_SESSION_STORAGE_KEY = 'ananta_auth_session_v1';

export interface PersistedAuthSession {
  user: AuthUser;
  token: string;
  refreshToken: string | null;
  expiresAt: string;
  authProvider?: 'supabase' | 'google' | 'local_test';
  emailVerified?: boolean;
}

interface AuthSessionHandlers {
  onRefreshed?: (session: AuthSessionResponse) => void;
  onExpired?: () => void;
}

let activeAuthHandlers: AuthSessionHandlers = {};

export function registerAuthSessionHandlers(handlers: AuthSessionHandlers): () => void {
  activeAuthHandlers = handlers;
  return () => {
    activeAuthHandlers = {};
  };
}

export function subscribeCrossTabAuthSync(callbacks: {
  onSessionSync: (session: PersistedAuthSession) => void;
  onSessionCleared: () => void;
}): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const onStorage = (evt: StorageEvent) => {
    if (evt.key !== AUTH_SESSION_STORAGE_KEY) return;
    if (!evt.newValue) {
      callbacks.onSessionCleared();
      return;
    }
    try {
      const parsed = JSON.parse(evt.newValue) as Partial<PersistedAuthSession>;
      if (parsed.token && parsed.user && parsed.expiresAt) {
        callbacks.onSessionSync({
          user: parsed.user,
          token: parsed.token,
          refreshToken: parsed.refreshToken ?? null,
          expiresAt: parsed.expiresAt,
          authProvider: parsed.authProvider,
          emailVerified: parsed.emailVerified,
        });
      }
    } catch {
      // Ignore malformed cross-tab storage payloads
    }
  };

  window.addEventListener('storage', onStorage);
  const unsubscribeSupabase = subscribeBrowserAuthStateChanges({
    onSignedOut: () => {
      clearPersistedAuthSession();
      callbacks.onSessionCleared();
    },
    onTokenRefreshed: (supaSession) => {
      const existing = loadPersistedAuthSession();
      if (!existing?.user) return;
      const refreshed: PersistedAuthSession = {
        ...existing,
        token: supaSession.access_token,
        refreshToken: supaSession.refresh_token ?? existing.refreshToken,
        expiresAt: supaSession.expires_at
          ? new Date(supaSession.expires_at * 1000).toISOString()
          : existing.expiresAt,
      };
      persistAuthSession(refreshed);
      callbacks.onSessionSync(refreshed);
    },
  });

  return () => {
    window.removeEventListener('storage', onStorage);
    unsubscribeSupabase();
  };
}

export function loadPersistedAuthSession(): PersistedAuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(AUTH_SESSION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedAuthSession>;
      if (parsed.token && parsed.user && parsed.expiresAt) {
        return {
          user: parsed.user,
          token: parsed.token,
          refreshToken: parsed.refreshToken ?? null,
          expiresAt: parsed.expiresAt,
          authProvider: parsed.authProvider,
          emailVerified: parsed.emailVerified,
        };
      }
    }
    const legacyToken = window.sessionStorage.getItem('ananta_auth_token');
    if (legacyToken) {
      return {
        user: null as unknown as AuthUser,
        token: legacyToken,
        refreshToken: window.sessionStorage.getItem('ananta_refresh_token'),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      };
    }
  } catch {
    // Ignore storage read errors in restricted modes
  }
  return null;
}

export function persistAuthSession(session: AuthSessionResponse | PersistedAuthSession): void {
  if (typeof window === 'undefined' || !session.token) return;
  const payload: PersistedAuthSession = {
    user: session.user,
    token: session.token,
    refreshToken: session.refreshToken ?? null,
    expiresAt: session.expiresAt,
    authProvider: session.authProvider,
    emailVerified: session.emailVerified,
  };
  try {
    window.localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(payload));
    window.sessionStorage.setItem('ananta_auth_token', payload.token);
    if (payload.refreshToken) {
      window.sessionStorage.setItem('ananta_refresh_token', payload.refreshToken);
    } else {
      window.sessionStorage.removeItem('ananta_refresh_token');
    }
    if (payload.authProvider === 'supabase' || payload.authProvider === 'google') {
      void syncBrowserSupabaseSession(payload.token, payload.refreshToken);
    }
  } catch {
    // Ignore storage write errors in private/restricted browsers
  }
}

export function clearPersistedAuthSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
    window.sessionStorage.removeItem('ananta_auth_token');
    window.sessionStorage.removeItem('ananta_refresh_token');
  } catch {
    // Ignore
  }
}

export async function authenticatedFetch(
  input: string,
  init: RequestInit = {},
  explicitToken?: string | null,
): Promise<Response> {
  const persisted = loadPersistedAuthSession();
  const token = explicitToken ?? persisted?.token ?? null;
  const headers = new Headers(init.headers ?? {});
  if (token && !headers.has('authorization')) {
    headers.set('authorization', `Bearer ${token}`);
  }

  const targetUrl = apiUrl(input);
  const res = await fetch(targetUrl, { ...init, headers });
  if (res.status !== 401 || !token) {
    return res;
  }

  const refreshToken = persisted?.refreshToken;
  if (refreshToken) {
    const refreshed = await refreshAuthSession(refreshToken);
    if (refreshed?.token) {
      persistAuthSession(refreshed);
      activeAuthHandlers.onRefreshed?.(refreshed);
      const retryHeaders = new Headers(init.headers ?? {});
      retryHeaders.set('authorization', `Bearer ${refreshed.token}`);
      return fetch(targetUrl, { ...init, headers: retryHeaders });
    }
  }

  clearPersistedAuthSession();
  activeAuthHandlers.onExpired?.();
  return res;
}

export async function registerAccount(input: {
  email: string;
  password: string;
  displayName: string;
  redirectTo?: string;
  acceptedTermsAndPrivacy?: boolean;
}): Promise<{ ok: true; data: AuthSessionResponse } | { ok: false; error: string }> {
  try {
    const res = await fetch(apiUrl('/api/v1/auth/register'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(input),
    });
    const body = (await res.json()) as Partial<AuthSessionResponse> & { message?: string };
    if (!res.ok || !body.user || !body.expiresAt || (!body.token && !body.emailVerificationRequired)) {
      return { ok: false, error: body.message ?? 'Registration failed.' };
    }
    return {
      ok: true,
      data: {
        user: body.user,
        token: body.token ?? '',
        refreshToken: body.refreshToken ?? null,
        expiresAt: body.expiresAt,
        authProvider: body.authProvider,
        emailVerified: body.emailVerified,
        emailVerificationRequired: body.emailVerificationRequired,
      },
    };
  } catch {
    return { ok: false, error: 'Backend server unreachable.' };
  }
}

export async function loginAccount(input: {
  email: string;
  password: string;
}): Promise<{ ok: true; data: AuthSessionResponse } | { ok: false; error: string }> {
  try {
    const res = await fetch(apiUrl('/api/v1/auth/login'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(input),
    });
    const body = (await res.json()) as Partial<AuthSessionResponse> & { message?: string };
    if (!res.ok || !body.user || !body.token || !body.expiresAt) {
      return { ok: false, error: body.message ?? 'Invalid credentials.' };
    }
    return {
      ok: true,
      data: {
        user: body.user,
        token: body.token,
        refreshToken: body.refreshToken ?? null,
        expiresAt: body.expiresAt,
        authProvider: body.authProvider,
        emailVerified: body.emailVerified,
      },
    };
  } catch {
    return { ok: false, error: 'Backend server unreachable.' };
  }
}

export async function fetchGoogleOAuthUrl(redirectTo?: string): Promise<{
  available: boolean;
  url: string | null;
  reason?: string;
}> {
  try {
    const q = redirectTo ? `?redirectTo=${encodeURIComponent(redirectTo)}` : '';
    const res = await fetch(apiUrl(`/api/v1/auth/google/url${q}`), {
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return { available: false, url: null, reason: 'Google OAuth endpoint unavailable.' };
    return (await res.json()) as { available: boolean; url: string | null; reason?: string };
  } catch {
    return { available: false, url: null, reason: 'Backend server unreachable.' };
  }
}

export async function exchangeGoogleOAuthSession(input: {
  code?: string;
  accessToken?: string;
  refreshToken?: string;
}): Promise<{ ok: true; data: AuthSessionResponse } | { ok: false; error: string }> {
  try {
    const res = await fetch(apiUrl('/api/v1/auth/google/exchange'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(input),
    });
    const body = (await res.json()) as Partial<AuthSessionResponse> & { message?: string };
    if (!res.ok || !body.user || !body.token || !body.expiresAt) {
      return { ok: false, error: body.message ?? 'Google sign-in exchange failed.' };
    }
    return {
      ok: true,
      data: {
        user: body.user,
        token: body.token,
        refreshToken: body.refreshToken ?? null,
        expiresAt: body.expiresAt,
        authProvider: 'google',
        emailVerified: true,
      },
    };
  } catch {
    return { ok: false, error: 'Backend server unreachable.' };
  }
}

export async function refreshAuthSession(refreshToken: string): Promise<AuthSessionResponse | null> {
  const trimmed = refreshToken.trim();
  if (!trimmed) return null;
  try {
    const res = await fetch(apiUrl('/api/v1/auth/refresh'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ refreshToken: trimmed }),
    });
    if (res.ok) {
      const body = (await res.json()) as Partial<AuthSessionResponse>;
      if (body.user && body.token && body.expiresAt) {
        return body as AuthSessionResponse;
      }
    }
  } catch {
    // Fall back to shared browser Supabase client refresh below
  }

  const browserClient = getBrowserSupabaseClient();
  if (!browserClient) return null;
  try {
    const { data, error } = await browserClient.auth.refreshSession({ refresh_token: trimmed });
    if (error || !data.session?.access_token) return null;
    const bridged = await exchangeGoogleOAuthSession({
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token ?? trimmed,
    });
    return bridged.ok ? bridged.data : null;
  } catch {
    return null;
  }
}

export interface GoogleAuthStatusResponse {
  configured: boolean;
  supabaseOAuthReady: boolean;
  primaryProvider: string;
  missing: string[];
  redirectValid: boolean;
  defaultRedirectUri?: string;
  allowedRedirectOrigins?: string[];
  publicClientConfig?: PublicSupabaseConfig | null;
  publicClientStatusReason?: string;
}

export async function fetchGoogleAuthStatus(): Promise<GoogleAuthStatusResponse | null> {
  try {
    const res = await fetch(apiUrl('/api/v1/auth/google/status'), {
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as GoogleAuthStatusResponse;
    if (body.publicClientConfig) {
      setRuntimePublicSupabaseConfig(body.publicClientConfig);
    }
    return body;
  } catch {
    return null;
  }
}

function resolveAuthorizedBrowserRedirect(
  requestedOrigin: string | undefined,
  status: GoogleAuthStatusResponse | null,
): string {
  const origin = requestedOrigin?.trim();
  if (origin) {
    try {
      const parsed = new URL(origin);
      const allowed = status?.allowedRedirectOrigins;
      if (!allowed || allowed.length === 0 || allowed.includes(parsed.origin)) {
        return parsed.origin;
      }
    } catch {
      // Fall back to configured default redirect
    }
  }
  if (status?.defaultRedirectUri) {
    try {
      const def = new URL(status.defaultRedirectUri);
      if (!def.pathname.includes('/api/v1/auth/google/callback')) {
        return status.defaultRedirectUri;
      }
    } catch {
      // Ignore malformed default URI
    }
  }
  return origin || 'http://localhost:5173';
}

/**
 * Initiates Google OAuth PKCE sign-in using the single shared browser Supabase
 * client so the PKCE `code_verifier` persists in `localStorage` across redirects.
 * Falls back cleanly to `/api/v1/auth/google/url` if browser Supabase config is absent.
 */
export async function startGoogleOAuthFlow(redirectTo?: string): Promise<{
  available: boolean;
  url: string | null;
  reason?: string;
}> {
  const status = await fetchGoogleAuthStatus();
  const targetRedirect = resolveAuthorizedBrowserRedirect(redirectTo, status);
  const browserClient = getBrowserSupabaseClient(status?.publicClientConfig ?? null);

  if (browserClient) {
    const { data, error } = await browserClient.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: targetRedirect,
        skipBrowserRedirect: true,
        queryParams: { access_type: 'offline', prompt: 'consent' },
      },
    });
    if (error || !data?.url) {
      return {
        available: false,
        url: null,
        reason: error?.message ?? 'Supabase Google OAuth initiation failed.',
      };
    }
    return { available: true, url: data.url };
  }

  if (status?.publicClientStatusReason === 'SERVICE_ROLE_KEY_IN_ANON_ENV') {
    return {
      available: false,
      url: null,
      reason:
        'Google PKCE OAuth cannot start: server SUPABASE_ANON_KEY contains a service-role/secret key instead of the public publishable anon key.',
    };
  }
  if (status?.publicClientStatusReason === 'ANON_KEY_MISSING') {
    return {
      available: false,
      url: null,
      reason:
        'Google PKCE OAuth requires VITE_SUPABASE_ANON_KEY (or backend SUPABASE_ANON_KEY) so the browser PKCE verifier persists cleanly across redirects.',
    };
  }

  return fetchGoogleOAuthUrl(targetRedirect);
}

export type BrowserOAuthCallbackOutcome =
  | { status: 'none' }
  | { status: 'error'; error: string }
  | { status: 'success'; data: AuthSessionResponse };

const completedOAuthCallbackKeys = new Set<string>();
const inFlightOAuthCallbackMap = new Map<string, Promise<BrowserOAuthCallbackOutcome>>();

export function resetOAuthCallbackTrackingForTest(): void {
  completedOAuthCallbackKeys.clear();
  inFlightOAuthCallbackMap.clear();
}

function cleanOAuthCallbackUrl(targetHash: '#/dashboard' | '#/discover'): void {
  if (typeof window === 'undefined') return;
  try {
    const cleanPath =
      window.location.pathname === '/auth/callback' ? '/' : window.location.pathname || '/';
    window.history.replaceState({}, document.title, `${cleanPath}${targetHash}`);
  } catch {
    // Ignore history cleanup errors in non-browser harnesses
  }
}

export function hasPendingOAuthCallbackInUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const searchParams = new URLSearchParams(window.location.search);
  if (searchParams.has('code') || searchParams.has('error')) return true;
  const hashRaw = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
  return hashRaw.includes('access_token=') || hashRaw.includes('error=');
}

/**
 * Processes an incoming Google OAuth PKCE (`?code=`) or implicit (`#access_token=`)
 * redirect callback once per callback payload, safely deduplicating React 19 Strict Mode
 * double mounts and reusing the singleton browser Supabase client.
 */
export async function completeGoogleOAuthRedirectCallback(): Promise<BrowserOAuthCallbackOutcome> {
  if (typeof window === 'undefined') return { status: 'none' };

  const searchParams = new URLSearchParams(window.location.search);
  const hashRaw = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
  const hashLooksLikeOAuth = hashRaw.includes('access_token=') || hashRaw.includes('error=');
  const hashParams = hashLooksLikeOAuth ? new URLSearchParams(hashRaw) : null;

  const oauthError = searchParams.get('error') ?? hashParams?.get('error');
  const oauthErrorDescription =
    searchParams.get('error_description') ?? hashParams?.get('error_description');

  if (oauthError) {
    const readableError = oauthErrorDescription
      ? decodeURIComponent(oauthErrorDescription.replace(/\+/g, ' '))
      : oauthError === 'access_denied'
        ? 'Google sign-in was cancelled before granting authorization.'
        : `Google OAuth sign-in failed (${oauthError}).`;
    cleanOAuthCallbackUrl('#/discover');
    return { status: 'error', error: readableError };
  }

  const code = searchParams.get('code')?.trim() || undefined;
  const accessToken = hashParams?.get('access_token')?.trim() || undefined;
  const refreshToken = hashParams?.get('refresh_token')?.trim() || undefined;

  if (!code && !accessToken) {
    return { status: 'none' };
  }

  const cbKey = code ? `code:${code}` : `token:${accessToken!.slice(0, 32)}`;
  if (completedOAuthCallbackKeys.has(cbKey)) {
    cleanOAuthCallbackUrl('#/dashboard');
    return { status: 'none' };
  }

  const existingPromise = inFlightOAuthCallbackMap.get(cbKey);
  if (existingPromise) {
    return existingPromise;
  }

  const runPromise: Promise<BrowserOAuthCallbackOutcome> = (async () => {
    try {
      if (code) {
        let browserClient = getBrowserSupabaseClient();
        if (!browserClient) {
          const status = await fetchGoogleAuthStatus();
          browserClient = getBrowserSupabaseClient(status?.publicClientConfig ?? null);
        }

        if (browserClient) {
          if (typeof browserClient.auth.initialize === 'function') {
            const initOut = await browserClient.auth.initialize();
            if (initOut?.error) {
              cleanOAuthCallbackUrl('#/discover');
              return {
                status: 'error',
                error: `OAUTH_CODE_EXCHANGE_FAILED: ${initOut.error.message}`,
              };
            }
          }

          const { data: sessionData, error: sessionErr } = await browserClient.auth.getSession();
          if (sessionErr) {
            cleanOAuthCallbackUrl('#/discover');
            return {
              status: 'error',
              error: `OAUTH_CODE_EXCHANGE_FAILED: ${sessionErr.message}`,
            };
          }

          let activeSession = sessionData.session;
          if (!activeSession) {
            const { data: exchanged, error: exchangeErr } =
              await browserClient.auth.exchangeCodeForSession(code);
            if (exchangeErr || !exchanged.session?.access_token) {
              cleanOAuthCallbackUrl('#/discover');
              return {
                status: 'error',
                error: `OAUTH_CODE_EXCHANGE_FAILED: ${exchangeErr?.message ?? 'Invalid authorization code.'}`,
              };
            }
            activeSession = exchanged.session;
          }

          const exchangedBackend = await exchangeGoogleOAuthSession({
            accessToken: activeSession.access_token,
            refreshToken: activeSession.refresh_token ?? undefined,
          });
          if (exchangedBackend.ok) {
            cleanOAuthCallbackUrl('#/dashboard');
            return { status: 'success', data: exchangedBackend.data };
          }
          cleanOAuthCallbackUrl('#/discover');
          return { status: 'error', error: exchangedBackend.error };
        }
      }

      const fallbackRes = await exchangeGoogleOAuthSession({ code, accessToken, refreshToken });
      if (fallbackRes.ok) {
        cleanOAuthCallbackUrl('#/dashboard');
        return { status: 'success', data: fallbackRes.data };
      }
      cleanOAuthCallbackUrl('#/discover');
      return { status: 'error', error: fallbackRes.error };
    } catch (err) {
      cleanOAuthCallbackUrl('#/discover');
      return {
        status: 'error',
        error:
          err instanceof Error
            ? err.message
            : 'Unable to complete Google OAuth verification. Please try again.',
      };
    } finally {
      completedOAuthCallbackKeys.add(cbKey);
      inFlightOAuthCallbackMap.delete(cbKey);
    }
  })();

  inFlightOAuthCallbackMap.set(cbKey, runPromise);
  return runPromise;
}

export async function logoutAccount(token: string | null): Promise<void> {
  if (token) {
    try {
      await fetch(apiUrl('/api/v1/auth/logout'), {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
      });
    } catch {
      // Ignore offline logout failure; local session still cleared
    }
  }
  const browserClient = getBrowserSupabaseClient();
  if (browserClient) {
    try {
      await browserClient.auth.signOut({ scope: 'local' });
    } catch {
      // Ignore Supabase local sign-out cleanup errors
    }
  }
}

export async function logoutAllSessions(token: string | null): Promise<{ ok: boolean; error?: string }> {
  if (!token) return { ok: false, error: 'Not signed in.' };
  try {
    const res = await authenticatedFetch('/api/v1/auth/logout-all', { method: 'POST' }, token);
    if (!res.ok) {
      return { ok: false, error: 'Unable to revoke all sessions remotely.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Backend server unreachable.' };
  }
}

export async function deleteAccountSession(
  token: string | null,
  confirmPhrase: string,
): Promise<{ ok: boolean; deleted?: boolean; error?: string }> {
  if (!token) return { ok: false, error: 'Authentication required to delete account.' };
  try {
    const res = await authenticatedFetch(
      '/api/v1/auth/account',
      {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ confirmPhrase }),
      },
      token,
    );
    const body = (await res.json().catch(() => ({}))) as { deleted?: boolean; message?: string };
    if (!res.ok || !body.deleted) {
      return { ok: false, error: body.message ?? 'Account deletion failed.' };
    }
    clearPersistedAuthSession();
    return { ok: true, deleted: true };
  } catch {
    return { ok: false, error: 'Backend server unreachable.' };
  }
}

export interface RemoteNotificationDTO {
  notificationId: string;
  notificationType:
    | 'deadline_alert'
    | 'opening_soon'
    | 'new_match'
    | 'missing_document'
    | 'application_status'
    | 'saved_reminder'
    | 'profile_completion'
    | 'official_scheme_update'
    | 'checklist_reminder'
    | 'system';
  title: string;
  message: string;
  opportunityId: string | null;
  actionUrl: string | null;
  priority?: 'urgent' | 'high' | 'normal' | 'low';
  channel?: 'in_app' | 'email' | 'push';
  timezone?: string;
  isRead: boolean;
  createdAt: string;
}

export async function fetchBackendNotifications(input: {
  syncSubjectId: string;
  token?: string | null;
}): Promise<{
  available: boolean;
  items: RemoteNotificationDTO[];
  emailConfigured: boolean;
  preferences?: Omit<NotificationPreferencesRecord, 'id' | 'updatedAt'>;
}> {
  try {
    const headers: Record<string, string> = { accept: 'application/json' };
    const res = await authenticatedFetch(
      `/api/v1/notifications?syncSubjectId=${encodeURIComponent(input.syncSubjectId)}`,
      { method: 'GET', headers },
      input.token,
    );
    if (!res.ok) return { available: false, items: [], emailConfigured: false };
    const json = (await res.json()) as {
      items?: RemoteNotificationDTO[];
      emailConfigured?: boolean;
      preferences?: Omit<NotificationPreferencesRecord, 'id' | 'updatedAt'>;
    };
    return {
      available: true,
      items: json.items ?? [],
      emailConfigured: Boolean(json.emailConfigured),
      preferences: json.preferences,
    };
  } catch {
    return { available: false, items: [], emailConfigured: false };
  }
}

export async function saveBackendNotificationPreferences(input: {
  syncSubjectId: string;
  token?: string | null;
  preferences: Omit<NotificationPreferencesRecord, 'id' | 'updatedAt'>;
}): Promise<boolean> {
  try {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json',
    };
    const res = await authenticatedFetch(
      '/api/v1/notifications/preferences',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          syncSubjectId: input.syncSubjectId,
          preferences: input.preferences,
        }),
      },
      input.token,
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function markBackendNotificationRead(input: {
  notificationId: string;
  syncSubjectId: string;
  token?: string | null;
}): Promise<void> {
  try {
    const headers: Record<string, string> = { accept: 'application/json' };
    await authenticatedFetch(
      `/api/v1/notifications/${encodeURIComponent(input.notificationId)}/read?syncSubjectId=${encodeURIComponent(input.syncSubjectId)}`,
      { method: 'POST', headers },
      input.token,
    );
  } catch {
    // Ignore offline read update
  }
}

export interface GuidedProfileQuestion {
  key: string;
  label: string;
  question: string;
  valueType: 'number' | 'string' | 'boolean';
  options?: string[];
  placeholder: string;
}

export interface AssistantChatReply {
  available: boolean;
  traceId?: string;
  durationMs?: number;
  sessionId?: string | null;
  reply: string;
  extractedSignals?: Record<string, string | number | boolean>;
  guidedQuestions?: GuidedProfileQuestion[];
  matchedOpportunities: Array<{
    opportunity: Opportunity;
    eligibilityStatus:
      | 'eligible'
      | 'possibly_eligible'
      | 'more_information_required'
      | 'not_eligible';
    eligibilityLabel?: string;
    eligibilityReasons: string[];
    missingProfileFields: string[];
    missingDocumentTypes: string[];
    recommendationScore?: number;
  }>;
  missingProfilePromptFields: string[];
  citations: string[];
  geminiUsed?: boolean;
  geminiModel?: string;
}

export async function sendAssistantChatTurn(input: {
  message: string;
  language: 'en' | 'ta';
  persistHistory: boolean;
  aiConsentGranted: boolean;
  sessionId?: string;
  activeOpportunityId?: string;
  syncSubjectId?: string;
  token?: string | null;
  scrubbedProfileSummary?: {
    educationLevel?: string;
    courseType?: string;
    regionCode?: string;
    gender?: string;
    socialCategory?: string;
    annualHouseholdIncomeInr?: number;
    academicScorePercent?: number;
    hasDisabilityCertificate?: boolean;
    isOrphanOrDefenseWard?: boolean;
    attendedGovtSchool?: boolean;
    availableDocTypes?: DocumentType[];
  };
}): Promise<AssistantChatReply> {
  const { cleaned } = scrubFreeTextPii(input.message);
  try {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json',
    };
    if (input.token) headers.authorization = `Bearer ${input.token}`;
    if (input.syncSubjectId) headers['x-sync-subject-id'] = input.syncSubjectId;

    const res = await fetch(apiUrl('/api/v1/assistant/chat'), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message: cleaned,
        language: input.language,
        sessionId: input.sessionId,
        activeOpportunityId: input.activeOpportunityId,
        persistHistory: input.persistHistory,
        aiConsentGranted: input.aiConsentGranted,
        scrubbedProfileSummary: input.scrubbedProfileSummary,
      }),
    });
    if (!res.ok) {
      return {
        available: false,
        reply: '',
        matchedOpportunities: [],
        missingProfilePromptFields: [],
        citations: [],
      };
    }
    const json = (await res.json()) as Omit<AssistantChatReply, 'available'>;
    return {
      available: true,
      ...json,
    };
  } catch {
    return {
      available: false,
      reply: '',
      matchedOpportunities: [],
      missingProfilePromptFields: [],
      citations: [],
    };
  }
}

export interface EnterpriseIntelligenceOverviewDTO {
  totals: {
    totalOpportunities: number;
    verifiedOpportunities: number;
    activeOpportunities: number;
    upcomingOpportunities: number;
    pendingVerification: number;
    expiredOpportunities: number;
    incompleteOpportunities: number;
    upcomingDeadlinesCount: number;
    officialSourcesCount: number;
    governmentSourcesCount: number;
    historicalCsvRows: number;
    educationStatisticsRows: number;
    datasetImportsCount: number;
    duplicateRecordsDetected: number;
    openQualityIssues: number;
  };
  lastSynchronization: string | null;
  sources: Array<{
    sourceId: string;
    organisationName: string;
    officialUrl: string;
    sourceCategory: string;
    accessMethod: string;
    reliabilityStatus: string;
    lastSuccessfulSync: string | null;
    consecutiveFailures: number;
    lastErrorDetails: string | null;
  }>;
  datasetImports: Array<{
    importId: string;
    fileName: string;
    fileHash: string;
    detectedSchemaType: string;
    classification: string;
    status: string;
    detectedColumns: string[];
    totalRows: number;
    insertedRows: number;
    updatedRows: number;
    duplicateRows: number;
    historicalStatRows: number;
    incompleteRows: number;
    quarantinedRows: number;
    notes: string;
    importedAt: string;
  }>;
  historicalStatisticsSummary: Array<{
    datasetName: string;
    fileName: string;
    metricCategory: string;
    recordCount: number;
    academicYears: string[];
    totalBeneficiaries: number;
    totalAmountValue: number;
    amountUnit: string;
  }>;
  historicalSampleRecords: Array<{
    recordId: string;
    datasetName: string;
    stateName: string | null;
    districtName: string | null;
    academicYear: string | null;
    levelOrScheme: string;
    beneficiariesCount: number | null;
    amountValue: number | null;
    amountUnit: string | null;
    isSummaryRow: boolean;
  }>;
  qualityIssues: Array<{
    issueId: string;
    entityType: string;
    entityId: string;
    severity: string;
    issueCode: string;
    description: string;
    detectedAt: string;
  }>;
}

export async function fetchEnterpriseIntelligenceOverview(): Promise<{
  available: boolean;
  data: EnterpriseIntelligenceOverviewDTO | null;
}> {
  try {
    const res = await fetch(apiUrl('/api/v1/intelligence/overview'), {
      headers: { accept: 'application/json' },
    });
    if (!res.ok || isHtmlContentType(res)) return { available: false, data: null };
    return { available: true, data: await safeParseJsonResponse<EnterpriseIntelligenceOverviewDTO>(res) };
  } catch {
    return { available: false, data: null };
  }
}

export async function fetchRecentOpportunityChanges(): Promise<
  Array<{
    change_id: string;
    opportunity_id: string;
    change_type: string;
    field_name: string;
    previous_value: string | null;
    new_value: string | null;
    detected_by: string;
    detected_at: string;
  }>
> {
  try {
    const res = await fetch(apiUrl('/api/v1/intelligence/changes'), {
      headers: { accept: 'application/json' },
    });
    if (!res.ok || isHtmlContentType(res)) return [];
    const json = (await res.json()) as {
      changes?: Array<{
        change_id: string;
        opportunity_id: string;
        change_type: string;
        field_name: string;
        previous_value: string | null;
        new_value: string | null;
        detected_by: string;
        detected_at: string;
      }>;
    };
    return json.changes ?? [];
  } catch {
    return [];
  }
}

export async function fetchDuplicateClusters(): Promise<
  Array<{
    normalizedKey: string;
    similarityScore: number;
    items: Array<{ id: string; title: string; provider: string; regionCode: string; verificationStatus: string }>;
  }>
> {
  try {
    const res = await fetch(apiUrl('/api/v1/intelligence/duplicates'), {
      headers: { accept: 'application/json' },
    });
    if (!res.ok || isHtmlContentType(res)) return [];
    const json = (await res.json()) as {
      clusters?: Array<{
        normalizedKey: string;
        similarityScore: number;
        items: Array<{ id: string; title: string; provider: string; regionCode: string; verificationStatus: string }>;
      }>;
    };
    return json.clusters ?? [];
  } catch {
    return [];
  }
}

export async function requestPasswordResetAccount(email: string): Promise<{
  ok: boolean;
  error?: string;
  resetTokenPreview?: string;
}> {
  try {
    const res = await fetch(apiUrl('/api/v1/auth/request-reset'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ email: email.trim() }),
    });
    const json = (await res.json()) as {
      accepted?: boolean;
      resetTokenPreview?: string;
      message?: string;
    };
    if (!res.ok) {
      return { ok: false, error: json.message ?? 'Unable to request password reset.' };
    }
    return { ok: true, resetTokenPreview: json.resetTokenPreview };
  } catch {
    return { ok: false, error: 'Backend server unreachable.' };
  }
}

export async function resetPasswordWithTokenAccount(input: {
  email: string;
  resetToken: string;
  newPassword: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(apiUrl('/api/v1/auth/reset-password'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(input),
    });
    const json = (await res.json()) as { reset?: boolean; message?: string; error?: string };
    if (!res.ok || !json.reset) {
      return { ok: false, error: json.message ?? json.error ?? 'Invalid or expired reset token.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Backend server unreachable.' };
  }
}

export type DocumentReadinessStatus = 'ready' | 'in_progress' | 'not_started' | 'not_applicable';

export interface StudentOnboardingProfileDTO {
  fullName: string | null;
  email: string | null;
  contactPhone: string | null;
  preferredLanguage: 'en' | 'ta' | 'hi';
  dateOfBirth: string | null;
  age: number | null;
  stateCode: string | null;
  domicileState: string | null;
  district: string | null;
  annualHouseholdIncomeInr: number | null;
  familyIncomeRange: string | null;
  familyCircumstances: string[];
  educationLevel: string | null;
  courseType: string | null;
  courseName: string | null;
  academicYear: string | null;
  boardOrUniversity: string | null;
  institutionName: string | null;
  socialCategory: string | null;
  eligibilityCategories: string[];
  scholarshipInterests: string[];
  documentReadiness: Record<string, DocumentReadinessStatus>;
  gender: string | null;
  academicScorePercent: number | null;
  disabilityStatus: boolean | null;
  disabilityPercent: number | null;
  disabilityType: string | null;
  consentGranted: boolean;
  dataProcessingConsent: boolean;
  aiAssistanceConsent: boolean;
  documentProcessingConsent: boolean;
  isMinor: boolean;
  guardianConsentGranted: boolean;
  guardianConsentAt: string | null;
  guardianRelation: 'parent' | 'legal_guardian' | 'institution_warden' | null;
  guardianOccupation: string | null;
  familyMembersCount: number | null;
  profileCompletionPercent: number;
  onboardingStep: number;
  onboardingCompleted: boolean;
  updatedAt: string;
}

export async function fetchStudentOnboardingProfile(input: {
  syncSubjectId: string;
  token?: string | null;
}): Promise<StudentOnboardingProfileDTO | null> {
  try {
    const res = await authenticatedFetch(
      `/api/v1/student/profile?syncSubjectId=${encodeURIComponent(input.syncSubjectId)}`,
      { headers: { accept: 'application/json' } },
      input.token,
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { profile?: StudentOnboardingProfileDTO | null };
    return json.profile ?? null;
  } catch {
    return null;
  }
}

export async function saveStudentOnboardingStep(input: {
  syncSubjectId: string;
  token?: string | null;
  step: number;
  markComplete?: boolean;
  consentGranted: boolean;
  dataProcessingConsent?: boolean;
  aiAssistanceConsent?: boolean;
  documentProcessingConsent?: boolean;
  guardianConsentGranted?: boolean;
  guardianRelation?: 'parent' | 'legal_guardian' | 'institution_warden' | null;
  guardianOccupation?: string | null;
  familyMembersCount?: number | null;
  fullName?: string | null;
  email?: string | null;
  contactPhone?: string | null;
  preferredLanguage?: 'en' | 'ta' | 'hi';
  dateOfBirth?: string | null;
  age?: number | null;
  stateCode?: string | null;
  domicileState?: string | null;
  district?: string | null;
  educationLevel?: string | null;
  courseType?: string | null;
  courseName?: string | null;
  academicYear?: string | null;
  boardOrUniversity?: string | null;
  institutionName?: string | null;
  academicScorePercent?: number | null;
  annualHouseholdIncomeInr?: number | null;
  familyIncomeRange?: string | null;
  familyCircumstances?: string[];
  socialCategory?: string | null;
  eligibilityCategories?: string[];
  scholarshipInterests?: string[];
  documentReadiness?: Record<string, DocumentReadinessStatus>;
  gender?: string | null;
  disabilityStatus?: boolean | null;
  disabilityPercent?: number | null;
  disabilityType?: string | null;
}): Promise<{
  ok: boolean;
  requiresAuth?: boolean;
  profileCompletionPercent?: number;
  onboardingCompleted?: boolean;
  isMinor?: boolean;
  error?: string;
}> {
  try {
    const res = await authenticatedFetch(
      '/api/v1/student/onboarding',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(input),
      },
      input.token,
    );
    const json = (await res.json().catch(() => ({}))) as {
      message?: string;
      profileCompletionPercent?: number;
      onboardingCompleted?: boolean;
      isMinor?: boolean;
    };
    if (!res.ok) {
      return {
        ok: false,
        requiresAuth: res.status === 401,
        error: json.message ?? 'Onboarding sync failed.',
      };
    }
    return {
      ok: true,
      profileCompletionPercent: json.profileCompletionPercent,
      onboardingCompleted: json.onboardingCompleted,
      isMinor: json.isMinor,
    };
  } catch {
    return { ok: false, error: 'Backend offline; saved locally in encrypted Vault.' };
  }
}

export interface StudentRecommendationDTO {
  opportunityId: string;
  title: string;
  provider: string;
  category: string;
  sector: string;
  benefitSummary: string;
  officialApplicationUrl: string;
  eligibilityStatus: 'eligible' | 'possibly_eligible' | 'more_information_required' | 'not_eligible';
  eligibilityLabel: string;
  whyQualifies?: string;
  eligibilityReasons: string[];
  satisfiedConditions?: string[];
  unmetConditions?: string[];
  unverifiedConditions?: string[];
  missingProfileFields: string[];
  missingDocumentTypes: string[];
  missingDocuments?: Array<{ docType: string; label: string; mandatory: boolean }>;
  applicationPeriodStatus?: string;
  officialSource?: {
    provider?: string;
    sourceUrl?: string;
    applicationUrl?: string;
    notificationUrl?: string | null;
    ruleCitation?: string | null;
  };
  score: number;
}

export interface SavedEligibilityAssessmentDTO {
  assessmentId: string;
  syncSubjectId: string;
  opportunityId: string;
  title: string;
  provider: string;
  category: string;
  regionCode: string;
  benefitSummary: string;
  eligibilityStatus: 'eligible' | 'possibly_eligible' | 'more_information_required' | 'not_eligible';
  eligibilityLabel: string;
  whyQualifies: string;
  satisfiedConditions: string[];
  unmetConditions: string[];
  unverifiedConditions: string[];
  missingFields: string[];
  missingDocuments: Array<{ docType: string; label: string; mandatory: boolean }>;
  applicationPeriodStatus: string;
  officialSource: Record<string, unknown>;
  officialApplicationUrl: string | null;
  explanationText: string | null;
  reassessmentReason: string | null;
  matchScore: number;
  assessedAt: string;
}

export interface EligibilityMatchHistoryDTO {
  historyId: string;
  opportunityId: string;
  title: string;
  provider: string;
  previousStatus: string | null;
  newStatus: 'eligible' | 'possibly_eligible' | 'more_information_required' | 'not_eligible';
  triggerEvent: string;
  satisfiedConditions: string[];
  unmetConditions: string[];
  unverifiedConditions: string[];
  missingDocuments: Array<{ docType: string; label: string; mandatory: boolean }>;
  applicationPeriodStatus: string;
  assessedAt: string;
}

export async function fetchStudentRecommendations(input: {
  syncSubjectId: string;
  token?: string | null;
}): Promise<{
  available: boolean;
  onboardingRequired: boolean;
  onboardingCompleted: boolean;
  onboardingStep: number;
  profileCompletionPercent: number;
  eligibleCount: number;
  possiblyEligibleCount: number;
  moreInfoRequiredCount?: number;
  notEligibleCount?: number;
  recommendations: StudentRecommendationDTO[];
}> {
  try {
    const res = await authenticatedFetch(
      `/api/v1/student/recommendations?syncSubjectId=${encodeURIComponent(input.syncSubjectId)}`,
      { headers: { accept: 'application/json' } },
      input.token,
    );
    if (!res.ok) {
      return {
        available: false,
        onboardingRequired: false,
        onboardingCompleted: false,
        onboardingStep: 1,
        profileCompletionPercent: 0,
        eligibleCount: 0,
        possiblyEligibleCount: 0,
        recommendations: [],
      };
    }
    const body = (await res.json()) as {
      onboardingRequired: boolean;
      onboardingCompleted: boolean;
      onboardingStep: number;
      profileCompletionPercent: number;
      eligibleCount: number;
      possiblyEligibleCount: number;
      moreInfoRequiredCount?: number;
      notEligibleCount?: number;
      recommendations: StudentRecommendationDTO[];
    };
    return { available: true, ...body };
  } catch {
    return {
      available: false,
      onboardingRequired: false,
      onboardingCompleted: false,
      onboardingStep: 1,
      profileCompletionPercent: 0,
      eligibleCount: 0,
      possiblyEligibleCount: 0,
      recommendations: [],
    };
  }
}

export async function evaluateStudentEligibility(input: {
  syncSubjectId: string;
  token?: string | null;
  opportunityId?: string;
}): Promise<{
  ok: boolean;
  assessedCount?: number;
  historyRecordedCount?: number;
  counts?: Record<'eligible' | 'possibly_eligible' | 'more_information_required' | 'not_eligible', number>;
}> {
  try {
    const res = await authenticatedFetch(
      `/api/v1/eligibility/evaluate?syncSubjectId=${encodeURIComponent(input.syncSubjectId)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          ...(input.opportunityId ? { opportunityId: input.opportunityId } : {}),
          recordHistory: true,
        }),
      },
      input.token,
    );
    if (!res.ok) return { ok: false };
    const json = (await res.json()) as {
      assessedCount: number;
      historyRecordedCount: number;
      counts: Record<'eligible' | 'possibly_eligible' | 'more_information_required' | 'not_eligible', number>;
    };
    return { ok: true, ...json };
  } catch {
    return { ok: false };
  }
}

export async function fetchSavedEligibilityAssessments(input: {
  syncSubjectId: string;
  token?: string | null;
  status?: 'eligible' | 'possibly_eligible' | 'more_information_required' | 'not_eligible';
  limit?: number;
}): Promise<{
  available: boolean;
  items: SavedEligibilityAssessmentDTO[];
  counts: Record<'eligible' | 'possibly_eligible' | 'more_information_required' | 'not_eligible', number>;
}> {
  const emptyCounts = {
    eligible: 0,
    possibly_eligible: 0,
    more_information_required: 0,
    not_eligible: 0,
  };
  try {
    const qs = new URLSearchParams({ syncSubjectId: input.syncSubjectId });
    if (input.status) qs.set('status', input.status);
    if (input.limit) qs.set('limit', String(input.limit));
    const res = await authenticatedFetch(
      `/api/v1/eligibility/assessments?${qs.toString()}`,
      { headers: { accept: 'application/json' } },
      input.token,
    );
    if (!res.ok) return { available: false, items: [], counts: emptyCounts };
    const body = (await res.json()) as {
      items: SavedEligibilityAssessmentDTO[];
      counts: Record<'eligible' | 'possibly_eligible' | 'more_information_required' | 'not_eligible', number>;
    };
    return { available: true, ...body };
  } catch {
    return { available: false, items: [], counts: emptyCounts };
  }
}

export async function fetchEligibilityMatchHistory(input: {
  syncSubjectId: string;
  token?: string | null;
  opportunityId?: string;
}): Promise<{ available: boolean; history: EligibilityMatchHistoryDTO[] }> {
  try {
    const qs = new URLSearchParams({ syncSubjectId: input.syncSubjectId });
    if (input.opportunityId) qs.set('opportunityId', input.opportunityId);
    const res = await authenticatedFetch(
      `/api/v1/eligibility/history?${qs.toString()}`,
      { headers: { accept: 'application/json' } },
      input.token,
    );
    if (!res.ok) return { available: false, history: [] };
    const body = (await res.json()) as { history: EligibilityMatchHistoryDTO[] };
    return { available: true, history: body.history ?? [] };
  } catch {
    return { available: false, history: [] };
  }
}

export async function extractDocumentMetadataRemote(input: {
  fileName: string;
  mimeType: string;
  base64Content: string;
  consentGranted: boolean;
  docTypeHint?: string;
}): Promise<{
  ok: boolean;
  error?: string;
  extraction?: {
    docType: string;
    extractedFields: Record<string, string | number | boolean | null>;
    ocrConfidence: number;
    extractionSource: string;
    warnings: string[];
  };
}> {
  try {
    const res = await fetch(apiUrl('/api/v1/documents/extract-metadata'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(input),
    });
    const json = (await res.json()) as {
      error?: string;
      message?: string;
      docType?: string;
      extractedFields?: Record<string, string | number | boolean | null>;
      ocrConfidence?: number;
      extractionSource?: string;
      warnings?: string[];
    };
    if (!res.ok) {
      return { ok: false, error: json.message ?? json.error ?? 'Metadata extraction failed.' };
    }
    return {
      ok: true,
      extraction: {
        docType: json.docType ?? 'other',
        extractedFields: json.extractedFields ?? {},
        ocrConfidence: json.ocrConfidence ?? 0.5,
        extractionSource: json.extractionSource ?? 'deterministic_parser',
        warnings: json.warnings ?? [],
      },
    };
  } catch {
    return { ok: false, error: 'Backend server unreachable for document parsing.' };
  }
}

export async function confirmDocumentMetadataRemote(input: {
  syncSubjectId: string;
  token?: string | null;
  docType: string;
  mimeType: string;
  byteSize: number;
  issuedAtIso?: string | null;
  expiresAtIso?: string | null;
  extractedFields: Record<string, string | number | boolean | null>;
  extractionSource: string;
  ocrConfidence: number;
  userConfirmed: boolean;
}): Promise<{ ok: boolean; docId?: string; error?: string }> {
  try {
    const res = await authenticatedFetch(
      '/api/v1/documents/confirm-metadata',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(input),
      },
      input.token,
    );
    const json = (await res.json()) as { docId?: string; message?: string };
    if (!res.ok) return { ok: false, error: json.message ?? 'Confirmation sync failed.' };
    return { ok: true, docId: json.docId };
  } catch {
    return { ok: false, error: 'Backend offline; metadata confirmed locally.' };
  }
}

export interface GeminiStatusResponse {
  configured: boolean;
  geminiConfigured?: boolean;
  connected?: boolean;
  status?: string;
  model: string;
  liveModel?: string;
  liveApiVersion?: string;
  liveSupported?: boolean;
  error?: string | null;
  checkedAt?: string;
  latencyMs?: number;
  cached?: boolean;
  customBaseUrlConfigured?: boolean;
  envValid: boolean;
  validationError: string | null;
  connectivity: {
    geminiConfigured?: boolean;
    connected?: boolean;
    reachable?: boolean;
    status?: string;
    liveSupported?: boolean;
    error?: string | null;
    checkedAt?: string;
  } | null;
}

const geminiStatusInFlight = new Map<string, Promise<GeminiStatusResponse | null>>();

export async function fetchGeminiStatus(
  probe = false,
  refresh = false,
): Promise<GeminiStatusResponse | null> {
  const params = new URLSearchParams();
  if (probe) params.set('probe', 'true');
  if (refresh) params.set('refresh', 'true');
  const qs = params.toString();
  const key = qs || 'default';
  if (!refresh) {
    const existing = geminiStatusInFlight.get(key);
    if (existing) return existing;
  }
  const reqPromise = (async () => {
    try {
      const res = await fetch(apiUrl(`/api/v1/gemini/status${qs ? `?${qs}` : ''}`), {
        headers: { accept: 'application/json' },
      });
      if (!res.ok || isHtmlContentType(res)) return null;
      return await safeParseJsonResponse<GeminiStatusResponse>(res);
    } catch {
      return null;
    } finally {
      geminiStatusInFlight.delete(key);
    }
  })();
  if (!refresh) geminiStatusInFlight.set(key, reqPromise);
  return reqPromise;
}

export async function explainEligibilityWithGemini(input: {
  opportunityId: string;
  profile: Record<string, unknown>;
  availableDocTypes?: string[];
  language: 'en' | 'ta';
  aiConsentGranted: boolean;
  token?: string | null;
}): Promise<{
  ok: boolean;
  geminiUsed?: boolean;
  geminiModel?: string;
  explanation?: string;
  whyQualifies?: string;
  status?: 'eligible' | 'possibly_eligible' | 'more_information_required' | 'not_eligible';
  label?: string;
  reasons?: string[];
  satisfiedConditions?: string[];
  unmetConditions?: string[];
  unverifiedConditions?: string[];
  missingFields?: string[];
  missingDocuments?: Array<{ docType: string; label: string; mandatory: boolean }>;
  applicationPeriodStatus?: string;
  applicationPeriodSummary?: string;
  officialSource?: {
    provider?: string;
    sourceUrl?: string;
    applicationUrl?: string;
    notificationUrl?: string | null;
    ruleCitation?: string | null;
  };
  error?: string;
}> {
  try {
    const res = await authenticatedFetch(
      '/api/v1/gemini/eligibility-explain',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          opportunityId: input.opportunityId,
          profile: input.profile,
          availableDocTypes: input.availableDocTypes ?? [],
          language: input.language,
          aiConsentGranted: input.aiConsentGranted,
        }),
      },
      input.token,
    );
    const json = (await res.json()) as {
      error?: string;
      message?: string;
      geminiUsed?: boolean;
      geminiModel?: string;
      explanation?: string;
      whyQualifies?: string;
      status?: 'eligible' | 'possibly_eligible' | 'more_information_required' | 'not_eligible';
      label?: string;
      reasons?: string[];
      satisfiedConditions?: string[];
      unmetConditions?: string[];
      unverifiedConditions?: string[];
      missingFields?: string[];
      missingDocuments?: Array<{ docType: string; label: string; mandatory: boolean }>;
      applicationPeriodStatus?: string;
      applicationPeriodSummary?: string;
      officialSource?: {
        provider?: string;
        sourceUrl?: string;
        applicationUrl?: string;
        notificationUrl?: string | null;
        ruleCitation?: string | null;
      };
    };
    if (!res.ok) {
      return { ok: false, error: json.message ?? json.error ?? 'Eligibility explanation failed.' };
    }
    return {
      ok: true,
      geminiUsed: json.geminiUsed,
      geminiModel: json.geminiModel,
      explanation: json.explanation,
      whyQualifies: json.whyQualifies,
      status: json.status,
      label: json.label,
      reasons: json.reasons,
      satisfiedConditions: json.satisfiedConditions,
      unmetConditions: json.unmetConditions,
      unverifiedConditions: json.unverifiedConditions,
      missingFields: json.missingFields,
      missingDocuments: json.missingDocuments,
      applicationPeriodStatus: json.applicationPeriodStatus,
      applicationPeriodSummary: json.applicationPeriodSummary,
      officialSource: json.officialSource,
    };
  } catch {
    return { ok: false, error: 'Backend server unreachable for eligibility explanation.' };
  }
}

export type Stage6AgentHint =
  | 'scholarship_research'
  | 'government_scheme'
  | 'private_scholarship'
  | 'eligibility_explanation'
  | 'student_guidance'
  | 'document_analysis'
  | 'application_preparation'
  | 'deadline_monitoring';

export type Stage6ContextModule =
  | 'discover'
  | 'dashboard'
  | 'vault'
  | 'tracker'
  | 'onboarding';

export interface Stage6ComparisonRow {
  opportunityId: string;
  title: string;
  provider: string;
  sector: string;
  regionCode: string;
  benefitText: string;
  awardMaxInr: number | null;
  maxFamilyIncomeInr: number | null;
  minMarksPercent: number | null;
  eligibilityStatus: string;
  eligibilityLabel: string;
  missingDocumentsCount: number;
  applicationPeriodStatus: string;
  applicationPeriodSummary: string;
  officialUrl: string;
  verificationStatus: string;
}

export interface Stage6GeminiUsageSummary {
  configured: boolean;
  model: string;
  totalRequests: number;
  successfulRequests: number;
  errorOrTimeoutRequests: number;
  totalPromptTokens: number;
  totalOutputTokens: number;
  averageLatencyMs: number;
  totalAgentInvocations: number;
  blockedGuardEvents: number;
}

export async function fetchGeminiUsageSummary(): Promise<Stage6GeminiUsageSummary | null> {
  try {
    const res = await fetch(apiUrl('/api/v1/gemini/usage'), {
      headers: { accept: 'application/json' },
    });
    if (!res.ok || isHtmlContentType(res)) return null;
    return safeParseJsonResponse<Stage6GeminiUsageSummary>(res);
  } catch {
    return null;
  }
}

export async function sendUnifiedGeminiAssist(input: {
  message: string;
  workspaceContext: Stage6ContextModule;
  agentHint?: Stage6AgentHint;
  opportunityId?: string;
  compareOpportunityIds?: string[];
  regionCode?: string;
  syncSubjectId?: string;
  language: 'en' | 'ta';
  aiConsentGranted: boolean;
  token?: string | null;
}): Promise<{
  ok: boolean;
  agent?: Stage6AgentHint;
  blockedByGuardrail?: boolean;
  guardrailReason?: string;
  reply?: string;
  geminiUsed?: boolean;
  geminiModel?: string;
  piiRedacted?: boolean;
  data?: Record<string, unknown>;
  error?: string;
}> {
  try {
    const res = await authenticatedFetch(
      '/api/v1/gemini/assist',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          ...(input.syncSubjectId ? { 'x-sync-subject-id': input.syncSubjectId } : {}),
        },
        body: JSON.stringify({
          message: input.message,
          workspaceContext: input.workspaceContext,
          ...(input.agentHint ? { agentHint: input.agentHint } : {}),
          ...(input.opportunityId ? { opportunityId: input.opportunityId } : {}),
          ...(input.compareOpportunityIds ? { compareOpportunityIds: input.compareOpportunityIds } : {}),
          ...(input.regionCode ? { regionCode: input.regionCode } : {}),
          language: input.language,
          aiConsentGranted: input.aiConsentGranted,
        }),
      },
      input.token,
    );
    const json = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        error: String(json.message ?? json.error ?? 'Gemini assistant request failed.'),
      };
    }
    return { ok: true, ...(json as Record<string, unknown>) };
  } catch {
    return { ok: false, error: 'Backend server unreachable for unified Gemini assist.' };
  }
}

export async function compareScholarshipsWithGemini(input: {
  opportunityIds: string[];
  language: 'en' | 'ta';
  aiConsentGranted: boolean;
  token?: string | null;
}): Promise<{
  ok: boolean;
  summary?: string;
  geminiUsed?: boolean;
  geminiModel?: string;
  comparison?: Stage6ComparisonRow[];
  error?: string;
}> {
  try {
    const res = await authenticatedFetch(
      '/api/v1/gemini/compare',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          opportunityIds: input.opportunityIds,
          language: input.language,
          aiConsentGranted: input.aiConsentGranted,
        }),
      },
      input.token,
    );
    const json = (await res.json()) as {
      error?: string;
      message?: string;
      summary?: string;
      geminiUsed?: boolean;
      geminiModel?: string;
      comparison?: Stage6ComparisonRow[];
    };
    if (!res.ok) {
      return { ok: false, error: json.message ?? json.error ?? 'Comparison failed.' };
    }
    return {
      ok: true,
      summary: json.summary,
      geminiUsed: json.geminiUsed,
      geminiModel: json.geminiModel,
      comparison: json.comparison,
    };
  } catch {
    return { ok: false, error: 'Backend server unreachable for scholarship comparison.' };
  }
}

// =========================================================================
// Stage 7: Private Student Document Vault Client APIs
// =========================================================================
export interface VaultDocumentRemoteDTO {
  docId: string;
  syncSubjectId: string;
  title: string;
  originalFileName: string | null;
  docType: string;
  categoryGroup: string;
  mimeType: string;
  byteSize: number;
  storageBucket: string;
  storageObjectPath: string | null;
  storageBackend: 'supabase_storage' | 'local_private_vault';
  sha256Checksum: string | null;
  malwareScanStatus: string;
  malwareScanEngine: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  expiryStatus: 'valid' | 'expiring_soon' | 'expired' | 'no_expiry';
  daysUntilExpiry: number | null;
  retentionUntil: string | null;
  extractedFields: Record<string, string | number | boolean | null>;
  userConfirmed: boolean;
  extractionVerifiedByAi: boolean;
  extractionSource: string;
  ocrConfidence: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface VaultUploadHistoryDTO {
  historyId: string;
  docId: string | null;
  eventType: string;
  docType: string;
  fileNameSanitized: string | null;
  byteSize: number | null;
  scanStatus: string | null;
  storageBackend: string | null;
  createdAt: string;
}

export interface ApplicationChecklistRemoteDTO {
  opportunityId: string;
  title: string;
  provider: string;
  readyCount: number;
  missingMandatoryCount: number;
  expiredCount: number;
  items: Array<{
    docType: string;
    label: string;
    mandatory: boolean;
    status: 'ready' | 'expired' | 'missing';
    matchedDocTitle: string | null;
  }>;
}

export async function fetchRemoteVaultDocuments(input: {
  syncSubjectId: string;
  token?: string | null;
}): Promise<{
  available: boolean;
  items: VaultDocumentRemoteDTO[];
  expiringSoonCount: number;
  expiredCount: number;
}> {
  try {
    const res = await authenticatedFetch(
      `/api/v1/documents/vault?syncSubjectId=${encodeURIComponent(input.syncSubjectId)}`,
      { headers: { accept: 'application/json' } },
      input.token,
    );
    if (!res.ok) return { available: false, items: [], expiringSoonCount: 0, expiredCount: 0 };
    const body = (await res.json()) as {
      items: VaultDocumentRemoteDTO[];
      expiringSoonCount: number;
      expiredCount: number;
    };
    return { available: true, ...body };
  } catch {
    return { available: false, items: [], expiringSoonCount: 0, expiredCount: 0 };
  }
}

export async function uploadToPrivateVault(input: {
  syncSubjectId: string;
  token?: string | null;
  title: string;
  docType: string;
  fileName: string;
  mimeType: string;
  base64Content: string;
  expiresAtIso?: string | null;
  consentGranted: boolean;
  extractWithGemini?: boolean;
  replaceDocId?: string;
}): Promise<{
  ok: boolean;
  document?: VaultDocumentRemoteDTO;
  requiresUserConfirmation?: boolean;
  extractedCandidateFields?: Record<string, string | number | boolean | null>;
  error?: string;
}> {
  try {
    const url = input.replaceDocId
      ? `/api/v1/documents/vault/${encodeURIComponent(input.replaceDocId)}/replace?syncSubjectId=${encodeURIComponent(input.syncSubjectId)}`
      : `/api/v1/documents/vault/upload?syncSubjectId=${encodeURIComponent(input.syncSubjectId)}`;
    const res = await authenticatedFetch(
      url,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          title: input.title,
          docType: input.docType,
          fileName: input.fileName,
          mimeType: input.mimeType,
          base64Content: input.base64Content,
          expiresAtIso: input.expiresAtIso ?? null,
          consentGranted: input.consentGranted,
          extractWithGemini: Boolean(input.extractWithGemini),
        }),
      },
      input.token,
    );
    const json = (await res.json()) as {
      error?: string;
      message?: string;
      document?: VaultDocumentRemoteDTO;
      requiresUserConfirmation?: boolean;
      extractedCandidateFields?: Record<string, string | number | boolean | null>;
    };
    if (!res.ok) {
      return { ok: false, error: json.message ?? json.error ?? 'Private vault upload failed.' };
    }
    return {
      ok: true,
      document: json.document,
      requiresUserConfirmation: json.requiresUserConfirmation,
      extractedCandidateFields: json.extractedCandidateFields,
    };
  } catch {
    return { ok: false, error: 'Backend server unreachable for private vault upload.' };
  }
}

export async function confirmPrivateVaultExtraction(input: {
  syncSubjectId: string;
  token?: string | null;
  docId: string;
  docType?: string;
  confirmedFields: Record<string, string | number | boolean | null>;
  expiresAtIso?: string | null;
}): Promise<{ ok: boolean; document?: VaultDocumentRemoteDTO; error?: string }> {
  try {
    const res = await authenticatedFetch(
      `/api/v1/documents/vault/${encodeURIComponent(input.docId)}/confirm?syncSubjectId=${encodeURIComponent(input.syncSubjectId)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          docType: input.docType,
          confirmedFields: input.confirmedFields,
          expiresAtIso: input.expiresAtIso ?? null,
        }),
      },
      input.token,
    );
    const json = (await res.json()) as { document?: VaultDocumentRemoteDTO; message?: string };
    if (!res.ok) return { ok: false, error: json.message ?? 'Confirmation failed.' };
    return { ok: true, document: json.document };
  } catch {
    return { ok: false, error: 'Confirmation request failed.' };
  }
}

export async function requestSignedVaultDownloadUrl(input: {
  syncSubjectId: string;
  token?: string | null;
  docId: string;
}): Promise<{ ok: boolean; signedUrl?: string; expiresAt?: string; error?: string }> {
  try {
    const res = await authenticatedFetch(
      `/api/v1/documents/vault/${encodeURIComponent(input.docId)}/signed-url?syncSubjectId=${encodeURIComponent(input.syncSubjectId)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ expiresInSeconds: 120 }),
      },
      input.token,
    );
    const json = (await res.json()) as { signedUrl?: string; expiresAt?: string; message?: string };
    if (!res.ok || !json.signedUrl) {
      return { ok: false, error: json.message ?? 'Could not issue signed URL.' };
    }
    return { ok: true, signedUrl: json.signedUrl, expiresAt: json.expiresAt };
  } catch {
    return { ok: false, error: 'Signed download request failed.' };
  }
}

export async function deletePrivateVaultDocument(input: {
  syncSubjectId: string;
  token?: string | null;
  docId: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await authenticatedFetch(
      `/api/v1/documents/vault/${encodeURIComponent(input.docId)}?syncSubjectId=${encodeURIComponent(input.syncSubjectId)}`,
      { method: 'DELETE', headers: { accept: 'application/json' } },
      input.token,
    );
    if (!res.ok) return { ok: false, error: 'Delete failed.' };
    return { ok: true };
  } catch {
    return { ok: false, error: 'Delete request failed.' };
  }
}

export async function fetchVaultUploadHistory(input: {
  syncSubjectId: string;
  token?: string | null;
}): Promise<{ available: boolean; history: VaultUploadHistoryDTO[] }> {
  try {
    const res = await authenticatedFetch(
      `/api/v1/documents/vault/history?syncSubjectId=${encodeURIComponent(input.syncSubjectId)}`,
      { headers: { accept: 'application/json' } },
      input.token,
    );
    if (!res.ok) return { available: false, history: [] };
    const body = (await res.json()) as { history: VaultUploadHistoryDTO[] };
    return { available: true, history: body.history ?? [] };
  } catch {
    return { available: false, history: [] };
  }
}

export async function fetchApplicationDocChecklists(input: {
  syncSubjectId: string;
  token?: string | null;
}): Promise<{ available: boolean; checklists: ApplicationChecklistRemoteDTO[] }> {
  try {
    const res = await authenticatedFetch(
      `/api/v1/documents/checklists?syncSubjectId=${encodeURIComponent(input.syncSubjectId)}`,
      { headers: { accept: 'application/json' } },
      input.token,
    );
    if (!res.ok) return { available: false, checklists: [] };
    const body = (await res.json()) as { checklists: ApplicationChecklistRemoteDTO[] };
    return { available: true, checklists: body.checklists ?? [] };
  } catch {
    return { available: false, checklists: [] };
  }
}

// =========================================================================
// Stage 8 Client API: Real Application Preparation, Submission & Tracking
// =========================================================================
export type Stage8PortalStatus =
  | 'not_started'
  | 'in_progress'
  | 'draft'
  | 'preparing'
  | 'ready_for_review'
  | 'submitted'
  | 'under_review'
  | 'additional_information_required'
  | 'approved'
  | 'rejected'
  | 'withdrawn';

export type Stage8SubmissionMethod =
  | 'official_api'
  | 'authorized_partner'
  | 'guided_portal'
  | 'external_link';

export interface Stage8ConfirmationEvidenceDTO {
  evidenceType:
    | 'official_api_receipt'
    | 'partner_confirmation'
    | 'student_receipt_reference'
    | 'portal_acknowledgement';
  receiptReference: string;
  evidenceUrl?: string | null;
  attachmentDocId?: string | null;
  capturedAtIso: string;
  providerName?: string | null;
  notes?: string | null;
}

export interface Stage8ApplicationRecordDTO {
  applicationId: string;
  opportunityId: string;
  schemeId: string;
  receiptReference: string | null;
  portalName: string;
  portalStatus: string;
  stage: string;
  submissionMethod: Stage8SubmissionMethod;
  confirmationEvidence: Stage8ConfirmationEvidenceDTO | null;
  draftPayload: {
    personalStatement?: string;
    applicationDescription?: string;
    formAnswers?: Record<string, string | number | boolean | string[]>;
    checklistItems?: Array<{ id: string; label: string; completed: boolean; required?: boolean }>;
    missingInfoDetected?: string[];
  };
  aiAssistanceNotes: Record<string, unknown> | null;
  studentReviewedAt: string | null;
  confirmedByProvider: boolean;
  officialDeadlineAt: string | null;
  submittedAt: string | null;
  nextActionAt: string | null;
  renewalAt: string | null;
  notes: string | null;
}

export interface Stage8PrepAssistResponseDTO {
  agent: 'application_preparation';
  opportunityId: string;
  title: string;
  provider: string;
  officialDeadlineAt: string | null;
  officialPortalUrl: string;
  eligibilityStatus: string;
  eligibilityLabel: string;
  personalStatementDraft: string;
  scholarshipEssayDraft?: string;
  statementOfPurposeDraft?: string;
  educationalBackgroundSummary?: string;
  financialNeedStatement?: string;
  careerGoalsStatement?: string;
  achievementSummary?: string;
  applicationDescriptionDraft: string;
  prefilledFormFields: Array<{
    fieldKey: string;
    label: string;
    suggestedValue: string | number | boolean | null;
    source: 'student_profile' | 'student_input' | 'missing';
    required: boolean;
    sensitive: boolean;
  }>;
  checklistItems: Array<{
    id: string;
    label: string;
    required: boolean;
    completed: boolean;
    statusLabel: string;
  }>;
  missingInfoDetected: string[];
  requiresStudentReview: boolean;
  submitted: boolean;
  aiDraftNotice: string;
  geminiUsed: boolean;
  geminiModel?: string;
}

export async function fetchStage8Applications(
  token?: string | null,
): Promise<{ available: boolean; items: Stage8ApplicationRecordDTO[] }> {
  try {
    const res = await authenticatedFetch(
      '/api/v1/applications',
      { headers: { accept: 'application/json' } },
      token,
    );
    if (!res.ok) return { available: false, items: [] };
    const body = (await res.json()) as { items: Stage8ApplicationRecordDTO[] };
    return { available: true, items: body.items ?? [] };
  } catch {
    return { available: false, items: [] };
  }
}

export async function assistStage8ApplicationPreparation(input: {
  syncSubjectId?: string;
  opportunityId: string;
  language?: 'en' | 'ta';
  aiConsentGranted?: boolean;
  customGoalsNote?: string;
  existingAnswers?: Record<string, string | number | boolean | string[]>;
  token?: string | null;
}): Promise<{ ok: boolean; data?: Stage8PrepAssistResponseDTO; error?: string }> {
  try {
    const res = await authenticatedFetch(
      '/api/v1/applications/assist-prepare',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          syncSubjectId: input.syncSubjectId,
          opportunityId: input.opportunityId,
          language: input.language ?? 'en',
          aiConsentGranted: input.aiConsentGranted ?? true,
          customGoalsNote: input.customGoalsNote,
          existingAnswers: input.existingAnswers,
        }),
      },
      input.token,
    );
    const body = (await res.json()) as Stage8PrepAssistResponseDTO & { message?: string; error?: string };
    if (!res.ok) return { ok: false, error: body.message ?? body.error ?? 'Gemini prep failed.' };
    return { ok: true, data: body };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to reach AI preparation assistant.' };
  }
}

export async function saveStage8ApplicationDraft(input: {
  syncSubjectId?: string;
  opportunityId: string;
  portalStatus?: 'not_started' | 'in_progress' | 'draft' | 'preparing' | 'ready_for_review';
  cycleLabel?: string;
  draftPayload: Stage8ApplicationRecordDTO['draftPayload'];
  aiAssistanceNotes?: Record<string, unknown> | null;
  token?: string | null;
}): Promise<{
  ok: boolean;
  applicationId?: string;
  portalStatus?: string;
  submissionMethod?: Stage8SubmissionMethod;
  officialDeadlineAt?: string | null;
  destinationUrl?: string;
  error?: string;
}> {
  try {
    const res = await authenticatedFetch(
      '/api/v1/applications/draft',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          syncSubjectId: input.syncSubjectId,
          opportunityId: input.opportunityId,
          portalStatus: input.portalStatus ?? 'preparing',
          cycleLabel: input.cycleLabel,
          draftPayload: input.draftPayload,
          aiAssistanceNotes: input.aiAssistanceNotes ?? null,
        }),
      },
      input.token,
    );
    const body = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        error: String(body.message ?? body.error ?? 'Failed to save draft.'),
      };
    }
    return {
      ok: true,
      applicationId: body.applicationId as string,
      portalStatus: body.portalStatus as string,
      submissionMethod: body.submissionMethod as Stage8SubmissionMethod,
      officialDeadlineAt: (body.officialDeadlineAt as string | null) ?? null,
      destinationUrl: body.destinationUrl as string,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Draft save failed.' };
  }
}

export async function completeStage8StudentReview(input: {
  applicationId: string;
  studentConfirmedAccuracy: boolean;
  reviewedPersonalStatement?: string;
  reviewedApplicationDescription?: string;
  reviewedFormAnswers?: Record<string, string | number | boolean | string[]>;
  token?: string | null;
}): Promise<{ ok: boolean; portalStatus?: string; studentReviewedAt?: string; error?: string }> {
  try {
    const res = await authenticatedFetch(
      `/api/v1/applications/${encodeURIComponent(input.applicationId)}/review`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          studentConfirmedAccuracy: input.studentConfirmedAccuracy,
          reviewedPersonalStatement: input.reviewedPersonalStatement,
          reviewedApplicationDescription: input.reviewedApplicationDescription,
          reviewedFormAnswers: input.reviewedFormAnswers,
        }),
      },
      input.token,
    );
    const body = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      return { ok: false, error: String(body.message ?? body.error ?? 'Review failed.') };
    }
    return {
      ok: true,
      portalStatus: body.portalStatus as string,
      studentReviewedAt: body.studentReviewedAt as string,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Review failed.' };
  }
}

export async function recordStage8SubmissionEvidence(input: {
  applicationId: string;
  submissionMethod?: Stage8SubmissionMethod;
  nextStatus?: 'submitted' | 'under_review';
  evidence: Stage8ConfirmationEvidenceDTO;
  token?: string | null;
}): Promise<{ ok: boolean; receiptReference?: string; portalStatus?: string; error?: string }> {
  try {
    const res = await authenticatedFetch(
      `/api/v1/applications/${encodeURIComponent(input.applicationId)}/evidence`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          submissionMethod: input.submissionMethod,
          nextStatus: input.nextStatus ?? 'submitted',
          evidence: input.evidence,
        }),
      },
      input.token,
    );
    const body = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      return { ok: false, error: String(body.message ?? body.error ?? 'Evidence save failed.') };
    }
    return {
      ok: true,
      receiptReference: body.receiptReference as string,
      portalStatus: body.portalStatus as string,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Evidence save failed.' };
  }
}

export interface Stage9ContinuitySnapshotDTO {
  syncSubjectId: string;
  timezone: string;
  profileSummary: {
    completionPercent: number;
    onboardingStep: number;
    preferredLanguage: string;
  };
  savedScholarships: Array<{
    opportunityId: string;
    title: string;
    provider: string;
    applicationUrl: string;
    deadlineAt: string | null;
    deadlineLocal: string | null;
    savedAt: string;
  }>;
  previousAiConversations: Array<{
    sessionId: string;
    title: string;
    messageCount: number;
    updatedAt: string;
  }>;
  inProgressApplications: Array<{
    applicationId: string;
    opportunityId: string;
    portalName: string;
    portalStatus: string;
    stage: string;
    submissionMethod: string;
    receiptReference: string | null;
    updatedAt: string;
  }>;
  pendingDocumentChecklists: Array<{
    checklistId: string;
    opportunityId: string;
    title: string;
    totalCount: number;
    pendingCount: number;
    updatedAt: string;
  }>;
  eligibilityAssessments: Array<{
    opportunityId: string;
    title: string;
    eligibilityStatus: string;
    assessedAt: string;
  }>;
  notifications: {
    unreadCount: number;
    items: RemoteNotificationDTO[];
  };
  recentlyViewedOpportunities: Array<{
    opportunityId: string;
    title: string;
    provider: string;
    deadlineAt: string | null;
    viewedAt: string;
  }>;
  scheduledReminders: Array<{
    eventId: string;
    opportunityId: string | null;
    eventType: string;
    channel: string;
    scheduledFor: string;
    scheduledLocal: string;
    timezone: string;
    status: string;
  }>;
}

export interface NotificationDeliveryLogDTO {
  logId: string;
  channel: string;
  deliveryStatus: string;
  detail: string | null;
  createdAt: string;
}

export async function dismissBackendNotification(input: {
  notificationId: string;
  syncSubjectId: string;
  token?: string | null;
}): Promise<boolean> {
  try {
    const res = await authenticatedFetch(
      `/api/v1/notifications/${encodeURIComponent(input.notificationId)}/dismiss?syncSubjectId=${encodeURIComponent(input.syncSubjectId)}`,
      { method: 'POST', headers: { accept: 'application/json' } },
      input.token,
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function triggerBackendNotificationDispatch(
  token?: string | null,
): Promise<{
  ok: boolean;
  syncStats?: { createdCount: number; scheduledCount: number };
  dispatchStats?: { processed: number; dispatched: number; skipped: number };
}> {
  try {
    const res = await authenticatedFetch(
      '/api/v1/notifications/dispatch',
      { method: 'POST', headers: { accept: 'application/json' } },
      token,
    );
    if (!res.ok) return { ok: false };
    const body = (await res.json()) as {
      syncStats?: { createdCount: number; scheduledCount: number };
      dispatchStats?: { processed: number; dispatched: number; skipped: number };
    };
    return { ok: true, ...body };
  } catch {
    return { ok: false };
  }
}

export async function fetchNotificationDeliveryLogs(
  token?: string | null,
): Promise<{ available: boolean; logs: NotificationDeliveryLogDTO[] }> {
  try {
    const res = await authenticatedFetch(
      '/api/v1/notifications/delivery-logs',
      { headers: { accept: 'application/json' } },
      token,
    );
    if (!res.ok) return { available: false, logs: [] };
    const body = (await res.json()) as { logs?: NotificationDeliveryLogDTO[] };
    return { available: true, logs: body.logs ?? [] };
  } catch {
    return { available: false, logs: [] };
  }
}

export async function fetchStudentContinuitySnapshot(
  token?: string | null,
): Promise<{ available: boolean; snapshot: Stage9ContinuitySnapshotDTO | null }> {
  try {
    const res = await authenticatedFetch(
      '/api/v1/continuity/snapshot',
      { headers: { accept: 'application/json' } },
      token,
    );
    if (!res.ok) return { available: false, snapshot: null };
    const snapshot = (await res.json()) as Stage9ContinuitySnapshotDTO;
    if (!snapshot || !snapshot.profileSummary || !snapshot.notifications) {
      return { available: false, snapshot: null };
    }
    return { available: true, snapshot };
  } catch {
    return { available: false, snapshot: null };
  }
}

export async function recordRecentlyViewedRemote(
  opportunityId: string,
  token?: string | null,
): Promise<boolean> {
  try {
    const res = await authenticatedFetch(
      '/api/v1/continuity/recently-viewed',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ opportunityId }),
      },
      token,
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function updateStage8ApplicationStatus(input: {
  applicationId: string;
  portalStatus: Stage8PortalStatus;
  notes?: string;
  receiptReference?: string;
  confirmationEvidence?: Stage8ConfirmationEvidenceDTO;
  token?: string | null;
}): Promise<{ ok: boolean; portalStatus?: string; error?: string }> {
  try {
    const res = await authenticatedFetch(
      `/api/v1/applications/${encodeURIComponent(input.applicationId)}/status`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          portalStatus: input.portalStatus,
          notes: input.notes,
          receiptReference: input.receiptReference,
          confirmationEvidence: input.confirmationEvidence,
        }),
      },
      input.token,
    );
    const body = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      return { ok: false, error: String(body.message ?? body.error ?? 'Status update failed.') };
    }
    return { ok: true, portalStatus: body.portalStatus as string };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Status update failed.' };
  }
}

export async function fetchSavedOpportunitiesRemote(
  token?: string | null,
): Promise<string[]> {
  try {
    const res = await authenticatedFetch(
      '/api/v1/student/saved-opportunities',
      { method: 'GET', headers: { accept: 'application/json' } },
      token,
    );
    if (!res.ok || isHtmlContentType(res)) return [];
    const body = await safeParseJsonResponse<{
      items?: Array<{ opportunityId?: string; opportunity_id?: string }>;
    }>(res);
    return (body.items ?? [])
      .map((i) => i.opportunityId ?? i.opportunity_id ?? '')
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function saveOpportunityRemote(input: {
  opportunityId: string;
  syncSubjectId?: string;
  token?: string | null;
}): Promise<boolean> {
  try {
    const res = await authenticatedFetch(
      '/api/v1/student/saved-opportunities',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          syncSubjectId: input.syncSubjectId,
          opportunityId: input.opportunityId,
        }),
      },
      input.token,
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function removeSavedOpportunityRemote(input: {
  opportunityId: string;
  token?: string | null;
}): Promise<boolean> {
  try {
    const res = await authenticatedFetch(
      `/api/v1/student/saved-opportunities/${encodeURIComponent(input.opportunityId)}`,
      { method: 'DELETE', headers: { accept: 'application/json' } },
      input.token,
    );
    return res.ok;
  } catch {
    return false;
  }
}
