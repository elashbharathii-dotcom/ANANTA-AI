import { describe, expect, it } from 'vitest';
import { evaluateEligibility, toProfileMap } from '../src/engine/eligibility';
import type { EligibilityPredicate, ProfileAttribute } from '../src/domain/schemas';

function makeAttr(
  key: string,
  value: ProfileAttribute['value'],
  expiresAt: number | null = null,
): ProfileAttribute {
  return {
    key,
    label: key,
    value,
    category: 'demographics',
    source: 'user_entered',
    sensitivity: 'public_predicate',
    verifiedAt: null,
    expiresAt,
    updatedAt: 1000,
  };
}

describe('Deterministic Eligibility Engine', () => {
  const scholarshipRule: EligibilityPredicate = {
    type: 'and',
    rules: [
      {
        type: 'rule',
        id: 'age_min',
        field: 'age',
        operator: 'gte',
        value: 18,
        label: 'Age >= 18',
      },
      {
        type: 'rule',
        id: 'income_max',
        field: 'annualHouseholdIncomeUsd',
        operator: 'lte',
        value: 10000,
        label: 'Income <= 10000',
      },
      {
        type: 'or',
        rules: [
          {
            type: 'rule',
            id: 'edu_ug',
            field: 'educationLevel',
            operator: 'eq',
            value: 'undergraduate',
            label: 'Undergraduate',
          },
          {
            type: 'rule',
            id: 'edu_pg',
            field: 'educationLevel',
            operator: 'eq',
            value: 'postgraduate',
            label: 'Postgraduate',
          },
        ],
      },
    ],
  };

  it('returns eligible and omits unmet sibling OR branches', () => {
    const profile = toProfileMap([
      makeAttr('age', 20),
      makeAttr('annualHouseholdIncomeUsd', 4500),
      makeAttr('educationLevel', 'undergraduate'),
    ]);
    const res = evaluateEligibility(scholarshipRule, profile);
    expect(res.status).toBe('eligible');
    expect(res.missingFields).toEqual([]);
    expect(res.metCount).toBe(3);
    expect(res.totalCount).toBe(3);
    expect(res.criteria.every((c) => c.outcome === 'met')).toBe(true);
  });

  it('returns possibly_eligible and lists missing fields when profile is incomplete', () => {
    const profile = toProfileMap([makeAttr('age', 20)]);
    const res = evaluateEligibility(scholarshipRule, profile);
    expect(res.status).toBe('possibly_eligible');
    expect(res.missingFields).toContain('annualHouseholdIncomeUsd');
    expect(res.missingFields).toContain('educationLevel');
  });

  it('returns not_eligible immediately when a hard requirement fails', () => {
    const profile = toProfileMap([
      makeAttr('age', 15),
      makeAttr('annualHouseholdIncomeUsd', 4500),
      makeAttr('educationLevel', 'undergraduate'),
    ]);
    const res = evaluateEligibility(scholarshipRule, profile);
    expect(res.status).toBe('not_eligible');
    expect(res.criteria.find((c) => c.id === 'age_min')?.outcome).toBe('unmet');
  });

  it('treats soft requirements as advisory (possibly_eligible)', () => {
    const rule: EligibilityPredicate = {
      type: 'and',
      rules: [
        {
          type: 'rule',
          id: 'hard_age',
          field: 'age',
          operator: 'gte',
          value: 60,
          label: 'Age >= 60',
          isHardRequirement: true,
        },
        {
          type: 'rule',
          id: 'soft_income',
          field: 'annualHouseholdIncomeUsd',
          operator: 'lte',
          value: 8000,
          label: 'Preferred income <= 8000',
          isHardRequirement: false,
        },
      ],
    };
    const profile = toProfileMap([
      makeAttr('age', 65),
      makeAttr('annualHouseholdIncomeUsd', 12000),
    ]);
    const res = evaluateEligibility(rule, profile);
    expect(res.status).toBe('possibly_eligible');
  });

  it('evaluates NOT rules with inverted outcome, enforces regionCode, and flags expired attributes', () => {
    const now = 10_000;
    const notRule: EligibilityPredicate = {
      type: 'not',
      rule: {
        type: 'rule',
        id: 'msme',
        field: 'isRegisteredMsme',
        operator: 'eq',
        value: true,
        label: 'Registered MSME',
      },
    };

    const profile = toProfileMap([
      makeAttr('isRegisteredMsme', false),
      makeAttr('regionCode', 'US'),
    ]);

    const resOk = evaluateEligibility(notRule, profile, now, 'GLOBAL');
    expect(resOk.status).toBe('eligible');
    expect(resOk.criteria[0]?.outcome).toBe('met');

    const resRegionMismatch = evaluateEligibility(notRule, profile, now, 'IN');
    expect(resRegionMismatch.status).toBe('not_eligible');

    const expiredProfile = toProfileMap([makeAttr('isRegisteredMsme', false, 5_000)]);
    const resExpired = evaluateEligibility(notRule, expiredProfile, now);
    expect(resExpired.status).toBe('possibly_eligible');
    expect(resExpired.missingFields).toContain('isRegisteredMsme');
  });

  it('matches all-India ("IN") scholarships across every Indian state and handles IN-TS/IN-TG aliases', () => {
    const simpleRule: EligibilityPredicate = {
      type: 'rule',
      id: 'undergrad_check',
      field: 'educationLevel',
      operator: 'eq',
      value: 'undergraduate',
      label: 'Undergraduate enrollment',
    };

    for (const region of ['IN-AS', 'IN-BR', 'IN-OR', 'IN-JK', 'IN-TG', 'IN-TS']) {
      const profile = toProfileMap([
        makeAttr('educationLevel', 'undergraduate'),
        makeAttr('regionCode', region),
      ]);
      const res = evaluateEligibility(simpleRule, profile, 10_000, 'IN');
      expect(res.status, `Region ${region} should match "IN" opportunity`).toBe('eligible');
    }

    const tgProfile = toProfileMap([
      makeAttr('educationLevel', 'undergraduate'),
      makeAttr('regionCode', 'IN-TS'),
    ]);
    expect(evaluateEligibility(simpleRule, tgProfile, 10_000, 'IN-TG').status).toBe('eligible');
  });
});
