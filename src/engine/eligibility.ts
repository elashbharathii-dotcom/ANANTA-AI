import type {
  AttributeValue,
  EligibilityPredicate,
  ProfileAttribute,
  RuleLeaf,
} from '../domain/schemas';

export type EligibilityStatus = 'eligible' | 'possibly_eligible' | 'not_eligible';

export type EligibilityDecision =
  | 'ELIGIBLE'
  | 'POTENTIALLY_ELIGIBLE'
  | 'NOT_ELIGIBLE'
  | 'INSUFFICIENT_INFORMATION';

export interface CriterionEvaluation {
  id: string;
  field: string;
  label: string;
  outcome: 'met' | 'unmet' | 'missing';
  isHardRequirement: boolean;
  actualValue?: AttributeValue;
}

export interface EligibilityResult {
  status: EligibilityStatus;
  decision: EligibilityDecision;
  criteria: CriterionEvaluation[];
  missingFields: string[];
  unmetSoftCount: number;
  metCount: number;
  totalCount: number;
}

export type ProfileMap = Record<string, ProfileAttribute | undefined>;

export function toProfileMap(attributes: ProfileAttribute[]): ProfileMap {
  const map: ProfileMap = {};
  for (const attr of attributes) {
    map[attr.key] = attr;
  }
  return map;
}

function compareLeaf(leaf: RuleLeaf, actual: AttributeValue): boolean {
  switch (leaf.operator) {
    case 'exists':
      return actual !== undefined && actual !== null && actual !== '';
    case 'eq':
      return actual === leaf.value;
    case 'neq':
      return actual !== leaf.value;
    case 'gt':
      return typeof actual === 'number' && typeof leaf.value === 'number' && actual > leaf.value;
    case 'gte':
      return typeof actual === 'number' && typeof leaf.value === 'number' && actual >= leaf.value;
    case 'lt':
      return typeof actual === 'number' && typeof leaf.value === 'number' && actual < leaf.value;
    case 'lte':
      return typeof actual === 'number' && typeof leaf.value === 'number' && actual <= leaf.value;
    case 'in':
      return (
        Array.isArray(leaf.value) &&
        !Array.isArray(actual) &&
        leaf.value.includes(actual as string | number)
      );
    case 'not_in':
      return (
        Array.isArray(leaf.value) &&
        !Array.isArray(actual) &&
        !leaf.value.includes(actual as string | number)
      );
    default:
      return false;
  }
}

interface InternalEval {
  status: EligibilityStatus;
  criteria: CriterionEvaluation[];
}

function evaluateNode(
  node: EligibilityPredicate,
  profile: ProfileMap,
  now: number,
): InternalEval {
  if (node.type === 'rule') {
    const isHard = node.isHardRequirement !== false;
    const attr = profile[node.field];
    const isExpired =
      attr !== undefined && attr.expiresAt !== null && attr.expiresAt < now;

    if (!attr || attr.value === '' || attr.value === undefined || isExpired) {
      return {
        status: 'possibly_eligible',
        criteria: [
          {
            id: node.id,
            field: node.field,
            label: isExpired ? `${node.label} (expired — re-verify)` : node.label,
            outcome: 'missing',
            isHardRequirement: isHard,
          },
        ],
      };
    }

    const passed = compareLeaf(node, attr.value);
    const status: EligibilityStatus = passed
      ? 'eligible'
      : isHard
        ? 'not_eligible'
        : 'possibly_eligible';

    return {
      status,
      criteria: [
        {
          id: node.id,
          field: node.field,
          label: node.label,
          outcome: passed ? 'met' : 'unmet',
          isHardRequirement: isHard,
          actualValue: attr.value,
        },
      ],
    };
  }

  if (node.type === 'and') {
    const childResults = node.rules.map((r) => evaluateNode(r, profile, now));
    const criteria = childResults.flatMap((c) => c.criteria);
    if (childResults.some((c) => c.status === 'not_eligible')) {
      return { status: 'not_eligible', criteria };
    }
    if (childResults.some((c) => c.status === 'possibly_eligible')) {
      return { status: 'possibly_eligible', criteria };
    }
    return { status: 'eligible', criteria };
  }

  if (node.type === 'or') {
    const childResults = node.rules.map((r) => evaluateNode(r, profile, now));
    const passing = childResults.filter((c) => c.status === 'eligible');
    if (passing.length > 0) {
      return {
        status: 'eligible',
        criteria: passing.flatMap((c) => c.criteria),
      };
    }
    const criteria = childResults.flatMap((c) => c.criteria);
    if (childResults.some((c) => c.status === 'possibly_eligible')) {
      return { status: 'possibly_eligible', criteria };
    }
    return { status: 'not_eligible', criteria };
  }

  // 'not'
  const inner = evaluateNode(node.rule, profile, now);
  const invertedStatus: EligibilityStatus =
    inner.status === 'eligible'
      ? 'not_eligible'
      : inner.status === 'not_eligible'
        ? 'eligible'
        : 'possibly_eligible';

  const invertedCriteria: CriterionEvaluation[] = inner.criteria.map((c) => ({
    ...c,
    label: `NOT (${c.label})`,
    outcome:
      invertedStatus === 'eligible'
        ? 'met'
        : invertedStatus === 'not_eligible'
          ? 'unmet'
          : 'missing',
  }));

  return {
    status: invertedStatus,
    criteria: invertedCriteria,
  };
}

function allowedRegionsFor(requiredRegionCode: string): string[] {
  // 'IN' permits national + Indian state ISO-3166-2 codes
  if (requiredRegionCode === 'IN') {
    return [
      'IN', 'IN-TN', 'IN-KA', 'IN-KL', 'IN-MH', 'IN-AP', 'IN-TS', 'IN-DL',
      'IN-UP', 'IN-WB', 'IN-GJ', 'IN-RJ', 'GLOBAL',
    ];
  }
  return [requiredRegionCode, 'GLOBAL'];
}

export function evaluateEligibility(
  predicate: EligibilityPredicate,
  profile: ProfileMap,
  now = Date.now(),
  requiredRegionCode?: string,
): EligibilityResult {
  const effectivePredicate: EligibilityPredicate =
    requiredRegionCode && requiredRegionCode !== 'GLOBAL'
      ? {
          type: 'and',
          rules: [
            {
              type: 'rule',
              id: `r_region_${requiredRegionCode}`,
              field: 'regionCode',
              operator: 'in',
              value: allowedRegionsFor(requiredRegionCode),
              label: `Available in region ${requiredRegionCode}`,
              isHardRequirement: true,
            },
            predicate,
          ],
        }
      : predicate;

  const result = evaluateNode(effectivePredicate, profile, now);
  const missingFields = Array.from(
    new Set(
      result.criteria
        .filter((c) => c.outcome === 'missing')
        .map((c) => c.field),
    ),
  );
  const unmetSoftCount = result.criteria.filter(
    (c) => c.outcome === 'unmet' && !c.isHardRequirement,
  ).length;
  const metCount = result.criteria.filter((c) => c.outcome === 'met').length;

  let decision: EligibilityDecision = 'ELIGIBLE';
  if (result.status === 'not_eligible') {
    decision = 'NOT_ELIGIBLE';
  } else if (result.status === 'possibly_eligible') {
    decision =
      missingFields.length > 0
        ? 'INSUFFICIENT_INFORMATION'
        : 'POTENTIALLY_ELIGIBLE';
  }

  return {
    status: result.status,
    decision,
    criteria: result.criteria,
    missingFields,
    unmetSoftCount,
    metCount,
    totalCount: result.criteria.length,
  };
}
