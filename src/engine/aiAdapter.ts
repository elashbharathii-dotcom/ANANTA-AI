import type {
  DocumentIndexRecord,
  ProfileAttribute,
  UserIntent,
  UserRole,
} from '../domain/schemas';
import type { OpportunityAssessment } from './continuity';
import {
  buildMinimizedAiContext,
  scrubFreeTextPii,
  type MinimizedAiContext,
} from './privacyGate';

export interface GuidanceResponse {
  headline: string;
  answer: string | null;
  steps: string[];
  cautionNote: string | null;
  sourceCitation: string | null;
  isSampleFixture: boolean;
  isGenerativeAi: boolean;
  minimizedContext: MinimizedAiContext;
  providerName: string;
}

export interface AiGuidanceAdapter {
  readonly providerName: string;
  readonly isGenerativeAi: boolean;
  generateGuidance(params: {
    question: string;
    roles: UserRole[];
    attributes: ProfileAttribute[];
    intents: UserIntent[];
    documents?: DocumentIndexRecord[];
    assessment?: OpportunityAssessment | null;
  }): Promise<GuidanceResponse>;
}

function answerStructuredQuestion(
  question: string,
  documents: DocumentIndexRecord[],
  assessment: OpportunityAssessment | null | undefined,
): string | null {
  const q = question.trim().toLowerCase();
  if (!q) return null;

  if (q.includes('expir') || q.includes('renew')) {
    const withExpiry = documents
      .filter((d) => d.expiresAt !== null)
      .sort((a, b) => (a.expiresAt ?? 0) - (b.expiresAt ?? 0));

    if (withExpiry.length === 0) {
      return 'No uploaded documents in your Vault currently have an expiry date set.';
    }
    const earliest = withExpiry[0]!;
    const dateStr = new Date(earliest.expiresAt!).toLocaleDateString();
    const expired = earliest.expiresAt! < Date.now();
    return expired
      ? `Earliest expiration: "${earliest.title}" (${earliest.docType.replace(/_/g, ' ')}) already expired on ${dateStr}.`
      : `Earliest upcoming expiration: "${earliest.title}" (${earliest.docType.replace(/_/g, ' ')}) expires on ${dateStr}.`;
  }

  if (q.includes('doc') || q.includes('missing') || q.includes('upload')) {
    if (!assessment) {
      return `You currently have ${documents.length} document(s) in your Vault. Open an opportunity in Radar to compare exact mandatory requirements.`;
    }
    const gaps = assessment.documents.items.filter(
      (i) => i.spec.mandatory && i.status !== 'valid',
    );
    if (gaps.length === 0) {
      return `All ${assessment.documents.items.filter((i) => i.spec.mandatory).length} mandatory documents for ${assessment.opportunity.title} are valid in your Vault.`;
    }
    return `Document gaps for ${assessment.opportunity.title}: ${gaps
      .map((g) => `${g.spec.label} (${g.status})`)
      .join(', ')}.`;
  }

  if (q.includes('deadline') || q.includes('due') || q.includes('when')) {
    if (!assessment) {
      return 'Select an opportunity to inspect its exact application deadline.';
    }
    if (assessment.daysUntilDeadline === null) {
      return `${assessment.opportunity.title} has a rolling intake with no fixed closing date.`;
    }
    return assessment.daysUntilDeadline >= 0
      ? `${assessment.opportunity.title} closes in ${assessment.daysUntilDeadline} day(s) (${new Date(assessment.opportunity.deadlineAt!).toLocaleDateString()}).`
      : `The listed deadline for ${assessment.opportunity.title} passed ${Math.abs(assessment.daysUntilDeadline)} day(s) ago.`;
  }

  if (q.includes('eligib') || q.includes('qualif') || q.includes('why')) {
    if (!assessment) {
      return 'Select an opportunity to see a criterion-by-criterion eligibility breakdown.';
    }
    const unmet = assessment.eligibility.criteria.filter(
      (c) => c.outcome === 'unmet',
    );
    const missing = assessment.eligibility.criteria.filter(
      (c) => c.outcome === 'missing',
    );
    if (assessment.eligibility.status === 'eligible') {
      return `You meet all ${assessment.eligibility.totalCount} deterministic criteria evaluated for ${assessment.opportunity.title}.`;
    }
    const parts: string[] = [];
    if (unmet.length) {
      parts.push(`Unmet: ${unmet.map((u) => u.label).join('; ')}`);
    }
    if (missing.length) {
      parts.push(`Missing profile info: ${missing.map((m) => m.label).join('; ')}`);
    }
    return parts.join(' | ');
  }

  const scrubbed = scrubFreeTextPii(question.trim());
  return `No cloud LLM is connected in offline mode to answer open-ended queries ("${scrubbed.cleaned}"). Try asking about: earliest expiring document, missing documents, deadline, or why you are eligible.`;
}

export class LocalDeterministicGuidanceAdapter implements AiGuidanceAdapter {
  readonly providerName = 'Offline Deterministic Logic — No Generative AI';
  readonly isGenerativeAi = false;

  async generateGuidance(params: {
    question: string;
    roles: UserRole[];
    attributes: ProfileAttribute[];
    intents: UserIntent[];
    documents?: DocumentIndexRecord[];
    assessment?: OpportunityAssessment | null;
  }): Promise<GuidanceResponse> {
    const minimizedContext = buildMinimizedAiContext(params);
    const assessment = params.assessment;
    const documents = params.documents ?? [];
    const answer = answerStructuredQuestion(params.question, documents, assessment);

    if (!assessment) {
      const rolesText =
        minimizedContext.activeRoleLabels.length > 0
          ? minimizedContext.activeRoleLabels.join(', ')
          : 'General Citizen';

      return {
        headline: `Continuity guidance for: ${rolesText}`,
        answer,
        steps: [
          'Review matching opportunities in Opportunity Radar to inspect exact rule breakdowns.',
          'Complete only the profile fields flagged as missing for your chosen opportunities.',
          'Upload required documents to the encrypted Document Vault to track readiness and expiries.',
        ],
        cautionNote:
          'All evaluation ran deterministically on your device. No external AI call was made.',
        sourceCitation: null,
        isSampleFixture: false,
        isGenerativeAi: false,
        minimizedContext,
        providerName: this.providerName,
      };
    }

    const { opportunity, eligibility, documents: docReadiness, daysUntilDeadline } =
      assessment;

    if (eligibility.status === 'not_eligible') {
      const failed = eligibility.criteria
        .filter((c) => c.outcome === 'unmet' && c.isHardRequirement)
        .map((c) => c.label);
      return {
        headline: `Not currently eligible for ${opportunity.title}`,
        answer,
        steps: [
          ...failed.map((f) => `Unmet requirement: ${f}`),
          'Explore alternative opportunities matching your active roles in Opportunity Radar.',
        ],
        cautionNote:
          'Evaluated deterministically against your local profile—no LLM guesswork.',
        sourceCitation: `${opportunity.provider} — ${opportunity.sourceUrl}`,
        isSampleFixture: opportunity.isSampleFixture,
        isGenerativeAi: false,
        minimizedContext,
        providerName: this.providerName,
      };
    }

    const steps: string[] = [];
    if (eligibility.missingFields.length > 0) {
      steps.push(
        `Confirm missing profile criteria: ${eligibility.criteria
          .filter((c) => c.outcome === 'missing')
          .map((c) => c.label)
          .join('; ')}.`,
      );
    }

    const docGaps = docReadiness.items.filter(
      (i) => i.spec.mandatory && i.status !== 'valid',
    );
    if (docGaps.length > 0) {
      steps.push(
        `Prepare missing or expired documents in Vault: ${docGaps
          .map((d) => `${d.spec.label} (${d.status})`)
          .join(', ')}.`,
      );
    } else {
      steps.push('All mandatory documents are verified and valid in your Vault.');
    }

    for (const s of opportunity.steps) {
      steps.push(s);
    }

    const cautionNote =
      daysUntilDeadline !== null && daysUntilDeadline <= 14 && daysUntilDeadline >= 0
        ? `Urgent deadline: ${daysUntilDeadline} day(s) remaining.`
        : opportunity.isSampleFixture
          ? 'Sample development fixture — always verify live terms on the official portal.'
          : null;

    return {
      headline: `Action Plan for ${opportunity.title}`,
      answer,
      steps,
      cautionNote,
      sourceCitation: `${opportunity.provider} — ${opportunity.sourceUrl}`,
      isSampleFixture: opportunity.isSampleFixture,
      isGenerativeAi: false,
      minimizedContext,
      providerName: this.providerName,
    };
  }
}
