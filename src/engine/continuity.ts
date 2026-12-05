import type {
  DocumentIndexRecord,
  LifecycleStage,
  Opportunity,
  OpportunityLifecycle,
  RequiredDocumentSpec,
} from '../domain/schemas';
import {
  evaluateEligibility,
  type EligibilityResult,
  type ProfileMap,
} from './eligibility';

const DAY_MS = 86_400_000;

export interface DocumentGapItem {
  spec: RequiredDocumentSpec;
  status: 'valid' | 'missing' | 'expired';
  matchedDocument: DocumentIndexRecord | null;
  reason: string;
}

export interface DocumentReadinessResult {
  ready: boolean;
  items: DocumentGapItem[];
  missingMandatoryCount: number;
  expiredMandatoryCount: number;
}

export type OpportunityStatusLabel =
  | 'Open for applications'
  | 'Closing soon'
  | 'Closed'
  | 'Not yet verified'
  | 'More information needed';

export interface OpportunityAssessment {
  opportunity: Opportunity;
  eligibility: EligibilityResult;
  documents: DocumentReadinessResult;
  lifecycle: OpportunityLifecycle | null;
  daysUntilDeadline: number | null;
  roleMatched: boolean;
  matchReasons: string[];
  statusLabel: OpportunityStatusLabel;
  recommendedNextAction: string;
  priorityScore: number;
}

export const LIFECYCLE_TRANSITIONS: Record<LifecycleStage, LifecycleStage[]> = {
  discovered: ['eligibility_evaluated', 'rejected_or_archived'],
  eligibility_evaluated: ['document_gap_check', 'rejected_or_archived'],
  document_gap_check: ['gathering_documents', 'ready_to_apply', 'rejected_or_archived'],
  gathering_documents: ['ready_to_apply', 'rejected_or_archived'],
  ready_to_apply: ['in_progress', 'gathering_documents', 'rejected_or_archived'],
  in_progress: ['submitted', 'ready_to_apply', 'rejected_or_archived'],
  submitted: ['outcome_pending', 'awarded_or_active', 'rejected_or_archived'],
  outcome_pending: ['awarded_or_active', 'rejected_or_archived'],
  awarded_or_active: ['renewal_watch', 'rejected_or_archived'],
  renewal_watch: ['document_gap_check', 'rejected_or_archived'],
  rejected_or_archived: ['discovered'],
};

export function canTransitionLifecycle(
  from: LifecycleStage,
  to: LifecycleStage,
): boolean {
  if (from === to) return true;
  return LIFECYCLE_TRANSITIONS[from].includes(to);
}

export function getAllowedLifecycleTransitions(
  current: LifecycleStage,
  renewalCycleDays: number | null,
  documentsReady = true,
): LifecycleStage[] {
  return LIFECYCLE_TRANSITIONS[current].filter((next) => {
    if (next === 'renewal_watch' && renewalCycleDays === null) {
      return false;
    }
    if ((next === 'ready_to_apply' || next === 'submitted') && !documentsReady) {
      return false;
    }
    return true;
  });
}

export function transitionLifecycleStage(
  lifecycle: OpportunityLifecycle,
  nextStage: LifecycleStage,
  now = Date.now(),
  renewalCycleDays: number | null = null,
): OpportunityLifecycle {
  if (!canTransitionLifecycle(lifecycle.stage, nextStage)) {
    throw new Error(
      `Invalid lifecycle transition from "${lifecycle.stage}" to "${nextStage}".`,
    );
  }
  const computedRenewalAt =
    (nextStage === 'awarded_or_active' || nextStage === 'renewal_watch') &&
    renewalCycleDays !== null
      ? now + renewalCycleDays * DAY_MS
      : lifecycle.renewalAt;

  return {
    ...lifecycle,
    stage: nextStage,
    submittedAt: nextStage === 'submitted' ? now : lifecycle.submittedAt,
    renewalAt: computedRenewalAt,
    updatedAt: now,
  };
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function analyzeDocumentReadiness(
  requiredDocs: RequiredDocumentSpec[],
  vaultDocuments: DocumentIndexRecord[],
  now = Date.now(),
): DocumentReadinessResult {
  const items: DocumentGapItem[] = requiredDocs.map((spec) => {
    const candidates = vaultDocuments
      .filter((d) => d.docType === spec.docType)
      .sort((a, b) => b.updatedAt - a.updatedAt);

    if (candidates.length === 0) {
      return {
        spec,
        status: 'missing',
        matchedDocument: null,
        reason: spec.mandatory
          ? 'Required document not found in Vault.'
          : 'Optional document not uploaded yet.',
      };
    }

    const latest = candidates[0]!;
    if (latest.expiresAt !== null && latest.expiresAt < now) {
      return {
        spec,
        status: 'expired',
        matchedDocument: latest,
        reason: `Expired on ${new Date(latest.expiresAt).toLocaleDateString()}.`,
      };
    }

    if (spec.maxAgeDays !== null) {
      const referenceTime = latest.issuedAt ?? latest.createdAt;
      const ageDays = (now - referenceTime) / DAY_MS;
      if (ageDays > spec.maxAgeDays) {
        return {
          spec,
          status: 'expired',
          matchedDocument: latest,
          reason: `Exceeds max freshness window of ${spec.maxAgeDays} days.`,
        };
      }
    }

    return {
      spec,
      status: 'valid',
      matchedDocument: latest,
      reason: 'Ready in local Vault.',
    };
  });

  const missingMandatoryCount = items.filter(
    (i) => i.spec.mandatory && i.status === 'missing',
  ).length;
  const expiredMandatoryCount = items.filter(
    (i) => i.spec.mandatory && i.status === 'expired',
  ).length;

  return {
    ready: missingMandatoryCount === 0 && expiredMandatoryCount === 0,
    items,
    missingMandatoryCount,
    expiredMandatoryCount,
  };
}

export function assessOpportunity(
  opportunity: Opportunity,
  profile: ProfileMap,
  vaultDocuments: DocumentIndexRecord[],
  lifecycle: OpportunityLifecycle | null,
  activeRoleSlugs: string[],
  now = Date.now(),
): OpportunityAssessment {
  const eligibility = evaluateEligibility(
    opportunity.eligibilityRule,
    profile,
    now,
    opportunity.regionCode,
  );
  const documents = analyzeDocumentReadiness(
    opportunity.requiredDocuments,
    vaultDocuments,
    now,
  );
  const daysUntilDeadline =
    opportunity.deadlineAt !== null
      ? Math.ceil((opportunity.deadlineAt - now) / DAY_MS)
      : null;

  // Only match opportunities targeted at the user's active roles.
  // If user has specific roles active alongside general_citizen, prioritize actual role intersections.
  const specificRoles = activeRoleSlugs.filter((s) => s !== 'general_citizen');
  const roleMatched =
    activeRoleSlugs.length === 0
      ? true
      : specificRoles.length > 0
        ? opportunity.targetRoles.some((r) => specificRoles.includes(r))
        : opportunity.targetRoles.some((r) => activeRoleSlugs.includes(r));

  let statusLabel: OpportunityStatusLabel = 'Open for applications';
  if (
    opportunity.verificationStatus === 'expired' ||
    (daysUntilDeadline !== null && daysUntilDeadline < 0)
  ) {
    statusLabel = 'Closed';
  } else if (
    opportunity.verificationStatus === 'awaiting_verification' ||
    opportunity.verificationStatus === 'sample_fixture'
  ) {
    statusLabel =
      eligibility.missingFields.length > 0
        ? 'More information needed'
        : daysUntilDeadline !== null && daysUntilDeadline <= 14
          ? 'Closing soon'
          : 'Not yet verified';
  } else if (eligibility.missingFields.length > 0) {
    statusLabel = 'More information needed';
  } else if (daysUntilDeadline !== null && daysUntilDeadline <= 14) {
    statusLabel = 'Closing soon';
  }

  const matchReasons: string[] = [];
  if (roleMatched && specificRoles.length > 0) {
    const matched = opportunity.targetRoles.filter((r) =>
      specificRoles.includes(r),
    );
    if (matched.length > 0) {
      matchReasons.push(`Fits role: ${matched.map((m) => m.replace(/_/g, ' ')).join(', ')}`);
    }
  }
  if (eligibility.metCount > 0) {
    matchReasons.push(
      `Meets ${eligibility.metCount} of ${eligibility.totalCount} profile checks`,
    );
  }
  if (eligibility.missingFields.length > 0) {
    matchReasons.push(
      `Needs ${eligibility.missingFields.length} more profile detail(s)`,
    );
  } else if (eligibility.unmetSoftCount > 0) {
    matchReasons.push(
      `${eligibility.unmetSoftCount} advisory condition(s) to confirm`,
    );
  }
  if (matchReasons.length === 0) {
    matchReasons.push(`Open to ${opportunity.targetRoles.map((r) => r.replace(/_/g, ' ')).join(', ')}`);
  }

  let recommendedNextAction = 'Review details and start tracking.';
  if (eligibility.status === 'not_eligible') {
    recommendedNextAction = 'Currently ineligible based on profile criteria.';
  } else if (eligibility.missingFields.length > 0) {
    recommendedNextAction = `Answer ${eligibility.missingFields.length} quick question(s) to check eligibility.`;
  } else if (eligibility.unmetSoftCount > 0) {
    recommendedNextAction = 'Check advisory income/age preference before applying.';
  } else if (!documents.ready) {
    const gapCount =
      documents.missingMandatoryCount + documents.expiredMandatoryCount;
    recommendedNextAction = `Upload or renew ${gapCount} required document(s) in Vault.`;
  } else if (lifecycle?.stage === 'submitted') {
    recommendedNextAction = 'Application submitted — monitor outcome & renewal watch.';
  } else if (lifecycle?.stage === 'awarded_or_active') {
    recommendedNextAction = 'Active benefit — keep renewal documents current.';
  } else {
    recommendedNextAction = 'Eligible & documents ready — review steps on official portal.';
  }

  let priorityScore = 0;
  if (eligibility.status === 'eligible') priorityScore += 40;
  else if (eligibility.status === 'possibly_eligible') priorityScore += 20;
  else priorityScore -= 40;

  if (roleMatched) priorityScore += 20;
  if (documents.ready) priorityScore += 15;
  if (lifecycle) priorityScore += 15;
  if (daysUntilDeadline !== null && daysUntilDeadline >= 0 && daysUntilDeadline <= 14) {
    priorityScore += 25;
  } else if (daysUntilDeadline !== null && daysUntilDeadline < 0) {
    priorityScore -= 50;
  }

  return {
    opportunity,
    eligibility,
    documents,
    lifecycle,
    daysUntilDeadline,
    roleMatched,
    matchReasons,
    statusLabel,
    recommendedNextAction,
    priorityScore,
  };
}

export function buildContinuityAssessments(
  opportunities: Opportunity[],
  profile: ProfileMap,
  vaultDocuments: DocumentIndexRecord[],
  lifecycles: OpportunityLifecycle[],
  activeRoleSlugs: string[],
  now = Date.now(),
): OpportunityAssessment[] {
  const lifecycleByOpp = new Map<string, OpportunityLifecycle>();
  for (const lc of lifecycles) {
    lifecycleByOpp.set(lc.opportunityId, lc);
  }

  return opportunities
    .map((opp) =>
      assessOpportunity(
        opp,
        profile,
        vaultDocuments,
        lifecycleByOpp.get(opp.id) ?? null,
        activeRoleSlugs,
        now,
      ),
    )
    .sort((a, b) => b.priorityScore - a.priorityScore);
}
