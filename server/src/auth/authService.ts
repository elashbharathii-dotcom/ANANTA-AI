import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SqlDatabase } from '../db/database.js';
import type { AuthUser, UserRole } from '../domain/contracts.js';

export interface TokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  syncSubjectId: string;
  jti: string;
  iss?: string;
  aud?: string;
  iat: number;
  exp: number;
  nbf?: number;
}

export interface SupabaseAuthProviderUser {
  id: string;
  email?: string;
  email_confirmed_at?: string | null;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
}

export interface SupabaseAuthSessionData {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user?: SupabaseAuthProviderUser | null;
}

export interface AuthSessionResult {
  user: AuthUser;
  token: string;
  refreshToken?: string | null;
  expiresAt: string;
  authProvider: 'supabase' | 'google' | 'local_test';
  emailVerified?: boolean;
  emailVerificationRequired?: boolean;
}

export interface AuthServiceOptions {
  supabaseAdmin?: SupabaseClient | null;
  supabasePublic?: SupabaseClient | null;
  supabaseUrl?: string;
  googleRedirectUri?: string;
  corsOrigin?: string;
  nodeEnv?: 'development' | 'test' | 'production';
}

const TOKEN_TTL_SECONDS = 60 * 60 * 24; // 24 hours

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, 'base64url');
}

function isUuid(val: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}

export class AuthService {
  private readonly signingSecret: string;
  private readonly supabaseAdmin: SupabaseClient | null;
  private readonly supabasePublic: SupabaseClient | null;
  private readonly supabaseUrl: string;
  private readonly defaultRedirectUri: string;
  private readonly allowedRedirectOrigins: Set<string>;
  private readonly nodeEnv: 'development' | 'test' | 'production';

  constructor(
    private readonly db: SqlDatabase,
    configuredSecret?: string,
    options?: AuthServiceOptions,
  ) {
    const trimmed = configuredSecret?.trim() ?? '';
    this.signingSecret =
      trimmed.length >= 16 ? trimmed : crypto.randomBytes(32).toString('hex');
    this.supabaseAdmin = options?.supabaseAdmin ?? null;
    this.supabasePublic = options?.supabasePublic ?? null;
    this.supabaseUrl = (options?.supabaseUrl ?? '').trim().replace(/\/+$/, '');
    this.nodeEnv = options?.nodeEnv ?? 'development';

    const corsList = (options?.corsOrigin ?? 'http://localhost:5173')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean);
    const corsFallback = corsList[0] ?? 'http://localhost:5173';
    this.defaultRedirectUri = (options?.googleRedirectUri ?? '').trim() || corsFallback;

    this.allowedRedirectOrigins = new Set<string>();
    const candidates = [
      this.defaultRedirectUri,
      ...corsList,
      ...(this.nodeEnv === 'production' ? ['https://ananta-ai-xi.vercel.app'] : []),
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://localhost:4173',
    ];
    for (const raw of candidates) {
      try {
        const u = new URL(raw);
        this.allowedRedirectOrigins.add(u.origin);
      } catch {
        // Ignore malformed non-URL origin entries
      }
    }
  }

  validateRedirectUri(redirectTo?: string): { valid: boolean; resolved: string; reason?: string } {
    const raw = (redirectTo ?? '').trim();
    if (!raw) {
      return { valid: true, resolved: this.defaultRedirectUri };
    }
    try {
      const parsed = new URL(raw);
      const isHttpLocal =
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
      if (parsed.protocol !== 'https:' && !isHttpLocal) {
        return {
          valid: false,
          resolved: this.defaultRedirectUri,
          reason: 'Redirect URL must use HTTPS (or http://localhost in development).',
        };
      }
      if (!this.allowedRedirectOrigins.has(parsed.origin)) {
        return {
          valid: false,
          resolved: this.defaultRedirectUri,
          reason: `Unauthorized OAuth redirect origin: ${parsed.origin}`,
        };
      }
      return { valid: true, resolved: parsed.toString() };
    } catch {
      return {
        valid: false,
        resolved: this.defaultRedirectUri,
        reason: 'Malformed redirect URL.',
      };
    }
  }

  /**
   * True when Supabase Auth is configured with both admin and public clients.
   */
  isPrimarySupabaseAuthActive(): boolean {
    return Boolean(this.supabaseAdmin && this.supabasePublic);
  }

  getAuthCapabilities(): {
    primaryProvider: 'supabase_auth' | 'local_test_fallback';
    supabaseAdminReady: boolean;
    supabasePublicAuthReady: boolean;
    googleOAuthConfigured: boolean;
    defaultRedirectUri: string;
    allowedRedirectOrigins: string[];
    productionStrictMode: boolean;
    supportedAccountTypes: readonly UserRole[];
  } {
    return {
      primaryProvider: this.isPrimarySupabaseAuthActive()
        ? 'supabase_auth'
        : 'local_test_fallback',
      supabaseAdminReady: Boolean(this.supabaseAdmin),
      supabasePublicAuthReady: Boolean(this.supabasePublic),
      googleOAuthConfigured: Boolean(this.supabaseUrl),
      defaultRedirectUri: this.defaultRedirectUri,
      allowedRedirectOrigins: Array.from(this.allowedRedirectOrigins),
      productionStrictMode: this.nodeEnv === 'production',
      supportedAccountTypes: ['student', 'admin', 'data_manager'] as const,
    };
  }

  hashPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `scrypt$${salt}$${derived}`;
  }

  verifyPassword(password: string, storedHash: string): boolean {
    const parts = storedHash.split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const [, salt, expectedHex] = parts;
    if (!salt || !expectedHex) return false;
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  private hashOpaqueToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  }

  issueToken(user: AuthUser): { token: string; expiresAt: string } {
    const nowSec = Math.floor(Date.now() / 1000);
    const expSec = nowSec + TOKEN_TTL_SECONDS;
    const payload: TokenPayload = {
      sub: user.userId,
      email: user.email,
      role: user.role,
      syncSubjectId: user.syncSubjectId,
      jti: crypto.randomUUID(),
      iss: 'ananta-ai',
      aud: 'ananta-session',
      iat: nowSec,
      exp: expSec,
    };
    const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'ANANTA' }));
    const body = base64UrlEncode(JSON.stringify(payload));
    const sig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(`${header}.${body}`)
      .digest('base64url');
    return {
      token: `${header}.${body}.${sig}`,
      expiresAt: new Date(expSec * 1000).toISOString(),
    };
  }

  /**
   * Synchronizes an authenticated Supabase user into `public.users` and seeds
   * their persistent `student_profiles` row without trusting client-supplied roles.
   */
  async syncSupabaseUser(
    supaUser: SupabaseAuthProviderUser,
    providerLabel: 'supabase' | 'google' = 'supabase',
  ): Promise<AuthUser & { emailVerified: boolean }> {
    const email = (supaUser.email ?? '').trim().toLowerCase();
    if (!email) {
      throw new Error('SUPABASE_USER_EMAIL_MISSING');
    }

    const displayName = String(
      supaUser.user_metadata?.full_name ??
        supaUser.user_metadata?.display_name ??
        supaUser.user_metadata?.name ??
        email.split('@')[0],
    )
      .trim()
      .slice(0, 100);

    const supabaseUid = isUuid(supaUser.id) ? supaUser.id : null;
    const rawAppRole = supaUser.app_metadata?.role;
    const appRole: UserRole =
      rawAppRole === 'admin'
        ? 'admin'
        : rawAppRole === 'data_manager'
          ? 'data_manager'
          : 'student';
    const isVerified = Boolean(supaUser.email_confirmed_at || providerLabel === 'google');

    const existing = await this.db.query<{
      user_id: string;
      email: string;
      display_name: string;
      role: UserRole;
      sync_subject_id: string;
      email_verified: boolean;
    }>(
      `SELECT user_id, email, display_name, role, sync_subject_id, COALESCE(email_verified, FALSE) AS email_verified
       FROM users
       WHERE ($1::uuid IS NOT NULL AND supabase_user_id = $1::uuid)
          OR email = $2
       LIMIT 1`,
      [supabaseUid, email],
    );

    if (existing.rows[0]) {
      const r = existing.rows[0];
      await this.db.query(
        `UPDATE users
         SET supabase_user_id = COALESCE(supabase_user_id, $2::uuid),
             role = CASE WHEN $5::text <> 'student' THEN $5::text ELSE role END,
             auth_provider = $3,
             last_oauth_provider = CASE WHEN $3 = 'google' THEN 'google' ELSE last_oauth_provider END,
             email_verified = email_verified OR $4,
             last_login_at = NOW()
         WHERE user_id = $1`,
        [r.user_id, supabaseUid, providerLabel, isVerified, appRole],
      );

      // Ensure student_profiles record stays connected with latest verified name & email
      await this.db.query(
        `INSERT INTO student_profiles (sync_subject_id, user_id, full_name, email, updated_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (sync_subject_id) DO UPDATE SET
           user_id = COALESCE(student_profiles.user_id, $2),
           full_name = COALESCE(NULLIF(student_profiles.full_name, ''), $3),
           email = COALESCE(NULLIF(student_profiles.email, ''), $4)`,
        [r.sync_subject_id, r.user_id, displayName || r.display_name, email],
      );

      return {
        userId: r.user_id,
        email: r.email,
        displayName: r.display_name,
        role: appRole !== 'student' ? appRole : r.role,
        syncSubjectId: r.sync_subject_id,
        emailVerified: Boolean(r.email_verified || isVerified),
      };
    }

    const randomPassHash = this.hashPassword(crypto.randomBytes(24).toString('hex'));
    const syncSubjectId = supabaseUid ?? crypto.randomUUID();
    const inserted = await this.db.query<{
      user_id: string;
      email: string;
      display_name: string;
      role: UserRole;
      sync_subject_id: string;
      email_verified: boolean;
    }>(
      `INSERT INTO users (
         email, display_name, password_hash, role, sync_subject_id,
         email_verified, supabase_user_id, auth_provider, last_oauth_provider, last_login_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::uuid, $8, $9, NOW())
       RETURNING user_id, email, display_name, role, sync_subject_id, email_verified`,
      [
        email,
        displayName || email.split('@')[0],
        randomPassHash,
        appRole,
        syncSubjectId,
        isVerified,
        supabaseUid,
        providerLabel,
        providerLabel === 'google' ? 'google' : null,
      ],
    );
    const r = inserted.rows[0]!;

    await this.db.query(
      `INSERT INTO student_profiles (sync_subject_id, user_id, full_name, email, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (sync_subject_id) DO NOTHING`,
      [r.sync_subject_id, r.user_id, r.display_name, r.email],
    );

    return {
      userId: r.user_id,
      email: r.email,
      displayName: r.display_name,
      role: r.role,
      syncSubjectId: r.sync_subject_id,
      emailVerified: Boolean(r.email_verified),
    };
  }

  async verifyToken(token: string): Promise<AuthUser | null> {
    if (!token.trim()) return null;

    // 1. Always enforce immediate logout revocation for any token digest or JTI
    const tokenDigest = this.hashOpaqueToken(token);
    const revokedByDigest = await this.db.query<{ token_jti: string }>(
      'SELECT token_jti FROM revoked_tokens WHERE token_jti = $1 LIMIT 1',
      [tokenDigest],
    );
    if (revokedByDigest.rows.length > 0) {
      return null;
    }

    // 2. Check local HMAC test token structure cleanly (used in isolated unit tests or legacy sessions)
    const segments = token.split('.');
    if (segments.length === 3) {
      const [header, body, providedSig] = segments;
      if (header && body && providedSig) {
        const expectedSig = crypto
          .createHmac('sha256', this.signingSecret)
          .update(`${header}.${body}`)
          .digest('base64url');
        const a = Buffer.from(providedSig, 'utf8');
        const b = Buffer.from(expectedSig, 'utf8');
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
          try {
            const headerObj = JSON.parse(base64UrlDecode(header).toString('utf8')) as {
              alg?: unknown;
            };
            if (headerObj.alg !== 'HS256') {
              return null;
            }
            const payload = JSON.parse(base64UrlDecode(body).toString('utf8')) as TokenPayload;
            const nowSec = Math.floor(Date.now() / 1000);
            if (!payload.sub || !payload.jti || typeof payload.exp !== 'number' || payload.exp <= nowSec) {
              return null;
            }
            if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 30) {
              return null;
            }
            if (payload.iss !== undefined && payload.iss !== 'ananta-ai') {
              return null;
            }
            if (payload.aud !== undefined && payload.aud !== 'ananta-session') {
              return null;
            }
            const revoked = await this.db.query<{ token_jti: string }>(
              'SELECT token_jti FROM revoked_tokens WHERE token_jti = $1 LIMIT 1',
              [payload.jti],
            );
            if (revoked.rows.length > 0) return null;

            const userRes = await this.db.query<{
              user_id: string;
              email: string;
              display_name: string;
              role: UserRole;
              sync_subject_id: string;
              session_revoked_before: string | Date | null;
            }>(
              'SELECT user_id, email, display_name, role, sync_subject_id, session_revoked_before FROM users WHERE user_id = $1 LIMIT 1',
              [payload.sub],
            );
            const row = userRes.rows[0];
            if (!row) return null;
            if (row.session_revoked_before) {
              const revokedBeforeSec = Math.floor(new Date(row.session_revoked_before).getTime() / 1000);
              if (payload.iat < revokedBeforeSec) {
                return null;
              }
            }
            return {
              userId: row.user_id,
              email: row.email,
              displayName: row.display_name,
              role: row.role,
              syncSubjectId: row.sync_subject_id,
            };
          } catch {
            return null;
          }
        }
      }
    }

    // 3. Primary identity verification via Supabase Auth JWT
    const supaVerifier = this.supabaseAdmin ?? this.supabasePublic;
    if (supaVerifier) {
      return this.verifySupabaseBearer(token, supaVerifier);
    }
    return null;
  }

  async register(input: {
    email: string;
    password: string;
    displayName: string;
    redirectTo?: string;
    acceptedTermsAndPrivacy?: boolean;
  }): Promise<AuthSessionResult> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const displayName = input.displayName.trim();
    const acceptedLegal = Boolean(input.acceptedTermsAndPrivacy);

    if (this.supabasePublic) {
      const redirectCheck = this.validateRedirectUri(input.redirectTo);
      const { data, error } = await this.supabasePublic.auth.signUp({
        email: normalizedEmail,
        password: input.password,
        options: {
          data: { display_name: displayName, full_name: displayName },
          emailRedirectTo: redirectCheck.resolved,
        },
      });
      if (error) {
        if (/already registered|already exists/i.test(error.message)) {
          throw new Error('EMAIL_ALREADY_REGISTERED');
        }
        throw new Error(`SUPABASE_SIGNUP_FAILED: ${error.message}`);
      }
      if (!data.user) {
        throw new Error('SUPABASE_SIGNUP_FAILED: User not returned.');
      }
      const synced = await this.syncSupabaseUser(data.user as SupabaseAuthProviderUser, 'supabase');
      if (acceptedLegal) {
        await this.db.query(
          `UPDATE users
           SET terms_accepted_at = COALESCE(terms_accepted_at, NOW()),
               privacy_accepted_at = COALESCE(privacy_accepted_at, NOW())
           WHERE user_id = $1`,
          [synced.userId],
        );
      }
      const session = data.session as SupabaseAuthSessionData | null;
      return {
        user: {
          userId: synced.userId,
          email: synced.email,
          displayName: synced.displayName,
          role: synced.role,
          syncSubjectId: synced.syncSubjectId,
        },
        token: session?.access_token ?? '',
        refreshToken: session?.refresh_token ?? null,
        expiresAt: session?.expires_at
          ? new Date(session.expires_at * 1000).toISOString()
          : new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString(),
        authProvider: 'supabase',
        emailVerified: synced.emailVerified,
        emailVerificationRequired: !session?.access_token,
      };
    }

    if (this.nodeEnv === 'production') {
      throw new Error('PRODUCTION_SUPABASE_AUTH_NOT_CONFIGURED');
    }

    // Local development/test adapter when Supabase public anon client is absent
    const existing = await this.db.query<{ user_id: string }>(
      'SELECT user_id FROM users WHERE email = $1 LIMIT 1',
      [normalizedEmail],
    );
    if (existing.rows.length > 0) {
      throw new Error('EMAIL_ALREADY_REGISTERED');
    }

    const passwordHash = this.hashPassword(input.password);
    const syncSubjectId = crypto.randomUUID();
    const inserted = await this.db.query<{
      user_id: string;
      email: string;
      display_name: string;
      role: UserRole;
      sync_subject_id: string;
    }>(
      `INSERT INTO users (
         email, display_name, password_hash, role, sync_subject_id, auth_provider,
         terms_accepted_at, privacy_accepted_at
       )
       VALUES (
         $1, $2, $3, 'student', $4, 'local_test',
         CASE WHEN $5 THEN NOW() ELSE NULL END,
         CASE WHEN $5 THEN NOW() ELSE NULL END
       )
       RETURNING user_id, email, display_name, role, sync_subject_id`,
      [normalizedEmail, displayName, passwordHash, syncSubjectId, acceptedLegal],
    );

    const row = inserted.rows[0]!;
    await this.db.query(
      `INSERT INTO student_profiles (sync_subject_id, user_id, full_name, email, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (sync_subject_id) DO NOTHING`,
      [row.sync_subject_id, row.user_id, row.display_name, row.email],
    );

    const user: AuthUser = {
      userId: row.user_id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      syncSubjectId: row.sync_subject_id,
    };
    const issued = this.issueToken(user);
    return {
      user,
      ...issued,
      refreshToken: null,
      authProvider: 'local_test',
      emailVerified: false,
    };
  }

  async login(input: {
    email: string;
    password: string;
  }): Promise<AuthSessionResult> {
    const normalizedEmail = input.email.trim().toLowerCase();

    if (this.supabasePublic) {
      const { data, error } = await this.supabasePublic.auth.signInWithPassword({
        email: normalizedEmail,
        password: input.password,
      });
      if (error || !data.session || !data.user) {
        throw new Error('INVALID_CREDENTIALS');
      }
      const synced = await this.syncSupabaseUser(data.user as SupabaseAuthProviderUser, 'supabase');
      return {
        user: {
          userId: synced.userId,
          email: synced.email,
          displayName: synced.displayName,
          role: synced.role,
          syncSubjectId: synced.syncSubjectId,
        },
        token: data.session.access_token,
        refreshToken: data.session.refresh_token,
        expiresAt: data.session.expires_at
          ? new Date(data.session.expires_at * 1000).toISOString()
          : new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString(),
        authProvider: 'supabase',
        emailVerified: synced.emailVerified,
      };
    }

    if (this.nodeEnv === 'production') {
      throw new Error('PRODUCTION_SUPABASE_AUTH_NOT_CONFIGURED');
    }

    const res = await this.db.query<{
      user_id: string;
      email: string;
      display_name: string;
      password_hash: string;
      role: UserRole;
      sync_subject_id: string;
      email_verified: boolean;
    }>(
      `SELECT user_id, email, display_name, password_hash, role, sync_subject_id, COALESCE(email_verified, FALSE) AS email_verified
       FROM users WHERE email = $1 LIMIT 1`,
      [normalizedEmail],
    );
    const row = res.rows[0];
    if (!row || !this.verifyPassword(input.password, row.password_hash)) {
      throw new Error('INVALID_CREDENTIALS');
    }

    await this.db.query('UPDATE users SET last_login_at = NOW() WHERE user_id = $1', [
      row.user_id,
    ]);

    const user: AuthUser = {
      userId: row.user_id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      syncSubjectId: row.sync_subject_id,
    };
    const issued = this.issueToken(user);
    return {
      user,
      ...issued,
      refreshToken: null,
      authProvider: 'local_test',
      emailVerified: Boolean(row.email_verified),
    };
  }

  async getGoogleOAuthUrl(redirectTo?: string): Promise<{
    available: boolean;
    url: string | null;
    redirectTo: string;
    reason?: string;
  }> {
    const check = this.validateRedirectUri(redirectTo);
    if (!check.valid) {
      return {
        available: false,
        url: null,
        redirectTo: check.resolved,
        reason: check.reason ?? 'Unauthorized redirect URL.',
      };
    }
    const targetRedirect = check.resolved;
    if (this.supabasePublic) {
      const { data, error } = await this.supabasePublic.auth.signInWithOAuth({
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
          redirectTo: targetRedirect,
          reason: error?.message ?? 'Supabase Google OAuth URL generation failed.',
        };
      }
      return { available: true, url: data.url, redirectTo: targetRedirect };
    }

    if (this.supabaseUrl) {
      const authorizeUrl = `${this.supabaseUrl}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(targetRedirect)}&access_type=offline&prompt=consent`;
      return { available: true, url: authorizeUrl, redirectTo: targetRedirect };
    }

    return {
      available: false,
      url: null,
      redirectTo: targetRedirect,
      reason: 'SUPABASE_URL is not configured in server/.env.',
    };
  }

  async completeGoogleOAuthCallback(input: {
    code?: string;
    accessToken?: string;
    refreshToken?: string;
  }): Promise<AuthSessionResult> {
    if (input.code && this.supabasePublic) {
      const { data, error } = await this.supabasePublic.auth.exchangeCodeForSession(input.code);
      if (error || !data.session || !data.user) {
        throw new Error(`OAUTH_CODE_EXCHANGE_FAILED: ${error?.message ?? 'Invalid authorization code.'}`);
      }
      const synced = await this.syncSupabaseUser(data.user as SupabaseAuthProviderUser, 'google');
      return {
        user: {
          userId: synced.userId,
          email: synced.email,
          displayName: synced.displayName,
          role: synced.role,
          syncSubjectId: synced.syncSubjectId,
        },
        token: data.session.access_token,
        refreshToken: data.session.refresh_token,
        expiresAt: data.session.expires_at
          ? new Date(data.session.expires_at * 1000).toISOString()
          : new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString(),
        authProvider: 'google',
        emailVerified: true,
      };
    }

    const token = (input.accessToken ?? '').trim();
    const verifier = this.supabaseAdmin ?? this.supabasePublic;
    if (!token || !verifier) {
      throw new Error('OAUTH_SESSION_VERIFICATION_UNAVAILABLE');
    }

    const { data, error } = await verifier.auth.getUser(token);
    if (error || !data?.user?.email) {
      throw new Error('OAUTH_TOKEN_INVALID');
    }
    const synced = await this.syncSupabaseUser(data.user as SupabaseAuthProviderUser, 'google');
    let expiresAtIso = new Date(Date.now() + 3600 * 1000).toISOString();
    const jwtParts = token.split('.');
    if (jwtParts.length === 3 && jwtParts[1]) {
      try {
        const claims = JSON.parse(base64UrlDecode(jwtParts[1]).toString('utf8')) as { exp?: number };
        if (typeof claims.exp === 'number' && Number.isFinite(claims.exp) && claims.exp * 1000 > Date.now()) {
          expiresAtIso = new Date(claims.exp * 1000).toISOString();
        }
      } catch {
        // Ignore non-JWT token segments
      }
    }
    return {
      user: {
        userId: synced.userId,
        email: synced.email,
        displayName: synced.displayName,
        role: synced.role,
        syncSubjectId: synced.syncSubjectId,
      },
      token,
      refreshToken: input.refreshToken ?? null,
      expiresAt: expiresAtIso,
      authProvider: 'google',
      emailVerified: true,
    };
  }

  async refreshSession(refreshToken: string): Promise<AuthSessionResult | null> {
    if (!this.supabasePublic || !refreshToken.trim()) return null;
    const { data, error } = await this.supabasePublic.auth.refreshSession({
      refresh_token: refreshToken.trim(),
    });
    if (error || !data.session || !data.user) return null;
    const synced = await this.syncSupabaseUser(data.user as SupabaseAuthProviderUser, 'supabase');
    return {
      user: {
        userId: synced.userId,
        email: synced.email,
        displayName: synced.displayName,
        role: synced.role,
        syncSubjectId: synced.syncSubjectId,
      },
      token: data.session.access_token,
      refreshToken: data.session.refresh_token,
      expiresAt: data.session.expires_at
        ? new Date(data.session.expires_at * 1000).toISOString()
        : new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString(),
      authProvider: 'supabase',
      emailVerified: synced.emailVerified,
    };
  }

  async logout(token: string): Promise<void> {
    if (!token.trim()) return;
    if (this.supabaseAdmin) {
      try {
        await this.supabaseAdmin.auth.admin.signOut(token, 'global');
      } catch {
        // Record token digest locally even if network signOut fails or token is local
      }
    }

    const tokenDigest = this.hashOpaqueToken(token);
    const defaultExpiry = new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString();
    await this.db.query(
      `INSERT INTO revoked_tokens (token_jti, expires_at)
       VALUES ($1, $2)
       ON CONFLICT (token_jti) DO NOTHING`,
      [tokenDigest, defaultExpiry],
    );

    const segments = token.split('.');
    if (segments.length !== 3 || !segments[1]) return;
    try {
      const payload = JSON.parse(base64UrlDecode(segments[1]).toString('utf8')) as Partial<TokenPayload>;
      if (payload.jti) {
        const expIso = payload.exp ? new Date(payload.exp * 1000).toISOString() : defaultExpiry;
        await this.db.query(
          `INSERT INTO revoked_tokens (token_jti, expires_at)
           VALUES ($1, $2)
           ON CONFLICT (token_jti) DO NOTHING`,
          [payload.jti, expIso],
        );
      }
    } catch {
      // Ignore malformed token payload
    }
  }

  /**
   * Revokes all active sessions across devices for the given user, both locally
   * via `users.session_revoked_before` and globally via Supabase Auth admin signOut.
   */
  async logoutAll(
    userId: string,
    currentToken?: string | null,
  ): Promise<{ loggedOutAll: boolean; revokedAt: string }> {
    const res = await this.db.query<{ session_revoked_before: string | Date }>(
      `UPDATE users
       SET session_revoked_before = NOW()
       WHERE user_id = $1::uuid
       RETURNING session_revoked_before`,
      [userId],
    );
    if (currentToken?.trim()) {
      await this.logout(currentToken.trim());
    }
    const revokedAt = res.rows[0]?.session_revoked_before
      ? new Date(res.rows[0].session_revoked_before).toISOString()
      : new Date().toISOString();
    return { loggedOutAll: true, revokedAt };
  }

  /**
   * Assigns an authorized role (`student`, `data_manager`, or `admin`).
   * Must only be invoked by an authenticated administrator.
   */
  async assignUserRole(targetUserId: string, nextRole: UserRole): Promise<AuthUser> {
    const res = await this.db.query<{
      user_id: string;
      email: string;
      display_name: string;
      role: UserRole;
      sync_subject_id: string;
      supabase_user_id: string | null;
    }>(
      `UPDATE users
       SET role = $2
       WHERE user_id = $1::uuid
       RETURNING user_id, email, display_name, role, sync_subject_id, supabase_user_id`,
      [targetUserId, nextRole],
    );
    const row = res.rows[0];
    if (!row) {
      throw new Error('USER_NOT_FOUND');
    }
    if (this.supabaseAdmin && row.supabase_user_id) {
      await this.supabaseAdmin.auth.admin.updateUserById(row.supabase_user_id, {
        app_metadata: { role: nextRole },
      });
    }
    return {
      userId: row.user_id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      syncSubjectId: row.sync_subject_id,
    };
  }

  /**
   * Permanently deletes the authenticated user's account and all owned personal data
   * across Supabase Auth and PostgreSQL while preserving anonymized catalog/audit integrity.
   */
  async deleteAccount(userId: string): Promise<{ deleted: boolean; email: string | null }> {
    const userRes = await this.db.query<{
      user_id: string;
      email: string;
      sync_subject_id: string;
      supabase_user_id: string | null;
    }>(
      `SELECT user_id, email, sync_subject_id, supabase_user_id
       FROM users
       WHERE user_id = $1::uuid
       LIMIT 1`,
      [userId],
    );
    const userRow = userRes.rows[0];
    if (!userRow) {
      return { deleted: false, email: null };
    }

    await this.db.transaction(async (tx) => {
      await tx.query(
        'DELETE FROM application_status_history WHERE sync_subject_id = $1::uuid OR user_id = $2::uuid',
        [userRow.sync_subject_id, userRow.user_id],
      );
      await tx.query(
        'DELETE FROM application_checklists WHERE sync_subject_id = $1::uuid OR user_id = $2::uuid',
        [userRow.sync_subject_id, userRow.user_id],
      );
      await tx.query(
        'DELETE FROM eligibility_assessments WHERE sync_subject_id = $1::uuid OR user_id = $2::uuid',
        [userRow.sync_subject_id, userRow.user_id],
      );
      await tx.query(
        'DELETE FROM saved_opportunities WHERE sync_subject_id = $1::uuid OR user_id = $2::uuid',
        [userRow.sync_subject_id, userRow.user_id],
      );
      await tx.query(
        'DELETE FROM user_applications WHERE sync_subject_id = $1::uuid OR user_id = $2::uuid',
        [userRow.sync_subject_id, userRow.user_id],
      );
      await tx.query(
        'DELETE FROM student_document_metadata WHERE sync_subject_id = $1::uuid OR user_id = $2::uuid',
        [userRow.sync_subject_id, userRow.user_id],
      );
      await tx.query(
        'DELETE FROM in_app_notifications WHERE sync_subject_id = $1::uuid OR user_id = $2::uuid',
        [userRow.sync_subject_id, userRow.user_id],
      );
      await tx.query(
        'DELETE FROM notification_preferences WHERE sync_subject_id = $1::uuid OR user_id = $2::uuid',
        [userRow.sync_subject_id, userRow.user_id],
      );
      await tx.query(
        'DELETE FROM chat_sessions WHERE sync_subject_id = $1::uuid OR user_id = $2::uuid',
        [userRow.sync_subject_id, userRow.user_id],
      );
      await tx.query(
        'DELETE FROM universal_sessions WHERE sync_subject_id = $1::uuid OR user_id = $2::uuid',
        [userRow.sync_subject_id, userRow.user_id],
      );
      await tx.query(
        'DELETE FROM application_prep_events WHERE sync_subject_id = $1',
        [userRow.sync_subject_id],
      );
      await tx.query(
        'DELETE FROM student_profiles WHERE sync_subject_id = $1::uuid OR user_id = $2::uuid',
        [userRow.sync_subject_id, userRow.user_id],
      );
      await tx.query('DELETE FROM users WHERE user_id = $1::uuid', [userRow.user_id]);
    });

    if (this.supabaseAdmin && userRow.supabase_user_id) {
      await this.supabaseAdmin.auth.admin.deleteUser(userRow.supabase_user_id);
    }

    return { deleted: true, email: userRow.email };
  }

  async createEmailVerificationToken(userId: string): Promise<{
    verificationToken: string;
    email: string;
    alreadyVerified: boolean;
    sentViaSupabase?: boolean;
  }> {
    const res = await this.db.query<{ email: string; email_verified: boolean }>(
      `SELECT email, COALESCE(email_verified, FALSE) AS email_verified FROM users WHERE user_id = $1 LIMIT 1`,
      [userId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new Error('USER_NOT_FOUND');
    }

    if (this.supabasePublic && !row.email_verified) {
      const { error } = await this.supabasePublic.auth.resend({
        type: 'signup',
        email: row.email,
        options: { emailRedirectTo: this.defaultRedirectUri },
      });
      if (!error) {
        return {
          verificationToken: 'sent_via_supabase_email',
          email: row.email,
          alreadyVerified: false,
          sentViaSupabase: true,
        };
      }
    }

    const rawToken = crypto.randomBytes(24).toString('hex');
    await this.db.query(
      `UPDATE users SET email_verification_token_hash = $2 WHERE user_id = $1`,
      [userId, this.hashOpaqueToken(rawToken)],
    );
    return {
      verificationToken: rawToken,
      email: row.email,
      alreadyVerified: Boolean(row.email_verified),
      sentViaSupabase: false,
    };
  }

  async verifyEmailWithToken(verificationToken: string): Promise<{ verified: boolean; email: string | null }> {
    const tokenHash = this.hashOpaqueToken(verificationToken.trim());
    const res = await this.db.query<{ user_id: string; email: string }>(
      `UPDATE users
       SET email_verified = TRUE,
           email_verification_token_hash = NULL
       WHERE email_verification_token_hash = $1
       RETURNING user_id, email`,
      [tokenHash],
    );
    if (res.rows.length === 0) {
      return { verified: false, email: null };
    }
    return { verified: true, email: res.rows[0]!.email };
  }

  async requestPasswordReset(email: string, redirectTo?: string): Promise<{
    accepted: boolean;
    resetToken: string | null;
    expiresAt: string | null;
    sentViaSupabase?: boolean;
  }> {
    const normalizedEmail = email.trim().toLowerCase();
    if (this.supabasePublic) {
      await this.supabasePublic.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo: redirectTo || this.defaultRedirectUri,
      });
      return { accepted: true, resetToken: null, expiresAt: null, sentViaSupabase: true };
    }

    const res = await this.db.query<{ user_id: string }>(
      `SELECT user_id FROM users WHERE email = $1 LIMIT 1`,
      [normalizedEmail],
    );
    if (res.rows.length === 0) {
      return { accepted: true, resetToken: null, expiresAt: null };
    }
    const rawReset = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    await this.db.query(
      `UPDATE users
       SET password_reset_token_hash = $2,
           password_reset_expires_at = $3
       WHERE user_id = $1`,
      [res.rows[0]!.user_id, this.hashOpaqueToken(rawReset), expiresAt],
    );
    return { accepted: true, resetToken: rawReset, expiresAt, sentViaSupabase: false };
  }

  async resetPasswordWithToken(input: {
    email: string;
    resetToken: string;
    newPassword: string;
  }): Promise<boolean> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const tokenHash = this.hashOpaqueToken(input.resetToken.trim());
    const res = await this.db.query<{
      user_id: string;
      password_reset_expires_at: string | Date | null;
    }>(
      `SELECT user_id, password_reset_expires_at
       FROM users
       WHERE email = $1 AND password_reset_token_hash = $2
       LIMIT 1`,
      [normalizedEmail, tokenHash],
    );
    const row = res.rows[0];
    if (!row || !row.password_reset_expires_at) {
      return false;
    }
    if (new Date(row.password_reset_expires_at).getTime() < Date.now()) {
      return false;
    }
    const newHash = this.hashPassword(input.newPassword);
    await this.db.query(
      `UPDATE users
       SET password_hash = $2,
           password_reset_token_hash = NULL,
           password_reset_expires_at = NULL
       WHERE user_id = $1`,
      [row.user_id, newHash],
    );
    return true;
  }

  /**
   * Updates the authenticated Supabase user's password after recovery or active session.
   */
  async updatePasswordForAuthenticatedUser(userId: string, newPassword: string): Promise<boolean> {
    const res = await this.db.query<{ supabase_user_id: string | null }>(
      `SELECT supabase_user_id FROM users WHERE user_id = $1 LIMIT 1`,
      [userId],
    );
    const supabaseUid = res.rows[0]?.supabase_user_id;
    if (this.supabaseAdmin && supabaseUid) {
      const { error } = await this.supabaseAdmin.auth.admin.updateUserById(supabaseUid, {
        password: newPassword,
      });
      if (!error) return true;
    }
    const newHash = this.hashPassword(newPassword);
    await this.db.query(`UPDATE users SET password_hash = $2 WHERE user_id = $1`, [userId, newHash]);
    return true;
  }

  /**
   * Validates a Supabase Auth access JWT server-side via `@supabase/supabase-js` and
   * provisions/links the local `users` record cleanly without trusting unverified claims.
   */
  async verifySupabaseBearer(
    token: string,
    supabaseClient?: {
      auth: {
        getUser: (jwt: string) => Promise<{
          data: { user: SupabaseAuthProviderUser | null };
          error: { message: string } | null;
        }>;
      };
    },
  ): Promise<AuthUser | null> {
    if (!supabaseClient || !token.trim()) return null;
    try {
      const tokenDigest = this.hashOpaqueToken(token);
      const revoked = await this.db.query<{ token_jti: string }>(
        'SELECT token_jti FROM revoked_tokens WHERE token_jti = $1 LIMIT 1',
        [tokenDigest],
      );
      if (revoked.rows.length > 0) return null;

      // Defense-in-depth JWT header & claim validation (alg, exp, nbf, aud, iss)
      // alongside Supabase Auth server-side signature verification (`auth.getUser`).
      const jwtSegments = token.split('.');
      let decodedJwtIat: number | undefined;
      if (jwtSegments.length === 3 && jwtSegments[0] && jwtSegments[1] && jwtSegments[2]) {
        try {
          const headerObj = JSON.parse(base64UrlDecode(jwtSegments[0]).toString('utf8')) as {
            alg?: unknown;
          };
          const alg = typeof headerObj.alg === 'string' ? headerObj.alg.trim().toLowerCase() : '';
          if (!alg || alg === 'none') {
            return null;
          }
          const claims = JSON.parse(base64UrlDecode(jwtSegments[1]).toString('utf8')) as {
            exp?: unknown;
            nbf?: unknown;
            iss?: unknown;
            aud?: unknown;
            iat?: unknown;
          };
          const nowSec = Math.floor(Date.now() / 1000);
          if (typeof claims.exp === 'number' && claims.exp <= nowSec) {
            return null;
          }
          if (typeof claims.nbf === 'number' && claims.nbf > nowSec + 30) {
            return null;
          }
          if (typeof claims.aud === 'string' && claims.aud !== 'authenticated') {
            return null;
          }
          if (
            Array.isArray(claims.aud) &&
            !claims.aud.some((entry) => entry === 'authenticated')
          ) {
            return null;
          }
          if (
            this.supabaseUrl &&
            typeof claims.iss === 'string' &&
            claims.iss.trim().replace(/\/+$/, '') !== `${this.supabaseUrl}/auth/v1`
          ) {
            return null;
          }
          if (typeof claims.iat === 'number') {
            decodedJwtIat = claims.iat;
          }
        } catch {
          return null;
        }
      }

      const { data, error } = await supabaseClient.auth.getUser(token);
      if (error || !data?.user?.email) return null;
      const providerHint =
        data.user.app_metadata?.provider === 'google' ? 'google' : 'supabase';
      const synced = await this.syncSupabaseUser(data.user, providerHint);

      // Enforce logout-all session_revoked_before even for active Supabase JWTs
      if (typeof decodedJwtIat === 'number') {
        const revRes = await this.db.query<{ session_revoked_before: string | Date | null }>(
          'SELECT session_revoked_before FROM users WHERE user_id = $1::uuid LIMIT 1',
          [synced.userId],
        );
        const revBefore = revRes.rows[0]?.session_revoked_before;
        if (revBefore && decodedJwtIat < Math.floor(new Date(revBefore).getTime() / 1000)) {
          return null;
        }
      }

      return {
        userId: synced.userId,
        email: synced.email,
        displayName: synced.displayName,
        role: synced.role,
        syncSubjectId: synced.syncSubjectId,
      };
    } catch {
      return null;
    }
  }
}
