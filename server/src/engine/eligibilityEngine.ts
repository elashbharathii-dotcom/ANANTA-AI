import crypto from 'node:crypto';
import type { EligibilityPredicate, OpportunityDTO } from '../domain/contracts.js';

export type Stage5EligibilityStatus =
  | 'eligible'
  | 'possibly_eligible'
  | 'more_information_required'
  | 'not_eligible'
  | 'eligibility_cannot_be_verified';

export type ApplicationPeriodStatus =
  | 'open'
  | 'upcoming'
  | 'closed'
  | 'rolling_or_unconfirmed';

export interface MissingDocumentDetail {
  docType: string;
  label: string;
  mandatory: boolean;
}

export interface OfficialDecisionSource {
  provider: string;
  sourceUrl: string;
  applicationUrl: string;
  notificationUrl: string | null;
  verificationStatus: string;
  ruleCitation: string | null;
}

export interface StudentEligibilityProfile {
  age?: number;
  dateOfBirth?: string;
  gender?: 'female' | 'male' | 'other';
  regionCode?: string;
  domicileState?: string;
  annualHouseholdIncomeInr?: number;
  educationLevel?: string;
  courseType?: string;
  institutionName?: string;
  institutionType?: 'government' | 'aided' | 'private' | 'premier_national';
  academicScorePercent?: number;
  socialCategory?: string;
  eligibilityCategories?: string[];
  hasDisabilityCertificate?: boolean;
  disabilityPercent?: number;
  isOrphanOrDefenseWard?: boolean;
  attendedGovtSchool?: boolean;
}

export interface Stage5EligibilityEvaluation {
  status: Stage5EligibilityStatus;
  label:
    | 'Eligible'
    | 'Potentially eligible'
    | 'Not eligible'
    | 'Requires additional information'
    | 'Eligibility cannot be verified';
  whyQualifies: string;
  satisfiedConditions: string[];
  unmetConditions: string[];
  unverifiedConditions: string[];
  missingFields: string[];
  missingDocuments: MissingDocumentDetail[];
  missingDocumentLabels: string[];
  applicationPeriodStatus: ApplicationPeriodStatus;
  applicationPeriodSummary: string;
  officialSource: OfficialDecisionSource;
  matchScore: number;
}

const EDUCATION_LEVEL_ALIASES: Record<string, string> = {
  ug: 'undergraduate',
  undergrad: 'undergraduate',
  undergraduate: 'undergraduate',
  bachelor: 'undergraduate',
  pg: 'postgraduate',
  postgrad: 'postgraduate',
  postgraduate: 'postgraduate',
  master: 'postgraduate',
  phd: 'doctoral',
  doctoral: 'doctoral',
  research: 'doctoral',
  diploma: 'diploma',
  iti: 'diploma',
  polytechnic: 'diploma',
  school: 'high_school',
  high_school: 'high_school',
  secondary: 'high_school',
  higher_secondary: 'high_school',
  class_10: 'high_school',
  class_12: 'high_school',
};

const DOC_TYPE_ALIASES: Record<string, string[]> = {
  caste_or_category_certificate: ['caste_or_category_certificate', 'caste_certificate', 'category_certificate'],
  caste_certificate: ['caste_certificate', 'caste_or_category_certificate', 'category_certificate'],
  residency_proof: ['residency_proof', 'domicile_certificate'],
  domicile_certificate: ['domicile_certificate', 'residency_proof'],
  academic_transcript: ['academic_transcript', 'marksheet', 'enrollment_proof'],
  enrollment_proof: ['enrollment_proof', 'bonafide_certificate', 'academic_transcript'],
};

export function normalizeEducationLevel(raw?: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return EDUCATION_LEVEL_ALIASES[key] ?? (key || undefined);
}

export function normalizeRegionCode(raw?: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const norm = raw.trim().toUpperCase();
  if (norm === 'IN-TS') return 'IN-TG';
  return norm || undefined;
}

export function computeAgeFromDob(dateOfBirth?: string | null, explicitAge?: unknown): number | undefined {
  if (typeof explicitAge === 'number' && Number.isFinite(explicitAge) && explicitAge > 0) {
    return explicitAge;
  }
  if (!dateOfBirth) return undefined;
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return undefined;
  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const mDiff = now.getUTCMonth() - dob.getUTCMonth();
  if (mDiff < 0 || (mDiff === 0 && now.getUTCDate() < dob.getUTCDate())) {
    age -= 1;
  }
  return age >= 0 && age <= 110 ? age : undefined;
}

export function computeProfileSnapshotHash(
  profile: Record<string, unknown>,
  availableDocTypes: string[],
): string {
  const canonical = JSON.stringify({
    profile: Object.keys(profile)
      .sort()
      .reduce<Record<string, unknown>>((acc, k) => {
        if (profile[k] !== undefined && profile[k] !== null && profile[k] !== '') {
          acc[k] = profile[k];
        }
        return acc;
      }, {}),
    docs: [...new Set(availableDocTypes)].sort(),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 32);
}

export function statusDisplayLabel(
  status: Stage5EligibilityStatus,
): Stage5EligibilityEvaluation['label'] {
  switch (status) {
    case 'eligible':
      return 'Eligible';
    case 'possibly_eligible':
      return 'Potentially eligible';
    case 'not_eligible':
      return 'Not eligible';
    case 'eligibility_cannot_be_verified':
      return 'Eligibility cannot be verified';
    default:
      return 'Requires additional information';
  }
}

export function evaluateApplicationPeriod(
  opp: Pick<OpportunityDTO, 'opensAt' | 'deadlineAt' | 'isRolling' | 'verificationStatus'>,
  nowMs = Date.now(),
): { periodStatus: ApplicationPeriodStatus; summary: string } {
  const isRolling = Boolean(opp.isRolling);
  if (opp.verificationStatus === 'expired' || (opp.deadlineAt != null && opp.deadlineAt < nowMs && !isRolling)) {
    const closedDate = opp.deadlineAt ? new Date(opp.deadlineAt).toLocaleDateString('en-IN') : 'closed cycle';
    return {
      periodStatus: 'closed',
      summary: `Application period closed (${closedDate}). Wait for next official cycle.`,
    };
  }
  if (opp.opensAt != null && opp.opensAt > nowMs) {
    return {
      periodStatus: 'upcoming',
      summary: `Upcoming cycle — opens on ${new Date(opp.opensAt).toLocaleDateString('en-IN')}.`,
    };
  }
  if (opp.deadlineAt != null && opp.deadlineAt >= nowMs) {
    return {
      periodStatus: 'open',
      summary: `Open now — submit before ${new Date(opp.deadlineAt).toLocaleDateString('en-IN')}.`,
    };
  }
  if (isRolling) {
    return {
      periodStatus: 'rolling_or_unconfirmed',
      summary: 'Rolling portal intake — open throughout the eligible cycle.',
    };
  }
  return {
    periodStatus: 'rolling_or_unconfirmed',
    summary: 'Cycle dates vary by academic year — verify current notice on official portal.',
  };
}

/**
 * Evaluates a structured predicate AST deterministically without letting any
 * LLM override rule truth.
 */
export function evaluatePredicateAst(
  predicate: EligibilityPredicate,
  rawProfile: Record<string, unknown>,
): {
  astState: 'eligible' | 'possibly' | 'more_info' | 'not_eligible';
  satisfied: string[];
  unmetHard: string[];
  advisoryUnmet: string[];
  missingFields: Set<string>;
} {
  const missingFields = new Set<string>();
  const satisfied: string[] = [];
  const unmetHard: string[] = [];
  const advisoryUnmet: string[] = [];

  const profile: Record<string, unknown> = {
    ...rawProfile,
    educationLevel: normalizeEducationLevel(rawProfile.educationLevel) ?? rawProfile.educationLevel,
    regionCode: normalizeRegionCode(rawProfile.regionCode) ?? rawProfile.regionCode,
    domicileState: normalizeRegionCode(rawProfile.domicileState) ?? rawProfile.domicileState,
  };

  const check = (node: EligibilityPredicate): 'eligible' | 'possibly' | 'more_info' | 'not_eligible' => {
    if (node.type === 'and') {
      const results = node.rules.map(check);
      if (results.includes('not_eligible')) return 'not_eligible';
      if (results.includes('more_info')) return 'more_info';
      if (results.includes('possibly')) return 'possibly';
      return 'eligible';
    }
    if (node.type === 'or') {
      const results = node.rules.map(check);
      if (results.includes('eligible')) return 'eligible';
      if (results.includes('possibly')) return 'possibly';
      if (results.includes('more_info')) return 'more_info';
      return 'not_eligible';
    }
    if (node.type === 'not') {
      const inner = check(node.rule);
      if (inner === 'eligible') return 'not_eligible';
      if (inner === 'not_eligible') return 'eligible';
      return inner;
    }

    const isHard = node.isHardRequirement !== false;
    let rawVal = profile[node.field];
    if (rawVal === undefined && node.field === 'regionCode' && profile.domicileState) {
      rawVal = profile.domicileState;
    }
    if (rawVal === undefined && node.field === 'domicileState' && profile.regionCode) {
      rawVal = profile.regionCode;
    }

    if (rawVal === undefined || rawVal === null || rawVal === '') {
      missingFields.add(node.field);
      if (!isHard) advisoryUnmet.push(`Optional detail not yet provided: ${node.label}`);
      return isHard ? 'more_info' : 'possibly';
    }

    const normalizedNodeValue =
      node.field === 'regionCode' || node.field === 'domicileState'
        ? Array.isArray(node.value)
          ? node.value.map((v) => (typeof v === 'string' ? normalizeRegionCode(v) ?? v : v))
          : typeof node.value === 'string'
            ? normalizeRegionCode(node.value) ?? node.value
            : node.value
        : node.field === 'educationLevel'
          ? Array.isArray(node.value)
            ? node.value.map((v) => (typeof v === 'string' ? normalizeEducationLevel(v) ?? v : v))
            : typeof node.value === 'string'
              ? normalizeEducationLevel(node.value) ?? node.value
              : node.value
          : node.value;

    let ok = false;
    switch (node.operator) {
      case 'exists':
        ok = Boolean(rawVal);
        break;
      case 'eq':
        ok = rawVal === normalizedNodeValue;
        break;
      case 'neq':
        ok = rawVal !== normalizedNodeValue;
        break;
      case 'gt':
        ok = typeof rawVal === 'number' && typeof normalizedNodeValue === 'number' && rawVal > normalizedNodeValue;
        break;
      case 'gte':
        ok = typeof rawVal === 'number' && typeof normalizedNodeValue === 'number' && rawVal >= normalizedNodeValue;
        break;
      case 'lt':
        ok = typeof rawVal === 'number' && typeof normalizedNodeValue === 'number' && rawVal < normalizedNodeValue;
        break;
      case 'lte':
        ok = typeof rawVal === 'number' && typeof normalizedNodeValue === 'number' && rawVal <= normalizedNodeValue;
        break;
      case 'in':
        ok = Array.isArray(normalizedNodeValue) && normalizedNodeValue.includes(rawVal as string | number);
        break;
      case 'not_in':
        ok = Array.isArray(normalizedNodeValue) && !normalizedNodeValue.includes(rawVal as string | number);
        break;
    }

    if (ok) {
      satisfied.push(`Met: ${node.label}`);
      return 'eligible';
    }
    if (isHard) {
      unmetHard.push(`Not met: ${node.label} (profile: ${String(rawVal)})`);
      return 'not_eligible';
    }
    advisoryUnmet.push(`Advisory preference not met: ${node.label}`);
    return 'possibly';
  };

  const astState = check(predicate);
  return { astState, satisfied, unmetHard, advisoryUnmet, missingFields };
}

/**
 * Stage 5 Master Deterministic Eligibility Engine:
 * Evaluates all 12 verified eligibility dimensions cleanly without LLM override.
 */
export function evaluateOpportunityEligibility(
  opportunity: OpportunityDTO,
  rawProfile: Record<string, unknown>,
  availableDocTypes: string[] = [],
  nowMs = Date.now(),
): Stage5EligibilityEvaluation {
  const effectiveAge = computeAgeFromDob(
    typeof rawProfile.dateOfBirth === 'string' ? rawProfile.dateOfBirth : undefined,
    rawProfile.age,
  );
  const enrichedProfile: Record<string, unknown> = {
    ...rawProfile,
    ...(effectiveAge !== undefined ? { age: effectiveAge } : {}),
    educationLevel: normalizeEducationLevel(rawProfile.educationLevel) ?? rawProfile.educationLevel,
    regionCode: normalizeRegionCode(rawProfile.regionCode) ?? rawProfile.regionCode,
    domicileState: normalizeRegionCode(rawProfile.domicileState) ?? rawProfile.domicileState,
  };

  // 1. Evaluate structured predicate AST
  const ast = evaluatePredicateAst(opportunity.eligibilityRule, enrichedProfile);
  const satisfied = new Set<string>(ast.satisfied);
  const unmet = new Set<string>(ast.unmetHard);
  const unverified = new Set<string>(ast.advisoryUnmet);
  const missingFields = new Set<string>(ast.missingFields);
  let hasAdvisoryOnly = ast.astState === 'possibly';

  // 2. Age criteria (when opportunity defines minAge or maxAge)
  if (opportunity.minAge != null || opportunity.maxAge != null) {
    if (effectiveAge === undefined) {
      missingFields.add('age');
      const rangeStr = `${opportunity.minAge ?? 0}–${opportunity.maxAge ?? 'open'} yrs`;
      unverified.add(`Age unverified (scheme requires ${rangeStr})`);
    } else {
      const tooYoung = opportunity.minAge != null && effectiveAge < opportunity.minAge;
      const tooOld = opportunity.maxAge != null && effectiveAge > opportunity.maxAge;
      if (tooYoung || tooOld) {
        unmet.add(
          `Age out of range: ${effectiveAge} yrs (allowed ${opportunity.minAge ?? 0}–${opportunity.maxAge ?? 'any'} yrs)`,
        );
      } else {
        satisfied.add(`Met: Age ${effectiveAge} yrs within required limit`);
      }
    }
  }

  // 3. Education level & course qualification checks
  const reqLevels = (opportunity.educationLevels ?? []).filter((l) => l && l !== 'all');
  if (reqLevels.length > 0) {
    const edu = typeof enrichedProfile.educationLevel === 'string' ? enrichedProfile.educationLevel : undefined;
    if (!edu) {
      missingFields.add('educationLevel');
      unverified.add(`Education level unverified (requires ${reqLevels.join(', ')})`);
    } else if (!reqLevels.includes(edu)) {
      unmet.add(`Education level mismatch: profile shows "${edu}", requires ${reqLevels.join(' / ')}`);
    } else {
      satisfied.add(`Met: Education level "${edu}" qualifies`);
    }
  }

  const reqCourses = (opportunity.courseTypes ?? []).filter((c) => c && c !== 'all');
  if (reqCourses.length > 0) {
    const course = typeof enrichedProfile.courseType === 'string' ? enrichedProfile.courseType.toLowerCase() : undefined;
    const edu = typeof enrichedProfile.educationLevel === 'string' ? enrichedProfile.educationLevel.toLowerCase() : undefined;
    if (!course && !edu) {
      missingFields.add('courseType');
      unverified.add(`Course stream unverified (eligible streams: ${reqCourses.join(', ')})`);
    } else {
      const levelTaggedAsCourse = edu ? reqCourses.includes(edu) : false;
      const courseMatches = course ? reqCourses.includes(course) : false;
      if (!courseMatches && !levelTaggedAsCourse) {
        if (!course) {
          missingFields.add('courseType');
          unverified.add(`Course stream needed (requires ${reqCourses.join(' / ')})`);
        } else {
          unmet.add(`Course stream "${course}" is outside eligible streams (${reqCourses.join(', ')})`);
        }
      } else {
        satisfied.add(`Met: Academic stream (${course ?? edu}) eligible`);
      }
    }
  }

  // 4. Academic marks benchmark
  if (opportunity.minMarksPercent != null && opportunity.minMarksPercent > 0) {
    const score =
      typeof enrichedProfile.academicScorePercent === 'number'
        ? enrichedProfile.academicScorePercent
        : undefined;
    if (score === undefined) {
      missingFields.add('academicScorePercent');
      unverified.add(`Previous exam score unverified (minimum ${opportunity.minMarksPercent}% required)`);
    } else if (score < opportunity.minMarksPercent) {
      unmet.add(`Marks below cutoff: ${score}% < required ${opportunity.minMarksPercent}%`);
    } else {
      satisfied.add(`Met: Academic score ${score}% meets >= ${opportunity.minMarksPercent}% benchmark`);
    }
  }

  // 5. Family income ceiling
  if (opportunity.maxFamilyIncomeInr != null && opportunity.maxFamilyIncomeInr > 0) {
    const income =
      typeof enrichedProfile.annualHouseholdIncomeInr === 'number'
        ? enrichedProfile.annualHouseholdIncomeInr
        : undefined;
    if (income === undefined) {
      missingFields.add('annualHouseholdIncomeInr');
      unverified.add(
        `Family income unverified (ceiling <= ₹${opportunity.maxFamilyIncomeInr.toLocaleString('en-IN')}/yr)`,
      );
    } else if (income > opportunity.maxFamilyIncomeInr) {
      unmet.add(
        `Annual family income ₹${income.toLocaleString('en-IN')} exceeds cap ₹${opportunity.maxFamilyIncomeInr.toLocaleString('en-IN')}`,
      );
    } else {
      satisfied.add(
        `Met: Family income ₹${income.toLocaleString('en-IN')} <= ₹${opportunity.maxFamilyIncomeInr.toLocaleString('en-IN')}`,
      );
    }
  }

  // 6. State & domicile restriction
  const effectiveRegion =
    normalizeRegionCode(enrichedProfile.domicileState) ??
    normalizeRegionCode(enrichedProfile.regionCode);
  const oppRegion = normalizeRegionCode(opportunity.regionCode) ?? opportunity.regionCode;

  if (oppRegion && oppRegion.startsWith('IN-')) {
    if (!effectiveRegion) {
      missingFields.add('regionCode');
      unverified.add(`State domicile unverified (restricted to ${oppRegion})`);
    } else if (effectiveRegion !== oppRegion) {
      const hasRegionRuleInPredicate = JSON.stringify(opportunity.eligibilityRule).includes('"field":"regionCode"');
      if (!hasRegionRuleInPredicate || ast.astState !== 'eligible') {
        unmet.add(`State domicile mismatch: requires ${oppRegion}, profile shows ${effectiveRegion}`);
      }
    } else {
      satisfied.add(`Met: Domicile matches ${oppRegion}`);
    }
  } else if (oppRegion === 'IN') {
    if (!effectiveRegion) {
      if (opportunity.domicileRequired) {
        missingFields.add('regionCode');
        unverified.add('Indian state/residence unverified');
      } else {
        satisfied.add('All-India scope (open across Indian states)');
      }
    } else if (effectiveRegion === 'IN' || effectiveRegion.startsWith('IN-')) {
      satisfied.add(`Met: All-India domicile satisfied (${effectiveRegion})`);
    }
  }

  // 7. Category-specific eligibility ONLY when scheme restricts categories (skip universal schemes allowing 'general'/'all'/'open')
  const rawCats = (opportunity.allowedCategories ?? []).map((c) => c.trim().toLowerCase()).filter(Boolean);
  const isUniversalCategory =
    rawCats.length === 0 ||
    rawCats.includes('all') ||
    rawCats.includes('open') ||
    rawCats.includes('general');
  const reqCats = isUniversalCategory ? [] : rawCats;
  if (reqCats.length > 0) {
    const socialCat =
      typeof enrichedProfile.socialCategory === 'string'
        ? enrichedProfile.socialCategory.toLowerCase()
        : undefined;
    const tagList = Array.isArray(enrichedProfile.eligibilityCategories)
      ? enrichedProfile.eligibilityCategories.map((t) => String(t).toLowerCase())
      : [];
    const studentCats = new Set([socialCat, ...tagList].filter(Boolean) as string[]);

    if (studentCats.size === 0) {
      missingFields.add('socialCategory');
      unverified.add(`Social/scheme category unverified (scheme targets: ${reqCats.join(', ').toUpperCase()})`);
    } else if (!reqCats.some((c) => studentCats.has(c))) {
      unmet.add(
        `Category restriction: requires ${reqCats.map((c) => c.toUpperCase()).join(' / ')} (profile: ${socialCat?.toUpperCase() ?? 'General'})`,
      );
    } else {
      satisfied.add(`Met: Category qualifies (${Array.from(studentCats).join(', ').toUpperCase()})`);
    }
  }

  // 8. Gender-specific eligibility ONLY when scheme restricts to specific gender(s)
  const rawGenders = (opportunity.allowedGenders ?? [])
    .map((g) => g.toLowerCase())
    .filter((g) => g && g !== 'all');
  const isAllGendersOpen =
    rawGenders.length === 0 ||
    (rawGenders.includes('female') && rawGenders.includes('male'));
  const reqGenders = isAllGendersOpen ? [] : rawGenders;
  if (reqGenders.length > 0) {
    const gender = typeof enrichedProfile.gender === 'string' ? enrichedProfile.gender.toLowerCase() : undefined;
    if (!gender) {
      missingFields.add('gender');
      unverified.add(`Gender eligibility unverified (restricted to ${reqGenders.join(' / ')})`);
    } else if (!reqGenders.includes(gender)) {
      unmet.add(`Gender restriction: scheme is only for ${reqGenders.join(' / ')}`);
    } else {
      satisfied.add(`Met: Gender criterion satisfied (${gender})`);
    }
  }

  // 9. Disability-specific eligibility ONLY when scheme specifies disability requirement
  if (opportunity.disabilityPercentMin != null && opportunity.disabilityPercentMin > 0) {
    const hasCert = enrichedProfile.hasDisabilityCertificate;
    const pct = typeof enrichedProfile.disabilityPercent === 'number' ? enrichedProfile.disabilityPercent : undefined;
    if (hasCert === undefined && pct === undefined) {
      missingFields.add('disabilityPercent');
      unverified.add(`UDID / disability status unverified (requires >= ${opportunity.disabilityPercentMin}%)`);
    } else if (hasCert === false) {
      unmet.add('Disability restriction: scheme requires certified PwD / UDID benchmark disability');
    } else if (pct !== undefined && pct < opportunity.disabilityPercentMin) {
      unmet.add(`Disability percentage ${pct}% below minimum ${opportunity.disabilityPercentMin}%`);
    } else if (pct === undefined && hasCert === true) {
      missingFields.add('disabilityPercent');
      unverified.add(`Disability percentage needed (minimum ${opportunity.disabilityPercentMin}%)`);
    } else {
      satisfied.add(`Met: PwD disability >= ${opportunity.disabilityPercentMin}% verified`);
    }
  }

  // 10. Institution-type / institution-verification check when applicable
  const instType =
    typeof enrichedProfile.institutionType === 'string'
      ? enrichedProfile.institutionType.toLowerCase()
      : undefined;
  const instName =
    typeof enrichedProfile.institutionName === 'string'
      ? enrichedProfile.institutionName.trim()
      : undefined;
  const requiresPremierOrGovtInst =
    /\b(iit|nit|iiit|premier institution|central universit)\b/i.test(
      `${opportunity.title} ${opportunity.summary} ${(opportunity.eligibleGroups ?? []).join(' ')}`,
    );
  const requiresGovtOrAidedInst =
    /\b(government\s*college|govt\.?\s*(?:school|college|institution)|government[\s-]aided)\b/i.test(
      `${opportunity.summary} ${(opportunity.eligibleGroups ?? []).join(' ')}`,
    );
  if (requiresPremierOrGovtInst && !instName && !instType) {
    missingFields.add('institutionName');
    unverified.add('Institution verification needed (premier / central institution criteria apply)');
  } else if (instName || instType) {
    if (requiresGovtOrAidedInst && instType === 'private') {
      unmet.add('Institution restriction: scheme targets Government or Government-aided institutions');
    } else if (instName) {
      satisfied.add(`Institution noted: ${instName}`);
    }
  }

  // 11. Application period check
  const period = evaluateApplicationPeriod(opportunity, nowMs);
  if (period.periodStatus === 'closed') {
    unmet.add(period.summary);
  } else if (period.periodStatus === 'upcoming') {
    hasAdvisoryOnly = true;
    unverified.add(period.summary);
  } else {
    satisfied.add(`Application window: ${period.summary}`);
  }

  // 12. Mandatory document readiness check
  const availNormalized = new Set<string>();
  for (const d of availableDocTypes) {
    availNormalized.add(d);
    const aliases = DOC_TYPE_ALIASES[d];
    if (aliases) aliases.forEach((a) => availNormalized.add(a));
  }

  const missingDocuments: MissingDocumentDetail[] = [];
  for (const doc of opportunity.requiredDocuments ?? []) {
    if (!doc.mandatory) continue;
    const aliases = DOC_TYPE_ALIASES[doc.docType] ?? [doc.docType];
    const hasDoc = aliases.some((a) => availNormalized.has(a));
    if (!hasDoc) {
      missingDocuments.push({
        docType: doc.docType,
        label: doc.label,
        mandatory: true,
      });
    }
  }

  // Missing fields from unverified conditions
  for (const f of missingFields) {
    if (!Array.from(unverified).some((u) => u.toLowerCase().includes(f.toLowerCase()))) {
      unverified.add(`Required profile field missing: ${f}`);
    }
  }

  const schemeUnverified =
    opportunity.verificationStatus !== 'officially_verified' &&
    opportunity.verificationStatus !== 'expired';
  if (schemeUnverified) {
    unverified.add(
      `Scheme eligibility rules cannot yet be officially verified (status: ${opportunity.verificationStatus}; verify rules on ${opportunity.sourceUrl})`,
    );
  }

  // Derive authoritative 5-state status (4 eligible/info states + unverified-scheme guard)
  let status: Stage5EligibilityStatus;
  if (unmet.size > 0 || ast.astState === 'not_eligible') {
    status = 'not_eligible';
  } else if (schemeUnverified) {
    status = 'eligibility_cannot_be_verified';
  } else if (missingFields.size > 0 || ast.astState === 'more_info') {
    status = 'more_information_required';
  } else if (hasAdvisoryOnly || ast.astState === 'possibly') {
    status = 'possibly_eligible';
  } else {
    status = 'eligible';
  }

  const satisfiedList = Array.from(satisfied);
  const unmetList = Array.from(unmet);
  const unverifiedList = Array.from(unverified);
  const missingDocLabels = missingDocuments.map((d) => d.label);

  const label = statusDisplayLabel(status);
  const whyQualifies =
    status === 'eligible'
      ? `Matches all checked criteria (${satisfiedList.length} condition(s) satisfied)${
          missingDocLabels.length > 0 ? `; prepare ${missingDocLabels.length} missing document(s) before applying` : ''
        }.`
      : status === 'not_eligible'
        ? unmetList[0] ?? 'Does not meet mandatory scheme criteria.'
        : status === 'eligibility_cannot_be_verified'
          ? `Eligibility cannot be verified because this scheme record is awaiting official source verification (${opportunity.sourceUrl}).`
          : status === 'possibly_eligible'
            ? `Core criteria match, with advisory/cycle notes to confirm (${unverifiedList[0] ?? 'check portal guidelines'}).`
            : `Potentially eligible — requires additional profile information (${Array.from(missingFields).join(', ')}) to confirm eligibility.`;

  const baseScore =
    status === 'eligible'
      ? 86
      : status === 'possibly_eligible'
        ? 66
        : status === 'more_information_required'
          ? 44
          : 8;
  const docPenalty = Math.min(18, missingDocuments.length * 4);
  const verifiedBoost = opportunity.verificationStatus === 'officially_verified' ? 10 : 0;
  const matchScore = Number(Math.max(0, Math.min(100, baseScore + verifiedBoost - docPenalty)).toFixed(1));

  const officialSource: OfficialDecisionSource = {
    provider: opportunity.provider,
    sourceUrl: opportunity.sourceUrl,
    applicationUrl: opportunity.applicationUrl ?? opportunity.sourceUrl,
    notificationUrl: opportunity.notificationUrl ?? null,
    verificationStatus: opportunity.verificationStatus,
    ruleCitation: opportunity.provenance?.sourceRecordId ?? null,
  };

  return {
    status,
    label,
    whyQualifies,
    satisfiedConditions: satisfiedList,
    unmetConditions: unmetList,
    unverifiedConditions: unverifiedList,
    missingFields: Array.from(missingFields),
    missingDocuments,
    missingDocumentLabels: missingDocLabels,
    applicationPeriodStatus: period.periodStatus,
    applicationPeriodSummary: period.summary,
    officialSource,
    matchScore,
  };
}
