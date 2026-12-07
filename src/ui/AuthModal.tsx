import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  GraduationCap,
  Lock,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  deleteAccountSession,
  fetchGoogleAuthStatus,
  loginAccount,
  logoutAccount,
  logoutAllSessions,
  registerAccount,
  requestPasswordResetAccount,
  resetPasswordWithTokenAccount,
  startGoogleOAuthFlow,
} from '../agents/remoteCatalogClient';
import type { AuthUser } from '../domain/schemas';
import { useAccessibleModal } from './hooks/useAccessibleModal';
import { Button } from './primitives/Button';
import { StatusBadge } from './primitives/StatusBadge';

interface AuthModalProps {
  open: boolean;
  currentUser: AuthUser | null;
  authToken: string | null;
  externalError?: string | null;
  onClearExternalError?: () => void;
  onClose: () => void;
  onAuthenticated: (
    user: AuthUser,
    token: string,
    refreshToken?: string | null,
    expiresAt?: string,
    authProvider?: 'supabase' | 'google' | 'local_test',
  ) => void;
  onLoggedOut: (reason?: string) => void;
}

const ROLE_LABELS: Record<AuthUser['role'], string> = {
  student: 'STUDENT',
  admin: 'ADMINISTRATOR',
  data_manager: 'AUTHORIZED DATA MANAGER',
};

export function AuthModal({
  open,
  currentUser,
  authToken,
  externalError,
  onClearExternalError,
  onClose,
  onAuthenticated,
  onLoggedOut,
}: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [acceptedTermsAndPrivacy, setAcceptedTermsAndPrivacy] = useState(false);
  const [legalDocOpen, setLegalDocOpen] = useState<'privacy' | 'terms' | null>(null);
  const [resetToken, setResetToken] = useState('');
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleRedirecting, setGoogleRedirecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googleStatusNote, setGoogleStatusNote] = useState<string | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletePhrase, setDeletePhrase] = useState('');
  const dialogContainerRef = useRef<HTMLDivElement | null>(null);

  useAccessibleModal({
    open,
    onClose,
    containerRef: dialogContainerRef,
  });

  useEffect(() => {
    if (!open || currentUser) return;
    let active = true;
    void fetchGoogleAuthStatus()
      .then((status) => {
        if (!active || !status) return;
        if (!status.configured) {
          setGoogleStatusNote('Google OAuth client keys are pending in server environment.');
        } else if (!status.supabaseOAuthReady) {
          setGoogleStatusNote('Google OAuth URL ready via Supabase Auth project.');
        } else {
          setGoogleStatusNote('Google OAuth verified and ready via Supabase Auth.');
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open, currentUser]);

  if (!open) return null;

  const activeError = error ?? externalError ?? null;

  const resetErrors = () => {
    setError(null);
    onClearExternalError?.();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetErrors();
    setResetSuccess(null);
    setSubmitting(true);
    try {
      if (mode === 'reset') {
        if (!resetToken.trim()) {
          const reqRes = await requestPasswordResetAccount(email);
          if (!reqRes.ok) {
            setError(reqRes.error ?? 'Failed to request reset.');
            return;
          }
          if (reqRes.resetTokenPreview) {
            setResetToken(reqRes.resetTokenPreview);
            setResetSuccess('Reset token generated for verification. Enter your new password below.');
          } else {
            setResetSuccess('If an account matches that email, a reset link or token has been sent.');
          }
          return;
        }
        if (password.length < 8) {
          setError('New password must be at least 8 characters.');
          return;
        }
        const doneRes = await resetPasswordWithTokenAccount({
          email: email.trim(),
          resetToken: resetToken.trim(),
          newPassword: password,
        });
        if (!doneRes.ok) {
          setError(doneRes.error ?? 'Unable to reset password.');
          return;
        }
        setMode('login');
        setResetToken('');
        setPassword('');
        setResetSuccess('Password updated cleanly. You can now sign in.');
        return;
      }

      if (mode === 'register') {
        if (displayName.trim().length < 2) {
          setError('Please enter your full name (at least 2 characters).');
          return;
        }
        if (password.length < 8) {
          setError('Password must be at least 8 characters.');
          return;
        }
        if (!acceptedTermsAndPrivacy) {
          setError('Please accept the Privacy Policy, Terms & Conditions, and consent notice to create an account.');
          return;
        }
        const res = await registerAccount({
          email: email.trim(),
          password,
          displayName: displayName.trim(),
          redirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
          acceptedTermsAndPrivacy,
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        if (res.data.emailVerificationRequired || !res.data.token) {
          setMode('login');
          setPassword('');
          setResetSuccess(
            'Account created! Check your email inbox for the Supabase verification link, then sign in.',
          );
          return;
        }
        onAuthenticated(
          res.data.user,
          res.data.token,
          res.data.refreshToken,
          res.data.expiresAt,
          res.data.authProvider,
        );
        onClose();
      } else {
        const res = await loginAccount({
          email: email.trim(),
          password,
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        onAuthenticated(
          res.data.user,
          res.data.token,
          res.data.refreshToken,
          res.data.expiresAt,
          res.data.authProvider,
        );
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    resetErrors();
    setGoogleRedirecting(true);
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
      const res = await startGoogleOAuthFlow(origin);
      if (!res.available || !res.url) {
        setError(res.reason ?? 'Google OAuth is not configured on this backend yet.');
        return;
      }
      if (typeof window !== 'undefined') {
        window.location.assign(res.url);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to launch Google OAuth sign-in.',
      );
    } finally {
      setGoogleRedirecting(false);
    }
  };

  const handleSignOut = async () => {
    setSubmitting(true);
    try {
      await logoutAccount(authToken);
      onLoggedOut('Signed out of this session');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogoutAllDevices = async () => {
    resetErrors();
    setSubmitting(true);
    try {
      const res = await logoutAllSessions(authToken);
      if (!res.ok) {
        setError(res.error ?? 'Failed to revoke all active sessions.');
        return;
      }
      onLoggedOut('Signed out from all active devices and sessions');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteAccount = async () => {
    resetErrors();
    if (deletePhrase.trim() !== 'DELETE MY ACCOUNT') {
      setError('Type DELETE MY ACCOUNT exactly to confirm permanent deletion.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await deleteAccountSession(authToken, deletePhrase.trim());
      if (!res.ok) {
        setError(res.error ?? 'Unable to delete account.');
        return;
      }
      setDeleteConfirmOpen(false);
      setDeletePhrase('');
      onLoggedOut('Your ANANTA AI account and cloud records have been permanently deleted');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/35 p-4 backdrop-blur-md"
    >
      <div
        ref={dialogContainerRef}
        className="glass-strip relative my-auto w-full max-w-lg rounded-[26px] border border-white/80 bg-white/88 p-6 shadow-[0_24px_64px_rgba(15,23,42,0.18)] backdrop-blur-2xl"
      >
        {/* Top Branding & Close Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] text-white shadow-[0_8px_18px_rgba(37,99,235,0.28)]">
              <GraduationCap className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold tracking-[0.14em] text-[#2563EB] uppercase">
                  ANANTA AI
                </span>
                <span className="text-[11px] font-medium text-slate-600">
                  Dream • Discover • Achieve
                </span>
              </div>
              <h2
                id="auth-modal-title"
                className="mt-0.5 flex items-center gap-1.5 text-lg font-bold tracking-tight text-slate-900"
              >
                <Lock className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
                {currentUser
                  ? 'Account & Session Security'
                  : mode === 'login'
                    ? 'Sign In to ANANTA AI'
                    : mode === 'register'
                      ? 'Create Your Student Account'
                      : 'Reset Account Password'}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account dialog"
            className="rounded-xl p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-2.5 text-xs leading-relaxed text-slate-600">
          Secured with Supabase Auth & Google OAuth. Your personal Document Vault continues working encrypted locally on your device.
        </p>

        {activeError && (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/90 px-3.5 py-2.5 text-xs text-rose-700"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{activeError}</span>
          </div>
        )}

        {currentUser ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-2xl border border-slate-200/80 bg-white/75 p-4 text-sm shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-slate-900">{currentUser.displayName}</p>
                <StatusBadge tone="success">{ROLE_LABELS[currentUser.role] ?? currentUser.role.toUpperCase()}</StatusBadge>
              </div>
              <p className="mt-1 text-xs text-slate-600">{currentUser.email}</p>
              <p className="mt-2.5 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Verified JWT session active with Row-Level Security data isolation.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Button
                variant="secondary"
                onClick={() => void handleSignOut()}
                disabled={submitting}
                className="justify-center"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Sign Out
              </Button>
              <Button
                variant="secondary"
                onClick={() => void handleLogoutAllDevices()}
                disabled={submitting}
                className="justify-center"
              >
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                Sign Out All Sessions
              </Button>
            </div>

            <div className="rounded-2xl border border-rose-200/80 bg-rose-50/50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-rose-800">Delete Account & Cloud Records</p>
                  <p className="text-[11px] text-rose-700/90">
                    Permanently erases your profile, saved schemes, applications, and chat history.
                  </p>
                </div>
                {!deleteConfirmOpen && (
                  <button
                    type="button"
                    onClick={() => setDeleteConfirmOpen(true)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Delete
                  </button>
                )}
              </div>

              {deleteConfirmOpen && (
                <div className="mt-3 space-y-2 border-t border-rose-200/80 pt-3">
                  <label
                    htmlFor="delete-account-confirm"
                    className="block text-[11px] font-medium text-rose-800"
                  >
                    Type <code>DELETE MY ACCOUNT</code> to confirm permanent erasure:
                  </label>
                  <input
                    id="delete-account-confirm"
                    type="text"
                    value={deletePhrase}
                    onChange={(e) => setDeletePhrase(e.target.value)}
                    placeholder="DELETE MY ACCOUNT"
                    className="w-full rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                  />
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setDeleteConfirmOpen(false);
                        setDeletePhrase('');
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      disabled={submitting || deletePhrase.trim() !== 'DELETE MY ACCOUNT'}
                      onClick={() => void handleDeleteAccount()}
                    >
                      {submitting ? 'Deleting…' : 'Confirm Permanent Delete'}
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <Button variant="secondary" onClick={onClose}>
                Close
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {/* Primary Google OAuth CTA */}
            {mode !== 'reset' && (
              <div className="rounded-2xl border border-blue-100/90 bg-gradient-to-br from-blue-50/80 to-white/80 p-3.5">
                <button
                  type="button"
                  disabled={submitting || googleRedirecting}
                  onClick={() => void handleGoogleSignIn()}
                  className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 shadow-xs transition hover:border-blue-300 hover:bg-blue-50/40 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  {googleRedirecting ? 'Connecting to Google OAuth…' : 'Continue with Google'}
                </button>
                <p className="mt-2 flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  {googleStatusNote ?? 'No Google passwords or credentials are ever stored.'}
                </p>
              </div>
            )}

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
              <div className="flex gap-1.5 rounded-xl border border-slate-200/80 bg-slate-100/70 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    resetErrors();
                  }}
                  className={`flex-1 cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    mode === 'login'
                      ? 'bg-white text-[#1D4ED8] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    resetErrors();
                    setResetSuccess(null);
                  }}
                  className={`flex-1 cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    mode === 'register'
                      ? 'bg-white text-[#1D4ED8] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Register
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('reset');
                    resetErrors();
                    setResetSuccess(null);
                  }}
                  className={`flex-1 cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    mode === 'reset'
                      ? 'bg-white text-[#1D4ED8] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Reset
                </button>
              </div>

              {mode === 'register' && (
                <div>
                  <label
                    htmlFor="auth-display-name"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    Full Name
                  </label>
                  <input
                    id="auth-display-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Priya Sharma"
                    className="w-full rounded-xl border border-slate-200 bg-white/90 px-3 py-2 text-sm text-slate-900 focus:border-[#2563EB] focus:outline-none"
                    required
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-email"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Email Address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="student@example.edu"
                  className="w-full rounded-xl border border-slate-200 bg-white/90 px-3 py-2 text-sm text-slate-900 focus:border-[#2563EB] focus:outline-none"
                  required
                />
              </div>

              {mode === 'reset' && (
                <div>
                  <label
                    htmlFor="auth-reset-token"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    Reset Token (leave empty first to request)
                  </label>
                  <input
                    id="auth-reset-token"
                    type="text"
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder="Paste reset token"
                    className="w-full rounded-xl border border-slate-200 bg-white/90 px-3 py-2 text-sm text-slate-900 focus:border-[#2563EB] focus:outline-none"
                  />
                </div>
              )}

              {(mode !== 'reset' || resetToken.trim().length > 0) && (
                <div>
                  <label
                    htmlFor="auth-password"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    {mode === 'reset'
                      ? 'New Password (min 8 chars)'
                      : `Password ${mode === 'register' ? '(min 8 chars)' : ''}`}
                  </label>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-slate-200 bg-white/90 px-3 py-2 pr-10 text-sm text-slate-900 focus:border-[#2563EB] focus:outline-none"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}

              {/* Consent, Privacy Policy & Terms */}
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 text-[11px] leading-relaxed text-slate-600">
                {mode === 'register' && (
                  <label className="mb-2 flex cursor-pointer items-start gap-2 font-medium text-slate-800">
                    <input
                      type="checkbox"
                      checked={acceptedTermsAndPrivacy}
                      onChange={(e) => setAcceptedTermsAndPrivacy(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
                    />
                    <span>
                      I accept ANANTA AI&apos;s Privacy Policy &amp; Terms &amp; Conditions, consent to student account storage, and confirm parental/guardian consent if under 18.
                    </span>
                  </label>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Public sign-up creates <strong>Student</strong> accounts only (Admins &amp; Data Managers require admin provisioning).
                  </span>
                  <div className="flex items-center gap-2 font-semibold text-[#2563EB]">
                    <button
                      type="button"
                      onClick={() => setLegalDocOpen((prev) => (prev === 'privacy' ? null : 'privacy'))}
                      className="inline-flex cursor-pointer items-center gap-1 hover:underline"
                    >
                      <FileText className="h-3 w-3" aria-hidden="true" />
                      Privacy Policy
                    </button>
                    <span>•</span>
                    <button
                      type="button"
                      onClick={() => setLegalDocOpen((prev) => (prev === 'terms' ? null : 'terms'))}
                      className="inline-flex cursor-pointer items-center gap-1 hover:underline"
                    >
                      Terms &amp; Conditions
                    </button>
                  </div>
                </div>

                {legalDocOpen === 'privacy' && (
                  <div className="mt-2 rounded-lg border border-blue-100 bg-white p-2.5 text-[11px] text-slate-700">
                    <strong>ANANTA AI Privacy Policy:</strong> Personal profile, family income, and education records are protected under Row-Level Security (RLS) by authenticated user ID. Raw uploaded documents stay encrypted locally in OPFS AES-GCM. Google passwords are never accessed or stored. Underage users (age &lt; 18) require explicit guardian consent before sensitive financial/family fields are stored.
                  </div>
                )}

                {legalDocOpen === 'terms' && (
                  <div className="mt-2 rounded-lg border border-blue-100 bg-white p-2.5 text-[11px] text-slate-700">
                    <strong>Terms &amp; Conditions:</strong> ANANTA AI assists discovery, eligibility explanation, and guided preparation for verified scholarships and government schemes. Official applications and final disbursements remain governed by respective official government/foundation portals. You may sign out all devices or delete your account permanently at any time.
                  </div>
                )}
              </div>

              {resetSuccess && (
                <p role="status" className="text-xs font-medium text-emerald-700">
                  {resetSuccess}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="secondary" onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={submitting || googleRedirecting}>
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  {submitting
                    ? 'Please wait…'
                    : mode === 'register'
                      ? 'Create Account'
                      : mode === 'reset'
                        ? resetToken.trim()
                          ? 'Update Password'
                          : 'Request Reset'
                        : 'Sign In'}
                </Button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
