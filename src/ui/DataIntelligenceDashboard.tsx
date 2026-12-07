import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  ExternalLink,
  FileSpreadsheet,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  fetchDuplicateClusters,
  fetchEnterpriseIntelligenceOverview,
  fetchRecentOpportunityChanges,
  type EnterpriseIntelligenceOverviewDTO,
} from '../agents/remoteCatalogClient';
import { API_BASE_URL, apiUrl } from '../config/api';
import { isSafeHttpUrl } from '../engine/continuity';
import type { AuthUser } from '../domain/schemas';
import { Button } from './primitives/Button';
import { StatusBadge } from './primitives/StatusBadge';

interface DataIntelligenceDashboardProps {
  currentUser?: AuthUser | null;
  authToken?: string | null;
}

export function DataIntelligenceDashboard({
  currentUser = null,
  authToken = null,
}: DataIntelligenceDashboardProps = {}) {
  const [overview, setOverview] = useState<EnterpriseIntelligenceOverviewDTO | null>(null);
  const [duplicates, setDuplicates] = useState<
    Array<{
      normalizedKey: string;
      similarityScore: number;
      items: Array<{ id: string; title: string; provider: string; regionCode: string; verificationStatus: string }>;
    }>
  >([]);
  const [recentChanges, setRecentChanges] = useState<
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
  >([]);
  const [loading, setLoading] = useState(true);
  const [adminToken, setAdminToken] = useState('');
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'imports' | 'history' | 'sources' | 'quality'>('overview');

  const loadData = async () => {
    setLoading(true);
    const [ov, dups, changes] = await Promise.all([
      fetchEnterpriseIntelligenceOverview(),
      fetchDuplicateClusters(),
      fetchRecentOpportunityChanges(),
    ]);
    if (ov.available && ov.data) setOverview(ov.data);
    setDuplicates(dups);
    setRecentChanges(changes);
    setLoading(false);
  };

  useEffect(() => {
    void loadData();
  }, []);

  const hasInstitutionalRole =
    currentUser?.role === 'admin' || currentUser?.role === 'data_manager';
  const effectiveBearerToken =
    adminToken.trim() || (hasInstitutionalRole && authToken ? authToken.trim() : '');

  const runAdminOperation = async (endpoint: string, label: string, body: Record<string, unknown> = {}) => {
    if (!effectiveBearerToken) {
      setActionStatus(`Sign in as an Administrator / Authorized Data Manager or enter Admin API Token to execute "${label}".`);
      return;
    }
    setBusyAction(label);
    setActionStatus(null);
    try {
      const res = await fetch(apiUrl(endpoint), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${effectiveBearerToken}`,
        },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        setActionStatus(`${label} failed: ${json.message ?? json.error ?? res.statusText}`);
      } else {
        setActionStatus(`${label} completed successfully.`);
        await loadData();
      }
    } catch {
      setActionStatus(`Network error while executing ${label}.`);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Pure White Enterprise Intelligence Hero Header */}
      <section className="premium-white-band rounded-[22px] p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#BFDBFE] bg-[var(--color-primary-subtle)] px-3 py-1 text-xs font-semibold text-[var(--color-primary)]">
              <Database className="h-3.5 w-3.5" aria-hidden="true" />
              ANANTA DATA INTELLIGENCE ENGINE
            </span>
            <h2 className="text-2xl font-bold tracking-tight text-[var(--color-fg)] sm:text-3xl">
              Scholarship Catalog, Provenance &amp; Dataset Verification Centre
            </h2>
            <p className="max-w-[68ch] text-sm text-[var(--color-fg-secondary)]">
              Real-time verification coverage across central/state/foundation portals, CSV ingestion audit logs, historical statistical separation, and 10 autonomous quality &amp; deadline monitoring agents.
            </p>
          </div>

          <div className="flex flex-col items-end gap-2 text-right">
            <StatusBadge tone={overview ? 'success' : 'warning'}>
              {overview ? 'Database Connected' : loading ? 'Loading Telemetry…' : 'Backend Unavailable'}
            </StatusBadge>
            <p className="text-xs text-[var(--color-fg-muted)]">
              Last Sync:{' '}
              {overview?.lastSynchronization
                ? new Date(overview.lastSynchronization).toLocaleString()
                : 'Not recorded'}
            </p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadData()}
              disabled={loading}
              className="rounded-full"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh Telemetry
            </Button>
          </div>
        </div>
      </section>

      {/* Loading, Offline & Error Fallbacks */}
      {loading && !overview && (
        <div
          role="status"
          aria-live="polite"
          className="glass-panel rounded-2xl p-6 text-center text-sm text-[var(--color-fg-muted)]"
        >
          Loading verified scholarship catalog telemetry and synchronization audit logs…
        </div>
      )}

      {!loading && !overview && (
        <div
          role="alert"
          className="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-5 text-sm text-[var(--color-warning-fg)]"
        >
          <div>
            <p className="font-semibold">Backend Telemetry Unavailable</p>
            <p className="mt-0.5 text-xs">
              Unable to reach the ANANTA AI backend ({API_BASE_URL || 'local /api proxy'}). Verify network/CORS connectivity and retry telemetry.
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => void loadData()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry Connection
          </Button>
        </div>
      )}

      {/* Primary KPI Grid */}
      {overview && (
        <section aria-label="Database intelligence metrics" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: 'Total Opportunities', value: overview.totals.totalOpportunities, tone: 'accent' as const },
            { label: 'Officially Verified', value: overview.totals.verifiedOpportunities, tone: 'success' as const },
            { label: 'Active Catalog', value: overview.totals.activeOpportunities, tone: 'success' as const },
            { label: 'Upcoming Cycles', value: overview.totals.upcomingOpportunities ?? 0, tone: 'accent' as const },
            { label: 'Pending Verification', value: overview.totals.pendingVerification, tone: 'warning' as const },
            { label: 'Expired / Closed', value: overview.totals.expiredOpportunities, tone: 'danger' as const },
            { label: 'Upcoming Deadlines (30d)', value: overview.totals.upcomingDeadlinesCount, tone: 'warning' as const },
            { label: 'Govt & Official Sources', value: overview.totals.governmentSourcesCount, tone: 'accent' as const },
            { label: 'Duplicates Detected', value: overview.totals.duplicateRecordsDetected, tone: 'neutral' as const },
          ].map((kpi) => (
            <div key={kpi.label} className="glass-strip rounded-2xl p-4">
              <p className="text-xs font-medium text-[var(--color-fg-muted)]">{kpi.label}</p>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="tabular-nums text-2xl font-bold text-[var(--color-fg)]">{kpi.value}</span>
                <StatusBadge tone={kpi.tone}>{kpi.value > 0 ? 'Active' : '0'}</StatusBadge>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Navigation Sub-Tabs */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Data intelligence sections">
        {(
          [
            { id: 'overview', label: 'Architecture & Agents' },
            { id: 'imports', label: `CSV Import Reports (${overview?.totals.datasetImportsCount ?? 0})` },
            { id: 'history', label: `Historical Statistics (${overview?.totals.historicalCsvRows ?? 0})` },
            { id: 'sources', label: `Official Sources (${overview?.totals.officialSourcesCount ?? 0})` },
            { id: 'quality', label: `Quality & Duplicates (${(overview?.totals.openQualityIssues ?? 0) + duplicates.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`cursor-pointer rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === tab.id
                ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-fg)] hover:border-[var(--color-border-strong)]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Admin Controls Strip */}
      <section className="glass-panel rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="di-admin-token" className="text-xs font-semibold text-[var(--color-fg)]">
              Admin Token (Optional Actions):
            </label>
            <input
              id="di-admin-token"
              type="password"
              value={adminToken}
              onChange={(e) => setAdminToken(e.target.value)}
              placeholder="Bearer token for write ops"
              className="min-h-[36px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 text-xs text-[var(--color-fg)]"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={busyAction === 'CSV Import'}
              onClick={() =>
                void runAdminOperation('/api/v1/admin/data-intelligence/import-csv', 'CSV Import', {
                  mode: 'local_datasets',
                })
              }
            >
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
              Import Local CSVs
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={busyAction === 'Run 10-Agent Audit'}
              onClick={() =>
                void runAdminOperation('/api/v1/admin/data-intelligence/run-agents', 'Run 10-Agent Audit', {
                  performNetworkHeadCheck: false,
                })
              }
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Run Quality &amp; Deadline Agents
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={busyAction === 'Refresh Official Sources'}
              onClick={() =>
                void runAdminOperation(
                  '/api/v1/admin/data-intelligence/refresh-sources',
                  'Refresh Official Sources',
                  { performNetworkHeadCheck: true },
                )
              }
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Verify Official Portals
            </Button>
          </div>
        </div>
        {actionStatus && (
          <p className="mt-2 text-xs font-medium text-[var(--color-primary)]">{actionStatus}</p>
        )}
      </section>

      {/* Tab Content Panels */}
      {overview && activeTab === 'overview' && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="glass-strip space-y-3 rounded-2xl p-5">
            <h3 className="text-base font-bold text-[var(--color-fg)]">
              10 Independent Data &amp; Discovery Agents
            </h3>
            <ul className="space-y-1.5 text-xs text-[var(--color-fg-muted)]">
              {[
                '1. Scholarship Discovery Agent — Multi-facet scholarship filtering & keyword expansion',
                '2. Government Scheme Discovery Agent — Central/State welfare & fellowship retrieval',
                '3. Data Extraction Agent — Zero-fabrication CSV & document normalization',
                '4. Source Verification Agent — Domain allowlist, snapshot diff & 10-field verification gate',
                '5. Duplicate Detection Agent — SHA-256 fingerprint & token Jaccard deduplication',
                '6. Eligibility Rules Agent — Deterministic 4-state rule tree evaluation & cache',
                '7. Database Ingestion Agent — Transactional idempotent CSV & draft persistence',
                '8. Deadline Monitoring Agent — Automated expiry transition & deduplicated alerts',
                '9. Recommendation Agent — Fit-scored prioritization without invented promises',
                '10. Data Quality Monitoring Agent — Incomplete/stale metadata & URL auditing',
              ].map((line) => (
                <li key={line} className="flex items-start gap-2 text-[var(--color-fg)]">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-primary)]" aria-hidden="true" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="glass-strip space-y-3 rounded-2xl p-5">
            <h3 className="text-base font-bold text-[var(--color-fg)]">
              Strict Segregation: Live Catalog vs Historical Stats
            </h3>
            <div className="space-y-2 text-xs text-[var(--color-fg)]">
              <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
                <strong>Live Actionable Opportunities:</strong> {overview.totals.totalOpportunities} records ({overview.totals.verifiedOpportunities} officially verified, {overview.totals.incompleteOpportunities} flagged incomplete).
              </p>
              <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
                <strong>Historical Statistical Archives (Non-Applicable):</strong> {overview.totals.historicalCsvRows} rows across Karnataka District matrices, Navi Mumbai ward disbursements, and Rajya Sabha parliamentary tables + {overview.totals.educationStatisticsRows} `data.gov.in` Pragati rows.
              </p>
              <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
                <strong>Open Data Quality Notices:</strong> {overview.totals.openQualityIssues} tracked items • <strong>Duplicate Clusters:</strong> {duplicates.length}.
              </p>
            </div>
          </div>
        </div>
      )}

      {overview && activeTab === 'imports' && (
        <section className="glass-strip space-y-3 rounded-2xl p-5">
          <h3 className="text-base font-bold text-[var(--color-fg)]">
            CSV Dataset Import Audit Reports
          </h3>
          {overview.datasetImports.length === 0 ? (
            <p className="text-xs text-[var(--color-fg-muted)]">No CSV imports recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-border)] text-[var(--color-fg-muted)]">
                    <th className="py-2 pr-3">File Name</th>
                    <th className="py-2 pr-3">Schema &amp; Classification</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Stats / Live / Dup</th>
                    <th className="py-2">Report Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {overview.datasetImports.map((im) => (
                    <tr key={im.importId}>
                      <td className="py-2.5 pr-3 font-semibold text-[var(--color-fg)]">{im.fileName}</td>
                      <td className="py-2.5 pr-3 text-[var(--color-fg-muted)]">
                        {im.detectedSchemaType}
                        <br />
                        <span className="text-[10px]">{im.classification}</span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <StatusBadge
                          tone={
                            im.status === 'succeeded'
                              ? 'success'
                              : im.status === 'duplicate_skipped'
                                ? 'neutral'
                                : 'warning'
                          }
                        >
                          {im.status}
                        </StatusBadge>
                      </td>
                      <td className="tabular-nums py-2.5 pr-3 text-[var(--color-fg)]">
                        Stats: {im.historicalStatRows} • Live: {im.insertedRows} • Dup: {im.duplicateRows}
                      </td>
                      <td className="py-2.5 text-[var(--color-fg-muted)]">{im.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {overview && activeTab === 'history' && (
        <section className="space-y-4">
          <div className="glass-strip rounded-2xl p-5">
            <h3 className="text-base font-bold text-[var(--color-fg)]">
              Historical Dataset Aggregates (Separate from Live Applications)
            </h3>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {overview.historicalStatisticsSummary.map((h) => (
                <div key={h.datasetName} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] p-3 text-xs">
                  <p className="font-bold text-[var(--color-fg)]">{h.datasetName}</p>
                  <p className="mt-1 text-[var(--color-fg-muted)]">
                    File: {h.fileName} • {h.recordCount} rows • Years: {h.academicYears.join(', ') || 'Reported Period'}
                  </p>
                  <p className="mt-1 font-medium text-[var(--color-primary)]">
                    {h.totalBeneficiaries > 0
                      ? `Beneficiaries Sum: ${h.totalBeneficiaries.toLocaleString('en-IN')}`
                      : 'Rate / Expenditure Dataset'}{' '}
                    {h.totalAmountValue > 0
                      ? `• Aggregate: ${h.totalAmountValue.toLocaleString('en-IN')} ${h.amountUnit}`
                      : ''}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="glass-strip rounded-2xl p-5">
            <h4 className="text-sm font-bold text-[var(--color-fg)]">Recent Historical Records Sample</h4>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-border)] text-[var(--color-fg-muted)]">
                    <th className="py-1.5 pr-3">Dataset</th>
                    <th className="py-1.5 pr-3">District / Jurisdiction</th>
                    <th className="py-1.5 pr-3">Year</th>
                    <th className="py-1.5 pr-3">Scheme / Level</th>
                    <th className="py-1.5">Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {overview.historicalSampleRecords.slice(0, 15).map((r) => (
                    <tr key={r.recordId}>
                      <td className="py-1.5 pr-3 text-[var(--color-fg)]">{r.datasetName}</td>
                      <td className="py-1.5 pr-3 text-[var(--color-fg-muted)]">{r.districtName ?? r.stateName ?? 'All India'}</td>
                      <td className="py-1.5 pr-3">{r.academicYear ?? '—'}</td>
                      <td className="py-1.5 pr-3">{r.levelOrScheme}</td>
                      <td className="tabular-nums py-1.5">
                        {r.beneficiariesCount !== null ? `${r.beneficiariesCount.toLocaleString('en-IN')} ben. ` : ''}
                        {r.amountValue !== null ? `${r.amountValue} ${r.amountUnit ?? ''}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {overview && activeTab === 'sources' && (
        <section className="glass-strip rounded-2xl p-5">
          <h3 className="text-base font-bold text-[var(--color-fg)]">
            Official Source Registry &amp; Verification Health
          </h3>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {overview.sources.map((src) => (
              <div key={src.sourceId} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] p-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-bold text-[var(--color-fg)]">{src.organisationName}</span>
                  <StatusBadge tone={src.reliabilityStatus === 'trusted_active' ? 'success' : 'neutral'}>
                    {src.reliabilityStatus}
                  </StatusBadge>
                </div>
                <p className="mt-1 text-[var(--color-fg-muted)]">
                  Method: {src.accessMethod} • Category: {src.sourceCategory}
                </p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-[var(--color-fg-muted)]">
                    Last sync: {src.lastSuccessfulSync ? new Date(src.lastSuccessfulSync).toLocaleString() : 'Manual / Pending'}
                    {src.consecutiveFailures > 0 ? ` • Failures: ${src.consecutiveFailures}` : ''}
                  </span>
                  {isSafeHttpUrl(src.officialUrl) && (
                    <a
                      href={src.officialUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[var(--color-primary)] hover:underline"
                    >
                      Official Portal
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
                {src.lastErrorDetails && (
                  <p className="mt-1 text-[11px] text-[var(--color-warning-fg)]">{src.lastErrorDetails}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {overview && activeTab === 'quality' && (
        <section className="space-y-4">
          <div className="glass-strip rounded-2xl p-5">
            <h3 className="flex items-center gap-2 text-base font-bold text-[var(--color-fg)]">
              <AlertTriangle className="h-4 w-4 text-[var(--color-warning-fg)]" aria-hidden="true" />
              Open Data Quality &amp; Completeness Issues ({overview.qualityIssues.length})
            </h3>
            {overview.qualityIssues.length === 0 ? (
              <p className="mt-2 text-xs text-[var(--color-fg-muted)]">Zero unresolved critical quality issues.</p>
            ) : (
              <ul className="mt-3 space-y-2 text-xs">
                {overview.qualityIssues.slice(0, 20).map((q) => (
                  <li
                    key={q.issueId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2"
                  >
                    <div>
                      <span className="font-semibold text-[var(--color-fg)]">[{q.issueCode}]</span>{' '}
                      <span className="text-[var(--color-fg-muted)]">{q.description}</span>
                    </div>
                    <StatusBadge tone={q.severity === 'warning' ? 'warning' : 'neutral'}>{q.severity}</StatusBadge>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="glass-strip rounded-2xl p-5">
            <h4 className="text-sm font-bold text-[var(--color-fg)]">
              Duplicate Detection Clusters ({duplicates.length})
            </h4>
            {duplicates.length === 0 ? (
              <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
                No cross-source duplicate scholarships detected in live catalog.
              </p>
            ) : (
              <div className="mt-2 space-y-2">
                {duplicates.map((c) => (
                  <div key={c.normalizedKey} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] p-3 text-xs">
                    <p className="font-semibold text-[var(--color-fg)]">
                      Cluster "{c.normalizedKey}" (Similarity {(c.similarityScore * 100).toFixed(0)}%)
                    </p>
                    <ul className="mt-1 list-disc pl-5 text-[var(--color-fg-muted)]">
                      {c.items.map((it) => (
                        <li key={it.id}>
                          {it.title} — {it.provider} ({it.regionCode}) [{it.verificationStatus}]
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="glass-strip rounded-2xl p-5">
            <h4 className="text-sm font-bold text-[var(--color-fg)]">
              Detected Opportunity &amp; Deadline Change Log ({recentChanges.length})
            </h4>
            {recentChanges.length === 0 ? (
              <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
                No eligibility or deadline drift detected since last official sync.
              </p>
            ) : (
              <ul className="mt-2 space-y-2 text-xs">
                {recentChanges.slice(0, 15).map((chg) => (
                  <li key={chg.change_id} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--color-fg)]">
                        {chg.change_type} ({chg.field_name}) • {chg.detected_by}
                      </span>
                      <span className="text-[11px] text-[var(--color-fg-muted)]">
                        {new Date(chg.detected_at).toLocaleString()}
                      </span>
                    </div>
                    {chg.new_value && (
                      <p className="mt-1 text-[11px] text-[var(--color-fg-muted)]">{chg.new_value}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
