import crypto from 'node:crypto';
import type { SqlDatabase } from '../db/database.js';
import type { IntegrationMode } from '../domain/contracts.js';
import {
  executePortalAdapter,
  type OfficialApiAdapter,
  type SubmissionExecutionResult,
} from '../execution/adapters.js';

export type PrepEventType =
  | 'notification_shown'
  | 'notification_dismissed'
  | 'consent_granted'
  | 'consent_revoked'
  | 'draft_prepared'
  | 'final_confirmation_pending'
  | 'submission_succeeded'
  | 'submission_failed'
  | 'receipt_recorded'
  | 'ai_draft_assisted'
  | 'student_review_completed'
  | 'external_handoff_opened'
  | 'evidence_recorded'
  | 'status_updated';

export type SubmissionMethod =
  | 'official_api'
  | 'authorized_partner'
  | 'guided_portal'
  | 'external_link';

export interface ConfirmationEvidence {
  evidenceType:
    | 'official_api_receipt'
    | 'partner_confirmation'
    | 'student_receipt_reference'
    | 'portal_acknowledgement';
  receiptReference: string;
  evidenceUrl?: string | null;
  attachmentDocId?: string | null;
  capturedAtIso: string;
  providerName?: string | null;
  notes?: string | null;
}

export type PortalStatus =
  | 'not_started'
  | 'in_progress'
  | 'drafting'
  | 'awaiting_final_confirmation'
  | 'missing_documents'
  | 'defective_application'
  | 'institute_verification'
  | 'department_verification'
  | 'renewal_due'
  | 'submission_failed'
  // Stage 8 standardized 9-status workflow
  | 'draft'
  | 'preparing'
  | 'ready_for_review'
  | 'submitted'
  | 'under_review'
  | 'additional_information_required'
  | 'approved'
  | 'rejected'
  | 'withdrawn';

export type CanonicalApplicationStatus =
  | 'DISCOVERED'
  | 'ELIGIBILITY_CHECKED'
  | 'ELIGIBLE'
  | 'IN_PROGRESS'
  | 'DOCUMENTS_PENDING'
  | 'READY_FOR_REVIEW'
  | 'READY_TO_SUBMIT'
  | 'SUBMITTED'
  | 'CONFIRMATION_PENDING'
  | 'CONFIRMED'
  | 'UNDER_REVIEW'
  | 'SHORTLISTED'
  | 'AWARDED'
  | 'REJECTED'
  | 'WITHDRAWN'
  | 'EXPIRED';

export function toCanonicalApplicationStatus(
  portalStatus: PortalStatus | string,
  confirmedByProvider = false,
): CanonicalApplicationStatus {
  switch (portalStatus) {
    case 'not_started':
      return 'DISCOVERED';
    case 'in_progress':
    case 'draft':
    case 'drafting':
      return 'IN_PROGRESS';
    case 'preparing':
    case 'missing_documents':
    case 'additional_information_required':
    case 'defective_application':
      return 'DOCUMENTS_PENDING';
    case 'ready_for_review':
      return 'READY_FOR_REVIEW';
    case 'awaiting_final_confirmation':
    case 'submission_failed':
      return 'READY_TO_SUBMIT';
    case 'submitted':
      return confirmedByProvider ? 'CONFIRMED' : 'CONFIRMATION_PENDING';
    case 'under_review':
    case 'institute_verification':
    case 'department_verification':
      return 'UNDER_REVIEW';
    case 'approved':
    case 'renewal_due':
      return 'AWARDED';
    case 'rejected':
      return 'REJECTED';
    case 'withdrawn':
      return 'WITHDRAWN';
    default:
      return 'IN_PROGRESS';
  }
}

const PRE_SUBMISSION_STATUSES = new Set<string>([
  'not_started',
  'in_progress',
  'draft',
  'drafting',
  'preparing',
  'missing_documents',
  'ready_for_review',
  'awaiting_final_confirmation',
  'submission_failed',
  'defective_application',
]);

const TERMINAL_OUTCOME_STATUSES = new Set<string>(['approved', 'rejected']);

export function assertValidApplicationTransition(
  previousStatus: string,
  nextStatus: PortalStatus,
  actorType: StatusHistoryActorType = 'student',
): void {
  if (previousStatus === nextStatus) return;
  if (actorType !== 'admin' && actorType !== 'portal_webhook') {
    if (PRE_SUBMISSION_STATUSES.has(previousStatus) && (nextStatus === 'approved' || nextStatus === 'rejected')) {
      throw new Error(
        `INVALID_STATUS_TRANSITION: Cannot move application from "${previousStatus}" directly to "${nextStatus}" before submission & review.`,
      );
    }
    if (
      TERMINAL_OUTCOME_STATUSES.has(previousStatus) &&
      PRE_SUBMISSION_STATUSES.has(nextStatus)
    ) {
      throw new Error(
        `INVALID_STATUS_TRANSITION: Cannot revert decided application from "${previousStatus}" back to "${nextStatus}".`,
      );
    }
  }
}

export type ApplicationStage =
  | 'discovered'
  | 'eligibility_evaluated'
  | 'document_gap_check'
  | 'gathering_documents'
  | 'ready_to_apply'
  | 'in_progress'
  | 'submitted'
  | 'outcome_pending'
  | 'awarded_or_active'
  | 'rejected_or_archived'
  | 'renewal_watch';

export type StatusHistoryActorType = 'student' | 'admin' | 'agent' | 'system' | 'portal_webhook';

export interface ApplicationStatusHistoryEntry {
  historyId: string;
  applicationId: string;
  opportunityId: string;
  previousStage: string | null;
  newStage: string;
  previousPortalStatus: string | null;
  newPortalStatus: string;
  actorType: StatusHistoryActorType;
  actorId: string | null;
  notes: string | null;
  changedAt: string;
}

export interface SavedOpportunityItem {
  opportunityId: string;
  title: string;
  provider: string;
  sector: string;
  verificationStatus: string;
  applicationUrl: string;
  deadlineAt: string | null;
  savedAt: string;
}

export function redactSensitiveForLogs(raw: string | undefined | null): string | null {
  if (!raw) return null;
  return raw
    .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[redacted-id]') // Aadhaar-like 12 digits
    .replace(/\b\d{9,18}\b/g, '[redacted-acct]') // bank account sequences
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[redacted-email]')
    .slice(0, 120);
}

const FORBIDDEN_CREDENTIAL_KEY_RE =
  /^(password|portal_?password|otp|pin|mpin|security_?pin|captcha_?token|captcha_?bypass|secret_?key)$/i;

export function assertNoCredentialFields(value: unknown, path = ''): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoCredentialFields(item, `${path}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_CREDENTIAL_KEY_RE.test(k.trim())) {
      throw new Error(
        `SECURITY_CREDENTIAL_STORAGE_BLOCKED: ANANTA AI never stores external portal passwords, OTPs, PINs, or security-bypass tokens (field: ${path ? `${path}.${k}` : k}).`,
      );
    }
    assertNoCredentialFields(v, path ? `${path}.${k}` : k);
  }
}

export function inferSubmissionMethod(
  integrationMode: IntegrationMode | string | null | undefined,
  applicationSchema?: { termsAllowAutomation?: boolean; fields?: unknown[] } | null,
): SubmissionMethod {
  if (integrationMode === 'official_api') return 'official_api';
  if (integrationMode === 'authorised_portal' && applicationSchema?.termsAllowAutomation) {
    return 'authorized_partner';
  }
  if (integrationMode === 'guided_portal' && (!applicationSchema?.fields || applicationSchema.fields.length === 0)) {
    return 'external_link';
  }
  return 'guided_portal';
}

export function buildSubmissionIdempotencyKey(
  syncSubjectId: string,
  opportunityId: string,
  cycleLabel: string,
): string {
  return crypto
    .createHash('sha256')
    .update(`${syncSubjectId}:${opportunityId}:${cycleLabel}`)
    .digest('hex');
}

export class ApplicationRepository {
  constructor(
    private readonly db: SqlDatabase,
    private readonly officialApiAdapters: readonly OfficialApiAdapter[] = [],
  ) {}

  private async emitApplicationStatusNotification(input: {
    syncSubjectId: string;
    userId?: string | null;
    applicationId: string;
    opportunityId: string;
    portalName: string;
    newStatus: PortalStatus;
    receiptReference?: string | null;
  }): Promise<void> {
    const prefRes = await this.db.query<{
      application_status_alerts: boolean;
      timezone: string | null;
    }>(
      `SELECT application_status_alerts, timezone
       FROM notification_preferences
       WHERE sync_subject_id = $1::uuid
       LIMIT 1`,
      [input.syncSubjectId],
    );
    if (prefRes.rows[0]?.application_status_alerts === false) return;
    const tz = prefRes.rows[0]?.timezone ?? 'Asia/Kolkata';
    const receiptText = input.receiptReference ? ` (Ref: ${input.receiptReference})` : '';
    const priority =
      input.newStatus === 'additional_information_required' || input.newStatus === 'approved'
        ? 'high'
        : 'normal';

    await this.db.query(
      `INSERT INTO in_app_notifications (
         sync_subject_id, user_id, notification_type, title, message,
         opportunity_id, dedupe_key, priority, channel, timezone
       ) VALUES ($1::uuid, $2, 'application_status', $3, $4, $5::uuid, $6, $7, 'in_app', $8)
       ON CONFLICT (sync_subject_id, dedupe_key) DO NOTHING`,
      [
        input.syncSubjectId,
        input.userId ?? null,
        `Application ${input.newStatus.replace(/_/g, ' ')}: ${input.portalName}`,
        `Your application status moved to "${input.newStatus.replace(/_/g, ' ')}"${receiptText}.`,
        input.opportunityId,
        `app_transition_${input.applicationId}_${input.newStatus}`,
        priority,
        tz,
      ],
    );
  }

  async recordPrepEvent(input: {
    syncSubjectId: string;
    opportunityId: string;
    eventType: PrepEventType;
    integrationMode?: IntegrationMode;
    errorCode?: string | null;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO application_prep_events (
         sync_subject_id, opportunity_id, event_type, integration_mode, error_code
       ) VALUES ($1, $2, $3, $4, $5)`,
      [
        input.syncSubjectId,
        input.opportunityId,
        input.eventType,
        input.integrationMode ?? null,
        redactSensitiveForLogs(input.errorCode),
      ],
    );
  }

  async executeSubmission(input: {
    syncSubjectId: string;
    userId?: string | null;
    opportunityId: string;
    cycleLabel: string;
    explicitFinalConfirmation: boolean;
    acceptedDeclarations: boolean;
    mappedFields: Record<string, string | number | boolean | string[]>;
  }): Promise<
    SubmissionExecutionResult & {
      duplicateBlocked?: boolean;
      submissionMethod?: SubmissionMethod;
      confirmationEvidence?: ConfirmationEvidence | null;
    }
  > {
    assertNoCredentialFields(input.mappedFields);
    const oppRes = await this.db.query<{
      id: string;
      title: string;
      provider: string;
      canonical_source_url: string;
      application_url: string | null;
      integration_mode: IntegrationMode;
      application_schema: {
        schemeCode?: string;
        portalName?: string;
        termsAllowAutomation?: boolean;
      } | null;
      verification_status: string;
      renewal_cycle_days: number | null;
    }>(
      `SELECT id, title, provider, canonical_source_url, application_url,
              integration_mode, application_schema, verification_status, renewal_cycle_days
       FROM v_verified_opportunities_public
       WHERE id = $1`,
      [input.opportunityId],
    );
    const opp = oppRes.rows[0];
    if (!opp) {
      throw new Error(`Opportunity "${input.opportunityId}" not found.`);
    }
    if (opp.verification_status === 'expired') {
      throw new Error('Cannot submit application for an expired opportunity.');
    }

    const idempotencyKey = buildSubmissionIdempotencyKey(
      input.syncSubjectId,
      input.opportunityId,
      input.cycleLabel,
    );

    // Duplicate submission protection
    const existingRes = await this.db.query<{
      application_id: string;
      stage: string;
      portal_status: PortalStatus;
      receipt_reference: string | null;
    }>(
      `SELECT application_id, stage, portal_status, receipt_reference
       FROM user_applications
       WHERE idempotency_key = $1
          OR (sync_subject_id = $2::uuid AND opportunity_id = $3::uuid)
       LIMIT 1`,
      [idempotencyKey, input.syncSubjectId, input.opportunityId],
    );
    const existing = existingRes.rows[0];
    if (
      existing &&
      ['submitted', 'institute_verification', 'department_verification', 'approved', 'renewal_due'].includes(
        existing.portal_status,
      )
    ) {
      return {
        submitted: false,
        duplicateBlocked: true,
        portalStatus: 'submitted',
        applicationId: existing.application_id,
        receiptReference: existing.receipt_reference,
        destinationUrl: opp.application_url ?? opp.canonical_source_url,
        message: `Duplicate submission blocked: an active submission already exists (Receipt: ${
          existing.receipt_reference ?? existing.application_id
        }).`,
        errorCode: 'DUPLICATE_SUBMISSION',
      };
    }

    const schema =
      typeof opp.application_schema === 'string'
        ? (JSON.parse(opp.application_schema) as {
            schemeCode?: string;
            portalName?: string;
            termsAllowAutomation?: boolean;
          })
        : opp.application_schema;

    const schemeCode = schema?.schemeCode ?? opp.id;
    const portalName = schema?.portalName ?? opp.provider;
    const destinationUrl = opp.application_url ?? opp.canonical_source_url;
    const submissionMethod = inferSubmissionMethod(opp.integration_mode, schema as { termsAllowAutomation?: boolean; fields?: unknown[] } | null);

    const execRes = await executePortalAdapter(
      {
        opportunityId: opp.id,
        schemeCode,
        portalName,
        destinationUrl,
        integrationMode: opp.integration_mode ?? 'guided_portal',
        idempotencyKey,
        termsAllowAutomation: Boolean(schema?.termsAllowAutomation),
        explicitFinalConfirmation: input.explicitFinalConfirmation,
        acceptedDeclarations: input.acceptedDeclarations,
        mappedFields: input.mappedFields,
      },
      this.officialApiAdapters,
    );

    const confirmationEvidence: ConfirmationEvidence | null =
      execRes.submitted && execRes.receiptReference
        ? {
            evidenceType:
              submissionMethod === 'official_api'
                ? 'official_api_receipt'
                : 'partner_confirmation',
            receiptReference: execRes.receiptReference,
            evidenceUrl: destinationUrl,
            capturedAtIso: new Date().toISOString(),
            providerName: portalName,
            notes: execRes.message,
          }
        : null;

    const renewalDateIso =
      execRes.submitted && opp.renewal_cycle_days
        ? new Date(Date.now() + Number(opp.renewal_cycle_days) * 86400_000).toISOString()
        : null;

    const stage = execRes.submitted ? 'submitted' : 'ready_to_apply';

    const committedAppId = await this.db.transaction(async (tx) => {
      let applicationId: string;
      if (existing) {
        applicationId = existing.application_id;
        await tx.query(
          `UPDATE user_applications
           SET user_id = COALESCE($11, user_id),
               stage = $2,
               cycle_label = $3,
               scheme_id = $4,
               portal_name = $5,
               portal_status = $6,
               receipt_reference = COALESCE($7, receipt_reference),
               applied_at = CASE WHEN $6 = 'submitted' THEN NOW() ELSE applied_at END,
               renewal_date = COALESCE($8, renewal_date),
               idempotency_key = $9,
               verification_notes = $10,
               submission_method = $12,
               confirmed_by_provider = CASE WHEN $13::boolean THEN TRUE ELSE confirmed_by_provider END,
               confirmation_evidence = COALESCE($14::jsonb, confirmation_evidence),
               submitted_provider_response = COALESCE($15::jsonb, submitted_provider_response),
               student_reviewed_at = CASE WHEN $16::boolean THEN COALESCE(student_reviewed_at, NOW()) ELSE student_reviewed_at END,
               client_updated_at = NOW()
           WHERE application_id = $1`,
          [
            existing.application_id,
            stage,
            input.cycleLabel,
            schemeCode,
            portalName,
            execRes.portalStatus,
            execRes.receiptReference,
            renewalDateIso,
            idempotencyKey,
            redactSensitiveForLogs(execRes.message),
            input.userId ?? null,
            submissionMethod,
            execRes.submitted,
            confirmationEvidence ? JSON.stringify(confirmationEvidence) : null,
            JSON.stringify({
              submitted: execRes.submitted,
              portalStatus: execRes.portalStatus,
              applicationId: execRes.applicationId,
              receiptReference: execRes.receiptReference,
              requiresHumanGate: execRes.requiresHumanGate ?? null,
              errorCode: execRes.errorCode ?? null,
            }),
            Boolean(input.explicitFinalConfirmation && input.acceptedDeclarations),
          ],
        );
      } else {
        const ins = await tx.query<{ application_id: string }>(
          `INSERT INTO user_applications (
             sync_subject_id, user_id, opportunity_id, stage, cycle_label, scheme_id,
             receipt_reference, portal_name, portal_status, applied_at,
             renewal_date, idempotency_key, verification_notes,
             submission_method, confirmed_by_provider, confirmation_evidence, submitted_provider_response,
             student_reviewed_at
           ) VALUES (
             $1::uuid, $13, $2::uuid, $3, $4, $5,
             $6, $7, $8, $9,
             $10, $11, $12,
             $14, $15, $16::jsonb, $17::jsonb,
             $18
           ) RETURNING application_id`,
          [
            input.syncSubjectId,
            input.opportunityId,
            stage,
            input.cycleLabel,
            schemeCode,
            execRes.receiptReference,
            portalName,
            execRes.portalStatus,
            execRes.submitted ? new Date().toISOString() : null,
            renewalDateIso,
            idempotencyKey,
            redactSensitiveForLogs(execRes.message),
            input.userId ?? null,
            submissionMethod,
            execRes.submitted,
            confirmationEvidence ? JSON.stringify(confirmationEvidence) : null,
            JSON.stringify({
              submitted: execRes.submitted,
              portalStatus: execRes.portalStatus,
              applicationId: execRes.applicationId,
              receiptReference: execRes.receiptReference,
              requiresHumanGate: execRes.requiresHumanGate ?? null,
              errorCode: execRes.errorCode ?? null,
            }),
            input.explicitFinalConfirmation && input.acceptedDeclarations
              ? new Date().toISOString()
              : null,
          ],
        );
        applicationId = ins.rows[0]!.application_id;
      }

      await tx.query(
        `INSERT INTO application_status_history (
           application_id, opportunity_id, sync_subject_id, user_id,
           previous_stage, new_stage, previous_portal_status, new_portal_status,
           actor_type, actor_id, notes, evidence_metadata
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, 'student', $9, $10, $11::jsonb)`,
        [
          applicationId,
          input.opportunityId,
          input.syncSubjectId,
          input.userId ?? null,
          existing?.stage ?? null,
          stage,
          existing?.portal_status ?? null,
          execRes.portalStatus,
          input.userId ?? input.syncSubjectId,
          redactSensitiveForLogs(execRes.message),
          confirmationEvidence ? JSON.stringify(confirmationEvidence) : null,
        ],
      );

      const eventType: PrepEventType = execRes.submitted
        ? 'submission_succeeded'
        : execRes.portalStatus === 'submission_failed'
          ? 'submission_failed'
          : 'final_confirmation_pending';

      await tx.query(
        `INSERT INTO application_prep_events (
           sync_subject_id, opportunity_id, event_type, integration_mode, error_code
         ) VALUES ($1, $2, $3, $4, $5)`,
        [
          input.syncSubjectId,
          input.opportunityId,
          eventType,
          opp.integration_mode ?? 'guided_portal',
          execRes.errorCode ?? null,
        ],
      );
      return applicationId;
    });

    if (execRes.submitted) {
      await this.emitApplicationStatusNotification({
        syncSubjectId: input.syncSubjectId,
        userId: input.userId,
        applicationId: committedAppId,
        opportunityId: input.opportunityId,
        portalName,
        newStatus: 'submitted',
        receiptReference: execRes.receiptReference,
      });
    }

    return {
      ...execRes,
      submissionMethod,
      confirmationEvidence,
    };
  }

  async recordGuidedPortalReceipt(input: {
    syncSubjectId: string;
    userId?: string | null;
    opportunityId: string;
    cycleLabel: string;
    receiptReference: string;
    portalName: string;
    nextActionDateIso?: string | null;
  }): Promise<{ applicationId: string; receiptReference: string; portalStatus: 'submitted' }> {
    const receiptClean = redactSensitiveForLogs(input.receiptReference.trim());
    if (!receiptClean || receiptClean.length < 3) {
      throw new Error('A valid official receipt reference is required.');
    }

    const oppRes = await this.db.query<{
      id: string;
      renewal_cycle_days: number | null;
      application_schema: { schemeCode?: string } | null;
    }>(
      'SELECT id, renewal_cycle_days, application_schema FROM v_verified_opportunities_public WHERE id = $1',
      [input.opportunityId],
    );
    const opp = oppRes.rows[0];
    if (!opp) {
      throw new Error(`Opportunity "${input.opportunityId}" not found.`);
    }
    const idempotencyKey = buildSubmissionIdempotencyKey(
      input.syncSubjectId,
      input.opportunityId,
      input.cycleLabel,
    );
    const renewalDateIso = opp.renewal_cycle_days
      ? new Date(Date.now() + Number(opp.renewal_cycle_days) * 86400_000).toISOString()
      : null;
    const schemeId = opp.application_schema?.schemeCode ?? opp.id;

    return this.db.transaction(async (tx) => {
      const existing = await tx.query<{ application_id: string; stage: string; portal_status: string }>(
        'SELECT application_id, stage, portal_status FROM user_applications WHERE idempotency_key = $1 LIMIT 1',
        [idempotencyKey],
      );
      if (existing.rows[0]?.portal_status === 'submitted') {
        throw new Error('Duplicate receipt blocked: application already recorded as submitted.');
      }

      let appId: string;
      const evidenceObj: ConfirmationEvidence = {
        evidenceType: 'student_receipt_reference',
        receiptReference: receiptClean,
        capturedAtIso: new Date().toISOString(),
        providerName: input.portalName,
        notes: `Guided official portal acknowledgement recorded by student`,
      };
      if (existing.rows[0]) {
        appId = existing.rows[0].application_id;
        await tx.query(
          `UPDATE user_applications
           SET user_id = COALESCE($6, user_id),
               stage = 'submitted',
               portal_status = 'submitted',
               receipt_reference = $2,
               portal_name = $3,
               submission_method = COALESCE(submission_method, 'guided_portal'),
               confirmation_evidence = $7::jsonb,
               confirmed_by_provider = TRUE,
               applied_at = COALESCE(applied_at, NOW()),
               next_action_date = $4,
               renewal_date = COALESCE($5, renewal_date),
               client_updated_at = NOW()
           WHERE application_id = $1`,
          [
            appId,
            receiptClean,
            input.portalName,
            input.nextActionDateIso ?? null,
            renewalDateIso,
            input.userId ?? null,
            JSON.stringify(evidenceObj),
          ],
        );
      } else {
        const ins = await tx.query<{ application_id: string }>(
          `INSERT INTO user_applications (
             sync_subject_id, user_id, opportunity_id, stage, cycle_label, scheme_id,
             receipt_reference, portal_name, portal_status, submission_method,
             confirmation_evidence, confirmed_by_provider, applied_at,
             next_action_date, renewal_date, idempotency_key
           ) VALUES (
             $1::uuid, $10, $2::uuid, 'submitted', $3, $4,
             $5, $6, 'submitted', 'guided_portal',
             $11::jsonb, TRUE, NOW(),
             $7, $8, $9
           ) RETURNING application_id`,
          [
            input.syncSubjectId,
            input.opportunityId,
            input.cycleLabel,
            schemeId,
            receiptClean,
            input.portalName,
            input.nextActionDateIso ?? null,
            renewalDateIso,
            idempotencyKey,
            input.userId ?? null,
            JSON.stringify(evidenceObj),
          ],
        );
        appId = ins.rows[0]!.application_id;
      }

      await tx.query(
        `INSERT INTO application_status_history (
           application_id, opportunity_id, sync_subject_id, user_id,
           previous_stage, new_stage, previous_portal_status, new_portal_status,
           actor_type, actor_id, notes, evidence_metadata
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, 'submitted', $6, 'submitted', 'student', $7, $8, $9::jsonb)`,
        [
          appId,
          input.opportunityId,
          input.syncSubjectId,
          input.userId ?? null,
          existing.rows[0]?.stage ?? null,
          existing.rows[0]?.portal_status ?? null,
          input.userId ?? input.syncSubjectId,
          `Receipt recorded: ${receiptClean}`,
          JSON.stringify(evidenceObj),
        ],
      );

      await tx.query(
        `INSERT INTO application_prep_events (
           sync_subject_id, opportunity_id, event_type, integration_mode
         ) VALUES ($1, $2, 'receipt_recorded', 'guided_portal')`,
        [input.syncSubjectId, input.opportunityId],
      );

      return { applicationId: appId, receiptReference: receiptClean, portalStatus: 'submitted' as const };
    });
  }

  async updateApplicationTrackingStatus(
    applicationId: string,
    input: {
      portalStatus: PortalStatus;
      notes?: string;
      nextActionDateIso?: string | null;
      renewalDateIso?: string | null;
      receiptReference?: string | null;
      confirmationEvidence?: ConfirmationEvidence | null;
      actorType?: StatusHistoryActorType;
      actorId?: string | null;
    },
  ): Promise<{ applicationId: string; portalStatus: PortalStatus }> {
    const stageMap: Partial<Record<PortalStatus, ApplicationStage>> = {
      not_started: 'discovered',
      in_progress: 'in_progress',
      draft: 'in_progress',
      drafting: 'in_progress',
      preparing: 'gathering_documents',
      ready_for_review: 'ready_to_apply',
      awaiting_final_confirmation: 'ready_to_apply',
      submitted: 'submitted',
      under_review: 'outcome_pending',
      institute_verification: 'outcome_pending',
      department_verification: 'outcome_pending',
      additional_information_required: 'gathering_documents',
      approved: 'awarded_or_active',
      rejected: 'rejected_or_archived',
      withdrawn: 'rejected_or_archived',
      renewal_due: 'renewal_watch',
      missing_documents: 'gathering_documents',
      defective_application: 'in_progress',
      submission_failed: 'ready_to_apply',
    };
    const nextStage = stageMap[input.portalStatus] ?? 'outcome_pending';
    const cleanNotes = redactSensitiveForLogs(input.notes);
    const cleanReceipt = redactSensitiveForLogs(input.receiptReference?.trim());

    const result = await this.db.transaction(async (tx) => {
      const prevRes = await tx.query<{
        application_id: string;
        opportunity_id: string;
        sync_subject_id: string;
        user_id: string | null;
        portal_name: string | null;
        stage: string;
        portal_status: string;
        receipt_reference: string | null;
        confirmation_evidence: unknown;
      }>(
        `SELECT application_id, opportunity_id, sync_subject_id, user_id, portal_name, stage, portal_status,
                receipt_reference, confirmation_evidence
         FROM user_applications
         WHERE application_id = $1::uuid
         LIMIT 1`,
        [applicationId],
      );
      const prev = prevRes.rows[0];
      if (!prev) {
        throw new Error(`Application "${applicationId}" not found.`);
      }

      assertValidApplicationTransition(
        prev.portal_status,
        input.portalStatus,
        input.actorType ?? 'admin',
      );

      const requiresEvidence =
        input.portalStatus === 'submitted' ||
        input.portalStatus === 'under_review' ||
        input.portalStatus === 'approved' ||
        input.portalStatus === 'rejected';
      const hasExistingEvidence = Boolean(prev.receipt_reference || prev.confirmation_evidence);
      const hasSuppliedEvidence = Boolean(
        (cleanReceipt && cleanReceipt.length >= 3) ||
          (input.confirmationEvidence?.receiptReference &&
            input.confirmationEvidence.receiptReference.trim().length >= 3),
      );
      if (
        requiresEvidence &&
        !hasExistingEvidence &&
        !hasSuppliedEvidence &&
        input.actorType !== 'admin' &&
        input.actorType !== 'portal_webhook'
      ) {
        throw new Error(
          'EVIDENCE_REQUIRED_FOR_SUBMISSION: Cannot transition an application to submitted, approved, or rejected without a verified official receipt reference or confirmation evidence.',
        );
      }

      const effectiveEvidence =
        input.confirmationEvidence ??
        (cleanReceipt && cleanReceipt.length >= 3
          ? ({
              evidenceType: 'student_receipt_reference',
              receiptReference: cleanReceipt,
              capturedAtIso: new Date().toISOString(),
              notes: cleanNotes,
            } satisfies ConfirmationEvidence)
          : null);
      const effectiveReceipt =
        cleanReceipt ?? effectiveEvidence?.receiptReference ?? null;

      const providerConfirmedUpdate =
        input.actorType === 'portal_webhook' ||
        effectiveEvidence?.evidenceType === 'official_api_receipt' ||
        effectiveEvidence?.evidenceType === 'partner_confirmation';

      await tx.query(
        `UPDATE user_applications
         SET portal_status = $2,
             stage = $3,
             verification_notes = COALESCE($4, verification_notes),
             next_action_date = COALESCE($5, next_action_date),
             renewal_date = COALESCE($6, renewal_date),
             receipt_reference = COALESCE($7, receipt_reference),
             confirmation_evidence = COALESCE($8::jsonb, confirmation_evidence),
             confirmed_by_provider = CASE WHEN $9::boolean THEN TRUE ELSE confirmed_by_provider END,
             applied_at = CASE WHEN $2 = 'submitted' AND applied_at IS NULL THEN COALESCE($10::timestamptz, NOW()) ELSE applied_at END,
             client_updated_at = NOW()
         WHERE application_id = $1::uuid`,
        [
          applicationId,
          input.portalStatus,
          nextStage,
          cleanNotes,
          input.nextActionDateIso ?? null,
          input.renewalDateIso ?? null,
          effectiveReceipt,
          effectiveEvidence ? JSON.stringify(effectiveEvidence) : null,
          providerConfirmedUpdate,
          effectiveEvidence?.capturedAtIso ?? null,
        ],
      );

      await tx.query(
        `INSERT INTO application_status_history (
           application_id, opportunity_id, sync_subject_id, user_id,
           previous_stage, new_stage, previous_portal_status, new_portal_status,
           actor_type, actor_id, notes, evidence_metadata
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)`,
        [
          applicationId,
          prev.opportunity_id,
          prev.sync_subject_id,
          prev.user_id,
          prev.stage,
          nextStage,
          prev.portal_status,
          input.portalStatus,
          input.actorType ?? 'admin',
          input.actorId ?? null,
          cleanNotes,
          effectiveEvidence ? JSON.stringify(effectiveEvidence) : null,
        ],
      );

      return {
        applicationId,
        portalStatus: input.portalStatus,
        syncSubjectId: prev.sync_subject_id,
        userId: prev.user_id,
        opportunityId: prev.opportunity_id,
        portalName: prev.portal_name ?? 'Scholarship Portal',
        receiptReference: effectiveReceipt ?? prev.receipt_reference,
      };
    });

    await this.emitApplicationStatusNotification({
      syncSubjectId: result.syncSubjectId,
      userId: result.userId,
      applicationId: result.applicationId,
      opportunityId: result.opportunityId,
      portalName: result.portalName,
      newStatus: result.portalStatus,
      receiptReference: result.receiptReference,
    });

    return { applicationId: result.applicationId, portalStatus: result.portalStatus };
  }

  async saveApplicationPreparationDraft(input: {
    syncSubjectId: string;
    userId?: string | null;
    opportunityId: string;
    portalStatus?: 'not_started' | 'in_progress' | 'draft' | 'preparing' | 'ready_for_review';
    cycleLabel?: string | null;
    draftPayload: {
      personalStatement?: string;
      applicationDescription?: string;
      formAnswers?: Record<string, string | number | boolean | string[]>;
      checklistItems?: Array<{ id: string; label: string; completed: boolean; required?: boolean }>;
      missingInfoDetected?: string[];
    };
    aiAssistanceNotes?: Record<string, unknown> | null;
    actorId?: string | null;
  }): Promise<{
    applicationId: string;
    portalStatus: PortalStatus;
    submissionMethod: SubmissionMethod;
    officialDeadlineAt: string | null;
    destinationUrl: string;
  }> {
    assertNoCredentialFields(input.draftPayload);

    const oppRes = await this.db.query<{
      id: string;
      title: string;
      provider: string;
      canonical_source_url: string;
      application_url: string | null;
      integration_mode: IntegrationMode;
      application_schema: { schemeCode?: string; portalName?: string; termsAllowAutomation?: boolean; fields?: unknown[] } | null;
      deadline_at: string | Date | null;
    }>(
      `SELECT o.id, o.title, o.provider, o.canonical_source_url, o.application_url,
              o.integration_mode, o.application_schema, d.deadline_at
       FROM v_verified_opportunities_public o
       LEFT JOIN deadlines d ON d.opportunity_id = o.id AND d.is_current_cycle = TRUE
       WHERE o.id = $1::uuid
       LIMIT 1`,
      [input.opportunityId],
    );
    const opp = oppRes.rows[0];
    if (!opp) {
      throw new Error(`Verified opportunity "${input.opportunityId}" not found.`);
    }

    const portalName = opp.application_schema?.portalName ?? opp.provider;
    const schemeId = opp.application_schema?.schemeCode ?? opp.id;
    const submissionMethod = inferSubmissionMethod(opp.integration_mode, opp.application_schema);
    const targetStatus: PortalStatus = input.portalStatus ?? 'preparing';
    const nextStage: ApplicationStage =
      targetStatus === 'ready_for_review' ? 'ready_to_apply' : 'gathering_documents';
    const deadlineIso = opp.deadline_at ? new Date(opp.deadline_at).toISOString() : null;

    return this.db.transaction(async (tx) => {
      const prevRes = await tx.query<{
        application_id: string;
        stage: string;
        portal_status: string;
      }>(
        `SELECT application_id, stage, portal_status
         FROM user_applications
         WHERE sync_subject_id = $1::uuid AND opportunity_id = $2::uuid
         LIMIT 1`,
        [input.syncSubjectId, input.opportunityId],
      );
      const prev = prevRes.rows[0];

      let applicationId: string;
      if (prev) {
        applicationId = prev.application_id;
        await tx.query(
          `UPDATE user_applications
           SET user_id = COALESCE($2, user_id),
               stage = CASE
                 WHEN portal_status IN ('submitted', 'under_review', 'approved', 'rejected') THEN stage
                 ELSE $3
               END,
               portal_status = CASE
                 WHEN portal_status IN ('submitted', 'under_review', 'approved', 'rejected') THEN portal_status
                 ELSE $4
               END,
               portal_name = COALESCE($5, portal_name),
               scheme_id = COALESCE($6, scheme_id),
               submission_method = $7,
               draft_payload = COALESCE($8::jsonb, draft_payload),
               ai_assistance_notes = COALESCE($9::jsonb, ai_assistance_notes),
               official_deadline_at = COALESCE($10::timestamptz, official_deadline_at),
               client_updated_at = NOW()
           WHERE application_id = $1::uuid`,
          [
            applicationId,
            input.userId ?? null,
            nextStage,
            targetStatus,
            portalName,
            schemeId,
            submissionMethod,
            JSON.stringify(input.draftPayload),
            input.aiAssistanceNotes ? JSON.stringify(input.aiAssistanceNotes) : null,
            deadlineIso,
          ],
        );
      } else {
        const ins = await tx.query<{ application_id: string }>(
          `INSERT INTO user_applications (
             sync_subject_id, user_id, opportunity_id, stage, portal_status, cycle_label,
             scheme_id, portal_name, submission_method, draft_payload, ai_assistance_notes,
             official_deadline_at
           ) VALUES (
             $1::uuid, $2, $3::uuid, $4, $5, $6,
             $7, $8, $9, $10::jsonb, $11::jsonb, $12::timestamptz
           ) RETURNING application_id`,
          [
            input.syncSubjectId,
            input.userId ?? null,
            input.opportunityId,
            nextStage,
            targetStatus,
            input.cycleLabel ?? 'Current Cycle',
            schemeId,
            portalName,
            submissionMethod,
            JSON.stringify(input.draftPayload),
            input.aiAssistanceNotes ? JSON.stringify(input.aiAssistanceNotes) : null,
            deadlineIso,
          ],
        );
        applicationId = ins.rows[0]!.application_id;
      }

      if (Array.isArray(input.draftPayload.checklistItems)) {
        await tx.query(
          `INSERT INTO application_checklists (
             sync_subject_id, opportunity_id, checklist_items, user_authorized, authorized_at
           ) VALUES ($1::uuid, $2::uuid, $3::jsonb, TRUE, NOW())
           ON CONFLICT (sync_subject_id, opportunity_id) DO UPDATE SET
             checklist_items = EXCLUDED.checklist_items,
             updated_at = NOW()`,
          [
            input.syncSubjectId,
            input.opportunityId,
            JSON.stringify(input.draftPayload.checklistItems),
          ],
        );
      }

      await tx.query(
        `INSERT INTO application_status_history (
           application_id, opportunity_id, sync_subject_id, user_id,
           previous_stage, new_stage, previous_portal_status, new_portal_status,
           actor_type, actor_id, notes
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, 'student', $9, $10)`,
        [
          applicationId,
          input.opportunityId,
          input.syncSubjectId,
          input.userId ?? null,
          prev?.stage ?? null,
          nextStage,
          prev?.portal_status ?? null,
          targetStatus,
          input.actorId ?? input.userId ?? input.syncSubjectId,
          'Application draft and checklist prepared for student review',
        ],
      );

      await tx.query(
        `INSERT INTO application_prep_events (
           sync_subject_id, opportunity_id, event_type, integration_mode
         ) VALUES ($1, $2, 'ai_draft_assisted', $3)`,
        [input.syncSubjectId, input.opportunityId, opp.integration_mode ?? 'guided_portal'],
      );

      return {
        applicationId,
        portalStatus: targetStatus,
        submissionMethod,
        officialDeadlineAt: deadlineIso,
        destinationUrl: opp.application_url ?? opp.canonical_source_url,
      };
    });
  }

  async completeStudentReview(input: {
    syncSubjectId: string;
    userId?: string | null;
    applicationId: string;
    reviewedFormAnswers?: Record<string, string | number | boolean | string[]>;
    reviewedPersonalStatement?: string;
    reviewedApplicationDescription?: string;
    studentConfirmedAccuracy: boolean;
    actorId?: string | null;
  }): Promise<{
    applicationId: string;
    portalStatus: 'ready_for_review';
    studentReviewedAt: string;
  }> {
    if (!input.studentConfirmedAccuracy) {
      throw new Error(
        'STUDENT_REVIEW_REQUIRED: Student must inspect and confirm application accuracy before marking Ready for Review.',
      );
    }
    assertNoCredentialFields(input.reviewedFormAnswers);

    return this.db.transaction(async (tx) => {
      const prevRes = await tx.query<{
        application_id: string;
        opportunity_id: string;
        stage: string;
        portal_status: string;
        draft_payload: Record<string, unknown> | null;
      }>(
        `SELECT application_id, opportunity_id, stage, portal_status, draft_payload
         FROM user_applications
         WHERE application_id = $1::uuid AND sync_subject_id = $2::uuid
         LIMIT 1`,
        [input.applicationId, input.syncSubjectId],
      );
      const prev = prevRes.rows[0];
      if (!prev) {
        throw new Error(`Application "${input.applicationId}" not found for subject.`);
      }

      const mergedDraft = {
        ...(prev.draft_payload ?? {}),
        ...(input.reviewedFormAnswers !== undefined
          ? { formAnswers: input.reviewedFormAnswers }
          : {}),
        ...(input.reviewedPersonalStatement !== undefined
          ? { personalStatement: input.reviewedPersonalStatement }
          : {}),
        ...(input.reviewedApplicationDescription !== undefined
          ? { applicationDescription: input.reviewedApplicationDescription }
          : {}),
      };
      const nowIso = new Date().toISOString();

      await tx.query(
        `UPDATE user_applications
         SET portal_status = 'ready_for_review',
             stage = 'ready_to_apply',
             draft_payload = $2::jsonb,
             student_reviewed_at = $3::timestamptz,
             verification_notes = 'Inspected and confirmed by student — ready for official submission',
             client_updated_at = NOW()
         WHERE application_id = $1::uuid`,
        [input.applicationId, JSON.stringify(mergedDraft), nowIso],
      );

      await tx.query(
        `INSERT INTO application_status_history (
           application_id, opportunity_id, sync_subject_id, user_id,
           previous_stage, new_stage, previous_portal_status, new_portal_status,
           actor_type, actor_id, notes
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, 'ready_to_apply', $6, 'ready_for_review', 'student', $7, $8)`,
        [
          input.applicationId,
          prev.opportunity_id,
          input.syncSubjectId,
          input.userId ?? null,
          prev.stage,
          prev.portal_status,
          input.actorId ?? input.userId ?? input.syncSubjectId,
          'Student completed review and confirmed form & personal statement accuracy',
        ],
      );

      await tx.query(
        `INSERT INTO application_prep_events (
           sync_subject_id, opportunity_id, event_type
         ) VALUES ($1, $2, 'student_review_completed')`,
        [input.syncSubjectId, prev.opportunity_id],
      );

      return {
        applicationId: input.applicationId,
        portalStatus: 'ready_for_review' as const,
        studentReviewedAt: nowIso,
      };
    });
  }

  async recordSubmissionEvidence(input: {
    syncSubjectId: string;
    userId?: string | null;
    applicationId: string;
    evidence: ConfirmationEvidence;
    submissionMethod?: SubmissionMethod;
    nextStatus?: 'submitted' | 'under_review';
  }): Promise<{
    applicationId: string;
    portalStatus: PortalStatus;
    receiptReference: string;
    confirmationEvidence: ConfirmationEvidence;
  }> {
    const cleanRef = redactSensitiveForLogs(input.evidence.receiptReference?.trim());
    if (!cleanRef || cleanRef.length < 3) {
      throw new Error('A valid confirmation reference number (at least 3 characters) is required.');
    }

    const sanitizedEvidence: ConfirmationEvidence = {
      ...input.evidence,
      receiptReference: cleanRef,
      notes: redactSensitiveForLogs(input.evidence.notes) ?? undefined,
      capturedAtIso: input.evidence.capturedAtIso || new Date().toISOString(),
    };
    const nextStatus = input.nextStatus ?? 'submitted';
    const nextStage: ApplicationStage =
      nextStatus === 'under_review' ? 'outcome_pending' : 'submitted';

    return this.db.transaction(async (tx) => {
      const prevRes = await tx.query<{
        application_id: string;
        opportunity_id: string;
        stage: string;
        portal_status: string;
      }>(
        `SELECT application_id, opportunity_id, stage, portal_status
         FROM user_applications
         WHERE application_id = $1::uuid AND sync_subject_id = $2::uuid
         LIMIT 1`,
        [input.applicationId, input.syncSubjectId],
      );
      const prev = prevRes.rows[0];
      if (!prev) {
        throw new Error(`Application "${input.applicationId}" not found for subject.`);
      }

      await tx.query(
        `UPDATE user_applications
         SET portal_status = $2,
             stage = $3,
             receipt_reference = $4,
             confirmation_evidence = $5::jsonb,
             confirmed_by_provider = CASE
               WHEN $6 = 'official_api' OR ($5::jsonb ->> 'evidenceType') IN ('official_api_receipt', 'partner_confirmation')
                 THEN TRUE
               ELSE FALSE
             END,
             submission_method = COALESCE($6, submission_method, 'guided_portal'),
             applied_at = COALESCE($8::timestamptz, applied_at, NOW()),
             verification_notes = $7,
             client_updated_at = NOW()
         WHERE application_id = $1::uuid`,
        [
          input.applicationId,
          nextStatus,
          nextStage,
          cleanRef,
          JSON.stringify(sanitizedEvidence),
          input.submissionMethod ?? null,
          `Confirmed submission evidence recorded (${cleanRef})`,
          sanitizedEvidence.capturedAtIso,
        ],
      );

      await tx.query(
        `INSERT INTO application_status_history (
           application_id, opportunity_id, sync_subject_id, user_id,
           previous_stage, new_stage, previous_portal_status, new_portal_status,
           actor_type, actor_id, notes, evidence_metadata
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, 'student', $9, $10, $11::jsonb)`,
        [
          input.applicationId,
          prev.opportunity_id,
          input.syncSubjectId,
          input.userId ?? null,
          prev.stage,
          nextStage,
          prev.portal_status,
          nextStatus,
          input.userId ?? input.syncSubjectId,
          `Submission confirmation recorded: ${cleanRef}`,
          JSON.stringify(sanitizedEvidence),
        ],
      );

      await tx.query(
        `INSERT INTO application_prep_events (
           sync_subject_id, opportunity_id, event_type
         ) VALUES ($1, $2, 'evidence_recorded')`,
        [input.syncSubjectId, prev.opportunity_id],
      );

      return {
        applicationId: input.applicationId,
        portalStatus: nextStatus,
        receiptReference: cleanRef,
        confirmationEvidence: sanitizedEvidence,
      };
    });
  }

  async listSavedOpportunities(syncSubjectId: string): Promise<SavedOpportunityItem[]> {
    const res = await this.db.query<{
      opportunity_id: string;
      title: string;
      provider: string;
      sector: string;
      verification_status: string;
      application_url: string;
      deadline_at: string | Date | null;
      saved_at: string | Date;
    }>(
      `SELECT so.opportunity_id, o.title, o.provider, o.sector, o.verification_status,
              o.application_url, o.deadline_at, so.saved_at
       FROM saved_opportunities so
       JOIN v_verified_opportunities_public o ON o.id = so.opportunity_id
       WHERE so.sync_subject_id = $1::uuid
       ORDER BY so.saved_at DESC`,
      [syncSubjectId],
    );
    return res.rows.map((r) => ({
      opportunityId: r.opportunity_id,
      title: r.title,
      provider: r.provider,
      sector: r.sector,
      verificationStatus: r.verification_status,
      applicationUrl: r.application_url,
      deadlineAt: r.deadline_at ? new Date(r.deadline_at).toISOString() : null,
      savedAt: new Date(r.saved_at).toISOString(),
    }));
  }

  async upsertSavedOpportunity(input: {
    syncSubjectId: string;
    userId?: string | null;
    opportunityId: string;
  }): Promise<{ saved: boolean; opportunityId: string }> {
    await this.db.query(
      `INSERT INTO saved_opportunities (sync_subject_id, user_id, opportunity_id)
       VALUES ($1::uuid, $2, $3::uuid)
       ON CONFLICT (sync_subject_id, opportunity_id) DO UPDATE SET
         user_id = COALESCE(EXCLUDED.user_id, saved_opportunities.user_id),
         client_updated_at = NOW()`,
      [input.syncSubjectId, input.userId ?? null, input.opportunityId],
    );
    return { saved: true, opportunityId: input.opportunityId };
  }

  async removeSavedOpportunity(syncSubjectId: string, opportunityId: string): Promise<boolean> {
    const res = await this.db.query<{ opportunity_id: string }>(
      `DELETE FROM saved_opportunities
       WHERE sync_subject_id = $1::uuid AND opportunity_id = $2::uuid
       RETURNING opportunity_id`,
      [syncSubjectId, opportunityId],
    );
    return res.rows.length > 0;
  }

  async upsertStudentApplication(input: {
    syncSubjectId: string;
    userId?: string | null;
    opportunityId: string;
    stage: ApplicationStage;
    portalStatus?: PortalStatus;
    cycleLabel?: string | null;
    notes?: string | null;
    actorId?: string | null;
  }): Promise<{ applicationId: string; stage: ApplicationStage; portalStatus: PortalStatus }> {
    const portalStatus = input.portalStatus ?? (input.stage === 'submitted' ? 'submitted' : 'drafting');
    const cleanNotes = redactSensitiveForLogs(input.notes);
    return this.db.transaction(async (tx) => {
      const prevRes = await tx.query<{
        application_id: string;
        stage: string;
        portal_status: string;
      }>(
        `SELECT application_id, stage, portal_status
         FROM user_applications
         WHERE sync_subject_id = $1::uuid AND opportunity_id = $2::uuid
         LIMIT 1`,
        [input.syncSubjectId, input.opportunityId],
      );
      const prev = prevRes.rows[0];
      let applicationId: string;
      if (prev) {
        applicationId = prev.application_id;
        await tx.query(
          `UPDATE user_applications
           SET user_id = COALESCE($2, user_id),
               stage = $3,
               portal_status = $4,
               cycle_label = COALESCE($5, cycle_label),
               verification_notes = COALESCE($6, verification_notes),
               client_updated_at = NOW()
           WHERE application_id = $1::uuid`,
          [applicationId, input.userId ?? null, input.stage, portalStatus, input.cycleLabel ?? null, cleanNotes],
        );
      } else {
        const ins = await tx.query<{ application_id: string }>(
          `INSERT INTO user_applications (
             sync_subject_id, user_id, opportunity_id, stage, portal_status, cycle_label, verification_notes
           ) VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7)
           RETURNING application_id`,
          [
            input.syncSubjectId,
            input.userId ?? null,
            input.opportunityId,
            input.stage,
            portalStatus,
            input.cycleLabel ?? 'Current Cycle',
            cleanNotes,
          ],
        );
        applicationId = ins.rows[0]!.application_id;
      }

      await tx.query(
        `INSERT INTO application_status_history (
           application_id, opportunity_id, sync_subject_id, user_id,
           previous_stage, new_stage, previous_portal_status, new_portal_status,
           actor_type, actor_id, notes
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, 'student', $9, $10)`,
        [
          applicationId,
          input.opportunityId,
          input.syncSubjectId,
          input.userId ?? null,
          prev?.stage ?? null,
          input.stage,
          prev?.portal_status ?? null,
          portalStatus,
          input.actorId ?? input.userId ?? input.syncSubjectId,
          cleanNotes,
        ],
      );

      return { applicationId, stage: input.stage, portalStatus };
    });
  }

  async deleteStudentApplication(syncSubjectId: string, applicationId: string): Promise<boolean> {
    const res = await this.db.query<{ application_id: string }>(
      `DELETE FROM user_applications
       WHERE sync_subject_id = $1::uuid AND application_id = $2::uuid
       RETURNING application_id`,
      [syncSubjectId, applicationId],
    );
    return res.rows.length > 0;
  }

  async getApplicationStatusHistory(
    syncSubjectId: string,
    applicationId?: string,
  ): Promise<ApplicationStatusHistoryEntry[]> {
    const params: unknown[] = [syncSubjectId];
    let filterSql = 'sync_subject_id = $1::uuid';
    if (applicationId) {
      params.push(applicationId);
      filterSql += ' AND application_id = $2::uuid';
    }
    const res = await this.db.query<{
      history_id: string;
      application_id: string;
      opportunity_id: string;
      previous_stage: string | null;
      new_stage: string;
      previous_portal_status: string | null;
      new_portal_status: string;
      actor_type: StatusHistoryActorType;
      actor_id: string | null;
      notes: string | null;
      changed_at: string | Date;
    }>(
      `SELECT history_id, application_id, opportunity_id, previous_stage, new_stage,
              previous_portal_status, new_portal_status, actor_type, actor_id, notes, changed_at
       FROM application_status_history
       WHERE ${filterSql}
       ORDER BY changed_at DESC, history_id DESC
       LIMIT 100`,
      params,
    );
    return res.rows.map((r) => ({
      historyId: r.history_id,
      applicationId: r.application_id,
      opportunityId: r.opportunity_id,
      previousStage: r.previous_stage,
      newStage: r.new_stage,
      previousPortalStatus: r.previous_portal_status,
      newPortalStatus: r.new_portal_status,
      actorType: r.actor_type,
      actorId: r.actor_id,
      notes: r.notes,
      changedAt: new Date(r.changed_at).toISOString(),
    }));
  }

  async getApplicationAuditTrail(syncSubjectId: string, applicationId: string) {
    const appRes = await this.db.query<{
      application_id: string;
      opportunity_id: string;
      scheme_id: string | null;
      receipt_reference: string | null;
      portal_name: string | null;
      portal_status: PortalStatus;
      stage: string;
      submission_method: SubmissionMethod | null;
      confirmation_evidence: ConfirmationEvidence | null;
      draft_payload: Record<string, unknown> | null;
      ai_assistance_notes: Record<string, unknown> | null;
      student_reviewed_at: string | Date | null;
      confirmed_by_provider: boolean | null;
      official_deadline_at: string | Date | null;
      applied_at: string | Date | null;
      next_action_date: string | Date | null;
      renewal_date: string | Date | null;
      verification_notes: string | null;
    }>(
      `SELECT application_id, opportunity_id, scheme_id, receipt_reference, portal_name,
              portal_status, stage, submission_method, confirmation_evidence, draft_payload,
              ai_assistance_notes, student_reviewed_at, confirmed_by_provider,
              official_deadline_at, applied_at, next_action_date, renewal_date, verification_notes
       FROM user_applications
       WHERE sync_subject_id = $1::uuid AND application_id = $2::uuid
       LIMIT 1`,
      [syncSubjectId, applicationId],
    );
    const appRow = appRes.rows[0];
    if (!appRow) return null;

    const history = await this.getApplicationStatusHistory(syncSubjectId, applicationId);
    const clRes = await this.db.query<{ checklist_items: unknown }>(
      `SELECT checklist_items FROM application_checklists
       WHERE sync_subject_id = $1::uuid AND opportunity_id = $2::uuid
       LIMIT 1`,
      [syncSubjectId, appRow.opportunity_id],
    );

    return {
      application: {
        applicationId: appRow.application_id,
        opportunityId: appRow.opportunity_id,
        schemeId: appRow.scheme_id ?? appRow.opportunity_id,
        receiptReference: appRow.receipt_reference,
        portalName: appRow.portal_name ?? 'Official Portal',
        portalStatus: appRow.portal_status,
        stage: appRow.stage,
        submissionMethod: appRow.submission_method ?? 'guided_portal',
        confirmationEvidence: appRow.confirmation_evidence ?? null,
        draftPayload: appRow.draft_payload ?? {},
        aiAssistanceNotes: appRow.ai_assistance_notes ?? null,
        studentReviewedAt: appRow.student_reviewed_at
          ? new Date(appRow.student_reviewed_at).toISOString()
          : null,
        confirmedByProvider: Boolean(appRow.confirmed_by_provider),
        officialDeadlineAt: appRow.official_deadline_at
          ? new Date(appRow.official_deadline_at).toISOString()
          : null,
        submittedAt: appRow.applied_at ? new Date(appRow.applied_at).toISOString() : null,
        nextActionAt: appRow.next_action_date ? new Date(appRow.next_action_date).toISOString() : null,
        renewalAt: appRow.renewal_date ? new Date(appRow.renewal_date).toISOString() : null,
        notes: appRow.verification_notes,
      },
      checklistItems: Array.isArray(clRes.rows[0]?.checklist_items)
        ? clRes.rows[0]!.checklist_items
        : [],
      history,
    };
  }

  async listSubmissionsForSubject(syncSubjectId: string) {
    const res = await this.db.query<{
      application_id: string;
      opportunity_id: string;
      scheme_id: string | null;
      receipt_reference: string | null;
      portal_name: string | null;
      portal_status: PortalStatus;
      stage: string;
      submission_method: SubmissionMethod | null;
      confirmation_evidence: ConfirmationEvidence | null;
      draft_payload: Record<string, unknown> | null;
      ai_assistance_notes: Record<string, unknown> | null;
      student_reviewed_at: string | Date | null;
      confirmed_by_provider: boolean | null;
      official_deadline_at: string | Date | null;
      applied_at: string | Date | null;
      next_action_date: string | Date | null;
      renewal_date: string | Date | null;
      verification_notes: string | null;
    }>(
      `SELECT application_id, opportunity_id, scheme_id, receipt_reference, portal_name,
              portal_status, stage, submission_method, confirmation_evidence, draft_payload,
              ai_assistance_notes, student_reviewed_at, confirmed_by_provider,
              official_deadline_at, applied_at, next_action_date, renewal_date, verification_notes
       FROM user_applications
       WHERE sync_subject_id = $1::uuid
       ORDER BY client_updated_at DESC`,
      [syncSubjectId],
    );
    return res.rows.map((r) => ({
      applicationId: r.application_id,
      opportunityId: r.opportunity_id,
      schemeId: r.scheme_id ?? r.opportunity_id,
      receiptReference: r.receipt_reference,
      portalName: r.portal_name ?? 'Official Portal',
      portalStatus: r.portal_status,
      canonicalStatus: toCanonicalApplicationStatus(
        r.portal_status,
        Boolean(r.confirmed_by_provider),
      ),
      stage: r.stage,
      submissionMethod: r.submission_method ?? 'guided_portal',
      confirmationEvidence: r.confirmation_evidence ?? null,
      draftPayload: r.draft_payload ?? {},
      aiAssistanceNotes: r.ai_assistance_notes ?? null,
      studentReviewedAt: r.student_reviewed_at
        ? new Date(r.student_reviewed_at).toISOString()
        : null,
      confirmedByProvider: Boolean(r.confirmed_by_provider),
      officialDeadlineAt: r.official_deadline_at
        ? new Date(r.official_deadline_at).toISOString()
        : null,
      submittedAt: r.applied_at ? new Date(r.applied_at).toISOString() : null,
      nextActionAt: r.next_action_date ? new Date(r.next_action_date).toISOString() : null,
      renewalAt: r.renewal_date ? new Date(r.renewal_date).toISOString() : null,
      notes: r.verification_notes,
    }));
  }

  async getAdminDashboardSummary() {
    const oppCounts = await this.db.query<{ verification_status: string; cnt: string | number }>(
      `SELECT verification_status, COUNT(*) AS cnt FROM opportunities GROUP BY verification_status`,
    );
    const eventCounts = await this.db.query<{ event_type: string; cnt: string | number }>(
      `SELECT event_type, COUNT(*) AS cnt FROM application_prep_events GROUP BY event_type`,
    );
    const appStatusCounts = await this.db.query<{ portal_status: string; cnt: string | number }>(
      `SELECT portal_status, COUNT(*) AS cnt FROM user_applications GROUP BY portal_status`,
    );
    const publishedList = await this.db.query<{
      id: string;
      title: string;
      provider: string;
      verification_status: string;
      integration_mode: string;
      deadline_at: string | Date | null;
    }>(
      `SELECT o.id, o.title, o.provider, o.verification_status, o.integration_mode, d.deadline_at
       FROM opportunities o
       LEFT JOIN deadlines d ON d.opportunity_id = o.id AND d.is_current_cycle = TRUE
       ORDER BY o.updated_at DESC
       LIMIT 25`,
    );
    const recentApps = await this.db.query<{
      application_id: string;
      opportunity_id: string;
      scheme_id: string | null;
      portal_name: string | null;
      portal_status: string;
      receipt_reference: string | null;
      applied_at: string | Date | null;
      next_action_date: string | Date | null;
    }>(
      `SELECT application_id, opportunity_id, scheme_id, portal_name, portal_status,
              receipt_reference, applied_at, next_action_date
       FROM user_applications
       ORDER BY client_updated_at DESC
       LIMIT 30`,
    );

    const toCountMap = (rows: Array<{ cnt: string | number } & Record<string, unknown>>, key: string) => {
      const m: Record<string, number> = {};
      for (const r of rows) m[String(r[key])] = Number(r.cnt ?? 0);
      return m;
    };

    const oppMap = toCountMap(oppCounts.rows, 'verification_status');
    const evMap = toCountMap(eventCounts.rows, 'event_type');
    const statusMap = toCountMap(appStatusCounts.rows, 'portal_status');

    return {
      publishedOpportunities: {
        officiallyVerified: oppMap.officially_verified ?? 0,
        awaitingVerification: oppMap.awaiting_verification ?? 0,
        expired: oppMap.expired ?? 0,
        recent: publishedList.rows.map((r) => ({
          id: r.id,
          title: r.title,
          provider: r.provider,
          verificationStatus: r.verification_status,
          integrationMode: r.integration_mode,
          deadlineAt: r.deadline_at ? new Date(r.deadline_at).toISOString() : null,
        })),
      },
      notificationsAndConsent: {
        notificationsShown: evMap.notification_shown ?? 0,
        notificationsDismissed: evMap.notification_dismissed ?? 0,
        consentsGranted: evMap.consent_granted ?? 0,
        consentsRevoked: evMap.consent_revoked ?? 0,
      },
      applicationPrepAndSubmissions: {
        draftsPrepared: evMap.draft_prepared ?? 0,
        pendingUserConfirmations: statusMap.awaiting_final_confirmation ?? 0,
        successfulSubmissions:
          (evMap.submission_succeeded ?? 0) + (evMap.receipt_recorded ?? 0),
        failedSubmissions: statusMap.submission_failed ?? 0,
        portalStatusBreakdown: statusMap,
      },
      trackedApplications: recentApps.rows.map((r) => ({
        applicationId: r.application_id,
        opportunityId: r.opportunity_id,
        schemeId: r.scheme_id,
        portalName: r.portal_name,
        portalStatus: r.portal_status,
        receiptReference: r.receipt_reference,
        submittedAt: r.applied_at ? new Date(r.applied_at).toISOString() : null,
        nextActionAt: r.next_action_date ? new Date(r.next_action_date).toISOString() : null,
      })),
    };
  }
}
