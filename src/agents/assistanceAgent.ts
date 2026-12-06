import type {
  ApplicationDraft,
  AttributeValue,
  DocumentIndexRecord,
  Opportunity,
  ProfileAttribute,
  UserIntent,
  UserRole,
} from '../domain/schemas';
import { PROFILE_ATTRIBUTE_CATALOG } from '../domain/seed';
import {
  LocalDeterministicGuidanceAdapter,
  type GuidanceResponse,
} from '../engine/aiAdapter';
import type { OpportunityAssessment } from '../engine/continuity';
import {
  encryptStructuredDraftPayload,
  isApplicationConsentValid,
} from '../vault/vaultService';
import type { AgentRequest, AgentResponse } from './contracts';
import { runDocumentIntelligenceAgent } from './documentAgent';
import { runProfileIntelligenceAgent } from './profileAgent';

export interface AssistanceInput {
  question: string;
  roles: UserRole[];
  attributes: ProfileAttribute[];
  intents: UserIntent[];
  documents: DocumentIndexRecord[];
  assessment: OpportunityAssessment | null;
  useExternalAi?: boolean;
}

export interface PrepareDraftInput {
  opportunity: Opportunity;
  roles: UserRole[];
  attributes: ProfileAttribute[];
  intents: UserIntent[];
  documents: DocumentIndexRecord[];
  vaultLocked: boolean;
  vaultKey: CryptoKey | null;
  userProvidedFields?: Record<string, AttributeValue>;
}

export interface DraftFieldSummary {
  fieldKey: string;
  label: string;
  value: AttributeValue | null;
  source: 'profile_vault' | 'user_entered' | 'missing';
  sensitive: boolean;
  validationError: string | null;
}

export interface PrepareDraftResult {
  draft: ApplicationDraft;
  fieldSummaries: DraftFieldSummary[];
  mappedFields: Record<string, AttributeValue>;
  reviewSummary: {
    opportunityTitle: string;
    portalName: string;
    integrationMode: ApplicationDraft['integrationMode'];
    destinationUrl: string;
    declarations: string[];
    attachedDocuments: Array<{ docId: string; title: string; docType: string }>;
  };
}

const localAdapter = new LocalDeterministicGuidanceAdapter();

export async function runApplicationAssistanceAgent(
  req: AgentRequest<AssistanceInput>,
): Promise<AgentResponse<GuidanceResponse>> {
  const start = performance.now();
  const { useExternalAi } = req.payload;

  if (useExternalAi) {
    if (
      !req.consent ||
      req.consent.scope !== 'external_ai_explanation' ||
      req.consent.expiresAt < Date.now()
    ) {
      return {
        traceId: req.traceId,
        agent: 'application_assistance',
        ok: false,
        executionMode: 'ai_model',
        durationMs: Math.round(performance.now() - start),
        error: {
          code: 'CONSENT_REQUIRED',
          message:
            'Explicit user consent is required before sending minimized context to an external AI provider.',
        },
      };
    }

    return {
      traceId: req.traceId,
      agent: 'application_assistance',
      ok: false,
      executionMode: 'ai_model',
      durationMs: Math.round(performance.now() - start),
      error: {
        code: 'PROVIDER_ERROR',
        message:
          'No backend LLM proxy (/api/ai/reason) is configured yet. Using local deterministic guidance instead.',
      },
    };
  }

  const guidance = await localAdapter.generateGuidance({
    question: req.payload.question,
    roles: req.payload.roles,
    attributes: req.payload.attributes,
    intents: req.payload.intents,
    documents: req.payload.documents,
    assessment: req.payload.assessment,
  });

  return {
    traceId: req.traceId,
    agent: 'application_assistance',
    ok: true,
    executionMode: 'deterministic_local',
    durationMs: Math.round(performance.now() - start),
    data: guidance,
  };
}

interface DefaultAppField {
  fieldKey: string;
  label: string;
  profileKey: string;
  fieldType: 'text' | 'number' | 'select' | 'boolean' | 'date';
  required: boolean;
  pattern?: string;
  options?: string[];
  sensitive: boolean;
}

function resolveSchemaFields(opportunity: Opportunity): DefaultAppField[] {
  if (opportunity.applicationSchema && opportunity.applicationSchema.fields.length > 0) {
    return opportunity.applicationSchema.fields.map((f) => ({
      fieldKey: f.fieldKey,
      label: f.label,
      profileKey: f.profileKey ?? f.fieldKey,
      fieldType: f.fieldType,
      required: f.required,
      pattern: f.pattern,
      options: f.options,
      sensitive: f.sensitive,
    }));
  }

  return [
    {
      fieldKey: 'educationLevel',
      label: 'Education Level',
      profileKey: 'educationLevel',
      fieldType: 'select',
      required: true,
      options: ['high_school', 'undergraduate', 'postgraduate', 'vocational', 'other'],
      sensitive: false,
    },
    {
      fieldKey: 'institutionName',
      label: 'School / College / University Name',
      profileKey: 'institutionName',
      fieldType: 'text',
      required: true,
      sensitive: false,
    },
    {
      fieldKey: 'academicScorePercent',
      label: 'Qualifying Exam Percentage (%)',
      profileKey: 'academicScorePercent',
      fieldType: 'number',
      required: true,
      sensitive: false,
    },
    {
      fieldKey: 'regionCode',
      label: 'State / Region Code',
      profileKey: 'regionCode',
      fieldType: 'text',
      required: true,
      sensitive: false,
    },
    {
      fieldKey: 'district',
      label: 'District',
      profileKey: 'district',
      fieldType: 'text',
      required: true,
      sensitive: false,
    },
    {
      fieldKey: 'annualHouseholdIncomeUsd',
      label: 'Annual Household Income',
      profileKey: 'annualHouseholdIncomeUsd',
      fieldType: 'number',
      required: true,
      sensitive: true,
    },
    {
      fieldKey: 'bankPassbookReady',
      label: 'Active Beneficiary Bank Account Ready',
      profileKey: 'bankPassbookReady',
      fieldType: 'boolean',
      required: true,
      sensitive: true,
    },
  ];
}

function validateFieldFormat(spec: DefaultAppField, value: AttributeValue): string | null {
  if (spec.fieldType === 'number') {
    const num = typeof value === 'number' ? value : Number(value);
    if (Number.isNaN(num)) return `${spec.label} must be a valid number.`;
    if (spec.fieldKey === 'academicScorePercent' && (num < 0 || num > 100)) {
      return 'Academic percentage must be between 0 and 100.';
    }
    if (num < 0) return `${spec.label} cannot be negative.`;
  }
  if (spec.fieldType === 'boolean' && typeof value !== 'boolean') {
    return `${spec.label} must be Yes/No.`;
  }
  if (spec.fieldType === 'date') {
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
      return `${spec.label} must be a valid YYYY-MM-DD date.`;
    }
  }
  if (spec.options && spec.options.length > 0 && !spec.options.includes(String(value))) {
    return `${spec.label} must be one of: ${spec.options.join(', ')}.`;
  }
  if (spec.pattern) {
    try {
      const re = new RegExp(spec.pattern);
      if (!re.test(String(value))) {
        return `${spec.label} does not match required format.`;
      }
    } catch {
      // Ignore invalid external regex pattern safely
    }
  }
  return null;
}

/**
 * Phase 5: Prepares and validates a consent-gated scholarship application draft.
 * Never fabricates missing fields and never alters factual user attributes.
 */
export async function prepareScholarshipApplicationDraft(
  req: AgentRequest<PrepareDraftInput>,
): Promise<AgentResponse<PrepareDraftResult>> {
  const start = performance.now();
  const {
    opportunity,
    roles,
    attributes,
    intents,
    documents,
    vaultLocked,
    vaultKey,
    userProvidedFields = {},
  } = req.payload;

  if (vaultLocked) {
    return {
      traceId: req.traceId,
      agent: 'application_assistance',
      ok: false,
      executionMode: 'deterministic_local',
      durationMs: Math.round(performance.now() - start),
      error: {
        code: 'VAULT_LOCKED',
        message: 'Unlock your encrypted Vault before preparing an application draft.',
      },
    };
  }

  const consentCheck = isApplicationConsentValid(req.consent, opportunity.id, [
    'read_profile_fields',
    'access_required_documents',
    'prepare_application_draft',
  ]);
  if (!consentCheck.valid || !req.consent) {
    return {
      traceId: req.traceId,
      agent: 'application_assistance',
      ok: false,
      executionMode: 'deterministic_local',
      durationMs: Math.round(performance.now() - start),
      error: {
        code: 'CONSENT_REQUIRED',
        message:
          consentCheck.reason ??
          'Explicit consent is required to access profile fields and prepare this application.',
      },
    };
  }

  const fields = resolveSchemaFields(opportunity);
  const aliasProfileKeys: Record<string, string[]> = {
    annualHouseholdIncomeInr: ['annualHouseholdIncomeInr', 'annualHouseholdIncomeUsd'],
    annualHouseholdIncomeUsd: ['annualHouseholdIncomeUsd', 'annualHouseholdIncomeInr'],
    regionCode: ['regionCode', 'domicileState'],
    domicileState: ['domicileState', 'regionCode'],
    courseType: ['courseType', 'courseName', 'courseOrStream'],
  };
  const requiredProfileKeys = Array.from(
    new Set(fields.flatMap((f) => aliasProfileKeys[f.profileKey] ?? [f.profileKey])),
  );

  // Delegate strictly scoped reads to existing ProfileIntelligenceAgent & DocumentIntelligenceAgent
  const profileRes = await runProfileIntelligenceAgent({
    traceId: req.traceId,
    caller: 'ananta_core',
    targetAgent: 'profile_intelligence',
    locale: req.locale,
    presentationMode: req.presentationMode,
    budget: req.budget,
    payload: { roles, attributes, intents, requiredFields: requiredProfileKeys },
  });

  const docRes = await runDocumentIntelligenceAgent({
    traceId: req.traceId,
    caller: 'ananta_core',
    targetAgent: 'document_intelligence',
    locale: req.locale,
    presentationMode: req.presentationMode,
    budget: req.budget,
    payload: { opportunity, vaultDocuments: documents, vaultLocked },
  });

  const scopedProfile = profileRes.data?.scopedProfileMap ?? {};
  const mappedFields: Record<string, AttributeValue> = {};
  const fieldSummaries: DraftFieldSummary[] = [];
  const missingFields: string[] = [];
  const validationErrors: string[] = [];

  for (const spec of fields) {
    const userVal = userProvidedFields[spec.fieldKey];
    const candidateKeys = aliasProfileKeys[spec.profileKey] ?? [spec.profileKey];
    const profileAttr = candidateKeys
      .map((k) => scopedProfile[k])
      .find((a) => a && a.value !== '' && a.value !== undefined);
    let resolvedVal: AttributeValue | null = null;
    let source: DraftFieldSummary['source'] = 'missing';

    if (userVal !== undefined && userVal !== '') {
      resolvedVal = userVal;
      source = 'user_entered';
    } else if (profileAttr && profileAttr.value !== '' && profileAttr.value !== undefined) {
      resolvedVal = profileAttr.value;
      source = 'profile_vault';
    }

    let formatErr: string | null = null;
    if (resolvedVal === null) {
      if (spec.required) {
        const catalogLabel =
          PROFILE_ATTRIBUTE_CATALOG.find((c) => c.key === spec.profileKey)?.label ?? spec.label;
        missingFields.push(catalogLabel);
      }
    } else {
      formatErr = validateFieldFormat(spec, resolvedVal);
      if (formatErr) {
        validationErrors.push(formatErr);
      } else {
        mappedFields[spec.fieldKey] = resolvedVal;
      }
    }

    fieldSummaries.push({
      fieldKey: spec.fieldKey,
      label: spec.label,
      value: resolvedVal,
      source,
      sensitive: spec.sensitive,
      validationError: formatErr,
    });
  }

  const attachedDocuments = (docRes.data?.readiness.items ?? [])
    .filter((i) => i.status === 'valid' && i.matchedDocument)
    .map((i) => ({
      docId: i.matchedDocument!.id,
      title: i.matchedDocument!.title,
      docType: i.matchedDocument!.docType,
    }));

  const missingDocLabels = [
    ...(docRes.data?.missingLabels ?? []),
    ...(docRes.data?.expiredLabels ?? []).map((l) => `${l} (expired)`),
  ];

  const draftId = `draft_${opportunity.id}`;
  const encryptedBlob = vaultKey
    ? await encryptStructuredDraftPayload(vaultKey, draftId, mappedFields)
    : null;

  const readyForConfirmation =
    missingFields.length === 0 &&
    validationErrors.length === 0 &&
    missingDocLabels.length === 0;

  const integrationMode = opportunity.integrationMode ?? 'guided_portal';
  const portalName = opportunity.applicationSchema?.portalName ?? opportunity.provider;
  const destinationUrl = opportunity.applicationUrl ?? opportunity.sourceUrl;

  const draft: ApplicationDraft = {
    id: draftId,
    opportunityId: opportunity.id,
    consentId: req.consent.id,
    schemeCode: opportunity.applicationSchema?.schemeCode ?? opportunity.id,
    portalName,
    integrationMode,
    encryptedBlob,
    // Security rule: never store plaintext field values in IndexedDB when AES-GCM Vault encryption is active
    plaintextFields: vaultKey ? null : mappedFields,
    attachedDocumentIds: attachedDocuments.map((d) => d.docId),
    missingFields,
    missingDocLabels,
    validationErrors,
    readyForConfirmation,
    updatedAt: Date.now(),
  };

  return {
    traceId: req.traceId,
    agent: 'application_assistance',
    ok: true,
    executionMode: 'deterministic_local',
    durationMs: Math.round(performance.now() - start),
    data: {
      draft,
      fieldSummaries,
      mappedFields,
      reviewSummary: {
        opportunityTitle: opportunity.title,
        portalName,
        integrationMode,
        destinationUrl,
        declarations: opportunity.applicationSchema?.declarations ?? [
          'I confirm that all information and supporting documents provided for this scholarship application are true and accurate.',
          'I understand ANANTA AI does not accept legal declarations or submit applications without my explicit confirmation.',
        ],
        attachedDocuments,
      },
    },
  };
}
