import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CalendarClock,
  CheckCircle2,
  Compass,
  FileWarning,
  Sparkles,
} from 'lucide-react';
import { AnantaCoreOrchestrator } from '../agents/anantaCore';
import {
  computeSmartScholarshipNotifications,
  type ComputedAlert,
} from '../agents/continuityAgent';
import type {
  StudentTrackerStage,
  TrackedApplicationSummary,
} from '../agents/trackingAgent';
import {
  fetchStage8Applications,
  fetchStudentContinuitySnapshot,
  updateStage8ApplicationStatus,
  type Stage8ApplicationRecordDTO,
  type Stage8PortalStatus,
  type Stage9ContinuitySnapshotDTO,
} from '../agents/remoteCatalogClient';
import type {
  ApplicationSubmissionRecord,
  DocumentIndexRecord,
  LifecycleStage,
  Opportunity,
  OpportunityLifecycle,
  Reminder,
  SmartNotification,
  UserIntent,
  UserRole,
} from '../domain/schemas';
import {
  getAllowedLifecycleTransitions,
  type OpportunityAssessment,
} from '../engine/continuity';
import { Button } from './primitives/Button';
import { StatusBadge } from './primitives/StatusBadge';

interface ContinuityHubProps {
  roles: UserRole[];
  intents: UserIntent[];
  activeIntentId: string | null;
  documents: DocumentIndexRecord[];
  reminders: Reminder[];
  assessments: OpportunityAssessment[];
  smartNotifications?: SmartNotification[];
  submissions?: ApplicationSubmissionRecord[];
  savedCount?: number;
  recentActivityCount?: number;
  onSelectActiveIntent: (intentId: string | null) => Promise<void>;
  onAdvanceStage: (
    lifecycle: OpportunityLifecycle,
    nextStage: LifecycleStage,
    renewalCycleDays: number | null,
  ) => Promise<void>;
  onStartTracking: (opportunityId: string) => Promise<void>;
  onPrepareApplication?: (opportunity: Opportunity) => void;
  onDismissNotification?: (candidate: {
    opportunityId: string;
    eligibilityDecision: SmartNotification['eligibilityDecision'];
    explanation: string;
    missingDocuments: string[];
  }) => Promise<void>;
  onOpenDetail: (opportunityId: string) => void;
  onOpenGuidance: (assessment: OpportunityAssessment) => void;
  onNavigateTab: (tab: 'discover' | 'vault' | 'roles') => void;
}

const STAGE_LABELS: Record<LifecycleStage, string> = {
  discovered: 'Discovered',
  eligibility_evaluated: 'Eligibility Checked',
  document_gap_check: 'Document Gap Check',
  gathering_documents: 'Gathering Documents',
  ready_to_apply: 'Ready to Apply',
  in_progress: 'In Progress',
  submitted: 'Submitted',
  outcome_pending: 'Outcome Pending',
  awarded_or_active: 'Awarded / Active',
  rejected_or_archived: 'Archived',
  renewal_watch: 'Renewal Watch',
};

const continuityOrchestrator = new AnantaCoreOrchestrator();

export function ContinuityHub({
  roles,
  intents,
  activeIntentId,
  documents,
  reminders,
  assessments,
  smartNotifications = [],
  submissions = [],
  savedCount = 0,
  recentActivityCount = 0,
  onSelectActiveIntent,
  onAdvanceStage,
  onStartTracking,
  onPrepareApplication,
  onDismissNotification,
  onOpenDetail,
  onOpenGuidance,
  onNavigateTab,
}: ContinuityHubProps) {
  const [urgentAlerts, setUrgentAlerts] = useState<ComputedAlert[]>([]);
  const [trackedSummary, setTrackedSummary] = useState<{
    items: TrackedApplicationSummary[];
    stageCounts: Record<StudentTrackerStage, number>;
  } | null>(null);
  const [remoteApps, setRemoteApps] = useState<Stage8ApplicationRecordDTO[]>([]);
  const [continuitySnapshot, setContinuitySnapshot] = useState<Stage9ContinuitySnapshotDTO | null>(null);
  const [trackerActionNotice, setTrackerActionNotice] = useState<string | null>(null);

  const loadRemoteApplications = async () => {
    const [appsRes, snapRes] = await Promise.all([
      fetchStage8Applications(),
      fetchStudentContinuitySnapshot(),
    ]);
    if (appsRes.available) {
      setRemoteApps(appsRes.items);
    }
    if (snapRes.available && snapRes.snapshot) {
      setContinuitySnapshot(snapRes.snapshot);
    }
  };

  useEffect(() => {
    let active = true;
    const trackedLifecycles = assessments
      .map((a) => a.lifecycle)
      .filter((l): l is OpportunityLifecycle => l !== null);

    void fetchStage8Applications().then((res) => {
      if (active && res.available) {
        setRemoteApps(res.items);
      }
    });
    void fetchStudentContinuitySnapshot().then((res) => {
      if (active && res.available && res.snapshot) {
        setContinuitySnapshot(res.snapshot);
      }
    });

    void continuityOrchestrator
      .evaluateContinuityAlerts({
        assessments,
        documents,
        lifecycles: trackedLifecycles,
        reminders,
        submissions,
      })
      .then((res) => {
        if (active && res.ok && res.data) {
          setUrgentAlerts(res.data.urgentAlerts);
        }
      });

    void continuityOrchestrator
      .evaluateApplicationTracking({
        opportunities: assessments.map((a) => a.opportunity),
        savedIds: new Set<string>(),
        lifecycles: trackedLifecycles,
        drafts: [],
        submissions,
      })
      .then((res) => {
        if (active && res.ok && res.data) {
          setTrackedSummary(res.data);
        }
      });

    return () => {
      active = false;
    };
  }, [assessments, documents, reminders, submissions]);

  const hasRealCatalog = assessments.some((a) => !a.opportunity.isSampleFixture);
  const liveAssessments = hasRealCatalog
    ? assessments.filter((a) => !a.opportunity.isSampleFixture)
    : assessments;

  const smartCandidates = computeSmartScholarshipNotifications({
    assessments: liveAssessments,
    existingNotifications: smartNotifications,
    existingSubmissions: submissions,
  }).slice(0, 4);

  const activeRoles = roles.filter((r) => r.isActive);
  const tracked = liveAssessments.filter((a) => a.lifecycle !== null);
  const urgentCount = liveAssessments.filter(
    (a) =>
      a.eligibility.status !== 'not_eligible' &&
      a.daysUntilDeadline !== null &&
      a.daysUntilDeadline >= 0 &&
      a.daysUntilDeadline <= 14,
  ).length;

  const expiringDocs = documents.filter(
    (d) => d.expiresAt !== null && d.expiresAt - Date.now() <= 30 * 86_400_000,
  );

  const topOpportunities = liveAssessments
    .filter((a) => a.eligibility.status !== 'not_eligible')
    .slice(0, 3);

  const eligibleCount = liveAssessments.filter(
    (a) => a.eligibility.status === 'eligible',
  ).length;
  const docsReadyCount = liveAssessments.filter(
    (a) => a.eligibility.status !== 'not_eligible' && a.documents.ready,
  ).length;
  const candidateCount = liveAssessments.filter(
    (a) => a.eligibility.status !== 'not_eligible',
  ).length;
  const readinessPct =
    candidateCount > 0 ? Math.round((docsReadyCount / candidateCount) * 100) : 0;

  const activeIntents = intents.filter((i) => i.status === 'active');

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip (Total matching, Eligible, Saved, In progress, Upcoming deadlines, AI activity) */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigateTab('discover')}
          className="glass-panel cursor-pointer rounded-2xl p-4 text-left transition-all hover:border-[var(--color-border-strong)] hover:shadow-[var(--shadow-drawer)]"
        >
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--color-fg-muted)]">
            Matching &amp; Eligible
          </p>
          <p className="tabular-nums mt-2 text-2xl font-semibold text-[var(--color-fg)]">
            {candidateCount} <span className="text-sm font-normal text-[var(--color-success-fg)]">({eligibleCount} eligible)</span>
          </p>
          <p className="mt-1 truncate text-xs text-[var(--color-primary)]">
            {activeRoles.length} active role(s) • {savedCount} saved
          </p>
        </button>

        <div className="glass-panel rounded-2xl p-4">
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--color-fg-muted)]">
            Applications In Progress
          </p>
          <p className="tabular-nums mt-2 text-2xl font-semibold text-[var(--color-fg)]">
            {tracked.length + submissions.length}
          </p>
          <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
            {activeIntents.length} active goal(s) • {recentActivityCount} AI checks
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigateTab('discover')}
          className="glass-panel cursor-pointer rounded-2xl p-4 text-left transition-all hover:border-[var(--color-border-strong)] hover:shadow-[var(--shadow-drawer)]"
        >
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--color-fg-muted)]">
            Upcoming Deadlines
          </p>
          <p className="tabular-nums mt-2 text-2xl font-semibold text-[var(--color-fg)]">
            {urgentCount}
          </p>
          <p
            className="mt-1 text-xs text-[var(--color-fg-muted)]"
            role="status"
            aria-atomic="true"
          >
            {urgentCount} urgent deadline(s) prioritized
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('vault')}
          className="glass-panel cursor-pointer rounded-2xl p-4 text-left transition-all hover:border-[var(--color-border-strong)] hover:shadow-[var(--shadow-drawer)]"
        >
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--color-fg-muted)]">
            Local Vault Docs
          </p>
          <p className="tabular-nums mt-2 text-2xl font-semibold text-[var(--color-fg)]">
            {documents.length}
          </p>
          <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
            {expiringDocs.length > 0
              ? `${expiringDocs.length} expiring or expired`
              : 'All uploaded docs valid'}
          </p>
        </button>
      </div>

      {/* 7-Stage Application Tracker (Agent 7) */}
      {trackedSummary && (
        <section
          aria-labelledby="tracker-7stage-heading"
          className="glass-strip rounded-2xl p-5 sm:p-6"
        >
          <h2
            id="tracker-7stage-heading"
            className="text-sm font-semibold uppercase tracking-wider text-[var(--color-fg)]"
          >
            Scholarship Application Tracker (7 Stages)
          </h2>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {(
              [
                'Saved',
                'Preparing',
                'Ready to apply',
                'Submitted',
                'Under verification',
                'Approved',
                'Rejected',
              ] as StudentTrackerStage[]
            ).map((stage) => (
              <div
                key={stage}
                className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-2.5 text-center"
              >
                <p className="text-[11px] font-medium text-[var(--color-fg-muted)]">{stage}</p>
                <p className="tabular-nums mt-1 text-lg font-semibold text-[var(--color-fg)]">
                  {trackedSummary.stageCounts[stage] ?? 0}
                </p>
              </div>
            ))}
          </div>
          {trackedSummary.items.length > 0 && (
            <div className="mt-3 space-y-2">
              {trackedSummary.items.slice(0, 4).map((t) => (
                <div
                  key={t.opportunityId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs"
                >
                  <div>
                    <button
                      type="button"
                      onClick={() => onOpenDetail(t.opportunityId)}
                      className="cursor-pointer font-medium text-[var(--color-fg)] hover:text-[var(--color-primary)] hover:underline"
                    >
                      {t.opportunityTitle}
                    </button>
                    <p className="text-[var(--color-fg-muted)]">{t.nextActionText}</p>
                  </div>
                  <StatusBadge tone="accent">{t.trackerStage}</StatusBadge>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Active Intent Selector + Readiness */}
      {smartCandidates.length > 0 && (
        <section
          aria-labelledby="smart-notif-heading"
          className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-primary)] bg-[var(--color-primary-subtle)] p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2
              id="smart-notif-heading"
              className="flex items-center gap-2 text-sm font-semibold text-[var(--color-primary)]"
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              Smart Application Notifications ({smartCandidates.length})
            </h2>
            <StatusBadge tone="accent">Consent Required</StatusBadge>
          </div>
          <div className="space-y-3">
            {smartCandidates.map((cand) => (
              <div
                key={cand.opportunityId}
                className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-[var(--color-fg)]">{cand.title}</p>
                    <p className="text-[var(--color-fg-muted)]">
                      {cand.provider} • Method: <strong>{cand.applicationMethod}</strong> • Benefits: {cand.benefits}
                    </p>
                  </div>
                  <StatusBadge
                    tone={
                      cand.eligibilityDecision === 'ELIGIBLE' ? 'success' : 'warning'
                    }
                  >
                    {cand.eligibilityDecision}
                  </StatusBadge>
                </div>
                <p className="mt-2 text-[var(--color-fg)]">{cand.explanation}</p>
                {cand.missingDocuments.length > 0 && (
                  <p className="mt-1 text-[var(--color-warning-fg)]">
                    Missing documents: {cand.missingDocuments.join(', ')}
                  </p>
                )}
                {cand.deadlineAt && (
                  <p className="mt-1 text-[var(--color-fg-muted)]">
                    Deadline: {new Date(cand.deadlineAt).toLocaleDateString()}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {onPrepareApplication && (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => onPrepareApplication(cand.assessment.opportunity)}
                    >
                      OK — Prepare My Application
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onOpenDetail(cand.opportunityId)}
                  >
                    View Details
                  </Button>
                  {onDismissNotification && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        void onDismissNotification({
                          opportunityId: cand.opportunityId,
                          eligibilityDecision: cand.eligibilityDecision,
                          explanation: cand.explanation,
                          missingDocuments: cand.missingDocuments,
                        })
                      }
                    >
                      Not Interested
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {(submissions.length > 0 || remoteApps.length > 0) && (
        <section
          aria-labelledby="submissions-tracking-heading"
          className="glass-panel space-y-4 rounded-2xl p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="submissions-tracking-heading"
              className="text-sm font-semibold text-[var(--color-fg)]"
            >
              Tracked Scholarship Applications &amp; Official Evidence
            </h2>
            <span className="text-[11px] text-[var(--color-fg-muted)]">
              9-Status Official Pipeline • Evidence Verified
            </span>
          </div>

          {trackerActionNotice && (
            <p
              role="status"
              className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-fg)]"
            >
              {trackerActionNotice}
            </p>
          )}

          {/* 10 Stage 8/Milestone 5.0 Honest Application Statuses Summary Strip */}
          {remoteApps.length > 0 && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 lg:grid-cols-10">
              {(
                [
                  ['not_started', 'Not started'],
                  ['preparing', 'Preparing'],
                  ['ready_for_review', 'Ready to apply'],
                  ['in_progress', 'Application in progress'],
                  ['submitted_student', 'Submitted — student confirmed'],
                  ['submitted_verified', 'Submitted — integration verified'],
                  ['under_review', 'Under review — officially confirmed'],
                  ['approved', 'Approved'],
                  ['rejected', 'Rejected'],
                  ['additional_information_required', 'Additional information requested'],
                ] as const
              ).map(([statusKey, label]) => {
                const count = remoteApps.filter((r) => {
                  if (statusKey === 'in_progress' && (r.portalStatus === 'draft' || r.portalStatus === 'drafting' || r.portalStatus === 'in_progress')) return true;
                  if (statusKey === 'ready_for_review' && (r.portalStatus === 'awaiting_final_confirmation' || r.portalStatus === 'ready_for_review')) return true;
                  if (statusKey === 'submitted_student') {
                    return r.portalStatus === 'submitted' && !(r.submissionMethod === 'official_api' && r.confirmedByProvider);
                  }
                  if (statusKey === 'submitted_verified') {
                    return r.portalStatus === 'submitted' && r.submissionMethod === 'official_api' && r.confirmedByProvider;
                  }
                  if (statusKey === 'under_review' && (r.portalStatus === 'under_review' || r.portalStatus === 'institute_verification' || r.portalStatus === 'department_verification')) return true;
                  if (statusKey === 'additional_information_required' && (r.portalStatus === 'additional_information_required' || r.portalStatus === 'missing_documents' || r.portalStatus === 'defective_application')) return true;
                  return r.portalStatus === statusKey;
                }).length;
                return (
                  <div
                    key={statusKey}
                    className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-2 text-center"
                  >
                    <p className="truncate text-[10px] font-medium text-[var(--color-fg-muted)]" title={label}>
                      {label}
                    </p>
                    <p className="tabular-nums mt-0.5 text-sm font-semibold text-[var(--color-fg)]">
                      {count}
                    </p>
                  </div>
                );
              })}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            {remoteApps.map((sub) => (
              <div
                key={`remote-${sub.applicationId}`}
                className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--color-fg)]">{sub.portalName}</span>
                  <StatusBadge
                    tone={
                      sub.portalStatus === 'submitted' || sub.portalStatus === 'approved'
                        ? 'success'
                        : sub.portalStatus === 'submission_failed' || sub.portalStatus === 'rejected' || sub.portalStatus === 'withdrawn'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {sub.portalStatus === 'submitted'
                      ? sub.submissionMethod === 'official_api' && sub.confirmedByProvider
                        ? 'Submitted — integration verified'
                        : 'Submitted — student confirmed'
                      : sub.portalStatus === 'under_review'
                        ? 'Under review — officially confirmed'
                        : sub.portalStatus === 'not_started'
                          ? 'Not started'
                          : sub.portalStatus === 'preparing'
                            ? 'Preparing'
                            : sub.portalStatus === 'ready_for_review'
                              ? 'Ready to apply'
                              : sub.portalStatus === 'in_progress' || sub.portalStatus === 'draft'
                                ? 'Application in progress'
                                : sub.portalStatus === 'additional_information_required'
                                  ? 'Additional information requested'
                                  : sub.portalStatus.replace(/_/g, ' ')}
                  </StatusBadge>
                </div>
                <p className="mt-1 text-[var(--color-fg-muted)]">
                  Method: <strong>{sub.submissionMethod.replace(/_/g, ' ')}</strong> • App ID: {sub.applicationId.slice(0, 8)}
                </p>
                <p className="mt-1 text-[var(--color-fg-muted)]">
                  Evidence Receipt:{' '}
                  <strong>{sub.receiptReference ?? 'Pending official portal confirmation'}</strong>
                </p>
                {sub.draftPayload?.personalStatement && (
                  <p className="mt-1 text-[11px] text-[var(--color-fg-muted)]">
                    Personal statement draft saved ({sub.draftPayload.personalStatement.length} chars)
                  </p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <label className="text-[11px] text-[var(--color-fg-muted)]" htmlFor={`status-${sub.applicationId}`}>
                    Update stage:
                  </label>
                  <select
                    id={`status-${sub.applicationId}`}
                    aria-label={`Update status for ${sub.portalName}`}
                    value={sub.portalStatus}
                    onChange={async (e) => {
                      const next = e.target.value as Stage8PortalStatus;
                      const out = await updateStage8ApplicationStatus({
                        applicationId: sub.applicationId,
                        portalStatus: next,
                      });
                      if (!out.ok) {
                        setTrackerActionNotice(out.error ?? 'Unable to update status without official receipt.');
                      } else {
                        setTrackerActionNotice(`Updated ${sub.portalName} to "${next.replace(/_/g, ' ')}".`);
                        await loadRemoteApplications();
                      }
                    }}
                    className="rounded border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-2 py-1 text-[11px] text-[var(--color-fg)]"
                  >
                    <option value="not_started">Not started</option>
                    <option value="preparing">Preparing</option>
                    <option value="ready_for_review">Ready to apply</option>
                    <option value="in_progress">Application in progress</option>
                    <option value="draft">Draft (Legacy)</option>
                    <option value="submitted">Submitted — student confirmed</option>
                    <option value="under_review">Under review — officially confirmed</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                    <option value="additional_information_required">Additional information requested</option>
                    <option value="withdrawn">Withdrawn</option>
                  </select>
                </div>
              </div>
            ))}

            {submissions.map((sub) => (
              <div
                key={sub.id}
                className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--color-fg)]">{sub.portalName}</span>
                  <StatusBadge
                    tone={
                      sub.portalStatus === 'submitted' || sub.portalStatus === 'approved'
                        ? 'success'
                        : sub.portalStatus === 'submission_failed' || sub.portalStatus === 'rejected'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {sub.portalStatus.replace(/_/g, ' ')}
                  </StatusBadge>
                </div>
                <p className="mt-1 text-[var(--color-fg-muted)]">
                  Scheme: {sub.schemeId} • App ID: {sub.applicationId}
                </p>
                <p className="mt-1 text-[var(--color-fg-muted)]">
                  Receipt: <strong>{sub.receiptReference ?? 'Awaiting confirmation'}</strong>
                </p>
                {sub.renewalAt && (
                  <p className="mt-1 text-[var(--color-primary)]">
                    Renewal watch: {new Date(sub.renewalAt).toLocaleDateString()}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section
        aria-labelledby="readiness-summary-heading"
        className="glass-panel space-y-3 rounded-2xl p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2
              id="readiness-summary-heading"
              className="text-sm font-semibold text-[var(--color-fg)]"
            >
              Continuity Readiness Overview
            </h2>
            <p className="text-xs text-[var(--color-fg-muted)]">
              <span className="tabular-nums font-medium text-[var(--color-fg)]">
                {eligibleCount}
              </span>{' '}
              confirmed eligible •{' '}
              <span className="tabular-nums font-medium text-[var(--color-fg)]">
                {docsReadyCount} of {candidateCount}
              </span>{' '}
              candidate opportunities have mandatory documents ready ({readinessPct}%)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeIntents.length > 0 && (
              <div>
                <label htmlFor="hub-intent-select" className="sr-only">
                  Active goal for tracking
                </label>
                <select
                  id="hub-intent-select"
                  value={activeIntentId ?? ''}
                  onChange={(e) =>
                    void onSelectActiveIntent(e.target.value || null)
                  }
                  className="min-h-[36px] rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1 text-xs text-[var(--color-fg)]"
                >
                  <option value="">No specific intent</option>
                  {activeIntents.map((intent) => (
                    <option key={intent.id} value={intent.id}>
                      Goal: {intent.title}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <Button variant="secondary" size="sm" onClick={() => onNavigateTab('vault')}>
              Manage Vault
            </Button>
          </div>
        </div>
        <div
          className="h-2.5 w-full overflow-hidden rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)]"
          role="progressbar"
          aria-valuenow={readinessPct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Opportunity document readiness percentage"
        >
          <div
            className="h-full bg-[var(--color-accent)] transition-[width] duration-[var(--duration-base)]"
            style={{ width: `${readinessPct}%` }}
          />
        </div>
      </section>

      {/* Stage 9: Scholarship Deadline & Renewal Calendar Overview */}
      <section
        aria-labelledby="deadline-calendar-heading"
        className="glass-panel rounded-2xl p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="deadline-calendar-heading"
            className="flex items-center gap-2 text-base font-semibold text-[var(--color-fg)]"
          >
            <CalendarClock className="h-4 w-4 text-[var(--color-primary)]" aria-hidden="true" />
            Deadline &amp; Renewal Calendar View
          </h2>
          <span className="text-xs text-[var(--color-fg-muted)]">
            Live cycle windows &amp; annual renewal watch
          </span>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              label: 'Urgent (<= 14 Days)',
              items: assessments.filter(
                (a) => a.daysUntilDeadline !== null && a.daysUntilDeadline >= 0 && a.daysUntilDeadline <= 14,
              ),
              tone: 'border-rose-200 bg-rose-50/70 text-rose-900',
            },
            {
              label: 'Upcoming (15–45 Days)',
              items: assessments.filter(
                (a) => a.daysUntilDeadline !== null && a.daysUntilDeadline > 14 && a.daysUntilDeadline <= 45,
              ),
              tone: 'border-amber-200 bg-amber-50/70 text-amber-900',
            },
            {
              label: 'Rolling / Verify Official Portal',
              items: assessments.filter((a) => a.opportunity.deadlineAt === null),
              tone: 'border-emerald-200 bg-emerald-50/70 text-emerald-900',
            },
            {
              label: 'Annual Renewal Watch',
              items: submissions.filter((s) => Boolean(s.renewalAt)),
              tone: 'border-blue-200 bg-blue-50/70 text-blue-900',
            },
          ].map((bucket) => (
            <div
              key={bucket.label}
              className={`rounded-xl border p-3.5 text-xs ${bucket.tone}`}
            >
              <p className="font-semibold">{bucket.label}</p>
              <p className="tabular-nums mt-1 text-2xl font-bold">{bucket.items.length}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Agent 6: Continuity Deadlines & Renewals */}
      {urgentAlerts.length > 0 && (
        <section
          aria-labelledby="alerts-heading"
          className="rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-4 text-sm text-[var(--color-warning-fg)]"
        >
          <h2 id="alerts-heading" className="flex items-center gap-2 font-semibold">
            <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
            Upcoming Deadlines, Expiries &amp; Renewals ({urgentAlerts.length})
          </h2>
          <ul className="mt-2 space-y-1 text-xs">
            {urgentAlerts.slice(0, 5).map((a) => (
              <li key={a.id} className="tabular-nums flex items-center justify-between gap-2">
                <span>• {a.title}</span>
                <span>{new Date(a.dueAt).toLocaleDateString()}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {expiringDocs.length > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-4 text-sm text-[var(--color-warning-fg)]"
        >
          <FileWarning className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">Document Renewal Attention Needed</p>
            <p className="mt-0.5 text-xs">
              {expiringDocs.map((d) => d.title).join(', ')} will expire within 30
              days or has already expired. Renew in Document Vault to preserve
              eligibility continuity.
            </p>
          </div>
        </div>
      )}

      {/* Next Best Actions */}
      <section
        aria-labelledby="nba-heading"
        className="glass-panel rounded-2xl p-5 sm:p-6"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2
              id="nba-heading"
              className="flex items-center gap-2 text-lg font-semibold tracking-tight text-[var(--color-fg)]"
            >
              <Sparkles
                className="h-5 w-5 text-[var(--color-primary)]"
                aria-hidden="true"
              />
              Next Best Actions (Role &amp; Deadline Prioritized)
            </h2>
            <p className="text-sm text-[var(--color-fg-muted)]">
              Evaluated deterministically from your local roles, profile facts,
              and Document Vault.
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => onNavigateTab('discover')}>
            Explore Discovery →
          </Button>
        </div>

        <div className="space-y-3">
          {topOpportunities.map((item) => (
            <div
              key={item.opportunity.id}
              className="flex flex-col justify-between gap-4 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-bg)] p-4 md:flex-row md:items-center"
            >
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenDetail(item.opportunity.id)}
                    className="cursor-pointer text-left font-medium text-[var(--color-fg)] hover:text-[var(--color-primary)] hover:underline"
                  >
                    {item.opportunity.title}
                  </button>
                  <StatusBadge
                    tone={
                      item.eligibility.status === 'eligible'
                        ? 'success'
                        : 'warning'
                    }
                  >
                    {item.eligibility.status === 'eligible'
                      ? 'Eligible'
                      : item.eligibility.missingFields.length > 0
                        ? `Needs ${item.eligibility.missingFields.length} detail(s)`
                        : 'Check Advisory'}
                  </StatusBadge>
                  {item.opportunity.isSampleFixture && (
                    <StatusBadge tone="neutral">Sample Fixture</StatusBadge>
                  )}
                  {item.daysUntilDeadline !== null && (
                    <span className="tabular-nums inline-flex items-center gap-1 rounded-[var(--radius-pill)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-0.5 text-xs text-[var(--color-fg-muted)]">
                      <CalendarClock className="h-3 w-3" aria-hidden="true" />
                      {item.daysUntilDeadline >= 0
                        ? `${item.daysUntilDeadline}d left`
                        : 'Deadline passed'}
                    </span>
                  )}
                </div>
                <p className="text-sm text-[var(--color-primary)]">
                  {item.recommendedNextAction}
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap gap-2">
                {!item.lifecycle && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void onStartTracking(item.opportunity.id)}
                  >
                    Track Continuity
                  </Button>
                )}
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => onOpenGuidance(item)}
                >
                  Guided Plan
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Active Continuity Pipeline */}
      <section
        aria-labelledby="pipeline-heading"
        className="glass-panel rounded-2xl p-5 sm:p-6"
      >
        <h2
          id="pipeline-heading"
          className="mb-4 flex items-center gap-2 text-lg font-semibold tracking-tight text-[var(--color-fg)]"
        >
          <CheckCircle2
            className="h-5 w-5 text-[var(--color-accent)]"
            aria-hidden="true"
          />
          Active Continuity Pipeline
        </h2>

        {tracked.length === 0 ? (
          <div className="rounded-[var(--radius-md)] border border-dashed border-[var(--color-border-strong)] p-8 text-center">
            <p className="text-sm text-[var(--color-fg-muted)]">
              No opportunities tracked yet. Track any eligible match to manage
              document readiness, submissions, and renewals.
            </p>
            <div className="mt-4 flex justify-center">
              <Button
                variant="primary"
                size="sm"
                onClick={() => onNavigateTab('discover')}
              >
                <Compass className="h-4 w-4" aria-hidden="true" />
                Explore Opportunity Discovery
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {tracked.map((item) => {
              const lc = item.lifecycle!;
              const nextOptions = getAllowedLifecycleTransitions(
                lc.stage,
                item.opportunity.renewalCycleDays,
                item.documents.ready,
              );
              return (
                <div
                  key={lc.id}
                  className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-bg)] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenDetail(item.opportunity.id)}
                          className="cursor-pointer text-left font-medium text-[var(--color-fg)] hover:text-[var(--color-primary)] hover:underline"
                        >
                          {item.opportunity.title}
                        </button>
                        <StatusBadge tone="accent">
                          {STAGE_LABELS[lc.stage]}
                        </StatusBadge>
                      </div>
                      <p className="text-xs text-[var(--color-fg-muted)]">
                        {item.documents.ready ? (
                          'All mandatory documents ready in Vault.'
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[var(--color-warning-fg)]">
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            Missing/expired mandatory docs:{' '}
                            <span className="tabular-nums">
                              {item.documents.missingMandatoryCount +
                                item.documents.expiredMandatoryCount}
                            </span>
                          </span>
                        )}
                        {lc.renewalAt !== null && (
                          <span className="tabular-nums ml-2">
                            • Renewal target:{' '}
                            {new Date(lc.renewalAt).toLocaleDateString()}
                          </span>
                        )}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {nextOptions.map((stage) => (
                        <Button
                          key={stage}
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            void onAdvanceStage(
                              lc,
                              stage,
                              item.opportunity.renewalCycleDays,
                            )
                          }
                        >
                          → {STAGE_LABELS[stage]}
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {continuitySnapshot && (
        <section
          aria-labelledby="continuity-restore-heading"
          className="glass-panel space-y-4 rounded-2xl p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2
                id="continuity-restore-heading"
                className="text-sm font-semibold text-[var(--color-fg)]"
              >
                Returning Student Continuity Snapshot
              </h2>
              <p className="text-xs text-[var(--color-fg-muted)]">
                Timezone: <strong>{continuitySnapshot.timezone ?? 'Asia/Kolkata'}</strong> • Profile Completion:{' '}
                <strong>{continuitySnapshot.profileSummary?.completionPercent ?? 0}%</strong> • Unread Alerts:{' '}
                <strong>{continuitySnapshot.notifications?.unreadCount ?? 0}</strong>
              </p>
            </div>
            <StatusBadge tone="accent">Continuity Restored</StatusBadge>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
              <p className="font-semibold text-[var(--color-fg)]">
                Saved Scholarships ({(continuitySnapshot.savedScholarships ?? []).length})
              </p>
              {(continuitySnapshot.savedScholarships ?? []).length === 0 ? (
                <p className="mt-1 text-[var(--color-fg-muted)]">No saved scholarships yet.</p>
              ) : (
                <ul className="mt-1.5 space-y-1">
                  {(continuitySnapshot.savedScholarships ?? []).slice(0, 4).map((s) => (
                    <li key={s.opportunityId}>
                      <button
                        type="button"
                        onClick={() => onOpenDetail(s.opportunityId)}
                        className="text-left font-medium text-[var(--color-primary)] hover:underline"
                      >
                        {s.title}
                      </button>
                      {s.deadlineLocal && (
                        <span className="ml-1 text-[11px] text-[var(--color-fg-muted)]">
                          ({s.deadlineLocal})
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
              <p className="font-semibold text-[var(--color-fg)]">
                Consented AI Conversations ({(continuitySnapshot.previousAiConversations ?? []).length})
              </p>
              {(continuitySnapshot.previousAiConversations ?? []).length === 0 ? (
                <p className="mt-1 text-[var(--color-fg-muted)]">
                  Only sessions with retention consent appear here.
                </p>
              ) : (
                <ul className="mt-1.5 space-y-1 text-[var(--color-fg-muted)]">
                  {(continuitySnapshot.previousAiConversations ?? []).slice(0, 4).map((c) => (
                    <li key={c.sessionId}>
                      <strong className="text-[var(--color-fg)]">{c.title}</strong> ({c.messageCount} msgs)
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
              <p className="font-semibold text-[var(--color-fg)]">
                Pending Checklists ({(continuitySnapshot.pendingDocumentChecklists ?? []).length})
              </p>
              {(continuitySnapshot.pendingDocumentChecklists ?? []).length === 0 ? (
                <p className="mt-1 text-[var(--color-fg-muted)]">No incomplete checklists pending.</p>
              ) : (
                <ul className="mt-1.5 space-y-1 text-[var(--color-fg-muted)]">
                  {(continuitySnapshot.pendingDocumentChecklists ?? []).slice(0, 4).map((cl) => (
                    <li key={cl.checklistId}>
                      {cl.title}: <strong>{cl.pendingCount} pending</strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
              <p className="font-semibold text-[var(--color-fg)]">
                Recently Viewed ({(continuitySnapshot.recentlyViewedOpportunities ?? []).length})
              </p>
              {(continuitySnapshot.recentlyViewedOpportunities ?? []).length === 0 ? (
                <p className="mt-1 text-[var(--color-fg-muted)]">No recent scheme views recorded yet.</p>
              ) : (
                <ul className="mt-1.5 space-y-1">
                  {(continuitySnapshot.recentlyViewedOpportunities ?? []).slice(0, 4).map((rv) => (
                    <li key={rv.opportunityId}>
                      <button
                        type="button"
                        onClick={() => onOpenDetail(rv.opportunityId)}
                        className="text-left font-medium text-[var(--color-primary)] hover:underline"
                      >
                        {rv.title}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
              <p className="font-semibold text-[var(--color-fg)]">
                Scheduled Reminders ({(continuitySnapshot.scheduledReminders ?? []).length})
              </p>
              {(continuitySnapshot.scheduledReminders ?? []).length === 0 ? (
                <p className="mt-1 text-[var(--color-fg-muted)]">No pending scheduled events.</p>
              ) : (
                <ul className="mt-1.5 space-y-1 text-[var(--color-fg-muted)]">
                  {(continuitySnapshot.scheduledReminders ?? []).slice(0, 4).map((sr) => (
                    <li key={sr.eventId}>
                      [{sr.channel}] {sr.eventType.replace(/_/g, ' ')} — {sr.scheduledLocal}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
              <p className="font-semibold text-[var(--color-fg)]">
                Eligibility Assessments ({(continuitySnapshot.eligibilityAssessments ?? []).length})
              </p>
              {(continuitySnapshot.eligibilityAssessments ?? []).length === 0 ? (
                <p className="mt-1 text-[var(--color-fg-muted)]">Run Eligibility Check to populate history.</p>
              ) : (
                <ul className="mt-1.5 space-y-1 text-[var(--color-fg-muted)]">
                  {(continuitySnapshot.eligibilityAssessments ?? []).slice(0, 4).map((ea) => (
                    <li key={ea.opportunityId}>
                      {ea.title}: <strong>{ea.eligibilityStatus.replace(/_/g, ' ')}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
