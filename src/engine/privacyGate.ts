import type {
  ProfileAttribute,
  UserIntent,
  UserRole,
} from '../domain/schemas';
import type { OpportunityAssessment } from './continuity';

export interface MinimizedAiContext {
  activeRoleLabels: string[];
  activeIntentTitles: string[];
  safeAttributes: Record<string, string | number | boolean | string[]>;
  redactedAttributeKeys: string[];
  scrubbedFreeTextCount: number;
  opportunitySummary?: {
    id: string;
    title: string;
    eligibilityStatus: string;
    missingCriteriaLabels: string[];
    missingDocumentLabels: string[];
    daysUntilDeadline: number | null;
  };
}

export function scrubFreeTextPii(text: string): {
  cleaned: string;
  hadRedaction: boolean;
} {
  let hadRedaction = false;
  let cleaned = text.replace(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    () => {
      hadRedaction = true;
      return '[redacted-email]';
    },
  );

  // Redact long numeric sequences (phone numbers, national IDs, account numbers)
  cleaned = cleaned.replace(/\b(?:\+?\d[\d\s-]{7,16}\d)\b/g, () => {
    hadRedaction = true;
    return '[redacted-id]';
  });

  return { cleaned, hadRedaction };
}

function generalizeSensitiveAttribute(
  attr: ProfileAttribute,
): { key: string; value: string } | null {
  if (attr.key === 'annualHouseholdIncomeUsd' && typeof attr.value === 'number') {
    const bracket =
      attr.value <= 3000
        ? 'low_bracket'
        : attr.value <= 10000
          ? 'moderate_bracket'
          : 'upper_bracket';
    return { key: 'incomeBracket', value: bracket };
  }
  if (attr.key === 'hasDisabilityCertificate' && typeof attr.value === 'boolean') {
    return {
      key: 'accessibilitySupportEligible',
      value: attr.value ? 'certified' : 'none',
    };
  }
  return null;
}

export function buildMinimizedAiContext(params: {
  roles: UserRole[];
  attributes: ProfileAttribute[];
  intents: UserIntent[];
  assessment?: OpportunityAssessment | null;
}): MinimizedAiContext {
  const safeAttributes: Record<string, string | number | boolean | string[]> = {};
  const redactedAttributeKeys: string[] = [];
  let scrubbedFreeTextCount = 0;

  for (const attr of params.attributes) {
    if (attr.sensitivity === 'public_predicate') {
      safeAttributes[attr.key] = attr.value;
    } else {
      redactedAttributeKeys.push(attr.key);
      const generalized = generalizeSensitiveAttribute(attr);
      if (generalized) {
        safeAttributes[generalized.key] = generalized.value;
      }
    }
  }

  const activeIntentTitles = params.intents
    .filter((i) => i.status === 'active')
    .map((i) => {
      const res = scrubFreeTextPii(i.title);
      if (res.hadRedaction) scrubbedFreeTextCount += 1;
      return res.cleaned;
    });

  const context: MinimizedAiContext = {
    activeRoleLabels: params.roles.filter((r) => r.isActive).map((r) => r.label),
    activeIntentTitles,
    safeAttributes,
    redactedAttributeKeys,
    scrubbedFreeTextCount,
  };

  if (params.assessment) {
    const { opportunity, eligibility, documents, daysUntilDeadline } =
      params.assessment;
    context.opportunitySummary = {
      id: opportunity.id,
      title: opportunity.title,
      eligibilityStatus: eligibility.status,
      missingCriteriaLabels: eligibility.criteria
        .filter((c) => c.outcome === 'missing')
        .map((c) => c.label),
      missingDocumentLabels: documents.items
        .filter((i) => i.status !== 'valid' && i.spec.mandatory)
        .map((i) => `${i.spec.label} (${i.status})`),
      daysUntilDeadline,
    };
  }

  return context;
}
