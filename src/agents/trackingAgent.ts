import type {
  ApplicationDraft,
  ApplicationSubmissionRecord,
  Opportunity,
  OpportunityLifecycle,
} from '../domain/schemas';
import type { AgentRequest, AgentResponse } from './contracts';

export type StudentTrackerStage =
  | 'Saved'
  | 'Preparing'
  | 'Ready to apply'
  | 'Submitted'
  | 'Under verification'
  | 'Approved'
  | 'Rejected';

export interface TrackedApplicationSummary {
  opportunityId: string;
  opportunityTitle: string;
  provider: string;
  applicationUrl: string;
  trackerStage: StudentTrackerStage;
  receiptReference: string | null;
  nextActionText: string;
  updatedAt: number;
}

export interface ApplicationTrackingInput {
  opportunities: Opportunity[];
  savedIds: Set<string>;
  lifecycles: OpportunityLifecycle[];
  drafts: ApplicationDraft[];
  submissions: ApplicationSubmissionRecord[];
}

export interface ApplicationTrackingResult {
  items: TrackedApplicationSummary[];
  stageCounts: Record<StudentTrackerStage, number>;
}

export function resolveStudentTrackerStage(input: {
  saved: boolean;
  lifecycle?: OpportunityLifecycle;
  draft?: ApplicationDraft;
  submission?: ApplicationSubmissionRecord;
}): StudentTrackerStage {
  const sub = input.submission;
  if (sub) {
    if (sub.portalStatus === 'approved') return 'Approved';
    if (sub.portalStatus === 'rejected') return 'Rejected';
    if (
      sub.portalStatus === 'institute_verification' ||
      sub.portalStatus === 'department_verification'
    ) {
      return 'Under verification';
    }
    if (sub.portalStatus === 'submitted' || sub.portalStatus === 'renewal_due') {
      return 'Submitted';
    }
    if (sub.portalStatus === 'awaiting_final_confirmation') {
      return 'Ready to apply';
    }
    return 'Preparing';
  }

  const lc = input.lifecycle;
  if (lc) {
    if (lc.stage === 'awarded_or_active') return 'Approved';
    if (lc.stage === 'rejected_or_archived') return 'Rejected';
    if (lc.stage === 'outcome_pending') return 'Under verification';
    if (lc.stage === 'submitted') return 'Submitted';
    if (lc.stage === 'ready_to_apply') return 'Ready to apply';
    if (
      lc.stage === 'in_progress' ||
      lc.stage === 'gathering_documents' ||
      lc.stage === 'document_gap_check' ||
      lc.stage === 'eligibility_evaluated'
    ) {
      return 'Preparing';
    }
  }

  if (input.draft) {
    return input.draft.readyForConfirmation ? 'Ready to apply' : 'Preparing';
  }

  return 'Saved';
}

export async function runApplicationTrackingAgent(
  req: AgentRequest<ApplicationTrackingInput>,
): Promise<AgentResponse<ApplicationTrackingResult>> {
  const start = performance.now();
  const { opportunities, savedIds, lifecycles, drafts, submissions } = req.payload;

  const oppById = new Map(opportunities.map((o) => [o.id, o]));
  const lcByOpp = new Map(lifecycles.map((l) => [l.opportunityId, l]));
  const draftByOpp = new Map(drafts.map((d) => [d.opportunityId, d]));
  const subByOpp = new Map(submissions.map((s) => [s.opportunityId, s]));

  const trackedIds = new Set<string>([
    ...Array.from(savedIds),
    ...lifecycles.map((l) => l.opportunityId),
    ...drafts.map((d) => d.opportunityId),
    ...submissions.map((s) => s.opportunityId),
  ]);

  const stageCounts: Record<StudentTrackerStage, number> = {
    Saved: 0,
    Preparing: 0,
    'Ready to apply': 0,
    Submitted: 0,
    'Under verification': 0,
    Approved: 0,
    Rejected: 0,
  };

  const items: TrackedApplicationSummary[] = [];

  for (const oppId of trackedIds) {
    const opp = oppById.get(oppId);
    if (!opp) continue;
    const lc = lcByOpp.get(oppId);
    const draft = draftByOpp.get(oppId);
    const sub = subByOpp.get(oppId);

    const trackerStage = resolveStudentTrackerStage({
      saved: savedIds.has(oppId),
      lifecycle: lc,
      draft,
      submission: sub,
    });
    stageCounts[trackerStage] += 1;

    let nextActionText = 'Review eligibility & prepare required documents.';
    if (trackerStage === 'Preparing') {
      nextActionText = 'Upload remaining mandatory documents and review draft fields.';
    } else if (trackerStage === 'Ready to apply') {
      nextActionText = 'Open official portal and record your portal Application / Receipt ID after submission.';
    } else if (trackerStage === 'Submitted' || trackerStage === 'Under verification') {
      nextActionText = 'Monitor Institute / Department Nodal Officer verification status on official portal.';
    } else if (trackerStage === 'Approved') {
      nextActionText = 'Track DBT bank disbursement or renewal schedule.';
    } else if (trackerStage === 'Rejected') {
      nextActionText = 'Review rejection remarks on portal or discover alternative schemes.';
    }

    items.push({
      opportunityId: opp.id,
      opportunityTitle: opp.title,
      provider: opp.provider,
      applicationUrl: opp.applicationUrl ?? opp.sourceUrl,
      trackerStage,
      receiptReference: sub?.receiptReference ?? null,
      nextActionText,
      updatedAt: Math.max(lc?.updatedAt ?? 0, draft?.updatedAt ?? 0, sub?.updatedAt ?? 0),
    });
  }

  items.sort((a, b) => b.updatedAt - a.updatedAt);

  return {
    traceId: req.traceId,
    agent: 'application_tracking',
    ok: true,
    executionMode: 'deterministic_local',
    durationMs: Math.round(performance.now() - start),
    data: { items, stageCounts },
  };
}
