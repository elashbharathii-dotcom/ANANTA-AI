import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearPersistedAuthSession,
  completeGoogleOAuthRedirectCallback,
  refreshAuthSession,
  resetOAuthCallbackTrackingForTest,
  startGoogleOAuthFlow,
  subscribeCrossTabAuthSync,
} from '../src/agents/remoteCatalogClient';
import { AdminDashboardPanel } from '../src/ui/AdminDashboardPanel';
import { AuthModal } from '../src/ui/AuthModal';
import {
  getBrowserSupabaseClient,
  isSafePublicSupabaseConfig,
  resetBrowserSupabaseClientForTest,
} from '../src/lib/supabaseBrowser';

function createJwtWithPayload(payload: Record<string, unknown>): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  const body = btoa(JSON.stringify(payload))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return `${header}.${body}.sig`;
}

describe('Supabase OAuth PKCE Singleton & Strict-Mode Callback Flow', () => {
  const mockSupabaseUrl = 'https://mockproject.supabase.co';
  const mockAnonJwt = createJwtWithPayload({ role: 'anon', ref: 'mockproject' });
  const mockServiceRoleJwt = createJwtWithPayload({
    role: 'service_role',
    ref: 'mockproject',
  });

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    clearPersistedAuthSession();
    resetOAuthCallbackTrackingForTest();
    resetBrowserSupabaseClientForTest();
    window.history.replaceState({}, document.title, '/');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetOAuthCallbackTrackingForTest();
    resetBrowserSupabaseClientForTest();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState({}, document.title, '/');
  });

  it('returns one shared browser Supabase singleton configured for PKCE and rejects service_role keys', () => {
    expect(
      isSafePublicSupabaseConfig({
        supabaseUrl: mockSupabaseUrl,
        supabaseAnonKey: mockServiceRoleJwt,
      }),
    ).toBe(false);

    expect(
      isSafePublicSupabaseConfig({
        supabaseUrl: mockSupabaseUrl,
        supabaseAnonKey: mockAnonJwt,
      }),
    ).toBe(true);

    const c1 = getBrowserSupabaseClient({
      supabaseUrl: mockSupabaseUrl,
      supabaseAnonKey: mockAnonJwt,
    });
    const c2 = getBrowserSupabaseClient({
      supabaseUrl: mockSupabaseUrl,
      supabaseAnonKey: mockAnonJwt,
    });
    const c3 = getBrowserSupabaseClient();

    expect(c1).not.toBeNull();
    expect(c1).toBe(c2);
    expect(c1).toBe(c3);
  });

  it('persists PKCE code_verifier across redirect and deduplicates callback exchange in Strict Mode', async () => {
    let pkceTokenPostCount = 0;
    let backendExchangeCount = 0;
    let observedVerifierInPost = '';

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.includes('/api/v1/auth/google/status')) {
        return new Response(
          JSON.stringify({
            configured: true,
            supabaseOAuthReady: true,
            primaryProvider: 'supabase_auth',
            missing: [],
            redirectValid: true,
            defaultRedirectUri: 'https://ananta-ai-xi.vercel.app',
            allowedRedirectOrigins: ['https://ananta-ai-xi.vercel.app', 'http://localhost:3000'],
            publicClientConfig: {
              supabaseUrl: mockSupabaseUrl,
              supabaseAnonKey: mockAnonJwt,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.startsWith(`${mockSupabaseUrl}/auth/v1/token?grant_type=pkce`)) {
        pkceTokenPostCount += 1;
        const parsedBody = JSON.parse(String(init?.body ?? '{}')) as {
          auth_code?: string;
          code_verifier?: string;
        };
        observedVerifierInPost = parsedBody.code_verifier ?? '';
        expect(parsedBody.auth_code).toBe('oauth-code-single-use-123');
        expect(observedVerifierInPost.length).toBeGreaterThan(20);

        return new Response(
          JSON.stringify({
            access_token: 'supa-access-jwt-999',
            refresh_token: 'supa-refresh-888',
            token_type: 'bearer',
            expires_in: 3600,
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            user: {
              id: 'aaaaaaaa-1111-4111-8111-111111111111',
              email: 'ananya@example.edu',
              app_metadata: { provider: 'google' },
              user_metadata: { full_name: 'Ananya S' },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.includes('/api/v1/auth/google/exchange')) {
        backendExchangeCount += 1;
        const payload = JSON.parse(String(init?.body ?? '{}')) as {
          accessToken?: string;
          refreshToken?: string;
          code?: string;
        };
        expect(payload.code).toBeUndefined();
        expect(payload.accessToken).toBe('supa-access-jwt-999');

        return new Response(
          JSON.stringify({
            user: {
              userId: 'aaaaaaaa-1111-4111-8111-111111111111',
              email: 'ananya@example.edu',
              displayName: 'Ananya S',
              role: 'student',
              syncSubjectId: 'bbbbbbbb-2222-4222-8222-222222222222',
            },
            token: 'supa-access-jwt-999',
            refreshToken: 'supa-refresh-888',
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
            authProvider: 'google',
            emailVerified: true,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    // Step 1: Initiate Google OAuth using browser singleton
    const initRes = await startGoogleOAuthFlow('http://localhost:3000');
    expect(initRes.available).toBe(true);
    expect(initRes.url).toContain(`${mockSupabaseUrl}/auth/v1/authorize`);
    expect(initRes.url).toContain('code_challenge=');
    expect(initRes.url).toContain('code_challenge_method=s256');

    const storedVerifierKey = Object.keys(window.localStorage).find((k) =>
      k.endsWith('-code-verifier'),
    );
    expect(storedVerifierKey).toBeTruthy();
    const storedVerifier = window.localStorage.getItem(storedVerifierKey!);
    expect(storedVerifier).toBeTruthy();

    // Step 2: Simulate redirect back with ?code=... without clearing singleton/storage
    // and execute callback twice concurrently (React 19 StrictMode behavior)
    window.history.replaceState({}, document.title, '/?code=oauth-code-single-use-123');
    const [mount1, mount2] = await Promise.all([
      completeGoogleOAuthRedirectCallback(),
      completeGoogleOAuthRedirectCallback(),
    ]);

    expect(mount1.status).toBe('success');
    expect(mount2).toEqual(mount1);
    expect(pkceTokenPostCount).toBe(1);
    expect(backendExchangeCount).toBe(1);
    expect(observedVerifierInPost).toBe(String(JSON.parse(storedVerifier!)).split('/')[0]);
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#/dashboard');

    // Step 3: Refreshing / re-running callback guard does not re-exchange
    const afterRefresh = await completeGoogleOAuthRedirectCallback();
    expect(afterRefresh.status).toBe('none');
    expect(pkceTokenPostCount).toBe(1);
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('handles OAuth denial query error cleanly without redirect loop', async () => {
    window.history.replaceState(
      {},
      document.title,
      '/?error=access_denied&error_description=User+cancelled+Google+login',
    );
    const outcome = await completeGoogleOAuthRedirectCallback();
    expect(outcome).toEqual({
      status: 'error',
      error: 'User cancelled Google login',
    });
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#/discover');
  });

  it('supports Supabase browser refresh fallback and AuthModal Sign In, Reset, Sign Out, and Delete UI', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/auth/refresh')) {
        return new Response(JSON.stringify({ error: 'LEGACY_TOKEN' }), { status: 401 });
      }
      if (url.includes('/api/v1/auth/google/status')) {
        return new Response(
          JSON.stringify({
            configured: true,
            supabaseOAuthReady: true,
            primaryProvider: 'supabase_auth',
            missing: [],
            redirectValid: true,
            publicClientConfig: {
              supabaseUrl: mockSupabaseUrl,
              supabaseAnonKey: mockAnonJwt,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes(`${mockSupabaseUrl}/auth/v1/token?grant_type=refresh_token`)) {
        return new Response(
          JSON.stringify({
            access_token: 'refreshed-supa-jwt',
            refresh_token: 'refreshed-supa-rt',
            token_type: 'bearer',
            expires_in: 3600,
            user: { id: 'u-1', email: 'student@example.edu' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/auth/google/exchange')) {
        return new Response(
          JSON.stringify({
            user: {
              userId: 'u-1',
              email: 'student@example.edu',
              displayName: 'Ananya S',
              role: 'student',
              syncSubjectId: '11111111-1111-4111-8111-111111111111',
            },
            token: 'refreshed-supa-jwt',
            refreshToken: 'refreshed-supa-rt',
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/auth/login')) {
        return new Response(
          JSON.stringify({
            user: {
              userId: 'u-1',
              email: 'student@example.edu',
              displayName: 'Ananya S',
              role: 'student',
              syncSubjectId: '11111111-1111-4111-8111-111111111111',
            },
            token: 'login-jwt-1',
            refreshToken: 'login-rt-1',
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/auth/request-reset')) {
        return new Response(
          JSON.stringify({ resetToken: 'reset-tok-123456' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true, deleted: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    // Initialize shared browser singleton before calling refresh fallback
    getBrowserSupabaseClient({
      supabaseUrl: mockSupabaseUrl,
      supabaseAnonKey: mockAnonJwt,
    });
    const refreshed = await refreshAuthSession('old-supa-refresh-token');
    expect(refreshed?.token).toBe('refreshed-supa-jwt');

    const onAuthenticated = vi.fn();
    const onLoggedOut = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <AuthModal
        open={true}
        currentUser={null}
        authToken={null}
        onClose={onClose}
        onAuthenticated={onAuthenticated}
        onLoggedOut={onLoggedOut}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'student@example.edu' },
    });
    fireEvent.change(screen.getByLabelText(/^Password/i), {
      target: { value: 'StrongPassword#2026' },
    });
    const submitSignInBtn = screen
      .getAllByRole('button', { name: /^Sign In$/i })
      .find((btn) => (btn as HTMLButtonElement).type === 'submit');
    expect(submitSignInBtn).toBeDefined();
    fireEvent.click(submitSignInBtn!);
    await waitFor(() => expect(onAuthenticated).toHaveBeenCalledTimes(1));

    // Verify Reset Password mode
    fireEvent.click(screen.getByRole('button', { name: /^Reset$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Request Reset$/i }));
    await waitFor(() =>
      expect(screen.getByText(/reset link or token has been sent/i)).toBeInTheDocument(),
    );

    // Verify Authenticated state Sign Out & Permanent Delete UI
    rerender(
      <AuthModal
        open={true}
        currentUser={{
          userId: 'u-1',
          email: 'student@example.edu',
          displayName: 'Ananya S',
          role: 'student',
          syncSubjectId: '11111111-1111-4111-8111-111111111111',
        }}
        authToken="login-jwt-1"
        onClose={onClose}
        onAuthenticated={onAuthenticated}
        onLoggedOut={onLoggedOut}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Sign Out$/i }));
    await waitFor(() => expect(onLoggedOut).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /^Delete$/i }));
    fireEvent.change(screen.getByLabelText(/Type DELETE MY ACCOUNT/i), {
      target: { value: 'DELETE MY ACCOUNT' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Permanent Delete/i }));
    await waitFor(() => expect(onLoggedOut).toHaveBeenCalledTimes(2));
  });

  it('handles missing PKCE verifier, refuses secret-misconfigured OAuth, syncs tabs via StorageEvent, and enforces Institutional Login RBAC', async () => {
    window.localStorage.clear();
    resetOAuthCallbackTrackingForTest();

    // 1. Refuse Google OAuth redirect when server reports SERVICE_ROLE_KEY_IN_ANON_ENV
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          configured: false,
          supabaseOAuthReady: false,
          primaryProvider: 'supabase_auth',
          missing: [],
          redirectValid: true,
          publicClientConfig: null,
          publicClientStatusReason: 'SERVICE_ROLE_KEY_IN_ANON_ENV',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const blockedStart = await startGoogleOAuthFlow('http://localhost:5173');
    expect(blockedStart.available).toBe(false);
    expect(blockedStart.reason).toMatch(/service-role\/secret key/i);

    // 2. Missing PKCE code_verifier during callback surfaces explicit error without redirect loop
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          configured: true,
          supabaseOAuthReady: true,
          primaryProvider: 'supabase_auth',
          missing: [],
          redirectValid: true,
          publicClientConfig: {
            supabaseUrl: mockSupabaseUrl,
            supabaseAnonKey: mockAnonJwt,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    window.history.replaceState({}, document.title, '/?code=orphan_without_verifier');
    const missingVerifierRes = await completeGoogleOAuthRedirectCallback();
    expect(missingVerifierRes.status).toBe('error');
    if (missingVerifierRes.status === 'error') {
      expect(missingVerifierRes.error).toContain('OAUTH_CODE_EXCHANGE_FAILED');
    }
    expect(window.location.search).toBe('');

    // 3. Cross-tab StorageEvent login & logout synchronization
    const syncedEvents: string[] = [];
    let clearedCount = 0;
    const unsubTabs = subscribeCrossTabAuthSync({
      onSessionSync: (s) => syncedEvents.push(s.token),
      onSessionCleared: () => {
        clearedCount += 1;
      },
    });
    const tabSessionPayload = JSON.stringify({
      user: {
        userId: 'u-tab-1',
        email: 'tab@example.edu',
        displayName: 'Tab User',
        role: 'student',
        syncSubjectId: '11111111-1111-4111-8111-111111111111',
      },
      token: 'tab-jwt-token',
      refreshToken: 'tab-rt',
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    });
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'ananta_auth_session_v1',
        newValue: tabSessionPayload,
      }),
    );
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'ananta_auth_session_v1',
        newValue: null,
      }),
    );
    unsubTabs();
    expect(syncedEvents).toEqual(['tab-jwt-token']);
    expect(clearedCount).toBe(1);

    // 4. Institutional AdminDashboardPanel login: rejects student accounts, loads dashboard cleanly for admin
    vi.restoreAllMocks();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/auth/login')) {
        return new Response(
          JSON.stringify({
            user: {
              userId: 'stu-1',
              email: 'student@example.edu',
              displayName: 'Student User',
              role: 'student',
              syncSubjectId: '11111111-1111-4111-8111-111111111111',
            },
            token: 'student-jwt',
            refreshToken: null,
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const onAdminAuthed = vi.fn();
    render(<AdminDashboardPanel onAuthenticated={onAdminAuthed} />);
    fireEvent.change(screen.getByLabelText(/Institutional Email/i), {
      target: { value: 'student@example.edu' },
    });
    fireEvent.change(screen.getByLabelText(/Institutional Password/i), {
      target: { value: 'Password#2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Institutional Sign In/i }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/Administrator or Authorized Data Manager privileges are required/i),
    );
    expect(onAdminAuthed).not.toHaveBeenCalled();

    fetchSpy.mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/auth/login')) {
        return new Response(
          JSON.stringify({
            user: {
              userId: 'adm-1',
              email: 'admin@institution.edu',
              displayName: 'Dr. Meenakshi',
              role: 'admin',
              syncSubjectId: '22222222-2222-4222-8222-222222222222',
            },
            token: 'admin-verified-jwt',
            refreshToken: 'admin-rt',
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/admin/dashboard')) {
        return new Response(
          JSON.stringify({
            publishedOpportunities: { officiallyVerified: 529, awaitingVerification: 6, expired: 0, recent: [] },
            notificationsAndConsent: { notificationsShown: 1, notificationsDismissed: 0, consentsGranted: 1, consentsRevoked: 0 },
            applicationPrepAndSubmissions: { draftsPrepared: 0, pendingUserConfirmations: 0, successfulSubmissions: 0, failedSubmissions: 0, portalStatusBreakdown: {} },
            trackedApplications: [],
            sourceSyncLogs: [],
            complianceChecklist: { verifiedHttpsDomainsOnly: true, zeroPasswordOrOtpStorage: true, manualStudentSubmissionConfirmed: true, antiDuplicateGuardActive: true },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/admin/data-intelligence')) {
        return new Response(
          JSON.stringify({
            configured: true,
            datasets: [],
            historicalRecords: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/admin/verification-queue')) {
        return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    });

    fireEvent.change(screen.getByLabelText(/Institutional Email/i), {
      target: { value: 'admin@institution.edu' },
    });
    fireEvent.change(screen.getByLabelText(/Institutional Password/i), {
      target: { value: 'AdminStrong#2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Institutional Sign In/i }));

    await waitFor(() => expect(onAdminAuthed).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText('529')).toBeInTheDocument());

    // 5. Same-URL singleton re-check: calling getBrowserSupabaseClient with another anon key on the same URL reuses the single instance
    const clientFirst = getBrowserSupabaseClient({
      supabaseUrl: mockSupabaseUrl,
      supabaseAnonKey: mockAnonJwt,
    });
    const clientSecond = getBrowserSupabaseClient({
      supabaseUrl: mockSupabaseUrl,
      supabaseAnonKey: 'sb_publishable_rotated_key_value',
    });
    expect(clientFirst).toBe(clientSecond);
  });

  it('loads Verification Queue and Data Intelligence cleanly when a data_manager receives 403 on admin-only /admin/dashboard', async () => {
    let dashboardCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/admin/dashboard')) {
        dashboardCalls += 1;
        return new Response(
          JSON.stringify({ code: 'FORBIDDEN_ROLE', message: 'Administrator role required.' }),
          { status: 403, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/admin/verification-queue')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'opp-q-1',
                title: 'AICTE Pragati Sample Queue Entry',
                provider: 'AICTE',
                sourceId: 'aicte_india',
                canonicalSourceUrl: 'https://www.aicte-india.org',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/admin/data-intelligence')) {
        return new Response(
          JSON.stringify({
            apiKeyConfigured: false,
            datasets: [],
            historicalRecords: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    render(
      <AdminDashboardPanel
        authToken="data-manager-jwt-token"
        currentUser={{
          userId: 'dm-1',
          email: 'curator@institution.edu',
          displayName: 'Data Curator',
          role: 'data_manager',
          syncSubjectId: '33333333-3333-4333-8333-333333333333',
        }}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText(/AICTE Pragati Sample Queue Entry/i)).toBeInTheDocument(),
    );
    expect(screen.getByText(/Data Intelligence Centre/i)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/Authorized Data Manager/i);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(dashboardCalls).toBe(1);
  });
});
