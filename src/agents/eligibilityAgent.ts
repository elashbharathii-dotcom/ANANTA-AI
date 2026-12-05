import type { Opportunity } from '../domain/schemas';
import { PROFILE_ATTRIBUTE_CATALOG } from '../domain/seed';
import {
  evaluateEligibility,
  type EligibilityResult,
  type ProfileMap,
} from '../engine/eligibility';
import type { AgentRequest, AgentResponse } from './contracts';

export interface EligibilityCheckInput {
  opportunity: Opportunity;
  profileMap: ProfileMap;
}

export interface NextQuestionSpec {
  key: string;
  question: string;
  valueType: 'number' | 'string' | 'boolean';
  options?: string[];
  placeholder: string;
  category: (typeof PROFILE_ATTRIBUTE_CATALOG)[number]['category'];
  sensitivity: (typeof PROFILE_ATTRIBUTE_CATALOG)[number]['sensitivity'];
  label: string;
}

export interface EligibilityIntelligenceResult {
  evaluation: EligibilityResult;
  plainExplanation: string;
  nextMissingQuestion: NextQuestionSpec | null;
}

export async function runEligibilityIntelligenceAgent(
  req: AgentRequest<EligibilityCheckInput>,
): Promise<AgentResponse<EligibilityIntelligenceResult>> {
  const start = performance.now();
  const { opportunity, profileMap } = req.payload;

  const evaluation = evaluateEligibility(
    opportunity.eligibilityRule,
    profileMap,
    Date.now(),
    opportunity.regionCode,
  );

  let plainExplanation = '';
  if (evaluation.decision === 'ELIGIBLE') {
    plainExplanation =
      req.locale === 'ta'
        ? `நீங்கள் ${evaluation.totalCount} நிபந்தனைகளையும் பூர்த்தி செய்கிறீர்கள் (தகுதியானவர்).`
        : `ELIGIBLE: You meet all ${evaluation.totalCount} evaluated criteria for this opportunity.`;
  } else if (evaluation.decision === 'NOT_ELIGIBLE') {
    const failed = evaluation.criteria
      .filter((c) => c.outcome === 'unmet' && c.isHardRequirement)
      .map((c) => c.label);
    plainExplanation =
      req.locale === 'ta'
        ? `தகுதியில்லை — கட்டாய நிபந்தனை பொருந்தவில்லை: ${failed.join('; ')}`
        : `NOT_ELIGIBLE: ${failed.join('; ')}.`;
  } else if (evaluation.decision === 'INSUFFICIENT_INFORMATION') {
    plainExplanation =
      req.locale === 'ta'
        ? `தகுதியை உறுதிப்படுத்த இன்னும் ${evaluation.missingFields.length} தகவல் தேவை.`
        : `INSUFFICIENT_INFORMATION: ${evaluation.missingFields.length} profile field(s) needed before eligibility can be confirmed.`;
  } else {
    plainExplanation =
      req.locale === 'ta'
        ? 'கூடுதல் விருப்ப நிபந்தனையை சரிபார்க்கவும்.'
        : 'POTENTIALLY_ELIGIBLE: Core criteria met, but an advisory condition needs review.';
  }

  let nextMissingQuestion: NextQuestionSpec | null = null;
  if (evaluation.missingFields.length > 0) {
    const fieldKey = evaluation.missingFields[0]!;
    const spec = PROFILE_ATTRIBUTE_CATALOG.find((item) => item.key === fieldKey);
    if (spec) {
      nextMissingQuestion = {
        key: spec.key,
        question:
          req.locale === 'ta'
            ? spec.simpleQuestion.ta
            : spec.simpleQuestion.en,
        valueType: spec.valueType,
        options: spec.options,
        placeholder: spec.placeholder,
        category: spec.category,
        sensitivity: spec.sensitivity,
        label: spec.label,
      };
    }
  }

  return {
    traceId: req.traceId,
    agent: 'eligibility_intelligence',
    ok: true,
    executionMode: 'deterministic_local',
    durationMs: Math.round(performance.now() - start),
    data: {
      evaluation,
      plainExplanation,
      nextMissingQuestion,
    },
  };
}
