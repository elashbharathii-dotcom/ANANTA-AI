import type {
  ApplicationSubmissionRecord,
  DocumentIndexRecord,
  OpportunityLifecycle,
  Reminder,
  SmartNotification,
} from '../domain/schemas';
import type { OpportunityAssessment } from '../engine/continuity';
import type { AgentRequest, AgentResponse } from './contracts';

export interface ContinuityInput {
  assessments: OpportunityAssessment[];
  documents: DocumentIndexRecord[];
  lifecycles: OpportunityLifecycle[];
  reminders: Reminder[];
  submissions?: ApplicationSubmissionRecord[];
}

export interface SmartNotificationCandidate {
  opportunityId: string;
  title: string;
  provider: string;
  benefits: string;
  deadlineAt: number | null;
  eligibilityDecision: SmartNotification['eligibilityDecision'];
  explanation: string;
  missingDocuments: string[];
  applicationMethod: 'Official API' | 'Authorised Portal' | 'Guided Official Portal';
  assessment: OpportunityAssessment;
}

export interface ComputedAlert {
  id: string;
  kind: 'deadline' | 'document_expiry' | 'renewal' | 'submission_status';
  title: string;
  dueAt: number;
  daysLeft: number;
}

export interface ContinuitySummaryResult {
  urgentAlerts: ComputedAlert[];
  trackedCount: number;
  renewalCount: number;
}

const DAY_MS = 86_400_000;

export function computeSmartScholarshipNotifications(input: {
  assessments: OpportunityAssessment[];
  existingNotifications: SmartNotification[];
  existingSubmissions: ApplicationSubmissionRecord[];
}): SmartNotificationCandidate[] {
  const dismissedIds = new Set(
    input.existingNotifications
      .filter((n) => n.status === 'dismissed')
      .map((n) => n.opportunityId),
  );
  const submittedIds = new Set(
    input.existingSubmissions
      .filter((s) => s.portalStatus !== 'drafting' && s.portalStatus !== 'submission_failed')
      .map((s) => s.opportunityId),
  );

  const candidates: SmartNotificationCandidate[] = [];
  for (const a of input.assessments) {
    const opp = a.opportunity;
    if (dismissedIds.has(opp.id) || submittedIds.has(opp.id)) continue;
    if (a.eligibility.decision === 'NOT_ELIGIBLE') continue;
    if (opp.verificationStatus === 'expired' || (a.daysUntilDeadline !== null && a.daysUntilDeadline < 0)) {
      continue;
    }

    const missingDocuments = a.documents.items
      .filter((d) => d.spec.mandatory && d.status !== 'valid')
      .map((d) => d.spec.label);

    const method: SmartNotificationCandidate['applicationMethod'] =
      opp.integrationMode === 'official_api'
        ? 'Official API'
        : opp.integrationMode === 'authorised_portal'
          ? 'Authorised Portal'
          : 'Guided Official Portal';

    const explanation =
      a.eligibility.decision === 'ELIGIBLE'
        ? `All ${a.eligibility.totalCount} checked criteria match your profile.`
        : a.eligibility.decision === 'POTENTIALLY_ELIGIBLE'
          ? 'Hard eligibility checks pass; review optional criteria before applying.'
          : `Missing ${a.eligibility.missingFields.length} profile field(s): ${a.eligibility.missingFields.join(', ')}.`;

    candidates.push({
      opportunityId: opp.id,
      title: opp.title,
      provider: opp.provider,
      benefits: opp.benefitAmountText ?? opp.benefitSummary,
      deadlineAt: opp.deadlineAt,
      eligibilityDecision: a.eligibility.decision,
      explanation,
      missingDocuments,
      applicationMethod: method,
      assessment: a,
    });
  }
  return candidates;
}

export async function runOpportunityContinuityAgent(
  req: AgentRequest<ContinuityInput>,
): Promise<AgentResponse<ContinuitySummaryResult>> {
  const start = performance.now();
  const now = Date.now();
  const { assessments, documents, lifecycles, reminders, submissions = [] } = req.payload;

  const urgentAlerts: ComputedAlert[] = [];

  for (const a of assessments) {
    if (
      a.eligibility.status !== 'not_eligible' &&
      a.daysUntilDeadline !== null &&
      a.daysUntilDeadline >= 0 &&
      a.daysUntilDeadline <= 14 &&
      a.opportunity.deadlineAt !== null
    ) {
      urgentAlerts.push({
        id: `alert_dl_${a.opportunity.id}`,
        kind: 'deadline',
        title: `${a.opportunity.title} closes in ${a.daysUntilDeadline} day(s)`,
        dueAt: a.opportunity.deadlineAt,
        daysLeft: a.daysUntilDeadline,
      });
    }
  }

  for (const d of documents) {
    if (d.expiresAt !== null) {
      const daysLeft = Math.ceil((d.expiresAt - now) / DAY_MS);
      if (daysLeft <= 30) {
        urgentAlerts.push({
          id: `alert_doc_${d.id}`,
          kind: 'document_expiry',
          title:
            daysLeft < 0
              ? `Document expired: ${d.title}`
              : `Document expiring in ${daysLeft} day(s): ${d.title}`,
          dueAt: d.expiresAt,
          daysLeft,
        });
      }
    }
  }

  for (const lc of lifecycles) {
    if (lc.renewalAt !== null) {
      const daysLeft = Math.ceil((lc.renewalAt - now) / DAY_MS);
      if (daysLeft <= 45) {
        urgentAlerts.push({
          id: `alert_ren_${lc.id}`,
          kind: 'renewal',
          title: `Upcoming renewal check in ${Math.max(0, daysLeft)} day(s)`,
          dueAt: lc.renewalAt,
          daysLeft,
        });
      }
    }
  }

  for (const r of reminders) {
    if (!r.dismissed) {
      const daysLeft = Math.ceil((r.dueAt - now) / DAY_MS);
      urgentAlerts.push({
        id: r.id,
        kind: r.kind === 'custom' ? 'deadline' : r.kind,
        title: r.title,
        dueAt: r.dueAt,
        daysLeft,
      });
    }
  }

  for (const sub of submissions) {
    if (
      sub.portalStatus === 'missing_documents' ||
      sub.portalStatus === 'defective_application' ||
      sub.portalStatus === 'institute_verification' ||
      sub.portalStatus === 'department_verification' ||
      sub.portalStatus === 'approved' ||
      sub.portalStatus === 'rejected' ||
      sub.portalStatus === 'renewal_due'
    ) {
      const dueAt = sub.nextActionAt ?? sub.renewalAt ?? sub.updatedAt;
      urgentAlerts.push({
        id: `alert_sub_${sub.id}`,
        kind: sub.portalStatus === 'renewal_due' ? 'renewal' : 'submission_status',
        title: `${sub.portalName} (${sub.schemeId}): ${sub.portalStatus.replace(/_/g, ' ')}`,
        dueAt,
        daysLeft: Math.ceil((dueAt - now) / DAY_MS),
      });
    }
  }

  urgentAlerts.sort((a, b) => a.dueAt - b.dueAt);

  return {
    traceId: req.traceId,
    agent: 'opportunity_continuity',
    ok: true,
    executionMode: 'deterministic_local',
    durationMs: Math.round(performance.now() - start),
    data: {
      urgentAlerts,
      trackedCount: lifecycles.length,
      renewalCount: lifecycles.filter((l) => l.renewalAt !== null).length,
    },
  };
}
