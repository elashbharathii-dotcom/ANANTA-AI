import { z } from 'zod';

export const BuiltInRoleSlugSchema = z.enum([
  'student',
  'job_seeker',
  'employee',
  'farmer',
  'entrepreneur',
  'senior_citizen',
  'parent_guardian',
  'person_with_disability',
  'homemaker',
  'general_citizen',
]);

export type BuiltInRoleSlug = z.infer<typeof BuiltInRoleSlugSchema>;

export const UserRoleSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  label: z.string().min(1),
  description: z.string(),
  isCustom: z.boolean(),
  isActive: z.boolean(),
  priority: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export type UserRole = z.infer<typeof UserRoleSchema>;

export const AttributeCategorySchema = z.enum([
  'demographics',
  'education',
  'financial',
  'livelihood',
  'accessibility',
]);

export type AttributeCategory = z.infer<typeof AttributeCategorySchema>;

export const AttributeValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
]);

export type AttributeValue = z.infer<typeof AttributeValueSchema>;

export const ProfileAttributeSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  value: AttributeValueSchema,
  category: AttributeCategorySchema,
  source: z.enum(['user_entered', 'document_extracted', 'inferred']),
  sensitivity: z.enum(['public_predicate', 'pii_restricted']),
  verifiedAt: z.number().int().nonnegative().nullable(),
  expiresAt: z.number().int().nonnegative().nullable(),
  updatedAt: z.number().int().nonnegative(),
});

export type ProfileAttribute = z.infer<typeof ProfileAttributeSchema>;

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
  // Legacy aliases retained for backward compatibility
  'grant',
  'subsidy',
  'pension',
  'admission',
  'funding',
  'welfare',
  'custom',
]);

export type OpportunityCategory = z.infer<typeof OpportunityCategorySchema>;

export const UserIntentSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  category: OpportunityCategorySchema,
  notes: z.string(),
  status: z.enum(['active', 'paused', 'completed']),
  linkedRoleSlugs: z.array(z.string()),
  targetDate: z.number().int().nonnegative().nullable(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export type UserIntent = z.infer<typeof UserIntentSchema>;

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

export type PredicateOperator = z.infer<typeof PredicateOperatorSchema>;

export interface RuleLeaf {
  type: 'rule';
  id: string;
  field: string;
  operator: PredicateOperator;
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

export type DocumentType = z.infer<typeof DocumentTypeSchema>;

export const RequiredDocumentSpecSchema = z.object({
  docType: DocumentTypeSchema,
  label: z.string().min(1),
  mandatory: z.boolean(),
  maxAgeDays: z.number().int().positive().nullable(),
});

export type RequiredDocumentSpec = z.infer<typeof RequiredDocumentSpecSchema>;

export const OpportunityVerificationStatusSchema = z.enum([
  'officially_verified',
  'awaiting_verification',
  'expired',
  'sample_fixture',
]);

export type OpportunityVerificationStatus = z.infer<
  typeof OpportunityVerificationStatusSchema
>;

export const LocalizedTextSchema = z.object({
  en: z.string().min(1),
  ta: z.string().optional(),
});

export type LocalizedText = z.infer<typeof LocalizedTextSchema>;

export const GeographicScopeSchema = z.object({
  countryCode: z.string().min(2),
  stateCode: z.string().nullable(),
  district: z.string().nullable(),
  label: z.string().min(1),
});

export type GeographicScope = z.infer<typeof GeographicScopeSchema>;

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

export type DataProvenance = z.infer<typeof DataProvenanceSchema>;

export const OpportunityFaqSchema = z.object({
  q: LocalizedTextSchema,
  a: LocalizedTextSchema,
});

export const OpportunitySchema = z.object({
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
  applicationUrl: z.string().url().optional(),
  officialLogoUrl: z.string().url().nullable().optional(),
  officialSchemeImageUrl: z.string().url().nullable().optional(),
  dataFreshnessStatus: z.enum(['live', 'cached', 'expired', 'unverified']).optional(),
  publishedAt: z.number().int().nonnegative().nullable().optional(),
  integrationMode: z.enum(['official_api', 'authorised_portal', 'guided_portal']).optional(),
  applicationSchema: z
    .object({
      schemeCode: z.string().min(1),
      portalName: z.string().min(1),
      fields: z.array(
        z.object({
          fieldKey: z.string().min(1),
          label: z.string().min(1),
          profileKey: z.string().optional(),
          fieldType: z.enum(['text', 'number', 'select', 'boolean', 'date']),
          required: z.boolean().default(true),
          pattern: z.string().optional(),
          options: z.array(z.string()).optional(),
          sensitive: z.boolean().default(false),
        }),
      ),
      declarations: z.array(z.string().min(1)).default([]),
      termsAllowAutomation: z.boolean().default(false),
    })
    .nullable()
    .optional(),
  sourceUrl: z.string().url(),
  verificationStatus: OpportunityVerificationStatusSchema,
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

export type Opportunity = z.infer<typeof OpportunitySchema>;

export const LifecycleStageSchema = z.enum([
  'discovered',
  'eligibility_evaluated',
  'document_gap_check',
  'gathering_documents',
  'ready_to_apply',
  'in_progress',
  'submitted',
  'outcome_pending',
  'awarded_or_active',
  'rejected_or_archived',
  'renewal_watch',
]);

export type LifecycleStage = z.infer<typeof LifecycleStageSchema>;

export const OpportunityLifecycleSchema = z.object({
  id: z.string().min(1),
  opportunityId: z.string().min(1),
  intentId: z.string().min(1).nullable(),
  stage: LifecycleStageSchema,
  notes: z.string(),
  completedStepIndices: z.array(z.number().int().nonnegative()),
  submittedAt: z.number().int().nonnegative().nullable(),
  renewalAt: z.number().int().nonnegative().nullable(),
  updatedAt: z.number().int().nonnegative(),
});

export type OpportunityLifecycle = z.infer<typeof OpportunityLifecycleSchema>;

export const DocumentIndexRecordSchema = z.object({
  id: z.string().min(1),
  docType: DocumentTypeSchema,
  title: z.string().min(1),
  mimeType: z.string().min(1),
  byteSize: z.number().int().nonnegative(),
  opfsPath: z.string().min(1),
  encrypted: z.boolean(),
  ivBase64: z.string().nullable(),
  aadVersion: z.number().int().positive().optional(),
  storageBackend: z.enum(['opfs-worker', 'opfs-async', 'memory-fallback']),
  issuedAt: z.number().int().nonnegative().nullable(),
  expiresAt: z.number().int().nonnegative().nullable(),
  extractedMeta: z
    .object({
      method: z.enum(['local_pdf_text_scan', 'image_metadata_only', 'plain_text']),
      extractedKeywords: z.array(z.string()),
      textSnippet: z.string().nullable(),
      extractedAt: z.number().int().nonnegative(),
    })
    .optional(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export type DocumentIndexRecord = z.infer<typeof DocumentIndexRecordSchema>;

export const ReminderSchema = z.object({
  id: z.string().min(1),
  opportunityId: z.string().min(1).nullable(),
  documentId: z.string().min(1).nullable(),
  title: z.string().min(1),
  dueAt: z.number().int().nonnegative(),
  kind: z.enum(['deadline', 'document_expiry', 'renewal', 'custom']),
  dismissed: z.boolean(),
});

export type Reminder = z.infer<typeof ReminderSchema>;

export const AuditLogSchema = z.object({
  id: z.string().min(1),
  timestamp: z.number().int().nonnegative(),
  action: z.string().min(1),
  detail: z.string().min(1),
});

export type AuditLog = z.infer<typeof AuditLogSchema>;

export const SavedOpportunitySchema = z.object({
  opportunityId: z.string().min(1),
  savedAt: z.number().int().nonnegative(),
});

export type SavedOpportunity = z.infer<typeof SavedOpportunitySchema>;

export const RecentOpportunityViewSchema = z.object({
  opportunityId: z.string().min(1),
  viewedAt: z.number().int().nonnegative(),
});

export type RecentOpportunityView = z.infer<typeof RecentOpportunityViewSchema>;

export const LocaleCodeSchema = z.enum(['en', 'ta']);
export type LocaleCode = z.infer<typeof LocaleCodeSchema>;

export const UserPreferencesSchema = z.object({
  id: z.literal('primary'),
  locale: LocaleCodeSchema,
  presentationMode: z.enum(['simple', 'detailed']),
  voiceOutputEnabled: z.boolean(),
  activeIntentId: z.string().nullable(),
  updatedAt: z.number().int().nonnegative(),
});

export type UserPreferences = z.infer<typeof UserPreferencesSchema>;

export const ConsentAllowedActionSchema = z.enum([
  'read_profile_fields',
  'access_required_documents',
  'prepare_application_draft',
  'use_authorised_integration',
]);

export type ConsentAllowedAction = z.infer<typeof ConsentAllowedActionSchema>;

export const ConsentGrantSchema = z.object({
  id: z.string().min(1),
  scope: z.enum([
    'document_ocr',
    'external_ai_explanation',
    'application_preparation',
    'application_submission_handoff',
  ]),
  opportunityId: z.string().min(1).optional(),
  allowedActions: z.array(ConsentAllowedActionSchema).optional(),
  excludesLegalDeclarations: z.boolean().optional(),
  revokedAt: z.number().int().nonnegative().nullable().optional(),
  grantedAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().nonnegative(),
  purpose: z.string().min(1),
});

export type ConsentGrant = z.infer<typeof ConsentGrantSchema>;

export const SmartNotificationSchema = z.object({
  id: z.string().min(1),
  opportunityId: z.string().min(1),
  status: z.enum(['unread', 'preparing', 'dismissed']),
  eligibilityDecision: z.enum([
    'ELIGIBLE',
    'POTENTIALLY_ELIGIBLE',
    'INSUFFICIENT_INFORMATION',
    'NOT_ELIGIBLE',
  ]),
  explanation: z.string().min(1),
  missingDocuments: z.array(z.string()),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export type SmartNotification = z.infer<typeof SmartNotificationSchema>;

export const ApplicationDraftSchema = z.object({
  id: z.string().min(1),
  opportunityId: z.string().min(1),
  consentId: z.string().min(1),
  schemeCode: z.string().min(1),
  portalName: z.string().min(1),
  integrationMode: z.enum(['official_api', 'authorised_portal', 'guided_portal']),
  encryptedBlob: z
    .object({
      ciphertextBase64: z.string().min(1),
      ivBase64: z.string().min(1),
      aad: z.string().min(1),
    })
    .nullable(),
  plaintextFields: z.record(z.string(), AttributeValueSchema).nullable(),
  attachedDocumentIds: z.array(z.string()),
  missingFields: z.array(z.string()),
  missingDocLabels: z.array(z.string()),
  validationErrors: z.array(z.string()),
  readyForConfirmation: z.boolean(),
  updatedAt: z.number().int().nonnegative(),
});

export type ApplicationDraft = z.infer<typeof ApplicationDraftSchema>;

export const PortalSubmissionStatusSchema = z.enum([
  'drafting',
  'awaiting_final_confirmation',
  'submitted',
  'missing_documents',
  'defective_application',
  'institute_verification',
  'department_verification',
  'approved',
  'rejected',
  'renewal_due',
  'submission_failed',
  // Stage 8 9-status workflow
  'draft',
  'preparing',
  'ready_for_review',
  'under_review',
  'additional_information_required',
  'withdrawn',
]);

export type PortalSubmissionStatus = z.infer<typeof PortalSubmissionStatusSchema>;

export const ApplicationSubmissionRecordSchema = z.object({
  id: z.string().min(1),
  opportunityId: z.string().min(1),
  applicationId: z.string().min(1),
  schemeId: z.string().min(1),
  receiptReference: z.string().nullable(),
  submittedAt: z.number().int().nonnegative().nullable(),
  portalName: z.string().min(1),
  portalStatus: PortalSubmissionStatusSchema,
  verificationStatus: z.string().min(1),
  nextActionAt: z.number().int().nonnegative().nullable(),
  renewalAt: z.number().int().nonnegative().nullable(),
  cycleLabel: z.string().min(1),
  idempotencyKey: z.string().min(1),
  lastError: z.string().nullable(),
  updatedAt: z.number().int().nonnegative(),
});

export type ApplicationSubmissionRecord = z.infer<
  typeof ApplicationSubmissionRecordSchema
>;

export const AgentAuditLogSchema = z.object({
  id: z.string().min(1),
  traceId: z.string().min(1),
  agent: z.string().min(1),
  executionMode: z.enum(['deterministic_local', 'ai_model']),
  ok: z.boolean(),
  durationMs: z.number().nonnegative(),
  timestamp: z.number().int().nonnegative(),
});

export type AgentAuditLog = z.infer<typeof AgentAuditLogSchema>;

export const AuthUserSchema = z.object({
  userId: z.string().min(1),
  email: z.string().email(),
  displayName: z.string().min(1),
  role: z.enum(['student', 'admin', 'data_manager']),
  syncSubjectId: z.string().min(1),
});

export type AuthUser = z.infer<typeof AuthUserSchema>;

export const NotificationPreferencesSchema = z.object({
  id: z.literal('primary'),
  deadlineAlerts: z.boolean(),
  openingSoonAlerts: z.boolean().optional(),
  newMatchAlerts: z.boolean(),
  missingDocAlerts: z.boolean(),
  applicationStatusAlerts: z.boolean(),
  savedReminderAlerts: z.boolean(),
  profileCompletionAlerts: z.boolean().optional(),
  officialSchemeUpdates: z.boolean().optional(),
  checklistReminders: z.boolean().optional(),
  inAppEnabled: z.boolean().optional(),
  emailEnabled: z.boolean().optional(),
  emailDigestEnabled: z.boolean(),
  pushEnabled: z.boolean().optional(),
  timezone: z.string().optional(),
  leadDays: z.number().int().optional(),
  quietHoursStart: z.string().nullable().optional(),
  quietHoursEnd: z.string().nullable().optional(),
  updatedAt: z.number().int().nonnegative(),
});

export type NotificationPreferencesRecord = z.infer<typeof NotificationPreferencesSchema>;

export const InAppNotificationRecordSchema = z.object({
  id: z.string().min(1),
  notificationType: z.enum([
    'deadline_alert',
    'opening_soon',
    'new_match',
    'missing_document',
    'application_status',
    'saved_reminder',
    'profile_completion',
    'official_scheme_update',
    'checklist_reminder',
    'system',
  ]),
  title: z.string().min(1),
  message: z.string().min(1),
  opportunityId: z.string().nullable(),
  actionUrl: z.string().nullable(),
  isRead: z.boolean(),
  createdAt: z.number().int().nonnegative(),
});

export type InAppNotificationRecord = z.infer<typeof InAppNotificationRecordSchema>;

export const ChatMessageRecordSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  role: z.enum(['user', 'assistant', 'system']),
  content: z.string().min(1),
  citations: z.array(z.string()).default([]),
  createdAt: z.number().int().nonnegative(),
});

export type ChatMessageRecord = z.infer<typeof ChatMessageRecordSchema>;
