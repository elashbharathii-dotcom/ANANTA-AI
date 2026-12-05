import type { CanonicalCategory, DraftOpportunityInput, EligibilityPredicate, RequiredDocumentSpec } from '../domain/contracts.js';

export interface CompactSchemeSpec {
  externalSourceKey: string;
  sourceId: string;
  title: string;
  provider: string;
  department: string;
  sector: 'government' | 'private' | 'nonprofit';
  category: CanonicalCategory;
  scholarshipSubCategory: string;
  regionCode: string;
  geographicLabel: string;
  benefitAmountText: string;
  benefitSummary: string;
  awardMinInr?: number | null;
  awardMaxInr?: number | null;
  paymentFrequency?: 'monthly' | 'annual' | 'semester' | 'one_time' | 'variable';
  maxIncomeInr?: number | null;
  minMarksPercent?: number | null;
  minAge?: number | null;
  maxAge?: number | null;
  allowedGenders?: string[];
  allowedCategories?: string[];
  courseTypes?: string[];
  educationLevels: string[];
  disabilityRequired?: boolean;
  domicileRequired?: boolean;
  canonicalSourceUrl: string;
  applicationUrl?: string;
  summary: string;
  whoCanApply: string;
  renewalConditions?: string;
  ruleCitation: string;
  sourceType: 'central_govt' | 'state_govt' | 'educational_inst' | 'authorized_private';
  targetRoles?: string[];
  isRolling?: boolean;
  cycleLabel?: string;
  extraRules?: EligibilityPredicate[];
  extraDocs?: RequiredDocumentSpec[];
}

export function buildVerifiedSchemeDraft(s: CompactSchemeSpec): DraftOpportunityInput {
  const rules: EligibilityPredicate[] = [];

  if (s.regionCode.startsWith('IN-') && s.domicileRequired !== false) {
    rules.push({
      type: 'rule',
      id: `${s.externalSourceKey}_reg`,
      field: 'regionCode',
      operator: 'eq',
      value: s.regionCode,
      label: `Domicile/resident of ${s.geographicLabel}`,
      isHardRequirement: true,
    });
  }

  if (s.educationLevels.length > 0) {
    rules.push({
      type: 'rule',
      id: `${s.externalSourceKey}_edu`,
      field: 'educationLevel',
      operator: 'in',
      value: s.educationLevels,
      label: `Enrolled in ${s.educationLevels.join(' / ')} education`,
      isHardRequirement: true,
    });
  }

  if (s.allowedGenders && s.allowedGenders.length === 1) {
    rules.push({
      type: 'rule',
      id: `${s.externalSourceKey}_gen`,
      field: 'gender',
      operator: 'eq',
      value: s.allowedGenders[0]!,
      label: `${s.allowedGenders[0] === 'female' ? 'Female / Girl' : s.allowedGenders[0]} student eligibility`,
      isHardRequirement: true,
    });
  }

  if (s.allowedCategories && s.allowedCategories.length > 0 && s.allowedCategories.length < 5) {
    rules.push({
      type: 'rule',
      id: `${s.externalSourceKey}_cat`,
      field: 'socialCategory',
      operator: 'in',
      value: s.allowedCategories,
      label: `Category requirement: ${s.allowedCategories.join(', ').toUpperCase()}`,
      isHardRequirement: true,
    });
  }

  if (s.maxIncomeInr !== undefined && s.maxIncomeInr !== null) {
    rules.push({
      type: 'rule',
      id: `${s.externalSourceKey}_inc`,
      field: 'annualHouseholdIncomeInr',
      operator: 'lte',
      value: s.maxIncomeInr,
      label: `Annual family income <= ₹${s.maxIncomeInr.toLocaleString('en-IN')}`,
      isHardRequirement: true,
    });
  }

  if (s.minMarksPercent !== undefined && s.minMarksPercent !== null) {
    rules.push({
      type: 'rule',
      id: `${s.externalSourceKey}_mrk`,
      field: 'academicScorePercent',
      operator: 'gte',
      value: s.minMarksPercent,
      label: `Minimum qualifying academic score >= ${s.minMarksPercent}%`,
      isHardRequirement: true,
    });
  }

  if (s.disabilityRequired) {
    rules.push({
      type: 'rule',
      id: `${s.externalSourceKey}_pwd`,
      field: 'hasDisabilityCertificate',
      operator: 'eq',
      value: true,
      label: 'Valid UDID / Benchmark Disability Certificate (>= 40%)',
      isHardRequirement: true,
    });
  }

  if (s.extraRules) {
    rules.push(...s.extraRules);
  }

  if (rules.length === 0) {
    rules.push({
      type: 'rule',
      id: `${s.externalSourceKey}_open`,
      field: 'regionCode',
      operator: 'exists',
      label: `Resident/citizen eligibility (${s.geographicLabel})`,
      isHardRequirement: false,
    });
  }

  const eligibilityRule: EligibilityPredicate =
    rules.length === 1 ? rules[0]! : { type: 'and', rules };

  const isAcademicStudentScheme =
    !(s.category === 'agricultural_scheme' || s.category === 'business_grant' || s.category === 'entrepreneurship') &&
    (!s.targetRoles || s.targetRoles.includes('student'));

  const requiredDocuments: RequiredDocumentSpec[] = [
    {
      docType: 'identity_proof',
      label: isAcademicStudentScheme ? 'Aadhaar / Official Student Identity Proof' : 'Aadhaar / Official Identity Proof',
      mandatory: true,
      maxAgeDays: null,
    },
    ...(s.maxIncomeInr ? [{ docType: 'income_certificate' as const, label: 'Valid Family Income Certificate', mandatory: true, maxAgeDays: 365 }] : []),
    ...(s.allowedCategories && s.allowedCategories.length > 0 && s.allowedCategories.length < 5
      ? [{ docType: 'caste_or_category_certificate' as const, label: 'Category / Minority / EWS Certificate', mandatory: true, maxAgeDays: null }]
      : []),
    ...(s.disabilityRequired
      ? [{ docType: 'disability_certificate' as const, label: 'UDID / Disability Certificate (>= 40%)', mandatory: true, maxAgeDays: null }]
      : []),
    ...(s.category === 'agricultural_scheme'
      ? [{ docType: 'land_record' as const, label: 'Land Ownership / Khatauni / Chitta / Adangal Record', mandatory: true, maxAgeDays: null }]
      : []),
    ...(s.category === 'business_grant' || s.category === 'entrepreneurship'
      ? [{ docType: 'business_registration' as const, label: 'Udyam / DPIIT Startup Recognition / Project Report', mandatory: true, maxAgeDays: null }]
      : []),
    ...(isAcademicStudentScheme
      ? [
          { docType: 'academic_transcript' as const, label: 'Latest Qualifying Examination Marksheet', mandatory: true, maxAgeDays: null },
          { docType: 'enrollment_proof' as const, label: 'Institute Admission / Bonafide Certificate', mandatory: true, maxAgeDays: 365 },
        ]
      : []),
    { docType: 'bank_passbook', label: 'Aadhaar-Seeded Bank Account Passbook', mandatory: true, maxAgeDays: null },
    ...(s.extraDocs ?? []),
  ];

  const appUrl = s.applicationUrl ?? s.canonicalSourceUrl;
  return {
    externalSourceKey: s.externalSourceKey,
    sourceId: s.sourceId,
    title: s.title,
    provider: s.provider,
    department: s.department,
    sector: s.sector,
    category: s.category,
    scholarshipSubCategory: s.scholarshipSubCategory,
    academicYear: '2025-26',
    applicationStatus: 'verify_portal',
    paymentFrequency: s.paymentFrequency ?? 'annual',
    renewalConditions: s.renewalConditions ?? 'Maintain satisfactory academic progression and attendance per portal norms.',
    domicileRequired: s.domicileRequired ?? s.regionCode.startsWith('IN-'),
    disabilityPercentMin: s.disabilityRequired ? 40 : null,
    regionCode: s.regionCode,
    geographicScopeType: s.regionCode === 'IN' ? 'national' : 'state',
    geographicScope: {
      countryCode: 'IN',
      stateCode: s.regionCode.startsWith('IN-') ? s.regionCode : null,
      district: null,
      label: s.geographicLabel,
    },
    targetRoles: s.targetRoles ?? (s.disabilityRequired ? ['student', 'person_with_disability'] : ['student']),
    eligibleGroups: [s.geographicLabel, s.whoCanApply.slice(0, 80)],
    whoCanApply: { en: s.whoCanApply },
    summary: s.summary,
    benefitSummary: s.benefitSummary,
    benefitAmountText: s.benefitAmountText,
    awardAmountMinInr: s.awardMinInr ?? null,
    awardAmountMaxInr: s.awardMaxInr ?? null,
    minFamilyIncomeInr: s.maxIncomeInr ? 0 : null,
    maxFamilyIncomeInr: s.maxIncomeInr ?? null,
    minMarksPercent: s.minMarksPercent ?? null,
    minAge: s.minAge ?? null,
    maxAge: s.maxAge ?? null,
    allowedGenders: s.allowedGenders ?? ['female', 'male', 'other'],
    allowedCategories: s.allowedCategories ?? ['general', 'obc', 'sc', 'st', 'ews', 'minority'],
    courseTypes: s.courseTypes ?? ['undergraduate', 'postgraduate'],
    educationLevels: s.educationLevels,
    canonicalSourceUrl: s.canonicalSourceUrl,
    applicationUrl: appUrl,
    notificationUrl: s.canonicalSourceUrl,
    integrationMode: 'guided_portal',
    steps: s.isRolling
      ? [
          `Review official eligibility norms and registration steps at ${appUrl}.`,
          'Authenticate using Aadhaar / e-KYC or Udyam / Farmer ID and upload verified supporting records.',
          'Track disbursement, subsidy approval, or grant status directly on the official portal.',
        ]
      : [
          `Review official scheme notification and live opening/closing dates at ${appUrl}.`,
          'Complete Aadhaar / OTR or Portal authentication and upload required certificates.',
          'Submit and complete institutional or departmental verification on the official portal.',
        ],
    simpleSteps: [
      { en: `Verify active cycle dates on ${appUrl} and prepare documents.` },
      { en: 'Submit application online and complete institution verification.' },
    ],
    commonQuestions: [],
    eligibilityRule,
    ruleSourceCitation: s.ruleCitation,
    maxAnnualIncomeInr: s.maxIncomeInr ?? null,
    requiredDocuments,
    cycleLabel: s.cycleLabel ?? (s.isRolling
      ? `Rolling / Continuous Enrollment (${new URL(appUrl).hostname})`
      : `Annual Academic Cycle (Check dates on ${new URL(appUrl).hostname})`),
    opensAtIso: null,
    deadlineAtIso: null,
    renewalDeadlineAtIso: null,
    deadlineSource: s.canonicalSourceUrl,
    deadlineVerifiedAtIso: null,
    renewalCycleDays: 365,
    isRolling: s.isRolling ?? false,
    provenance: {
      connectorId: 'curated_official_baseline',
      sourceType: s.sourceType,
      sourceRecordId: s.externalSourceKey,
      fetchedAt: Date.now(),
      verifiedBy: 'human_reviewer',
      termsRespected: true,
    },
  };
}
