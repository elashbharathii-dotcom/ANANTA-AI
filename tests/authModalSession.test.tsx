import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  authenticatedFetch,
  clearPersistedAuthSession,
  loadPersistedAuthSession,
  persistAuthSession,
  registerAuthSessionHandlers,
} from '../src/agents/remoteCatalogClient';
import { AuthModal } from '../src/ui/AuthModal';

describe('Stage 2 — AuthModal UX, Privacy/Terms Consent & Frontend Session Persistence', () => {
  beforeEach(() => {
    clearPersistedAuthSession();
  });

  afterEach(() => {
    clearPersistedAuthSession();
    vi.restoreAllMocks();
  });

  it('renders ANANTA AI branding, Google OAuth CTA, Privacy/Terms drawers, and consent validation on Register', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          configured: true,
          supabaseOAuthReady: true,
          primaryProvider: 'supabase_auth',
          missing: [],
          redirectValid: true,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    render(
      <AuthModal
        open={true}
        currentUser={null}
        authToken={null}
        onClose={() => {}}
        onAuthenticated={() => {}}
        onLoggedOut={() => {}}
      />,
    );

    expect(screen.getByText('ANANTA AI')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Continue with Google/i })).toBeInTheDocument();

    // Open inline Privacy Policy
    fireEvent.click(screen.getByRole('button', { name: /Privacy Policy/i }));
    expect(screen.getByText(/ANANTA AI Privacy Policy:/i)).toBeInTheDocument();

    // Switch to Register tab and attempt submit without accepting consent checkbox
    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Kavya Devi' } });
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'kavya@example.edu' },
    });
    fireEvent.change(screen.getByLabelText(/^Password/i), { target: { value: 'Password#2026' } });
    fireEvent.click(screen.getByRole('button', { name: /Create Account/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /Please accept the Privacy Policy, Terms & Conditions/i,
      );
    });
  });

  it('persists sessions, restores automatically, refreshes on 401, and handles session expiration', async () => {
    persistAuthSession({
      user: {
        userId: '11111111-1111-4111-8111-111111111111',
        email: 'priya@example.edu',
        displayName: 'Priya Sharma',
        role: 'student',
        syncSubjectId: '22222222-2222-4222-8222-222222222222',
      },
      token: 'expired_access_token',
      refreshToken: 'valid_refresh_token',
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    });

    const restored = loadPersistedAuthSession();
    expect(restored?.user.email).toBe('priya@example.edu');
    expect(restored?.token).toBe('expired_access_token');

    let refreshedCalled = false;
    const unregister = registerAuthSessionHandlers({
      onRefreshed: () => {
        refreshedCalled = true;
      },
    });

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      // First API call gets 401
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'EXPIRED' }), { status: 401 }))
      // Refresh succeeds with new token
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: {
              userId: '11111111-1111-4111-8111-111111111111',
              email: 'priya@example.edu',
              displayName: 'Priya Sharma',
              role: 'student',
              syncSubjectId: '22222222-2222-4222-8222-222222222222',
            },
            token: 'fresh_access_token',
            refreshToken: 'fresh_refresh_token',
            expiresAt: new Date(Date.now() + 7200_000).toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      // Retried API call succeeds with fresh token
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const res = await authenticatedFetch('/api/v1/student/applications');
    expect(res.status).toBe(200);
    expect(refreshedCalled).toBe(true);
    expect(loadPersistedAuthSession()?.token).toBe('fresh_access_token');
    expect(fetchMock).toHaveBeenCalledTimes(3);

    unregister();
  });
});
