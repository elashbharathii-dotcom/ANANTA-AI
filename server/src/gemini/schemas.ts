import { z } from 'zod';

export const ALLOWED_UNIVERSAL_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'audio/webm',
  'audio/ogg',
  'audio/mp3',
  'audio/mpeg',
  'audio/wav',
] as const;

export const MAX_UNIVERSAL_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per file
export const MAX_UNIVERSAL_FILES = 6;

export const UploadedMultimodalFileSchema = z.object({
  name: z.string().min(1).max(180),
  mimeType: z.string().min(3).max(120),
  base64: z.string().min(1),
  byteSize: z.number().int().positive().max(MAX_UNIVERSAL_FILE_BYTES),
});

export type UploadedMultimodalFile = z.infer<typeof UploadedMultimodalFileSchema>;

export const UniversalProcessRequestSchema = z.object({
  text: z.string().max(6000).default(''),
  voiceTranscript: z.string().max(4000).optional(),
  audio: UploadedMultimodalFileSchema.optional(),
  files: z.array(UploadedMultimodalFileSchema).max(MAX_UNIVERSAL_FILES).default([]),
  language: z.enum(['en', 'ta']).default('en'),
  documentConsentGranted: z.boolean().default(false),
  aiConsentGranted: z.boolean().default(false),
  persistSession: z.boolean().default(false),
  sampleDemoMode: z.boolean().default(false),
  scrubbedProfile: z
    .object({
      age: z.number().int().min(10).max(99).optional(),
      gender: z.string().max(32).optional(),
      educationLevel: z.string().max(64).optional(),
      courseType: z.string().max(64).optional(),
      regionCode: z.string().max(32).optional(),
      socialCategory: z.string().max(32).optional(),
      annualHouseholdIncomeInr: z.number().nonnegative().optional(),
      academicScorePercent: z.number().min(0).max(100).optional(),
      institutionName: z.string().max(160).optional(),
      hasDisabilityCertificate: z.boolean().optional(),
      isOrphanOrDefenseWard: z.boolean().optional(),
      attendedGovtSchool: z.boolean().optional(),
      availableDocTypes: z.array(z.string()).max(20).optional(),
    })
    .optional(),
});

export type UniversalProcessRequest = z.infer<typeof UniversalProcessRequestSchema>;

export const UniversalEntitySchema = z.object({
  type: z.string().min(1),
  value: z.string().min(1),
  source: z.enum(['explicit_document', 'user_text', 'voice', 'profile', 'inferred']).default('user_text'),
  verified: z.boolean().default(false),
});

export const UniversalFactSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  value: z.string().min(1),
  category: z.enum(['explicit_fact', 'ai_interpretation', 'unverified_information']).default('explicit_fact'),
  sourceRef: z.string().optional(),
});

export const UniversalActionSchema = z.object({
  actionId: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  toolName: z.string().optional(),
  toolArgs: z.record(z.string(), z.unknown()).optional(),
  requiresConfirmation: z.boolean().default(false),
  externalUrl: z.string().url().optional(),
});

export const UniversalUnderstandingSchema = z.object({
  intent: z.string().min(1),
  domain: z.enum([
    'education_scholarships',
    'government_welfare',
    'public_services',
    'accessibility_assistance',
    'emergency_navigation',
    'healthcare_navigation',
    'general',
  ]),
  user_goal: z.string().min(1),
  input_summary: z.string().min(1),
  extracted_entities: z.array(UniversalEntitySchema).default([]),
  extracted_facts: z.array(UniversalFactSchema).default([]),
  relevant_dates: z.array(z.string()).default([]),
  financial_information: z.array(z.string()).default([]),
  eligibility_requirements: z.array(z.string()).default([]),
  missing_information: z.array(z.string()).default([]),
  risk_flags: z.array(z.string()).default([]),
  recommended_actions: z.array(UniversalActionSchema).default([]),
  required_tools: z.array(z.string()).default([]),
  source_requirements: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1),
  requires_user_confirmation: z.boolean().default(true),
});

export type UniversalUnderstanding = z.infer<typeof UniversalUnderstandingSchema>;

export const ExecuteToolRequestSchema = z.object({
  sessionId: z.string().uuid().optional(),
  toolName: z.enum([
    'searchScholarships',
    'getScholarshipDetails',
    'verifyScholarshipSource',
    'checkEligibility',
    'compareEligibilityRequirements',
    'identifyMissingDocuments',
    'generateApplicationChecklist',
    'saveScholarship',
    'getUpcomingDeadlines',
    'createReminder',
    'updateApplicationProgress',
    'getSavedApplications',
    'searchOfficialGovernmentSchemes',
  ]),
  args: z.record(z.string(), z.unknown()).default({}),
  userConfirmed: z.boolean().default(false),
});

export type ExecuteToolRequest = z.infer<typeof ExecuteToolRequestSchema>;
