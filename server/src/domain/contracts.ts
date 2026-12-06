import { z } from 'zod';

/**
 * Backend-shared domain contracts aligned 1:1 with `src/domain/schemas.ts`
 * plus server-specific Source Registry, Execution Adapter, and Admin Dashboard types.
 */

export const OpportunityCategorySchema = z.enum([
  'scholarship',
  'government_scheme',
  'private_scholarship',
  'job',
  'internship',
  'skill_development',
  'business_grant',
  'entrepreneurship',
  'agricultural_scheme',
  'financial_assistance',
  'training_programme',
  'other_verified',
  // Legacy compatibility aliases
  'training_program',
  'grant',
  'subsidy',
  'pension',
  'admission',
  'funding',
  'welfare',
  'custom',
]);

export type OpportunityCategory = z.infer<typeof OpportunityCategorySchema>;

export const CanonicalCategorySchema = z.enum([
  'scholarship',
  'government_scheme',
  'private_scholarship',
  'job',
  'internship',
  'skill_development',
  'business_grant',
  'entrepreneurship',
  'agricultural_scheme',
  'financial_assistance',
  'training_programme',
  'other_verified',
]);

export type CanonicalCategory = z.infer<typeof CanonicalCategorySchema>;

export const DocumentTypeSchema = z.enum([
  'identity_proof',
  'income_certificate',
  'caste_certificate',
  'caste_or_category_certificate',
  'enrollment_proof',
  'academic_transcript',
  'disability_certificate',
  'domicile_certificate',
  'land_record',
  'business_registration',
  'bank_passbook',
  'age_proof',
  'residency_proof',
  'other',
]);

export const RequiredDocumentSpecSchema = z.object({
  docType: DocumentTypeSchema,
  label: z.string().min(1),
  mandatory: z.boolean(),
  maxAgeDays: z.number().int().positive().nullable(),
  issuingAuthority: z.string().optional(),
  notes: z.string().optional(),
});

export type RequiredDocumentSpec = z.infer<typeof RequiredDocumentSpecSchema>;

export const LocalizedTextSchema = z.object({
  en: z.string().min(1),
  ta: z.string().optional(),
});

export const GeographicScopeSchema = z.object({
  countryCode: z.string().min(2),
  stateCode: z.string().nullable(),
  district: z.string().nullable(),
  label: z.string().min(1),
});

export const DataProvenanceSchema = z.object({
  connectorId: z.string().min(1),
  sourceType: z.enum([
    'central_govt',
    'state_govt',
    'educational_inst',
    'authorized_private',
    'dev_fixture',
  ]),
  sourceRecordId: z.string().nullable(),
  fetchedAt: z.number().int().nonnegative(),
  verifiedBy: z.enum(['automated_schema_check', 'human_reviewer', 'none']),
  termsRespected: z.boolean(),
});

export const OpportunityFaqSchema = z.object({
  q: LocalizedTextSchema,
  a: LocalizedTextSchema,
});

// Aligned 1:1 with `src/domain/schemas.ts` & `src/engine/eligibility.ts`
export const PredicateOperatorSchema = z.enum([
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'not_in',
  'exists',
]);

export interface RuleLeaf {
  type: 'rule';
  id: string;
  field: string;
  operator: z.infer<typeof PredicateOperatorSchema>;
  value?: string | number | boolean | Array<string | number>;
  label: string;
  isHardRequirement?: boolean;
}

export type EligibilityPredicate =
  | RuleLeaf
  | { type: 'and'; rules: EligibilityPredicate[] }
  | { type: 'or'; rules: EligibilityPredicate[] }
  | { type: 'not'; rule: EligibilityPredicate };

export const RuleLeafSchema: z.ZodType<RuleLeaf> = z.object({
  type: z.literal('rule'),
  id: z.string().min(1),
  field: z.string().min(1),
  operator: PredicateOperatorSchema,
  value: z
    .union([
      z.string(),
      z.number(),
      z.boolean(),
      z.array(z.union([z.string(), z.number()])),
    ])
    .optional(),
  label: z.string().min(1),
  isHardRequirement: z.boolean().optional(),
});

export const EligibilityPredicateSchema: z.ZodType<EligibilityPredicate> = z.lazy(() =>
  z.union([
    RuleLeafSchema,
    z.object({
      type: z.literal('and'),
      rules: z.array(EligibilityPredicateSchema),
    }),
    z.object({
      type: z.literal('or'),
      rules: z.array(EligibilityPredicateSchema),
    }),
    z.object({
      type: z.literal('not'),
      rule: EligibilityPredicateSchema,
    }),
  ]),
);

export const IntegrationModeSchema = z.enum([
  'official_api',
  'authorised_portal',
  'guided_portal',
]);

export type IntegrationMode = z.infer<typeof IntegrationModeSchema>;

export const ApplicationFieldSpecSchema = z.object({
  fieldKey: z.string().min(1),
  label: z.string().min(1),
  profileKey: z.string().optional(),
  fieldType: z.enum(['text', 'number', 'select', 'boolean', 'date']),
  required: z.boolean().default(true),
  pattern: z.string().optional(),
  options: z.array(z.string()).optional(),
  sensitive: z.boolean().default(false),
});

export const ApplicationSchemaSpecSchema = z.object({
  schemeCode: z.string().min(1),
  portalName: z.string().min(1),
  fields: z.array(ApplicationFieldSpecSchema),
  declarations: z.array(z.string().min(1)).default([]),
  termsAllowAutomation: z.boolean().default(false),
});

export type ApplicationSchemaSpec = z.infer<typeof ApplicationSchemaSpecSchema>;

export const DbVerificationStatusSchema = z.enum([
  'officially_verified',
  'awaiting_verification',
  'expired',
  'rejected',
]);

export const ClientVerificationStatusSchema = z.enum([
  'officially_verified',
  'awaiting_verification',
  'expired',
  'sample_fixture',
]);

export const OpportunityDTOSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  simpleTitle: LocalizedTextSchema.optional(),
  provider: z.string().min(1),
  sector: z.enum(['government', 'private', 'nonprofit']),
  category: OpportunityCategorySchema,
  regionCode: z.string().min(2),
  geographicScope: GeographicScopeSchema.optional(),
  targetRoles: z.array(z.string()),
  eligibleGroups: z.array(z.string()).optional(),
  whoCanApply: LocalizedTextSchema.optional(),
  summary: z.string().min(1),
  simpleSummary: LocalizedTextSchema.optional(),
  benefitSummary: z.string().min(1),
  benefitAmountText: z.string().nullable().optional(),
  awardAmountMinInr: z.number().int().nonnegative().nullable().optional(),
  awardAmountMaxInr: z.number().int().nonnegative().nullable().optional(),
  minFamilyIncomeInr: z.number().int().nonnegative().nullable().optional(),
  maxFamilyIncomeInr: z.number().int().nonnegative().nullable().optional(),
  minMarksPercent: z.number().min(0).max(100).nullable().optional(),
  minAge: z.number().int().nonnegative().nullable().optional(),
  maxAge: z.number().int().nonnegative().nullable().optional(),
  isRolling: z.boolean().optional(),
  department: z.string().nullable().optional(),
  notificationUrl: z.string().url().nullable().optional(),
  paymentFrequency: z.enum(['monthly', 'annual', 'semester', 'one_time', 'variable']).optional(),
  renewalConditions: z.string().nullable().optional(),
  domicileRequired: z.boolean().optional(),
  disabilityPercentMin: z.number().int().min(0).max(100).nullable().optional(),
  allowedGenders: z.array(z.string()).optional(),
  allowedCategories: z.array(z.string()).optional(),
  courseTypes: z.array(z.string()).optional(),
  educationLevels: z.array(z.string()).optional(),
  academicYear: z.string().optional(),
  applicationStatus: z
    .enum(['open', 'upcoming', 'closing_soon', 'rolling', 'verify_portal', 'closed', 'expired', 'information_incomplete'])
    .optional(),
  scholarshipSubCategory: z.string().nullable().optional(),
  dataCompletenessScore: z.number().min(0).max(100).optional(),
  sourceUrl: z.string().url(),
  applicationUrl: z.string().url().optional(),
  officialLogoUrl: z.string().url().nullable().optional(),
  officialSchemeImageUrl: z.string().url().nullable().optional(),
  dataFreshnessStatus: z.enum(['live', 'cached', 'expired', 'unverified']).optional(),
  publishedAt: z.number().int().nonnegative().nullable().optional(),
  integrationMode: IntegrationModeSchema.optional(),
  applicationSchema: ApplicationSchemaSpecSchema.nullable().optional(),
  verificationStatus: ClientVerificationStatusSchema,
  isSampleFixture: z.boolean(),
  lastVerifiedAt: z.number().int().nonnegative().nullable(),
  opensAt: z.number().int().nonnegative().nullable().optional(),
  deadlineAt: z.number().int().nonnegative().nullable(),
  renewalDeadlineAt: z.number().int().nonnegative().nullable().optional(),
  deadlineSource: z.string().nullable().optional(),
  deadlineVerifiedAt: z.number().int().nonnegative().nullable().optional(),
  renewalCycleDays: z.number().int().positive().nullable(),
  eligibilityRule: EligibilityPredicateSchema,
  requiredDocuments: z.array(RequiredDocumentSpecSchema),
  steps: z.array(z.string()),
  simpleSteps: z.array(LocalizedTextSchema).optional(),
  commonQuestions: z.array(OpportunityFaqSchema).optional(),
  provenance: DataProvenanceSchema.optional(),
});

export type OpportunityDTO = z.infer<typeof OpportunityDTOSchema>;

export const SourceCategorySchema = z.enum([
  'scholarship_portal',
  'government_scheme_portal',
  'open_government_data',
  'employment_portal',
  'state_portal',
  'university_institutional',
  'nonprofit_verified',
]);

export const SourceAccessMethodSchema = z.enum([
  'api',
  'permitted_web_extraction',
  'feed',
  'manual_document',
]);

export const SourceReliabilityStatusSchema = z.enum([
  'trusted_active',
  'degraded',
  'paused_terms_review',
  'manual_only',
  'blocked_or_deprecated',
]);

export const OpportunitySourceSchema = z.object({
  sourceId: z.string().min(1),
  organisationName: z.string().min(1),
  officialUrl: z.string().url(),
  allowedDomains: z.array(z.string().min(1)),
  sourceCategory: SourceCategorySchema,
  accessMethod: SourceAccessMethodSchema,
  accessPermissionAndTerms: z.string().min(1),
  permissionVerifiedAt: z.string().nullable(),
  updateFrequency: z.string().min(1),
  lastSuccessfulSync: z.string().nullable(),
  sourceReliabilityStatus: SourceReliabilityStatusSchema,
  rateLimitRpm: z.number().int().positive(),
});

export type OpportunitySource = z.infer<typeof OpportunitySourceSchema>;

export const DraftOpportunityInputSchema = z.object({
  externalSourceKey: z.string().min(1).max(200),
  sourceId: z.string().min(1),
  title: z.string().min(3).max(300),
  simpleTitle: LocalizedTextSchema.optional(),
  provider: z.string().min(2).max(200),
  sector: z.enum(['government', 'private', 'nonprofit']),
  category: CanonicalCategorySchema,
  regionCode: z.string().min(2).max(32),
  geographicScopeType: z.enum(['national', 'state', 'district', 'institutional', 'global']),
  geographicScope: GeographicScopeSchema.optional(),
  targetRoles: z.array(z.string().min(1)).default([]),
  eligibleGroups: z.array(z.string().min(1)).default([]),
  whoCanApply: LocalizedTextSchema,
  summary: z.string().min(10).max(4000),
  simpleSummary: LocalizedTextSchema.optional(),
  benefitSummary: z.string().min(3).max(1000),
  benefitAmountText: z.string().max(120).nullable().optional(),
  awardAmountMinInr: z.number().int().nonnegative().nullable().optional(),
  awardAmountMaxInr: z.number().int().nonnegative().nullable().optional(),
  minFamilyIncomeInr: z.number().int().nonnegative().nullable().optional(),
  maxFamilyIncomeInr: z.number().int().nonnegative().nullable().optional(),
  minMarksPercent: z.number().min(0).max(100).nullable().optional(),
  department: z.string().max(240).nullable().optional(),
  notificationUrl: z.string().url().nullable().optional(),
  paymentFrequency: z.enum(['monthly', 'annual', 'semester', 'one_time', 'variable']).optional(),
  renewalConditions: z.string().max(600).nullable().optional(),
  domicileRequired: z.boolean().optional(),
  disabilityPercentMin: z.number().int().min(0).max(100).nullable().optional(),
  allowedGenders: z.array(z.string()).default([]),
  allowedCategories: z.array(z.string()).default([]),
  courseTypes: z.array(z.string()).default([]),
  canonicalSourceUrl: z.string().url(),
  applicationUrl: z.string().url().optional(),
  officialLogoUrl: z.string().url().nullable().optional(),
  officialSchemeImageUrl: z.string().url().nullable().optional(),
  publishedAtIso: z.string().datetime().nullable().optional(),
  integrationMode: IntegrationModeSchema.default('guided_portal'),
  applicationSchema: ApplicationSchemaSpecSchema.nullable().optional(),
  steps: z.array(z.string().min(1)).default([]),
  simpleSteps: z.array(LocalizedTextSchema).default([]),
  commonQuestions: z.array(OpportunityFaqSchema).default([]),
  eligibilityRule: EligibilityPredicateSchema,
  ruleSourceCitation: z.string().min(1),
  minAge: z.number().int().nonnegative().nullable().optional(),
  maxAge: z.number().int().nonnegative().nullable().optional(),
  maxAnnualIncomeInr: z.number().int().nonnegative().nullable().optional(),
  educationLevels: z.array(z.string()).default([]),
  academicYear: z.string().max(32).optional(),
  applicationStatus: z
    .enum(['open', 'upcoming', 'closing_soon', 'rolling', 'verify_portal', 'closed', 'expired', 'information_incomplete'])
    .optional(),
  scholarshipSubCategory: z.string().max(64).nullable().optional(),
  dataCompletenessScore: z.number().min(0).max(100).optional(),
  requiredDocuments: z.array(RequiredDocumentSpecSchema).default([]),
  cycleLabel: z.string().min(1).default('Current Cycle'),
  opensAtIso: z.string().datetime().nullable().optional(),
  deadlineAtIso: z.string().datetime().nullable().optional(),
  renewalDeadlineAtIso: z.string().datetime().nullable().optional(),
  deadlineSource: z.string().max(240).nullable().optional(),
  deadlineVerifiedAtIso: z.string().datetime().nullable().optional(),
  renewalCycleDays: z.number().int().positive().nullable().optional(),
  isRolling: z.boolean().default(false),
  sourceNoticeUrl: z.string().url().nullable().optional(),
  provenance: DataProvenanceSchema,
});

export type DraftOpportunityInput = z.infer<typeof DraftOpportunityInputSchema>;

export const DiscoveryQueryRequestSchema = z.object({
  scrubbedQuery: z.string().max(400).default(''),
  regionCode: z.string().max(32).optional(),
  categories: z.array(OpportunityCategorySchema).max(12).optional(),
  targetRoles: z.array(z.string().max(64)).max(12).optional(),
  sector: z.enum(['all', 'government', 'private', 'nonprofit']).optional(),
  gender: z.enum(['all', 'female', 'male', 'other']).optional(),
  socialCategory: z.string().max(32).optional(),
  courseType: z.string().max(64).optional(),
  educationLevel: z.string().max(64).optional(),
  maxFamilyIncomeInr: z.number().int().nonnegative().nullable().optional(),
  minAwardAmountInr: z.number().int().nonnegative().nullable().optional(),
  deadlineFilter: z.enum(['all', 'open', 'closing_soon', 'rolling', 'closed']).default('all'),
  academicYear: z.string().max(32).optional(),
  scholarshipSubCategory: z.string().max(64).optional(),
  verifiedOnly: z.boolean().optional(),
  includePendingVerification: z.boolean().default(true),
  includeExpired: z.boolean().default(false),
  limit: z.number().int().min(1).max(500).default(150),
  aiConsentGranted: z.boolean().default(false),
});

export type DiscoveryQueryRequest = z.infer<typeof DiscoveryQueryRequestSchema>;

export const UserRoleSchema = z.enum(['student', 'admin', 'data_manager']);

export type UserRole = z.infer<typeof UserRoleSchema>;

export const AuthUserSchema = z.object({
  userId: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string().min(1),
  role: UserRoleSchema,
  syncSubjectId: z.string().uuid(),
});

export type AuthUser = z.infer<typeof AuthUserSchema>;

export const NotificationPreferencesSchema = z.object({
  deadlineAlerts: z.boolean().default(true),
  openingSoonAlerts: z.boolean().default(true),
  newMatchAlerts: z.boolean().default(true),
  missingDocAlerts: z.boolean().default(true),
  applicationStatusAlerts: z.boolean().default(true),
  savedReminderAlerts: z.boolean().default(true),
  profileCompletionAlerts: z.boolean().default(true),
  officialSchemeUpdates: z.boolean().default(true),
  checklistReminders: z.boolean().default(true),
  inAppEnabled: z.boolean().default(true),
  emailEnabled: z.boolean().default(false),
  emailDigestEnabled: z.boolean().default(false),
  pushEnabled: z.boolean().default(false),
  pushSubscription: z
    .object({
      endpoint: z.string().url(),
      keys: z.record(z.string(), z.string()).optional(),
    })
    .nullable()
    .optional(),
  timezone: z.string().min(2).max(64).default('Asia/Kolkata'),
  leadDays: z.number().int().min(1).max(60).default(14),
  quietHoursStart: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  quietHoursEnd: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
});

export type NotificationPreferences = z.infer<typeof NotificationPreferencesSchema>;

export const AssistantChatRequestSchema = z.object({
  message: z.string().min(1).max(1200),
  language: z.enum(['en', 'ta']).default('en'),
  sessionId: z.string().uuid().optional(),
  activeOpportunityId: z.string().uuid().optional(),
  persistHistory: z.boolean().default(false),
  aiConsentGranted: z.boolean().default(false),
  scrubbedProfileSummary: z
    .object({
      educationLevel: z.string().max(64).optional(),
      courseType: z.string().max(64).optional(),
      regionCode: z.string().max(32).optional(),
      domicileState: z.string().max(32).optional(),
      institutionName: z.string().max(160).optional(),
      institutionType: z.string().max(64).optional(),
      gender: z.string().max(32).optional(),
      socialCategory: z.string().max(32).optional(),
      annualHouseholdIncomeInr: z.number().nonnegative().optional(),
      academicScorePercent: z.number().min(0).max(100).optional(),
      hasDisabilityCertificate: z.boolean().optional(),
      isOrphanOrDefenseWard: z.boolean().optional(),
      attendedGovtSchool: z.boolean().optional(),
      availableDocTypes: z.array(DocumentTypeSchema).max(20).optional(),
    })
    .optional(),
});

export type AssistantChatRequest = z.infer<typeof AssistantChatRequestSchema>;
