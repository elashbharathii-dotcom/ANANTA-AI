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

function normalizeIndianRegion(raw: string): string {
  const upper = raw.trim().toUpperCase();
  if (upper === 'IN-TS') return 'IN-TG';
  return upper;
}

function isRegionMatch(requiredRegionCode: string, actualValue: AttributeValue): boolean {
  const reqNorm = normalizeIndianRegion(requiredRegionCode);
  if (reqNorm === 'GLOBAL' || reqNorm === 'ALL') return true;
  const actualStr = typeof actualValue === 'string' ? normalizeIndianRegion(actualValue) : '';
  if (!actualStr) return false;
  if (actualStr === 'GLOBAL') return true;
  if (reqNorm === 'IN') {
    return actualStr === 'IN' || actualStr.startsWith('IN-');
  }
  return actualStr === reqNorm;
}

function allowedRegionsFor(requiredRegionCode: string): string[] {
  const reqNorm = normalizeIndianRegion(requiredRegionCode);
  if (reqNorm === 'IN') {
    return [
      'IN', 'IN-AP', 'IN-AR', 'IN-AS', 'IN-BR', 'IN-CG', 'IN-GA', 'IN-GJ',
      'IN-HR', 'IN-HP', 'IN-JH', 'IN-KA', 'IN-KL', 'IN-MP', 'IN-MH', 'IN-MN',
      'IN-ML', 'IN-MZ', 'IN-NL', 'IN-OR', 'IN-OD', 'IN-PB', 'IN-RJ', 'IN-SK',
      'IN-TN', 'IN-TG', 'IN-TS', 'IN-TR', 'IN-UP', 'IN-UK', 'IN-UT', 'IN-WB',
      'IN-AN', 'IN-CH', 'IN-DN', 'IN-DD', 'IN-DL', 'IN-JK', 'IN-LA', 'IN-LD',
      'IN-PY', 'GLOBAL',
    ];
  }
  if (reqNorm === 'IN-TG') return ['IN-TG', 'IN-TS', 'GLOBAL'];
  return [reqNorm, 'GLOBAL'];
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
  // Ensure normalized region compatibility even for any unlisted Indian sub-region code
  if (
    requiredRegionCode &&
    profile.regionCode?.value !== undefined &&
    isRegionMatch(requiredRegionCode, profile.regionCode.value)
  ) {
    for (const c of result.criteria) {
      if (c.id === `r_region_${requiredRegionCode}` && c.outcome === 'unmet') {
        c.outcome = 'met';
      }
    }
  }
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
