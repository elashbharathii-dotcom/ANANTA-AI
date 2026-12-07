import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { loginAccount } from '../agents/remoteCatalogClient';
import { apiUrl } from '../config/api';
import type { AuthUser } from '../domain/schemas';
import { Button } from './primitives/Button';
import { StatusBadge } from './primitives/StatusBadge';

interface AdminDashboardPanelProps {
  currentUser?: AuthUser | null;
  authToken?: string | null;
  onAuthenticated?: (
    user: AuthUser,
    token: string,
    refreshToken?: string | null,
    expiresAt?: string,
    authProvider?: 'supabase' | 'google' | 'local_test',
  ) => void;
}

interface AdminDashboardData {
  publishedOpportunities: {
    officiallyVerified: number;
    awaitingVerification: number;
    expired: number;
    recent: Array<{
      id: string;
      title: string;
      provider: string;
      verificationStatus: string;
      integrationMode: string;
      deadlineAt: string | null;
    }>;
  };
  notificationsAndConsent: {
    notificationsShown: number;
    notificationsDismissed: number;
    consentsGranted: number;
    consentsRevoked: number;
  };
  applicationPrepAndSubmissions: {
    draftsPrepared: number;
    pendingUserConfirmations: number;
    successfulSubmissions: number;
    failedSubmissions: number;
    portalStatusBreakdown: Record<string, number>;
  };
  trackedApplications: Array<{
    applicationId: string;
    opportunityId: string;
    schemeId: string | null;
    portalName: string | null;
    portalStatus: string;
    receiptReference: string | null;
    submittedAt: string | null;
    nextActionAt: string | null;
  }>;
}

interface DataIntelligenceSummary {
  apiKeyConfigured: boolean;
  datasets: Array<{
    resourceId: string;
    sourceId: string;
    sourceName: string;
    datasetTitle: string;
    classification: string;
    officialDatasetUrl: string;
    originalSourceDoc: string;
    connectionStatus: string;
    lastTestedAt: string | null;
    lastSuccessfulSync: string | null;
    nextScheduledSync: string | null;
    lastHttpStatus: number | null;
    totalRecordsRetrieved: number;
    recordsInserted: number;
    recordsUpdated: number;
    duplicateRecords: number;
    rejectedRecords: number;
    lastErrorDetails: string | null;
  }>;
  historicalRecords: Array<{
    statId: string;
    resourceId: string;
    classification: string;
    datasetTitle: string;
    publisher: string;
    officialDatasetUrl: string;
    originalSourceDoc: string;
    publicationDate: string | null;
    financialYear: string;
    degreeBeneficiaries: number;
    degreeAmountCrore: number;
    diplomaBeneficiaries: number;
    diplomaAmountCrore: number;
    verificationStatus: string;
    retrievedAt: string;
  }>;
}

interface ResourceHistoryEntry {
  importId: string;
  startedAt: string;
  finishedAt: string | null;
  syncStatus: string;
  httpStatus: number | null;
  totalRecordsRetrieved: number;
  recordsInserted: number;
  recordsUpdated: number;
  duplicateRecords: number;
  rejectedRecords: number;
  rejectedDetails: string[];
  referenceDiscrepancies: string[];
  errorDetails: string | null;
}

interface QueueItem {
  id: string;
  title: string;
  provider: string;
  sourceId: string;
  canonicalSourceUrl: string;
  verificationStatus: string;
}

export function AdminDashboardPanel({
  currentUser = null,
  authToken = null,
  onAuthenticated,
}: AdminDashboardPanelProps = {}) {
  const [adminToken, setAdminToken] = useState('');
  const [instEmail, setInstEmail] = useState('');
  const [instPassword, setInstPassword] = useState('');
  const [instSigningIn, setInstSigningIn] = useState(false);
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [dataIntel, setDataIntel] = useState<DataIntelligenceSummary | null>(null);
  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [activeResourceView, setActiveResourceView] = useState<{
    resourceId: string;
    tab: 'dataset' | 'history' | 'validation';
    history: ResourceHistoryEntry[];
  } | null>(null);
  const [qaQuery, setQaQuery] = useState(
    'How many students received AICTE Pragati scholarships in 2023-24?',
  );
  const [qaAnswer, setQaAnswer] = useState<{
    answer: string;
    disclaimer: string;
  } | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [busyResourceId, setBusyResourceId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queueLoaded, setQueueLoaded] = useState(false);
  const [autoLoadedToken, setAutoLoadedToken] = useState<string | null>(null);

  const hasInstitutionalRole =
    currentUser?.role === 'admin' || currentUser?.role === 'data_manager';
  const effectiveBearerToken =
    adminToken.trim() || (hasInstitutionalRole && authToken ? authToken.trim() : '');

  const loadDashboard = useCallback(
    async (overrideToken?: string, options?: { preserveBanner?: boolean }) => {
      const bearer = (overrideToken ?? effectiveBearerToken).trim();
      if (!bearer) {
        setError(
          'Sign in with an Administrator / Authorized Data Manager account or enter an Admin Bearer Token.',
        );
        return;
      }
      setLoading(true);
      setError(null);
      if (!options?.preserveBanner) {
        setActionBanner(null);
      }
      try {
        const headers = {
          accept: 'application/json',
          authorization: `Bearer ${bearer}`,
        };
        const [res, intelRes, queueRes] = await Promise.all([
          fetch(apiUrl('/api/v1/admin/dashboard'), { method: 'GET', headers }),
          fetch(apiUrl('/api/v1/admin/data-intelligence'), { method: 'GET', headers }),
          fetch(apiUrl('/api/v1/admin/verification-queue'), { method: 'GET', headers }),
        ]);

        let loadedAdminSummary = false;
        if (res.ok) {
          setData((await res.json()) as AdminDashboardData);
          loadedAdminSummary = true;
        } else {
          setData(null);
        }

        let loadedQueue = false;
        if (queueRes.ok) {
          const qJson = (await queueRes.json()) as { items?: QueueItem[] };
          setQueueItems(qJson.items ?? []);
          setQueueLoaded(true);
          loadedQueue = true;
        } else {
          setQueueItems([]);
          setQueueLoaded(false);
        }

        let loadedIntel = false;
        if (intelRes.ok) {
          setDataIntel((await intelRes.json()) as DataIntelligenceSummary);
          loadedIntel = true;
        } else {
          setDataIntel(null);
        }

        if (!loadedAdminSummary) {
          if (res.status === 403 && (loadedQueue || loadedIntel)) {
            if (!options?.preserveBanner) {
              setActionBanner(
                'Signed in as Authorized Data Manager: verification queue and Data Intelligence datasets loaded (admin-only dashboard telemetry restricted).',
              );
            }
          } else {
            const err = (await res.json().catch(() => ({}))) as { message?: string };
            throw new Error(
              res.status === 403
                ? (err.message ??
                  'Institutional administrator or authorized data-manager privileges required (HTTP 403).')
                : (err.message ?? `Admin API rejected request (HTTP ${res.status}).`),
            );
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to reach Admin Dashboard API.');
      } finally {
        setLoading(false);
      }
    },
    [effectiveBearerToken],
  );

  useEffect(() => {
    if (!hasInstitutionalRole || !authToken) {
      if (autoLoadedToken !== null) {
        setAutoLoadedToken(null);
      }
      return;
    }
    if (autoLoadedToken !== authToken && !loading) {
      setAutoLoadedToken(authToken);
      void loadDashboard(authToken);
    }
  }, [hasInstitutionalRole, authToken, autoLoadedToken, loading, loadDashboard]);

  const handleInstitutionalSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setActionBanner(null);
    if (!instEmail.trim() || !instPassword) {
      setError('Enter institutional email and password.');
      return;
    }
    setInstSigningIn(true);
    try {
      const res = await loginAccount({ email: instEmail.trim(), password: instPassword });
      if (!res.ok) {
        setError(res.error || 'Incorrect institutional credentials.');
        return;
      }
      if (res.data.user.role !== 'admin' && res.data.user.role !== 'data_manager') {
        setError(
          `Access denied: "${res.data.user.email}" has role "${res.data.user.role}". Administrator or Authorized Data Manager privileges are required.`,
        );
        return;
      }
      onAuthenticated?.(
        res.data.user,
        res.data.token,
        res.data.refreshToken,
        res.data.expiresAt,
        res.data.authProvider,
      );
      setInstPassword('');
      await loadDashboard(res.data.token);
    } finally {
      setInstSigningIn(false);
    }
  };

  const handleQueueDecision = async (item: QueueItem, decision: 'officially_verified' | 'rejected') => {
    setActionBanner(null);
    setError(null);
    try {
      const res = await fetch(apiUrl(`/api/v1/admin/opportunities/${item.id}/verify`), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          authorization: `Bearer ${effectiveBearerToken}`,
        },
        body: JSON.stringify({
          decision,
          evidenceUrl: item.canonicalSourceUrl,
          actorId: 'admin_verification_reviewer',
          notes: `Admin queue decision: ${decision}`,
        }),
      });
      if (!res.ok) throw new Error(`Verification update failed (HTTP ${res.status}).`);
      setActionBanner(`Updated "${item.title}" to ${decision.replace(/_/g, ' ')}.`);
      await loadDashboard(undefined, { preserveBanner: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update verification status.');
    }
  };

  const handleSyncAllConnectors = async () => {
    setActionBanner(null);
    setError(null);
    try {
      const res = await fetch(apiUrl('/api/v1/admin/sources/sync-all'), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          authorization: `Bearer ${effectiveBearerToken}`,
        },
        body: JSON.stringify({ performNetworkCheck: true, respectBackoff: true }),
      });
      if (!res.ok) throw new Error(`Connector sync failed (HTTP ${res.status}).`);
      const body = (await res.json()) as {
        executedCount?: number;
        accessibleCount?: number;
        skippedBackoffCount?: number;
      };
      setActionBanner(
        `Synced ${body.executedCount ?? 0} official sources (${body.accessibleCount ?? 0} accessible, ${body.skippedBackoffCount ?? 0} in backoff).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connector sync failed.');
    }
  };

  const handleTestDatasetConnection = async (resourceId: string) => {
    setBusyResourceId(resourceId);
    setActionBanner(null);
    setError(null);
    try {
      const res = await fetch(apiUrl(`/api/v1/admin/data-intelligence/${encodeURIComponent(resourceId)}/test`), {
        method: 'POST',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${effectiveBearerToken}`,
        },
      });
      const json = (await res.json()) as {
        connected?: boolean;
        connectionStatus?: string;
        httpStatus?: number | null;
        recordCountSampled?: number;
        errorDetails?: string | null;
      };
      setActionBanner(
        json.connected
          ? `Connection test succeeded (HTTP ${json.httpStatus ?? 200}, sampled ${json.recordCountSampled ?? 0} row(s)).`
          : `Connection check (${json.connectionStatus ?? 'error'}): ${json.errorDetails ?? 'Failed'}`,
      );
      await loadDashboard(undefined, { preserveBanner: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection test request failed.');
    } finally {
      setBusyResourceId(null);
    }
  };

  const handleSyncDatasetNow = async (resourceId: string) => {
    setBusyResourceId(resourceId);
    setActionBanner(null);
    setError(null);
    try {
      const res = await fetch(apiUrl(`/api/v1/admin/data-intelligence/${encodeURIComponent(resourceId)}/sync`), {
        method: 'POST',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${effectiveBearerToken}`,
        },
      });
      const json = (await res.json()) as {
        connectionStatus?: string;
        totalRecordsRetrieved?: number;
        recordsInserted?: number;
        recordsUpdated?: number;
        duplicateRecords?: number;
        rejectedRecords?: number;
        errorDetails?: string | null;
      };
      setActionBanner(
        `Sync (${json.connectionStatus ?? 'done'}): retrieved=${json.totalRecordsRetrieved ?? 0}, inserted=${json.recordsInserted ?? 0}, updated=${json.recordsUpdated ?? 0}, duplicates=${json.duplicateRecords ?? 0}, rejected=${json.rejectedRecords ?? 0}${json.errorDetails ? ` — ${json.errorDetails}` : ''}`,
      );
      await loadDashboard(undefined, { preserveBanner: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync request failed.');
    } finally {
      setBusyResourceId(null);
    }
  };

  const handleOpenResourceDetail = async (
    resourceId: string,
    tab: 'dataset' | 'history' | 'validation',
  ) => {
    setBusyResourceId(resourceId);
    setError(null);
    try {
      const res = await fetch(
        apiUrl(`/api/v1/admin/data-intelligence/${encodeURIComponent(resourceId)}/history`),
        {
          method: 'GET',
          headers: {
            accept: 'application/json',
            authorization: `Bearer ${effectiveBearerToken}`,
          },
        },
      );
      const json = (await res.json()) as { history?: ResourceHistoryEntry[] };
      setActiveResourceView({
        resourceId,
        tab,
        history: Array.isArray(json.history) ? json.history : [],
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading resource details.');
    } finally {
      setBusyResourceId(null);
    }
  };

  const handleAskEducationStats = async () => {
    setError(null);
    try {
      const res = await fetch(apiUrl('/api/v1/intelligence/education-stats/query'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ question: qaQuery }),
      });
      const json = (await res.json()) as {
        data?: { answer?: string; disclaimer?: string };
      };
      if (json.data?.answer) {
        setQaAnswer({
          answer: json.data.answer,
          disclaimer: json.data.disclaimer ?? '',
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to query ANANTA CORE stats service.');
    }
  };

  return (
    <div className="space-y-6">
      <section className="glass-strip rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--color-fg)]">
              <ShieldCheck className="h-5 w-5 text-[var(--color-primary)]" aria-hidden="true" />
              ANANTA AI — Admin Operations Dashboard
            </h2>
            <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
              RBAC-protected operational metrics & application status tracking. Zero PII, Aadhaar, or raw personal documents are exposed here.
            </p>
          </div>
          <StatusBadge tone="neutral">RBAC Bearer Required</StatusBadge>
        </div>

        {hasInstitutionalRole ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
            <span>
              Authenticated institutional session: <strong>{currentUser?.displayName}</strong> ({currentUser?.role})
            </span>
            <Button variant="primary" size="sm" loading={loading} onClick={() => void loadDashboard()}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh Dashboard
            </Button>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <form
              onSubmit={(e) => void handleInstitutionalSignIn(e)}
              className="grid gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)]/80 p-3 sm:grid-cols-[1fr_1fr_auto]"
            >
              <input
                type="email"
                aria-label="Institutional Email"
                value={instEmail}
                onChange={(e) => setInstEmail(e.target.value)}
                placeholder="admin@institution.edu"
                className="rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
              />
              <input
                type="password"
                aria-label="Institutional Password"
                value={instPassword}
                onChange={(e) => setInstPassword(e.target.value)}
                placeholder="Institutional password"
                className="rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
              />
              <Button type="submit" variant="primary" loading={instSigningIn}>
                <Lock className="h-4 w-4" aria-hidden="true" />
                Institutional Sign In
              </Button>
            </form>

            <div className="flex flex-wrap gap-2">
              <input
                type="password"
                aria-label="Admin Bearer Token"
                value={adminToken}
                onChange={(e) => setAdminToken(e.target.value)}
                placeholder="Or enter server ADMIN_API_TOKEN"
                className="min-w-64 flex-1 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
              />
              <Button
                variant="secondary"
                loading={loading}
                disabled={effectiveBearerToken.length < 8}
                onClick={() => void loadDashboard()}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Load Dashboard
              </Button>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-3 flex items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] p-3 text-xs text-[var(--color-danger-fg)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {actionBanner && (
          <div
            role="status"
            className="mt-3 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3 text-xs text-[var(--color-fg)]"
          >
            {actionBanner}
          </div>
        )}
      </section>

      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="glass-panel rounded-2xl p-4">
              <p className="text-xs text-[var(--color-fg-muted)]">Published Verified</p>
              <p className="mt-1 text-2xl font-bold text-[var(--color-fg)]">
                {data.publishedOpportunities.officiallyVerified}
              </p>
              <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
                Pending verification: {data.publishedOpportunities.awaitingVerification} | Expired: {data.publishedOpportunities.expired}
              </p>
            </div>
            <div className="glass-panel rounded-2xl p-4">
              <p className="text-xs text-[var(--color-fg-muted)]">Notifications & Consent</p>
              <p className="mt-1 text-2xl font-bold text-[var(--color-fg)]">
                {data.notificationsAndConsent.consentsGranted}
              </p>
              <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
                Shown: {data.notificationsAndConsent.notificationsShown} | Revoked: {data.notificationsAndConsent.consentsRevoked}
              </p>
            </div>
            <div className="glass-panel rounded-2xl p-4">
              <p className="text-xs text-[var(--color-fg-muted)]">Prep & Pending Confirm</p>
              <p className="mt-1 text-2xl font-bold text-[var(--color-fg)]">
                {data.applicationPrepAndSubmissions.draftsPrepared}
              </p>
              <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
                Pending user confirmation: {data.applicationPrepAndSubmissions.pendingUserConfirmations}
              </p>
            </div>
            <div className="glass-panel rounded-2xl p-4">
              <p className="text-xs text-[var(--color-fg-muted)]">Submissions (OK / Failed)</p>
              <p className="mt-1 text-2xl font-bold text-[var(--color-fg)]">
                {data.applicationPrepAndSubmissions.successfulSubmissions} /{' '}
                {data.applicationPrepAndSubmissions.failedSubmissions}
              </p>
              <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
                Verified receipts only
              </p>
            </div>
          </div>

          <section className="glass-panel rounded-2xl p-5 sm:p-6">
            <h3 className="text-sm font-semibold text-[var(--color-fg)]">
              Application Tracking Log (Zero-PII References)
            </h3>
            {data.trackedApplications.length === 0 ? (
              <p className="mt-2 text-xs text-[var(--color-fg-muted)]">No submitted or active application records yet.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--color-border)] text-[var(--color-fg-muted)]">
                      <th className="py-2 pr-3">Application ID</th>
                      <th className="py-2 pr-3">Scheme</th>
                      <th className="py-2 pr-3">Portal</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Receipt Ref</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.trackedApplications.map((a) => (
                      <tr key={a.applicationId} className="border-b border-[var(--color-border)]">
                        <td className="py-2 pr-3 font-mono">{a.applicationId.slice(0, 12)}</td>
                        <td className="py-2 pr-3">{a.schemeId ?? '—'}</td>
                        <td className="py-2 pr-3">{a.portalName ?? '—'}</td>
                        <td className="py-2 pr-3">
                          <StatusBadge tone={a.portalStatus === 'submission_failed' ? 'danger' : 'success'}>
                            {a.portalStatus}
                          </StatusBadge>
                        </td>
                        <td className="py-2 pr-3 font-mono">{a.receiptReference ?? 'Pending'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {(data !== null || queueLoaded) && (
        <section className="glass-panel rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[var(--color-fg)]">
              Verification Queue Review ({queueItems.length} Awaiting Review)
            </h3>
            {data && (
              <Button variant="secondary" size="sm" onClick={() => void handleSyncAllConnectors()}>
                Sync Official Sources
              </Button>
            )}
          </div>
          {queueItems.length === 0 ? (
            <p className="mt-2 text-xs text-[var(--color-fg-muted)]">
              Verification queue is clear — no pending opportunities require manual review.
            </p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {queueItems.slice(0, 12).map((q) => (
                <div
                  key={q.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-[var(--color-fg)]">{q.title}</p>
                    <p className="text-[var(--color-fg-muted)]">
                      {q.provider} • Source: {q.sourceId}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => void handleQueueDecision(q, 'officially_verified')}
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => void handleQueueDecision(q, 'rejected')}
                    >
                      Reject
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Phase 7: Data Intelligence Centre — Historical Education Statistics */}
      {dataIntel && (
        <section className="glass-panel space-y-4 rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--color-fg)]">
                Data Intelligence Centre (Historical Education Statistics)
              </h3>
              <p className="text-xs text-[var(--color-fg-muted)]">
                Isolated from active opportunities. API key status:{' '}
                <strong>{dataIntel.apiKeyConfigured ? 'Configured in server/.env' : 'Not configured in server/.env'}</strong>
              </p>
            </div>
            <StatusBadge tone={dataIntel.apiKeyConfigured ? 'success' : 'warning'}>
              {dataIntel.apiKeyConfigured ? 'Key Ready' : 'Key Missing'}
            </StatusBadge>
          </div>

              <div className="space-y-3">
                {(dataIntel.datasets ?? []).map((ds) => (
                  <div
                    key={ds.resourceId}
                    className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-medium text-[var(--color-primary)]">
                          Source: {ds.sourceName}
                        </p>
                        <p className="text-sm font-semibold text-[var(--color-fg)]">{ds.datasetTitle}</p>
                        <p className="mt-0.5 font-mono text-[var(--color-fg-muted)]">
                          Resource ID: {ds.resourceId} • Classification: {ds.classification}
                        </p>
                      </div>
                      <StatusBadge
                        tone={
                          ds.connectionStatus === 'connected'
                            ? 'success'
                            : ds.connectionStatus === 'not_configured'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {ds.connectionStatus}
                      </StatusBadge>
                    </div>

                    <div className="mt-2 grid gap-2 sm:grid-cols-4">
                      <div>Last sync: <strong>{ds.lastSuccessfulSync ? new Date(ds.lastSuccessfulSync).toLocaleString() : 'Never'}</strong></div>
                      <div>Next sync: <strong>{ds.nextScheduledSync ? new Date(ds.nextScheduledSync).toLocaleString() : 'Manual / 12h'}</strong></div>
                      <div>Retrieved: <strong>{ds.totalRecordsRetrieved}</strong></div>
                      <div>Inserted: <strong>{ds.recordsInserted}</strong></div>
                      <div>Updated: <strong>{ds.recordsUpdated}</strong></div>
                      <div>Duplicates: <strong>{ds.duplicateRecords}</strong></div>
                      <div>Rejected: <strong>{ds.rejectedRecords}</strong></div>
                    </div>

                    {ds.lastErrorDetails && (
                      <p className="mt-2 text-[var(--color-danger-fg)]">
                        Last error: {ds.lastErrorDetails}
                      </p>
                    )}

                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={busyResourceId === ds.resourceId}
                        onClick={() => void handleTestDatasetConnection(ds.resourceId)}
                      >
                        Test Connection
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        loading={busyResourceId === ds.resourceId}
                        onClick={() => void handleSyncDatasetNow(ds.resourceId)}
                      >
                        Sync Now
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleOpenResourceDetail(ds.resourceId, 'dataset')}
                      >
                        View Dataset
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleOpenResourceDetail(ds.resourceId, 'history')}
                      >
                        View Import History
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleOpenResourceDetail(ds.resourceId, 'validation')}
                      >
                        View Validation Report
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              {activeResourceView && activeResourceView.tab === 'history' && (
                <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-4 text-xs">
                  <p className="font-semibold text-[var(--color-fg)]">
                    Import History ({activeResourceView.resourceId})
                  </p>
                  {activeResourceView.history.length === 0 ? (
                    <p className="mt-1 text-[var(--color-fg-muted)]">No sync runs recorded yet.</p>
                  ) : (
                    <ul className="mt-2 space-y-1.5">
                      {activeResourceView.history.map((h) => (
                        <li key={h.importId} className="border-b border-[var(--color-border)] pb-1">
                          {new Date(h.startedAt).toLocaleString()} — <strong>{h.syncStatus}</strong> (HTTP {h.httpStatus ?? '—'}): retrieved {h.totalRecordsRetrieved}, inserted {h.recordsInserted}, updated {h.recordsUpdated}, duplicates {h.duplicateRecords}, rejected {h.rejectedRecords}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {activeResourceView && activeResourceView.tab === 'validation' && (
                <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-4 text-xs">
                  <p className="font-semibold text-[var(--color-fg)]">
                    Validation Report ({activeResourceView.resourceId})
                  </p>
                  {activeResourceView.history.length === 0 ? (
                    <p className="mt-1 text-[var(--color-fg-muted)]">No validation runs yet.</p>
                  ) : (
                    <div className="mt-2 space-y-1">
                      <p>
                        Reference discrepancies:{' '}
                        {activeResourceView.history[0]!.referenceDiscrepancies.length === 0
                          ? 'None — all figures match Rajya Sabha UQ 3577 reference values.'
                          : activeResourceView.history[0]!.referenceDiscrepancies.join('; ')}
                      </p>
                      <p>
                        Rejected record details:{' '}
                        {activeResourceView.history[0]!.rejectedDetails.length === 0
                          ? 'None'
                          : activeResourceView.history[0]!.rejectedDetails.join('; ')}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {(dataIntel.historicalRecords?.length ?? 0) > 0 && (
                <div className="overflow-x-auto pt-2">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] text-[var(--color-fg-muted)]">
                        <th className="py-2 pr-3">Financial Year</th>
                        <th className="py-2 pr-3">Degree Beneficiaries</th>
                        <th className="py-2 pr-3">Degree Amount (Cr)</th>
                        <th className="py-2 pr-3">Diploma Beneficiaries</th>
                        <th className="py-2 pr-3">Diploma Amount (Cr)</th>
                        <th className="py-2 pr-3">Verification</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dataIntel.historicalRecords.map((r) => (
                        <tr key={r.statId} className="border-b border-[var(--color-border)]">
                          <td className="py-2 pr-3 font-semibold">{r.financialYear}</td>
                          <td className="py-2 pr-3 tabular-nums">{r.degreeBeneficiaries}</td>
                          <td className="py-2 pr-3 tabular-nums">{r.degreeAmountCrore.toFixed(2)}</td>
                          <td className="py-2 pr-3 tabular-nums">{r.diplomaBeneficiaries}</td>
                          <td className="py-2 pr-3 tabular-nums">{r.diplomaAmountCrore.toFixed(2)}</td>
                          <td className="py-2 pr-3">{r.verificationStatus}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-4 text-xs">
                <p className="font-semibold text-[var(--color-fg)]">
                  ANANTA CORE — Historical Education Statistics Q&amp;A
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={qaQuery}
                    onChange={(e) => setQaQuery(e.target.value)}
                    aria-label="Ask historical education statistics question"
                    className="min-w-64 flex-1 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-fg)]"
                  />
                  <Button variant="secondary" size="sm" onClick={() => void handleAskEducationStats()}>
                    Ask ANANTA CORE
                  </Button>
                </div>
                {qaAnswer && (
                  <div className="mt-2 space-y-1 text-[var(--color-fg)]">
                    <p>{qaAnswer.answer}</p>
                    <p className="text-[11px] text-[var(--color-fg-muted)]">{qaAnswer.disclaimer}</p>
                  </div>
                )}
              </div>
            </section>
          )}
    </div>
  );
}
